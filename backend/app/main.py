"""Servidor API FastAPI para Auditoría Documental Aduanera, Persistencia SQLite y Exportación ZIP."""

from __future__ import annotations

from collections import defaultdict
import hashlib
import json
import os
from pathlib import Path
from threading import Lock
import time
from typing import Any

from .core.database import db_service
from .core.http_compat import (
    CORSMiddleware,
    FastAPI,
    File,
    HTTPException,
    Response,
    UploadFile,
    serve_http,
)
from .core.logger import PipelineLogger
from .schemas import (
    NOMBRES_AMIGABLES_CLASE,
    BitacoraResponse,
    CatalogoClasesResponse,
    CustomsGraphResponse,
    ExpedienteDeleteResponse,
    ExpedienteDetalleResponse,
    ExpedientesListResponse,
    HealthResponse,
)
from .services.auditor_grafo import auditar_expediente
from .services.clasificador_ml import clasificador_service
from .services.exportador_zip import (
    CARPETA_NORMATIVA_POR_CLASE,
    _extraer_alertas_de_grafo,
    _extraer_identidad_expediente,
    construir_zip_ordenado_en_ram,
    planificar_estructura_ordenada,
)
from .services.ingesta_zip import (
    CacheExpedientesService,
    DescriptorArchivo,
    descomprimir_zip_en_ram,
    obtener_extension_literal,
)
from .services.parser_multiformato import parsear_lote_documentos

app = FastAPI(
    title="Comercio App — API de Auditoría Documental y Cálculos Aduanales",
    version="2.0.0",
    description=(
        "API REST v1 para ingesta de expedientes aduanales (.zip, PDF, XML, XLSX, SAAI M3), "
        "clasificación ML en 23 clases documentales, auditoría normativa Anexo 22, cálculos aritméticos "
        "Art. 64/65 LA (Importación y Exportación), persistencia SQLite con bóveda binaria BLOB y "
        "exportación de paquetes .zip ordenados anti-multas."
    ),
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)

_STATE_LOCK = Lock()
_CATALOGO_ENRIQUECIDO: list[dict[str, Any]] | None = None
_LOTES_MEMORIA: dict[str, dict[str, Any]] = {}


