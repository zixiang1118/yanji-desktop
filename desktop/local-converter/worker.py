"""Narrow offline MarkItDown worker. Input/output are one UTF-8 JSON object.

Only the HTTP supervisor creates the input and temporary workspace. No URI or
user-selected path is passed to MarkItDown; builtins are restricted to the
verified input type. Each invocation is a disposable subprocess.
"""
from __future__ import annotations

import contextlib
import importlib.metadata
import io
import json
import logging
import os
from pathlib import Path, PurePosixPath
import re
import socket
import subprocess
import sys
import zipfile

SOURCE_REVISION = "ed178952a6672abdfd35b5f9e76a80b6cefc086e"
MAX_FILE_BYTES = 64 * 1024 * 1024
MAX_ZIP_BYTES = 256 * 1024 * 1024
MAX_ZIP_ENTRIES = 10_000
MAX_MEMBER_BYTES = 64 * 1024 * 1024
MAX_TEXT_CHARACTERS = 8_000_000
SUPPORTED_EXTENSIONS = (".pdf", ".docx", ".pptx", ".xlsx", ".doc", ".ppt")
SOFFICE = Path(r"C:\Program Files\LibreOffice\program\soffice.exe")
PROFILES = {
    "chat": {"maxCharacters": MAX_TEXT_CHARACTERS, "maxPdfPages": 2000},
    "knowledge": {"maxCharacters": 500_000, "maxPdfPages": 500},
}
OFFICE_TIMEOUT_SECONDS = 65
OLE_SIGNATURE = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
ZIP_REQUIRED = {".docx": "word/document.xml", ".pptx": "ppt/presentation.xml", ".xlsx": "xl/workbook.xml"}
OFFICE_LAYOUT_INPUTS = {"docx": ".doc", "pdf": ".docx"}


class ConversionError(Exception):
    def __init__(self, message: str, code: str, status: int = 422):
        super().__init__(message)
        self.message, self.code, self.status = message, code, status


def character_count(text: str) -> int:
    """Match JavaScript String.length in the existing browser coverage format."""
    return len(text.encode("utf-16-le")) // 2


def clean_text(text: str) -> str:
    # Preserve Markdown whitespace, but remove NUL and non-text C0 controls.
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", text).strip().strip("\ufeff").strip()


def error_payload(error: ConversionError) -> dict:
    return {"error": error.message, "code": error.code}


def validate_filename(filename: str) -> str:
    if (not isinstance(filename, str) or not filename or len(filename) > 240
            or any(char in filename for char in '/\\:\x00\r\n')
            or filename in (".", "..") or any(ord(char) < 32 for char in filename)):
        raise ConversionError("请提供文件名，不能使用路径或网址。", "INVALID_FILENAME", 400)
    extension = Path(filename).suffix.lower()
    if extension not in SUPPORTED_EXTENSIONS:
        raise ConversionError("本机转换仅支持 PDF、DOCX、PPTX、XLSX、DOC 和 PPT 文件。", "UNSUPPORTED_FORMAT", 415)
    return extension


def validate_zip(path: Path, extension: str) -> None:
    """Inspect metadata, then stream every member without extracting paths."""
    try:
        with zipfile.ZipFile(path) as archive:
            entries = archive.infolist()
            if len(entries) > MAX_ZIP_ENTRIES:
                raise ConversionError("Office 文件内项目过多，超过本机转换资源上限。", "ZIP_ENTRY_LIMIT", 413)
            total = 0
            names = set()
            for info in entries:
                name = info.filename
                member = PurePosixPath(name.replace("\\", "/"))
                if (name.startswith(("/", "\\")) or ".." in member.parts
                        or any(":" in part for part in member.parts) or "\x00" in name
                        or (info.external_attr >> 16) & 0o170000 == 0o120000):
                    raise ConversionError("Office 压缩包包含不安全的文件路径。", "UNSAFE_ARCHIVE", 422)
                if info.flag_bits & 1:
                    raise ConversionError("请先解除 Office 文件的加密后再转换。", "ENCRYPTED_ARCHIVE", 422)
                if name in names:
                    raise ConversionError("Office 压缩包包含重复文件项，无法可靠解析。", "INVALID_ARCHIVE", 422)
                names.add(name)
                total += info.file_size
                if info.file_size > MAX_MEMBER_BYTES or total > MAX_ZIP_BYTES:
                    raise ConversionError("Office 文件解压后的内容超过 256 MiB 或单项 64 MiB 上限。", "ZIP_SIZE_LIMIT", 413)
            if "[Content_Types].xml" not in names or ZIP_REQUIRED[extension] not in names:
                raise ConversionError("文件内容与 Office 扩展名不一致。", "FORMAT_MISMATCH", 422)
            # Verify sizes and CRC rather than trusting attacker-controlled ZIP headers.
            actual_total = 0
            for info in entries:
                if info.is_dir():
                    continue
                actual_member = 0
                with archive.open(info) as stream:
                    while chunk := stream.read(256 * 1024):
                        actual_member += len(chunk)
                        actual_total += len(chunk)
                        if actual_member > MAX_MEMBER_BYTES or actual_total > MAX_ZIP_BYTES:
                            raise ConversionError("Office 文件解压内容超过本机转换资源上限。", "ZIP_SIZE_LIMIT", 413)
    except ConversionError:
        raise
    except (zipfile.BadZipFile, RuntimeError, EOFError, ValueError, NotImplementedError):
        raise ConversionError("Office 压缩包已损坏或使用了不支持的压缩方式。", "INVALID_ARCHIVE", 422) from None


