"""Capa de persistencia relacional en SQLite, Bóveda BLOB y Bitácora del Sistema (Audit Trail).

Implementa 5 tablas normalizadas con integridad referencial (ON DELETE CASCADE / SET NULL):
1. `expedientes`: Cabecera operativa de despachos (pedimento, clave, RFC, score, semáforo y grafo JSON).
2. `documentos_expediente`: Inventario clasificado por ML con ruta normativa y nombre estandarizado.
3. `archivos_binarios`: Bóveda deduplicada por SHA-256 con los bytes originales intactos (PDF, XML, XLSX, M3).
4. `hallazgos_auditoria`: Infracciones preventivas y omisiones detectadas (Art. 36-A / 59 LA).
5. `bitacora_operaciones`: Registro persistente de cada acción ejecutada por el sistema.
"""

from __future__ import annotations

import json
import os
import sqlite3
from datetime import datetime
from pathlib import Path
from threading import Lock
from typing import Any, Optional

from ..schemas import CustomsGraphResponse
from .logger import obtener_ram_mb

_DEFAULT_DB_PATH = Path(__file__).resolve().parents[2] / "aduana_sistema.db"


def _utc_now_iso() -> str:
    return datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ")


class DatabaseService:
    """Gestor SQLite con soporte concurrente, esquema relacional y bitácora de operaciones."""

    def __init__(self, db_path: str | Path | None = None) -> None:
        env_path = os.getenv("ADUANA_DB_PATH")
        self.db_path: Path = Path(db_path or env_path or _DEFAULT_DB_PATH)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = Lock()
        self.inicializar_esquema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=15.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA journal_mode = WAL;")
        return conn

    def inicializar_esquema(self) -> None:
        """Crea tablas e índices en SQLite de forma idempotente."""
        with self._lock:
            with self._connect() as conn:
                conn.executescript(
                    """
                    CREATE TABLE IF NOT EXISTS expedientes (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        codigo_lote TEXT UNIQUE NOT NULL,
                        origen TEXT NOT NULL,
                        indice_catalogo INTEGER,
                        zip_raiz TEXT NOT NULL,
                        numero_pedimento TEXT NOT NULL,
                        patente TEXT,
                        aduana TEXT,
                        cve_pedimento TEXT,
                        rfc_importador TEXT,
                        score_auditoria REAL NOT NULL,
                        semaforo TEXT NOT NULL,
                        total_documentos INTEGER NOT NULL DEFAULT 0,
                        total_alertas INTEGER NOT NULL DEFAULT 0,
                        peso_total_kb REAL NOT NULL DEFAULT 0.0,
                        grafo_json TEXT,
                        creado_en TEXT NOT NULL,
                        actualizado_en TEXT NOT NULL
                    );

                    CREATE INDEX IF NOT EXISTS idx_expedientes_origen
                        ON expedientes(origen);
                    CREATE INDEX IF NOT EXISTS idx_expedientes_indice_cat
                        ON expedientes(indice_catalogo);

                    CREATE TABLE IF NOT EXISTS documentos_expediente (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        expediente_id INTEGER NOT NULL REFERENCES expedientes(id) ON DELETE CASCADE,
                        sha256 TEXT,
                        nombre_original TEXT NOT NULL,
                        ruta_interna TEXT,
                        extension TEXT,
                        peso_kb REAL DEFAULT 0.0,
                        num_paginas INTEGER DEFAULT 1,
                        clase_ml TEXT NOT NULL,
                        nombre_amigable TEXT,
                        confianza_pct REAL DEFAULT 100.0,
                        carpeta_normativa TEXT NOT NULL,
                        nombre_estandarizado TEXT NOT NULL,
                        estatus_nodo TEXT DEFAULT 'ok',
                        tiene_binario INTEGER NOT NULL DEFAULT 0,
                        creado_en TEXT NOT NULL
                    );

                    CREATE INDEX IF NOT EXISTS idx_docs_expediente
                        ON documentos_expediente(expediente_id);
                    CREATE INDEX IF NOT EXISTS idx_docs_sha256
                        ON documentos_expediente(sha256);

                    CREATE TABLE IF NOT EXISTS archivos_binarios (
                        sha256 TEXT PRIMARY KEY,
                        nombre_original TEXT,
                        extension TEXT,
                        tamano_bytes INTEGER NOT NULL,
                        contenido BLOB NOT NULL,
                        creado_en TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS hallazgos_auditoria (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        expediente_id INTEGER NOT NULL REFERENCES expedientes(id) ON DELETE CASCADE,
                        nodo_id TEXT,
                        codigo_regla TEXT NOT NULL,
                        titulo TEXT NOT NULL,
                        descripcion TEXT,
                        fundamento_legal TEXT,
                        sancion_estimada TEXT,
                        nivel_riesgo TEXT NOT NULL,
                        creado_en TEXT NOT NULL
                    );

                    CREATE INDEX IF NOT EXISTS idx_hallazgos_expediente
                        ON hallazgos_auditoria(expediente_id);

                    CREATE TABLE IF NOT EXISTS bitacora_operaciones (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        expediente_id INTEGER REFERENCES expedientes(id) ON DELETE SET NULL,
                        job_id TEXT,
                        timestamp TEXT NOT NULL,
                        modulo TEXT NOT NULL,
                        modulo_frontend TEXT NOT NULL,
                        nivel TEXT NOT NULL,
                        accion TEXT NOT NULL,
                        duracion_ms REAL,
                        ram_mb REAL DEFAULT 0.0,
                        detalle_json TEXT
                    );

                    CREATE INDEX IF NOT EXISTS idx_bitacora_expediente
                        ON bitacora_operaciones(expediente_id);
                    """
                )
                cols_doc = {
                    row["name"]
                    for row in conn.execute("PRAGMA table_info(documentos_expediente)").fetchall()
                }
                if "tiene_binario" not in cols_doc:
                    conn.execute(
                        "ALTER TABLE documentos_expediente ADD COLUMN tiene_binario INTEGER NOT NULL DEFAULT 0"
                    )
                conn.commit()

    def guardar_binario(
        self,
        sha256: str,
        contenido: bytes | bytearray,
        nombre_original: str = "",
        extension: str = "",
    ) -> bool:
        """Almacena los bytes originales de un archivo en `archivos_binarios` deduplicado por SHA-256."""
        sha_clean = (sha256 or "").strip().lower()
        if not sha_clean or sha_clean == "n/a" or not contenido:
            return False
        raw = bytes(contenido)
        ahora = _utc_now_iso()
        with self._lock:
            with self._connect() as conn:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO archivos_binarios (
                        sha256, nombre_original, extension, tamano_bytes, contenido, creado_en
                    ) VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (sha_clean, nombre_original, extension, len(raw), sqlite3.Binary(raw), ahora),
                )
                conn.commit()
        return True

    def obtener_binario(self, sha256: str) -> Optional[bytes]:
        """Recupera los bytes originales de un documento desde SQLite dado su SHA-256."""
        sha_clean = (sha256 or "").strip().lower()
        if not sha_clean or sha_clean == "n/a":
            return None
        with self._lock:
            with self._connect() as conn:
                row = conn.execute(
                    "SELECT contenido FROM archivos_binarios WHERE sha256 = ?",
                    (sha_clean,),
                ).fetchone()
                return bytes(row["contenido"]) if row and row["contenido"] is not None else None

    def obtener_binarios_lote(self, hashes: list[str]) -> dict[str, bytes]:
        """Recupera en una sola consulta SQL todos los binarios asociados a una lista de hashes SHA-256."""
        limpios = sorted({(h or "").strip().lower() for h in hashes if h and h.strip().lower() != "n/a"})
        if not limpios:
            return {}
        placeholders = ",".join("?" for _ in limpios)
        with self._lock:
            with self._connect() as conn:
                rows = conn.execute(
                    f"SELECT sha256, contenido FROM archivos_binarios WHERE sha256 IN ({placeholders})",
                    tuple(limpios),
                ).fetchall()
                return {
                    str(r["sha256"]).lower(): bytes(r["contenido"])
                    for r in rows
                    if r["contenido"] is not None
                }

    def registrar_evento(
        self,
        modulo: str,
        accion: str,
        nivel: str = "info",
        duracion_ms: float | None = None,
        ram_mb: float | None = None,
        expediente_id: int | None = None,
        job_id: str = "sistema",
        modulo_frontend: str = "Worker",
        detalle: dict[str, Any] | list[Any] | str | None = None,
    ) -> int:
        """Inserta un registro de auditoría en bitacora_operaciones."""
        ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S.%f")[:-3]
        ram_val = float(ram_mb) if ram_mb is not None else obtener_ram_mb()
        detalle_str = (
            json.dumps(detalle, ensure_ascii=False)
            if isinstance(detalle, (dict, list))
            else (str(detalle) if detalle is not None else None)
        )
        with self._lock:
            with self._connect() as conn:
                cur = conn.execute(
                    """
                    INSERT INTO bitacora_operaciones (
                        expediente_id, job_id, timestamp, modulo, modulo_frontend,
                        nivel, accion, duracion_ms, ram_mb, detalle_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        expediente_id,
                        job_id,
                        ts,
                        modulo,
                        modulo_frontend,
                        nivel,
                        accion,
                        round(float(duracion_ms), 2) if duracion_ms is not None else None,
                        round(ram_val, 2),
                        detalle_str,
                    ),
                )
                conn.commit()
                return int(cur.lastrowid or 0)

    def registrar_resumen_catalogo(
        self,
        codigo_lote: str,
        indice_catalogo: int,
        zip_raiz: str,
        identidad: dict[str, str],
        score_auditoria: float,
        semaforo: str,
        total_documentos: int,
        total_alertas: int,
        peso_total_kb: float,
    ) -> int:
        """Inserta o actualiza el resumen de un expediente del catálogo de 48 ZIPs sin borrar su grafo."""
        ahora = _utc_now_iso()
        with self._lock:
            with self._connect() as conn:
                row = conn.execute(
                    "SELECT id FROM expedientes WHERE codigo_lote = ?",
                    (codigo_lote,),
                ).fetchone()
                if row:
                    exp_id = int(row["id"])
                    conn.execute(
                        """
                        UPDATE expedientes SET
                            origen = 'CATALOGO_48',
                            indice_catalogo = ?,
                            zip_raiz = ?,
                            numero_pedimento = ?,
                            patente = ?,
                            aduana = ?,
                            cve_pedimento = ?,
                            rfc_importador = ?,
                            score_auditoria = ?,
                            semaforo = ?,
                            total_documentos = ?,
                            total_alertas = ?,
                            peso_total_kb = ?,
                            actualizado_en = ?
                        WHERE id = ?
                        """,
                        (
                            indice_catalogo,
                            zip_raiz,
                            identidad.get("numero_pedimento", "NO_DETECTADO"),
                            identidad.get("patente", "DESC"),
                            identidad.get("aduana", "DESC"),
                            identidad.get("cve_pedimento", "DESC"),
                            identidad.get("rfc", "DESC"),
                            round(float(score_auditoria), 1),
                            semaforo,
                            int(total_documentos),
                            int(total_alertas),
                            round(float(peso_total_kb), 2),
                            ahora,
                            exp_id,
                        ),
                    )
                else:
                    cur = conn.execute(
                        """
                        INSERT INTO expedientes (
                            codigo_lote, origen, indice_catalogo, zip_raiz,
                            numero_pedimento, patente, aduana, cve_pedimento, rfc_importador,
                            score_auditoria, semaforo, total_documentos, total_alertas,
                            peso_total_kb, grafo_json, creado_en, actualizado_en
                        ) VALUES (?, 'CATALOGO_48', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
                        """,
                        (
                            codigo_lote,
                            indice_catalogo,
                            zip_raiz,
                            identidad.get("numero_pedimento", "NO_DETECTADO"),
                            identidad.get("patente", "DESC"),
                            identidad.get("aduana", "DESC"),
                            identidad.get("cve_pedimento", "DESC"),
                            identidad.get("rfc", "DESC"),
                            round(float(score_auditoria), 1),
                            semaforo,
                            int(total_documentos),
                            int(total_alertas),
                            round(float(peso_total_kb), 2),
                            ahora,
                            ahora,
                        ),
                    )
                    exp_id = int(cur.lastrowid or 0)
                conn.commit()
                return exp_id

    def registrar_expediente_auditado(
        self,
        codigo_lote: str,
        zip_raiz: str,
        documentos_analizados: list[dict[str, Any]],
        graph_response: CustomsGraphResponse,
        origen: str = "INGESTA_USUARIO",
        indice_catalogo: int | None = None,
        mapa_ordenado: list[dict[str, Any]] | None = None,
        registrar_logs_pipeline: bool = True,
    ) -> dict[str, Any]:
        """Persiste en SQLite el expediente completo, sus documentos, hallazgos y bitácora."""
        from ..services.exportador_zip import (
            _extraer_alertas_de_grafo,
            _extraer_identidad_expediente,
            planificar_estructura_ordenada,
        )

        ahora = _utc_now_iso()
        identidad = _extraer_identidad_expediente(documentos_analizados)
        if mapa_ordenado is None:
            mapa_ordenado = planificar_estructura_ordenada(
                documentos_analizados,
                num_pedimento=identidad["numero_pedimento"],
            )

        score, semaforo, alertas = _extraer_alertas_de_grafo(graph_response)
        peso_total_kb = round(sum(float(d.get("peso_kb") or 0.0) for d in documentos_analizados), 2)
        grafo_payload = graph_response.model_dump(by_alias=True)
        grafo_json_str = json.dumps(grafo_payload, ensure_ascii=False)

        # Mapa auxiliar de estatus por índice de documento -> estatus de nodo
        estatus_por_idx: dict[int, str] = {}
        for node in graph_response.nodes:
            if node.id.startswith("node_"):
                partes = node.id.split("_")
                if len(partes) >= 2 and partes[1].isdigit():
                    estatus_por_idx[int(partes[1])] = str(node.status)

        with self._lock:
            with self._connect() as conn:
                row = conn.execute(
                    "SELECT id FROM expedientes WHERE codigo_lote = ?",
                    (codigo_lote,),
                ).fetchone()

                if row:
                    exp_id = int(row["id"])
                    conn.execute(
                        """
                        UPDATE expedientes SET
                            origen = ?,
                            indice_catalogo = ?,
                            zip_raiz = ?,
                            numero_pedimento = ?,
                            patente = ?,
                            aduana = ?,
                            cve_pedimento = ?,
                            rfc_importador = ?,
                            score_auditoria = ?,
                            semaforo = ?,
                            total_documentos = ?,
                            total_alertas = ?,
                            peso_total_kb = ?,
                            grafo_json = ?,
                            actualizado_en = ?
                        WHERE id = ?
                        """,
                        (
                            origen,
                            indice_catalogo,
                            zip_raiz,
                            identidad["numero_pedimento"],
                            identidad["patente"],
                            identidad["aduana"],
                            identidad["cve_pedimento"],
                            identidad["rfc"],
                            score,
                            semaforo,
                            len(documentos_analizados),
                            len(alertas),
                            peso_total_kb,
                            grafo_json_str,
                            ahora,
                            exp_id,
                        ),
                    )
                else:
                    cur = conn.execute(
                        """
                        INSERT INTO expedientes (
                            codigo_lote, origen, indice_catalogo, zip_raiz,
                            numero_pedimento, patente, aduana, cve_pedimento, rfc_importador,
                            score_auditoria, semaforo, total_documentos, total_alertas,
                            peso_total_kb, grafo_json, creado_en, actualizado_en
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            codigo_lote,
                            origen,
                            indice_catalogo,
                            zip_raiz,
                            identidad["numero_pedimento"],
                            identidad["patente"],
                            identidad["aduana"],
                            identidad["cve_pedimento"],
                            identidad["rfc"],
                            score,
                            semaforo,
                            len(documentos_analizados),
                            len(alertas),
                            peso_total_kb,
                            grafo_json_str,
                            ahora,
                            ahora,
                        ),
                    )
                    exp_id = int(cur.lastrowid or 0)

                conn.execute("DELETE FROM documentos_expediente WHERE expediente_id = ?", (exp_id,))
                conn.execute("DELETE FROM hallazgos_auditoria WHERE expediente_id = ?", (exp_id,))

                for item in mapa_ordenado:
                    doc_orig = documentos_analizados[item["index"]]
                    sha_doc = str(item.get("sha256") or "").strip().lower()
                    raw_bytes = doc_orig.get("file_bytes")
                    tiene_bin = 0
                    if isinstance(raw_bytes, (bytes, bytearray)) and len(raw_bytes) > 0 and sha_doc and sha_doc != "n/a":
                        raw_b = bytes(raw_bytes)
                        conn.execute(
                            """
                            INSERT OR IGNORE INTO archivos_binarios (
                                sha256, nombre_original, extension, tamano_bytes, contenido, creado_en
                            ) VALUES (?, ?, ?, ?, ?, ?)
                            """,
                            (
                                sha_doc,
                                item["archivo_original"],
                                item["extension"],
                                len(raw_b),
                                sqlite3.Binary(raw_b),
                                ahora,
                            ),
                        )
                        tiene_bin = 1
                    elif sha_doc and sha_doc != "n/a":
                        existe_blob = conn.execute(
                            "SELECT 1 FROM archivos_binarios WHERE sha256 = ?",
                            (sha_doc,),
                        ).fetchone()
                        tiene_bin = 1 if existe_blob else 0

                    conn.execute(
                        """
                        INSERT INTO documentos_expediente (
                            expediente_id, sha256, nombre_original, ruta_interna, extension,
                            peso_kb, num_paginas, clase_ml, nombre_amigable, confianza_pct,
                            carpeta_normativa, nombre_estandarizado, estatus_nodo, tiene_binario, creado_en
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            exp_id,
                            sha_doc if sha_doc else item["sha256"],
                            item["archivo_original"],
                            item["ruta_interna_origen"],
                            item["extension"],
                            item["peso_kb"],
                            int(doc_orig.get("num_paginas") or 1),
                            item["clase_documento"],
                            item["nombre_amigable"],
                            item["confianza_pct"],
                            item["carpeta_normativa"],
                            item["nombre_estandarizado"],
                            estatus_por_idx.get(item["index"], "ok"),
                            tiene_bin,
                            ahora,
                        ),
                    )

                for al in alertas:
                    conn.execute(
                        """
                        INSERT INTO hallazgos_auditoria (
                            expediente_id, nodo_id, codigo_regla, titulo, descripcion,
                            fundamento_legal, sancion_estimada, nivel_riesgo, creado_en
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            exp_id,
                            al["nodo_id"],
                            al["codigo"],
                            al["titulo"],
                            al["descripcion"],
                            al["fundamento_legal"],
                            al["sancion_estimada"],
                            al["nivel_riesgo"],
                            ahora,
                        ),
                    )

                if registrar_logs_pipeline:
                    job_id = graph_response.metrics.job_id if graph_response.metrics else codigo_lote
                    for log_ev in graph_response.logs:
                        conn.execute(
                            """
                            INSERT INTO bitacora_operaciones (
                                expediente_id, job_id, timestamp, modulo, modulo_frontend,
                                nivel, accion, duracion_ms, ram_mb, detalle_json
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                            """,
                            (
                                exp_id,
                                job_id,
                                log_ev.time,
                                log_ev.raw_module,
                                log_ev.module,
                                log_ev.level,
                                log_ev.msg,
                                log_ev.duration_ms,
                                log_ev.ram_mb,
                                None,
                            ),
                        )

                conn.commit()

        return {
            "expediente_id": exp_id,
            "codigo_lote": codigo_lote,
            "zip_raiz": zip_raiz,
            "identidad": identidad,
            "score_auditoria": score,
            "semaforo": semaforo,
            "total_documentos": len(documentos_analizados),
            "total_alertas": len(alertas),
        }

    def listar_expedientes_bd(
        self,
        origen: Optional[str] = None,
        limit: int = 100,
        offset: int = 0,
        semaforo: Optional[str] = None,
        cve_pedimento: Optional[str] = None,
        q: Optional[str] = None,
    ) -> list[dict[str, Any]]:
        """Lista expedientes persistidos en SQLite con filtros opcionales y paginación."""
        condiciones: list[str] = []
        params: list[Any] = []

        if origen:
            condiciones.append("origen = ?")
            params.append(origen)
        if semaforo:
            condiciones.append("UPPER(semaforo) LIKE ?")
            params.append(f"%{semaforo.strip().upper()}%")
        if cve_pedimento:
            condiciones.append("UPPER(cve_pedimento) = ?")
            params.append(cve_pedimento.strip().upper())
        if q:
            like_q = f"%{q.strip()}%"
            condiciones.append(
                "(zip_raiz LIKE ? OR numero_pedimento LIKE ? OR rfc_importador LIKE ? OR codigo_lote LIKE ?)"
            )
            params.extend([like_q, like_q, like_q, like_q])

        where_sql = f"WHERE {' AND '.join(condiciones)}" if condiciones else ""
        params.extend([max(1, int(limit)), max(0, int(offset))])

        with self._lock:
            with self._connect() as conn:
                rows = conn.execute(
                    f"""
                    SELECT id, codigo_lote, origen, indice_catalogo, zip_raiz,
                           numero_pedimento, patente, aduana, cve_pedimento, rfc_importador,
                           score_auditoria, semaforo, total_documentos, total_alertas,
                           peso_total_kb, creado_en, actualizado_en
                    FROM expedientes
                    {where_sql}
                    ORDER BY
                        CASE WHEN origen = 'INGESTA_USUARIO' THEN 0 ELSE 1 END,
                        id DESC
                    LIMIT ? OFFSET ?
                    """,
                    tuple(params),
                ).fetchall()
                return [dict(r) for r in rows]

    def eliminar_expediente_bd(self, db_id: int) -> Optional[dict[str, Any]]:
        """Elimina un expediente por su ID en SQLite (documentos y hallazgos caen en cascada)."""
        with self._lock:
            with self._connect() as conn:
                row = conn.execute(
                    "SELECT id, codigo_lote, zip_raiz, numero_pedimento FROM expedientes WHERE id = ?",
                    (int(db_id),),
                ).fetchone()
                if row is None:
                    return None
                info = dict(row)
                conn.execute("DELETE FROM expedientes WHERE id = ?", (int(db_id),))
                conn.commit()
                return info

    def obtener_expediente_bd(
        self,
        identificador: str | int,
        incluir_binarios: bool = False,
    ) -> Optional[dict[str, Any]]:
        """Busca un expediente en SQLite por id numérico, codigo_lote, indice_catalogo o zip_raiz."""
        ident_str = str(identificador).strip()
        with self._lock:
            with self._connect() as conn:
                row = None
                if ident_str.isdigit():
                    num = int(ident_str)
                    row = conn.execute("SELECT * FROM expedientes WHERE id = ?", (num,)).fetchone()
                    if row is None:
                        row = conn.execute(
                            "SELECT * FROM expedientes WHERE indice_catalogo = ?",
                            (num,),
                        ).fetchone()
                if row is None:
                    row = conn.execute(
                        "SELECT * FROM expedientes WHERE codigo_lote = ? OR zip_raiz = ?",
                        (ident_str, ident_str),
                    ).fetchone()
                if row is None:
                    return None

                data = dict(row)
                docs = conn.execute(
                    "SELECT * FROM documentos_expediente WHERE expediente_id = ? ORDER BY id ASC",
                    (data["id"],),
                ).fetchall()
                hallazgos = conn.execute(
                    "SELECT * FROM hallazgos_auditoria WHERE expediente_id = ? ORDER BY id ASC",
                    (data["id"],),
                ).fetchall()
                docs_list = [dict(d) for d in docs]

                if incluir_binarios and docs_list:
                    hashes = [
                        str(d.get("sha256") or "").strip().lower()
                        for d in docs_list
                        if d.get("sha256") and str(d.get("sha256")).strip().lower() != "n/a"
                    ]
                    if hashes:
                        placeholders = ",".join("?" for _ in hashes)
                        blob_rows = conn.execute(
                            f"SELECT sha256, contenido FROM archivos_binarios WHERE sha256 IN ({placeholders})",
                            tuple(hashes),
                        ).fetchall()
                        blobs_map = {
                            str(br["sha256"]).lower(): bytes(br["contenido"])
                            for br in blob_rows
                            if br["contenido"] is not None
                        }
                        for d in docs_list:
                            h_key = str(d.get("sha256") or "").strip().lower()
                            if h_key in blobs_map:
                                d["file_bytes"] = blobs_map[h_key]

                data["documentos"] = docs_list
                data["hallazgos"] = [dict(h) for h in hallazgos]
                return data

    def obtener_bitacora(
        self,
        limit: int = 100,
        expediente_id: Optional[int] = None,
        modulo: Optional[str] = None,
        nivel: Optional[str] = None,
    ) -> list[dict[str, Any]]:
        """Retorna eventos recientes de bitacora_operaciones con filtros opcionales."""
        condiciones: list[str] = []
        params: list[Any] = []
        if expediente_id is not None:
            condiciones.append("b.expediente_id = ?")
            params.append(int(expediente_id))
        if modulo:
            condiciones.append("UPPER(b.modulo) LIKE ?")
            params.append(f"%{modulo.strip().upper()}%")
        if nivel:
            condiciones.append("LOWER(b.nivel) = ?")
            params.append(nivel.strip().lower())

        where_sql = f"WHERE {' AND '.join(condiciones)}" if condiciones else ""
        params.append(max(1, int(limit)))

        with self._lock:
            with self._connect() as conn:
                rows = conn.execute(
                    f"""
                    SELECT b.*, e.zip_raiz, e.numero_pedimento
                    FROM bitacora_operaciones b
                    LEFT JOIN expedientes e ON e.id = b.expediente_id
                    {where_sql}
                    ORDER BY b.id DESC
                    LIMIT ?
                    """,
                    tuple(params),
                ).fetchall()
                return [dict(r) for r in rows]

    def obtener_estadisticas_bd(self) -> dict[str, Any]:
        """Devuelve conteos agregados de las 5 tablas y tamaño del archivo SQLite."""
        with self._lock:
            with self._connect() as conn:
                total_exp = conn.execute("SELECT COUNT(*) FROM expedientes").fetchone()[0]
                exp_usuario = conn.execute(
                    "SELECT COUNT(*) FROM expedientes WHERE origen = 'INGESTA_USUARIO'"
                ).fetchone()[0]
                total_docs = conn.execute("SELECT COUNT(*) FROM documentos_expediente").fetchone()[0]
                total_hallazgos = conn.execute("SELECT COUNT(*) FROM hallazgos_auditoria").fetchone()[0]
                total_eventos = conn.execute("SELECT COUNT(*) FROM bitacora_operaciones").fetchone()[0]
                blob_stats = conn.execute(
                    "SELECT COUNT(*), COALESCE(SUM(tamano_bytes), 0) FROM archivos_binarios"
                ).fetchone()
                total_binarios = int(blob_stats[0] or 0)
                bytes_binarios = int(blob_stats[1] or 0)

        size_kb = round(self.db_path.stat().st_size / 1024.0, 2) if self.db_path.exists() else 0.0
        return {
            "motor": "SQLite3",
            "db_path": str(self.db_path),
            "db_size_kb": size_kb,
            "total_expedientes": int(total_exp),
            "expedientes_usuario": int(exp_usuario),
            "total_documentos": int(total_docs),
            "total_archivos_binarios": total_binarios,
            "volumen_binarios_kb": round(bytes_binarios / 1024.0, 2),
            "total_hallazgos": int(total_hallazgos),
            "total_eventos_bitacora": int(total_eventos),
        }


# Instancia compartida en todo el backend
db_service = DatabaseService()

