import { consultarBitacora, getHealth, listarExpedientes } from '../api.js';
import {
  escapeHtml,
  formatDateTime,
  formatKb,
  formatNumber,
  iconSvg,
  scoreColor,
  statusBadgeClass,
} from '../utils.js';

function renderSchematicPreviewSvg() {
  return `
    <div class="hero-schematic-box">
      <svg class="hero-schematic-svg" viewBox="0 0 430 164" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Esquema del Grafo de Auditoría Anexo 22 en 4 columnas">
        <!-- Column Guides -->
        <rect x="6" y="6" width="94" height="152" rx="6" fill="rgba(255,255,255,0.03)" stroke="rgba(148,163,184,0.14)" />
        <rect x="114" y="6" width="94" height="152" rx="6" fill="rgba(255,255,255,0.03)" stroke="rgba(148,163,184,0.14)" />
        <rect x="222" y="6" width="94" height="152" rx="6" fill="rgba(255,255,255,0.03)" stroke="rgba(148,163,184,0.14)" />
        <rect x="330" y="6" width="94" height="152" rx="6" fill="rgba(255,255,255,0.03)" stroke="rgba(148,163,184,0.14)" />

        <text x="53" y="21" text-anchor="middle" fill="#c9b2a0" font-family="IBM Plex Mono, monospace" font-size="8.5" font-weight="600">01 · VUCEM</text>
        <text x="161" y="21" text-anchor="middle" fill="#c9b2a0" font-family="IBM Plex Mono, monospace" font-size="8.5" font-weight="600">02 · SAAI M3</text>
        <text x="269" y="21" text-anchor="middle" fill="#c9b2a0" font-family="IBM Plex Mono, monospace" font-size="8.5" font-weight="600">03 · COMERCIAL</text>
        <text x="377" y="21" text-anchor="middle" fill="#c9b2a0" font-family="IBM Plex Mono, monospace" font-size="8.5" font-weight="600">04 · ART. 59</text>

        <!-- Connectors -->
        <path d="M 92 66 C 106 66, 108 72, 122 72" stroke="#d19a66" stroke-width="1.6" />
        <path d="M 92 120 C 106 120, 108 86, 122 86" stroke="#34d399" stroke-width="1.5" />
        <path d="M 200 72 C 214 72, 216 62, 230 62" stroke="#d19a66" stroke-width="1.6" />
        <path d="M 200 84 C 214 84, 216 118, 230 118" stroke="#f87171" stroke-width="1.6" stroke-dasharray="4 3" />
        <path d="M 308 62 C 322 62, 324 68, 338 68" stroke="#34d399" stroke-width="1.6" />
        <path d="M 308 118 C 322 118, 324 120, 338 120" stroke="#c98fb2" stroke-width="1.5" />

        <!-- Col 1 Nodes -->
        <rect x="14" y="48" width="78" height="34" rx="5" fill="#261914" stroke="#34d399" stroke-width="1.2" />
        <text x="21" y="62" fill="#f8f2ec" font-family="IBM Plex Sans, sans-serif" font-size="8.5" font-weight="700">COVE XML</text>
        <text x="21" y="74" fill="#34d399" font-family="IBM Plex Mono, monospace" font-size="7.5">OK · 99.2%</text>

        <rect x="14" y="102" width="78" height="34" rx="5" fill="#261914" stroke="#c98fb2" stroke-width="1.2" />
        <text x="21" y="116" fill="#f8f2ec" font-family="IBM Plex Sans, sans-serif" font-size="8.5" font-weight="700">eDocument</text>
        <text x="21" y="128" fill="#dfb0cc" font-family="IBM Plex Mono, monospace" font-size="7.5">VUCEM 0170</text>

        <!-- Col 2 Central Pedimento Node -->
        <rect x="122" y="54" width="78" height="48" rx="6" fill="#3b231b" stroke="#d9ab76" stroke-width="1.5" />
        <text x="129" y="70" fill="#f1d6b3" font-family="IBM Plex Mono, monospace" font-size="7.5" font-weight="600">NODO RAÍZ</text>
        <text x="129" y="83" fill="#ffffff" font-family="IBM Plex Sans, sans-serif" font-size="9" font-weight="700">Pedimento</text>
        <text x="129" y="95" fill="#dec8b8" font-family="IBM Plex Mono, monospace" font-size="7.5">SAAI M3 · A1</text>

        <!-- Col 3 Nodes (incl. Ghost Node preview) -->
        <rect x="230" y="44" width="78" height="34" rx="5" fill="#261914" stroke="#34d399" stroke-width="1.2" />
        <text x="237" y="58" fill="#f8f2ec" font-family="IBM Plex Sans, sans-serif" font-size="8.5" font-weight="700">Factura / CFDI</text>
        <text x="237" y="70" fill="#34d399" font-family="IBM Plex Mono, monospace" font-size="7.5">CUADRE 100%</text>

        <rect x="230" y="100" width="78" height="36" rx="5" fill="rgba(185,28,28,0.22)" stroke="#f87171" stroke-width="1.3" stroke-dasharray="4 3" />
        <text x="237" y="114" fill="#fca5a5" font-family="IBM Plex Mono, monospace" font-size="7.5" font-weight="700">FALTANTE</text>
        <text x="237" y="126" fill="#fecaca" font-family="IBM Plex Sans, sans-serif" font-size="8">Nodo Fantasma</text>

        <!-- Col 4 Nodes -->
        <rect x="338" y="48" width="78" height="36" rx="5" fill="#261914" stroke="#34d399" stroke-width="1.2" />
        <text x="345" y="62" fill="#f8f2ec" font-family="IBM Plex Sans, sans-serif" font-size="8.5" font-weight="700">Hoja Cálculo</text>
        <text x="345" y="74" fill="#34d399" font-family="IBM Plex Mono, monospace" font-size="7.5">ART. 64/65 LA</text>

        <rect x="338" y="102" width="78" height="34" rx="5" fill="#261914" stroke="#d9ab76" stroke-width="1.2" />
        <text x="345" y="116" fill="#f8f2ec" font-family="IBM Plex Sans, sans-serif" font-size="8.5" font-weight="700">Paquete .ZIP</text>
        <text x="345" y="128" fill="#f1d6b3" font-family="IBM Plex Mono, monospace" font-size="7.5">5 CARPETAS</text>
      </svg>
    </div>
  `;
}

