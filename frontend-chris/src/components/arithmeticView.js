import { escapeHtml, formatMoney, formatNumber, statusBadgeClass } from '../utils.js';

const CONTRIB_COLORS = ['#9a5f35', '#c8955c', '#6e3b56', '#0f6b56', '#7a4a33', '#5c463c'];

export function renderArithmeticView(container, calculo) {
  if (!calculo) {
    container.innerHTML = `
      <div class="panel">
        <div class="empty-state">
          <h3>Sin datos de cálculo aduanal</h3>
          <p>Este expediente no incluye bloque de conciliación aritmética.</p>
        </div>
      </div>
    `;
    return;
  }

  const isExport = calculo.tipoOperacion === 'EXPORTACION_RETORNO';
  const validaciones = Array.isArray(calculo.validaciones) ? calculo.validaciones : [];
  const contribuciones = Array.isArray(calculo.contribuciones) ? calculo.contribuciones : [];
  const cumplidas = validaciones.filter((v) => v.cumple).length;
  const totalContrib = contribuciones.reduce((acc, c) => acc + Math.max(0, Number(c.montoMxn || 0)), 0);

  const contribBarHtml =
    contribuciones.length && totalContrib > 0
      ? `
        <div style="padding:14px 18px;border-bottom:1px solid var(--border-hairline);background:var(--bg-subtle);">
          <div class="prop-bar">
            ${contribuciones
              .map((c, idx) => {
                const pct = (Math.max(0, Number(c.montoMxn || 0)) / totalContrib) * 100;
                return `<div class="prop-seg" style="width:${pct}%;background:${
                  CONTRIB_COLORS[idx % CONTRIB_COLORS.length]
                };" title="${escapeHtml(c.sigla)}: ${formatMoney(c.montoMxn)} (${pct.toFixed(1)}%)"></div>`;
              })
              .join('')}
          </div>
          <div class="prop-legend">
            ${contribuciones
              .map((c, idx) => {
                const pct = (Math.max(0, Number(c.montoMxn || 0)) / totalContrib) * 100;
                return `
                  <span class="legend-item">
                    <span class="legend-swatch" style="background:${CONTRIB_COLORS[idx % CONTRIB_COLORS.length]};"></span>
                    <strong class="mono">${escapeHtml(c.sigla)}</strong>
                    <span class="mono">${pct.toFixed(1)}%</span>
                  </span>
                `;
              })
              .join('')}
          </div>
        </div>
      `
      : '';

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:18px;">
      <div class="equation-strip ${isExport ? 'mode-export' : ''}">
        <div class="eq-card">
          <div class="eq-label">Valor Comercial (MXN)</div>
          <div class="eq-val">${formatMoney(calculo.valorComercialMxn, 'MXN')}</div>
          <div class="eq-sub mono">Facturas 505: ${formatMoney(calculo.valorFacturasUsd, 'USD')} · TC ${formatNumber(
    calculo.tipoCambio,
    4
  )}</div>
        </div>

        <div class="eq-op">${isExport ? '·' : '+'}</div>

        <div class="eq-card">
          <div class="eq-label">Incrementables Art. 65 LA</div>
          <div class="eq-val">${formatMoney(calculo.totalIncrementablesMxn, 'MXN')}</div>
          <div class="eq-sub">${
            isExport ? 'Exento legalmente ($0.00 en exportación/retorno)' : 'Fletes + Seguros + Embalajes + Otros'
          }</div>
        </div>

        <div class="eq-op">=</div>

        <div class="eq-card eq-card-highlight">
          <div class="eq-label">${isExport ? 'Base Exportación / Valor Aduana' : 'Valor en Aduana (Art. 64 LA)'}</div>
          <div class="eq-val">${formatMoney(calculo.valorAduanaMxn, 'MXN')}</div>
          <div class="eq-sub mono">${escapeHtml(calculo.tipoOperacion)} · Clave ${escapeHtml(
    calculo.cvePedimento || '—'
  )} · ${escapeHtml(calculo.fuenteDatos)}</div>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card kpi-accent">
          <div class="kpi-label">Estado Aritmético</div>
          <div class="kpi-value" style="font-size:15px;margin-top:8px;">
            <span class="badge ${statusBadgeClass(calculo.estadoAritmetico)}">${escapeHtml(
    calculo.estadoAritmetico
  )}</span>
          </div>
          <div class="kpi-note mono">Incoterms: ${escapeHtml(
            (calculo.incotermsDetectados || []).join(', ') || 'N/D'
          )}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label">Partidas 551 (USD)</div>
          <div class="kpi-value">${formatMoney(calculo.valorPartidasUsd, 'USD')}</div>
          <div class="kpi-note mono">${calculo.totalPartidas551} partidas · ${calculo.totalFacturas505} facturas</div>
        </div>

        <div class="kpi-card kpi-ok">
          <div class="kpi-label">Total Contribuciones</div>
          <div class="kpi-value">${formatMoney(calculo.totalContribucionesMxn, 'MXN')}</div>
          <div class="kpi-note mono">Peso bruto: ${formatNumber(calculo.pesoBrutoKg, 2)} kg · ${escapeHtml(
    (calculo.monedasDetectadas || []).join(', ') || 'MXN'
  )}</div>
        </div>

        <div class="kpi-card ${Number(calculo.exposicionMultasMxn || 0) > 0 ? 'kpi-danger' : 'kpi-ok'}">
          <div class="kpi-label">Exposición a Multas</div>
          <div class="kpi-value">${formatMoney(calculo.exposicionMultasMxn, 'MXN')}</div>
          <div class="kpi-note">${
            Number(calculo.exposicionMultasMxn || 0) > 0
              ? 'Riesgo preventivo detectado en auditoría'
              : 'Sin exposición estimada'
          }</div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));gap:18px;">
        <div class="panel">
          <div class="panel-header">
            <h3 class="panel-title">Desglose de Incrementables (Art. 65 LA)</h3>
            <span class="badge badge-neutral mono">${isExport ? 'EXP · $0.00' : 'IMP · MXN'}</span>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Concepto Incrementable</th>
                  <th class="text-right">Monto (MXN)</th>
                </tr>
              </thead>
              <tbody>
                <tr><td>Fletes</td><td class="text-right mono">${formatMoney(calculo.fletesMxn)}</td></tr>
                <tr><td>Seguros</td><td class="text-right mono">${formatMoney(calculo.segurosMxn)}</td></tr>
                <tr><td>Embalajes</td><td class="text-right mono">${formatMoney(calculo.embalajesMxn)}</td></tr>
                <tr><td>Otros Incrementables</td><td class="text-right mono">${formatMoney(calculo.otrosIncrementablesMxn)}</td></tr>
                <tr class="row-total">
                  <td>Total Incrementables Art. 65</td>
                  <td class="text-right mono">${formatMoney(calculo.totalIncrementablesMxn)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <h3 class="panel-title">Liquidación de Contribuciones</h3>
            <span class="badge badge-navy mono">${contribuciones.length} conceptos</span>
          </div>
          ${contribBarHtml}
          <div class="table-wrap">
            ${
              contribuciones.length
                ? `<table class="data-table">
                    <thead>
                      <tr>
                        <th>Clave</th>
                        <th>Sigla</th>
                        <th>Contribución</th>
                        <th class="text-right">Tasa</th>
                        <th class="text-right">Monto (MXN)</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${contribuciones
                        .map(
                          (c) => `
                          <tr>
                            <td class="mono">${escapeHtml(c.clave)}</td>
                            <td><span class="badge badge-info">${escapeHtml(c.sigla)}</span></td>
                            <td>${escapeHtml(c.nombre)}</td>
                            <td class="text-right mono">${formatNumber(c.tasa, 2)}%</td>
                            <td class="text-right mono" style="font-weight:700;">${formatMoney(c.montoMxn)}</td>
                          </tr>
                        `
                        )
                        .join('')}
                    </tbody>
                  </table>`
                : `<div class="empty-state"><p>Sin contribuciones registradas en el archivo fuente.</p></div>`
            }
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Validaciones Matemáticas y Cotejos Cruzados (COVE · Art. 59 LA · CFDI)</h3>
            <div class="panel-subtitle">Conciliación aritmética automática contra registros SAAI M3 y documentos soporte</div>
          </div>
          <span class="badge ${cumplidas === validaciones.length ? 'badge-ok' : 'badge-warn'} mono">
            ${cumplidas} / ${validaciones.length} CONFORMES
          </span>
        </div>
        <div class="table-wrap">
          ${
            validaciones.length
              ? `<table class="data-table">
                  <thead>
                    <tr>
                      <th>Estatus</th>
                      <th>Validación / Código</th>
                      <th>Fórmula</th>
                      <th class="text-right">Esperado</th>
                      <th class="text-right">Declarado</th>
                      <th class="text-right">Diferencia</th>
                      <th>Detalle</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${validaciones
                      .map(
                        (v) => `
                        <tr class="${v.cumple ? '' : 'row-danger'}">
                          <td>
                            <span class="badge ${v.cumple ? 'badge-ok' : 'badge-danger'}">
                              ${v.cumple ? '✓ CUMPLE' : '✕ DISCREPANCIA'}
                            </span>
                          </td>
                          <td>
                            <div style="font-weight:700;">${escapeHtml(v.nombre)}</div>
                            <div class="mono" style="font-size:11px;color:var(--ink-muted);">${escapeHtml(v.codigo)}</div>
                          </td>
                          <td class="mono" style="font-size:11.5px;color:var(--ink-secondary);">${escapeHtml(v.formula)}</td>
                          <td class="text-right mono">${formatMoney(v.valorEsperado, v.moneda)}</td>
                          <td class="text-right mono">${formatMoney(v.valorDeclarado, v.moneda)}</td>
                          <td class="text-right mono" style="font-weight:700;color:${
                            !v.cumple ? 'var(--danger-ink)' : 'var(--ok-ink)'
                          };">
                            ${formatMoney(v.diferencia, v.moneda)}
                          </td>
                          <td style="font-size:12px;color:var(--ink-secondary);max-width:300px;">${escapeHtml(v.detalle)}</td>
                        </tr>
                      `
                      )
                      .join('')}
                  </tbody>
                </table>`
              : `<div class="empty-state"><p>No se ejecutaron validaciones aritméticas para este lote.</p></div>`
          }
        </div>
      </div>
    </div>
  `;
}
