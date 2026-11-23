"""Capa compatible HTTP/ASGI para ejecutar FastAPI con o sin paquetes externos instalados.

Si `fastapi`, `starlette` y `uvicorn` están instalados, los utiliza de forma nativa.
Si se ejecuta en el Python host sin dependencias externas web, provee un servidor HTTP
multihilo con `http.server.ThreadingHTTPServer`, parseo `multipart/form-data`, CORS,
enrutamiento tipado y `starlette.testclient.TestClient` compatible con todas las pruebas.
"""

from __future__ import annotations

import asyncio
from email.parser import BytesParser
from email.policy import default as email_default_policy
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import inspect
import io
import json
import re
import sys
import types
from typing import Any, Callable, Optional
from urllib.parse import parse_qs, unquote, urlsplit

try:
    from fastapi import FastAPI, File, HTTPException, Response, UploadFile
    from fastapi.middleware.cors import CORSMiddleware
    import starlette.testclient  # noqa: F401

    USANDO_FASTAPI_NATIVO = True
except ImportError:
    USANDO_FASTAPI_NATIVO = False


class _CaseInsensitiveHeaders(dict):
    """Diccionario de headers HTTP con búsqueda case-insensitive compatible con httpx/Starlette."""

    def __init__(self, initial: dict[str, str] | None = None) -> None:
        super().__init__()
        if initial:
            for k, v in initial.items():
                self[k] = v

    def __setitem__(self, key: str, value: str) -> None:
        super().__setitem__(str(key).lower(), str(value))

    def __getitem__(self, key: str) -> str:
        return super().__getitem__(str(key).lower())

    def __contains__(self, key: object) -> bool:
        return super().__contains__(str(key).lower())

    def get(self, key: str, default: Any = None) -> Any:
        return super().get(str(key).lower(), default)


