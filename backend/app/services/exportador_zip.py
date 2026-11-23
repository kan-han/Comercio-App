"""Servicio organizador y exportador de expedientes aduanales ordenados en ZIP (Anti-Multas).

Implementa la reorganización normativa por carpetas (Art. 36, 36-A y 59 Ley Aduanera y Anexo 22 RGCE)
y estandariza nombres de archivo a partir de lotes desordenados (e.g. scan001.pdf, zips anidados)
generando un paquete ZIP listo para resguardo digital y defensa ante auditorías SAT/ANAM.
"""

from __future__ import annotations

import io
import json
import re
import time
import zipfile
from collections import defaultdict
from pathlib import Path
from typing import Any, Optional

from ..core.logger import PipelineLogger
from ..schemas import NOMBRES_AMIGABLES_CLASE, CustomsGraphResponse

# Mapeo oficial de las 23 clases documentales hacia 5 carpetas normativas de archivo aduanal.
CARPETA_NORMATIVA_POR_CLASE: dict[str, str] = {
    # 01: Pedimento y Despacho SAAI
    "PEDIMENTO_PDF": "01_Pedimento_y_Despacho_SAAI",
    "SAAI_PEDIMENTO_M3": "01_Pedimento_y_Despacho_SAAI",
    "SAAI_PAGO_VALIDACION": "01_Pedimento_y_Despacho_SAAI",
    "SAAI_VALIDACION_ERR": "01_Pedimento_y_Despacho_SAAI",
    "DODA_PITA_PDF": "01_Pedimento_y_Despacho_SAAI",
    # 02: Valor Comercial y Comprobantes Fiscales (CFDI)
    "FACTURA_COMERCIAL_INTL_PDF": "02_Valor_Comercial_y_CFDI",
    "CFDI_PDF": "02_Valor_Comercial_y_CFDI",
    "CFDI_XML": "02_Valor_Comercial_y_CFDI",
    "CUENTA_GASTOS_ADUANAL_PDF": "02_Valor_Comercial_y_CFDI",
    # 03: Declaraciones VUCEM (COVE y e-Documents)
    "COVE_ACUSE_PDF": "03_Declaraciones_VUCEM_COVE_y_eDoc",
    "COVE_FORMATO_PDF": "03_Declaraciones_VUCEM_COVE_y_eDoc",
    "COVE_XML": "03_Declaraciones_VUCEM_COVE_y_eDoc",
    "EDOCUMENT_ACUSE_PDF": "03_Declaraciones_VUCEM_COVE_y_eDoc",
    "VUCEM_ENVIO_XML": "03_Declaraciones_VUCEM_COVE_y_eDoc",
    "VUCEM_RECIBO_XML": "03_Declaraciones_VUCEM_COVE_y_eDoc",
    # 04: Transporte, Logística y Empaque
    "TRANSPORTE_BOL_CARTA_PORTE_PDF": "04_Transporte_Logistica_y_Empaque",
    "PACKING_LIST_PDF": "04_Transporte_Logistica_y_Empaque",
    "PACKING_LIST_XLSX": "04_Transporte_Logistica_y_Empaque",
    "CARTA_ESCRITO_ADUANA_PDF": "04_Transporte_Logistica_y_Empaque",
    # 05: Valoración Art. 59 LA, Certificados de Origen y Calidad
    "MANIFESTACION_VALOR_PDF": "05_Valoracion_Art59_Origen_y_Calidad",
    "HOJA_CALCULO_PDF": "05_Valoracion_Art59_Origen_y_Calidad",
    "CERTIFICADO_ORIGEN_TMEC_PDF": "05_Valoracion_Art59_Origen_y_Calidad",
    "CERTIFICADO_CALIDAD_MTR_PDF": "05_Valoracion_Art59_Origen_y_Calidad",
}

