/**
 * Cliente HTTP oficial de Comercio App API v1 (/api/v1/*).
 * Respeta estrictamente los contratos de types/api-types.ts y backend/docs/openapi.json.
 */

const API_BASE = '/api/v1';

async function parseError(res, fallback) {
  try {
    const data = await res.json();
    if (data && typeof data.detail === 'string') return data.detail;
  } catch {
    // ignore JSON parse failure
  }
  return `${fallback} (HTTP ${res.status})`;
}

/** @returns {Promise<import('../types/api-types').HealthResponse>} */
export async function getHealth() {
  const res = await fetch(`${API_BASE}/health`);
  if (!res.ok) throw new Error(await parseError(res, 'No se pudo consultar el estado del API'));
  return res.json();
}

/** @returns {Promise<import('../types/api-types').CatalogoClasesResponse>} */
export async function getCatalogoClases() {
  const res = await fetch(`${API_BASE}/catalogo/clases`);
  if (!res.ok) throw new Error(await parseError(res, 'Error al cargar catálogo de clases'));
  return res.json();
}

/**
 * Sube uno o varios archivos (.zip, .pdf, .xml, .xlsx, .m3, .092, .err) al motor de auditoría.
 * @param {File[]} archivos
 * @returns {Promise<import('../types/api-types').CustomsGraphResponse>}
 */
export async function analizarExpediente(archivos) {
  const formData = new FormData();
  for (const file of archivos) {
    formData.append('files', file, file.name);
  }

  const res = await fetch(`${API_BASE}/expedientes/analizar`, {
    method: 'POST',
    body: formData,
  });

  if (!res.ok) {
    throw new Error(await parseError(res, 'Error al analizar expediente'));
  }
  return res.json();
}

/**
 * Lista expedientes persistidos en SQLite con filtros opcionales.
 * @param {{ semaforo?: string, cve_pedimento?: string, q?: string, limit?: number, offset?: number }} [params]
 * @returns {Promise<import('../types/api-types').ExpedientesListResponse>}
 */
export async function listarExpedientes(params = {}) {
  const qs = new URLSearchParams();
  if (params.semaforo) qs.set('semaforo', params.semaforo);
  if (params.cve_pedimento) qs.set('cve_pedimento', params.cve_pedimento);
  if (params.q) qs.set('q', params.q);
  if (params.limit != null) qs.set('limit', String(params.limit));
  if (params.offset != null) qs.set('offset', String(params.offset));

  const query = qs.toString();
  const res = await fetch(`${API_BASE}/expedientes${query ? `?${query}` : ''}`);
  if (!res.ok) throw new Error(await parseError(res, 'Error al consultar historial de expedientes'));
  return res.json();
}

/**
 * Obtiene el detalle completo de un expediente desde SQLite sin volver a subirlo.
 * @param {number} dbId
 * @returns {Promise<import('../types/api-types').ExpedienteDetalleResponse>}
 */
export async function obtenerExpedienteDetalle(dbId) {
  const res = await fetch(`${API_BASE}/expedientes/${encodeURIComponent(String(dbId))}`);
  if (!res.ok) throw new Error(await parseError(res, `Expediente #${dbId} no encontrado`));
  return res.json();
}

/**
 * Descarga el .zip ordenado anti-multas con binarios originales intactos desde SQLite.
 * @param {number | string} identificador
 * @returns {Promise<string>} Nombre del archivo descargado
 */
export async function descargarZipOrdenado(identificador) {
  const res = await fetch(
    `${API_BASE}/expedientes/${encodeURIComponent(String(identificador))}/exportar-zip`
  );
  if (!res.ok) {
    throw new Error(await parseError(res, 'No se pudo exportar el paquete ZIP'));
  }

  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
  const filename = match ? decodeURIComponent(match[1]) : `EXPEDIENTE_${identificador}_ORDENADO.zip`;

  const url = window.URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.URL.revokeObjectURL(url);
  return filename;
}

/**
 * Elimina un expediente de prueba en SQLite.
 * @param {number} dbId
 * @returns {Promise<import('../types/api-types').ExpedienteDeleteResponse>}
 */
export async function eliminarExpediente(dbId) {
  const res = await fetch(`${API_BASE}/expedientes/${encodeURIComponent(String(dbId))}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error(await parseError(res, `No se pudo eliminar el expediente #${dbId}`));
  return res.json();
}

/**
 * Consulta la bitácora del sistema (Audit Trail SQLite).
 * @param {{ expediente_id?: number | string, modulo?: string, nivel?: string, limit?: number }} [params]
 * @returns {Promise<import('../types/api-types').BitacoraResponse>}
 */
export async function consultarBitacora(params = {}) {
  const qs = new URLSearchParams();
  if (params.expediente_id) qs.set('expediente_id', String(params.expediente_id));
  if (params.modulo) qs.set('modulo', params.modulo);
  if (params.nivel) qs.set('nivel', params.nivel);
  if (params.limit != null) qs.set('limit', String(params.limit));

  const query = qs.toString();
  const res = await fetch(`${API_BASE}/bitacora${query ? `?${query}` : ''}`);
  if (!res.ok) throw new Error(await parseError(res, 'Error al consultar la bitácora del sistema'));
  return res.json();
}