def _inicializar_recursos(verbose: bool = False) -> None:
    """Precarga modelo ML, esquema SQLite desde 0 y catálogo demo opcional."""
    global _CATALOGO_ENRIQUECIDO

    with _STATE_LOCK:
        if not clasificador_service.esta_cargado or not clasificador_service._modo_fallback:
            try:
                clasificador_service.cargar_modelo()
            except Exception:
                pass

        if _CATALOGO_ENRIQUECIDO is not None:
            return

        seed_demo_in_db = os.getenv("ENABLE_DEMO_CATALOG", "false").lower() in ("1", "true", "yes")

        try:
            cache = CacheExpedientesService.obtener_o_cargar_cache()
            catalogo_base = cache.listar_expedientes()
        except FileNotFoundError:
            cache = None
            catalogo_base = []

        enriquecido: list[dict[str, Any]] = []
        quiet_logger = PipelineLogger(job_id="catalogo_seed", enable_ansi=False)

        existentes_cat = {
            row["indice_catalogo"]: row
            for row in db_service.listar_expedientes_bd(origen="CATALOGO_48", limit=100)
            if row.get("indice_catalogo") is not None
        }

        for item in catalogo_base:
            idx = int(item["id"])
            nombre = str(item["nombre"])
            docs = cache.obtener_expediente(idx) if cache is not None else []

            if idx in existentes_cat and existentes_cat[idx].get("numero_pedimento"):
                row_bd = existentes_cat[idx]
                score = float(row_bd["score_auditoria"])
                semaforo = str(row_bd["semaforo"])
                identidad = {
                    "numero_pedimento": str(row_bd.get("numero_pedimento") or "NO_DETECTADO"),
                    "patente": str(row_bd.get("patente") or "DESC"),
                    "aduana": str(row_bd.get("aduana") or "DESC"),
                    "cve_pedimento": str(row_bd.get("cve_pedimento") or "DESC"),
                    "rfc": str(row_bd.get("rfc_importador") or "DESC"),
                }
            else:
                grafo = auditar_expediente(docs, nombre, logger=quiet_logger)
                identidad = _extraer_identidad_expediente(docs)
                score, semaforo, alertas = _extraer_alertas_de_grafo(grafo)
                if seed_demo_in_db:
                    db_service.registrar_resumen_catalogo(
                        codigo_lote=f"cat_{idx:02d}_{nombre}",
                        indice_catalogo=idx,
                        zip_raiz=nombre,
                        identidad=identidad,
                        score_auditoria=score,
                        semaforo=semaforo,
                        total_documentos=len(docs),
                        total_alertas=len(alertas),
                        peso_total_kb=float(item.get("peso_total_kb") or 0.0),
                    )

            enriquecido.append({
                "index": idx,
                "id": idx,
                "zip_raiz": nombre,
                "nombre": nombre,
                "pedimento": identidad["numero_pedimento"],
                "patente": identidad["patente"],
                "aduana": identidad["aduana"],
                "cve_pedimento": identidad["cve_pedimento"],
                "rfc": identidad["rfc"],
                "score": score,
                "semaforo": semaforo,
                "total_documentos": int(item["total_documentos"]),
                "peso_total_kb": float(item["peso_total_kb"]),
                "extensiones": item["extensiones"],
            })

        _CATALOGO_ENRIQUECIDO = enriquecido
        if verbose:
            boot_logger = PipelineLogger(job_id="startup", enable_ansi=True)
            boot_logger.success(
                "SISTEMA",
                f"Backend inicializado: BD SQLite lista en '{db_service.db_path.name}' (ENABLE_DEMO_CATALOG={seed_demo_in_db}).",
            )
        db_service.registrar_evento(
            modulo="SISTEMA",
            modulo_frontend="Worker",
            nivel="info",
            accion=f"Servidor inicializado. Esquema SQLite listo ({db_service.db_path.name}).",
            job_id="startup",
        )


@app.on_event("startup")
def on_startup() -> None:
    """Hook de arranque de FastAPI para calentar caché, ML y esquema SQLite."""
    _inicializar_recursos(verbose=True)


def _guardar_lote_en_memoria(
    batch_id: str,
    nombre: str,
    documentos: list[dict[str, Any]],
    grafo: CustomsGraphResponse,
    db_id: int | None = None,
    indice_catalogo: int | None = None,
) -> None:
    registro = {
        "nombre": nombre,
        "documentos": documentos,
        "grafo": grafo,
        "db_id": db_id,
    }
    with _STATE_LOCK:
        _LOTES_MEMORIA[batch_id] = registro
        _LOTES_MEMORIA["ultimo"] = registro
        if db_id is not None:
            _LOTES_MEMORIA[str(db_id)] = registro
        if indice_catalogo is not None:
            _LOTES_MEMORIA[f"cat_{indice_catalogo}"] = registro


@app.get("/", tags=["Sistema"], summary="Información raíz del API")
def root() -> dict[str, Any]:
    """Resumen raíz del servicio API con enlaces a documentación interactiva."""
    return {
        "servicio": "Comercio App — Auditoría Aduanera Inteligente",
        "version": "2.0.0",
        "api_v1": "/api/v1/health",
        "swagger_ui": "/docs",
        "redoc": "/redoc",
        "openapi_schema": "/openapi.json",
    }


@app.get(
    "/api/v1/health",
    tags=["Sistema"],
    summary="Estado de salud del API, Modelo ML y SQLite",
    response_model=HealthResponse,
)
@app.get("/api/health", include_in_schema=False)
def health_check() -> dict[str, Any]:
    """Verifica el estado operativo del motor ML (23 clases), caché RAM y base de datos SQLite."""
    _inicializar_recursos()
    try:
        cache = CacheExpedientesService.obtener_o_cargar_cache()
        exp_disp = cache.total_expedientes
    except FileNotFoundError:
        exp_disp = 0
    return {
        "status": "healthy",
        "version": "2.0.0",
        "modelo_cargado": bool(clasificador_service.esta_cargado),
        "clases_soportadas": len(clasificador_service.clases_soportadas),
        "expedientes_disponibles": exp_disp,
        "database": db_service.obtener_estadisticas_bd(),
    }


