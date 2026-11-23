"""Servicio de parseo multiformato de alto rendimiento y extracción de 15 características numéricas.

Implementa la Fase 2b del pipeline aduanal:
1. Control de concurrencia forzando OMP_THREAD_LIMIT="1" al inicio del módulo.
2. Integración 'Cache-First' con CacheExpedientesService para resolución en < 0.001 ms.
3. Deduplicación por hash SHA-256 previa al despacho a ThreadPoolExecutor (ahorro de clones).
4. Cálculo exacto y determinista de las 15 características numéricas requeridas por el clasificador ML.
5. Parsers multiformato nativos y defensivos:
   - PDF: PyMuPDF vectorial con Smart OCR rápido (>= 40 chars sin OCR, fallback spa+eng a 150 DPI)
          y fallback puro en RAM si no están instaladas bibliotecas C++.
   - XML: lxml.etree resiliente con conteo exacto de nodos DOM, atributos y texto.
   - XLSX: openpyxl con extracción tabular u openpyxl-free fallback puro en RAM vía ZIP y XML.
   - TXT / SAAI M3: Decodificación dual UTF-8 / Latin-1 para acuses .err y extensiones numéricas julianas.
6. Public API: ResultadoParseo(dict), parsear_documento, parsear_lote_documentos, calcular_15_features,
   y funciones de parseo individuales.
"""

from __future__ import annotations

import os

# 1. Control Concurrente en la cabecera del módulo (evita sobre-suscripción de CPU en C/C++)
os.environ["OMP_THREAD_LIMIT"] = "1"
os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["MKL_NUM_THREADS"] = "1"

import hashlib
import io
import re
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Any, Optional

import numpy as np

from .ingesta_zip import CacheExpedientesService, DescriptorArchivo, obtener_extension_literal

# -----------------------------------------------------------------------------
# Catálogo oficial de las 15 características numéricas
# -----------------------------------------------------------------------------
FEATURES_NUMERICAS: tuple[str, ...] = (
    "peso_kb",
    "num_paginas",
    "paginas_ocr",
    "ratio_ocr",
    "num_bloques_xy",
    "bloques_por_pagina",
    "orientacion_ratio",
    "confianza_prom",
    "num_nodos_xml",
    "total_caracteres",
    "total_palabras",
    "total_lineas",
    "ratio_digitos",
    "ratio_mayusculas",
    "num_pipes",
)


class ResultadoParseo(dict):
    """Estructura de resultado de parseo que hereda de dict para máxima interoperabilidad."""

    def __getattr__(self, name: str) -> Any:
        try:
            return self[name]
        except KeyError:
            raise AttributeError(f"'ResultadoParseo' object has no attribute '{name}'")

    def __setattr__(self, name: str, value: Any) -> None:
        self[name] = value

    def __delattr__(self, name: str) -> None:
        try:
            del self[name]
        except KeyError:
            raise AttributeError(f"'ResultadoParseo' object has no attribute '{name}'")


# -----------------------------------------------------------------------------
# Cálculo de las 15 Características Numéricas (Fórmulas Oficiales)
# -----------------------------------------------------------------------------
def calcular_15_features(
    texto_crudo: str,
    tamano_bytes: int,
    extension: str,
    num_paginas: int = 1,
    paginas_ocr: int = 0,
    num_bloques_xy: int = 0,
    orientacion_ratio: float = 0.0,
    confianza_prom: float = 100.0,
    num_nodos_xml: int = 0,
) -> dict[str, Any]:
    """Calcula las 15 características numéricas con las fórmulas canónicas de notebook2.ipynb."""
    peso_kb = round(tamano_bytes / 1024.0, 2)
    paginas = max(num_paginas, 1)
    r_ocr = round(paginas_ocr / paginas, 3) if paginas > 0 else 0.0
    bloques_pag = round(num_bloques_xy / paginas, 2) if paginas > 0 else 0.0
    total_chars = len(texto_crudo)
    total_words = len(texto_crudo.split())
    total_lines = texto_crudo.count("\n") + (1 if total_chars > 0 else 0)

    r_dig = round(sum(c.isdigit() for c in texto_crudo) / total_chars, 4) if total_chars > 0 else 0.0
    r_may = round(sum(c.isupper() for c in texto_crudo) / total_chars, 4) if total_chars > 0 else 0.0
    num_pipes = texto_crudo.count("|")

    return {
        "peso_kb": peso_kb,
        "num_paginas": paginas,
        "paginas_ocr": paginas_ocr,
        "ratio_ocr": r_ocr,
        "num_bloques_xy": num_bloques_xy,
        "bloques_por_pagina": bloques_pag,
        "orientacion_ratio": round(float(orientacion_ratio), 3),
        "confianza_prom": round(float(confianza_prom), 2),
        "num_nodos_xml": int(num_nodos_xml),
        "total_caracteres": total_chars,
        "total_palabras": total_words,
        "total_lineas": total_lines,
        "ratio_digitos": r_dig,
        "ratio_mayusculas": r_may,
        "num_pipes": num_pipes,
    }