function renderLiveDonutSummary(items) {
  const total = items.length;
  const avgScore =
    total > 0 ? items.reduce((acc, it) => acc + Number(it.score_auditoria || 0), 0) / total : 0;

  let ok = 0;
  let warn = 0;
  let danger = 0;
  for (const it of items) {
    const s = String(it.semaforo || '').toUpperCase();
    if (s.includes('APROB') || s.includes('VERDE')) ok += 1;
    else if (s.includes('RECHAZ') || s.includes('ROJO')) danger += 1;
    else warn += 1;
  }

  const r = 44;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - Math.max(0, Math.min(100, avgScore)) / 100);
  const stroke = avgScore >= 85 ? '#34d399' : avgScore >= 60 ? '#fbbf24' : '#f87171';

  const pctOk = total ? Math.round((ok / total) * 100) : 0;
  const pctWarn = total ? Math.round((warn / total) * 100) : 0;
  const pctDanger = total ? Math.round((danger / total) * 100) : 0;

  return `
    <div class="hero-donut-layout">
      <div class="hero-donut-wrap">
        <svg class="score-ring-svg" width="112" height="112" viewBox="0 0 112 112">
          <circle cx="56" cy="56" r="${r}" fill="none" stroke="rgba(255,255,255,0.1)" stroke-width="9" />
          <circle cx="56" cy="56" r="${r}" fill="none" stroke="${stroke}" stroke-width="9"
                  stroke-linecap="round" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" />
        </svg>
        <div class="hero-donut-center">
          <strong>${formatNumber(avgScore, 0)}%</strong>
          <span>SCORE PROM.</span>
        </div>
      </div>

      <div class="hero-semaforo-bars">
        <div class="sem-bar-row">
          <div class="sem-bar-label"><span>Aprobados</span><strong>${ok} (${pctOk}%)</strong></div>
          <div class="sem-bar-track"><div class="sem-bar-fill" style="width:${pctOk}%;background:#34d399;"></div></div>
        </div>
        <div class="sem-bar-row">
          <div class="sem-bar-label"><span>Observados</span><strong>${warn} (${pctWarn}%)</strong></div>
          <div class="sem-bar-track"><div class="sem-bar-fill" style="width:${pctWarn}%;background:#fbbf24;"></div></div>
        </div>
        <div class="sem-bar-row">
          <div class="sem-bar-label"><span>Rechazados</span><strong>${danger} (${pctDanger}%)</strong></div>
          <div class="sem-bar-track"><div class="sem-bar-fill" style="width:${pctDanger}%;background:#f87171;"></div></div>
        </div>
      </div>
    </div>
  `;
}