if not USANDO_FASTAPI_NATIVO:

    class HTTPException(Exception):  # type: ignore[no-redef]
        """Excepción HTTP compatible con FastAPI HTTPException."""

        def __init__(self, status_code: int, detail: Any = "Error HTTP") -> None:
            super().__init__(str(detail))
            self.status_code = int(status_code)
            self.detail = detail

    class Response:  # type: ignore[no-redef]
        """Respuesta HTTP binaria o de texto con headers configurables."""

        def __init__(
            self,
            content: bytes | str = b"",
            status_code: int = 200,
            headers: dict[str, str] | None = None,
            media_type: str | None = None,
        ) -> None:
            self.content = content.encode("utf-8") if isinstance(content, str) else bytes(content or b"")
            self.status_code = int(status_code)
            self.headers = _CaseInsensitiveHeaders(headers)
            if media_type:
                self.headers["content-type"] = media_type

    class UploadFile:  # type: ignore[no-redef]
        """Representación de archivo subido por multipart/form-data en memoria."""

        def __init__(
            self,
            filename: str,
            content: bytes,
            content_type: str = "application/octet-stream",
        ) -> None:
            self.filename = filename
            self._content = bytes(content)
            self.content_type = content_type
            self.file = io.BytesIO(self._content)

        async def read(self) -> bytes:
            return self._content

        def read_sync(self) -> bytes:
            return self._content

    def File(default: Any = ...) -> Any:  # type: ignore[no-redef]
        """Marcador compatible con fastapi.File(...)."""
        return default

    class CORSMiddleware:  # type: ignore[no-redef]
        """Marcador compatible con fastapi.middleware.cors.CORSMiddleware."""

    class _ClientResponse:
        """Objeto respuesta devuelto por TestClient compatible con Starlette/httpx."""

        def __init__(
            self,
            status_code: int,
            content: bytes,
            headers: dict[str, str],
        ) -> None:
            self.status_code = int(status_code)
            self.content = content
            self.headers = _CaseInsensitiveHeaders(headers)

        @property
        def text(self) -> str:
            return self.content.decode("utf-8", errors="replace")

        def json(self) -> Any:
            return json.loads(self.text)

    class _CompatRoute:
        """Ruta compilada con soporte de parámetros dinámicos `{param}` y metadatos OpenAPI."""

        def __init__(
            self,
            method: str,
            path: str,
            endpoint: Callable[..., Any],
            *,
            summary: str | None = None,
            description: str | None = None,
            tags: list[str] | None = None,
            include_in_schema: bool = True,
            response_model: Any = None,
            responses: dict[int | str, dict[str, Any]] | None = None,
        ) -> None:
            self.method = method.upper()
            self.path = path
            self.endpoint = endpoint
            self.summary = summary or (endpoint.__name__.replace("_", " ").capitalize())
            self.description = description or (inspect.getdoc(endpoint) or "")
            self.tags = list(tags or ["General"])
            self.include_in_schema = include_in_schema
            self.response_model = response_model
            self.responses = dict(responses or {})
            self.path_param_names = re.findall(r"\{([A-Za-z_][A-Za-z0-9_]*)\}", path)
            patron = re.sub(r"\{([A-Za-z_][A-Za-z0-9_]*)\}", r"(?P<\1>[^/]+)", path)
            self.regex = re.compile(f"^{patron}$")

    class FastAPI:  # type: ignore[no-redef]
        """Aplicación web ligera compatible con los decoradores FastAPI, OpenAPI 3.1 y TestClient."""

        def __init__(
            self,
            title: str = "API",
            version: str = "1.0.0",
            description: str = "",
            **_: Any,
        ) -> None:
            self.title = title
            self.version = version
            self.description = description
            self._routes: list[_CompatRoute] = []
            self._startup_handlers: list[Callable[[], Any]] = []
            self._startup_executed = False
            self._cors_config: dict[str, Any] = {
                "allow_origins": ["*"],
                "allow_methods": ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
                "allow_headers": ["*"],
                "expose_headers": ["Content-Disposition"],
            }

        def add_middleware(self, middleware_cls: Any, **kwargs: Any) -> None:
            if middleware_cls is CORSMiddleware or getattr(middleware_cls, "__name__", "") == "CORSMiddleware":
                self._cors_config.update(kwargs)

        def on_event(self, event_type: str) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
            def _decorator(fn: Callable[..., Any]) -> Callable[..., Any]:
                if event_type == "startup":
                    self._startup_handlers.append(fn)
                return fn

            return _decorator

        def ensure_startup(self) -> None:
            if self._startup_executed:
                return
            self._startup_executed = True
            for fn in self._startup_handlers:
                res = fn()
                if inspect.isawaitable(res):
                    asyncio.run(res)

        def _add_route(self, method: str, path: str, fn: Callable[..., Any], **kwargs: Any) -> Callable[..., Any]:
            self._routes.append(
                _CompatRoute(
                    method,
                    path,
                    fn,
                    summary=kwargs.get("summary"),
                    description=kwargs.get("description"),
                    tags=kwargs.get("tags"),
                    include_in_schema=bool(kwargs.get("include_in_schema", True)),
                    response_model=kwargs.get("response_model"),
                    responses=kwargs.get("responses"),
                )
            )
            return fn

        def get(self, path: str, **kwargs: Any) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
            return lambda fn: self._add_route("GET", path, fn, **kwargs)

        def post(self, path: str, **kwargs: Any) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
            return lambda fn: self._add_route("POST", path, fn, **kwargs)

        def delete(self, path: str, **kwargs: Any) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
            return lambda fn: self._add_route("DELETE", path, fn, **kwargs)

        def options(self, path: str, **kwargs: Any) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
            return lambda fn: self._add_route("OPTIONS", path, fn, **kwargs)

        def openapi(self) -> dict[str, Any]:
            """Genera especificación OpenAPI 3.1.0 completa con `components.schemas` y ejemplos reales."""
            from ..schemas import obtener_openapi_components_schemas

            paths_spec: dict[str, Any] = {}
            for route in self._routes:
                if not route.include_in_schema:
                    continue
                sig = inspect.signature(route.endpoint)
                params_spec: list[dict[str, Any]] = []
                has_files = False
                for p_name, param in sig.parameters.items():
                    if p_name == "files":
                        has_files = True
                        continue
                    ann_str = str(param.annotation)
                    p_type = "integer" if (param.annotation is int or "int" in ann_str) else "string"
                    is_path = p_name in route.path_param_names
                    param_entry: dict[str, Any] = {
                        "name": p_name,
                        "in": "path" if is_path else "query",
                        "required": is_path or (param.default is inspect.Parameter.empty),
                        "schema": {"type": p_type},
                    }
                    if not is_path and param.default is not inspect.Parameter.empty and param.default is not None:
                        param_entry["schema"]["default"] = param.default
                    params_spec.append(param_entry)

                err_ref = {"$ref": "#/components/schemas/ErrorResponse"}
                resp_200: dict[str, Any] = {"description": "Operación exitosa"}
                if route.response_model is not None and hasattr(route.response_model, "__name__"):
                    resp_200["content"] = {
                        "application/json": {
                            "schema": {"$ref": f"#/components/schemas/{route.response_model.__name__}"}
                        }
                    }

                responses_spec: dict[str, Any] = {
                    "200": resp_200,
                    "400": {
                        "description": "Solicitud inválida o archivo corrupto",
                        "content": {"application/json": {"schema": err_ref}},
                    },
                    "404": {
                        "description": "Expediente o recurso no encontrado",
                        "content": {"application/json": {"schema": err_ref}},
                    },
                }
                for status_key, custom_resp in route.responses.items():
                    s_key = str(status_key)
                    if s_key in responses_spec and isinstance(custom_resp, dict):
                        responses_spec[s_key] = {**responses_spec[s_key], **custom_resp}
                    else:
                        responses_spec[s_key] = custom_resp

                op_spec: dict[str, Any] = {
                    "tags": route.tags,
                    "summary": route.summary,
                    "description": route.description,
                    "parameters": params_spec,
                    "responses": responses_spec,
                }
                if has_files:
                    op_spec["requestBody"] = {
                        "required": True,
                        "content": {
                            "multipart/form-data": {
                                "schema": {
                                    "type": "object",
                                    "properties": {
                                        "files": {
                                            "type": "array",
                                            "items": {"type": "string", "format": "binary"},
                                            "description": "Uno o más archivos (.zip, .pdf, .xml, .xlsx, .m3, .err)",
                                        }
                                    },
                                    "required": ["files"],
                                }
                            }
                        },
                    }
                paths_spec.setdefault(route.path, {})[route.method.lower()] = op_spec

            return {
                "openapi": "3.1.0",
                "info": {
                    "title": self.title,
                    "version": self.version,
                    "description": self.description,
                },
                "paths": paths_spec,
                "components": {
                    "schemas": obtener_openapi_components_schemas(),
                },
            }

        def _cors_headers(self, request_origin: str | None = None) -> dict[str, str]:
            origins = self._cors_config.get("allow_origins", ["*"])
            allow_origin = "*"
            if "*" not in origins and request_origin and request_origin in origins:
                allow_origin = request_origin
            elif "*" not in origins and origins:
                allow_origin = str(origins[0])
            methods = ", ".join(self._cors_config.get("allow_methods", ["GET", "POST", "OPTIONS"]))
            headers = self._cors_config.get("allow_headers", ["*"])
            allow_headers = "*" if "*" in headers else ", ".join(headers)
            expose = self._cors_config.get("expose_headers", ["Content-Disposition"])
            return {
                "access-control-allow-origin": allow_origin,
                "access-control-allow-methods": methods,
                "access-control-allow-headers": allow_headers,
                "access-control-expose-headers": ", ".join(expose) if expose else "Content-Disposition",
            }

        def dispatch(
            self,
            method: str,
            raw_path: str,
            *,
            headers: dict[str, str] | None = None,
            uploaded_files: list[UploadFile] | None = None,
            json_body: Any = None,
            query_params: dict[str, list[str]] | None = None,
        ) -> Response:
            self.ensure_startup()
            req_headers = _CaseInsensitiveHeaders(headers)
            cors = self._cors_headers(req_headers.get("origin"))

            parsed = urlsplit(raw_path)
            path = unquote(parsed.path or "/")
            if query_params is None:
                query_params = parse_qs(parsed.query)

            if method.upper() == "OPTIONS":
                return Response(b"", status_code=200, headers=cors)

            if method.upper() == "GET" and path == "/openapi.json":
                body = json.dumps(self.openapi(), ensure_ascii=False, indent=2).encode("utf-8")
                return Response(body, status_code=200, headers={**cors, "content-type": "application/json; charset=utf-8"})

            if method.upper() == "GET" and path == "/docs":
                html = (
                    "<!DOCTYPE html><html><head><title>" + self.title + " - Swagger UI</title>"
                    '<link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" /></head>'
                    '<body><div id="swagger-ui"></div>'
                    '<script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>'
                    '<script>SwaggerUIBundle({url:"/openapi.json",dom_id:"#swagger-ui"});</script></body></html>'
                ).encode("utf-8")
                return Response(html, status_code=200, headers={**cors, "content-type": "text/html; charset=utf-8"})

            if method.upper() == "GET" and path == "/redoc":
                html = (
                    "<!DOCTYPE html><html><head><title>" + self.title + " - ReDoc</title></head>"
                    '<body><redoc spec-url="/openapi.json"></redoc>'
                    '<script src="https://cdn.redoc.ly/redoc/latest/bundles/redoc.standalone.js"></script></body></html>'
                ).encode("utf-8")
                return Response(html, status_code=200, headers={**cors, "content-type": "text/html; charset=utf-8"})

            matched_route: Optional[_CompatRoute] = None
            path_params: dict[str, str] = {}
            for route in self._routes:
                if route.method != method.upper():
                    continue
                m = route.regex.match(path)
                if m:
                    matched_route = route
                    path_params = m.groupdict()
                    break

            if matched_route is None:
                resp_headers = {**cors, "content-type": "application/json; charset=utf-8"}
                body = json.dumps({"detail": f"Ruta no encontrada: {method} {path}"}, ensure_ascii=False).encode("utf-8")
                return Response(body, status_code=404, headers=resp_headers)

            sig = inspect.signature(matched_route.endpoint)
            call_kwargs: dict[str, Any] = {}
            for param_name, param in sig.parameters.items():
                if param_name in path_params:
                    raw_val = path_params[param_name]
                    ann = param.annotation
                    if ann is int or "int" in str(ann):
                        try:
                            call_kwargs[param_name] = int(raw_val)
                        except ValueError:
                            err_body = json.dumps({"detail": f"Parámetro '{param_name}' inválido"}).encode("utf-8")
                            return Response(err_body, status_code=422, headers={**cors, "content-type": "application/json"})
                    else:
                        call_kwargs[param_name] = raw_val
                elif param_name == "files":
                    call_kwargs[param_name] = list(uploaded_files or [])
                elif param_name in ("payload", "body", "data") and json_body is not None:
                    call_kwargs[param_name] = json_body
                elif param_name in query_params and query_params[param_name]:
                    raw_q = query_params[param_name][0]
                    ann = param.annotation
                    if ann is int or "int" in str(ann):
                        try:
                            call_kwargs[param_name] = int(raw_q)
                        except ValueError:
                            call_kwargs[param_name] = param.default
                    else:
                        call_kwargs[param_name] = raw_q

            try:
                result = matched_route.endpoint(**call_kwargs)
                if inspect.isawaitable(result):
                    result = asyncio.run(result)
            except HTTPException as http_exc:
                err_body = json.dumps({"detail": http_exc.detail}, ensure_ascii=False).encode("utf-8")
                return Response(
                    err_body,
                    status_code=http_exc.status_code,
                    headers={**cors, "content-type": "application/json; charset=utf-8"},
                )
            except Exception as exc:
                err_body = json.dumps({"detail": f"Error interno del servidor: {exc}"}, ensure_ascii=False).encode("utf-8")
                return Response(
                    err_body,
                    status_code=500,
                    headers={**cors, "content-type": "application/json; charset=utf-8"},
                )

            if isinstance(result, Response):
                merged_headers = _CaseInsensitiveHeaders(cors)
                for k, v in result.headers.items():
                    merged_headers[k] = v
                return Response(result.content, status_code=result.status_code, headers=merged_headers)

            if hasattr(result, "model_dump"):
                result = result.model_dump(by_alias=True)

            body = json.dumps(result, ensure_ascii=False).encode("utf-8")
            return Response(
                body,
                status_code=200,
                headers={**cors, "content-type": "application/json; charset=utf-8"},
            )

    class TestClient:
        """Cliente de pruebas síncrono compatible con `starlette.testclient.TestClient`."""

        def __init__(self, app: FastAPI) -> None:
            self.app = app

        @staticmethod
        def _coerce_files(files: Any) -> list[UploadFile]:
            if not files:
                return []
            items: list[tuple[str, Any]] = []
            if isinstance(files, dict):
                for field_name, val in files.items():
                    if isinstance(val, list):
                        for entry in val:
                            items.append((field_name, entry))
                    else:
                        items.append((field_name, val))
            elif isinstance(files, (list, tuple)):
                for entry in files:
                    if isinstance(entry, (list, tuple)) and len(entry) >= 2:
                        items.append((str(entry[0]), entry[1]))

            uploads: list[UploadFile] = []
            for _field, spec in items:
                filename = "archivo.bin"
                content_type = "application/octet-stream"
                raw_obj: Any = spec
                if isinstance(spec, (tuple, list)):
                    if len(spec) >= 1 and spec[0]:
                        filename = str(spec[0])
                    if len(spec) >= 2:
                        raw_obj = spec[1]
                    if len(spec) >= 3 and spec[2]:
                        content_type = str(spec[2])
                if hasattr(raw_obj, "read"):
                    data = raw_obj.read()
                elif isinstance(raw_obj, str):
                    data = raw_obj.encode("utf-8")
                elif isinstance(raw_obj, (bytes, bytearray)):
                    data = bytes(raw_obj)
                else:
                    data = b""
                uploads.append(UploadFile(filename=filename, content=data, content_type=content_type))
            return uploads

        def get(self, url: str, headers: dict[str, str] | None = None, **_: Any) -> _ClientResponse:
            resp = self.app.dispatch("GET", url, headers=headers)
            return _ClientResponse(resp.status_code, resp.content, dict(resp.headers))

        def options(self, url: str, headers: dict[str, str] | None = None, **_: Any) -> _ClientResponse:
            resp = self.app.dispatch("OPTIONS", url, headers=headers)
            return _ClientResponse(resp.status_code, resp.content, dict(resp.headers))

        def post(
            self,
            url: str,
            *,
            files: Any = None,
            json: Any = None,
            headers: dict[str, str] | None = None,
            **_: Any,
        ) -> _ClientResponse:
            uploads = self._coerce_files(files)
            resp = self.app.dispatch("POST", url, headers=headers, uploaded_files=uploads, json_body=json)
            return _ClientResponse(resp.status_code, resp.content, dict(resp.headers))

        def delete(self, url: str, headers: dict[str, str] | None = None, **_: Any) -> _ClientResponse:
            resp = self.app.dispatch("DELETE", url, headers=headers)
            return _ClientResponse(resp.status_code, resp.content, dict(resp.headers))

    # Registrar `starlette.testclient` en sys.modules cuando no existe starlette real
    if "starlette" not in sys.modules:
        starlette_mod = types.ModuleType("starlette")
        testclient_mod = types.ModuleType("starlette.testclient")
        setattr(testclient_mod, "TestClient", TestClient)
        setattr(starlette_mod, "testclient", testclient_mod)
        sys.modules["starlette"] = starlette_mod
        sys.modules["starlette.testclient"] = testclient_mod