# -----------------------------------------------------------------------------
# Parsers Especializados por Formato
# -----------------------------------------------------------------------------
def _parsear_pdf_fallback(file_bytes: bytes) -> dict[str, Any]:
    """Fallback resiliente para PDF en memoria sin bibliotecas externas (PyMuPDF/cv2)."""
    import zlib

    # Conteo de páginas buscando directivas /Type /Page
    page_matches = re.findall(rb"/Type\s*/Page\b", file_bytes)
    num_paginas = len(page_matches)
    if num_paginas == 0:
        count_match = re.search(rb"/Count\s+(\d+)", file_bytes)
        num_paginas = int(count_match.group(1)) if count_match else 1
    num_paginas = max(num_paginas, 1)

    # Descompresión de streams FlateDecode para extraer texto
    texto_fragmentos: list[str] = []
    stream_pattern = re.compile(rb"stream[\r\n]+(.*?)[\r\n]+endstream", re.DOTALL)
    for match in stream_pattern.finditer(file_bytes):
        raw_stream = match.group(1)
        try:
            stream_data = zlib.decompress(raw_stream)
        except Exception:
            stream_data = raw_stream

        # Extraer texto entre paréntesis en operadores de texto PDF (Tj / TJ)
        tj_matches = re.findall(rb"\(((?:[^()\\]|\\.)*)\)", stream_data)
        for t in tj_matches:
            try:
                dec = t.decode("latin-1", errors="ignore")
                dec = dec.replace(r"\(", "(").replace(r"\)", ")")
                if dec.strip():
                    texto_fragmentos.append(dec.strip())
            except Exception:
                pass

    texto_total = "\n".join(texto_fragmentos)
    if not texto_total.strip():
        # Fallback a cadenas legibles Latin-1
        texto_decoded = file_bytes.decode("latin-1", errors="ignore")
        candidatos = re.findall(r"[a-zA-Z0-9áéíóúüñÁÉÍÓÚÜÑ|:\-\s.,;/\(\)]{4,}", texto_decoded)
        palabras_ignorar = {
            "%PDF", "obj", "endobj", "stream", "endstream", "xref",
            "trailer", "Catalog", "Pages", "Page", "Length", "Filter",
            "FlateDecode", "Font", "Encoding", "Type",
        }
        filtrados: list[str] = []
        for c in candidatos:
            if not any(ig in c for ig in palabras_ignorar):
                s = c.strip()
                if len(s) >= 4:
                    filtrados.append(s)
        texto_total = "\n".join(filtrados)

    lineas = [l.strip() for l in texto_total.splitlines() if l.strip()]
    num_bloques = len(lineas) if lineas else 0
    confianza = 100.0 if lineas else 0.0

    return {
        "texto_crudo": "\n".join(lineas),
        "num_paginas": num_paginas,
        "paginas_ocr": 0,
        "num_bloques_xy": num_bloques,
        "orientacion_ratio": 0.772,
        "confianza_prom": confianza,
        "num_nodos_xml": 0,
    }


