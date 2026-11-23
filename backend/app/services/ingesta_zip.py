"""Servicio de ingesta y descompresión de archivos ZIP en memoria RAM y gestión de caché global.

Implementa la Fase 2a del pipeline aduanal:
1. Descompresión recursiva de archivos .zip 100% en memoria con io.BytesIO (0 bytes en disco).
2. Sanitización y filtrado de basura de sistemas operativos (__MACOSX, .DS_Store, archivos ocultos .*).
3. Manejo recursivo de archivos .zip anidados mediante notación '::' en ruta_interna y registro de zip_anidado.
4. Identificación criptográfica por SHA-256 y cálculo de peso_kb para cada archivo hoja.
5. Servicio Singleton CacheExpedientesService con precarga indexada en RAM de los 48 expedientes (2,470 documentos)
   desde 02_dataset_documentos_crudo.jsonl para resolución de hashes en < 1 ms.
6. Cero dependencias externas: utiliza exclusivamente la biblioteca estándar de Python.
"""

from __future__ import annotations

import csv
import hashlib
import io
import json
import math
import os
from collections import Counter
from pathlib import Path
from threading import Lock
from typing import Any, NamedTuple, Optional
import zipfile

_JSONL_FILENAME = "02_dataset_documentos_crudo.jsonl"
_ETIQUETAS_CSV_FILENAME = "07_dataset_etiquetado_etapa_c.csv"


class DescriptorArchivo(NamedTuple):
    """Descriptor inmutable de un archivo extraído en memoria RAM."""

    archivo: str
    extension: str
    peso_kb: float
    hash_sha256: str
    ruta_interna: str
    zip_raiz: str
    zip_anidado: Optional[str]
    file_bytes: bytes


def obtener_extension_literal(nombre_archivo: str) -> str:
    """Devuelve la extensión exacta del archivo en minúsculas con punto, o SIN_EXTENSION."""
    ext = Path(nombre_archivo).suffix.lower()
    return ext if ext else "SIN_EXTENSION"


def _sanitizar_zip_anidado(val: Any) -> Optional[str]:
    """Normaliza valores nulos o NaN provenientes de exportaciones JSON de pandas a None."""
    if val is None:
        return None
    if isinstance(val, float) and math.isnan(val):
        return None
    if isinstance(val, str):
        v_strip = val.strip()
        if v_strip.lower() in ("nan", "none", "", "null"):
            return None
        return v_strip
    return str(val)


def _sanitizar_peso_kb(val: Any) -> float:
    """Asegura que el peso en KB sea un número flotante válido redondeado a 2 decimales."""
    if val is None:
        return 0.0
    if isinstance(val, (int, float)):
        return 0.0 if math.isnan(val) else round(float(val), 2)
    try:
        f = float(val)
        return 0.0 if math.isnan(f) else round(f, 2)
    except (ValueError, TypeError):
        return 0.0


def descomprimir_zip_en_ram(
    file_bytes: bytes,
    zip_nombre: str,
) -> list[DescriptorArchivo]:
    """Descomprime un archivo ZIP recursivamente en memoria (io.BytesIO).

    - Omite directorios y archivos de sistema (prefijo '.', '__MACOSX', '.DS_Store', 'Thumbs.db').
    - Si encuentra un archivo .zip interno, lo descomprime recursivamente usando el separador '::'
      en ruta_interna y registrando zip_anidado.
    - Calcula SHA-256 y peso_kb = round(len(data_bytes) / 1024, 2) para cada archivo hoja.
    - Retorna lista de DescriptorArchivo.
    - Maneja de forma segura archivos corruptos (zipfile.BadZipFile / EOFError) sin lanzar excepciones no controladas.
    """
    if not file_bytes:
        return []

    resultados: list[DescriptorArchivo] = []

    def _procesar_stream(
        stream_bytes: bytes,
        zip_raiz: str,
        zip_anidado: Optional[str],
        prefijo_ruta: str,
    ) -> None:
        try:
            with zipfile.ZipFile(io.BytesIO(stream_bytes), "r") as zf:
                for info in zf.infolist():
                    # Normalizar separadores de ruta
                    filename_norm = info.filename.replace("\\", "/")

                    # Omitir entradas de directorio
                    if info.is_dir() or filename_norm.endswith("/"):
                        continue

                    nombre_base = Path(filename_norm).name
                    if not nombre_base:
                        continue

                    # Filtrar basura de sistema operativo
                    if (
                        nombre_base.startswith(".")
                        or "__MACOSX" in filename_norm
                        or nombre_base == ".DS_Store"
                        or nombre_base.startswith("._")
                        or nombre_base.lower() == "thumbs.db"
                    ):
                        continue

                    ruta_actual = (
                        f"{prefijo_ruta}::{filename_norm}"
                        if prefijo_ruta
                        else filename_norm
                    )

                    ext_interna = obtener_extension_literal(nombre_base)

                    try:
                        contenido_bytes = zf.read(info.filename)
                    except Exception:
                        # Si una entrada particular falla al leerse, continuar con las demás
                        continue

                    # Si es un archivo .zip anidado, descomprimirlo recursivamente en RAM
                    if ext_interna == ".zip":
                        nuevo_zip_anidado = (
                            nombre_base
                            if zip_anidado is None
                            else f"{zip_anidado}::{nombre_base}"
                        )
                        _procesar_stream(
                            stream_bytes=contenido_bytes,
                            zip_raiz=zip_raiz,
                            zip_anidado=nuevo_zip_anidado,
                            prefijo_ruta=ruta_actual,
                        )
                    else:
                        # Archivo hoja
                        sha256_hex = hashlib.sha256(contenido_bytes).hexdigest()
                        peso = round(len(contenido_bytes) / 1024.0, 2)
                        resultados.append(
                            DescriptorArchivo(
                                archivo=nombre_base,
                                extension=ext_interna,
                                peso_kb=peso,
                                hash_sha256=sha256_hex,
                                ruta_interna=ruta_actual,
                                zip_raiz=zip_raiz,
                                zip_anidado=zip_anidado,
                                file_bytes=contenido_bytes,
                            )
                        )
        except (zipfile.BadZipFile, zipfile.LargeZipFile, EOFError, OSError):
            # Archivo corrupto o no reconocido como ZIP válido
            return

    _procesar_stream(
        stream_bytes=file_bytes,
        zip_raiz=zip_nombre,
        zip_anidado=None,
        prefijo_ruta="",
    )

    return resultados


