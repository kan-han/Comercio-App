import { escapeHtml, formatNumber, statusBadgeClass } from '../utils.js';

export function renderTelemetryView(container, graph, hallazgosFromDb = null) {
  const logs = Array.isArray(graph?.logs) ? graph.logs : [];
  const metrics = graph?.metrics || null;
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];

  // Consolidar hallazgos (de BD si viene de detalle, o extraídos de los nodos del grafo)
  const findings = [];
  if (Array.isArray(hallazgosFromDb) && hallazgosFromDb.length) {
    for (const h of hallazgosFromDb) {
      findings.push({
        codigo: h.codigo_regla,
        titulo: h.titulo,
        descripcion: h.descripcion || '',
        infraccion: h.fundamento_legal || 'Anexo 22 / LA',
        sancion: h.sancion_estimada || 'N/D',
        nivel: h.nivel_riesgo || 'ADVERTENCIA',
        nodo: h.nodo_id || 'Expediente',
      });
    }
  } else {
    for (const n of nodes) {
      for (const a of n.audit?.alertas || []) {
        findings.push({
          codigo: a.codigo,
          titulo: a.titulo,
          descripcion: a.descripcion,
          infraccion: a.infraccion || 'Anexo 22 / LA',
          sancion: a.sancionEstimada || 'N/D',
          nivel: n.status === 'danger' ? 'CRITICO' : 'ADVERTENCIA',
          nodo: `${n.type} (${n.folio || n.id})`,
        });
      }
    }
  }

  const timings = Object.entries(metrics?.timings_por_modulo_ms || {});
  const maxTiming = Math.max(1, ...timings.map(([, v]) => Number(v || 0)));

  let levelFilter = 'all';

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:16px;">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Hallazgos Normativos y Prevención de Infracciones</h3>
            <div class="panel-subtitle">Incumplimientos detectados según Anexo 22 RGCE y Art. 36-A / 59 Ley Aduanera</div>
          </div>
          <span class="badge ${findings.length ? 'badge-danger' : 'badge-ok'} mono">
            ${findings.length} ${findings.length === 1 ? 'HALLAZGO' : 'HALLAZGOS'}
          </span>
        </div>
        <div class="table-wrap">
          ${
            findings.length
              ? `<table class="data-table">
                  <thead>
                    <tr>
                      <th>Riesgo</th>
                      <th>Código / Regla</th>
                      <th>Documento / Nodo</th>
                      <th>Descripción</th>
                      <th>Fundamento Legal</th>
                      <th>Sanción Estimada</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${findings
                      .map(
                        (f) => `
                        <tr>
                          <td><span class="badge ${statusBadgeClass(f.nivel)}">${escapeHtml(f.nivel)}</span></td>
                          <td>
                            <div style="font-weight:700;">${escapeHtml(f.titulo)}</div>
                            <div class="mono" style="font-size:11px;color:var(--ink-muted);">${escapeHtml(f.codigo)}</div>
                          </td>
                          <td class="mono" style="font-size:11.5px;">${escapeHtml(f.nodo)}</td>
                          <td style="font-size:12px;color:var(--ink-secondary);max-width:320px;">${escapeHtml(
                            f.descripcion
                          )}</td>
                          <td class="mono" style="font-size:11.5px;">${escapeHtml(f.infraccion)}</td>
                          <td class="mono" style="font-size:11.5px;color:var(--danger-ink);font-weight:600;">${escapeHtml(
                            f.sancion
                          )}</td>
                        </tr>
                      `
                      )
                      .join('')}
                  </tbody>
                </table>`
              : `<div class="empty-state"><h3>Sin hallazgos críticos</h3><p>El expediente cumple con las validaciones documentales verificadas.</p></div>`
          }
        </div>
      </div>

      ${
        metrics
          ? `<div class="panel">
              <div class="panel-header">
                <div>
                  <h3 class="panel-title">Telemetría del Pipeline (Tiempos y Consumo de RAM)</h3>
                  <div class="panel-subtitle mono">Job ID: ${escapeHtml(metrics.job_id || '—')}</div>
                </div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  <span class="badge badge-navy mono">Total: ${formatNumber(metrics.total_duration_ms, 1)} ms</span>
                  <span class="badge badge-info mono">RAM: ${formatNumber(metrics.ram_actual_mb, 1)} MB</span>
                  <span class="badge badge-neutral mono">${metrics.total_eventos} eventos</span>
                </div>
              </div>
              <div class="panel-body">
                ${
                  timings.length
                    ? timings
                        .map(([mod, ms]) => {
                          const pct = Math.max(4, Math.min(100, (Number(ms) / maxTiming) * 100));
                          return `
                            <div class="timing-row">
                              <span class="mono" style="font-size:12px;color:var(--ink-secondary);">${escapeHtml(mod)}</span>
                              <div class="timing-track"><div class="timing-bar" style="width:${pct}%;"></div></div>
                              <span class="mono text-right" style="font-size:12px;font-weight:600;">${formatNumber(ms, 1)} ms</span>
                            </div>
                          `;
                        })
                        .join('')
                    : `<p class="panel-subtitle">Sin desglose de tiempos por módulo.</p>`
                }
              </div>
            </div>`
          : ''
      }

      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Consola Técnica de Ejecución</h3>
            <div class="panel-subtitle">Registro detallado de ingesta, parseo, clasificación ML y auditoría</div>
          </div>
          <select class="select" id="telemetry-level-filter" aria-label="Filtrar nivel de log">
            <option value="all">Todos los niveles (${logs.length})</option>
            <option value="info">INFO</option>
            <option value="success">SUCCESS</option>
            <option value="warn">WARN</option>
            <option value="error">ERROR</option>
          </select>
        </div>
        <div class="panel-body">
          <div class="console-box" id="telemetry-console"></div>
        </div>
      </div>
    </div>
  `;

  const consoleEl = container.querySelector('#telemetry-console');

  function renderConsole() {
    const filtered = logs.filter((l) => levelFilter === 'all' || l.level === levelFilter);
    if (!filtered.length) {
      consoleEl.innerHTML = `<div style="padding:18px;color:#8ba3c4;">Sin eventos de consola para este filtro.</div>`;
      return;
    }
    consoleEl.innerHTML = filtered
      .map(
        (l) => `
        <div class="console-line">
          <span style="color:#6e88aa;">${escapeHtml(l.time || '—')}</span>
          <span style="color:#e0b284;">[${escapeHtml(l.module || l.raw_module || 'SISTEMA')}]</span>
          <span class="log-lvl-${escapeHtml(l.level || 'info')}" style="font-weight:600;">${escapeHtml(
          (l.level || 'info').toUpperCase()
        )}</span>
          <span>${escapeHtml(l.msg || l.message || '')}</span>
          <span class="text-right" style="color:#94a3b8;">${
            l.duration_ms != null ? `${formatNumber(l.duration_ms, 1)} ms` : '—'
          }</span>
          <span class="text-right" style="color:#94a3b8;">${formatNumber(l.ram_mb, 1)} MB</span>
        </div>
      `
      )
      .join('');
  }

  container.querySelector('#telemetry-level-filter').addEventListener('change', (e) => {
    levelFilter = e.target.value;
    renderConsole();
  });

  renderConsole();
}