@app.get(
    "/api/v1/catalogo/clases",
    tags=["Catálogo Normativo"],
    summary="Catálogo de las 23 clases documentales y 5 carpetas normativas",
    response_model=CatalogoClasesResponse,
)
def obtener_catalogo_clases() -> dict[str, Any]:
    """Devuelve las 23 clases documentales soportadas por el clasificador ML y su carpeta normativa en el .zip."""
    clases = [
        {
            "codigo": codigo,
            "nombre_amigable": nombre,
            "descripcion": descripcion,
            "carpeta_normativa": CARPETA_NORMATIVA_POR_CLASE.get(codigo, "02_Valor_Comercial_y_CFDI"),
        }
        for codigo, (nombre, descripcion) in NOMBRES_AMIGABLES_CLASE.items()
    ]
    carpetas = sorted(set(CARPETA_NORMATIVA_POR_CLASE.values()))
    return {
        "total_clases": len(clases),
        "total_carpetas_normativas": len(carpetas),
        "carpetas_normativas": carpetas,
        "clases": clases,
    }


@app.get("/api/expedientes", include_in_schema=False)
def listar_expedientes_catalogo() -> list[dict[str, Any]]:
    """Alias legacy: lista los 48 expedientes del catálogo demo."""
    _inicializar_recursos()
    assert _CATALOGO_ENRIQUECIDO is not None
    return list(_CATALOGO_ENRIQUECIDO)


@app.get("/api/expedientes/{index}/graph", include_in_schema=False)
def obtener_grafo_catalogo(index: int) -> dict[str, Any]:
    """Genera y persiste el grafo ontológico para un expediente del catálogo (0..47)."""
    _inicializar_recursos()
    cache = CacheExpedientesService.obtener_o_cargar_cache()
    if index < 0 or index >= cache.total_expedientes:
        raise HTTPException(
            status_code=404,
            detail=f"Expediente índice {index} fuera de rango (disponibles: 0..{cache.total_expedientes - 1}).",
        )

    docs = cache.obtener_expediente(index)
    nombre = str((_CATALOGO_ENRIQUECIDO or [])[index]["zip_raiz"]) if _CATALOGO_ENRIQUECIDO else f"expediente_{index}"
    logger = PipelineLogger(job_id=f"catalogo_{index}", enable_ansi=True)
    logger.info("INGESTA-ZIP", f"Recuperando {len(docs)} documentos indexados para '{nombre}' desde caché RAM.")

    clasificados = clasificador_service.clasificar_lote(docs, logger=logger)
    grafo = auditar_expediente(clasificados, nombre_expediente=nombre, logger=logger)

    db_res = db_service.registrar_expediente_auditado(
        codigo_lote=f"cat_{index:02d}_{nombre}",
        zip_raiz=nombre,
        documentos_analizados=clasificados,
        graph_response=grafo,
        origen="CATALOGO_48",
        indice_catalogo=index,
    )
    _guardar_lote_en_memoria(
        batch_id=grafo.batchId,
        nombre=nombre,
        documentos=clasificados,
        grafo=grafo,
        db_id=db_res["expediente_id"],
        indice_catalogo=index,
    )

    payload = grafo.model_dump(by_alias=True)
    payload["expediente_db_id"] = db_res["expediente_id"]
    payload["identidad"] = db_res["identidad"]
    return payload


