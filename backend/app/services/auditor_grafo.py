"""Servicio de Auditoría de Grafo Aduanal y Reconciliación Cruzada (Etapa D).

Implementa la reconciliación entre Pedimento (SAAI M3 / PDF), declaraciones VUCEM (COVEs, e-Docs),
comprobantes fiscales (CFDI / Facturas comerciales), valoración aduanal (Manifestación de Valor y
Hoja de Cálculo bajo Art. 59 Ley Aduanera y Regla 1.5.1 RGCE) y documentos de transporte/empaque.
Genera la topología de grafo semántico en 4 columnas y detecta omisiones mediante nodos fantasma.
"""

from __future__ import annotations

import re
import time
from types import SimpleNamespace
from typing import Any, Optional

from ..core.logger import PipelineLogger
from ..schemas import (
    NOMBRES_AMIGABLES_CLASE,
    AuditAlert,
    ConsoleLogEntry,
    CustomsGraphResponse,
    GraphEdge,
    GraphNode,
    NodeAudit,
    NodeLineage,
    PipelineMetrics,
    SummaryMetric,
)

# Soporte de coordenadas x, y tanto directo (node.x) como vía objeto position (node.position.x)
if not hasattr(GraphNode, "position"):
    setattr(GraphNode, "position", property(lambda self: SimpleNamespace(x=self.x, y=self.y)))

# Clases documentales canónicas para evaluación de presencia
CLASES_PEDIMENTO: set[str] = {"PEDIMENTO_PDF", "SAAI_PEDIMENTO_M3"}

CLASES_FACTURA_VALOR: set[str] = {
    "CFDI_XML",
    "CFDI_PDF",
    "FACTURA_COMERCIAL_INTL_PDF",
    "COVE_FORMATO_PDF",
    "COVE_XML",
}

# Documentos donde legítimamente aparece el RFC del Agente Aduanal, Transportista o Banco
CLASES_EXENTAS_RFC_TERCERO: set[str] = {
    "CUENTA_GASTOS_ADUANAL_PDF",
    "TRANSPORTE_BOL_CARTA_PORTE_PDF",
    "SAAI_PAGO_VALIDACION",
    "SAAI_VALIDACION_ERR",
    "DODA_PITA_PDF",
}

# Mapeo oficial de las 23 clases documentales a las 4 columnas semánticas:
# Col 0 (x=80): VUCEM y Declaraciones
# Col 1 (x=440): Pedimento y Despacho Aduanal
# Col 2 (x=800): Operación Comercial y Logística
# Col 3 (x=1160): Valoración, Calidad y Finanzas
COL_MAPPING: dict[str, int] = {
    # Columna 0: VUCEM y Declaraciones
    "COVE_ACUSE_PDF": 0,
    "COVE_XML": 0,
    "COVE_FORMATO_PDF": 0,
    "EDOCUMENT_ACUSE_PDF": 0,
    "VUCEM_ENVIO_XML": 0,
    "VUCEM_RECIBO_XML": 0,
    # Columna 1: Pedimento y Despacho Aduanal
    "PEDIMENTO_PDF": 1,
    "SAAI_PEDIMENTO_M3": 1,
    "SAAI_PAGO_VALIDACION": 1,
    "SAAI_VALIDACION_ERR": 1,
    "DODA_PITA_PDF": 1,
    # Columna 2: Operación Comercial y Logística
    "FACTURA_COMERCIAL_INTL_PDF": 2,
    "CFDI_PDF": 2,
    "CFDI_XML": 2,
    "TRANSPORTE_BOL_CARTA_PORTE_PDF": 2,
    "PACKING_LIST_PDF": 2,
    "PACKING_LIST_XLSX": 2,
    "CARTA_ESCRITO_ADUANA_PDF": 2,
    # Columna 3: Valoración, Calidad y Finanzas
    "HOJA_CALCULO_PDF": 3,
    "MANIFESTACION_VALOR_PDF": 3,
    "CUENTA_GASTOS_ADUANAL_PDF": 3,
    "CERTIFICADO_CALIDAD_MTR_PDF": 3,
    "CERTIFICADO_ORIGEN_TMEC_PDF": 3,
}