def parsear_pdf_bytes(file_bytes: bytes, dpi_ocr: int = 150, min_chars: int = 40) -> dict[str, Any]:
    """Extrae el 100% de las páginas de un PDF en RAM (vectorial y Smart OCR spa+eng si se requiere)."""
    if not file_bytes:
        return {
            "texto_crudo": "",
            "num_paginas": 1,
            "paginas_ocr": 0,
            "num_bloques_xy": 0,
            "orientacion_ratio": 0.0,
            "confianza_prom": 0.0,
            "num_nodos_xml": 0,
        }

    fitz_module = None
    try:
        import pymupdf as fitz_module
    except ImportError:
        try:
            import fitz as fitz_module
        except ImportError:
            fitz_module = None

    if fitz_module is not None:
        try:
            texto_paginas: list[str] = []
            num_bloques = 0
            paginas_ocr = 0
            ratios_orientacion: list[float] = []
            confianzas_paginas: list[float] = []

            cv2_module = None
            pytesseract_module = None
            try:
                import cv2 as cv2_module
            except ImportError:
                cv2_module = None

            try:
                import pytesseract as pytesseract_module
            except ImportError:
                pytesseract_module = None

            with fitz_module.open(stream=file_bytes, filetype="pdf") as doc:
                num_paginas = len(doc)
                for page in doc:
                    rect = page.rect
                    if rect.height > 0:
                        ratios_orientacion.append(round(rect.width / rect.height, 3))

                    bloques = page.get_text("blocks")
                    bloques_texto = [b for b in bloques if len(b) > 6 and b[6] == 0 and b[4].strip()]
                    texto_vec = "\n".join(b[4].strip() for b in bloques_texto)

                    if len(texto_vec) >= min_chars:
                        texto_paginas.append(texto_vec)
                        num_bloques += len(bloques_texto)
                        confianzas_paginas.append(100.0)
                    else:
                        # Smart OCR fallback con spa+eng e image_to_data
                        if cv2_module is not None and pytesseract_module is not None:
                            try:
                                paginas_ocr += 1
                                pix = page.get_pixmap(dpi=dpi_ocr, colorspace=fitz_module.csGRAY)
                                img_np = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width)
                                _, img_bin = cv2_module.threshold(
                                    img_np, 0, 255, cv2_module.THRESH_BINARY + cv2_module.THRESH_OTSU
                                )

                                ocr_data = pytesseract_module.image_to_data(
                                    img_bin, lang="spa+eng", output_type=pytesseract_module.Output.DICT
                                )
                                palabras_ocr: list[str] = []
                                confs_validas: list[int] = []

                                for i in range(len(ocr_data.get("text", []))):
                                    txt = ocr_data["text"][i].strip()
                                    conf = int(ocr_data["conf"][i])
                                    if conf > 30 and txt:
                                        palabras_ocr.append(txt)
                                        confs_validas.append(conf)

                                texto_paginas.append(" ".join(palabras_ocr))
                                lineas_ocr = set(
                                    zip(ocr_data["block_num"], ocr_data["par_num"], ocr_data["line_num"])
                                )
                                num_bloques += len(lineas_ocr)
                                confianzas_paginas.append(float(np.mean(confs_validas)) if confs_validas else 0.0)
                            except Exception:
                                texto_paginas.append(texto_vec)
                                num_bloques += len(bloques_texto)
                                confianzas_paginas.append(50.0 if texto_vec else 0.0)
                        else:
                            texto_paginas.append(texto_vec)
                            num_bloques += len(bloques_texto)
                            confianzas_paginas.append(100.0 if texto_vec else 0.0)

            return {
                "texto_crudo": "\n".join(texto_paginas),
                "num_paginas": max(num_paginas, 1),
                "paginas_ocr": paginas_ocr,
                "num_bloques_xy": num_bloques,
                "orientacion_ratio": round(float(np.mean(ratios_orientacion)), 3) if ratios_orientacion else 0.772,
                "confianza_prom": round(float(np.mean(confianzas_paginas)), 2) if confianzas_paginas else 100.0,
                "num_nodos_xml": 0,
            }
        except Exception:
            pass

    return _parsear_pdf_fallback(file_bytes)