def resolver_ruta_jsonl(custom_path: str | Path | None = None) -> Path:
    """Localiza el archivo 02_dataset_documentos_crudo.jsonl entre rutas locales, env vars y Docker."""
    candidatos: list[Path] = []
    if custom_path is not None:
        candidatos.append(Path(custom_path))

    env_path = os.getenv("EXPEDIENTES_JSONL_PATH")
    if env_path:
        candidatos.append(Path(env_path))

    backend_dir = Path(__file__).resolve().parents[2]
    cwd = Path.cwd()

    candidatos.extend([
        backend_dir / "ml" / "notebook" / "output_2" / _JSONL_FILENAME,
        backend_dir / "ml" / "output_2" / _JSONL_FILENAME,
        cwd / "App" / "backend" / "ml" / "notebook" / "output_2" / _JSONL_FILENAME,
        cwd / "App" / "backend" / "ml" / "output_2" / _JSONL_FILENAME,
        cwd / "ml" / "notebook" / "output_2" / _JSONL_FILENAME,
        cwd / "ml" / "output_2" / _JSONL_FILENAME,
        Path("/workspace/notebook/output_2") / _JSONL_FILENAME,
        Path("/workspace/output_2") / _JSONL_FILENAME,
        Path("/workspace/ml/notebook/output_2") / _JSONL_FILENAME,
    ])

    for ruta in candidatos:
        if ruta.exists() and ruta.is_file():
            return ruta

    buscadas = "\n  - ".join(str(p) for p in candidatos)
    raise FileNotFoundError(
        f"No se encontró '{_JSONL_FILENAME}'. Rutas verificadas:\n  - {buscadas}"
    )


def _intentar_cargar_etiquetas(ruta_jsonl: Path) -> dict[str, str]:
    """Carga de forma opcional el mapeo hash_sha256 -> clase_documento si existe el CSV de la Etapa C."""
    candidatos = [
        ruta_jsonl.parent / _ETIQUETAS_CSV_FILENAME,
        ruta_jsonl.parent.parent / "output_2" / _ETIQUETAS_CSV_FILENAME,
        Path(__file__).resolve().parents[2] / "ml" / "output_2" / _ETIQUETAS_CSV_FILENAME,
    ]
    for ruta_csv in candidatos:
        if ruta_csv.exists() and ruta_csv.is_file():
            try:
                etiquetas: dict[str, str] = {}
                with open(ruta_csv, mode="r", encoding="utf-8-sig") as f:
                    lector = csv.DictReader(f)
                    for fila in lector:
                        h = fila.get("hash_sha256")
                        clase = fila.get("clase_documento")
                        if h and clase:
                            etiquetas[h.strip()] = clase.strip()
                return etiquetas
            except Exception:
                return {}
    return {}