@app.post(
    "/api/v1/expedientes/analizar",
    tags=["Expedientes"],
    summary="Ingestar, clasificar, auditar y calcular liquidación aduanal de un lote o .zip",
    response_model=CustomsGraphResponse,
)
@app.post("/api/analyze", include_in_schema=False)
async def analizar_lote_subido(files: list[UploadFile] = File(default=[])) -> dict[str, Any]:
    """Ingesta archivos/ZIPs en RAM, parsea en paralelo, clasifica en 23 clases, audita y guarda en SQLite."""
    _inicializar_recursos()
    if not files:
        raise HTTPException(status_code=400, detail="No se recibieron archivos para analizar.")

    t0_total = time.perf_counter()
    job_id = f"job_{int(time.time() * 1000)}"
    logger = PipelineLogger(job_id=job_id, enable_ansi=True)
    logger.info("SISTEMA", f"Iniciando ingesta de {len(files)} archivo(s) recibido(s) vía API.")

    descriptores: list[DescriptorArchivo] = []
    nombres_subidos: list[str] = []

    with logger.step("INGESTA-ZIP", "Descomprimiendo y validando carga útil 100% en RAM (io.BytesIO)") as step_ctx:
        for idx, up_file in enumerate(files):
            raw_bytes = await up_file.read()
            fname = Path(up_file.filename or f"archivo_{idx}.bin").name
            nombres_subidos.append(fname)
            ext = obtener_extension_literal(fname)

            if ext == ".zip":
                internos = descomprimir_zip_en_ram(raw_bytes, fname)
                if not internos:
                    raise HTTPException(
                        status_code=400,
                        detail=f"El archivo ZIP '{fname}' está vacío, corrupto o no contiene documentos válidos.",
                    )
                descriptores.extend(internos)
            else:
                sha = hashlib.sha256(raw_bytes).hexdigest()
                descriptores.append(
                    DescriptorArchivo(
                        archivo=fname,
                        extension=ext,
                        peso_kb=round(len(raw_bytes) / 1024.0, 2),
                        hash_sha256=sha,
                        ruta_interna=up_file.filename or fname,
                        zip_raiz=fname,
                        zip_anidado=None,
                        file_bytes=raw_bytes,
                    )
                )
        step_ctx["done_msg"] = f"Desempaque en RAM listo: {len(descriptores)} documento(s) extraído(s)."

    if not descriptores:
        raise HTTPException(status_code=400, detail="No se extrajeron documentos válidos del lote subido.")

    # Cola indexada por SHA-256 para preservar exactamente los bytes originales por archivo
    bytes_por_hash: dict[str, list[DescriptorArchivo]] = defaultdict(list)
    for d in descriptores:
        bytes_por_hash[d.hash_sha256.lower()].append(d)

    parsed_docs = parsear_lote_documentos(descriptores, logger=logger)
    docs_con_bytes: list[dict[str, Any]] = []
    for p_doc in parsed_docs:
        d_dict = dict(p_doc)
        h = str(d_dict.get("hash_sha256") or "").lower()
        if h in bytes_por_hash and bytes_por_hash[h]:
            orig_desc = bytes_por_hash[h].pop(0)
            d_dict["file_bytes"] = orig_desc.file_bytes
            d_dict["ruta_interna"] = orig_desc.ruta_interna
        docs_con_bytes.append(d_dict)

    clasificados = clasificador_service.clasificar_lote(docs_con_bytes, logger=logger)

    if len(nombres_subidos) == 1:
        nombre_lote = nombres_subidos[0]
    else:
        nombre_lote = f"{nombres_subidos[0]} (+{len(nombres_subidos) - 1} archivos)"

    grafo = auditar_expediente(clasificados, nombre_expediente=nombre_lote, logger=logger)
    grafo.batchId = f"batch_upload_{job_id}"

    # Reasignar métricas de duración global completa e incluir todas las entradas del logger
    dur_total_ms = round((time.perf_counter() - t0_total) * 1000.0, 2)
    plan = planificar_estructura_ordenada(
        clasificados,
        num_pedimento=_extraer_identidad_expediente(clasificados)["numero_pedimento"],
    )

    db_res = db_service.registrar_expediente_auditado(
        codigo_lote=grafo.batchId,
        zip_raiz=nombre_lote,
        documentos_analizados=clasificados,
        graph_response=grafo,
        origen="INGESTA_USUARIO",
        indice_catalogo=None,
        mapa_ordenado=plan,
        registrar_logs_pipeline=True,
    )
    db_service.registrar_evento(
        modulo="SISTEMA",
        modulo_frontend="Worker",
        nivel="success",
        accion=f"Expediente '{nombre_lote}' guardado en SQLite (ID #{db_res['expediente_id']}) | Score {db_res['score_auditoria']}%.",
        duracion_ms=dur_total_ms,
        expediente_id=db_res["expediente_id"],
        job_id=job_id,
    )

    _guardar_lote_en_memoria(
        batch_id=grafo.batchId,
        nombre=nombre_lote,
        documentos=clasificados,
        grafo=grafo,
        db_id=db_res["expediente_id"],
    )

    logger.success(
        "SISTEMA",
        f"Pipeline end-to-end completado y persistido en BD (ID #{db_res['expediente_id']}).",
        duration_ms=dur_total_ms,
    )

    payload = grafo.model_dump(by_alias=True)
    payload["expediente_db_id"] = db_res["expediente_id"]
    payload["identidad"] = db_res["identidad"]
    payload["estructura_ordenada"] = plan
    return payload


