/**
 * Contratos TypeScript Oficiales — Comercio App Backend API v1
 * Sincronizados con App/backend/app/schemas.py y /openapi.json (OpenAPI 3.1.0).
 *
 * Copia este archivo a tu proyecto Frontend (React, Next.js, Vue, Angular, Svelte)
 * para tener autocompletado y tipado estricto en todas las llamadas a la API.
 */

export type NodeStatus = 'ok' | 'warn' | 'danger' | 'info';

export type NodeFormat = 'PDF' | 'XML' | 'XLSX' | 'M3' | '092' | 'TXT' | 'ERR' | 'FALTANTE' | string;

export type LogLevel = 'info' | 'success' | 'warn' | 'error';

export type TipoOperacionAduanal = 'IMPORTACION' | 'EXPORTACION_RETORNO';

export type FuenteCalculoAduanal = 'SAAI_M3' | 'PEDIMENTO_PDF' | 'XML_PDF_RESPALDO';

export interface ErrorResponse {
  detail: string;
}

export interface DatabaseStats {
  motor: string;
  db_path: string;
  db_size_kb: number;
  total_expedientes: number;
  expedientes_usuario: number;
  total_documentos: number;
  total_archivos_binarios: number;
  volumen_binarios_kb: number;
  total_hallazgos: number;
  total_eventos_bitacora: number;
}

export interface HealthResponse {
  status: 'healthy' | string;
  version: string;
  modelo_cargado: boolean;
  clases_soportadas: number;
  expedientes_disponibles: number;
  database: DatabaseStats;
}

export interface ClaseDocumentalItem {
  codigo: string;
  nombre_amigable: string;
  descripcion: string;
  carpeta_normativa: string;
}

export interface CatalogoClasesResponse {
  total_clases: number;
  total_carpetas_normativas: number;
  carpetas_normativas: string[];
  clases: ClaseDocumentalItem[];
}

export interface SummaryMetric {
  label: string;
  value: string;
}

export interface NodeLineage {
  archivoOrigen: string;
  paginas: string;
  moduloExtractor: string;
  tiempoProcesamiento: string;
  sha256: string;
}

export interface AuditAlert {
  codigo: string;
  titulo: string;
  descripcion: string;
  infraccion: string;
  sancionEstimada: string;
}

export interface NodeAudit {
  estado: string;
  alertas: AuditAlert[];
}

export interface GraphNode {
  id: string;
  type: string;
  subtype: string;
  folio: string;
  format: NodeFormat;
  status: NodeStatus;
  /** Columna semántica: 80 (VUCEM), 440 (Pedimento), 800 (Comercial/Logística), 1160 (Valoración/Finanzas) */
  x: number;
  y: number;
  summaryMetrics: SummaryMetric[];
  attributes: Record<string, string>;
  lineage: NodeLineage;
  audit: NodeAudit;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  label: string;
  type: string;
  isDashed: boolean;
  isDanger: boolean;
}

export interface ContributionItem {
  clave: string;
  sigla: 'DTA' | 'IVA' | 'IGI' | 'PRV' | 'IVA_PRV' | string;
  nombre: string;
  tasa: number;
  montoMxn: number;
}

export interface ArithmeticCheckResult {
  codigo:
    | 'CUADRE_USD_505_551'
    | 'CUADRE_TIPO_CAMBIO_551'
    | 'FORMULA_VALOR_ADUANA_ART65'
    | 'VALOR_COMERCIAL_EXPORTACION'
    | 'REGLA_INCOTERM_ART65_81RLA'
    | 'COTEJO_COVE_DOCUMENTOS'
    | 'COTEJO_HOJA_CALCULO_ART59'
    | 'CUADRE_IVA_PRV_16'
    | string;
  nombre: string;
  formula: string;
  valorEsperado: number;
  valorDeclarado: number;
  diferencia: number;
  tolerancia: number;
  moneda: 'MXN' | 'USD' | string;
  cumple: boolean;
  detalle: string;
}

export interface CustomsArithmeticSummary {
  fuenteDatos: FuenteCalculoAduanal;
  tipoOperacion: TipoOperacionAduanal;
  cvePedimento: string;
  tipoCambio: number;
  monedasDetectadas: string[];
  incotermsDetectados: string[];
  totalFacturas505: number;
  totalPartidas551: number;
  valorFacturasUsd: number;
  valorPartidasUsd: number;
  valorComercialMxn: number;
  fletesMxn: number;
  segurosMxn: number;
  embalajesMxn: number;
  otrosIncrementablesMxn: number;
  totalIncrementablesMxn: number;
  valorAduanaMxn: number;
  pesoBrutoKg: number;
  totalContribucionesMxn: number;
  exposicionMultasMxn: number;
  estadoAritmetico: 'CONCILIADO_100' | 'SIN_DATOS_NUMERICO_M3' | string;
  contribuciones: ContributionItem[];
  validaciones: ArithmeticCheckResult[];
}

