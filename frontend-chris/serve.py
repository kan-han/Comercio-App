#!/usr/bin/env python3
"""Servidor local y proxy inverso para frontend-chris (Comercio App).

Sirve los archivos estáticos del frontend en 0.0.0.0:5173 y redirige
automáticamente /api/*, /docs, /redoc y /openapi.json al Backend FastAPI.
"""

from __future__ import annotations

import argparse
import http.client
import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

FRONTEND_DIR = Path(__file__).resolve().parent
PROXY_PREFIXES = ("/api/", "/docs", "/redoc", "/openapi.json")


def detect_default_backend() -> str:
    env_url = os.getenv("BACKEND_URL")
    if env_url:
        return env_url.rstrip("/")

    for port in (8000, 8001):
        try:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=1.0)
            conn.request("GET", "/api/v1/health")
            resp = conn.getresponse()
            body = resp.read(256)
            conn.close()
            if resp.status == 200 and b"healthy" in body:
                return f"http://127.0.0.1:{port}"
        except OSError:
            continue
    return "http://127.0.0.1:8000"


class ComercioFrontendHandler(SimpleHTTPRequestHandler):
    backend_url: str = "http://127.0.0.1:8000"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(FRONTEND_DIR), **kwargs)

    def _is_proxy_path(self) -> bool:
        path = urlsplit(self.path).path
        return any(path == p or path.startswith(p) for p in PROXY_PREFIXES)

    def _proxy_request(self) -> None:
        parsed = urlsplit(self.backend_url)
        host = parsed.hostname or "127.0.0.1"
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        conn_cls = (
            http.client.HTTPSConnection
            if parsed.scheme == "https"
            else http.client.HTTPConnection
        )

        content_length = int(self.headers.get("Content-Length", "0") or "0")
        body = self.rfile.read(content_length) if content_length > 0 else None

        forward_headers = {}
        for k, v in self.headers.items():
            lk = k.lower()
            if lk in ("host", "connection", "keep-alive", "transfer-encoding"):
                continue
            forward_headers[k] = v
        forward_headers["Host"] = f"{host}:{port}"

        try:
            conn = conn_cls(host, port, timeout=120)
            conn.request(self.command, self.path, body=body, headers=forward_headers)
            resp = conn.getresponse()
            resp_body = resp.read()
            self.send_response(resp.status, resp.reason)
            for k, v in resp.getheaders():
                lk = k.lower()
                if lk in ("transfer-encoding", "connection", "keep-alive"):
                    continue
                self.send_header(k, v)
            if "content-length" not in {k.lower() for k, _ in resp.getheaders()}:
                self.send_header("Content-Length", str(len(resp_body)))
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(resp_body)
            conn.close()
        except Exception as exc:
            err_payload = (
                f'{{"detail":"No se pudo conectar con el backend en {self.backend_url}: {exc}"}}'
            ).encode("utf-8")
            self.send_response(502)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(err_payload)))
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(err_payload)

    def do_GET(self) -> None:
        if self._is_proxy_path():
            self._proxy_request()
            return
        super().do_GET()

    def do_POST(self) -> None:
        if self._is_proxy_path():
            self._proxy_request()
            return
        self.send_error(405, "Method Not Allowed")

    def do_DELETE(self) -> None:
        if self._is_proxy_path():
            self._proxy_request()
            return
        self.send_error(405, "Method Not Allowed")

    def do_OPTIONS(self) -> None:
        if self._is_proxy_path():
            self._proxy_request()
            return
        self.send_response(204)
        self.end_headers()

    def log_message(self, format: str, *args) -> None:
        print(f"[frontend-chris] {self.address_string()} - {format % args}", flush=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Servidor Frontend Comercio App (Chris)")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=int(os.getenv("PORT", "5173")))
    parser.add_argument("--backend", default=None, help="URL base del Backend FastAPI")
    args = parser.parse_args()

    backend_url = (args.backend or detect_default_backend()).rstrip("/")
    ComercioFrontendHandler.backend_url = backend_url

    server = ThreadingHTTPServer((args.host, args.port), ComercioFrontendHandler)
    print(f"Frontend Chris listo en http://{args.host}:{args.port} -> Proxy Backend: {backend_url}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
