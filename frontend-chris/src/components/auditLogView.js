import { consultarBitacora } from '../api.js';
import { escapeHtml, formatDateTime, formatKb, formatNumber, statusBadgeClass } from '../utils.js';

export async function renderAuditLogView(container, state) {
  const filters = state.bitacoraFilters || { modulo: '', nivel: '', expediente_id: '', limit: 120 };
  state.bitacoraFilters = filters;

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:16px;">
      <div class="kpi-grid" id="bitacora-kpis"></div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Bitácora de Operaciones (Audit Trail SQLite)</h2>
            <div class="panel-subtitle">Trazabilidad completa de ingestas, auditorías, exportaciones ZIP y eliminaciones</div>
          </div>
          <div class="filter-bar">
            <input class="input mono" id="bit-exp" type="number" style="width:125px;"
                   placeholder="Expediente ID" value="${escapeHtml(filters.expediente_id)}" />
            <input class="input" id="bit-mod" type="text" style="width:170px;"
                   placeholder="Módulo (ej. SISTEMA)" value="${escapeHtml(filters.modulo)}" />
            <select class="select" id="bit-nivel">
              <option value="">Todos los niveles</option>
              <option value="info" ${filters.nivel === 'info' ? 'selected' : ''}>INFO</option>
              <option value="success" ${filters.nivel === 'success' ? 'selected' : ''}>SUCCESS</option>
              <option value="warn" ${filters.nivel === 'warn' ? 'selected' : ''}>WARN</option>
              <option value="error" ${filters.nivel === 'error' ? 'selected' : ''}>ERROR</option>
            </select>
            <button class="btn btn-primary btn-sm" id="bit-apply" type="button">Consultar</button>
          </div>
        </div>
        <div class="table-wrap" id="bitacora-table-host">
          <div class="empty-state"><p>Cargando eventos de bitácora...</p></div>
        </div>
      </div>
    </div>
  `;

  async function load() {
    const host = container.querySelector('#bitacora-table-host');
    try {
      const data = await consultarBitacora(filters);
      const stats = data.estadisticas || {};
      const eventos = data.eventos || [];

      container.querySelector('#bitacora-kpis').innerHTML = `
        <div class="kpi-card kpi-accent">
          <div class="kpi-label">Eventos en Bitácora</div>
          <div class="kpi-value">${stats.total_eventos_bitacora ?? eventos.length}</div>
          <div class="kpi-note">Mostrando ${eventos.length} registros</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Expedientes</div>
          <div class="kpi-value">${stats.total_expedientes ?? 0}</div>
          <div class="kpi-note">Documentos: ${stats.total_documentos ?? 0}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Archivos Binarios</div>
          <div class="kpi-value">${stats.total_archivos_binarios ?? 0}</div>
          <div class="kpi-note">${formatKb(stats.volumen_binarios_kb ?? 0)} en BLOB</div>
        </div>
        <div class="kpi-card kpi-warn">
          <div class="kpi-label">Hallazgos Registrados</div>
          <div class="kpi-value">${stats.total_hallazgos ?? 0}</div>
          <div class="kpi-note">BD: ${formatKb(stats.db_size_kb ?? 0)}</div>
        </div>
      `;

      if (!eventos.length) {
        host.innerHTML = `<div class="empty-state"><h3>Sin eventos</h3><p>No se encontraron registros con los filtros aplicados.</p></div>`;
        return;
      }

      host.innerHTML = `
        <table class="data-table">
          <thead>
            <tr>
              <th>Fecha / Hora</th>
              <th>Nivel</th>
              <th>Módulo</th>
              <th>Exp.</th>
              <th>Acción Registrada</th>
              <th class="text-right">Duración</th>
              <th class="text-right">RAM</th>
            </tr>
          </thead>
          <tbody>
            ${eventos
              .map(
                (ev) => `
                <tr>
                  <td class="mono" style="font-size:11.5px;white-space:nowrap;">${escapeHtml(
                    formatDateTime(ev.timestamp)
                  )}</td>
                  <td><span class="badge ${statusBadgeClass(ev.nivel)}">${escapeHtml(
                  (ev.nivel || 'info').toUpperCase()
                )}</span></td>
                  <td class="mono" style="font-size:11.5px;font-weight:600;">${escapeHtml(ev.modulo)}</td>
                  <td class="mono" style="font-size:11.5px;">${ev.expediente_id ? `#${ev.expediente_id}` : '—'}</td>
                  <td style="font-size:12.5px;">${escapeHtml(ev.accion)}</td>
                  <td class="text-right mono" style="font-size:11.5px;">${
                    ev.duracion_ms != null ? `${formatNumber(ev.duracion_ms, 1)} ms` : '—'
                  }</td>
                  <td class="text-right mono" style="font-size:11.5px;">${formatNumber(ev.ram_mb, 1)} MB</td>
                </tr>
              `
              )
              .join('')}
          </tbody>
        </table>
      `;
    } catch (err) {
      host.innerHTML = `<div class="empty-state"><h3>Error al cargar bitácora</h3><p>${escapeHtml(
        err.message
      )}</p></div>`;
    }
  }

  const apply = () => {
    filters.expediente_id = container.querySelector('#bit-exp').value.trim();
    filters.modulo = container.querySelector('#bit-mod').value.trim();
    filters.nivel = container.querySelector('#bit-nivel').value;
    load();
  };

  container.querySelector('#bit-apply').addEventListener('click', apply);
  container.querySelector('#bit-nivel').addEventListener('change', apply);
  await load();
}