COL_X_COORDS: list[int] = [80, 440, 800, 1160]

# Expresiones regulares precompiladas de extracción y validación normativa
_RE_COVE = re.compile(r"\bCOVE[A-Z0-9]{8,10}\b")
_RE_EDOC = re.compile(r"\b0\d{3}\d{2}[0-9A-Z]{7}\b")
_RE_CVE_PEDIMENTO = re.compile(r"CVE\.?\s*PEDIMENTO:?\s*(?:\|\s*)*\b(A1|IN|V1|RT|R1|AF|F4|BO)\b")
_RE_RFC = re.compile(r"\b([A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3})\b")
_RE_NUM_PEDIMENTO_1 = re.compile(r"NUM\.?\s*PEDIMENTO:?\s*(?:\|\s*)*(?:\d{2}\s+\d{4}\s*\|\s*)?(\d{7})\b")
_RE_NUM_PEDIMENTO_FALLBACK_1 = re.compile(r"\b(\d{2})\s+(\d{2})\s+(\d{4})\s+(\d{7})\b")
_RE_NUM_PEDIMENTO_FALLBACK_2 = re.compile(r"PEDIMENTO:?\s*\|\s*(?:(\d{2})\s+)?(\d{4})\s*\|\s*(\d{7})\b")


def auditar_expediente(
    documentos_analizados: list[dict[str, Any]],
    nombre_expediente: str = "expediente_auditoria",
    logger: Optional[PipelineLogger] = None,
) -> CustomsGraphResponse:
    """Ejecuta la auditoría aduanal cruzada de un expediente y construye su topología de grafo.

    Parámetros:
    -----------
    documentos_analizados:
        Lista de diccionarios con metadatos y texto extraído de cada documento
        (clase_documento, texto_crudo, archivo, extension, peso_kb, num_paginas, hash_sha256).
    nombre_expediente:
        Nombre identificador del expediente o archivo .zip analizado.
    logger:
        Instancia de PipelineLogger para telemetría en consola y frontend.

    Retorna:
    --------
    CustomsGraphResponse con nodos, aristas, logs de consola y métricas de pipeline.
    """
    t0 = time.perf_counter()
    if logger is None:
        logger = PipelineLogger(job_id=f"audit_{int(time.time())}", enable_ansi=False)

    clases_presentes = set((d.get("clase_documento") or "DESCONOCIDO") for d in documentos_analizados)

    num_pedimento = "NO_DETECTADO"
    patente = "DESC"
    aduana = "DESC"
    cve_pedimento = "DESC"
    rfc_operador = "DESC"

    coves_declarados: set[str] = set()
    coves_soportados: set[str] = set()
    eds_declarados: set[str] = set()
    eds_soportados: set[str] = set()

    # -------------------------------------------------------------------------
    # Paso 1: Extracción de entidades declaradas y de soporte
    # -------------------------------------------------------------------------
    for doc in documentos_analizados:
        clase = doc.get("clase_documento") or ""
        txt = str(doc.get("texto_crudo") or "").upper()

        if clase == "SAAI_PEDIMENTO_M3":
            for ln in txt.splitlines():
                p = [x.strip() for x in ln.strip().split("|")]
                if len(p) > 5 and p[0] == "501":
                    patente = p[1] or patente
                    num_pedimento = p[2] or num_pedimento
                    aduana = p[3] or aduana
                    cve_pedimento = p[5] or cve_pedimento
                    if len(p) > 8 and p[8]:
                        rfc_operador = p[8]
                    elif len(p) > 7 and p[7]:
                        rfc_operador = p[7]
                elif len(p) > 3 and p[0] == "505":
                    m_cove = _RE_COVE.search(p[3])
                    if m_cove:
                        coves_declarados.add(m_cove.group(0))
                    for c in _RE_COVE.findall(ln):
                        coves_declarados.add(c)
                elif len(p) > 3 and p[0] == "507":
                    if len(p) > 2 and p[2] == "ED":
                        m_ed = _RE_EDOC.search(p[3])
                        if m_ed:
                            eds_declarados.add(m_ed.group(0))
                        for e in _RE_EDOC.findall(ln):
                            eds_declarados.add(e)

        elif clase == "PEDIMENTO_PDF":
            if cve_pedimento == "DESC":
                m_cve = _RE_CVE_PEDIMENTO.search(txt)
                if m_cve:
                    cve_pedimento = m_cve.group(1)
            if rfc_operador == "DESC":
                m_rfc = _RE_RFC.search(txt)
                if m_rfc:
                    rfc_operador = m_rfc.group(1)
            if num_pedimento == "NO_DETECTADO":
                m_ped = _RE_NUM_PEDIMENTO_1.search(txt)
                if m_ped:
                    num_pedimento = m_ped.group(1)

            for c in _RE_COVE.findall(txt):
                coves_declarados.add(c)
            for e in _RE_EDOC.findall(txt):
                eds_declarados.add(e)

        else:
            # Documentos soporte (Facturas, CFDI, Acuses VUCEM, Packing List, etc.)
            for c in _RE_COVE.findall(txt):
                coves_soportados.add(c)
            for e in _RE_EDOC.findall(txt):
                eds_soportados.add(e)

    # -------------------------------------------------------------------------
    # Paso 2: Pulido secundario de número de pedimento (Cell 70 notebook2)
    # -------------------------------------------------------------------------
    if num_pedimento == "NO_DETECTADO":
        for doc in documentos_analizados:
            if (doc.get("clase_documento") or "") == "PEDIMENTO_PDF":
                t = str(doc.get("texto_crudo") or "").upper()
                m2 = _RE_NUM_PEDIMENTO_FALLBACK_2.search(t)
                m1 = _RE_NUM_PEDIMENTO_FALLBACK_1.search(t)
                if m2:
                    patente = m2.group(2) or patente
                    num_pedimento = m2.group(3)
                    break
                elif m1:
                    patente = m1.group(3) or patente
                    num_pedimento = m1.group(4)
                    break

    # -------------------------------------------------------------------------
    # Paso 3: Reconciliación cruzada y cálculo de Score de cumplimiento
    # -------------------------------------------------------------------------
    tiene_pedimento = bool(clases_presentes & CLASES_PEDIMENTO)
    tiene_factura_valor = bool(clases_presentes & CLASES_FACTURA_VALOR)
    tiene_mv = "MANIFESTACION_VALOR_PDF" in clases_presentes
    tiene_hc = "HOJA_CALCULO_PDF" in clases_presentes

    coves_ok = coves_declarados & coves_soportados
    coves_faltantes = sorted(coves_declarados - coves_soportados)
    eds_ok = eds_declarados & eds_soportados
    eds_faltantes = sorted(eds_declarados - eds_soportados)

    puntos = 0.0
    hallazgos: list[str] = []

    # 1. Presencia de Pedimento Aduanal (+30 pts)
    if tiene_pedimento:
        puntos += 30.0
    else:
        hallazgos.append("Sin Pedimento (PDF/M3)")

    # 2. Presencia de Factura / CFDI / COVE de valor (+20 pts)
    if tiene_factura_valor:
        puntos += 20.0
    else:
        hallazgos.append("Sin CFDI/Factura/COVE de valor")

    # 3. Conciliación de COVEs (+25 pts)
    if coves_declarados:
        puntos += round(25.0 * (len(coves_ok) / len(coves_declarados)), 1)
        if coves_faltantes:
            hallazgos.append(f"Faltan {len(coves_faltantes)}/{len(coves_declarados)} COVEs")
    else:
        puntos += 25.0 if tiene_factura_valor else 10.0

    # 4. Conciliación de e-Documents (+15 pts)
    if eds_declarados:
        puntos += round(15.0 * (len(eds_ok) / len(eds_declarados)), 1)
        if eds_faltantes:
            hallazgos.append(f"Faltan {len(eds_faltantes)}/{len(eds_declarados)} e-Docs")
    else:
        puntos += 15.0 if ("EDOCUMENT_ACUSE_PDF" in clases_presentes or "VUCEM_RECIBO_XML" in clases_presentes) else 10.0

    # 5. Regla especial para Clave A1 (Art. 59 Ley Aduanera y Regla 1.5.1 RGCE) (+10 pts)
    if cve_pedimento == "A1":
        if tiene_mv and tiene_hc:
            puntos += 10.0
        else:
            faltan_val = [n for n, ok in [("MV", tiene_mv), ("HC", tiene_hc)] if not ok]
            hallazgos.append(f"Imp A1 sin {'/'.join(faltan_val)}")
            puntos += 5.0 if (tiene_mv or tiene_hc) else 0.0
    else:
        # Operaciones no A1 (IN, V1, RT, F4, R1, etc.) exentas legalmente de MV y HC
        puntos += 10.0

    score = min(100.0, round(puntos, 1))
    sin_hallazgos = len(hallazgos) == 0

    # Dictamen semafórico conforme a Etapa D (Cell 70 de notebook2)
    if not documentos_analizados:
        score = 0.0
        semaforo = "🔴 INCOMPLETO / RIESGO"
    elif score == 100.0 and sin_hallazgos and tiene_pedimento:
        semaforo = "🟢 APROBADO"
    elif score >= 75.0 and tiene_pedimento:
        semaforo = "🟡 OBSERVACIÓN"
    else:
        semaforo = "🔴 INCOMPLETO / RIESGO"

    # -------------------------------------------------------------------------
    # Paso 4: Construcción de Nodos del Grafo (Layout 4 Columnas)
    # -------------------------------------------------------------------------
    col_counts = [0, 0, 0, 0]
    nodes: list[GraphNode] = []
    edges: list[GraphEdge] = []
    pedimento_node_id: Optional[str] = None

    for idx, doc in enumerate(documentos_analizados):
        clase = doc.get("clase_documento") or "DESCONOCIDO"
        nombre_amigable, sub_desc = NOMBRES_AMIGABLES_CLASE.get(clase, (clase, "Documento"))
        node_id = f"node_{idx}_{clase.lower()}"
        col_idx = COL_MAPPING.get(clase, 2)
        node_x = COL_X_COORDS[col_idx]
        node_y = 80 + col_counts[col_idx] * 220
        col_counts[col_idx] += 1

        if clase in CLASES_PEDIMENTO and pedimento_node_id is None:
            pedimento_node_id = node_id

        # Auditoría de concordancia fiscal de RFC (excluyendo documentos de terceros: Agente Aduanal/Transportista)
        node_alerts: list[AuditAlert] = []
        doc_txt = str(doc.get("texto_crudo", "") or "")
        archivo_upper = str(doc.get("archivo") or "").upper()
        doc_status: str = "ok"
        if (
            clase not in CLASES_PEDIMENTO
            and clase not in CLASES_EXENTAS_RFC_TERCERO
            and "-CG-" not in archivo_upper
            and rfc_operador != "DESC"
        ):
            doc_rfcs = [r for r in _RE_RFC.findall(doc_txt.upper()) if r != "XEXX010101000"]
            if doc_rfcs and all(r != rfc_operador for r in doc_rfcs):
                node_alerts.append(
                    AuditAlert(
                        codigo="RFC-MISMATCH",
                        titulo="Discrepancia de RFC detectada",
                        descripcion=f"El RFC en el documento ({doc_rfcs[0]}) no coincide con el RFC declarado ({rfc_operador}).",
                        infraccion="Art. 89 Código Fiscal de la Federación",
                        sancionEstimada="Observación / Reclasificación",
                    )
                )
                doc_status = "warn"

        peso_kb = float(doc.get("peso_kb") or 0.0)
        num_pags = int(doc.get("num_paginas") or 1)
        archivo_nombre = str(doc.get("archivo", f"DOC-{idx}"))
        ext_raw = str(doc.get("extension", ".pdf") or ".pdf")
        fmt_str = ext_raw.replace(".", "").upper() if ext_raw else "PDF"
        sha_str = str(doc.get("hash_sha256", "N/A"))

        nodes.append(
            GraphNode(
                id=node_id,
                type=nombre_amigable,
                subtype=sub_desc,
                folio=archivo_nombre,
                format=fmt_str,
                status=doc_status,  # type: ignore[arg-type]
                x=node_x,
                y=node_y,
                summaryMetrics=[
                    SummaryMetric(label="Tamaño", value=f"{peso_kb:.1f} KB"),
                    SummaryMetric(label="Páginas", value=str(num_pags)),
                ],
                attributes={
                    "Archivo": archivo_nombre,
                    "Extensión": ext_raw,
                    "SHA-256": sha_str[:16] + "..." if len(sha_str) > 16 else sha_str,
                },
                lineage=NodeLineage(
                    archivoOrigen=archivo_nombre,
                    paginas=str(num_pags),
                    moduloExtractor="Parser Multiformato",
                    tiempoProcesamiento="1.2 ms",
                    sha256=sha_str,
                ),
                audit=NodeAudit(
                    estado="CUMPLIMIENTO_VERIFICADO" if not node_alerts else "OBSERVACION_PARCIAL",
                    alertas=node_alerts,
                ),
            )
        )

    # Aristas relacionales hacia el documento principal (Pedimento) y cruces por folio COVE / e-Document
    if pedimento_node_id:
        cove_nodes_map: dict[str, list[str]] = {}
        factura_nodes_map: dict[str, list[str]] = {}

        for idx_n, node in enumerate(nodes):
            doc_n = documentos_analizados[idx_n] if idx_n < len(documentos_analizados) else {}
            clase_n = str(doc_n.get("clase_documento") or "")
            txt_n = str(doc_n.get("texto_crudo") or "").upper()
            coves_doc = sorted(set(_RE_COVE.findall(txt_n)))
            edocs_doc = sorted(set(_RE_EDOC.findall(txt_n)))

            for c_id in coves_doc:
                if clase_n in ("COVE_ACUSE_PDF", "COVE_FORMATO_PDF", "COVE_XML"):
                    cove_nodes_map.setdefault(c_id, []).append(node.id)
                elif clase_n in ("FACTURA_COMERCIAL_INTL_PDF", "CFDI_PDF", "CFDI_XML"):
                    factura_nodes_map.setdefault(c_id, []).append(node.id)

            if node.id != pedimento_node_id:
                if coves_doc and clase_n in ("COVE_ACUSE_PDF", "COVE_FORMATO_PDF", "COVE_XML"):
                    edge_label = f"COVE {coves_doc[0]}"
                elif edocs_doc and clase_n in ("EDOCUMENT_ACUSE_PDF", "VUCEM_ENVIO_XML", "VUCEM_RECIBO_XML"):
                    edge_label = f"e-Doc {edocs_doc[0]}"
                else:
                    edge_label = "ampara documento"

                edges.append(
                    GraphEdge(
                        id=f"edge_{pedimento_node_id}_{node.id}",
                        from_node=pedimento_node_id,
                        to=node.id,
                        label=edge_label,
                        type="comercial",
                        isDashed=False,
                        isDanger=False,
                    )
                )

        # Enlazar específicamente cada COVE con su Factura/CFDI correspondiente cuando comparten folio
        for c_folio, c_nodos in cove_nodes_map.items():
            for f_nodo in factura_nodes_map.get(c_folio, []):
                c_origen = c_nodos[0]
                if c_origen != f_nodo:
                    edges.append(
                        GraphEdge(
                            id=f"edge_cove_{c_origen}_{f_nodo}",
                            from_node=c_origen,
                            to=f_nodo,
                            label=f"respalda {c_folio}",
                            type="cruce_valor",
                            isDashed=False,
                            isDanger=False,
                        )
                    )

    # -------------------------------------------------------------------------
    # Paso 5: Generación de Nodos Fantasma para omisiones detectadas
    # -------------------------------------------------------------------------

    # 5.1 COVEs declarados no localizados
    for c_faltante in coves_faltantes:
        phantom_id = f"node_missing_cove_{c_faltante}"
        p_x = COL_X_COORDS[0]
        p_y = 80 + col_counts[0] * 220
        col_counts[0] += 1
        nodes.append(
            GraphNode(
                id=phantom_id,
                type="Acuse de Valor (COVE)",
                subtype="Comprobante VUCEM Faltante",
                folio=f"{c_faltante} (OMISIÓN)",
                format="FALTANTE",
                status="danger",
                x=p_x,
                y=p_y,
                summaryMetrics=[
                    SummaryMetric(label="Folio", value=c_faltante),
                    SummaryMetric(label="Estatus", value="No Localizado"),
                ],
                attributes={"Folio Requerido": c_faltante, "Motivo": "Declarado en pedimento sin respaldo"},
                lineage=NodeLineage(
                    archivoOrigen="Ausente en lote digital",
                    paginas="0",
                    moduloExtractor="Auditor Anexo 22",
                    tiempoProcesamiento="0.1 ms",
                    sha256="N/A",
                ),
                audit=NodeAudit(
                    estado="RIESGO_FISCAL_CRITICO",
                    alertas=[
                        AuditAlert(
                            codigo="COVE-MISSING",
                            titulo="Falta acuse COVE declarado en Pedimento",
                            descripcion=f"El folio {c_faltante} fue declarado en el pedimento pero no fue aportado.",
                            infraccion="Art. 59-A / 184-A Fracc. I Ley Aduanera",
                            sancionEstimada="$4,850 a $7,280 MXN",
                        )
                    ],
                ),
            )
        )
        if pedimento_node_id:
            edges.append(
                GraphEdge(
                    id=f"edge_{pedimento_node_id}_{phantom_id}",
                    from_node=pedimento_node_id,
                    to=phantom_id,
                    label="omisión requerida",
                    type="alerta_omision",
                    isDashed=True,
                    isDanger=True,
                )
            )

    # 5.2 e-Documents declarados no localizados
    for ed_faltante in eds_faltantes:
        phantom_id = f"node_missing_edoc_{ed_faltante}"
        p_x = COL_X_COORDS[0]
        p_y = 80 + col_counts[0] * 220
        col_counts[0] += 1
        nodes.append(
            GraphNode(
                id=phantom_id,
                type="Acuse e-Document",
                subtype="Digitalización Faltante",
                folio=f"{ed_faltante} (OMISIÓN)",
                format="FALTANTE",
                status="danger",
                x=p_x,
                y=p_y,
                summaryMetrics=[
                    SummaryMetric(label="Folio", value=ed_faltante),
                    SummaryMetric(label="Estatus", value="No Localizado"),
                ],
                attributes={"Folio Requerido": ed_faltante, "Motivo": "Declarado en pedimento sin respaldo"},
                lineage=NodeLineage(
                    archivoOrigen="Ausente en lote digital",
                    paginas="0",
                    moduloExtractor="Auditor Anexo 22",
                    tiempoProcesamiento="0.1 ms",
                    sha256="N/A",
                ),
                audit=NodeAudit(
                    estado="RIESGO_FISCAL_CRITICO",
                    alertas=[
                        AuditAlert(
                            codigo="EDOC-MISSING",
                            titulo="Falta acuse e-Document declarado en Pedimento",
                            descripcion=f"El folio {ed_faltante} fue declarado pero no se localizó en el expediente.",
                            infraccion="Art. 36-A Fracc. I Ley Aduanera",
                            sancionEstimada="$4,850 a $7,280 MXN",
                        )
                    ],
                ),
            )
        )
        if pedimento_node_id:
            edges.append(
                GraphEdge(
                    id=f"edge_{pedimento_node_id}_{phantom_id}",
                    from_node=pedimento_node_id,
                    to=phantom_id,
                    label="omisión requerida",
                    type="alerta_omision",
                    isDashed=True,
                    isDanger=True,
                )
            )

    # 5.3 Manifestación de Valor y Hoja de Cálculo en Importación Definitiva (A1)
    if cve_pedimento == "A1":
        if not tiene_mv:
            phantom_id = "node_missing_mv"
            p_x = COL_X_COORDS[3]
            p_y = 80 + col_counts[3] * 220
            col_counts[3] += 1
            nodes.append(
                GraphNode(
                    id=phantom_id,
                    type="Manifestación de Valor",
                    subtype="Valoración Aduanal Omitida",
                    folio="OMISIÓN DETECTADA",
                    format="FALTANTE",
                    status="danger",
                    x=p_x,
                    y=p_y,
                    summaryMetrics=[
                        SummaryMetric(label="Obligación", value="Art. 59 LA"),
                        SummaryMetric(label="Estatus", value="Faltante"),
                    ],
                    attributes={"Régimen": "A1 Definitiva", "Requerimiento": "Manifestación de Valor obligatoria"},
                    lineage=NodeLineage(
                        archivoOrigen="Ausente en lote digital",
                        paginas="0",
                        moduloExtractor="Auditor Anexo 22",
                        tiempoProcesamiento="0.1 ms",
                        sha256="N/A",
                    ),
                    audit=NodeAudit(
                        estado="RIESGO_FISCAL_CRITICO",
                        alertas=[
                            AuditAlert(
                                codigo="MV-A1-MISSING",
                                titulo="Falta Manifestación de Valor para importación A1",
                                descripcion="Las importaciones definitivas clave A1 requieren Manifestación de Valor obligatoria.",
                                infraccion="Art. 59 Fracc. III Ley Aduanera y Regla 1.5.1 RGCE",
                                sancionEstimada="$4,850 a $7,280 MXN",
                            )
                        ],
                    ),
                )
            )
            if pedimento_node_id:
                edges.append(
                    GraphEdge(
                        id=f"edge_{pedimento_node_id}_{phantom_id}",
                        from_node=pedimento_node_id,
                        to=phantom_id,
                        label="omisión requerida",
                        type="alerta_omision",
                        isDashed=True,
                        isDanger=True,
                    )
                )

        if not tiene_hc:
            phantom_id = "node_missing_hc"
            p_x = COL_X_COORDS[3]
            p_y = 80 + col_counts[3] * 220
            col_counts[3] += 1
            nodes.append(
                GraphNode(
                    id=phantom_id,
                    type="Hoja de Cálculo",
                    subtype="Determinación de Valor Omitida",
                    folio="OMISIÓN DETECTADA",
                    format="FALTANTE",
                    status="danger",
                    x=p_x,
                    y=p_y,
                    summaryMetrics=[
                        SummaryMetric(label="Obligación", value="Art. 59 LA"),
                        SummaryMetric(label="Estatus", value="Faltante"),
                    ],
                    attributes={"Régimen": "A1 Definitiva", "Requerimiento": "Hoja de Cálculo obligatoria"},
                    lineage=NodeLineage(
                        archivoOrigen="Ausente en lote digital",
                        paginas="0",
                        moduloExtractor="Auditor Anexo 22",
                        tiempoProcesamiento="0.1 ms",
                        sha256="N/A",
                    ),
                    audit=NodeAudit(
                        estado="RIESGO_FISCAL_CRITICO",
                        alertas=[
                            AuditAlert(
                                codigo="HC-A1-MISSING",
                                titulo="Falta Hoja de Cálculo para importación A1",
                                descripcion="Las importaciones clave A1 requieren Hoja de Cálculo para acreditar valor.",
                                infraccion="Art. 59 Fracc. III Ley Aduanera",
                                sancionEstimada="$4,850 a $7,280 MXN",
                            )
                        ],
                    ),
                )
            )
            if pedimento_node_id:
                edges.append(
                    GraphEdge(
                        id=f"edge_{pedimento_node_id}_{phantom_id}",
                        from_node=pedimento_node_id,
                        to=phantom_id,
                        label="omisión requerida",
                        type="alerta_omision",
                        isDashed=True,
                        isDanger=True,
                    )
                )

    # 5.4 Ausencia total de Pedimento (PDF o M3)
    if not tiene_pedimento and len(documentos_analizados) > 0:
        phantom_ped_id = "node_missing_pedimento"
        p_x = COL_X_COORDS[1]
        p_y = 80 + col_counts[1] * 220
        col_counts[1] += 1
        nodes.append(
            GraphNode(
                id=phantom_ped_id,
                type="Pedimento Aduanal",
                subtype="Pedimento Aduanal Faltante",
                folio="OMISIÓN DETECTADA",
                format="FALTANTE",
                status="danger",
                x=p_x,
                y=p_y,
                summaryMetrics=[
                    SummaryMetric(label="Obligación", value="Art. 36/36-A LA"),
                    SummaryMetric(label="Estatus", value="Faltante"),
                ],
                attributes={"Régimen": "No Declarado", "Requerimiento": "Pedimento Aduanal obligatorio"},
                lineage=NodeLineage(
                    archivoOrigen="Ausente en lote digital",
                    paginas="0",
                    moduloExtractor="Auditor Anexo 22",
                    tiempoProcesamiento="0.1 ms",
                    sha256="N/A",
                ),
                audit=NodeAudit(
                    estado="RIESGO_FISCAL_CRITICO",
                    alertas=[
                        AuditAlert(
                            codigo="PED-MISSING",
                            titulo="Pedimento Aduanal Faltante",
                            descripcion="El expediente no cuenta con Pedimento Aduanal (PDF o SAAI M3).",
                            infraccion="Art. 36 / 36-A Ley Aduanera",
                            sancionEstimada="Incompleto / Multa de despacho",
                        )
                    ],
                ),
            )
        )

    # -------------------------------------------------------------------------
    # Paso 6: Motor de Cálculos Aritméticos Aduanales (SAAI M3 / XML / Art. 65 LA)
    # -------------------------------------------------------------------------
    from .calculador_aduanal import calcular_liquidacion_aduanal

    alertas_previas = [al for n in nodes for al in n.audit.alertas]
    resumen_aritmetico, alertas_aritmeticas = calcular_liquidacion_aduanal(
        documentos_analizados=documentos_analizados,
        alertas_documentales=alertas_previas,
    )

    if pedimento_node_id:
        for n in nodes:
            if n.id == pedimento_node_id:
                n.attributes.update({
                    "Pedimento": num_pedimento,
                    "Patente / Aduana": f"{patente} / {aduana}",
                    "Clave Régimen": cve_pedimento,
                    "RFC Importador": rfc_operador,
                    "Tipo de Cambio": f"{resumen_aritmetico.tipoCambio:.4f} MXN/USD",
                    "Valor Comercial": f"${resumen_aritmetico.valorComercialMxn:,.2f} MXN",
                    "Incrementables Art. 65": f"${resumen_aritmetico.totalIncrementablesMxn:,.2f} MXN",
                    "Valor en Aduana": f"${resumen_aritmetico.valorAduanaMxn:,.2f} MXN",
                    "Total Contribuciones": f"${resumen_aritmetico.totalContribucionesMxn:,.2f} MXN",
                })
                if alertas_aritmeticas:
                    n.audit.alertas.extend(alertas_aritmeticas)
                    n.audit.estado = "OBSERVACION_ARITMETICA"
                    if n.status == "ok":
                        n.status = "warn"
                break

    # -------------------------------------------------------------------------
    # Paso 7: Telemetría y Contrato de Respuesta Final
    # -------------------------------------------------------------------------
    dur_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    logger.info(
        "AUDITOR-ANEXO22",
        f"Auditoría completada para '{nombre_expediente}': Score {score}% ({semaforo}) | "
        f"Aritmética: {resumen_aritmetico.estadoAritmetico}",
        duration_ms=dur_ms,
    )

    raw_logs = getattr(logger, "_events", [])
    logs: list[ConsoleLogEntry] = [
        ConsoleLogEntry(
            id=ev["id"],
            time=ev["time"],
            timestamp=ev["timestamp"],
            module=ev["module"],
            raw_module=ev["raw_module"],
            level=ev["level"],
            msg=ev["msg"],
            message=ev["message"],
            duration_ms=ev.get("duration_ms"),
            ram_mb=ev.get("ram_mb", 0.0),
        )
        for ev in raw_logs
    ]

    timings_map = dict(getattr(logger, "_timings_ms", {}))
    if "AUDITOR-ANEXO22" not in timings_map:
        timings_map["AUDITOR-ANEXO22"] = dur_ms

    metrics = PipelineMetrics(
        job_id=logger.job_id,
        total_duration_ms=dur_ms,
        ram_actual_mb=raw_logs[-1]["ram_mb"] if raw_logs else 0.0,
        timings_por_modulo_ms=timings_map,
        total_eventos=len(logs),
    )

    try:
        setattr(metrics, "score_auditoria", score)
    except Exception:
        pass

    return CustomsGraphResponse(
        batchId=f"batch_{nombre_expediente}",
        batchName=f"Expediente {nombre_expediente} ({semaforo})",
        generatedAt=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        nodes=nodes,
        edges=edges,
        logs=logs,
        metrics=metrics,
        calculo_aduanal=resumen_aritmetico,
    )
