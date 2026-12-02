"""Loopback-only HTTP supervisor for disposable offline conversion workers."""
from __future__ import annotations

import ctypes
from ctypes import wintypes
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.metadata
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import parse_qs, urlsplit

from worker import (ConversionError, MAX_FILE_BYTES, OFFICE_LAYOUT_INPUTS, PROFILES, SOFFICE,
                    SOURCE_REVISION, SUPPORTED_EXTENSIONS, error_payload, validate_filename)

HOST, PORT = "127.0.0.1", 8795
WORKER_TIMEOUT_SECONDS = 120
MAX_RESPONSE_BYTES = 80 * 1024 * 1024
CAPACITY = threading.BoundedSemaphore(2)
WORKER = Path(__file__).with_name("worker.py").resolve()
OFFICE_LAYOUT_MIME = {"docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "pdf": "application/pdf"}


@contextmanager
def conversion_workspace():
    temporary = tempfile.TemporaryDirectory(prefix="yanji-convert-")
    workspace = Path(temporary.name).resolve()
    # Cleanup is restricted to this freshly created, verified temp directory.
    if workspace.parent != Path(tempfile.gettempdir()).resolve() or not workspace.name.startswith("yanji-convert-"):
        raise ConversionError("无法建立本机转换临时目录。", "INVALID_WORKSPACE", 503)
    try:
        yield workspace
    finally:
        # Windows may briefly retain a closing child-process/antivirus handle
        # even after Job accounting reaches zero. Retry only this owned folder.
        for attempt in range(10):
            try:
                temporary.cleanup()
                break
            except PermissionError:
                if attempt == 9:
                    raise
                time.sleep(0.02 * (attempt + 1))


class WindowsJob:
    """Kill the worker and its Office descendants together; cap process commit."""
    def __init__(self, process):
        self.handle = None
        if os.name != "nt":
            return
        class BASIC(ctypes.Structure):
            _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
                        ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                        ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
                        ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD), ("SchedulingClass", wintypes.DWORD)]
        class COUNTERS(ctypes.Structure):
            _fields_ = [(field, ctypes.c_uint64) for field in ("ReadOperationCount", "WriteOperationCount", "OtherOperationCount", "ReadTransferCount", "WriteTransferCount", "OtherTransferCount")]
        class EXTENDED(ctypes.Structure):
            _fields_ = [("BasicLimitInformation", BASIC), ("IoInfo", COUNTERS),
                        ("ProcessMemoryLimit", ctypes.c_size_t), ("JobMemoryLimit", ctypes.c_size_t),
                        ("PeakProcessMemoryUsed", ctypes.c_size_t), ("PeakJobMemoryUsed", ctypes.c_size_t)]
        class ACCOUNTING(ctypes.Structure):
            _fields_ = [("TotalUserTime", ctypes.c_int64), ("TotalKernelTime", ctypes.c_int64),
                        ("ThisPeriodTotalUserTime", ctypes.c_int64), ("ThisPeriodTotalKernelTime", ctypes.c_int64),
                        ("TotalPageFaultCount", wintypes.DWORD), ("TotalProcesses", wintypes.DWORD),
                        ("ActiveProcesses", wintypes.DWORD), ("TotalTerminatedProcesses", wintypes.DWORD)]
        self.accounting_type = ACCOUNTING
        self.kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        self.kernel.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
        self.kernel.CreateJobObjectW.restype = wintypes.HANDLE
        self.kernel.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
        self.kernel.SetInformationJobObject.restype = wintypes.BOOL
        self.kernel.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
        self.kernel.AssignProcessToJobObject.restype = wintypes.BOOL
        self.kernel.TerminateJobObject.argtypes = [wintypes.HANDLE, wintypes.UINT]
        self.kernel.TerminateJobObject.restype = wintypes.BOOL
        self.kernel.QueryInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD, ctypes.c_void_p]
        self.kernel.QueryInformationJobObject.restype = wintypes.BOOL
        self.kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        self.handle = self.kernel.CreateJobObjectW(None, None)
        limits = EXTENDED()
        limits.BasicLimitInformation.LimitFlags = 0x2000 | 0x100  # kill-on-close + process-memory
        limits.ProcessMemoryLimit = 1024 * 1024 * 1024
        if (not self.handle or not self.kernel.SetInformationJobObject(self.handle, 9, ctypes.byref(limits), ctypes.sizeof(limits))
                or not self.kernel.AssignProcessToJobObject(self.handle, wintypes.HANDLE(int(process._handle)))):
            self.close()
            process.kill()
            process.wait()
            raise ConversionError("无法建立转换进程资源隔离，请重启本机转换服务。", "WORKER_ISOLATION_FAILED", 503)

    def close(self):
        if self.handle:
            # Closing a job schedules termination asynchronously. Wait until
            # children release file handles before TemporaryDirectory removes
            # Office profiles, particularly after an interrupted conversion.
            self.kernel.TerminateJobObject(self.handle, 1)
            deadline = time.monotonic() + 2
            while True:
                accounting = self.accounting_type()
                if (not self.kernel.QueryInformationJobObject(self.handle, 1, ctypes.byref(accounting), ctypes.sizeof(accounting), None)
                        or accounting.ActiveProcesses == 0 or time.monotonic() >= deadline):
                    break
                time.sleep(0.01)
            self.kernel.CloseHandle(self.handle)
            self.handle = None


