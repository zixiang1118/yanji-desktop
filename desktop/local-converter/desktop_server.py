"""Launch the existing offline converter on a private loopback port for one desktop process."""
from __future__ import annotations

import hmac
import importlib.metadata
import json
import os
from pathlib import Path
import socket
import sys
import threading

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import service


def main():
    start = json.loads(sys.stdin.buffer.readline(2048))
    token = start["token"]
    if not isinstance(token, str) or len(token) != 64:
        raise ValueError("Invalid desktop session")
    try:
        version = importlib.metadata.version("markitdown")
    except importlib.metadata.PackageNotFoundError:
        version = ""
    lock = threading.RLock()
    stopping = threading.Event()
    jobs, sockets = set(), set()
    if os.name == "nt":
        class OwnedJob(service.WindowsJob):
            def __init__(self, process):
                with lock:
                    super().__init__(process)
                    if stopping.is_set():
                        self.close()
                    else:
                        jobs.add(self)

            def close(self):
                with lock:
                    jobs.discard(self)
                    super().close()

        service.WindowsJob = OwnedJob

    class PrivateHandler(service.ConversionHandler):
        def check_origin(self):
            if not hmac.compare_digest(self.headers.get("X-Yanji-Desktop-Session", ""), token):
                raise service.ConversionError("桌面会话未获授权。", "UNAUTHORIZED", 403)
            super().check_origin()

        def do_GET(self):
            if self.path != "/desktop-health":
                return super().do_GET()
            try:
                self.check_origin()
                self.respond(200, {"protocol": 1, "conversion": bool(version),
                                   "officeLayout": service.SOFFICE.is_file()})
            except service.ConversionError as exc:
                self.respond(exc.status, service.error_payload(exc))

    class PrivateServer(service.ConversionServer):
        # Let existing workers finish cleaning up their conversion directories on normal shutdown.
        daemon_threads = False

        def get_request(self):
            connection, address = super().get_request()
            with lock:
                sockets.add(connection)
            return connection, address

        def close_request(self, connection):
            with lock:
                sockets.discard(connection)
            super().close_request(connection)

    with PrivateServer(("127.0.0.1", 0), PrivateHandler) as server:
        print(json.dumps({"protocol": 1, "port": server.server_port}), flush=True)

        def parent_closed():
            sys.stdin.buffer.read(1)
            stopping.set()
            server.shutdown()
            with lock:
                for job in list(jobs):
                    job.close()
                for connection in list(sockets):
                    try:
                        connection.shutdown(socket.SHUT_RDWR)
                    except OSError:
                        pass

        threading.Thread(target=parent_closed, daemon=True).start()
        server.serve_forever(poll_interval=0.15)


if __name__ == "__main__":
    main()
