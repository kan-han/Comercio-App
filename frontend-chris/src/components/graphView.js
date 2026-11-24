import { escapeHtml, iconSvg, statusBadgeClass } from '../utils.js';

const COLUMNS = [
  { x: 80, label: '01 · VUCEM / TRANSMISIÓN' },
  { x: 440, label: '02 · PEDIMENTO / SAAI M3' },
  { x: 800, label: '03 · COMERCIAL / LOGÍSTICA' },
  { x: 1160, label: '04 · VALORACIÓN / FINANZAS' },
];

const NODE_WIDTH = 280;
const NODE_APPROX_HEIGHT = 136;
const TOP_OFFSET = 72;

export function renderGraphView(container, graph, state, onToast) {
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const edges = Array.isArray(graph?.edges) ? graph.edges : [];

  if (!nodes.length) {
    container.innerHTML = `
      <div class="panel">
        <div class="empty-state">
          <h3>Sin nodos de grafo disponibles</h3>
          <p>Este expediente no generó nodos para graficar en las 4 columnas semánticas.</p>
        </div>
      </div>
    `;
    return;
  }

  let selectedNodeId = state.selectedNodeId;
  if (!selectedNodeId || !nodes.some((n) => n.id === selectedNodeId)) {
    const firstDanger = nodes.find((n) => n.status === 'danger' || n.format === 'FALTANTE');
    selectedNodeId = (firstDanger || nodes[0]).id;
    state.selectedNodeId = selectedNodeId;
  }

  let statusFilter = state.graphStatusFilter || 'all';
  let zoom = state.graphZoom || 0.86;
  let panX = state.graphPanX ?? 20;
  let panY = state.graphPanY ?? 12;

  const maxX = Math.max(1520, ...nodes.map((n) => Number(n.x || 0) + NODE_WIDTH + 120));
  const maxY = Math.max(660, ...nodes.map((n) => Number(n.y || 0) + TOP_OFFSET + NODE_APPROX_HEIGHT + 120));

  const countOk = nodes.filter((n) => n.status === 'ok').length;
  const countWarn = nodes.filter((n) => n.status === 'warn').length;
  const countDanger = nodes.filter((n) => n.status === 'danger' || n.format === 'FALTANTE').length;
  const criticalNodes = nodes.filter((n) => n.status === 'danger' || n.format === 'FALTANTE');

  container.innerHTML = `
    <div class="graph-workspace" id="graph-workspace-grid">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Grafo Normativo Anexo 22 · 4 Columnas Semánticas</h2>
            <div class="panel-subtitle">
              Arrastra el lienzo para navegar · Rueda del mouse para zoom · Haz clic en un nodo para inspeccionar su linaje y riesgo legal
            </div>
          </div>
          <div class="graph-toolbar">
            <select class="select" id="graph-status-filter" aria-label="Filtrar nodos por estatus">
              <option value="all" ${statusFilter === 'all' ? 'selected' : ''}>Todos (${nodes.length})</option>
              <option value="danger" ${statusFilter === 'danger' ? 'selected' : ''}>Críticos / Faltantes (${countDanger})</option>
              <option value="warn" ${statusFilter === 'warn' ? 'selected' : ''}>Advertencias (${countWarn})</option>
              <option value="ok" ${statusFilter === 'ok' ? 'selected' : ''}>Conformes (${countOk})</option>
            </select>
            <button class="btn btn-secondary btn-xs mono" id="graph-zoom-out" type="button">−</button>
            <span class="mono" id="graph-zoom-label" style="font-size:11.5px;min-width:44px;text-align:center;">${Math.round(zoom * 100)}%</span>
            <button class="btn btn-secondary btn-xs mono" id="graph-zoom-in" type="button">+</button>
            <button class="btn btn-secondary btn-xs" id="graph-fit" type="button">Ajustar Vista</button>
          </div>
        </div>

        <div style="padding:10px 18px;border-bottom:1px solid var(--border-hairline);background:var(--bg-subtle);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div class="graph-legend">
            <span class="legend-item"><span class="legend-swatch" style="background:var(--ok-ink);"></span>Conforme (${countOk})</span>
            <span class="legend-item"><span class="legend-swatch" style="background:var(--warn-ink);"></span>Advertencia (${countWarn})</span>
            <span class="legend-item"><span class="legend-swatch" style="background:var(--danger-ink);"></span>Crítico / Omisión (${countDanger})</span>
            <span class="legend-item"><span class="legend-swatch" style="border:1.5px dashed var(--danger-ink);background:var(--danger-bg);"></span>Nodo Fantasma</span>
          </div>
          ${
            criticalNodes.length
              ? `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                   <span class="mono" style="font-size:10.5px;color:var(--danger-ink);font-weight:700;">IR A RIESGO:</span>
                   ${criticalNodes
                     .slice(0, 4)
                     .map(
                       (cn) => `
                       <button class="btn btn-danger-outline btn-xs quick-jump-node" data-node-id="${escapeHtml(
                         cn.id
                       )}" type="button">${escapeHtml(cn.type)}</button>
                     `
                     )
                     .join('')}
                 </div>`
              : `<span class="badge badge-ok">Sin omisiones críticas</span>`
          }
        </div>

        <div class="graph-viewport" id="graph-viewport">
          <div class="graph-stage" id="graph-stage" style="width:${maxX}px;height:${maxY}px;"></div>
        </div>
      </div>

      <aside class="panel inspector-panel" id="graph-inspector"></aside>
    </div>
  `;

  const viewport = container.querySelector('#graph-viewport');
  const stage = container.querySelector('#graph-stage');
  const inspector = container.querySelector('#graph-inspector');
  const zoomLabel = container.querySelector('#graph-zoom-label');

  function applyTransform() {
    stage.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
    zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
    state.graphZoom = zoom;
    state.graphPanX = panX;
    state.graphPanY = panY;
  }

  function selectAndRender(nodeId) {
    selectedNodeId = nodeId;
    state.selectedNodeId = nodeId;
    stage.querySelectorAll('.graph-node').forEach((n) => {
      n.classList.toggle('selected', n.getAttribute('data-node-id') === nodeId);
    });
    renderInspector();
  }

  function renderStage() {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const edgeColorDefault = isDark ? '#c49263' : '#8a5a3a';
    const edgeColorDanger = isDark ? '#f87171' : '#b42318';
    const pillFillDefault = isDark ? '#261b15' : '#fffdfb';
    const pillStrokeDefault = isDark ? '#543c2e' : '#dbc8b6';
    const pillTextDefault = isDark ? '#eddcd0' : '#4a3225';
    const pillFillDanger = isDark ? '#2f1419' : '#fef1f1';
    const pillStrokeDanger = isDark ? '#f87171' : '#f6b0b0';

    const visibleNodes = nodes.filter((n) => {
      if (statusFilter === 'all') return true;
      if (statusFilter === 'danger') return n.status === 'danger' || n.format === 'FALTANTE';
      return n.status === statusFilter;
    });
    const visibleIds = new Set(visibleNodes.map((n) => n.id));
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));

    const lanesHtml = COLUMNS.map(
      (col) => `<div class="graph-col-lane" style="left:${col.x - 12}px;"></div>`
    ).join('');

    const colHeadersHtml = COLUMNS.map((col) => {
      const colCount = visibleNodes.filter((n) => Math.abs(Number(n.x || 0) - col.x) < 120).length;
      return `
        <div class="graph-col-header" style="left:${col.x}px;">
          <span>${escapeHtml(col.label)}</span>
          <span class="graph-col-count">${colCount}</span>
        </div>
      `;
    }).join('');

    const edgesSvgLines = edges
      .filter((e) => visibleIds.has(e.from) && visibleIds.has(e.to))
      .map((edge) => {
        const src = nodeMap.get(edge.from);
        const dst = nodeMap.get(edge.to);
        if (!src || !dst) return '';

        const srcX = Number(src.x || 0);
        const srcY = Number(src.y || 0) + TOP_OFFSET;
        const dstX = Number(dst.x || 0);
        const dstY = Number(dst.y || 0) + TOP_OFFSET;

        const goingRight = dstX >= srcX;
        const x1 = goingRight ? srcX + NODE_WIDTH : srcX;
        const y1 = srcY + NODE_APPROX_HEIGHT * 0.45;
        const x2 = goingRight ? dstX : dstX + NODE_WIDTH;
        const y2 = dstY + NODE_APPROX_HEIGHT * 0.45;
        const dx = Math.max(62, Math.abs(x2 - x1) * 0.45);
        const c1x = goingRight ? x1 + dx : x1 - dx;
        const c2x = goingRight ? x2 - dx : x2 + dx;

        const stroke = edge.isDanger ? edgeColorDanger : edgeColorDefault;
        const dash = edge.isDashed ? 'stroke-dasharray="6 4"' : '';
        const marker = edge.isDanger ? 'url(#arrow-danger)' : 'url(#arrow-default)';
        const midX = (x1 + x2) / 2;
        const midY = (y1 + y2) / 2;
        const labelLen = edge.label ? Math.max(44, edge.label.length * 6.5 + 14) : 0;

        return `
          <g>
            <path d="M ${x1} ${y1} C ${c1x} ${y1}, ${c2x} ${y2}, ${x2} ${y2}"
                  fill="none" stroke="${stroke}" stroke-width="${edge.isDanger ? 2.1 : 1.6}"
                  ${dash} marker-end="${marker}" opacity="0.92" />
            ${
              edge.label
                ? `<rect x="${midX - labelLen / 2}" y="${midY - 10}" width="${labelLen}" height="18" rx="4"
                         fill="${edge.isDanger ? pillFillDanger : pillFillDefault}"
                         stroke="${edge.isDanger ? pillStrokeDanger : pillStrokeDefault}" stroke-width="1" />
                   <text x="${midX}" y="${midY + 2.5}" text-anchor="middle"
                         font-family="IBM Plex Mono, monospace" font-size="9.5" font-weight="600"
                         fill="${edge.isDanger ? edgeColorDanger : pillTextDefault}">${escapeHtml(edge.label)}</text>`
                : ''
            }
          </g>
        `;
      })
      .join('');

    const svgHtml = `
      <svg class="graph-edges-svg" width="${maxX}" height="${maxY}" viewBox="0 0 ${maxX} ${maxY}">
        <defs>
          <marker id="arrow-default" markerWidth="8" markerHeight="8" refX="7" refY="3.5" orient="auto">
            <polygon points="0 0, 8 3.5, 0 7" fill="${edgeColorDefault}" />
          </marker>
          <marker id="arrow-danger" markerWidth="8" markerHeight="8" refX="7" refY="3.5" orient="auto">
            <polygon points="0 0, 8 3.5, 0 7" fill="${edgeColorDanger}" />
          </marker>
        </defs>
        ${edgesSvgLines}
      </svg>
    `;

    const nodesHtml = visibleNodes
      .map((node) => {
        const isGhost = node.format === 'FALTANTE' && node.status === 'danger';
        const isSelected = node.id === selectedNodeId;
        const metrics = (node.summaryMetrics || []).slice(0, 2);
        const alertCount = (node.audit?.alertas || []).length;

        return `
          <div class="graph-node status-${escapeHtml(node.status || 'info')} ${isGhost ? 'node-ghost' : ''} ${
          isSelected ? 'selected' : ''
        }"
               data-node-id="${escapeHtml(node.id)}"
               style="left:${Number(node.x || 0)}px;top:${Number(node.y || 0) + TOP_OFFSET}px;">
            <div class="node-head">
              <span class="badge ${statusBadgeClass(isGhost ? 'FALTANTE' : node.status)}">${escapeHtml(
          isGhost ? 'FALTANTE' : node.format || 'DOC'
        )}</span>
              <span class="badge badge-neutral">${escapeHtml((node.status || 'info').toUpperCase())}</span>
            </div>
            <div class="node-type" title="${escapeHtml(node.type)}">${escapeHtml(node.type)}</div>
            <div class="node-subtype" title="${escapeHtml(node.subtype)}">${escapeHtml(node.subtype || '—')}</div>
            <div class="node-folio" title="${escapeHtml(node.folio)}">${escapeHtml(node.folio || 'Sin folio')}</div>
            ${
              metrics.length
                ? `<div class="node-metrics">
                    ${metrics
                      .map(
                        (m) => `
                        <div class="node-metric">
                          <span>${escapeHtml(m.label)}</span>
                          <strong title="${escapeHtml(m.value)}">${escapeHtml(m.value)}</strong>
                        </div>
                      `
                      )
                      .join('')}
                  </div>`
                : ''
            }
            ${
              alertCount > 0
                ? `<div class="node-alert-strip">${alertCount} ${
                    alertCount === 1 ? 'hallazgo normativo' : 'hallazgos normativos'
                  }</div>`
                : ''
            }
          </div>
        `;
      })
      .join('');

    stage.innerHTML = lanesHtml + colHeadersHtml + svgHtml + nodesHtml;
    stage.querySelectorAll('.graph-node').forEach((el) => {
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        selectAndRender(el.getAttribute('data-node-id'));
      });
    });
  }

  function renderInspector() {
    const node = nodes.find((n) => n.id === selectedNodeId);
    if (!node) {
      inspector.innerHTML = `<div class="empty-state"><p>Selecciona un nodo en el grafo.</p></div>`;
      return;
    }

    const isGhost = node.format === 'FALTANTE' && node.status === 'danger';
    const alerts = node.audit?.alertas || [];
    const attrs = Object.entries(node.attributes || {});
    const lineage = node.lineage || {};

    inspector.innerHTML = `
      <div class="panel-header">
        <div>
          <h3 class="panel-title">Inspector Técnico</h3>
          <div class="panel-subtitle mono">${escapeHtml(node.id)}</div>
        </div>
        <span class="badge ${statusBadgeClass(isGhost ? 'FALTANTE' : node.status)}">
          ${escapeHtml(isGhost ? 'OMISIÓN CRÍTICA' : node.format)}
        </span>
      </div>

      <div class="inspector-section">
        <div style="font-size:14.5px;font-weight:700;color:var(--ink-primary);">${escapeHtml(node.type)}</div>
        <div style="font-size:12px;color:var(--ink-muted);margin-top:2px;">${escapeHtml(node.subtype || '—')}</div>
        <div class="mono" style="font-size:12px;color:var(--accent-primary);margin-top:6px;font-weight:600;">
          Folio: ${escapeHtml(node.folio || 'N/A')}
        </div>
        <div style="margin-top:9px;">
          <span class="badge ${statusBadgeClass(node.status)}">${escapeHtml(node.audit?.estado || node.status)}</span>
        </div>
      </div>

      ${
        alerts.length
          ? `<div class="inspector-section">
              <div class="inspector-section-title">Hallazgos y Riesgo Legal (${alerts.length})</div>
              ${alerts
                .map(
                  (a) => `
                  <div class="alert-card">
                    <div class="alert-card-title">[${escapeHtml(a.codigo)}] ${escapeHtml(a.titulo)}</div>
                    <div class="alert-card-desc">${escapeHtml(a.descripcion)}</div>
                    <div class="alert-card-meta">
                      <span>Fundamento: ${escapeHtml(a.infraccion || 'Anexo 22 / LA')}</span>
                      <span>Sanción estimada: ${escapeHtml(a.sancionEstimada || 'N/D')}</span>
                    </div>
                  </div>
                `
                )
                .join('')}
            </div>`
          : `<div class="inspector-section">
              <div class="inspector-section-title">Auditoría Normativa</div>
              <span class="badge badge-ok">Documento conforme · Sin infracciones</span>
            </div>`
      }

      ${
        (node.summaryMetrics || []).length
          ? `<div class="inspector-section">
              <div class="inspector-section-title">Métricas Clave</div>
              <table class="kv-table">
                <tbody>
                  ${node.summaryMetrics
                    .map((m) => `<tr><th>${escapeHtml(m.label)}</th><td>${escapeHtml(m.value)}</td></tr>`)
                    .join('')}
                </tbody>
              </table>
            </div>`
          : ''
      }

      <div class="inspector-section">
        <div class="inspector-section-title">Linaje Digital y Bóveda BLOB</div>
        <table class="kv-table">
          <tbody>
            <tr><th>Archivo origen</th><td>${escapeHtml(lineage.archivoOrigen || '—')}</td></tr>
            <tr><th>Páginas</th><td>${escapeHtml(lineage.paginas || '—')}</td></tr>
            <tr><th>Extractor</th><td>${escapeHtml(lineage.moduloExtractor || '—')}</td></tr>
            <tr><th>Tiempo</th><td>${escapeHtml(lineage.tiempoProcesamiento || '—')}</td></tr>
            <tr>
              <th>SHA-256</th>
              <td>
                <div style="display:flex;align-items:center;gap:6px;">
                  <span>${escapeHtml(lineage.sha256 ? `${lineage.sha256.slice(0, 16)}…` : '—')}</span>
                  ${
                    lineage.sha256
                      ? `<button class="btn btn-secondary btn-xs" id="copy-node-sha" type="button" title="Copiar SHA-256 completo">
                           <span class="btn-icon">${iconSvg('copy')}</span>
                         </button>`
                      : ''
                  }
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      ${
        attrs.length
          ? `<div class="inspector-section">
              <div class="inspector-section-title">Atributos Extraídos (${attrs.length})</div>
              <table class="kv-table">
                <tbody>
                  ${attrs
                    .map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`)
                    .join('')}
                </tbody>
              </table>
            </div>`
          : ''
      }
    `;

    const copyBtn = inspector.querySelector('#copy-node-sha');
    if (copyBtn && lineage.sha256) {
      copyBtn.addEventListener('click', () => {
        navigator.clipboard?.writeText(lineage.sha256);
        onToast?.('Hash SHA-256 copiado al portapapeles.', 'ok');
      });
    }
  }

  function fitGraph() {
    const vw = viewport.clientWidth || 960;
    const vh = viewport.clientHeight || 620;
    const usedMaxX = Math.max(1480, ...nodes.map((n) => Number(n.x || 0) + NODE_WIDTH + 40));
    const usedMaxY = Math.max(460, ...nodes.map((n) => Number(n.y || 0) + TOP_OFFSET + NODE_APPROX_HEIGHT + 40));
    zoom = Math.max(0.45, Math.min(0.98, Math.min((vw - 32) / usedMaxX, (vh - 24) / usedMaxY)));
    panX = 16;
    panY = 12;
    applyTransform();
  }

  container.querySelectorAll('.quick-jump-node').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-node-id');
      const target = nodes.find((n) => n.id === targetId);
      if (!target) return;
      selectAndRender(targetId);
      const vw = viewport.clientWidth || 800;
      const vh = viewport.clientHeight || 560;
      panX = Math.round(vw / 2 - (Number(target.x || 0) + NODE_WIDTH / 2) * zoom);
      panY = Math.round(vh / 2 - (Number(target.y || 0) + TOP_OFFSET + NODE_APPROX_HEIGHT / 2) * zoom);
      applyTransform();
    });
  });

  container.querySelector('#graph-status-filter').addEventListener('change', (e) => {
    statusFilter = e.target.value;
    state.graphStatusFilter = statusFilter;
    renderStage();
  });

  container.querySelector('#graph-zoom-in').addEventListener('click', () => {
    zoom = Math.min(1.6, +(zoom + 0.12).toFixed(2));
    applyTransform();
  });

  container.querySelector('#graph-zoom-out').addEventListener('click', () => {
    zoom = Math.max(0.35, +(zoom - 0.12).toFixed(2));
    applyTransform();
  });

  container.querySelector('#graph-fit').addEventListener('click', fitGraph);

  let isDragging = false;
  let startX = 0;
  let startY = 0;

  viewport.addEventListener('mousedown', (ev) => {
    if (ev.target.closest('.graph-node')) return;
    isDragging = true;
    startX = ev.clientX - panX;
    startY = ev.clientY - panY;
    viewport.classList.add('dragging');
  });

  window.addEventListener('mousemove', (ev) => {
    if (!isDragging) return;
    panX = ev.clientX - startX;
    panY = ev.clientY - startY;
    applyTransform();
  });

  window.addEventListener('mouseup', () => {
    if (!isDragging) return;
    isDragging = false;
    viewport.classList.remove('dragging');
  });

  viewport.addEventListener(
    'wheel',
    (ev) => {
      ev.preventDefault();
      const delta = ev.deltaY < 0 ? 0.08 : -0.08;
      zoom = Math.max(0.35, Math.min(1.6, +(zoom + delta).toFixed(2)));
      applyTransform();
    },
    { passive: false }
  );

  renderStage();
  renderInspector();
  if (state.graphPanX == null) {
    fitGraph();
  } else {
    applyTransform();
  }
}
