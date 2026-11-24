import { listarExpedientes } from '../api.js';
import {
  escapeHtml,
  formatDateTime,
  formatKb,
  formatNumber,
  iconSvg,
  scoreColor,
  statusBadgeClass,
} from '../utils.js';

export async function renderHistoryView(container, handlers) {
  const filters = handlers.historyFilters || { q: '', semaforo: '', cve_pedimento: '', limit: 50, offset: 0 };
  handlers.historyFilters = filters;

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:16px;">
      <div class="kpi-grid" id="history-kpis">
        <div class="kpi-card kpi-accent"><div class="kpi-label">Expedientes SQLite</div><div class="kpi-value">—</div></div>
        <div class="kpi-card"><div class="kpi-label">Documentos Clasificados</div><div class="kpi-value">—</div></div>
        <div class="kpi-card"><div class="kpi-label">Bóveda Binaria BLOB</div><div class="kpi-value">—</div></div>
        <div class="kpi-card kpi-warn"><div class="kpi-label">Hallazgos Persistidos</div><div class="kpi-value">—</div></div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Historial de Expedientes Persistidos (SQLite)</h2>
            <div class="panel-subtitle">Reabre cualquier grafo o descarga su .ZIP anti-multas sin volver a subir los documentos</div>
          </div>
          <div class="filter-bar">
            <input class="input input-search" id="hist-q" type="search"
                   placeholder="Buscar por pedimento, RFC o archivo ZIP..."
                   value="${escapeHtml(filters.q)}" />
            <select class="select" id="hist-semaforo" aria-label="Filtrar por semáforo">
              <option value="">Todos los semáforos</option>
              <option value="APROBADO" ${filters.semaforo === 'APROBADO' ? 'selected' : ''}>APROBADO</option>
              <option value="OBSERVADO" ${filters.semaforo === 'OBSERVADO' ? 'selected' : ''}>OBSERVADO</option>
              <option value="RECHAZADO" ${filters.semaforo === 'RECHAZADO' ? 'selected' : ''}>RECHAZADO</option>
            </select>
            <input class="input mono" id="hist-cve" type="text" style="width:110px;"
                   placeholder="Clave (A1)" value="${escapeHtml(filters.cve_pedimento)}" />
            <button class="btn btn-primary btn-sm" id="hist-apply" type="button">Filtrar</button>
          </div>
        </div>
        <div class="table-wrap" id="history-table-host">
          <div class="empty-state"><p>Cargando historial desde SQLite...</p></div>
        </div>
      </div>
    </div>
  `;

  async function load() {
    const host = container.querySelector('#history-table-host');
    try {
      const data = await listarExpedientes(filters);
      const stats = data.estadisticas || {};
      const items = data.items || [];

      container.querySelector('#history-kpis').innerHTML = `
        <div class="kpi-card kpi-accent">
          <div class="kpi-label">Expedientes SQLite</div>
          <div class="kpi-value">${stats.total_expedientes ?? data.total ?? 0}</div>
          <div class="kpi-note">Ingesta usuario: ${stats.expedientes_usuario ?? 0}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Documentos Clasificados</div>
          <div class="kpi-value">${stats.total_documentos ?? 0}</div>
          <div class="kpi-note">Motor SQLite3 · ${formatKb(stats.db_size_kb ?? 0)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Bóveda Binaria BLOB</div>
          <div class="kpi-value">${stats.total_archivos_binarios ?? 0}</div>
          <div class="kpi-note">Volumen deduplicado: ${formatKb(stats.volumen_binarios_kb ?? 0)}</div>
        </div>
        <div class="kpi-card kpi-warn">
          <div class="kpi-label">Hallazgos Persistidos</div>
          <div class="kpi-value">${stats.total_hallazgos ?? 0}</div>
          <div class="kpi-note">Eventos bitácora: ${stats.total_eventos_bitacora ?? 0}</div>
        </div>
      `;

      if (!items.length) {
        host.innerHTML = `
          <div class="empty-state">
            <h3>No hay expedientes en el historial</h3>
            <p>Sube un archivo .zip o expediente desde la Consola de Auditoría para persistirlo automáticamente en SQLite.</p>
          </div>
        `;
        return;
      }

      host.innerHTML = `
        <table class="data-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Pedimento / Lote</th>
              <th>Clave</th>
              <th>Aduana / Patente</th>
              <th>RFC</th>
              <th>Score / Semáforo</th>
              <th class="text-right">Docs / Alertas</th>
              <th>Actualizado</th>
              <th class="text-right">Acciones</th>
            </tr>
          </thead>
          <tbody>
            ${items
              .map(
                (item) => `
                <tr>
                  <td class="mono" style="font-weight:700;">#${item.id}</td>
                  <td>
                    <div class="mono" style="font-weight:600;color:var(--ink-primary);">${escapeHtml(
                      item.numero_pedimento || 'NO_DETECTADO'
                    )}</div>
                    <div style="font-size:11.5px;color:var(--ink-muted);max-width:240px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escapeHtml(
                      item.zip_raiz
                    )}">${escapeHtml(item.zip_raiz)}</div>
                  </td>
                  <td><span class="badge badge-navy">${escapeHtml(item.cve_pedimento || '—')}</span></td>
                  <td class="mono" style="font-size:12px;">${escapeHtml(item.aduana || '—')} / ${escapeHtml(
                  item.patente || '—'
                )}</td>
                  <td class="mono" style="font-size:12px;">${escapeHtml(item.rfc_importador || '—')}</td>
                  <td>
                    <div style="display:flex;align-items:center;gap:8px;">
                      <span class="mono" style="font-weight:700;color:${scoreColor(item.score_auditoria)};">${formatNumber(
                  item.score_auditoria,
                  0
                )}%</span>
                      <span class="badge ${statusBadgeClass(item.semaforo)}">${escapeHtml(item.semaforo)}</span>
                    </div>
                  </td>
                  <td class="text-right mono">
                    <span>${item.total_documentos} docs</span> ·
                    <span style="color:${item.total_alertas > 0 ? 'var(--danger-ink)' : 'var(--ok-ink)'};font-weight:600;">${
                  item.total_alertas
                } alt.</span>
                  </td>
                  <td class="mono" style="font-size:11.5px;color:var(--ink-muted);">${escapeHtml(
                    formatDateTime(item.actualizado_en)
                  )}</td>
                  <td class="text-right">
                    <div style="display:inline-flex;gap:6px;">
                      <button class="btn btn-primary btn-xs hist-open-btn" data-id="${item.id}" type="button" title="Abrir grafo y cálculos">
                        <span class="btn-icon">${iconSvg('eye')}</span>
                        <span>Abrir</span>
                      </button>
                      <button class="btn btn-secondary btn-xs hist-zip-btn" data-id="${item.id}" type="button" title="Descargar ZIP ordenado">
                        <span class="btn-icon">${iconSvg('download')}</span>
                      </button>
                      <button class="btn btn-danger-outline btn-xs hist-del-btn" data-id="${item.id}" data-label="${escapeHtml(
                  item.numero_pedimento || item.zip_raiz
                )}" type="button" title="Eliminar expediente">
                        <span class="btn-icon">${iconSvg('trash')}</span>
                      </button>
                    </div>
                  </td>
                </tr>
              `
              )
              .join('')}
          </tbody>
        </table>
      `;

      host.querySelectorAll('.hist-open-btn').forEach((btn) => {
        btn.addEventListener('click', () => handlers.onOpenExpediente(Number(btn.getAttribute('data-id'))));
      });
      host.querySelectorAll('.hist-zip-btn').forEach((btn) => {
        btn.addEventListener('click', () => handlers.onExportZip(Number(btn.getAttribute('data-id'))));
      });
      host.querySelectorAll('.hist-del-btn').forEach((btn) => {
        btn.addEventListener('click', () =>
          handlers.onDeleteExpediente(Number(btn.getAttribute('data-id')), btn.getAttribute('data-label'), load)
        );
      });
    } catch (err) {
      host.innerHTML = `<div class="empty-state"><h3>Error al cargar historial</h3><p>${escapeHtml(
        err.message
      )}</p></div>`;
    }
  }

  const applyFilters = () => {
    filters.q = container.querySelector('#hist-q').value.trim();
    filters.semaforo = container.querySelector('#hist-semaforo').value;
    filters.cve_pedimento = container.querySelector('#hist-cve').value.trim().toUpperCase();
    load();
  };

  container.querySelector('#hist-apply').addEventListener('click', applyFilters);
  container.querySelector('#hist-q').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') applyFilters();
  });
  container.querySelector('#hist-semaforo').addEventListener('change', applyFilters);

  await load();
}