def parsear_xml_bytes(file_bytes: bytes) -> dict[str, Any]:
    """Extrae etiquetas, atributos y valores de texto de un archivo XML en RAM."""
    if not file_bytes:
        return {
            "texto_crudo": "",
            "num_paginas": 1,
            "paginas_ocr": 0,
            "num_bloques_xy": 0,
            "orientacion_ratio": 0.0,
            "confianza_prom": 0.0,
            "num_nodos_xml": 0,
        }

    root = None
    try:
        from lxml import etree
        parser = etree.XMLParser(recover=True, remove_blank_text=True)
        root = etree.fromstring(file_bytes, parser=parser)
    except Exception:
        try:
            import xml.etree.ElementTree as ET
            root = ET.fromstring(file_bytes)
        except Exception:
            root = None

    if root is None:
        try:
            texto_fallback = file_bytes.decode("utf-8")
        except UnicodeDecodeError:
            texto_fallback = file_bytes.decode("latin-1", errors="ignore")
        return {
            "texto_crudo": texto_fallback,
            "num_paginas": 1,
            "paginas_ocr": 0,
            "num_bloques_xy": 0,
            "orientacion_ratio": 0.0,
            "confianza_prom": 0.0,
            "num_nodos_xml": 0,
        }

    fragmentos: list[str] = []
    num_nodos = 0
    for elem in root.iter():
        num_nodos += 1
        tag_str = str(elem.tag) if elem.tag is not None else ""
        if "}" in tag_str:
            tag_limpio = tag_str.split("}", 1)[1]
        else:
            tag_limpio = tag_str
        if tag_limpio:
            fragmentos.append(tag_limpio)

        for k, v in elem.attrib.items():
            k_str = str(k)
            attr_limpio = k_str.split("}", 1)[1] if "}" in k_str else k_str
            fragmentos.append(f"{attr_limpio}={v}")

        if elem.text and elem.text.strip():
            fragmentos.append(elem.text.strip())

    return {
        "texto_crudo": " ".join(fragmentos),
        "num_paginas": 1,
        "paginas_ocr": 0,
        "num_bloques_xy": num_nodos,
        "orientacion_ratio": 0.0,
        "confianza_prom": 100.0,
        "num_nodos_xml": num_nodos,
    }