export async function renderHomeView(container, handlers) {
  container.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:20px;">
      <!-- 1. HERO EJECUTIVO CON VISOR GRÁFICO EN VIVO -->
      <section class="home-hero">
        <div class="home-hero-left">
          <div class="home-seal-row">
            <span class="home-seal">ANEXO 22 RGCE · LEY ADUANERA DE MÉXICO</span>
            <span class="home-live-pill" id="home-live-pill">
              <span class="status-dot dot-ok"></span>
              <span>MOTOR VERIFICADO EN VIVO</span>
            </span>
          </div>
          <h2 class="home-hero-title">
            Auditoría Documental Aduanera y Conciliación Preventiva con Evidencia Verificable
          </h2>
          <p class="home-hero-lead">
            Inspecciona expedientes de Importación y Exportación en memoria antes de una revisión SAT / ANAM.
            Clasificación auditable en 23 clases ML, detección de omisiones con nodos fantasma y exportación .ZIP anti-multas con archivos originales protegidos por SHA-256.
          </p>
          <div class="home-cta-row">
            <button class="btn btn-primary" id="home-cta-audit" type="button">
              <span class="btn-icon">${iconSvg('shield-check')}</span>
              <span>Abrir Consola de Auditoría</span>
            </button>
            <button class="btn btn-hero-ghost" id="home-cta-history" type="button">
              <span class="btn-icon">${iconSvg('database')}</span>
              <span>Historial SQLite</span>
            </button>
            <button class="btn btn-hero-ghost" id="home-cta-catalog" type="button">
              <span class="btn-icon">${iconSvg('layers')}</span>
              <span>Catálogo 23 Clases</span>
            </button>
          </div>
        </div>

        <div class="home-hero-right">
          <div class="hero-visual-card">
            <div class="hero-visual-head">
              <span class="hero-visual-title" id="hero-visual-title">ARQUITECTURA DEL GRAFO EN 4 COLUMNAS</span>
              <span class="badge badge-ok" id="home-api-badge">API v1 ACTIVA</span>
            </div>
            <div id="hero-visual-body">
              ${renderSchematicPreviewSvg()}
            </div>
            <div class="hero-visual-footer" id="hero-visual-footer">
              <div class="hero-mini-stat"><span>Motor ML</span><strong>—</strong></div>
              <div class="hero-mini-stat"><span>Bóveda BLOB</span><strong>—</strong></div>
              <div class="hero-mini-stat"><span>Audit Trail</span><strong>—</strong></div>
            </div>
          </div>
        </div>
      </section>

      <!-- 2. CARGA RÁPIDA EN 1 PASO EMBEBIDA EN EL INICIO -->
      <section class="quick-drop-bar" id="home-quick-drop" tabindex="0" role="button" aria-label="Auditoría rápida: arrastrar o seleccionar archivos">
        <input type="file" id="home-quick-input" multiple class="hidden"
               accept=".zip,.pdf,.xml,.xlsx,.xls,.m3,.007,.092,.err,.txt" />
        <div class="quick-drop-left">
          <div class="quick-drop-icon">${iconSvg('upload')}</div>
          <div>
            <h3 class="quick-drop-title">Auditoría Rápida en 1 Paso — Arrastra aquí tu expediente</h3>
            <p class="quick-drop-sub">
              Suelta un paquete .ZIP (incluso anidado) o archivos sueltos y el motor iniciará clasificación, grafo y cálculo automáticamente.
            </p>
          </div>
        </div>
        <div class="quick-drop-right">
          <div class="ext-chips">
            <span class="ext-chip chip-zip">.ZIP</span>
            <span class="ext-chip chip-pdf">.PDF</span>
            <span class="ext-chip chip-xml">.XML</span>
            <span class="ext-chip">.XLSX</span>
            <span class="ext-chip chip-m3">.M3</span>
          </div>
          <button class="btn btn-primary btn-sm" id="home-quick-btn" type="button">
            <span>Seleccionar Archivos</span>
          </button>
        </div>
      </section>

      <!-- 3. LÍNEA DE TIEMPO UNIFICADA (CONFIANZA + METODOLOGÍA EN 4 ETAPAS) -->
      <section class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Arquitectura de Confianza y Flujo Normativo</h3>
            <div class="panel-subtitle">Cada etapa garantiza trazabilidad, fundamento legal vigente e integridad criptográfica de tus documentos</div>
          </div>
          <span class="badge badge-gold">ESTÁNDAR ANTI-MULTAS · SAT / ANAM</span>
        </div>
        <div class="panel-body">
          <div class="unified-timeline">
            <article class="timeline-card">
              <div class="timeline-head">
                <div class="timeline-medal">${iconSvg('lock')}</div>
                <span class="timeline-step-badge">ETAPA 01</span>
              </div>
              <h4>Ingesta RAM y Firma SHA-256</h4>
              <p>Descomprime .ZIP anidados en memoria, deduplica por hash y resguarda los binarios originales bit-a-bit en SQLite BLOB.</p>
              <div class="timeline-cert">EVIDENCIA INTACTA · SHA-256</div>
            </article>

            <article class="timeline-card">
              <div class="timeline-head">
                <div class="timeline-medal">${iconSvg('cpu')}</div>
                <span class="timeline-step-badge">ETAPA 02</span>
              </div>
              <h4>Clasificación ML Auditable</h4>
              <p>Modelo RandomForest de 23 clases con confianza porcentual y respaldo por prefijos VUCEM (0170, 0420, 0438) para escaneados.</p>
              <div class="timeline-cert">23 CLASES · FALLBACK VUCEM</div>
            </article>

            <article class="timeline-card">
              <div class="timeline-head">
                <div class="timeline-medal">${iconSvg('scale')}</div>
                <span class="timeline-step-badge">ETAPA 03</span>
              </div>
              <h4>Grafo Anexo 22 y Cálculo IMP/EXP</h4>
              <p>Detecta omisiones con nodos fantasma y concilia Art. 64/65 LA, registros SAAI M3, COVE, Art. 59 LA y CFDI.</p>
              <div class="timeline-cert">ANEXO 22 · ART. 36-A / 59 / 65 LA</div>
            </article>

            <article class="timeline-card">
              <div class="timeline-head">
                <div class="timeline-medal">${iconSvg('activity')}</div>
                <span class="timeline-step-badge">ETAPA 04</span>
              </div>
              <h4>Paquete .ZIP y Audit Trail</h4>
              <p>Organiza en 5 carpetas normativas con dictamen JSON e índice TXT, asentando tiempos y RAM en la bitácora persistente.</p>
              <div class="timeline-cert">5 CARPETAS .ZIP · AUDIT TRAIL</div>
            </article>
          </div>
        </div>
      </section>

      <!-- 4. ACTIVIDAD REAL EN VIVO (EXPEDIENTES RECIENTES + BITÁCORA) -->
      <section class="home-two-col">
        <div class="panel">
          <div class="panel-header">
            <div>
              <h3 class="panel-title">Expedientes Auditados Recientemente</h3>
              <div class="panel-subtitle">Reabre grafos o descarga su .ZIP anti-multas directo desde SQLite</div>
            </div>
            <button class="btn btn-secondary btn-xs" id="home-view-all-history" type="button">Ver historial completo</button>
          </div>
          <div class="table-wrap" id="home-recent-expedientes">
            <div class="empty-state"><p>Consultando expedientes recientes...</p></div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <div>
              <h3 class="panel-title">Actividad Certificada (Audit Trail)</h3>
              <div class="panel-subtitle">Últimos eventos registrados por el motor aduanero</div>
            </div>
            <button class="btn btn-secondary btn-xs" id="home-view-all-bitacora" type="button">Abrir bitácora</button>
          </div>
          <div id="home-recent-bitacora">
            <div class="empty-state"><p>Consultando bitácora...</p></div>
          </div>
        </div>
      </section>

      <!-- 5. SELLO TÉCNICO DE INTEGRIDAD -->
      <footer class="integrity-footer">
        <div class="integrity-footer-items">
          <span><strong style="color:var(--ok-ink);">●</strong> Motor Backend FastAPI v2.0</span>
          <span>·</span>
          <span>SQLite3 WAL + Bóveda BLOB</span>
          <span>·</span>
          <span>RandomForest 23 Clases</span>
          <span>·</span>
          <span>Anexo 22 RGCE &amp; Ley Aduanera</span>
        </div>
        <span>Propuesta Corporativa Técnica · rama frontend/chris</span>
      </footer>
    </div>
  `;

  // Navegación principal
  container.querySelector('#home-cta-audit').addEventListener('click', () => handlers.onStartNewAudit());
  container.querySelector('#home-cta-history').addEventListener('click', () => handlers.onNavigate('historial'));
  container.querySelector('#home-cta-catalog').addEventListener('click', () => handlers.onNavigate('catalogo'));
  container.querySelector('#home-view-all-history').addEventListener('click', () => handlers.onNavigate('historial'));
  container.querySelector('#home-view-all-bitacora').addEventListener('click', () => handlers.onNavigate('bitacora'));

  // Quick-Drop en 1 paso
  const quickDrop = container.querySelector('#home-quick-drop');
  const quickInput = container.querySelector('#home-quick-input');
  const quickBtn = container.querySelector('#home-quick-btn');

  const triggerQuick = (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    handlers.onQuickAnalyze(files);
  };

  quickDrop.addEventListener('click', (e) => {
    if (e.target !== quickInput) quickInput.click();
  });
  quickBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    quickInput.click();
  });
  quickDrop.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      quickInput.click();
    }
  });
  quickInput.addEventListener('change', (e) => triggerQuick(e.target.files));
  quickDrop.addEventListener('dragover', (e) => {
    e.preventDefault();
    quickDrop.classList.add('dragover');
  });
  quickDrop.addEventListener('dragleave', () => quickDrop.classList.remove('dragover'));
  quickDrop.addEventListener('drop', (e) => {
    e.preventDefault();
    quickDrop.classList.remove('dragover');
    triggerQuick(e.dataTransfer?.files);
  });

  // Cargar datos en vivo del backend
  const [healthRes, expRes, bitRes] = await Promise.allSettled([
    getHealth(),
    listarExpedientes({ limit: 50, offset: 0 }),
    consultarBitacora({ limit: 5 }),
  ]);

  if (healthRes.status === 'fulfilled') {
    const h = healthRes.value;
    const db = h.database || {};
    container.querySelector('#hero-visual-footer').innerHTML = `
      <div class="hero-mini-stat">
        <span>Motor ML</span>
        <strong>${h.modelo_cargado ? `${h.clases_soportadas} Clases` : 'Fallback'}</strong>
      </div>
      <div class="hero-mini-stat">
        <span>Bóveda BLOB</span>
        <strong>${db.total_archivos_binarios ?? 0} (${formatKb(db.volumen_binarios_kb ?? 0)})</strong>
      </div>
      <div class="hero-mini-stat">
        <span>Audit Trail</span>
        <strong>${db.total_eventos_bitacora ?? 0} eventos</strong>
      </div>
    `;
  } else {
    const pill = container.querySelector('#home-live-pill');
    const badge = container.querySelector('#home-api-badge');
    if (pill) pill.innerHTML = '<span class="status-dot dot-danger"></span><span>BACKEND SIN CONEXIÓN</span>';
    if (badge) {
      badge.className = 'badge badge-danger';
      badge.textContent = 'OFFLINE';
    }
  }

  const expHost = container.querySelector('#home-recent-expedientes');
  if (expRes.status === 'fulfilled') {
    const allItems = expRes.value.items || [];
    const recentItems = allItems.slice(0, 5);

    // Si hay expedientes en SQLite, actualizar el visor del Hero al Donut de Cumplimiento en Vivo
    if (allItems.length > 0) {
      container.querySelector('#hero-visual-title').textContent = `CUMPLIMIENTO GLOBAL (${allItems.length} EXPEDIENTES)`;
      container.querySelector('#hero-visual-body').innerHTML = renderLiveDonutSummary(allItems);
    }

    if (!recentItems.length) {
      expHost.innerHTML = `
        <div class="empty-state">
          <h3>Base de datos limpia y lista</h3>
          <p style="margin-bottom:14px;">Arrastra tu primer expediente .ZIP en la barra de Auditoría Rápida de arriba para ver aquí tus resultados y estadísticas en vivo.</p>
          <button class="btn btn-primary btn-sm" id="home-empty-upload" type="button">
            <span class="btn-icon">${iconSvg('upload')}</span>
            <span>Subir primer expediente</span>
          </button>
        </div>
      `;
      expHost.querySelector('#home-empty-upload')?.addEventListener('click', () => quickInput.click());
    } else {
      expHost.innerHTML = `
        <table class="data-table">
          <thead>
            <tr>
              <th>Pedimento</th>
              <th>Clave</th>
              <th>Score / Semáforo</th>
              <th class="text-right">Acciones</th>
            </tr>
          </thead>
          <tbody>
            ${recentItems
              .map(
                (item) => `
                <tr>
                  <td>
                    <div class="mono" style="font-weight:700;color:var(--ink-primary);">${escapeHtml(
                      item.numero_pedimento || `#${item.id}`
                    )}</div>
                    <div style="font-size:11px;color:var(--ink-muted);max-width:210px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(
                      item.zip_raiz
                    )}</div>
                  </td>
                  <td><span class="badge badge-navy">${escapeHtml(item.cve_pedimento || '—')}</span></td>
                  <td>
                    <span class="mono" style="font-weight:700;color:${scoreColor(item.score_auditoria)};margin-right:6px;">${formatNumber(
                  item.score_auditoria,
                  0
                )}%</span>
                    <span class="badge ${statusBadgeClass(item.semaforo)}">${escapeHtml(item.semaforo)}</span>
                  </td>
                  <td class="text-right">
                    <div style="display:inline-flex;gap:6px;">
                      <button class="btn btn-primary btn-xs home-open-exp" data-id="${item.id}" type="button">Abrir</button>
                      <button class="btn btn-secondary btn-xs home-zip-exp" data-id="${item.id}" type="button" title="Descargar ZIP">
                        <span class="btn-icon">${iconSvg('download')}</span>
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
      expHost.querySelectorAll('.home-open-exp').forEach((b) =>
        b.addEventListener('click', () => handlers.onOpenExpediente(Number(b.getAttribute('data-id'))))
      );
      expHost.querySelectorAll('.home-zip-exp').forEach((b) =>
        b.addEventListener('click', () => handlers.onExportZip(Number(b.getAttribute('data-id'))))
      );
    }
  } else {
    expHost.innerHTML = `<div class="empty-state"><p>No se pudo consultar el historial SQLite.</p></div>`;
  }

  const bitHost = container.querySelector('#home-recent-bitacora');
  if (bitRes.status === 'fulfilled') {
    const eventos = bitRes.value.eventos || [];
    if (!eventos.length) {
      bitHost.innerHTML = `<div class="empty-state"><p>Sin eventos registrados en bitácora.</p></div>`;
    } else {
      bitHost.innerHTML = `
        <div class="activity-list">
          ${eventos
            .map(
              (ev) => `
              <div class="activity-row">
                <div style="min-width:0;">
                  <div style="display:flex;align-items:center;gap:7px;margin-bottom:3px;flex-wrap:wrap;">
                    <span class="badge ${statusBadgeClass(ev.nivel)}">${escapeHtml((ev.nivel || 'info').toUpperCase())}</span>
                    <span class="mono" style="font-size:11px;font-weight:600;color:var(--ink-secondary);">${escapeHtml(
                      ev.modulo
                    )}</span>
                  </div>
                  <div style="font-size:12.5px;color:var(--ink-primary);">${escapeHtml(ev.accion)}</div>
                </div>
                <div class="mono" style="font-size:10.5px;color:var(--ink-muted);white-space:nowrap;text-align:right;">
                  <div>${escapeHtml(formatDateTime(ev.timestamp))}</div>
                  <div>${formatNumber(ev.ram_mb, 1)} MB</div>
                </div>
              </div>
            `
            )
            .join('')}
        </div>
      `;
    }
  } else {
    bitHost.innerHTML = `<div class="empty-state"><p>No se pudo consultar la bitácora.</p></div>`;
  }
}