_CLASE_CORTA_MAP: dict[str, str] = {
    "PEDIMENTO_PDF": "PEDIMENTO_PRINCIPAL",
    "SAAI_PEDIMENTO_M3": "ARCHIVO_SAAI_M3",
    "SAAI_PAGO_VALIDACION": "VALIDACION_PAGO_SAAI",
    "SAAI_VALIDACION_ERR": "ACUSE_PREVALIDACION_ERR",
    "DODA_PITA_PDF": "DODA_PITA",
    "FACTURA_COMERCIAL_INTL_PDF": "FACTURA_COMERCIAL",
    "CFDI_PDF": "CFDI_REPRESENTACION_IMPRESA",
    "CFDI_XML": "CFDI_XML",
    "CUENTA_GASTOS_ADUANAL_PDF": "CUENTA_GASTOS",
    "COVE_ACUSE_PDF": "ACUSE_VALOR_COVE",
    "COVE_FORMATO_PDF": "DETALLE_COVE",
    "COVE_XML": "COVE_VUCEM_XML",
    "EDOCUMENT_ACUSE_PDF": "ACUSE_EDOCUMENT",
    "VUCEM_ENVIO_XML": "VUCEM_ENVIO_XML",
    "VUCEM_RECIBO_XML": "VUCEM_RECIBO_XML",
    "TRANSPORTE_BOL_CARTA_PORTE_PDF": "TRANSPORTE_BL_CARTAPORTE",
    "PACKING_LIST_PDF": "LISTA_EMPAQUE_PDF",
    "PACKING_LIST_XLSX": "LISTA_EMPAQUE_XLSX",
    "CARTA_ESCRITO_ADUANA_PDF": "ESCRITO_ADUANAL",
    "MANIFESTACION_VALOR_PDF": "MANIFESTACION_VALOR",
    "HOJA_CALCULO_PDF": "HOJA_CALCULO_VALOR",
    "CERTIFICADO_ORIGEN_TMEC_PDF": "CERTIFICADO_ORIGEN_TMEC",
    "CERTIFICADO_CALIDAD_MTR_PDF": "CERTIFICADO_CALIDAD_MTR",
}

_RE_SAFE_TOKEN = re.compile(r"[^A-Za-z0-9_-]+")
_RE_PEDIMENTO_M3 = re.compile(r"^501\|([^|]*)\|([^|]*)\|([^|]*)\|[^|]*\|([^|]*)", re.MULTILINE)
_RE_PEDIMENTO_PDF = re.compile(r"NUM\.?\s*PEDIMENTO:?\s*(?:\|\s*)*(?:\d{2}\s+\d{4}\s*\|\s*)?(\d{7})\b")
_RE_CVE_PEDIMENTO = re.compile(r"CVE\.?\s*PEDIMENTO:?\s*(?:\|\s*)*\b(A1|IN|V1|RT|R1|AF|F4|BO)\b")
_RE_RFC = re.compile(r"\b([A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3})\b")


def _limpiar_token(valor: str, default: str = "SIN_DATO") -> str:
    limpio = _RE_SAFE_TOKEN.sub("_", (valor or "").strip()).strip("_")
    return limpio or default


def _extraer_identidad_expediente(documentos_analizados: list[dict[str, Any]]) -> dict[str, str]:
    """Obtiene pedimento, patente, aduana, clave y RFC desde los documentos analizados."""
    pedimento = "SIN_PEDIMENTO"
    patente = "DESC"
    aduana = "DESC"
    cve = "DESC"
    rfc = "SIN_RFC"

    for doc in documentos_analizados:
        clase = str(doc.get("clase_documento") or "")
        txt = str(doc.get("texto_crudo") or "").upper()
        if not txt:
            continue

        if clase == "SAAI_PEDIMENTO_M3" or "501|" in txt:
            m3 = _RE_PEDIMENTO_M3.search(txt)
            if m3:
                patente = (m3.group(1) or patente).strip() or patente
                pedimento = (m3.group(2) or pedimento).strip() or pedimento
                aduana = (m3.group(3) or aduana).strip() or aduana
                cve = (m3.group(4) or cve).strip() or cve
            for ln in txt.splitlines():
                if ln.startswith("501|"):
                    partes = [p.strip() for p in ln.split("|")]
                    if len(partes) > 8 and partes[8]:
                        rfc = partes[8]
                    elif len(partes) > 7 and partes[7]:
                        rfc = partes[7]
                    break

        if pedimento == "SIN_PEDIMENTO":
            m_ped = _RE_PEDIMENTO_PDF.search(txt)
            if m_ped:
                pedimento = m_ped.group(1)
        if cve == "DESC":
            m_cve = _RE_CVE_PEDIMENTO.search(txt)
            if m_cve:
                cve = m_cve.group(1)
        if rfc == "SIN_RFC":
            m_rfc = _RE_RFC.search(txt)
            if m_rfc:
                rfc = m_rfc.group(1)

    return {
        "numero_pedimento": pedimento,
        "patente": patente,
        "aduana": aduana,
        "cve_pedimento": cve,
        "rfc": rfc,
    }