def _parsear_xlsx_fallback(file_bytes: bytes) -> dict[str, Any]:
    """Fallback puro en memoria para archivos .xlsx sin openpyxl."""
    import xml.etree.ElementTree as ET

    try:
        with zipfile.ZipFile(io.BytesIO(file_bytes), "r") as zf:
            nombres_archivos = zf.namelist()

            # 1. Cargar cadenas compartidas (sharedStrings.xml)
            sst: list[str] = []
            if "xl/sharedStrings.xml" in nombres_archivos:
                try:
                    tree_sst = ET.fromstring(zf.read("xl/sharedStrings.xml"))
                    for si in tree_sst.iter():
                        if si.tag.endswith("si"):
                            sst.append("".join(si.itertext()))
                except Exception:
                    sst = []

            # 2. Cargar nombres de hojas desde workbook.xml
            nombres_hojas: list[str] = []
            if "xl/workbook.xml" in nombres_archivos:
                try:
                    tree_wb = ET.fromstring(zf.read("xl/workbook.xml"))
                    for s in tree_wb.iter():
                        if s.tag.endswith("sheet"):
                            name = s.attrib.get("name")
                            if name:
                                nombres_hojas.append(name)
                except Exception:
                    nombres_hojas = []

            sheet_files = [n for n in nombres_archivos if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")]
            sheet_files.sort()
            if not nombres_hojas:
                nombres_hojas = [f"Hoja {i + 1}" for i in range(len(sheet_files))]

            lineas: list[str] = []
            celdas_no_vacias = 0

            for idx, sfile in enumerate(sheet_files):
                title = nombres_hojas[idx] if idx < len(nombres_hojas) else f"Hoja {idx + 1}"
                lineas.append(f"HOJA: {title}")
                try:
                    tree_sheet = ET.fromstring(zf.read(sfile))
                    for row in tree_sheet.iter():
                        if row.tag.endswith("row"):
                            row_vals: list[str] = []
                            for c in row.iter():
                                if c.tag.endswith("c"):
                                    t = c.attrib.get("t")
                                    val_str = ""
                                    for child in c:
                                        if child.tag.endswith("v") and child.text:
                                            if t == "s":
                                                try:
                                                    s_idx = int(child.text)
                                                    val_str = sst[s_idx] if 0 <= s_idx < len(sst) else ""
                                                except (ValueError, IndexError):
                                                    val_str = child.text
                                            else:
                                                val_str = child.text
                                        elif child.tag.endswith("is"):
                                            val_str = "".join(child.itertext())

                                    val_str = val_str.strip()
                                    if val_str:
                                        row_vals.append(val_str)

                            if row_vals:
                                celdas_no_vacias += len(row_vals)
                                lineas.append(" | ".join(row_vals))
                except Exception:
                    continue

            return {
                "texto_crudo": "\n".join(lineas),
                "num_paginas": max(len(sheet_files) or len(nombres_hojas), 1),
                "paginas_ocr": 0,
                "num_bloques_xy": celdas_no_vacias,
                "orientacion_ratio": 0.0,
                "confianza_prom": 100.0,
                "num_nodos_xml": 0,
            }
    except Exception:
        return {
            "texto_crudo": "",
            "num_paginas": 1,
            "paginas_ocr": 0,
            "num_bloques_xy": 0,
            "orientacion_ratio": 0.0,
            "confianza_prom": 0.0,
            "num_nodos_xml": 0,
        }


def parsear_xlsx_bytes(file_bytes: bytes) -> dict[str, Any]:
    """Extrae el texto de todas las hojas y celdas no vacías de un archivo Excel (.xlsx) en RAM."""
    if not file_bytes:
        return {
            "texto_crudo": "",
            "num_paginas": 1,
            "paginas_ocr": 0,
            "num_bloques_xy": 0,
            "orientacion_ratio": 0.0,
            "confianza_prom": 0.0,
            "num_nodos_xml": 0,
        }

    openpyxl_module = None
    try:
        import openpyxl as openpyxl_module
    except ImportError:
        openpyxl_module = None

    if openpyxl_module is not None:
        try:
            wb = openpyxl_module.load_workbook(io.BytesIO(file_bytes), data_only=True, read_only=True)
            lineas: list[str] = []
            celdas_no_vacias = 0
            num_hojas = len(wb.sheetnames)

            for sheet in wb.worksheets:
                lineas.append(f"HOJA: {sheet.title}")
                for row in sheet.iter_rows(values_only=True):
                    valores = [str(c).strip() for c in row if c is not None and str(c).strip()]
                    if valores:
                        celdas_no_vacias += len(valores)
                        lineas.append(" | ".join(valores))
            wb.close()
            return {
                "texto_crudo": "\n".join(lineas),
                "num_paginas": max(num_hojas, 1),
                "paginas_ocr": 0,
                "num_bloques_xy": celdas_no_vacias,
                "orientacion_ratio": 0.0,
                "confianza_prom": 100.0,
                "num_nodos_xml": 0,
            }
        except Exception:
            pass

    return _parsear_xlsx_fallback(file_bytes)


def parsear_texto_plano_bytes(file_bytes: bytes) -> dict[str, Any]:
    """Decodifica archivos de texto plano (.err, .txt y extensiones julianas SAAI M3 del SAT)."""
    if not file_bytes:
        return {
            "texto_crudo": "",
            "num_paginas": 1,
            "paginas_ocr": 0,
            "num_bloques_xy": 0,
            "orientacion_ratio": 0.0,
            "confianza_prom": 100.0,
            "num_nodos_xml": 0,
        }

    try:
        texto = file_bytes.decode("utf-8")
    except UnicodeDecodeError:
        texto = file_bytes.decode("latin-1", errors="ignore")

    lineas = [l.strip() for l in texto.splitlines() if l.strip()]
    return {
        "texto_crudo": "\n".join(lineas),
        "num_paginas": 1,
        "paginas_ocr": 0,
        "num_bloques_xy": len(lineas),
        "orientacion_ratio": 0.0,
        "confianza_prom": 100.0,
        "num_nodos_xml": 0,
    }


def _parsear_por_extension(ext: str, file_bytes: bytes) -> dict[str, Any]:
    """Enruta el archivo según su extensión al parser correspondiente."""
    ext_norm = ext.lower().strip()
    if ext_norm == ".pdf":
        return parsear_pdf_bytes(file_bytes)
    elif ext_norm == ".xml":
        return parsear_xml_bytes(file_bytes)
    elif ext_norm == ".xlsx":
        return parsear_xlsx_bytes(file_bytes)
    else:
        # Texto plano, .txt, .err, extensiones julianas (.092, .218, etc.)
        return parsear_texto_plano_bytes(file_bytes)


# -----------------------------------------------------------------------------
# Funciones Públicas de Parseo y Lote
# -----------------------------------------------------------------------------
def parsear_documento(descriptor: DescriptorArchivo) -> ResultadoParseo:
    """Parsea un DescriptorArchivo individual, consultando primero la caché global indexada por SHA-256."""
    cache = CacheExpedientesService.obtener_o_cargar_cache()
    h = descriptor.hash_sha256.lower().strip() if descriptor.hash_sha256 else ""
    cached = cache.buscar_por_hash(h) if h else None

    if cached is not None:
        texto = str(cached.get("texto_crudo", ""))
        peso = descriptor.peso_kb if descriptor.peso_kb > 0 else float(cached.get("peso_kb", 0.0))
        if peso == 0.0 and descriptor.file_bytes:
            peso = round(len(descriptor.file_bytes) / 1024.0, 2)

        res = ResultadoParseo({
            "archivo": descriptor.archivo,
            "extension": descriptor.extension,
            "peso_kb": peso,
            "hash_sha256": descriptor.hash_sha256,
            "ruta_interna": descriptor.ruta_interna,
            "zip_raiz": descriptor.zip_raiz,
            "zip_anidado": descriptor.zip_anidado,
            "num_paginas": int(cached.get("num_paginas", 1)),
            "paginas_ocr": int(cached.get("paginas_ocr", 0)),
            "ratio_ocr": float(cached.get("ratio_ocr", 0.0)),
            "num_bloques_xy": int(cached.get("num_bloques_xy", 0)),
            "bloques_por_pagina": float(cached.get("bloques_por_pagina", 0.0)),
            "orientacion_ratio": float(cached.get("orientacion_ratio", 0.0)),
            "confianza_prom": float(cached.get("confianza_prom", 100.0)),
            "num_nodos_xml": int(cached.get("num_nodos_xml", 0)),
            "total_caracteres": int(cached.get("total_caracteres", len(texto))),
            "total_palabras": int(cached.get("total_palabras", len(texto.split()))),
            "total_lineas": int(cached.get("total_lineas", texto.count("\n") + (1 if len(texto) > 0 else 0))),
            "ratio_digitos": float(cached.get("ratio_digitos", 0.0)),
            "ratio_mayusculas": float(cached.get("ratio_mayusculas", 0.0)),
            "num_pipes": int(cached.get("num_pipes", texto.count("|"))),
            "texto_crudo": texto,
        })
        if "clase_documento" in cached:
            res["clase_documento"] = cached["clase_documento"]
        return res

    # No está en caché: parsear contenido en caliente
    parsed_raw = _parsear_por_extension(descriptor.extension, descriptor.file_bytes)
    feat = calcular_15_features(
        texto_crudo=parsed_raw["texto_crudo"],
        tamano_bytes=len(descriptor.file_bytes) if descriptor.file_bytes else int((descriptor.peso_kb or 0.0) * 1024),
        extension=descriptor.extension,
        num_paginas=parsed_raw["num_paginas"],
        paginas_ocr=parsed_raw["paginas_ocr"],
        num_bloques_xy=parsed_raw["num_bloques_xy"],
        orientacion_ratio=parsed_raw["orientacion_ratio"],
        confianza_prom=parsed_raw["confianza_prom"],
        num_nodos_xml=parsed_raw["num_nodos_xml"],
    )

    peso = descriptor.peso_kb if descriptor.peso_kb > 0 else feat["peso_kb"]
    if peso == 0.0 and descriptor.file_bytes:
        peso = round(len(descriptor.file_bytes) / 1024.0, 2)

    res = ResultadoParseo({
        "archivo": descriptor.archivo,
        "extension": descriptor.extension,
        "peso_kb": peso,
        "hash_sha256": descriptor.hash_sha256,
        "ruta_interna": descriptor.ruta_interna,
        "zip_raiz": descriptor.zip_raiz,
        "zip_anidado": descriptor.zip_anidado,
        "texto_crudo": parsed_raw["texto_crudo"],
        **feat,
    })

    cache.registrar_documento(dict(res))
    return res


def parsear_lote_documentos(
    documentos: list[DescriptorArchivo],
    max_workers: Optional[int] = None,
    logger: Optional[Any] = None,
) -> list[ResultadoParseo]:
    """Parsea un lote de descriptores en memoria RAM aplicando deduplicación por SHA-256 previa a ThreadPoolExecutor.

    - Consulta la caché en RAM para cada documento (< 0.001 ms).
    - Agrupa por hash_sha256 para evitar reprocesamiento de clones idénticos.
    - Despacha los contenidos únicos a ThreadPoolExecutor con max_workers configurables.
    - Reconstruye la lista preservando exactamente el orden y cardinalidad de entrada.
    """
    if not documentos:
        if logger is not None and hasattr(logger, "warn"):
            logger.warn("PARSER-MULTICORE", "Lote vacío recibido: 0 documentos.")
        return []

    t0 = time.perf_counter()
    cache = CacheExpedientesService.obtener_o_cargar_cache()

    # Mapeo hash_sha256 -> datos parseados (features + texto_crudo)
    contenido_parseado_por_hash: dict[str, dict[str, Any]] = {}
    # Tareas que realmente necesitan parseo multi-hilo (no están en caché)
    tareas_unicas: dict[str, tuple[str, bytes]] = {}

    for d in documentos:
        h = d.hash_sha256.lower().strip() if d.hash_sha256 else ""
        if not h:
            h = hashlib.sha256(d.file_bytes).hexdigest()

        if h in contenido_parseado_por_hash:
            continue

        cached = cache.buscar_por_hash(h)
        if cached is not None:
            contenido_parseado_por_hash[h] = cached
        elif h not in tareas_unicas:
            tareas_unicas[h] = (d.extension, d.file_bytes)

    # Procesar en paralelo ÚNICAMENTE los hashes únicos no encontrados en caché
    if tareas_unicas:
        num_hilos = max_workers or os.cpu_count() or 4

        def _procesar_tarea(hash_val: str, ext: str, f_bytes: bytes) -> tuple[str, dict[str, Any]]:
            raw = _parsear_por_extension(ext, f_bytes)
            feat = calcular_15_features(
                texto_crudo=raw["texto_crudo"],
                tamano_bytes=len(f_bytes),
                extension=ext,
                num_paginas=raw["num_paginas"],
                paginas_ocr=raw["paginas_ocr"],
                num_bloques_xy=raw["num_bloques_xy"],
                orientacion_ratio=raw["orientacion_ratio"],
                confianza_prom=raw["confianza_prom"],
                num_nodos_xml=raw["num_nodos_xml"],
            )
            return hash_val, {
                "hash_sha256": hash_val,
                "texto_crudo": raw["texto_crudo"],
                **feat,
            }

        with ThreadPoolExecutor(max_workers=num_hilos) as executor:
            futuros = {
                executor.submit(_procesar_tarea, h_val, ext_val, b_val): h_val
                for h_val, (ext_val, b_val) in tareas_unicas.items()
            }
            for fut in as_completed(futuros):
                h_val = futuros[fut]
                try:
                    _, res_dict = fut.result()
                    contenido_parseado_por_hash[h_val] = res_dict
                    cache.registrar_documento(res_dict)
                except Exception:
                    error_dict = {
                        "hash_sha256": h_val,
                        "texto_crudo": "",
                        **calcular_15_features(
                            texto_crudo="",
                            tamano_bytes=len(tareas_unicas[h_val][1]),
                            extension=tareas_unicas[h_val][0],
                        ),
                    }
                    contenido_parseado_por_hash[h_val] = error_dict

    # Reconstrucción del resultado preservando el orden y número exacto de documentos
    resultados: list[ResultadoParseo] = []
    for d in documentos:
        h = d.hash_sha256.lower().strip() if d.hash_sha256 else ""
        if not h:
            h = hashlib.sha256(d.file_bytes).hexdigest()

        datos = contenido_parseado_por_hash.get(h, {})
        texto = str(datos.get("texto_crudo", ""))

        peso = d.peso_kb if d.peso_kb > 0 else float(datos.get("peso_kb", 0.0))
        if peso == 0.0 and d.file_bytes:
            peso = round(len(d.file_bytes) / 1024.0, 2)

        res = ResultadoParseo({
            "archivo": d.archivo,
            "extension": d.extension,
            "peso_kb": peso,
            "hash_sha256": h,
            "ruta_interna": d.ruta_interna,
            "zip_raiz": d.zip_raiz,
            "zip_anidado": d.zip_anidado,
            "num_paginas": int(datos.get("num_paginas", 1)),
            "paginas_ocr": int(datos.get("paginas_ocr", 0)),
            "ratio_ocr": float(datos.get("ratio_ocr", 0.0)),
            "num_bloques_xy": int(datos.get("num_bloques_xy", 0)),
            "bloques_por_pagina": float(datos.get("bloques_por_pagina", 0.0)),
            "orientacion_ratio": float(datos.get("orientacion_ratio", 0.0)),
            "confianza_prom": float(datos.get("confianza_prom", 100.0)),
            "num_nodos_xml": int(datos.get("num_nodos_xml", 0)),
            "total_caracteres": int(datos.get("total_caracteres", len(texto))),
            "total_palabras": int(datos.get("total_palabras", len(texto.split()))),
            "total_lineas": int(datos.get("total_lineas", texto.count("\n") + (1 if len(texto) > 0 else 0))),
            "ratio_digitos": float(datos.get("ratio_digitos", 0.0)),
            "ratio_mayusculas": float(datos.get("ratio_mayusculas", 0.0)),
            "num_pipes": int(datos.get("num_pipes", texto.count("|"))),
            "texto_crudo": texto,
        })
        if "clase_documento" in datos:
            res["clase_documento"] = datos["clase_documento"]

        resultados.append(res)

    ms_total = (time.perf_counter() - t0) * 1000.0

    if logger is not None:
        reutilizados = len(documentos) - len(tareas_unicas)
        msg = (
            f"Parseo multiformato completado: {len(resultados)} documentos procesados "
            f"({len(tareas_unicas)} únicos en hilos, {reutilizados} cacheados/clones)"
        )
        if hasattr(logger, "success"):
            logger.success("PARSER-MULTICORE", msg, duration_ms=ms_total)
        elif hasattr(logger, "info"):
            logger.info("PARSER-MULTICORE", msg, duration_ms=ms_total)

    return resultados


__all__ = [
    "FEATURES_NUMERICAS",
    "ResultadoParseo",
    "calcular_15_features",
    "parsear_pdf_bytes",
    "parsear_xml_bytes",
    "parsear_xlsx_bytes",
    "parsear_texto_plano_bytes",
    "parsear_documento",
    "parsear_lote_documentos",
]