def deny_network() -> None:
    """Defence in depth: the Python converter is not a network client."""
    def blocked(*_args, **_kwargs):
        raise OSError("Network access is disabled in the offline conversion worker")
    socket.create_connection = blocked
    socket.getaddrinfo = blocked
    socket.socket.connect = blocked
    socket.socket.connect_ex = blocked


def make_converter(extension: str):
    from markitdown import MarkItDown
    from markitdown.converters import DocxConverter, PdfConverter, PptxConverter, XlsxConverter
    # No generic ZIP/HTML/URL/image/audio fallback, external plugins or LLM hooks.
    converter = MarkItDown(enable_builtins=False, enable_plugins=False)
    converter.register_converter({".pdf": PdfConverter, ".docx": DocxConverter,
                                  ".pptx": PptxConverter, ".xlsx": XlsxConverter}[extension]())
    return converter


def convert_stream(converter, stream, extension: str) -> str:
    from markitdown import StreamInfo
    result = converter.convert_stream(stream, stream_info=StreamInfo(extension=extension))
    return clean_text(result.markdown)


def libreoffice_convert(path: Path, workspace: Path, new_extension: str, output_filter: str, *, legacy: bool) -> Path:
    profile = workspace / "libreoffice-profile"
    user = profile / "user"
    user.mkdir(parents=True)
    # A private profile prevents attaching to an existing interactive Office
    # session. Macro execution and automatic links/updates are disabled.
    (user / "registrymodifications.xcu").write_text('''<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry">
 <item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop><prop oor:name="DisableActiveContent" oor:op="fuse"><value>true</value></prop><prop oor:name="DisableOLEAutomation" oor:op="fuse"><value>true</value></prop><prop oor:name="DisablePythonRuntime" oor:op="fuse"><value>true</value></prop></item>
 <item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop></item>
 <item oor:path="/org.openoffice.Office.Writer/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>0</value></prop><prop oor:name="Field" oor:op="fuse"><value>false</value></prop><prop oor:name="Chart" oor:op="fuse"><value>false</value></prop></item>
 <item oor:path="/org.openoffice.Office.Calc/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>1</value></prop></item>
 <item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="FirstRun" oor:op="fuse"><value>false</value></prop></item>
</oor:items>''', encoding="utf-8")
    output = workspace / "modern-office"
    output.mkdir()
    command = [str(SOFFICE), f"-env:UserInstallation={profile.as_uri()}",
               "--headless", "--nologo", "--nodefault", "--nofirststartwizard", "--norestore",
               "--convert-to", output_filter, "--outdir", str(output), str(path)]
    try:
        result = subprocess.run(command, cwd=workspace, stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                timeout=OFFICE_TIMEOUT_SECONDS,
                                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except subprocess.TimeoutExpired:
        message = "旧版 Office 转换超时，请另存为 DOCX/PPTX 后重试。" if legacy else "PDF 版式转换超时，请拆分文档后重试。"
        raise ConversionError(message, "OFFICE_TIMEOUT", 504) from None
    converted = output / (path.stem + new_extension)
    if result.returncode != 0 or not converted.is_file():
        code = "LEGACY_CONVERSION_FAILED" if legacy else "OFFICE_LAYOUT_FAILED"
        raise ConversionError("LibreOffice 未能转换该文件；请检查加密、损坏或另存为现代格式。", code, 422)
    if converted.stat().st_size > MAX_FILE_BYTES:
        raise ConversionError("转换后的 Office 文件超过 64 MiB 上限。", "FILE_SIZE_LIMIT", 413)
    return converted


def convert_legacy(path: Path, extension: str, workspace: Path) -> tuple[Path, str]:
    if not SOFFICE.is_file():
        raise ConversionError("本机未安装 LibreOffice，暂不支持旧版 DOC/PPT；请另存为 DOCX/PPTX。", "LEGACY_CONVERTER_UNAVAILABLE", 415)
    with path.open("rb") as source:
        if source.read(len(OLE_SIGNATURE)) != OLE_SIGNATURE:
            raise ConversionError("旧版 Office 文件格式不完整或与扩展名不一致。", "FORMAT_MISMATCH", 422)
    new_extension, output_filter = ((".docx", "docx:Office Open XML Text") if extension == ".doc"
                                    else (".pptx", "pptx:Impress MS PowerPoint 2007 XML"))
    converted = libreoffice_convert(path, workspace, new_extension, output_filter, legacy=True)
    validate_zip(converted, new_extension)
    return converted, new_extension


def convert_office_layout(path: Path, extension: str, target: str, workspace: Path) -> dict:
    if not isinstance(target, str) or OFFICE_LAYOUT_INPUTS.get(target) != extension:
        raise ConversionError("版式转换支持 DOC 转 DOCX 或 DOCX 转 PDF。", "UNSUPPORTED_OFFICE_LAYOUT", 415)
    if not path.is_file() or not 0 < path.stat().st_size <= MAX_FILE_BYTES:
        raise ConversionError("文件为空或超过 64 MiB 上限。", "FILE_SIZE_LIMIT", 413)
    if target == "docx":
        converted, _ = convert_legacy(path, extension, workspace)
    else:
        if not SOFFICE.is_file():
            raise ConversionError("本机未安装 LibreOffice，暂不能生成同版式 PDF。", "OFFICE_LAYOUT_UNAVAILABLE", 415)
        validate_zip(path, extension)
        converted = libreoffice_convert(path, workspace, ".pdf", "pdf:writer_pdf_Export", legacy=False)
        with converted.open("rb") as stream:
            if stream.read(5) != b"%PDF-":
                raise ConversionError("版式转换没有生成有效的 PDF。", "INVALID_OFFICE_LAYOUT_OUTPUT", 422)
    converted.replace(workspace / ("layout-output." + target))
    return {"format": target}


def convert_document(path: Path, extension: str, profile: str, workspace: Path) -> dict:
    if profile not in PROFILES:
        raise ConversionError("转换用途必须为 chat 或 knowledge。", "INVALID_PROFILE", 400)
    if extension not in SUPPORTED_EXTENSIONS:
        raise ConversionError("不支持这种文件格式。", "UNSUPPORTED_FORMAT", 415)
    if not path.is_file() or not 0 < path.stat().st_size <= MAX_FILE_BYTES:
        raise ConversionError("文件为空或超过 64 MiB 上限。", "FILE_SIZE_LIMIT", 413)
    warnings = []
    original_extension = extension
    if extension in (".doc", ".ppt"):
        path, extension = convert_legacy(path, extension, workspace)
        warnings.append("旧版 Office 文件已通过本机 LibreOffice 转为现代格式，再由 MarkItDown 提取；请对照原件检查版式。")
    if extension in ZIP_REQUIRED:
        validate_zip(path, extension)
    else:
        with path.open("rb") as source:
            if source.read(1024).find(b"%PDF-") < 0:
                raise ConversionError("文件内容不是有效的 PDF。", "FORMAT_MISMATCH", 422)
    converter = make_converter(extension)
    limits = PROFILES[profile]
    coverage = {"maxCharacters": limits["maxCharacters"], "maxPdfPages": limits["maxPdfPages"]}
    metadata = {"engineVersion": importlib.metadata.version("markitdown"),
                "sourceRevision": SOURCE_REVISION, "ocr": False, "pageMapping": False}
    response = {"version": 1, "engine": "markitdown", "format": "markdown",
                "warnings": warnings, "coverage": coverage, "metadata": metadata}
    if extension == ".pdf":
        from pypdf import PdfReader, PdfWriter
        with path.open("rb") as stream:
            reader = PdfReader(stream, strict=False)
            if reader.is_encrypted:
                raise ConversionError("请先解除 PDF 密码保护后再转换。", "PDF_ENCRYPTED", 422)
            total_pages = len(reader.pages)
            if total_pages > limits["maxPdfPages"]:
                raise ConversionError(f"该 PDF 有 {total_pages} 页，超过当前用途的 {limits['maxPdfPages']} 页资源上限；请分卷后导入。", "PDF_PAGE_LIMIT", 413)
            if not total_pages:
                raise ConversionError("PDF 不包含可读取的页面。", "EMPTY_PDF", 422)
            page_texts, characters, pages_with_text = [], 0, 0
            for page_number, page in enumerate(reader.pages, 1):
                writer = PdfWriter()
                writer.add_page(page)
                buffer = io.BytesIO()
                writer.write(buffer)
                buffer.seek(0)
                text = convert_stream(converter, buffer, ".pdf")
                pages_with_text += bool(text.strip())
                part = f"[第 {page_number} 页]\n{text}"
                characters += character_count(part) + 2
                if characters > MAX_TEXT_CHARACTERS:
                    raise ConversionError("提取文字超过本机单次 800 万字符资源上限，请分卷后重试。", "TEXT_SIZE_LIMIT", 413)
                page_texts.append(part)
            text = "\n\n".join(page_texts).strip() if pages_with_text else ""
            response["pages"] = total_pages
            coverage.update(pagesRead=total_pages, pagesWithText=pages_with_text, totalPages=total_pages)
            metadata["pageMapping"] = True
            warnings.append("仅提取 PDF 已有的文字层，未执行 OCR；图片、公式及复杂表格需要对照原文核对。")
            if pages_with_text < total_pages:
                warnings.append(f"{total_pages - pages_with_text} 页没有可提取文字，可能为空白页或扫描图像；未进行 OCR，请保留并检查原文件。")
    else:
        with path.open("rb") as stream:
            text = convert_stream(converter, stream, extension)
        if extension == ".pptx":
            slides = re.findall(r"<!--\s*Slide number:\s*(\d+)\s*-->", text)
            text = re.sub(r"<!--\s*Slide number:\s*(\d+)\s*-->", lambda match: f"## 幻灯片 {match[1]}", text)
            metadata["slideCount"] = len(slides)
            warnings.append("幻灯片序号对应原演示文稿；已保留可提取的备注和表格，图像中的文字未做 OCR。")
        if extension == ".docx":
            warnings.append("DOCX 已转换为结构化 Markdown；不推定 Word 排版页码，图片中的文字未做 OCR。")
        if extension == ".xlsx":
            warnings.append("工作表转换为 Markdown 表格；不会执行公式、更新外部数据连接或识别图片文字。")
    text = clean_text(text)
    source_characters = character_count(text)
    if source_characters > MAX_TEXT_CHARACTERS:
        raise ConversionError("提取文字超过本机单次 800 万字符资源上限，请拆分文件后重试。", "TEXT_SIZE_LIMIT", 413)
    truncated = profile == "knowledge" and source_characters > limits["maxCharacters"]
    if truncated:
        text = clean_text(text.encode("utf-16-le")[:limits["maxCharacters"] * 2].decode("utf-16-le", errors="ignore"))
        warnings.append("知识库提取文字已达到 500,000 字符上限，当前只保留前部内容；请分卷导入以覆盖全文。")
    if not text.strip() and extension != ".pdf":
        warnings.append("未取得可提取文字；原文件可能只包含图片或不受支持的内容，未执行 OCR。")
    coverage.update(extractedCharacters=character_count(text), sourceCharacters=source_characters, truncated=truncated)
    metadata["sourceExtension"] = original_extension
    response.update(text=text, markdown=text)
    response["warnings"] = [warning[:1000] for warning in warnings[:30]]
    return response


def run_request(request: dict) -> dict:
    workspace = Path(request["workspace"]).resolve()
    input_path = Path(request["input"])
    path = input_path.resolve()
    # The protocol cannot select a system path, symlink, network share, or URI.
    if (not workspace.is_dir() or path.parent != workspace or input_path.is_symlink()
            or not path.name.startswith("source.") or request.get("extension") != path.suffix.lower()):
        raise ConversionError("转换工作区参数无效。", "INVALID_WORKSPACE", 400)
    if "outputFormat" in request:
        return convert_office_layout(path, request["extension"], request["outputFormat"], workspace)
    return convert_document(path, request["extension"], request.get("profile", "chat"), workspace)


def main() -> None:
    logging.disable(logging.CRITICAL)
    deny_network()
    try:
        request = json.loads(sys.stdin.buffer.read(16 * 1024))
        # Third-party diagnostics must never leak original contents or filenames.
        with open(os.devnull, "w", encoding="utf-8") as sink, contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
            result = run_request(request)
        output = {"status": 200, "result": result}
    except ConversionError as error:
        output = {"status": error.status, "result": error_payload(error)}
    except (ImportError, importlib.metadata.PackageNotFoundError):
        output = {"status": 503, "result": {"error": "本机转换依赖尚未安装完整，请检查转换服务环境。", "code": "DEPENDENCY_UNAVAILABLE"}}
    except Exception:
        output = {"status": 422, "result": {"error": "无法解析该文件，请检查文件是否损坏、加密或使用不支持的格式。", "code": "CONVERSION_FAILED"}}
    sys.stdout.buffer.write(json.dumps(output, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))


if __name__ == "__main__":
    main()