@app.get(
    "/api/v1/expedientes/{identificador}/exportar-zip",
    tags=["Expedientes"],
    summary="Descargar expediente organizado en .zip con archivos originales intactos",
    responses={
        200: {
            "description": "Archivo .zip binario con las 5 carpetas normativas, archivos originales intactos, dictamen JSON e índice TXT.",
            "headers": {
                "Content-Disposition": {
                    "description": 'Nombre sugerido del archivo, ej. attachment; filename="EXPEDIENTE_6090646_MME080328NM0_ORDENADO.zip"',
                    "schema": {"type": "string"},
                }
            },
            "content": {
                "application/zip": {
                    "schema": {"type": "string", "format": "binary"}
                }
            },
        }
    },
)
@app.get("/api/expedientes/{identificador}/exportar-zip", include_in_schema=False)
def exportar_expediente_ordenado(identificador: str) -> Response:
    """Organiza documentos por carpetas normativas y devuelve un ZIP descargable anti-multas."""
    _inicializar_recursos()
    logger = PipelineLogger(job_id=f"export_{identificador}", enable_ansi=True)

    lote = None
    with _STATE_LOCK:
        lote = _LOTES_MEMORIA.get(identificador) or _LOTES_MEMORIA.get(f"cat_{identificador}")

    docs: list[dict[str, Any]] = []
    grafo: CustomsGraphResponse | None = None
    nombre_exp = identificador
    db_exp_id: int | None = None
    identidad_bd: dict[str, str] | None = None

    if lote is not None:
        docs = lote["documentos"]
        grafo = lote["grafo"]
        nombre_exp = lote["nombre"]
        db_exp_id = lote.get("db_id")
    # 1. Priorizar siempre un expediente guardado en SQLite (con sus binarios originales en `archivos_binarios`)
    if not docs:
        row_bd = db_service.obtener_expediente_bd(identificador, incluir_binarios=True)
        if row_bd is not None and row_bd.get("documentos"):
            db_exp_id = int(row_bd["id"])
            nombre_exp = str(row_bd["zip_raiz"])
            identidad_bd = {
                "numero_pedimento": str(row_bd.get("numero_pedimento") or "SIN_PEDIMENTO"),
                "patente": str(row_bd.get("patente") or "DESC"),
                "aduana": str(row_bd.get("aduana") or "DESC"),
                "cve_pedimento": str(row_bd.get("cve_pedimento") or "DESC"),
                "rfc": str(row_bd.get("rfc_importador") or "SIN_RFC"),
            }
            docs = [
                {
                    "archivo": d["nombre_original"],
                    "ruta_interna": d.get("ruta_interna") or d["nombre_original"],
                    "extension": d.get("extension") or ".txt",
                    "peso_kb": float(d.get("peso_kb") or 0.0),
                    "hash_sha256": d.get("sha256") or "N/A",
                    "clase_documento": d["clase_ml"],
                    "confianza_pct": float(d.get("confianza_pct") or 100.0),
                    "texto_crudo": "",
                    "file_bytes": d.get("file_bytes"),
                }
                for d in row_bd.get("documentos", [])
            ]
            if row_bd.get("grafo_json"):
                try:
                    grafo = json.loads(row_bd["grafo_json"])  # type: ignore[assignment]
                except Exception:
                    grafo = auditar_expediente(docs, nombre_exp)

    # 2. Fallback a catálogo demo por índice (0..47) solo si no era un expediente con documentos en SQLite
    if not docs and identificador.isdigit():
        idx = int(identificador)
        try:
            cache = CacheExpedientesService.obtener_o_cargar_cache()
            if 0 <= idx < cache.total_expedientes:
                raw_docs = cache.obtener_expediente(idx)
                nombre_exp = str((_CATALOGO_ENRIQUECIDO or [])[idx]["zip_raiz"]) if _CATALOGO_ENRIQUECIDO else f"expediente_{idx}"
                docs = clasificador_service.clasificar_lote(raw_docs)
                grafo = auditar_expediente(docs, nombre_exp)
        except FileNotFoundError:
            pass

    if not docs:
        raise HTTPException(
            status_code=404,
            detail=f"No se encontró el expediente '{identificador}' para exportar.",
        )

    zip_bytes, zip_filename, resumen = construir_zip_ordenado_en_ram(
        nombre_expediente=nombre_exp,
        documentos_analizados=docs,
        graph_response=grafo,
        logger=logger,
        identidad_override=identidad_bd,
    )
    db_service.registrar_evento(
        modulo="EXPORTADOR-ZIP",
        modulo_frontend="Worker",
        nivel="success",
        accion=(
            f"Exportado ZIP anti-multas '{zip_filename}' "
            f"({resumen['total_documentos']} docs en {resumen['total_carpetas']} carpetas, {resumen['tamano_kb']} KB)."
        ),
        expediente_id=db_exp_id,
        job_id=logger.job_id,
        detalle={
            "nombre_zip": zip_filename,
            "total_documentos": resumen["total_documentos"],
            "total_carpetas": resumen["total_carpetas"],
        },
    )

    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{zip_filename}"',
            "Access-Control-Expose-Headers": "Content-Disposition",
        },
    )