def _parse_multipart_body(content_type: str, body: bytes) -> list[UploadFile]:
    """Extrae archivos de una petición HTTP `multipart/form-data` usando biblioteca estándar."""
    if not body or "multipart/form-data" not in content_type.lower():
        return []
    raw_mime = f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("latin-1") + body
    msg = BytesParser(policy=email_default_policy).parsebytes(raw_mime)
    uploads: list[UploadFile] = []
    if not msg.is_multipart():
        return uploads
    for part in msg.iter_parts():
        filename = part.get_filename()
        if not filename:
            continue
        payload = part.get_payload(decode=True)
        if payload is None:
            payload = str(part.get_payload() or "").encode("utf-8")
        ctype = part.get_content_type() or "application/octet-stream"
        uploads.append(UploadFile(filename=filename, content=payload, content_type=ctype))
    return uploads


def serve_http(app: Any, host: str = "0.0.0.0", port: int = 8000) -> None:
    """Inicia el servidor web en `host:port` con uvicorn (si existe) o ThreadingHTTPServer."""
    if USANDO_FASTAPI_NATIVO:
        try:
            import uvicorn

            uvicorn.run(app, host=host, port=port, log_level="info")
            return
        except ImportError:
            pass

    if hasattr(app, "ensure_startup"):
        app.ensure_startup()

    class _Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            # El PipelineLogger ya imprime logs enriquecidos con ANSI y duración.
            return

        def _handle(self, method: str) -> None:
            content_len = int(self.headers.get("Content-Length") or 0)
            body = self.rfile.read(content_len) if content_len > 0 else b""
            ctype = self.headers.get("Content-Type") or ""
            uploads = _parse_multipart_body(ctype, body) if method == "POST" else []
            json_body = None
            if method == "POST" and "application/json" in ctype.lower() and body:
                try:
                    json_body = json.loads(body.decode("utf-8"))
                except json.JSONDecodeError:
                    json_body = None

            req_headers = {k: v for k, v in self.headers.items()}
            resp = app.dispatch(
                method,
                self.path,
                headers=req_headers,
                uploaded_files=uploads,
                json_body=json_body,
            )
            self.send_response(resp.status_code)
            self.send_header("Content-Length", str(len(resp.content)))
            self.send_header("Connection", "close")
            for k, v in resp.headers.items():
                if k.lower() in ("content-length", "connection"):
                    continue
                self.send_header(k, v)
            self.end_headers()
            if resp.content and method != "HEAD":
                self.wfile.write(resp.content)

        def do_GET(self) -> None:
            self._handle("GET")

        def do_POST(self) -> None:
            self._handle("POST")

        def do_DELETE(self) -> None:
            self._handle("DELETE")

        def do_OPTIONS(self) -> None:
            self._handle("OPTIONS")

    httpd = ThreadingHTTPServer((host, port), _Handler)
    print(f"[HTTP-SERVER] Escuchando en http://{host}:{port} (modo compatible Python stdlib)", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()

