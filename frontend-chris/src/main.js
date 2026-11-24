import {
  analizarExpediente,
  descargarZipOrdenado,
  eliminarExpediente,
  getHealth,
  obtenerExpedienteDetalle,
} from './api.js';
import { renderArithmeticView } from './components/arithmeticView.js';
import { renderAuditLogView } from './components/auditLogView.js';
import { renderCatalogView } from './components/catalogView.js';
import { renderGraphView } from './components/graphView.js';
import { renderHistoryView } from './components/historyView.js';
import { renderHomeView } from './components/homeView.js';
import { renderTelemetryView } from './components/telemetryView.js';
import { renderZipView } from './components/zipView.js';
import {
  escapeHtml,
  formatBytes,
  formatDateTime,
  formatKb,
  formatNumber,
  hydrateIcons,
  iconSvg,
  inferScoreAndSemaforo,
  scoreColor,
  statusBadgeClass,
} from './utils.js';

const THEME_STORAGE_KEY = 'comercio-chris-theme';

const VIEW_META = {
  inicio: {
    title: 'Centro de Control y Cumplimiento Aduanero',
    subtitle: 'Resumen ejecutivo en vivo · Garantías técnicas Anexo 22 RGCE · Acceso rápido a auditorías',
  },
  workspace: {
    title: 'Consola de Auditoría Documental',
    subtitle: 'Ingesta en RAM · Clasificación RandomForest 23 Clases · Conciliación Art. 64/65 LA',
  },
  historial: {
    title: 'Historial de Expedientes (SQLite)',
    subtitle: 'Consulta, filtrado, reapertura de grafos y exportación ZIP desde bóveda BLOB',
  },
  bitacora: {
    title: 'Bitácora de Operaciones (Audit Trail)',
    subtitle: 'Registro persistente de eventos del motor aduanero con tiempos y consumo de RAM',
  },
  catalogo: {
    title: 'Catálogo ML y Taxonomía Normativa',
    subtitle: '23 clases documentales soportadas y mapeo a las 5 carpetas anti-multas',
  },
};

const state = {
  currentView: 'inicio',
  activeSubtab: 'grafo',
  showUploadPanel: true,
  stagedFiles: [],
  isAnalyzing: false,
  health: null,
  activeGraph: null,
  activeHallazgosDb: null,
  selectedNodeId: null,
  graphStatusFilter: 'all',
  graphZoom: 0.86,
  graphPanX: null,
  graphPanY: null,
  historyFilters: { q: '', semaforo: '', cve_pedimento: '', limit: 50, offset: 0 },
  bitacoraFilters: { modulo: '', nivel: '', expediente_id: '', limit: 120 },
  catalogCache: null,
};

const mainContent = document.getElementById('main-content');
const toastContainer = document.getElementById('toast-container');
const modalRoot = document.getElementById('modal-root');

