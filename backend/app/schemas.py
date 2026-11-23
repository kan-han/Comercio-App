"""Contratos de datos Pydantic y catálogo de las 23 clases documentales aduanales."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal

try:
    from pydantic import BaseModel, ConfigDict, Field

    USANDO_PYDANTIC = True
except ImportError:  # pragma: no cover - fallback cuando aún no se instala pydantic en host
    USANDO_PYDANTIC = False

    @dataclass
    class _FieldSpec:
        default: Any = ...
        default_factory: Any = None
        alias: str | None = None

    def Field(default: Any = ..., *, default_factory: Any = None, alias: str | None = None, **_: Any) -> Any:
        """Emula pydantic.Field cuando pydantic no está disponible en el intérprete."""
        return _FieldSpec(default=default, default_factory=default_factory, alias=alias)

    def ConfigDict(**kwargs: Any) -> dict[str, Any]:
        """Emula pydantic.ConfigDict cuando pydantic no está disponible."""
        return kwargs

    class BaseModel:  # type: ignore[no-redef]
        """Base ligera compatible con .model_dump() sin dependencia externa."""

        model_config: dict[str, Any] = {}

        def __init__(self, **data: Any) -> None:
            annotations = self.__class__.__annotations__ if hasattr(self.__class__, "__annotations__") else {}
            for attr_name in annotations:
                class_val = getattr(self.__class__, attr_name, ...)
                alias = class_val.alias if isinstance(class_val, _FieldSpec) else None

                if attr_name in data:
                    val = data[attr_name]
                elif alias and alias in data:
                    val = data[alias]
                elif isinstance(class_val, _FieldSpec):
                    if class_val.default_factory is not None:
                        val = class_val.default_factory()
                    elif class_val.default is not ...:
                        val = class_val.default
                    else:
                        raise ValueError(f"Campo requerido faltante en {self.__class__.__name__}: '{attr_name}'")
                elif class_val is not ...:
                    val = class_val
                else:
                    raise ValueError(f"Campo requerido faltante en {self.__class__.__name__}: '{attr_name}'")

                setattr(self, attr_name, val)

        @staticmethod
        def _serialize(value: Any, by_alias: bool) -> Any:
            if isinstance(value, BaseModel):
                return value.model_dump(by_alias=by_alias)
            if isinstance(value, list):
                return [BaseModel._serialize(item, by_alias) for item in value]
            if isinstance(value, dict):
                return {k: BaseModel._serialize(v, by_alias) for k, v in value.items()}
            return value

        def model_dump(self, *, by_alias: bool = False) -> dict[str, Any]:
            """Serializa la instancia a diccionario respetando alias opcionales."""
            out: dict[str, Any] = {}
            annotations = getattr(self.__class__, "__annotations__", {})
            for attr_name in annotations:
                class_val = getattr(self.__class__, attr_name, None)
                key = class_val.alias if (by_alias and isinstance(class_val, _FieldSpec) and class_val.alias) else attr_name
                out[key] = self._serialize(getattr(self, attr_name), by_alias)
            return out


# Mapa oficial de las 23 clases entrenadas en 09_pipeline_clasificador_aduanal.joblib
NOMBRES_AMIGABLES_CLASE: dict[str, tuple[str, str]] = {
    "PEDIMENTO_PDF": ("Pedimento Aduanal", "Documento principal PDF"),
    "SAAI_PEDIMENTO_M3": ("Archivo Pedimento SAAI M3", "Estructura plana con pipes (Anexo 22)"),
    "SAAI_PAGO_VALIDACION": ("Validación / Pago SAAI", "Archivo técnico bancario o firma electrónica"),
    "SAAI_VALIDACION_ERR": ("Acuse Validación (.ERR)", "Respuesta de prevalidación SAAI"),
    "HOJA_CALCULO_PDF": ("Hoja de Cálculo", "Determinación de valor en aduana (Art. 59)"),
    "MANIFESTACION_VALOR_PDF": ("Manifestación de Valor", "Declaración de valor y vinculación (Art. 59)"),
    "COVE_ACUSE_PDF": ("Acuse de Valor (COVE)", "Comprobante oficial VUCEM"),
    "COVE_FORMATO_PDF": ("Detalle COVE (PDF)", "Información de valor y comercialización"),
    "COVE_XML": ("Acuse de Valor (COVE XML)", "Estructura XML VUCEM"),
    "EDOCUMENT_ACUSE_PDF": ("Acuse e-Document", "Registro de digitalización VUCEM"),
    "VUCEM_ENVIO_XML": ("Envío Digitalización VUCEM", "Sobre XML de solicitud (Request)"),
    "VUCEM_RECIBO_XML": ("Recibo VUCEM (XML)", "Respuesta oficial Ventanilla Única"),
    "CFDI_XML": ("CFDI / Complemento CCE", "Comprobante fiscal digital XML (SAT)"),
    "CFDI_PDF": ("Representación Impresa CFDI", "Factura electrónica PDF"),
    "FACTURA_COMERCIAL_INTL_PDF": ("Factura Comercial Internacional", "Commercial Invoice (OCR / Vectorial)"),
    "PACKING_LIST_PDF": ("Lista de Empaque (PDF)", "Packing Slip / List"),
    "PACKING_LIST_XLSX": ("Lista de Empaque (Excel)", "Packing List tabular XLSX"),
    "CERTIFICADO_ORIGEN_TMEC_PDF": ("Certificado de Origen T-MEC", "Declaración de origen USMCA"),
    "CERTIFICADO_CALIDAD_MTR_PDF": ("Certificado de Calidad (MTR)", "Mill Test Report / Laboratorio"),
    "CARTA_ESCRITO_ADUANA_PDF": ("Escrito / Carta Aduanal", "Regulaciones, NOMs o aclaraciones (0436)"),
    "TRANSPORTE_BOL_CARTA_PORTE_PDF": ("Documento de Transporte", "Bill of Lading / Carta Porte / Guía (0438)"),
    "DODA_PITA_PDF": ("DODA / PITA", "Documento de Operación para Despacho Aduanero"),
    "CUENTA_GASTOS_ADUANAL_PDF": ("Cuenta de Gastos Aduanal", "Comprobación de honorarios y pagos por cuenta"),
}


class SummaryMetric(BaseModel):
    """Métrica corta mostrada en el nodo del grafo."""

    label: str
    value: str


class NodeLineage(BaseModel):
    """Trazabilidad técnica de ingesta y extracción por documento."""

    archivoOrigen: str
    paginas: str
    moduloExtractor: str
    tiempoProcesamiento: str
    sha256: str


class AuditAlert(BaseModel):
    """Alerta normativa detectada por el motor de glosa."""

    codigo: str
    titulo: str
    descripcion: str
    infraccion: str
    sancionEstimada: str


class NodeAudit(BaseModel):
    """Estado de cumplimiento normativo asociado a un nodo."""

    estado: str
    alertas: list[AuditAlert] = Field(default_factory=list)


class GraphNode(BaseModel):
    """Nodo documental compatible con BoardCanvas en Frontend."""

    id: str
    type: str
    subtype: str
    folio: str
    format: str
    status: Literal["ok", "warn", "danger", "info"]
    x: int
    y: int
    summaryMetrics: list[SummaryMetric] = Field(default_factory=list)
    attributes: dict[str, str] = Field(default_factory=dict)
    lineage: NodeLineage
    audit: NodeAudit


class GraphEdge(BaseModel):
    """Arista relacional entre documentos en el tablero."""

    model_config = ConfigDict(populate_by_name=True)

    id: str
    from_node: str = Field(alias="from")
    to: str
    label: str
    type: str
    isDashed: bool = False
    isDanger: bool = False


class ConsoleLogEntry(BaseModel):
    """Entrada individual para las pestañas de BottomConsole."""

    id: str
    time: str
    timestamp: str
    module: str
    raw_module: str
    level: Literal["info", "success", "warn", "error"]
    msg: str
    message: str
    duration_ms: float | None = None
    ram_mb: float = 0.0


class ContributionItem(BaseModel):
    """Rubro individual de contribución fiscal liquidada en el pedimento (509/510/557)."""

    clave: str
    sigla: str
    nombre: str
    tasa: float = 0.0
    montoMxn: float = 0.0


class ArithmeticCheckResult(BaseModel):
    """Resultado de una validación aritmética o de valoración aduanal."""

    codigo: str
    nombre: str
    formula: str
    valorEsperado: float
    valorDeclarado: float
    diferencia: float
    tolerancia: float
    moneda: str = "MXN"
    cumple: bool = True
    detalle: str = ""


class CustomsArithmeticSummary(BaseModel):
    """Resumen completo de cálculos aduanales (Art. 64, 65, 81 RLA y liquidación SAAI M3)."""

    fuenteDatos: str = "SAAI_M3"
    tipoOperacion: str = "IMPORTACION"
    cvePedimento: str = "DESC"
    tipoCambio: float = 0.0
    monedasDetectadas: list[str] = Field(default_factory=list)
    incotermsDetectados: list[str] = Field(default_factory=list)
    totalFacturas505: int = 0
    totalPartidas551: int = 0
    valorFacturasUsd: float = 0.0
    valorPartidasUsd: float = 0.0
    valorComercialMxn: float = 0.0
    fletesMxn: float = 0.0
    segurosMxn: float = 0.0
    embalajesMxn: float = 0.0
    otrosIncrementablesMxn: float = 0.0
    totalIncrementablesMxn: float = 0.0
    valorAduanaMxn: float = 0.0
    pesoBrutoKg: float = 0.0
    totalContribucionesMxn: float = 0.0
    exposicionMultasMxn: float = 0.0
    estadoAritmetico: str = "CONCILIADO_100"
    contribuciones: list[ContributionItem] = Field(default_factory=list)
    validaciones: list[ArithmeticCheckResult] = Field(default_factory=list)


class PipelineMetrics(BaseModel):
    """Resumen de rendimiento y telemetría del procesamiento."""

    job_id: str
    total_duration_ms: float
    ram_actual_mb: float
    timings_por_modulo_ms: dict[str, float] = Field(default_factory=dict)
    total_eventos: int = 0


class IdentidadOperacion(BaseModel):
    """Datos principales de identificación del despacho extraídos del pedimento."""

    numero_pedimento: str = "SIN_PEDIMENTO"
    patente: str = "DESC"
    aduana: str = "DESC"
    cve_pedimento: str = "DESC"
    rfc: str = "SIN_RFC"


class PlanDocumentoOrdenado(BaseModel):
    """Mapeo de un archivo original hacia su carpeta normativa y nombre estandarizado en el .zip."""

    index: int
    archivo_original: str
    ruta_interna_origen: str
    sha256: str
    extension: str
    peso_kb: float
    clase_documento: str
    nombre_amigable: str
    confianza_pct: float
    carpeta_normativa: str
    nombre_estandarizado: str
    ruta_destino_zip: str


class CustomsGraphResponse(BaseModel):
    """Carga útil completa devuelta al Frontend por POST /api/v1/expedientes/analizar."""

    batchId: str
    batchName: str
    generatedAt: str
    nodes: list[GraphNode] = Field(default_factory=list)
    edges: list[GraphEdge] = Field(default_factory=list)
    logs: list[ConsoleLogEntry] = Field(default_factory=list)
    metrics: PipelineMetrics | None = None
    calculo_aduanal: CustomsArithmeticSummary | None = None
    expediente_db_id: int | None = None
    identidad: IdentidadOperacion | dict[str, Any] | None = None
    estructura_ordenada: list[PlanDocumentoOrdenado | dict[str, Any]] = Field(default_factory=list)


class DatabaseStats(BaseModel):
    """Estadísticas de las 5 tablas relacionales de SQLite (`aduana_sistema.db`)."""

    motor: str = "SQLite3"
    db_path: str = ""
    db_size_kb: float = 0.0
    total_expedientes: int = 0
    expedientes_usuario: int = 0
    total_documentos: int = 0
    total_archivos_binarios: int = 0
    volumen_binarios_kb: float = 0.0
    total_hallazgos: int = 0
    total_eventos_bitacora: int = 0


class HealthResponse(BaseModel):
    """Respuesta de estado operativo en GET /api/v1/health."""

    status: str = "healthy"
    version: str = "2.0.0"
    modelo_cargado: bool = True
    clases_soportadas: int = 23
    expedientes_disponibles: int = 0
    database: DatabaseStats


class ClaseDocumentalItem(BaseModel):
    """Descriptor de una de las 23 clases documentales soportadas por el modelo ML."""

    codigo: str
    nombre_amigable: str
    descripcion: str
    carpeta_normativa: str


class CatalogoClasesResponse(BaseModel):
    """Catálogo completo devuelto por GET /api/v1/catalogo/clases."""

    total_clases: int = 23
    total_carpetas_normativas: int = 5
    carpetas_normativas: list[str] = Field(default_factory=list)
    clases: list[ClaseDocumentalItem] = Field(default_factory=list)


class ExpedienteResumenItem(BaseModel):
    """Cabecera resumida de un expediente almacenado en la tabla `expedientes` de SQLite."""

    id: int
    codigo_lote: str
    origen: str
    indice_catalogo: int | None = None
    zip_raiz: str
    numero_pedimento: str
    patente: str | None = None
    aduana: str | None = None
    cve_pedimento: str | None = None
    rfc_importador: str | None = None
    score_auditoria: float
    semaforo: str
    total_documentos: int
    total_alertas: int
    peso_total_kb: float
    creado_en: str
    actualizado_en: str


class ExpedientesListResponse(BaseModel):
    """Listado paginado y filtrable devuelto por GET /api/v1/expedientes."""

    total: int
    limit: int
    offset: int
    estadisticas: DatabaseStats
    items: list[ExpedienteResumenItem] = Field(default_factory=list)


class DocumentoExpedienteItem(BaseModel):
    """Fila de la tabla `documentos_expediente` con trazabilidad ML y ruta en el .zip."""

    id: int
    expediente_id: int
    sha256: str | None = None
    nombre_original: str
    ruta_interna: str | None = None
    extension: str | None = None
    peso_kb: float = 0.0
    num_paginas: int = 1
    clase_ml: str
    nombre_amigable: str | None = None
    confianza_pct: float = 100.0
    carpeta_normativa: str
    nombre_estandarizado: str
    estatus_nodo: str = "ok"
    tiene_binario: int = 1
    creado_en: str


class HallazgoAuditoriaItem(BaseModel):
    """Fila de la tabla `hallazgos_auditoria` asociada a un expediente."""

    id: int
    expediente_id: int
    nodo_id: str | None = None
    codigo_regla: str
    titulo: str
    descripcion: str | None = None
    fundamento_legal: str | None = None
    sancion_estimada: str | None = None
    nivel_riesgo: str
    creado_en: str


class ExpedienteDetalleResponse(BaseModel):
    """Detalle completo de un expediente en GET /api/v1/expedientes/{db_id}."""

    expediente: ExpedienteResumenItem
    documentos: list[DocumentoExpedienteItem] = Field(default_factory=list)
    hallazgos: list[HallazgoAuditoriaItem] = Field(default_factory=list)
    calculo_aduanal: CustomsArithmeticSummary | dict[str, Any] | None = None
    grafo: CustomsGraphResponse | dict[str, Any] | None = None


class ExpedienteDeleteResponse(BaseModel):
    """Confirmación de eliminación en DELETE /api/v1/expedientes/{db_id}."""

    eliminado: bool = True
    expediente: dict[str, Any] = Field(default_factory=dict)


class BitacoraEventItem(BaseModel):
    """Registro de auditoría de la tabla `bitacora_operaciones` (Audit Trail)."""

    id: int
    expediente_id: int | None = None
    job_id: str | None = None
    timestamp: str
    modulo: str
    modulo_frontend: str
    nivel: str
    accion: str
    duracion_ms: float | None = None
    ram_mb: float = 0.0
    detalle_json: str | None = None
    zip_raiz: str | None = None
    numero_pedimento: str | None = None


class BitacoraResponse(BaseModel):
    """Respuesta de GET /api/v1/bitacora con eventos del sistema y métricas de SQLite."""

    estadisticas: DatabaseStats
    eventos: list[BitacoraEventItem] = Field(default_factory=list)


class ErrorResponse(BaseModel):
    """Formato estándar de error HTTP (`400`, `404`, `422`, `500`)."""

    detail: str


def obtener_openapi_components_schemas() -> dict[str, Any]:
    """Devuelve el catálogo completo `components.schemas` OpenAPI 3.1 con descripciones y ejemplos reales."""
    return {
        "ErrorResponse": {
            "type": "object",
            "description": "Error estándar devuelto cuando una solicitud es inválida o un expediente no existe.",
            "required": ["detail"],
            "properties": {
                "detail": {"type": "string", "description": "Mensaje explicativo del error en español."}
            },
            "example": {"detail": "Expediente #999 no encontrado en SQLite."},
        },
        "DatabaseStats": {
            "type": "object",
            "description": "Métricas en vivo de las 5 tablas relacionales de SQLite (aduana_sistema.db).",
            "required": [
                "motor",
                "db_path",
                "db_size_kb",
                "total_expedientes",
                "expedientes_usuario",
                "total_documentos",
                "total_archivos_binarios",
                "volumen_binarios_kb",
                "total_hallazgos",
                "total_eventos_bitacora",
            ],
            "properties": {
                "motor": {"type": "string", "example": "SQLite3"},
                "db_path": {"type": "string", "example": "/app/App/backend/aduana_sistema.db"},
                "db_size_kb": {"type": "number", "example": 184.0},
                "total_expedientes": {"type": "integer", "example": 3},
                "expedientes_usuario": {"type": "integer", "example": 3},
                "total_documentos": {"type": "integer", "example": 24},
                "total_archivos_binarios": {"type": "integer", "example": 24},
                "volumen_binarios_kb": {"type": "number", "example": 1420.5},
                "total_hallazgos": {"type": "integer", "example": 1},
                "total_eventos_bitacora": {"type": "integer", "example": 18},
            },
        },
        "HealthResponse": {
            "type": "object",
            "description": "Estado de salud del servidor, clasificador ML (.joblib) y base de datos SQLite.",
            "required": ["status", "version", "modelo_cargado", "clases_soportadas", "expedientes_disponibles", "database"],
            "properties": {
                "status": {"type": "string", "example": "healthy"},
                "version": {"type": "string", "example": "2.0.0"},
                "modelo_cargado": {"type": "boolean", "example": True},
                "clases_soportadas": {"type": "integer", "example": 23},
                "expedientes_disponibles": {"type": "integer", "example": 48},
                "database": {"$ref": "#/components/schemas/DatabaseStats"},
            },
        },
        "ClaseDocumentalItem": {
            "type": "object",
            "required": ["codigo", "nombre_amigable", "descripcion", "carpeta_normativa"],
            "properties": {
                "codigo": {"type": "string", "example": "PEDIMENTO_PDF"},
                "nombre_amigable": {"type": "string", "example": "Pedimento Aduanal"},
                "descripcion": {"type": "string", "example": "Documento principal PDF"},
                "carpeta_normativa": {"type": "string", "example": "01_Pedimento_y_Despacho_SAAI"},
            },
        },
        "CatalogoClasesResponse": {
            "type": "object",
            "description": "Catálogo de las 23 clases documentales aduanales y las 5 carpetas normativas del .zip.",
            "required": ["total_clases", "total_carpetas_normativas", "carpetas_normativas", "clases"],
            "properties": {
                "total_clases": {"type": "integer", "example": 23},
                "total_carpetas_normativas": {"type": "integer", "example": 5},
                "carpetas_normativas": {
                    "type": "array",
                    "items": {"type": "string"},
                    "example": [
                        "01_Pedimento_y_Despacho_SAAI",
                        "02_Valor_Comercial_y_CFDI",
                        "03_Declaraciones_VUCEM_COVE_y_eDoc",
                        "04_Transporte_Logistica_y_Empaque",
                        "05_Valoracion_Art59_Origen_y_Calidad",
                    ],
                },
                "clases": {"type": "array", "items": {"$ref": "#/components/schemas/ClaseDocumentalItem"}},
            },
        },
        "SummaryMetric": {
            "type": "object",
            "required": ["label", "value"],
            "properties": {
                "label": {"type": "string", "example": "Tamaño"},
                "value": {"type": "string", "example": "48.2 KB"},
            },
        },
        "NodeLineage": {
            "type": "object",
            "required": ["archivoOrigen", "paginas", "moduloExtractor", "tiempoProcesamiento", "sha256"],
            "properties": {
                "archivoOrigen": {"type": "string", "example": "M3483277.092"},
                "paginas": {"type": "string", "example": "1"},
                "moduloExtractor": {"type": "string", "example": "Parser Multiformato"},
                "tiempoProcesamiento": {"type": "string", "example": "1.2 ms"},
                "sha256": {"type": "string", "example": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"},
            },
        },
        "AuditAlert": {
            "type": "object",
            "description": "Hallazgo normativo o discrepancia aritmética detectada por el auditor.",
            "required": ["codigo", "titulo", "descripcion", "infraccion", "sancionEstimada"],
            "properties": {
                "codigo": {"type": "string", "example": "INCOTERM-SIN-INCREMENTABLES"},
                "titulo": {"type": "string", "example": "Incoterm EXW sin fletes ni incrementables declarados"},
                "descripcion": {"type": "string", "example": "Se declaró Incoterm EXW con $0.00 MXN de incrementables."},
                "infraccion": {"type": "string", "example": "Art. 65 Fracc. I Ley Aduanera y Art. 81 RLA"},
                "sancionEstimada": {"type": "string", "example": "$4,850 a $7,280 MXN"},
            },
        },
        "NodeAudit": {
            "type": "object",
            "required": ["estado", "alertas"],
            "properties": {
                "estado": {"type": "string", "example": "CUMPLIMIENTO_VERIFICADO"},
                "alertas": {"type": "array", "items": {"$ref": "#/components/schemas/AuditAlert"}},
            },
        },
        "GraphNode": {
            "type": "object",
            "description": "Nodo del grafo documental con coordenadas (x, y) en 4 columnas semánticas.",
            "required": ["id", "type", "subtype", "folio", "format", "status", "x", "y", "summaryMetrics", "attributes", "lineage", "audit"],
            "properties": {
                "id": {"type": "string", "example": "node_0_saai_pedimento_m3"},
                "type": {"type": "string", "example": "Archivo Pedimento SAAI M3"},
                "subtype": {"type": "string", "example": "Estructura plana con pipes (Anexo 22)"},
                "folio": {"type": "string", "example": "M3483277.092"},
                "format": {"type": "string", "enum": ["PDF", "XML", "XLSX", "M3", "TXT", "ERR", "FALTANTE"], "example": "092"},
                "status": {"type": "string", "enum": ["ok", "warn", "danger", "info"], "example": "ok"},
                "x": {"type": "integer", "description": "Columna semántica: 80 (VUCEM), 440 (Pedimento), 800 (Comercial), 1160 (Valoración).", "example": 440},
                "y": {"type": "integer", "example": 80},
                "summaryMetrics": {"type": "array", "items": {"$ref": "#/components/schemas/SummaryMetric"}},
                "attributes": {"type": "object", "additionalProperties": {"type": "string"}},
                "lineage": {"$ref": "#/components/schemas/NodeLineage"},
                "audit": {"$ref": "#/components/schemas/NodeAudit"},
            },
        },
        "GraphEdge": {
            "type": "object",
            "description": "Arista dirigida entre dos nodos del grafo (`from` -> `to`).",
            "required": ["id", "from", "to", "label", "type", "isDashed", "isDanger"],
            "properties": {
                "id": {"type": "string", "example": "edge_node_0_node_1"},
                "from": {"type": "string", "example": "node_0_saai_pedimento_m3"},
                "to": {"type": "string", "example": "node_1_cove_formato_pdf"},
                "label": {"type": "string", "example": "COVE COVE2680W8W05"},
                "type": {"type": "string", "example": "comercial"},
                "isDashed": {"type": "boolean", "example": False},
                "isDanger": {"type": "boolean", "example": False},
            },
        },
        "ContributionItem": {
            "type": "object",
            "description": "Contribución fiscal liquidada en registros 509/510/557 (DTA, PRV, IVA PRV, IGI, IVA).",
            "required": ["clave", "sigla", "nombre", "tasa", "montoMxn"],
            "properties": {
                "clave": {"type": "string", "example": "3"},
                "sigla": {"type": "string", "example": "IVA"},
                "nombre": {"type": "string", "example": "Impuesto al Valor Agregado (16% LIVA)"},
                "tasa": {"type": "number", "example": 16.0},
                "montoMxn": {"type": "number", "example": 42840.0},
            },
        },
        "ArithmeticCheckResult": {
            "type": "object",
            "description": "Resultado de una validación matemática o cotejo cruzado contra documentos soporte.",
            "required": ["codigo", "nombre", "formula", "valorEsperado", "valorDeclarado", "diferencia", "tolerancia", "moneda", "cumple", "detalle"],
            "properties": {
                "codigo": {"type": "string", "example": "FORMULA_VALOR_ADUANA_ART65"},
                "nombre": {"type": "string", "example": "Determinación de Valor en Aduana en Importación (Art. 64 y 65 LA)"},
                "formula": {"type": "string", "example": "Valor Comercial MXN + Incrementables (501) ≈ Σ Valor en Aduana MXN (551)"},
                "valorEsperado": {"type": "number", "example": 267755.0},
                "valorDeclarado": {"type": "number", "example": 267756.0},
                "diferencia": {"type": "number", "example": 1.0},
                "tolerancia": {"type": "number", "example": 60.0},
                "moneda": {"type": "string", "example": "MXN"},
                "cumple": {"type": "boolean", "example": True},
                "detalle": {"type": "string", "example": "Comercial ($256,037.00) + Incrementables ($11,718.00) = $267,755.00 MXN vs Aduana (551) $267,756.00 MXN"},
            },
        },
        "CustomsArithmeticSummary": {
            "type": "object",
            "description": "Resumen aritmético aduanal diferenciado para Importación vs Exportación y cotejo cruzado.",
            "required": [
                "fuenteDatos",
                "tipoOperacion",
                "cvePedimento",
                "tipoCambio",
                "monedasDetectadas",
                "incotermsDetectados",
                "totalFacturas505",
                "totalPartidas551",
                "valorFacturasUsd",
                "valorPartidasUsd",
                "valorComercialMxn",
                "fletesMxn",
                "segurosMxn",
                "embalajesMxn",
                "otrosIncrementablesMxn",
                "totalIncrementablesMxn",
                "valorAduanaMxn",
                "pesoBrutoKg",
                "totalContribucionesMxn",
                "exposicionMultasMxn",
                "estadoAritmetico",
                "contribuciones",
                "validaciones",
            ],
            "properties": {
                "fuenteDatos": {"type": "string", "enum": ["SAAI_M3", "PEDIMENTO_PDF", "XML_PDF_RESPALDO"], "example": "SAAI_M3"},
                "tipoOperacion": {"type": "string", "enum": ["IMPORTACION", "EXPORTACION_RETORNO"], "example": "IMPORTACION"},
                "cvePedimento": {"type": "string", "example": "A1"},
                "tipoCambio": {"type": "number", "example": 18.0033},
                "monedasDetectadas": {"type": "array", "items": {"type": "string"}, "example": ["USD"]},
                "incotermsDetectados": {"type": "array", "items": {"type": "string"}, "example": ["EXW", "FCA"]},
                "totalFacturas505": {"type": "integer", "example": 14},
                "totalPartidas551": {"type": "integer", "example": 24},
                "valorFacturasUsd": {"type": "number", "example": 14221.74},
                "valorPartidasUsd": {"type": "number", "example": 14221.74},
                "valorComercialMxn": {"type": "number", "example": 256037.0},
                "fletesMxn": {"type": "number", "example": 6812.0},
                "segurosMxn": {"type": "number", "example": 0.0},
                "embalajesMxn": {"type": "number", "example": 0.0},
                "otrosIncrementablesMxn": {"type": "number", "example": 4906.0},
                "totalIncrementablesMxn": {"type": "number", "example": 11718.0},
                "valorAduanaMxn": {"type": "number", "example": 267756.0},
                "pesoBrutoKg": {"type": "number", "example": 959.34},
                "totalContribucionesMxn": {"type": "number", "example": 43760.0},
                "exposicionMultasMxn": {"type": "number", "example": 0.0},
                "estadoAritmetico": {"type": "string", "example": "CONCILIADO_100"},
                "contribuciones": {"type": "array", "items": {"$ref": "#/components/schemas/ContributionItem"}},
                "validaciones": {"type": "array", "items": {"$ref": "#/components/schemas/ArithmeticCheckResult"}},
            },
        },
        "ConsoleLogEntry": {
            "type": "object",
            "required": ["id", "time", "timestamp", "module", "raw_module", "level", "msg", "message", "ram_mb"],
            "properties": {
                "id": {"type": "string", "example": "job_1732280000_0001"},
                "time": {"type": "string", "example": "15:45:12.340"},
                "timestamp": {"type": "string", "example": "15:45:12.340"},
                "module": {"type": "string", "example": "Aduanero Matemático"},
                "raw_module": {"type": "string", "example": "AUDITOR-ANEXO22"},
                "level": {"type": "string", "enum": ["info", "success", "warn", "error"], "example": "success"},
                "msg": {"type": "string", "example": "Auditoría completada: Score 100.0% (🟢 APROBADO)"},
                "message": {"type": "string", "example": "Auditoría completada: Score 100.0% (🟢 APROBADO)"},
                "duration_ms": {"type": "number", "nullable": True, "example": 18.4},
                "ram_mb": {"type": "number", "example": 245.2},
            },
        },
        "PipelineMetrics": {
            "type": "object",
            "required": ["job_id", "total_duration_ms", "ram_actual_mb", "timings_por_modulo_ms", "total_eventos"],
            "properties": {
                "job_id": {"type": "string", "example": "job_1732280000"},
                "total_duration_ms": {"type": "number", "example": 42.6},
                "ram_actual_mb": {"type": "number", "example": 245.2},
                "timings_por_modulo_ms": {"type": "object", "additionalProperties": {"type": "number"}},
                "total_eventos": {"type": "integer", "example": 6},
            },
        },
        "IdentidadOperacion": {
            "type": "object",
            "required": ["numero_pedimento", "patente", "aduana", "cve_pedimento", "rfc"],
            "properties": {
                "numero_pedimento": {"type": "string", "example": "6090646"},
                "patente": {"type": "string", "example": "3483"},
                "aduana": {"type": "string", "example": "240"},
                "cve_pedimento": {"type": "string", "example": "A1"},
                "rfc": {"type": "string", "example": "MME080328NM0"},
            },
        },
        "PlanDocumentoOrdenado": {
            "type": "object",
            "description": "Ruta normativa destino y nuevo nombre estandarizado asignado a cada archivo para el .zip.",
            "required": [
                "index",
                "archivo_original",
                "ruta_interna_origen",
                "sha256",
                "extension",
                "peso_kb",
                "clase_documento",
                "nombre_amigable",
                "confianza_pct",
                "carpeta_normativa",
                "nombre_estandarizado",
                "ruta_destino_zip",
            ],
            "properties": {
                "index": {"type": "integer", "example": 0},
                "archivo_original": {"type": "string", "example": "scan_ped_01.pdf"},
                "ruta_interna_origen": {"type": "string", "example": "subcarpeta/scan_ped_01.pdf"},
                "sha256": {"type": "string", "example": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"},
                "extension": {"type": "string", "example": ".pdf"},
                "peso_kb": {"type": "number", "example": 145.8},
                "clase_documento": {"type": "string", "example": "PEDIMENTO_PDF"},
                "nombre_amigable": {"type": "string", "example": "Pedimento Aduanal"},
                "confianza_pct": {"type": "number", "example": 99.4},
                "carpeta_normativa": {"type": "string", "example": "01_Pedimento_y_Despacho_SAAI"},
                "nombre_estandarizado": {"type": "string", "example": "PED_6090646_01_PEDIMENTO_PRINCIPAL.pdf"},
                "ruta_destino_zip": {"type": "string", "example": "01_Pedimento_y_Despacho_SAAI/PED_6090646_01_PEDIMENTO_PRINCIPAL.pdf"},
            },
        },
        "CustomsGraphResponse": {
            "type": "object",
            "description": "Respuesta principal de análisis: grafo ontológico, cálculo aduanal, logs y plan de exportación .zip.",
            "required": ["batchId", "batchName", "generatedAt", "nodes", "edges", "logs"],
            "properties": {
                "batchId": {"type": "string", "example": "batch_upload_job_1732280000"},
                "batchName": {"type": "string", "example": "Expediente despacho_6090646.zip (🟢 APROBADO)"},
                "generatedAt": {"type": "string", "example": "2026-11-22T21:45:00Z"},
                "expediente_db_id": {"type": "integer", "nullable": True, "example": 1},
                "identidad": {"$ref": "#/components/schemas/IdentidadOperacion"},
                "calculo_aduanal": {"$ref": "#/components/schemas/CustomsArithmeticSummary"},
                "nodes": {"type": "array", "items": {"$ref": "#/components/schemas/GraphNode"}},
                "edges": {"type": "array", "items": {"$ref": "#/components/schemas/GraphEdge"}},
                "estructura_ordenada": {"type": "array", "items": {"$ref": "#/components/schemas/PlanDocumentoOrdenado"}},
                "logs": {"type": "array", "items": {"$ref": "#/components/schemas/ConsoleLogEntry"}},
                "metrics": {"$ref": "#/components/schemas/PipelineMetrics"},
            },
        },
        "ExpedienteResumenItem": {
            "type": "object",
            "required": [
                "id",
                "codigo_lote",
                "origen",
                "zip_raiz",
                "numero_pedimento",
                "score_auditoria",
                "semaforo",
                "total_documentos",
                "total_alertas",
                "peso_total_kb",
                "creado_en",
                "actualizado_en",
            ],
            "properties": {
                "id": {"type": "integer", "example": 1},
                "codigo_lote": {"type": "string", "example": "batch_upload_job_1732280000"},
                "origen": {"type": "string", "example": "INGESTA_USUARIO"},
                "indice_catalogo": {"type": "integer", "nullable": True, "example": None},
                "zip_raiz": {"type": "string", "example": "despacho_6090646.zip"},
                "numero_pedimento": {"type": "string", "example": "6090646"},
                "patente": {"type": "string", "example": "3483"},
                "aduana": {"type": "string", "example": "240"},
                "cve_pedimento": {"type": "string", "example": "A1"},
                "rfc_importador": {"type": "string", "example": "MME080328NM0"},
                "score_auditoria": {"type": "number", "example": 100.0},
                "semaforo": {"type": "string", "example": "🟢 APROBADO"},
                "total_documentos": {"type": "integer", "example": 24},
                "total_alertas": {"type": "integer", "example": 0},
                "peso_total_kb": {"type": "number", "example": 1420.5},
                "creado_en": {"type": "string", "example": "2026-11-22T21:45:00Z"},
                "actualizado_en": {"type": "string", "example": "2026-11-22T21:45:00Z"},
            },
        },
        "ExpedientesListResponse": {
            "type": "object",
            "required": ["total", "limit", "offset", "estadisticas", "items"],
            "properties": {
                "total": {"type": "integer", "example": 1},
                "limit": {"type": "integer", "example": 50},
                "offset": {"type": "integer", "example": 0},
                "estadisticas": {"$ref": "#/components/schemas/DatabaseStats"},
                "items": {"type": "array", "items": {"$ref": "#/components/schemas/ExpedienteResumenItem"}},
            },
        },
        "DocumentoExpedienteItem": {
            "type": "object",
            "required": [
                "id",
                "expediente_id",
                "nombre_original",
                "clase_ml",
                "carpeta_normativa",
                "nombre_estandarizado",
                "tiene_binario",
                "creado_en",
            ],
            "properties": {
                "id": {"type": "integer", "example": 1},
                "expediente_id": {"type": "integer", "example": 1},
                "sha256": {"type": "string", "example": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"},
                "nombre_original": {"type": "string", "example": "M3483277.092"},
                "ruta_interna": {"type": "string", "example": "M3483277.092"},
                "extension": {"type": "string", "example": ".092"},
                "peso_kb": {"type": "number", "example": 12.4},
                "num_paginas": {"type": "integer", "example": 1},
                "clase_ml": {"type": "string", "example": "SAAI_PEDIMENTO_M3"},
                "nombre_amigable": {"type": "string", "example": "Archivo Pedimento SAAI M3"},
                "confianza_pct": {"type": "number", "example": 99.5},
                "carpeta_normativa": {"type": "string", "example": "01_Pedimento_y_Despacho_SAAI"},
                "nombre_estandarizado": {"type": "string", "example": "PED_6090646_01_ARCHIVO_SAAI_M3.092"},
                "estatus_nodo": {"type": "string", "example": "ok"},
                "tiene_binario": {"type": "integer", "description": "1 si el BLOB original está guardado en archivos_binarios.", "example": 1},
                "creado_en": {"type": "string", "example": "2026-11-22T21:45:00Z"},
            },
        },
        "HallazgoAuditoriaItem": {
            "type": "object",
            "required": ["id", "expediente_id", "codigo_regla", "titulo", "nivel_riesgo", "creado_en"],
            "properties": {
                "id": {"type": "integer", "example": 1},
                "expediente_id": {"type": "integer", "example": 1},
                "nodo_id": {"type": "string", "example": "node_missing_mv"},
                "codigo_regla": {"type": "string", "example": "MV-A1-MISSING"},
                "titulo": {"type": "string", "example": "Falta Manifestación de Valor para importación A1"},
                "descripcion": {"type": "string", "example": "Las importaciones definitivas clave A1 requieren Manifestación de Valor."},
                "fundamento_legal": {"type": "string", "example": "Art. 59 Fracc. III Ley Aduanera"},
                "sancion_estimada": {"type": "string", "example": "$4,850 a $7,280 MXN"},
                "nivel_riesgo": {"type": "string", "enum": ["CRITICO", "ADVERTENCIA"], "example": "CRITICO"},
                "creado_en": {"type": "string", "example": "2026-11-22T21:45:00Z"},
            },
        },
        "ExpedienteDetalleResponse": {
            "type": "object",
            "required": ["expediente", "documentos", "hallazgos", "calculo_aduanal", "grafo"],
            "properties": {
                "expediente": {"$ref": "#/components/schemas/ExpedienteResumenItem"},
                "documentos": {"type": "array", "items": {"$ref": "#/components/schemas/DocumentoExpedienteItem"}},
                "hallazgos": {"type": "array", "items": {"$ref": "#/components/schemas/HallazgoAuditoriaItem"}},
                "calculo_aduanal": {"$ref": "#/components/schemas/CustomsArithmeticSummary"},
                "grafo": {"$ref": "#/components/schemas/CustomsGraphResponse"},
            },
        },
        "ExpedienteDeleteResponse": {
            "type": "object",
            "required": ["eliminado", "expediente"],
            "properties": {
                "eliminado": {"type": "boolean", "example": True},
                "expediente": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "integer", "example": 1},
                        "codigo_lote": {"type": "string", "example": "batch_upload_job_1732280000"},
                        "zip_raiz": {"type": "string", "example": "despacho_6090646.zip"},
                        "numero_pedimento": {"type": "string", "example": "6090646"},
                    },
                },
            },
        },
        "BitacoraEventItem": {
            "type": "object",
            "required": ["id", "timestamp", "modulo", "modulo_frontend", "nivel", "accion", "ram_mb"],
            "properties": {
                "id": {"type": "integer", "example": 1},
                "expediente_id": {"type": "integer", "nullable": True, "example": 1},
                "job_id": {"type": "string", "example": "job_1732280000"},
                "timestamp": {"type": "string", "example": "2026-11-22 15:45:12.340"},
                "modulo": {"type": "string", "example": "EXPORTADOR-ZIP"},
                "modulo_frontend": {"type": "string", "example": "Worker"},
                "nivel": {"type": "string", "enum": ["info", "success", "warn", "error"], "example": "success"},
                "accion": {"type": "string", "example": "Exportado ZIP anti-multas 'EXPEDIENTE_6090646_MME080328NM0_ORDENADO.zip'"},
                "duracion_ms": {"type": "number", "nullable": True, "example": 4.2},
                "ram_mb": {"type": "number", "example": 245.2},
                "detalle_json": {"type": "string", "nullable": True},
                "zip_raiz": {"type": "string", "nullable": True, "example": "despacho_6090646.zip"},
                "numero_pedimento": {"type": "string", "nullable": True, "example": "6090646"},
            },
        },
        "BitacoraResponse": {
            "type": "object",
            "required": ["estadisticas", "eventos"],
            "properties": {
                "estadisticas": {"$ref": "#/components/schemas/DatabaseStats"},
                "eventos": {"type": "array", "items": {"$ref": "#/components/schemas/BitacoraEventItem"}},
            },
        },
    }