class CacheExpedientesService:
    """Servicio Singleton para gestión de caché en memoria de expedientes y documentos.

    Precarga indexada de los 48 expedientes (2,470 documentos) desde 02_dataset_documentos_crudo.jsonl.
    Permite:
    - Búsqueda ultra-rápida por hash SHA-256 (< 1 ms).
    - Acceso a documentos por índice de expediente (0..47).
    - Listado de expedientes con metadatos agregados (peso_total_kb, extensiones, total_documentos).
    - Registro incremental de nuevos documentos procesados en caliente.
    """

    _instancia: Optional["CacheExpedientesService"] = None

    def __new__(cls, *args: Any, **kwargs: Any) -> "CacheExpedientesService":
        if cls._instancia is None:
            cls._instancia = super().__new__(cls)
        return cls._instancia

    def __init__(self, ruta_jsonl: Optional[str | Path] = None) -> None:
        if getattr(self, "_inicializado", False):
            if ruta_jsonl is not None and not self.esta_cargado:
                self._custom_ruta_jsonl = Path(ruta_jsonl)
            return

        self._inicializado = True
        self._lock = Lock()
        self._cache_por_hash: dict[str, dict] = {}
        self._expedientes: dict[str, list[dict]] = {}
        self._expedientes_ordenados: list[str] = []
        self._total_documentos: int = 0
        self._ruta_cargada: Optional[Path] = None
        self._catalogo_cache: Optional[list[dict]] = None
        self._custom_ruta_jsonl: Optional[Path] = Path(ruta_jsonl) if ruta_jsonl else None

    @classmethod
    def obtener_o_cargar_cache(
        cls,
        ruta_jsonl: Optional[str | Path] = None,
        logger: Any = None,
    ) -> "CacheExpedientesService":
        """Devuelve la instancia Singleton, cargando el dataset en RAM si aún no ha sido cargado."""
        instancia = cls()
        if not instancia.esta_cargado or ruta_jsonl is not None:
            instancia.cargar_cache(ruta_jsonl=ruta_jsonl, logger=logger)
        return instancia

    @property
    def esta_cargado(self) -> bool:
        """Indica si el dataset ya reside en memoria RAM."""
        return len(self._cache_por_hash) > 0

    @property
    def ruta_cargada(self) -> Optional[Path]:
        """Ruta del archivo JSONL desde el cual se cargaron los datos."""
        return self._ruta_cargada

    @property
    def total_documentos(self) -> int:
        """Número total de documentos registrados en el catálogo de expedientes (2,470 en precarga)."""
        if not self.esta_cargado:
            self.cargar_cache()
        return self._total_documentos

    @property
    def total_expedientes(self) -> int:
        """Número total de expedientes disponibles (48 en precarga)."""
        if not self.esta_cargado:
            self.cargar_cache()
        return len(self._expedientes_ordenados)

    @property
    def total_hashes(self) -> int:
        """Número de documentos con contenido único indexados por hash SHA-256 (2,229 en precarga)."""
        if not self.esta_cargado:
            self.cargar_cache()
        return len(self._cache_por_hash)

    def cargar_cache(
        self,
        ruta_jsonl: Optional[str | Path] = None,
        logger: Any = None,
    ) -> int:
        """Lee el archivo JSONL e indexa en memoria RAM los documentos y expedientes."""
        with self._lock:
            # Si ya está cargado y no se especifica ruta diferente, reutilizar
            if self.esta_cargado and ruta_jsonl is None:
                return self._total_documentos

            ruta_objetivo = resolver_ruta_jsonl(ruta_jsonl or self._custom_ruta_jsonl)

            # Reiniciar estructuras internas para carga limpia
            self._cache_por_hash.clear()
            self._expedientes.clear()
            self._expedientes_ordenados.clear()
            self._total_documentos = 0
            self._catalogo_cache = None

            # Cargar etiquetas de Etapa C si están disponibles
            etiquetas_map = _intentar_cargar_etiquetas(ruta_objetivo)

            with open(ruta_objetivo, mode="r", encoding="utf-8-sig") as f:
                for num_linea, linea in enumerate(f, start=1):
                    linea_strip = linea.strip()
                    if not linea_strip:
                        continue

                    try:
                        doc = json.loads(linea_strip)
                    except json.JSONDecodeError:
                        continue

                    # Normalizar tipos y valores
                    doc["zip_anidado"] = _sanitizar_zip_anidado(doc.get("zip_anidado"))
                    doc["peso_kb"] = _sanitizar_peso_kb(doc.get("peso_kb"))

                    hash_val = doc.get("hash_sha256")
                    if hash_val:
                        # Enriquecer con clase_documento si se dispone del mapeo y no viene en doc
                        if "clase_documento" not in doc and hash_val in etiquetas_map:
                            doc["clase_documento"] = etiquetas_map[hash_val]

                        if hash_val not in self._cache_por_hash:
                            self._cache_por_hash[hash_val] = doc

                    zip_raiz = doc.get("zip_raiz") or "DESCONOCIDO"
                    if zip_raiz not in self._expedientes:
                        self._expedientes[zip_raiz] = []
                        self._expedientes_ordenados.append(zip_raiz)

                    self._expedientes[zip_raiz].append(doc)
                    self._total_documentos += 1

            self._ruta_cargada = ruta_objetivo

            if logger is not None:
                msg = (
                    f"Caché RAM inicializada: {self._total_documentos} documentos, "
                    f"{len(self._expedientes_ordenados)} expedientes, "
                    f"{len(self._cache_por_hash)} hashes únicos desde '{ruta_objetivo.name}'"
                )
                if hasattr(logger, "success"):
                    logger.success("INGESTA-ZIP", msg)
                elif hasattr(logger, "info"):
                    logger.info("INGESTA-ZIP", msg)

            return self._total_documentos

    def buscar_por_hash(self, hash_sha256: str) -> Optional[dict]:
        """Busca un documento por su huella SHA-256 en memoria RAM.

        Latencia garantizada < 1 ms (típicamente < 0.0001 ms).
        """
        if not self.esta_cargado:
            self.cargar_cache()
        if not hash_sha256:
            return None
        return self._cache_por_hash.get(hash_sha256.lower().strip())

    def obtener_expediente(self, index: int) -> list[dict]:
        """Obtiene la lista de documentos de un expediente dado su índice 0-indexed (0..47)."""
        if not self.esta_cargado:
            self.cargar_cache()

        if 0 <= index < len(self._expedientes_ordenados):
            nombre_exp = self._expedientes_ordenados[index]
            return list(self._expedientes[nombre_exp])

        raise IndexError(
            f"Índice de expediente fuera de rango: {index}. "
            f"Expedientes disponibles: 0 a {len(self._expedientes_ordenados) - 1} "
            f"(Total: {len(self._expedientes_ordenados)})."
        )

    def listar_expedientes(self) -> list[dict]:
        """Retorna lista de expedientes disponibles (48 en precarga) con sus metadatos:

        - id: int (0..47)
        - nombre: str (zip_raiz)
        - total_documentos: int
        - peso_total_kb: float
        - extensiones: dict[str, int]
        """
        if not self.esta_cargado:
            self.cargar_cache()

        if self._catalogo_cache is not None:
            return self._catalogo_cache

        catalogo: list[dict] = []
        for idx, nombre in enumerate(self._expedientes_ordenados):
            docs = self._expedientes.get(nombre, [])
            peso_total = round(sum(d.get("peso_kb", 0.0) for d in docs), 2)
            conteo_exts = dict(Counter(d.get("extension", "") for d in docs))
            catalogo.append({
                "id": idx,
                "nombre": nombre,
                "total_documentos": len(docs),
                "peso_total_kb": peso_total,
                "extensiones": conteo_exts,
            })

        self._catalogo_cache = catalogo
        return catalogo

    def registrar_documento(self, doc: dict) -> None:
        """Registra un nuevo documento dinámicamente en la caché de hashes y en su expediente."""
        with self._lock:
            doc_copia = dict(doc)
            doc_copia["zip_anidado"] = _sanitizar_zip_anidado(doc_copia.get("zip_anidado"))
            doc_copia["peso_kb"] = _sanitizar_peso_kb(doc_copia.get("peso_kb"))

            h = doc_copia.get("hash_sha256")
            if h:
                h_norm = h.lower().strip()
                doc_copia["hash_sha256"] = h_norm
                self._cache_por_hash[h_norm] = doc_copia

            zip_raiz = doc_copia.get("zip_raiz")
            if zip_raiz:
                if zip_raiz not in self._expedientes:
                    self._expedientes[zip_raiz] = []
                    self._expedientes_ordenados.append(zip_raiz)

                self._expedientes[zip_raiz].append(doc_copia)
                self._total_documentos += 1
                self._catalogo_cache = None

    def limpiar_cache(self) -> None:
        """Limpia el contenido en memoria de la caché."""
        with self._lock:
            self._cache_por_hash.clear()
            self._expedientes.clear()
            self._expedientes_ordenados.clear()
            self._total_documentos = 0
            self._ruta_cargada = None
            self._catalogo_cache = None


# Instancia por defecto del servicio singleton
cache_service = CacheExpedientesService()

__all__ = [
    "DescriptorArchivo",
    "descomprimir_zip_en_ram",
    "obtener_extension_literal",
    "resolver_ruta_jsonl",
    "CacheExpedientesService",
    "cache_service",
]