function showToast(message, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.innerHTML = `<span>${escapeHtml(message)}</span>`;
  toastContainer.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function getTheme() {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function syncThemeToggleUi() {
  const theme = getTheme();
  const pairs = [
    ['theme-toggle-icon', 'theme-toggle-label'],
    ['cover-theme-icon', 'cover-theme-label'],
  ];
  for (const [iconId, labelId] of pairs) {
    const iconEl = document.getElementById(iconId);
    const labelEl = document.getElementById(labelId);
    if (!iconEl || !labelEl) continue;
    if (theme === 'dark') {
      iconEl.innerHTML = iconSvg('sun');
      labelEl.textContent = 'Modo Claro';
    } else {
      iconEl.innerHTML = iconSvg('moon');
      labelEl.textContent = 'Modo Oscuro';
    }
  }
}

function showCoverScreen() {
  document.getElementById('cover-screen')?.classList.remove('hidden');
  document.getElementById('app')?.classList.add('hidden');
}

function enterApp(targetView = 'inicio', openUpload = false) {
  document.getElementById('cover-screen')?.classList.add('hidden');
  document.getElementById('app')?.classList.remove('hidden');
  if (openUpload) {
    state.showUploadPanel = true;
  }
  setView(targetView);
}

function toggleTheme() {
  const next = getTheme() === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem(THEME_STORAGE_KEY, next);
  syncThemeToggleUi();
  if (state.currentView === 'workspace' && state.activeGraph) {
    renderWorkspaceView();
  } else if (state.currentView === 'inicio') {
    setView('inicio');
  }
}

function openConfirmModal({ title, body, confirmLabel = 'Confirmar', onConfirm }) {
  modalRoot.classList.remove('hidden');
  modalRoot.innerHTML = `
    <div class="modal-card">
      <div class="modal-header">${escapeHtml(title)}</div>
      <div class="modal-body">${body}</div>
      <div class="modal-footer">
        <button class="btn btn-secondary btn-sm" id="modal-cancel" type="button">Cancelar</button>
        <button class="btn btn-danger-outline btn-sm" id="modal-confirm" type="button">${escapeHtml(
          confirmLabel
        )}</button>
      </div>
    </div>
  `;
  const close = () => {
    modalRoot.classList.add('hidden');
    modalRoot.innerHTML = '';
  };
  modalRoot.querySelector('#modal-cancel').addEventListener('click', close);
  modalRoot.querySelector('#modal-confirm').addEventListener('click', async () => {
    close();
    await onConfirm();
  });
}

async function refreshHealth() {
  const dot = document.getElementById('health-dot');
  const label = document.getElementById('health-status-label');
  const coverDot = document.getElementById('cover-health-dot');
  const coverText = document.getElementById('cover-health-text');
  try {
    const h = await getHealth();
    state.health = h;
    dot.className = 'status-dot dot-ok';
    label.textContent = 'Backend API Activo';
    if (coverDot) coverDot.className = 'status-dot dot-ok';
    if (coverText) {
      coverText.textContent = h.modelo_cargado
        ? `Sistema Activo · ML ${h.clases_soportadas} Clases`
        : 'Sistema Activo · API v1';
    }
    document.getElementById('health-ml').textContent = h.modelo_cargado
      ? `${h.clases_soportadas} clases`
      : 'Fallback';
    document.getElementById('health-blobs').textContent = `${h.database?.total_archivos_binarios ?? 0} BLOBs`;
    document.getElementById('health-version').textContent = `v${h.version}`;
    document.getElementById('health-db-size').textContent = formatKb(h.database?.db_size_kb ?? 0);
    document.getElementById('nav-count-expedientes').textContent = String(h.database?.total_expedientes ?? 0);
    document.getElementById('nav-count-bitacora').textContent = String(h.database?.total_eventos_bitacora ?? 0);

    if (state.currentView === 'workspace' && !state.activeGraph) {
      renderWorkspaceView();
    }
  } catch {
    state.health = null;
    dot.className = 'status-dot dot-danger';
    label.textContent = 'Backend sin conexión';
    if (coverDot) coverDot.className = 'status-dot dot-danger';
    if (coverText) coverText.textContent = 'Backend sin conexión';
    document.getElementById('health-ml').textContent = 'Offline';
  }
}

function updateTopbarPill() {
  const pill = document.getElementById('topbar-active-pill');
  const text = document.getElementById('topbar-active-pedimento');
  if (state.activeGraph) {
    const ped = state.activeGraph.identidad?.numero_pedimento || state.activeGraph.batchName || 'ACTIVO';
    const cve = state.activeGraph.identidad?.cve_pedimento || '';
    text.textContent = cve ? `PED ${ped} · ${cve}` : `PED ${ped}`;
    pill.classList.remove('hidden');
  } else {
    pill.classList.add('hidden');
  }
}

async function handleExportZip(identificador) {
  try {
    showToast('Generando paquete .ZIP anti-multas desde SQLite BLOB...', 'info');
    const filename = await descargarZipOrdenado(identificador);
    showToast(`Descargado: ${filename}`, 'ok');
    refreshHealth();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function handleOpenExpediente(dbId) {
  try {
    showToast(`Cargando expediente #${dbId} desde SQLite...`, 'info');
    const detail = await obtenerExpedienteDetalle(dbId);
    if (!detail.grafo) {
      throw new Error('El expediente guardado no contiene grafo serializado.');
    }
    state.activeGraph = {
      ...detail.grafo,
      expediente_db_id: detail.expediente?.id ?? dbId,
      calculo_aduanal: detail.calculo_aduanal ?? detail.grafo.calculo_aduanal,
    };
    state.activeHallazgosDb = detail.hallazgos || null;
    state.selectedNodeId = null;
    state.graphPanX = null;
    state.showUploadPanel = false;
    state.activeSubtab = 'grafo';
    setView('workspace');
    showToast(`Expediente #${dbId} cargado en la consola.`, 'ok');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function handleDeleteExpediente(dbId, label, onDeleted) {
  openConfirmModal({
    title: `Eliminar expediente #${dbId}`,
    body: `¿Deseas eliminar permanentemente el expediente <strong class="mono">${escapeHtml(
      label
    )}</strong> de SQLite? Esta operación quedará registrada en la bitácora.`,
    confirmLabel: 'Eliminar de SQLite',
    onConfirm: async () => {
      try {
        await eliminarExpediente(dbId);
        if (state.activeGraph?.expediente_db_id === dbId) {
          state.activeGraph = null;
          state.activeHallazgosDb = null;
          state.showUploadPanel = true;
          updateTopbarPill();
        }
        showToast(`Expediente #${dbId} eliminado.`, 'ok');
        await refreshHealth();
        if (onDeleted) await onDeleted();
      } catch (err) {
        showToast(err.message, 'error');
      }
    },
  });
}

async function runAnalysis() {
  if (!state.stagedFiles.length || state.isAnalyzing) return;
  state.isAnalyzing = true;
  renderWorkspaceView();
  try {
    const graph = await analizarExpediente(state.stagedFiles);
    state.activeGraph = graph;
    state.activeHallazgosDb = null;
    state.selectedNodeId = null;
    state.graphPanX = null;
    state.stagedFiles = [];
    state.showUploadPanel = false;
    state.activeSubtab = 'grafo';
    showToast(
      `Auditoría completada · Expediente #${graph.expediente_db_id ?? 'RAM'} persistido en SQLite.`,
      'ok'
    );
    await refreshHealth();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    state.isAnalyzing = false;
    updateTopbarPill();
    renderWorkspaceView();
  }
}

function renderExecutiveHero() {
  const h = state.health;
  const db = h?.database || {};
  return `
    <section class="exec-hero">
      <div class="exec-hero-content">
        <div class="exec-hero-tag">CONSOLA DE AUDITORÍA ADUANERA · ANEXO 22 RGCE</div>
        <h2 class="exec-hero-title">Ingesta Documental Inteligente y Conciliación Art. 64/65 LA</h2>
        <p class="exec-hero-desc">
          Procesa expedientes de Importación y Exportación en memoria, detecta omisiones normativas mediante nodos fantasma y descarga paquetes .ZIP ordenados con binarios originales verificados por SHA-256.
        </p>
      </div>
      <div class="exec-hero-metrics">
        <div class="hero-stat">
          <div class="hero-stat-label">Clasificador ML</div>
          <div class="hero-stat-value">${h?.modelo_cargado ? `${h.clases_soportadas} Clases` : '—'}</div>
          <div class="hero-stat-sub">RandomForest + VUCEM OCR</div>
        </div>
        <div class="hero-stat">
          <div class="hero-stat-label">Expedientes SQLite</div>
          <div class="hero-stat-value">${db.total_expedientes ?? 0}</div>
          <div class="hero-stat-sub">${db.total_documentos ?? 0} documentos auditados</div>
        </div>
        <div class="hero-stat">
          <div class="hero-stat-label">Bóveda BLOB</div>
          <div class="hero-stat-value">${db.total_archivos_binarios ?? 0}</div>
          <div class="hero-stat-sub">${formatKb(db.volumen_binarios_kb ?? 0)} deduplicados</div>
        </div>
        <div class="hero-stat">
          <div class="hero-stat-label">Audit Trail</div>
          <div class="hero-stat-value">${db.total_eventos_bitacora ?? 0}</div>
          <div class="hero-stat-sub">${db.total_hallazgos ?? 0} hallazgos registrados</div>
        </div>
      </div>
    </section>
  `;
}

function renderUploadSection() {
  const stagedHtml = state.stagedFiles.length
    ? `
      <div class="staged-list">
        ${state.stagedFiles
          .map((f, idx) => {
            const ext = (f.name.split('.').pop() || 'FILE').toUpperCase();
            return `
              <div class="staged-item">
                <div class="staged-item-info">
                  <span class="badge badge-info">${escapeHtml(ext)}</span>
                  <span class="staged-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</span>
                </div>
                <div style="display:flex;align-items:center;gap:8px;">
                  <span class="staged-size">${formatBytes(f.size)}</span>
                  <button class="btn btn-secondary btn-xs remove-staged-btn" data-idx="${idx}" type="button">✕</button>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
      <div class="upload-actions">
        <span class="mono" style="font-size:12px;color:var(--ink-muted);">
          ${state.stagedFiles.length} ${state.stagedFiles.length === 1 ? 'archivo listo' : 'archivos listos'} ·
          ${formatBytes(state.stagedFiles.reduce((acc, f) => acc + f.size, 0))}
        </span>
        <div style="display:flex;gap:8px;">
          <button class="btn btn-secondary btn-sm" id="btn-clear-files" type="button">Limpiar</button>
          <button class="btn btn-primary btn-sm" id="btn-run-audit" type="button" ${
            state.isAnalyzing ? 'disabled' : ''
          }>
            <span class="btn-icon">${iconSvg('shield-check')}</span>
            <span>Ejecutar Auditoría Aduanera</span>
          </button>
        </div>
      </div>
    `
    : '';

  return `
    <section class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Ingesta de Expediente Aduanal (RAM + Bóveda SQLite BLOB)</h2>
          <div class="panel-subtitle">
            Sube un archivo .zip (incluso con ZIPs anidados) o archivos individuales para clasificar, auditar Anexo 22 y conciliar contribuciones
          </div>
        </div>
        ${
          state.activeGraph
            ? `<button class="btn btn-secondary btn-xs" id="btn-hide-upload" type="button">Ocultar panel de carga</button>`
            : `<span class="badge badge-gold">PROCESAMIENTO 100% EN RAM</span>`
        }
      </div>
      <div class="panel-body">
        ${
          state.isAnalyzing
            ? `<div class="loading-banner">
                 <div class="spinner"></div>
                 <div>
                   <div style="font-weight:700;font-size:14.5px;">Ejecutando Pipeline de Auditoría Aduanera...</div>
                   <div class="mono" style="font-size:12px;color:#e3ba90;margin-top:3px;">
                     Descompresión RAM → Extracción PDF/XML/M3 → Inferencia RandomForest (23 clases) → Auditoría Anexo 22 → Conciliación IMP/EXP → SQLite BLOB
                   </div>
                 </div>
               </div>`
            : `<div class="upload-layout">
                 <div>
                   <div class="dropzone" id="audit-dropzone" tabindex="0" role="button">
                     <input type="file" id="audit-file-input" multiple class="hidden"
                            accept=".zip,.pdf,.xml,.xlsx,.xls,.m3,.007,.092,.err,.txt" />
                     <div class="dropzone-icon">${iconSvg('upload')}</div>
                     <h3 class="dropzone-title">Arrastra tu expediente aduanal aquí o haz clic para explorar</h3>
                     <p class="dropzone-desc">Deduplicación automática por SHA-256 · Binarios originales preservados bit-a-bit para exportación anti-multas</p>
                     <div class="ext-chips">
                       <span class="ext-chip chip-zip">.ZIP (Anidados)</span>
                       <span class="ext-chip chip-pdf">.PDF (Texto / OCR)</span>
                       <span class="ext-chip chip-xml">.XML (COVE / CFDI)</span>
                       <span class="ext-chip">.XLSX</span>
                       <span class="ext-chip chip-m3">.M3 / .092 / .ERR</span>
                     </div>
                   </div>
                   ${stagedHtml}
                 </div>

                 <div class="pipeline-steps-card">
                   <div class="spec-row">
                     <div class="spec-num">01</div>
                     <div class="spec-content">
                       <strong>Clasificación ML (23 Clases) + Respaldo VUCEM</strong>
                       <span>Pipeline RandomForest + detección inteligente de prefijos oficiales (0170, 0420, 0438, 0192).</span>
                     </div>
                   </div>
                   <div class="spec-row">
                     <div class="spec-num">02</div>
                     <div class="spec-content">
                       <strong>Auditoría Normativa Anexo 22 RGCE</strong>
                       <span>Valida omisiones obligatorias por clave de pedimento (IN, A1, RT, V1, F4, R1) con nodos fantasma.</span>
                     </div>
                   </div>
                   <div class="spec-row">
                     <div class="spec-num">03</div>
                     <div class="spec-content">
                       <strong>Cálculo Aritmético IMP vs EXP + Cotejo Cruzado</strong>
                       <span>Art. 64/65 LA, registros SAAI M3 (501–557), Hoja de Cálculo Art. 59 LA, COVE y CFDI.</span>
                     </div>
                   </div>
                   <div class="spec-row">
                     <div class="spec-num">04</div>
                     <div class="spec-content">
                       <strong>Paquete .ZIP Anti-Multas en 5 Carpetas</strong>
                       <span>Entregable listo para revisión SAT/ANAM con dictamen JSON e índice normativo.</span>
                     </div>
                   </div>
                 </div>
               </div>`
        }
      </div>
    </section>
  `;
}

function renderScoreGaugeSvg(score, semaforo, alertas) {
  const clamped = Math.max(0, Math.min(100, Number(score || 0)));
  const r = 21;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - clamped / 100);
  const stroke = clamped >= 85 ? '#10b981' : clamped >= 60 ? '#f59e0b' : '#ef4444';

  return `
    <div class="score-gauge">
      <div class="score-ring-wrap">
        <svg class="score-ring-svg" width="52" height="52" viewBox="0 0 52 52">
          <circle cx="26" cy="26" r="${r}" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="4.5" />
          <circle cx="26" cy="26" r="${r}" fill="none" stroke="${stroke}" stroke-width="4.5"
                  stroke-linecap="round" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" />
        </svg>
        <div class="score-ring-value">${formatNumber(clamped, 0)}</div>
      </div>
      <div class="score-gauge-meta">
        <span class="score-gauge-label">CUMPLIMIENTO</span>
        <span class="score-gauge-sub">${escapeHtml(semaforo)}</span>
        <span class="mono" style="font-size:10.5px;color:#c8b4cf;">${alertas} ${alertas === 1 ? 'alerta' : 'alertas'}</span>
      </div>
    </div>
  `;
}

function renderWorkspaceView() {
  const parts = [];
  if (!state.activeGraph) {
    parts.push(renderExecutiveHero());
  }
  if (state.showUploadPanel || !state.activeGraph) {
    parts.push(renderUploadSection());
  }

  if (state.activeGraph) {
    const g = state.activeGraph;
    const id = g.identidad || {};
    const calc = g.calculo_aduanal;
    const { score, semaforo, alertas } = inferScoreAndSemaforo(g);
    const exportId = g.expediente_db_id ?? g.batchId;
    const missingCount = (g.nodes || []).filter((n) => n.format === 'FALTANTE' && n.status === 'danger').length;

    parts.push(`
      <section class="identity-banner">
        <div class="identity-top">
          <div>
            <div class="identity-kicker">
              <span class="badge ${statusBadgeClass(semaforo)}">${escapeHtml(semaforo)}</span>
              ${
                calc?.tipoOperacion
                  ? `<span class="badge ${
                      calc.tipoOperacion === 'EXPORTACION_RETORNO' ? 'badge-ok' : 'badge-gold'
                    }">${escapeHtml(calc.tipoOperacion)}</span>`
                  : ''
              }
              ${
                g.expediente_db_id
                  ? `<span class="badge badge-info mono">SQLite #${g.expediente_db_id}</span>`
                  : ''
              }
              <span class="mono" style="font-size:11.5px;color:#d2bdd9;">
                ${escapeHtml(formatDateTime(g.generatedAt))}
              </span>
            </div>
            <h2 class="identity-heading">
              <span class="mono">Pedimento ${escapeHtml(id.numero_pedimento || 'NO_DETECTADO')}</span>
              <span class="identity-batch-sub">· ${escapeHtml(g.batchName || g.batchId)}</span>
            </h2>
          </div>

          <div class="identity-right-cluster">
            ${renderScoreGaugeSvg(score, semaforo, alertas)}
            <button class="btn btn-success btn-sm" id="btn-export-active-zip" type="button" ${
              exportId ? '' : 'disabled'
            }>
              <span class="btn-icon">${iconSvg('download')}</span>
              <span>Exportar .ZIP Anti-Multas</span>
            </button>
          </div>
        </div>

        <div class="identity-meta-grid">
          <div class="id-cell">
            <div class="id-cell-label">Clave Pedimento</div>
            <div class="id-cell-value">${escapeHtml(id.cve_pedimento || '—')}</div>
          </div>
          <div class="id-cell">
            <div class="id-cell-label">Aduana / Patente</div>
            <div class="id-cell-value">${escapeHtml(id.aduana || '—')} / ${escapeHtml(id.patente || '—')}</div>
          </div>
          <div class="id-cell">
            <div class="id-cell-label">RFC Contribuyente</div>
            <div class="id-cell-value">${escapeHtml(id.rfc || '—')}</div>
          </div>
          <div class="id-cell">
            <div class="id-cell-label">Documentos / Omisiones</div>
            <div class="id-cell-value">${(g.nodes || []).length - missingCount} docs · <span style="color:${
      missingCount ? 'var(--danger-ink)' : 'var(--ok-ink)'
    };">${missingCount} faltantes</span></div>
          </div>
          <div class="id-cell">
            <div class="id-cell-label">Fuente Aritmética</div>
            <div class="id-cell-value" style="color:${scoreColor(score)};">${escapeHtml(
      calc?.fuenteDatos || 'NO_DISPONIBLE'
    )}</div>
          </div>
        </div>

        <div class="subtabs-bar" role="tablist">
          <button class="subtab ${state.activeSubtab === 'grafo' ? 'active' : ''}" data-subtab="grafo" type="button">
            <span>Grafo Normativo Anexo 22</span>
            <span class="subtab-pill">${(g.nodes || []).length}</span>
          </button>
          <button class="subtab ${state.activeSubtab === 'calculo' ? 'active' : ''}" data-subtab="calculo" type="button">
            <span>Conciliación Aritmética (IMP/EXP)</span>
            <span class="subtab-pill">${(calc?.validaciones || []).length}</span>
          </button>
          <button class="subtab ${state.activeSubtab === 'zip' ? 'active' : ''}" data-subtab="zip" type="button">
            <span>Estructura .ZIP (5 Carpetas)</span>
            <span class="subtab-pill">${(g.estructura_ordenada || []).length}</span>
          </button>
          <button class="subtab ${state.activeSubtab === 'telemetria' ? 'active' : ''}" data-subtab="telemetria" type="button">
            <span>Hallazgos y Telemetría</span>
            <span class="subtab-pill">${alertas}</span>
          </button>
        </div>
      </section>

      <div id="workspace-subtab-host"></div>
    `);
  }

  mainContent.innerHTML = parts.join('');
  bindUploadEvents();

  if (state.activeGraph) {
    const exportId = state.activeGraph.expediente_db_id ?? state.activeGraph.batchId;
    const expBtn = mainContent.querySelector('#btn-export-active-zip');
    if (expBtn && exportId) {
      expBtn.addEventListener('click', () => handleExportZip(exportId));
    }

    mainContent.querySelectorAll('[data-subtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeSubtab = btn.getAttribute('data-subtab');
        renderWorkspaceView();
      });
    });

    const host = mainContent.querySelector('#workspace-subtab-host');
    if (state.activeSubtab === 'grafo') {
      renderGraphView(host, state.activeGraph, state, showToast);
    } else if (state.activeSubtab === 'calculo') {
      renderArithmeticView(host, state.activeGraph.calculo_aduanal);
    } else if (state.activeSubtab === 'zip') {
      renderZipView(host, state.activeGraph, handleExportZip, showToast);
    } else if (state.activeSubtab === 'telemetria') {
      renderTelemetryView(host, state.activeGraph, state.activeHallazgosDb);
    }
  }
}

function bindUploadEvents() {
  const dropzone = mainContent.querySelector('#audit-dropzone');
  const fileInput = mainContent.querySelector('#audit-file-input');

  const addFiles = (fileList) => {
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;
    state.stagedFiles = [...state.stagedFiles, ...incoming];
    renderWorkspaceView();
  };

  if (dropzone && fileInput) {
    dropzone.addEventListener('click', () => fileInput.click());
    dropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fileInput.click();
      }
    });
    fileInput.addEventListener('change', (e) => addFiles(e.target.files));

    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      addFiles(e.dataTransfer?.files);
    });
  }

  mainContent.querySelectorAll('.remove-staged-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-idx'));
      state.stagedFiles.splice(idx, 1);
      renderWorkspaceView();
    });
  });

  mainContent.querySelector('#btn-clear-files')?.addEventListener('click', () => {
    state.stagedFiles = [];
    renderWorkspaceView();
  });

  mainContent.querySelector('#btn-run-audit')?.addEventListener('click', runAnalysis);

  mainContent.querySelector('#btn-hide-upload')?.addEventListener('click', () => {
    state.showUploadPanel = false;
    renderWorkspaceView();
  });
}

async function setView(viewName) {
  state.currentView = viewName;
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-view') === viewName);
  });
  const meta = VIEW_META[viewName] || VIEW_META.inicio;
  document.getElementById('topbar-title').textContent = meta.title;
  document.getElementById('topbar-subtitle').textContent = meta.subtitle;
  updateTopbarPill();

  if (viewName === 'inicio') {
    await renderHomeView(mainContent, {
      onStartNewAudit: () => {
        state.showUploadPanel = true;
        setView('workspace');
      },
      onQuickAnalyze: (files) => {
        state.stagedFiles = files;
        state.showUploadPanel = true;
        setView('workspace');
        runAnalysis();
      },
      onNavigate: (target) => setView(target),
      onOpenExpediente: handleOpenExpediente,
      onExportZip: handleExportZip,
    });
  } else if (viewName === 'workspace') {
    renderWorkspaceView();
  } else if (viewName === 'historial') {
    await renderHistoryView(mainContent, {
      historyFilters: state.historyFilters,
      onOpenExpediente: handleOpenExpediente,
      onExportZip: handleExportZip,
      onDeleteExpediente: handleDeleteExpediente,
    });
  } else if (viewName === 'bitacora') {
    await renderAuditLogView(mainContent, state);
  } else if (viewName === 'catalogo') {
    await renderCatalogView(mainContent, state);
  }
}

function init() {
  hydrateIcons(document);
  syncThemeToggleUi();

  document.getElementById('btn-cover-enter')?.addEventListener('click', () => enterApp('inicio'));
  document.getElementById('btn-cover-upload')?.addEventListener('click', () => enterApp('workspace', true));
  document.getElementById('cover-theme-toggle')?.addEventListener('click', toggleTheme);
  document.getElementById('btn-show-cover')?.addEventListener('click', showCoverScreen);

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => setView(btn.getAttribute('data-view')));
  });

  document.getElementById('sidebar-brand-home')?.addEventListener('click', () => setView('inicio'));
  document.getElementById('btn-theme-toggle')?.addEventListener('click', toggleTheme);

  document.getElementById('btn-refresh-global').addEventListener('click', async () => {
    await refreshHealth();
    await setView(state.currentView);
    showToast('Estado sincronizado con el backend.', 'info');
  });

  document.getElementById('btn-new-audit').addEventListener('click', () => {
    state.showUploadPanel = true;
    setView('workspace');
  });

  refreshHealth();
  showCoverScreen();
}

init();