def _resolver_extension_salida(doc: dict[str, Any]) -> str:
    ext = str(doc.get("extension") or "").strip().lower()
    if not ext or ext == "sin_extension":
        nombre = str(doc.get("archivo") or "")
        ext = Path(nombre).suffix.lower()
    if ext and not ext.startswith("."):
        ext = f".{ext}"
    if not ext or len(ext) > 10:
        return ".txt"
    return ext


def planificar_estructura_ordenada(
    documentos_analizados: list[dict[str, Any]],
    num_pedimento: str = "SIN_PEDIMENTO",
) -> list[dict[str, Any]]:
    """Asigna carpeta normativa y nombre estandarizado único a cada documento del expediente."""
    ped_token = _limpiar_token(num_pedimento, default="SIN_PED")
    contadores_clase: dict[tuple[str, str], int] = defaultdict(int)
    rutas_usadas: set[str] = set()
    plan: list[dict[str, Any]] = []

    for idx, doc in enumerate(documentos_analizados):
        clase = str(doc.get("clase_documento") or "FACTURA_COMERCIAL_INTL_PDF")
        carpeta = CARPETA_NORMATIVA_POR_CLASE.get(clase, "02_Valor_Comercial_y_CFDI")
        etiqueta_corta = _CLASE_CORTA_MAP.get(clase, _limpiar_token(clase, "DOCUMENTO"))
        ext = _resolver_extension_salida(doc)

        contadores_clase[(carpeta, clase)] += 1
        seq = contadores_clase[(carpeta, clase)]

        nombre_base = f"PED_{ped_token}_{seq:02d}_{etiqueta_corta}"
        nombre_std = f"{nombre_base}{ext}"
        ruta_destino = f"{carpeta}/{nombre_std}"

        desempate = 1
        while ruta_destino in rutas_usadas:
            desempate += 1
            nombre_std = f"{nombre_base}_{desempate}{ext}"
            ruta_destino = f"{carpeta}/{nombre_std}"
        rutas_usadas.add(ruta_destino)

        nombre_amigable = NOMBRES_AMIGABLES_CLASE.get(clase, (clase, "Documento"))[0]
        plan.append({
            "index": idx,
            "archivo_original": str(doc.get("archivo") or f"documento_{idx}{ext}"),
            "ruta_interna_origen": str(doc.get("ruta_interna") or doc.get("archivo") or f"documento_{idx}{ext}"),
            "sha256": str(doc.get("hash_sha256") or "N/A"),
            "extension": ext,
            "peso_kb": float(doc.get("peso_kb") or 0.0),
            "clase_documento": clase,
            "nombre_amigable": nombre_amigable,
            "confianza_pct": float(doc.get("confianza_pct") or 100.0),
            "carpeta_normativa": carpeta,
            "nombre_estandarizado": nombre_std,
            "ruta_destino_zip": ruta_destino,
        })

    return plan


def _extraer_alertas_de_grafo(
    graph_response: CustomsGraphResponse | dict[str, Any] | None,
) -> tuple[float, str, list[dict[str, Any]]]:
    """Extrae score, semáforo y lista consolidada de alertas desde CustomsGraphResponse o dict."""
    if graph_response is None:
        return 0.0, "PENDIENTE", []

    if isinstance(graph_response, dict):
        metrics = graph_response.get("metrics") or {}
        score = float(metrics.get("score_auditoria") or 0.0) if isinstance(metrics, dict) else 0.0
        batch_name = str(graph_response.get("batchName") or "")
        nodes = graph_response.get("nodes") or []
    else:
        score = float(getattr(graph_response.metrics, "score_auditoria", 0.0) or 0.0) if graph_response.metrics else 0.0
        batch_name = str(graph_response.batchName or "")
        nodes = graph_response.nodes

    semaforo = "COMPLETADO"
    if "(" in batch_name and batch_name.endswith(")"):
        semaforo = batch_name.rsplit("(", 1)[-1][:-1].strip()

    alertas: list[dict[str, Any]] = []
    for node in nodes:
        if isinstance(node, dict):
            n_id = str(node.get("id") or "")
            n_folio = str(node.get("folio") or "")
            n_type = str(node.get("type") or "")
            n_status = str(node.get("status") or "ok")
            raw_alertas = (node.get("audit") or {}).get("alertas") or []
        else:
            n_id = node.id
            n_folio = node.folio
            n_type = node.type
            n_status = str(node.status)
            raw_alertas = node.audit.alertas

        for alerta in raw_alertas:
            if isinstance(alerta, dict):
                alertas.append({
                    "nodo_id": n_id,
                    "documento": n_folio,
                    "tipo": n_type,
                    "codigo": str(alerta.get("codigo") or ""),
                    "titulo": str(alerta.get("titulo") or ""),
                    "descripcion": str(alerta.get("descripcion") or ""),
                    "fundamento_legal": str(alerta.get("infraccion") or ""),
                    "sancion_estimada": str(alerta.get("sancionEstimada") or ""),
                    "nivel_riesgo": "CRITICO" if n_status == "danger" else "ADVERTENCIA",
                })
            else:
                alertas.append({
                    "nodo_id": n_id,
                    "documento": n_folio,
                    "tipo": n_type,
                    "codigo": alerta.codigo,
                    "titulo": alerta.titulo,
                    "descripcion": alerta.descripcion,
                    "fundamento_legal": alerta.infraccion,
                    "sancion_estimada": alerta.sancionEstimada,
                    "nivel_riesgo": "CRITICO" if n_status == "danger" else "ADVERTENCIA",
                })
    return score, semaforo, alertas