export interface ConsoleLogEntry {
  id: string;
  time: string;
  timestamp: string;
  module: 'Worker' | 'Descompositor' | 'Estadístico' | 'Aduanero Matemático' | string;
  raw_module: string;
  level: LogLevel;
  msg: string;
  message: string;
  duration_ms: number | null;
  ram_mb: number;
}

export interface PipelineMetrics {
  job_id: string;
  total_duration_ms: number;
  ram_actual_mb: number;
  timings_por_modulo_ms: Record<string, number>;
  total_eventos: number;
  score_auditoria?: number;
}

export interface IdentidadOperacion {
  numero_pedimento: string;
  patente: string;
  aduana: string;
  cve_pedimento: string;
  rfc: string;
}

export interface PlanDocumentoOrdenado {
  index: number;
  archivo_original: string;
  ruta_interna_origen: string;
  sha256: string;
  extension: string;
  peso_kb: number;
  clase_documento: string;
  nombre_amigable: string;
  confianza_pct: number;
  carpeta_normativa: string;
  nombre_estandarizado: string;
  ruta_destino_zip: string;
  origen_contenido?: 'BINARIO_ORIGINAL_RAM' | 'BINARIO_ORIGINAL_SQLITE' | 'RESPALDO_TEXTO_CATALOGO';
}

export interface CustomsGraphResponse {
  batchId: string;
  batchName: string;
  generatedAt: string;
  expediente_db_id?: number | null;
  identidad?: IdentidadOperacion | null;
  calculo_aduanal?: CustomsArithmeticSummary | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
  estructura_ordenada?: PlanDocumentoOrdenado[];
  logs: ConsoleLogEntry[];
  metrics?: PipelineMetrics | null;
}

export interface ExpedienteResumenItem {
  id: number;
  codigo_lote: string;
  origen: 'INGESTA_USUARIO' | 'CATALOGO_48' | string;
  indice_catalogo: number | null;
  zip_raiz: string;
  numero_pedimento: string;
  patente: string | null;
  aduana: string | null;
  cve_pedimento: string | null;
  rfc_importador: string | null;
  score_auditoria: number;
  semaforo: string;
  total_documentos: number;
  total_alertas: number;
  peso_total_kb: number;
  creado_en: string;
  actualizado_en: string;
}

export interface ExpedientesListResponse {
  total: number;
  limit: number;
  offset: number;
  estadisticas: DatabaseStats;
  items: ExpedienteResumenItem[];
}

export interface DocumentoExpedienteItem {
  id: number;
  expediente_id: number;
  sha256: string | null;
  nombre_original: string;
  ruta_interna: string | null;
  extension: string | null;
  peso_kb: number;
  num_paginas: number;
  clase_ml: string;
  nombre_amigable: string | null;
  confianza_pct: number;
  carpeta_normativa: string;
  nombre_estandarizado: string;
  estatus_nodo: NodeStatus;
  tiene_binario: 0 | 1;
  creado_en: string;
}

export interface HallazgoAuditoriaItem {
  id: number;
  expediente_id: number;
  nodo_id: string | null;
  codigo_regla: string;
  titulo: string;
  descripcion: string | null;
  fundamento_legal: string | null;
  sancion_estimada: string | null;
  nivel_riesgo: 'CRITICO' | 'ADVERTENCIA' | string;
  creado_en: string;
}

export interface ExpedienteDetalleResponse {
  expediente: ExpedienteResumenItem;
  documentos: DocumentoExpedienteItem[];
  hallazgos: HallazgoAuditoriaItem[];
  calculo_aduanal: CustomsArithmeticSummary | null;
  grafo: CustomsGraphResponse | null;
}

export interface ExpedienteDeleteResponse {
  eliminado: boolean;
  expediente: {
    id: number;
    codigo_lote: string;
    zip_raiz: string;
    numero_pedimento: string;
  };
}

export interface BitacoraEventItem {
  id: number;
  expediente_id: number | null;
  job_id: string | null;
  timestamp: string;
  modulo: string;
  modulo_frontend: string;
  nivel: LogLevel;
  accion: string;
  duracion_ms: number | null;
  ram_mb: number;
  detalle_json: string | null;
  zip_raiz?: string | null;
  numero_pedimento?: string | null;
}

export interface BitacoraResponse {
  estadisticas: DatabaseStats;
  eventos: BitacoraEventItem[];
}