def run_worker(path: Path, extension: str, profile: str, workspace: Path, *, output_format: str | None = None) -> tuple[int, dict]:
    environment = {name: os.environ[name] for name in ("SYSTEMROOT", "WINDIR", "PATH", "COMSPEC") if name in os.environ}
    environment.update(TEMP=str(workspace), TMP=str(workspace), TMPDIR=str(workspace),
                       PYTHONIOENCODING="utf-8", PYTHONUTF8="1", OMP_NUM_THREADS="1", MKL_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1")
    process = subprocess.Popen([sys.executable, "-I", str(WORKER)], cwd=workspace,
                               stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                               env=environment, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                               start_new_session=os.name != "nt")
    job = WindowsJob(process)
    payload = {"input": str(path), "workspace": str(workspace), "extension": extension, "profile": profile}
    if output_format:
        payload["outputFormat"] = output_format
    request = json.dumps(payload).encode("utf-8")
    try:
        try:
            output, _ = process.communicate(request, timeout=WORKER_TIMEOUT_SECONDS)
        except subprocess.TimeoutExpired:
            raise ConversionError("本机转换超过 120 秒，请拆分文件后重试。", "CONVERSION_TIMEOUT", 504) from None
        if process.returncode != 0 or not output:
            raise ConversionError("转换进程已停止，文件可能超过本机内存或解析资源上限。", "WORKER_FAILED", 422)
        if len(output) > MAX_RESPONSE_BYTES:
            raise ConversionError("转换结果超过单次传输资源上限，请拆分文件。", "RESULT_SIZE_LIMIT", 413)
        try:
            response = json.loads(output)
            status, result = response["status"], response["result"]
            if status not in (200, 400, 413, 415, 422, 503, 504) or not isinstance(result, dict):
                raise ValueError
            return status, result
        except (ValueError, KeyError, TypeError):
            raise ConversionError("转换进程未返回有效结果。", "INVALID_WORKER_RESULT", 503) from None
    finally:
        if os.name == "nt":
            job.close()  # Also removes any surviving soffice.bin descendants.
        else:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        if process.poll() is None:
            process.kill()
        process.wait()


class ConversionHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "YanjiConverter/1"

    def setup(self):
        super().setup()
        self.connection.settimeout(30)

    def log_message(self, _format, *_args):
        pass  # Do not log names, original contents, request bodies or URI queries.

    def response_headers(self, status: int, mime: str, size: int):
        self.close_connection = True
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(size))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Connection", "close")
        self.end_headers()

    def respond(self, status: int, payload: dict):
        content = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        try:
            self.response_headers(status, "application/json; charset=utf-8", len(content))
            self.wfile.write(content)
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass

    def respond_layout(self, workspace: Path, output_format: str):
        path = workspace / ("layout-output." + output_format)
        if not path.is_file() or path.is_symlink() or not 0 < path.stat().st_size <= MAX_FILE_BYTES:
            raise ConversionError("未找到有效的版式转换文件。", "INVALID_OFFICE_LAYOUT_OUTPUT", 503)
        mime = OFFICE_LAYOUT_MIME[output_format]
        size = path.stat().st_size
        with path.open("rb") as stream:
            try:
                self.response_headers(200, mime, size)
                while chunk := stream.read(256 * 1024):
                    self.wfile.write(chunk)
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass

    def check_origin(self):
        host = self.headers.get("Host", "")
        if host not in (f"127.0.0.1:{self.server.server_port}", f"localhost:{self.server.server_port}"):
            raise ConversionError("转换服务仅接受本机回环地址。", "INVALID_HOST", 400)
        origin = self.headers.get("Origin")
        if origin:
            parsed = urlsplit(origin)
            if parsed.scheme not in ("http", "https") or parsed.hostname not in ("127.0.0.1", "localhost", "::1"):
                raise ConversionError("请通过研迹的同源转换代理使用本机服务。", "ORIGIN_NOT_ALLOWED", 400)

    def do_GET(self):
        try:
            self.check_origin()
            if self.path != "/health":
                return self.respond(404, {"error": "转换接口不存在。", "code": "NOT_FOUND"})
            try:
                version = importlib.metadata.version("markitdown")
            except importlib.metadata.PackageNotFoundError:
                raise ConversionError("MarkItDown 尚未安装。", "DEPENDENCY_UNAVAILABLE", 503) from None
            self.respond(200, {"ok": True, "version": 1, "engine": "markitdown", "engineVersion": version,
                               "sourceRevision": SOURCE_REVISION, "ocr": False,
                               "supportedExtensions": list(SUPPORTED_EXTENSIONS), "libreOfficeAvailable": SOFFICE.is_file(),
                               "maxFileBytes": MAX_FILE_BYTES, "maxConcurrent": 2, "profiles": PROFILES})
        except ConversionError as error:
            self.respond(error.status, error_payload(error))

    def do_POST(self):
        acquired = False
        try:
            self.check_origin()
            url = urlsplit(self.path)
            if url.path not in ("/v1/convert", "/v1/office-layout") or url.fragment:
                return self.respond(404, {"error": "转换接口不存在。", "code": "NOT_FOUND"})
            try:
                params = parse_qs(url.query, keep_blank_values=True, strict_parsing=True, encoding="utf-8", errors="strict", max_num_fields=4)
            except (ValueError, UnicodeError):
                raise ConversionError("转换请求参数无效。", "INVALID_QUERY", 400) from None
            output_format = None
            if url.path == "/v1/office-layout":
                formats = params.get("format", [])
                if set(params) != {"format"} or len(formats) != 1 or formats[0] not in OFFICE_LAYOUT_INPUTS:
                    raise ConversionError("版式转换需指定 format=docx 或 format=pdf。", "INVALID_QUERY", 400)
                output_format = formats[0]
                extension, profile = OFFICE_LAYOUT_INPUTS[output_format], "chat"
            else:
                if (set(params) - {"filename", "profile"} or len(params.get("filename", [])) != 1
                        or len(params.get("profile", ["chat"])) != 1):
                    raise ConversionError("请提供一个文件名和转换用途。", "INVALID_QUERY", 400)
                extension = validate_filename(params["filename"][0])
                profile = params.get("profile", ["chat"])[0]
                if profile not in PROFILES:
                    raise ConversionError("转换用途必须为 chat 或 knowledge。", "INVALID_PROFILE", 400)
            lengths = self.headers.get_all("Content-Length", [])
            if len(lengths) != 1 or not lengths[0].isascii() or not lengths[0].isdecimal() or self.headers.get("Transfer-Encoding"):
                raise ConversionError("请求必须包含单一且有效的 Content-Length。", "INVALID_CONTENT_LENGTH", 400)
            size = int(lengths[0])
            if not 0 < size <= MAX_FILE_BYTES:
                raise ConversionError("文件不能为空，且单文件最多 64 MiB。", "FILE_SIZE_LIMIT", 413)
            acquired = CAPACITY.acquire(blocking=False)
            if not acquired:
                raise ConversionError("本机已有两个转换任务，请稍后重试。", "CONVERTER_BUSY", 503)
            # Every exit path (success/error/timeout/disconnect) removes all input,
            # split pages, Office profiles and intermediate output together.
            with conversion_workspace() as workspace:
                path = workspace / ("source" + extension)
                remaining = size
                with path.open("wb") as stream:
                    while remaining:
                        chunk = self.rfile.read(min(256 * 1024, remaining))
                        if not chunk:
                            raise ConversionError("文件上传不完整，请重新添加文件。", "INCOMPLETE_UPLOAD", 400)
                        stream.write(chunk)
                        remaining -= len(chunk)
                if output_format:
                    status, result = run_worker(path, extension, profile, workspace, output_format=output_format)
                    if status == 200:
                        return self.respond_layout(workspace, output_format)
                else:
                    status, result = run_worker(path, extension, profile, workspace)
            self.respond(status, result)
        except ConversionError as error:
            self.respond(error.status, error_payload(error))
        except TimeoutError:
            self.respond(400, {"error": "文件上传超时，请重试。", "code": "UPLOAD_TIMEOUT"})
        except Exception:
            self.respond(503, {"error": "本机转换服务暂时不可用，请重启后重试。", "code": "SERVICE_UNAVAILABLE"})
        finally:
            if acquired:
                CAPACITY.release()

    def do_OPTIONS(self):
        self.respond(405, {"error": "请通过研迹同源代理调用转换服务。", "code": "METHOD_NOT_ALLOWED"})


class ConversionServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main():
    server = ConversionServer((HOST, PORT), ConversionHandler)
    print(f"Yanji document converter: http://{HOST}:{PORT} (offline, max 2 workers)", flush=True)
    try:
        server.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