def construir_zip_ordenado_en_ram(
    nombre_expediente: str,
    documentos_analizados: list[dict[str, Any]],
    graph_response: CustomsGraphResponse | dict[str, Any] | None = None,
    logger: Optional[PipelineLogger] = None,
    identidad_override: Optional[dict[str, str]] = None,
) -> tuple[bytes, str, dict[str, Any]]:
    """Genera un archivo ZIP en RAM con carpetas normativas y dictamen de auditoría anti-multas."""
    t0 = time.perf_counter()
    if logger is None:
        logger = PipelineLogger(job_id=f"export_{int(time.time())}", enable_ansi=False)

    identidad = _extraer_identidad_expediente(documentos_analizados)
    if identidad_override:
        placeholders = {"", "SIN_PEDIMENTO", "SIN_RFC", "DESC", "NO_DETECTADO"}
        for clave in ("numero_pedimento", "patente", "aduana", "cve_pedimento", "rfc"):
            val_actual = str(identidad.get(clave) or "").strip()
            val_override = str(identidad_override.get(clave) or "").strip()
            if val_actual in placeholders and val_override not in placeholders:
                identidad[clave] = val_override
    plan = planificar_estructura_ordenada(documentos_analizados, num_pedimento=identidad["numero_pedimento"])
    score, semaforo, alertas = _extraer_alertas_de_grafo(graph_response)

    generado_utc = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    ped_clean = _limpiar_token(identidad["numero_pedimento"], "SIN_PEDIMENTO")
    rfc_clean = _limpiar_token(identidad["rfc"], "SIN_RFC")
    nombre_zip_salida = f"EXPEDIENTE_{ped_clean}_{rfc_clean}_ORDENADO.zip"

    dictamen = {
        "sistema": "Comercio App — Auditoría Documental Aduanera",
        "expediente_origen": nombre_expediente,
        "archivo_zip_generado": nombre_zip_salida,
        "generado_en": generado_utc,
        "identidad_operacion": identidad,
        "score_auditoria": score,
        "semaforo_normativo": semaforo,
        "total_documentos_empaquetados": len(plan),
        "total_alertas_omisiones": len(alertas),
        "alertas_y_omisiones": alertas,
        "mapa_reorganizacion_documental": plan,
    }

    lineas_indice = [
        "================================================================================",
        "ÍNDICE NORMATIVO DE EXPEDIENTE ELECTRÓNICO ADUANAL (ART. 36, 36-A Y 59 LA)",
        "================================================================================",
        f"Expediente de Origen : {nombre_expediente}",
        f"Paquete Generado     : {nombre_zip_salida}",
        f"Fecha UTC            : {generado_utc}",
        f"Número de Pedimento  : {identidad['numero_pedimento']} (Patente: {identidad['patente']} | Aduana: {identidad['aduana']} | Clave: {identidad['cve_pedimento']})",
        f"RFC Importador/Exp.  : {identidad['rfc']}",
        f"Score de Auditoría   : {score}% — {semaforo}",
        f"Total Documentos     : {len(plan)}",
        f"Alertas / Omisiones  : {len(alertas)}",
        "",
        "--------------------------------------------------------------------------------",
        "1. ESTRUCTURA ESTANDARIZADA DEL EXPEDIENTE",
        "--------------------------------------------------------------------------------",
    ]

    por_carpeta: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for item in plan:
        por_carpeta[item["carpeta_normativa"]].append(item)

    for carpeta in sorted(por_carpeta.keys()):
        lineas_indice.append(f"\n[{carpeta}/]")
        for item in por_carpeta[carpeta]:
            lineas_indice.append(
                f"  - {item['nombre_estandarizado']}  "
                f"[{item['nombre_amigable']} | Conf: {item['confianza_pct']:.1f}%]"
            )
            lineas_indice.append(
                f"      Origen: {item['ruta_interna_origen']} | SHA-256: {item['sha256']}"
            )

    lineas_indice.extend([
        "",
        "--------------------------------------------------------------------------------",
        "2. HALLAZGOS PREVENTIVOS PARA EVITAR MULTAS ADUANALES",
        "--------------------------------------------------------------------------------",
    ])
    if alertas:
        for i, al in enumerate(alertas, start=1):
            lineas_indice.append(
                f"  {i}. [{al['codigo']}] {al['titulo']} ({al['nivel_riesgo']})\n"
                f"     Detalle   : {al['descripcion']}\n"
                f"     Fundamento: {al['fundamento_legal']} | Sanción estimada: {al['sancion_estimada']}"
            )
    else:
        lineas_indice.append("  Sin omisiones ni discrepancias fiscales detectadas. Expediente íntegro al 100%.")

    # Recuperar desde SQLite (tabla `archivos_binarios`) cualquier binario original que no venga ya en RAM
    hashes_faltantes: list[str] = []
    for item in plan:
        doc = documentos_analizados[item["index"]]
        raw_mem = doc.get("file_bytes")
        if not (isinstance(raw_mem, (bytes, bytearray)) and len(raw_mem) > 0):
            sha_key = str(item.get("sha256") or "").strip().lower()
            if sha_key and sha_key != "n/a":
                hashes_faltantes.append(sha_key)

    blobs_sqlite: dict[str, bytes] = {}
    if hashes_faltantes:
        try:
            from ..core.database import db_service

            blobs_sqlite = db_service.obtener_binarios_lote(hashes_faltantes)
        except Exception:
            blobs_sqlite = {}

    binarios_originales = 0
    payloads_por_indice: dict[int, bytes] = {}
    for item in plan:
        idx_doc = item["index"]
        doc = documentos_analizados[idx_doc]
        raw_bytes = doc.get("file_bytes")
        sha_key = str(item.get("sha256") or "").strip().lower()

        if isinstance(raw_bytes, (bytes, bytearray)) and len(raw_bytes) > 0:
            payloads_por_indice[idx_doc] = bytes(raw_bytes)
            item["origen_contenido"] = "BINARIO_ORIGINAL_RAM"
            binarios_originales += 1
        elif sha_key in blobs_sqlite:
            payloads_por_indice[idx_doc] = blobs_sqlite[sha_key]
            item["origen_contenido"] = "BINARIO_ORIGINAL_SQLITE"
            binarios_originales += 1
        else:
            item["origen_contenido"] = "RESPALDO_TEXTO_CATALOGO"
            texto = str(doc.get("texto_crudo") or "").strip()
            if texto:
                payloads_por_indice[idx_doc] = texto.encode("utf-8", errors="replace")
            else:
                payloads_por_indice[idx_doc] = (
                    f"Documento sin binario en base de datos: {item['archivo_original']}\n"
                    f"Clase: {item['clase_documento']}\n"
                    f"SHA-256: {item['sha256']}\n"
                ).encode("utf-8")

    dictamen["total_binarios_originales"] = binarios_originales

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "00_DICTAMEN_AUDITORIA_Y_CUMPLIMIENTO.json",
            json.dumps(dictamen, indent=2, ensure_ascii=False).encode("utf-8"),
        )
        zf.writestr(
            "00_INDICE_NORMATIVO_EXPEDIENTE.txt",
            "\n".join(lineas_indice).encode("utf-8"),
        )

        for item in plan:
            zf.writestr(item["ruta_destino_zip"], payloads_por_indice[item["index"]])

    zip_bytes = buffer.getvalue()
    dur_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    resumen = {
        "nombre_zip": nombre_zip_salida,
        "tamano_kb": round(len(zip_bytes) / 1024.0, 2),
        "total_documentos": len(plan),
        "total_binarios_originales": binarios_originales,
        "total_carpetas": len(por_carpeta),
        "score_auditoria": score,
        "semaforo": semaforo,
        "plan_documentos": plan,
        "identidad": identidad,
    }
    logger.success(
        "SISTEMA",
        f"Paquete ordenado '{nombre_zip_salida}' generado en RAM ({len(plan)} docs en {len(por_carpeta)} carpetas, {resumen['tamano_kb']} KB)",
        duration_ms=dur_ms,
    )
    return zip_bytes, nombre_zip_salida, resumen