@app.get(
    "/api/v1/expedientes",
    tags=["Expedientes"],
    summary="Listar expedientes guardados en SQLite con filtros opcionales",
    response_model=ExpedientesListResponse,
)
def listar_expedientes_v1(
    semaforo: str | None = None,
    cve_pedimento: str | None = None,
    q: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    """Lista expedientes persistidos en SQLite filtrables por semáforo, clave de pedimento o texto libre."""
    _inicializar_recursos()
    items = db_service.listar_expedientes_bd(
        semaforo=semaforo,
        cve_pedimento=cve_pedimento,
        q=q,
        limit=limit,
        offset=offset,
    )
    return {
        "total": len(items),
        "limit": limit,
        "offset": offset,
        "estadisticas": db_service.obtener_estadisticas_bd(),
        "items": items,
    }


@app.get(
    "/api/v1/expedientes/{db_id}",
    tags=["Expedientes"],
    summary="Obtener detalle completo, grafo, documentos y cálculos de un expediente en SQLite",
    response_model=ExpedienteDetalleResponse,
)
def obtener_detalle_expediente_v1(db_id: int) -> dict[str, Any]:
    """Devuelve la cabecera, lista de documentos clasificados, hallazgos y grafo completo de un expediente."""
    _inicializar_recursos()
    row = db_service.obtener_expediente_bd(db_id, incluir_binarios=False)
    if row is None:
        raise HTTPException(status_code=404, detail=f"Expediente #{db_id} no encontrado en SQLite.")

    grafo_dict = json.loads(row["grafo_json"]) if row.get("grafo_json") else None
    cabecera = {k: v for k, v in row.items() if k not in ("grafo_json", "documentos", "hallazgos")}
    return {
        "expediente": cabecera,
        "documentos": row.get("documentos", []),
        "hallazgos": row.get("hallazgos", []),
        "calculo_aduanal": grafo_dict.get("calculo_aduanal") if isinstance(grafo_dict, dict) else None,
        "grafo": grafo_dict,
    }


@app.delete(
    "/api/v1/expedientes/{db_id}",
    tags=["Expedientes"],
    summary="Eliminar un expediente de SQLite",
    response_model=ExpedienteDeleteResponse,
)
def eliminar_expediente_v1(db_id: int) -> dict[str, Any]:
    """Elimina un expediente de SQLite junto con sus documentos y hallazgos en cascada."""
    _inicializar_recursos()
    eliminado = db_service.eliminar_expediente_bd(db_id)
    if eliminado is None:
        raise HTTPException(status_code=404, detail=f"Expediente #{db_id} no encontrado.")

    with _STATE_LOCK:
        _LOTES_MEMORIA.pop(str(db_id), None)
        _LOTES_MEMORIA.pop(str(eliminado.get("codigo_lote") or ""), None)

    db_service.registrar_evento(
        modulo="SISTEMA",
        modulo_frontend="Worker",
        nivel="warn",
        accion=f"Expediente #{db_id} ('{eliminado['zip_raiz']}') eliminado vía DELETE /api/v1/expedientes/{db_id}.",
    )
    return {"eliminado": True, "expediente": eliminado}


@app.get(
    "/api/v1/bitacora",
    tags=["Auditoría y Bitácora"],
    summary="Consultar bitácora persistente de operaciones (Audit Trail SQLite)",
    response_model=BitacoraResponse,
)
@app.get("/api/db/bitacora", include_in_schema=False)
def consultar_bitacora_bd(
    limit: int = 120,
    expediente_id: int | None = None,
    modulo: str | None = None,
    nivel: str | None = None,
) -> dict[str, Any]:
    """Retorna la bitácora persistente de operaciones almacenada en SQLite con filtros opcionales."""
    _inicializar_recursos()
    return {
        "estadisticas": db_service.obtener_estadisticas_bd(),
        "eventos": db_service.obtener_bitacora(
            limit=limit,
            expediente_id=expediente_id,
            modulo=modulo,
            nivel=nivel,
        ),
    }


@app.get("/api/db/expedientes", include_in_schema=False)
def consultar_expedientes_bd() -> dict[str, Any]:
    """Alias legacy: devuelve estadísticas de SQLite y expedientes recientes."""
    _inicializar_recursos()
    return {
        "estadisticas": db_service.obtener_estadisticas_bd(),
        "expedientes_usuario": db_service.listar_expedientes_bd(origen="INGESTA_USUARIO", limit=50),
        "expedientes_recientes": db_service.listar_expedientes_bd(limit=60),
    }


@app.get("/api/db/expedientes/{db_id}/graph", include_in_schema=False)
def consultar_grafo_bd(db_id: int) -> dict[str, Any]:
    """Alias legacy: recupera el grafo completo de un expediente guardado previamente en SQLite."""
    _inicializar_recursos()
    row = db_service.obtener_expediente_bd(db_id)
    if row is None:
        raise HTTPException(status_code=404, detail=f"Expediente BD #{db_id} no encontrado.")

    if row.get("grafo_json"):
        payload = json.loads(row["grafo_json"])
        payload["expediente_db_id"] = row["id"]
        db_service.registrar_evento(
            modulo="SISTEMA",
            modulo_frontend="Worker",
            nivel="info",
            accion=f"Consulta desde historial SQLite del expediente #{row['id']} ('{row['zip_raiz']}').",
            expediente_id=row["id"],
        )
        return payload

    if row.get("indice_catalogo") is not None:
        return obtener_grafo_catalogo(int(row["indice_catalogo"]))

    raise HTTPException(status_code=404, detail=f"El expediente BD #{db_id} no contiene grafo serializado.")


if __name__ == "__main__":
    _inicializar_recursos(verbose=True)
    serve_http(app, host="0.0.0.0", port=8000)
