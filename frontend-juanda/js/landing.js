/**
 * ============================================================================
 * LANDING, OPERATOR REGISTRATION, SIDEBAR & 6-STEP GUIDED WORKFLOW — COMOD
 * 3 Stages: 1. Inicio (Público) -> 2. Registro de Operador -> 3. Sistema (6 Pasos)
 * ============================================================================
 */

const PROFILE_STORAGE_KEY = 'comod_user_profile';
const SESSION_ACTIVE_KEY = 'comod_session_active';
const SIDEBAR_COLLAPSED_KEY = 'comod_sidebar_collapsed';
const WORKFLOW_STATE_KEY = 'comod_workflow_state';
const PUBLIC_ROUTES = new Set(['inicio', 'login']);

const WORKFLOW_STEPS = [
  {
    step: 1,
    id: 'buzon',
    shortLabel: 'Carga',
    title: 'Carga e Ingesta de Expediente',
    desc: 'Sube tu carpeta o paquete .ZIP (o restaura uno guardado) para clasificar documentos con IA y abrir cada archivo individualmente.'
  },
  {
    step: 2,
    id: 'cove',
    shortLabel: 'COVE',
    title: 'Generador COVE VUCEM',
    desc: 'Revisa o completa los datos fiscales, fechas y mercancías extraídas del expediente para descargar tu comprobante COVE en PDF o XML.'
  },
  {
    step: 3,
    id: 'comparator',
    shortLabel: 'Auditoría SAT',
    title: 'Auditoría y Cotejo SAT (3-Vías)',
    desc: 'Valida el cruce entre Constancia Fiscal (CSF), CFDI y COVE, verifica listas 69-B y genera tu Dictamen Oficial SAT en PDF.'
  },
  {
    step: 4,
    id: 'mve',
    shortLabel: 'MVE E2',
    title: 'Valoración Aduanera (MVE E2)',
    desc: 'Confirma el cálculo del Valor en Aduana (Art. 65 LA), incrementables y soporte documental digital (Art. 81 RLA).'
  },
  {
    step: 5,
    id: 'lineage',
    shortLabel: 'Grafo',
    title: 'Grafo de Trazabilidad Anexo 22',
    desc: 'Inspecciona visualmente la conexión entre tus documentos en 4 columnas e identifica si existe algún faltante normativo.'
  },
  {
    step: 6,
    id: 'resumen',
    shortLabel: 'Resumen',
    title: 'Resumen Ejecutivo (Summary)',
    desc: 'Consulta todo lo que se procesó en el expediente actual y el detalle cronológico de lo que realizaste en cada paso.'
  }
];

const MODULE_DISPLAY_LABELS = {
  inicio: 'Inicio',
  login: 'Registro de Operador',
  buzon: 'Paso 1 · Buzón de Carga',
  cove: 'Paso 2 · Generador COVE',
  comparator: 'Paso 3 · Auditoría SAT',
  mve: 'Paso 4 · MVE E2',
  lineage: 'Paso 5 · Grafo Anexo 22',
  resumen: 'Paso 6 · Resumen Final',
  edoc: 'Herramienta · eDocuments 300 DPI',
  documentacion: 'Consulta · Documentación ML',
  sistemas: 'Consulta · Sistemas SAT/VUCEM',
  movimientos: 'Consulta · Movimientos SQLite',
  soporte: 'Ayuda · Soporte & FAQ'
};

window.PENDING_SYSTEM_ROUTE = window.PENDING_SYSTEM_ROUTE || null;

function _defaultWorkflowState() {
  return {
    sessionStartedAt: new Date().toISOString(),
    currentStepId: 'buzon',
    visitedSteps: {},
    completedSteps: {},
    movementProgress: {},
    userActions: []
  };
}

function loadWorkflowState() {
  try {
    const raw = sessionStorage.getItem(WORKFLOW_STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return {
          sessionStartedAt: parsed.sessionStartedAt || new Date().toISOString(),
          currentStepId: parsed.currentStepId || 'buzon',
          visitedSteps: parsed.visitedSteps || {},
          completedSteps: parsed.completedSteps || {},
          movementProgress: (parsed.movementProgress && typeof parsed.movementProgress === 'object') ? parsed.movementProgress : {},
          userActions: Array.isArray(parsed.userActions) ? parsed.userActions : []
        };
      }
    }
  } catch (e) {}
  return _defaultWorkflowState();
}

window.WORKFLOW_STATE = loadWorkflowState();

function saveWorkflowState() {
  try {
    sessionStorage.setItem(WORKFLOW_STATE_KEY, JSON.stringify(window.WORKFLOW_STATE));
  } catch (e) {}
}

function _wfEsc(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function _getWorkflowStepById(stepId) {
  return WORKFLOW_STEPS.find(s => s.id === stepId) || null;
}

/**
 * Record an action performed by the operator for the Step 6 Summary timeline.
 */
function recordWorkflowAction(stepId, title, detail = '', status = 'ok') {
  if (!window.WORKFLOW_STATE) window.WORKFLOW_STATE = loadWorkflowState();
  const stepMeta = _getWorkflowStepById(stepId);
  const now = new Date();
  const timeStr = now.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  window.WORKFLOW_STATE.userActions.unshift({
    time: timeStr,
    iso: now.toISOString(),
    stepId: stepId || 'sistema',
    stepLabel: stepMeta ? `Paso ${stepMeta.step} · ${stepMeta.shortLabel}` : (MODULE_DISPLAY_LABELS[stepId] || 'Sistema'),
    title: String(title || ''),
    detail: String(detail || ''),
    status
  });
  if (window.WORKFLOW_STATE.userActions.length > 60) {
    window.WORKFLOW_STATE.userActions.length = 60;
  }
  saveWorkflowState();

  const secResumen = document.getElementById('sec-resumen');
  if (secResumen && secResumen.style.display === 'block') {
    renderWorkflowSummaryScreen();
  }
}

/**
 * Mark a workflow step completed with a short outcome description.
 */
function markWorkflowStepCompleted(stepId, summaryText = '') {
  if (!window.WORKFLOW_STATE) window.WORKFLOW_STATE = loadWorkflowState();
  if (!_getWorkflowStepById(stepId)) return;

  window.WORKFLOW_STATE.visitedSteps[stepId] = true;
  window.WORKFLOW_STATE.completedSteps[stepId] = summaryText || 'Completado';
  saveWorkflowState();

  const body = document.body;
  if (body && body.classList.contains('workspace-mode')) {
    const activeSec = (WORKFLOW_STEPS.find(s => {
      const el = document.getElementById(`sec-${s.id}`);
      return el && el.style.display === 'block';
    }) || {}).id || window.WORKFLOW_STATE.currentStepId;
    renderWorkflowBar(activeSec);
  }
}

function markMovementStepProgress(movementId, stepId, text = '') {
  if (!movementId || !stepId) return;
  if (!window.WORKFLOW_STATE) window.WORKFLOW_STATE = loadWorkflowState();
  if (!window.WORKFLOW_STATE.movementProgress || typeof window.WORKFLOW_STATE.movementProgress !== 'object') {
    window.WORKFLOW_STATE.movementProgress = {};
  }
  if (!window.WORKFLOW_STATE.movementProgress[movementId]) {
    window.WORKFLOW_STATE.movementProgress[movementId] = {};
  }
  window.WORKFLOW_STATE.movementProgress[movementId][stepId] = text || 'Completado';
  saveWorkflowState();

  const secResumen = document.getElementById('sec-resumen');
  if (secResumen && secResumen.style.display === 'block') {
    renderWorkflowSummaryScreen();
  }
}

/**
 * Reset per-expediente step completion when starting a clean capture.
 */
function resetWorkflowExpedienteProgress() {
  if (!window.WORKFLOW_STATE) window.WORKFLOW_STATE = loadWorkflowState();
  window.WORKFLOW_STATE.completedSteps = {};
  window.WORKFLOW_STATE.movementProgress = {};
  window.WORKFLOW_STATE.visitedSteps = { buzon: true };
  window.WORKFLOW_STATE.currentStepId = 'buzon';
  saveWorkflowState();
  recordWorkflowAction('buzon', 'Inició una captura limpia para nuevo expediente', 'Formularios y datos previos en blanco');
  if (document.body && document.body.classList.contains('workspace-mode')) {
    renderWorkflowBar('buzon');
  }
}

/**
 * Render the top 6-step workflow progress bar and bottom step footer.
 */
function renderWorkflowBar(activeSectionId) {
  const stepObj = _getWorkflowStepById(activeSectionId);
  const activeStepIdx = stepObj ? WORKFLOW_STEPS.findIndex(s => s.id === stepObj.id) : -1;
  const completedCount = WORKFLOW_STEPS.filter(s => Boolean(window.WORKFLOW_STATE.completedSteps[s.id])).length;
  const pct = Math.round((completedCount / WORKFLOW_STEPS.length) * 100);

  const pillsContainer = document.getElementById('wf-stepper-pills');
  const progressBadge = document.getElementById('wf-progress-badge');
  const curBadge = document.getElementById('wf-current-step-badge');
  const curTitle = document.getElementById('wf-current-title');
  const curDesc = document.getElementById('wf-current-desc');
  const btnPrev = document.getElementById('wf-btn-prev');
  const btnNext = document.getElementById('wf-btn-next');
  const btnReturn = document.getElementById('wf-btn-return');

  const fHint = document.getElementById('wf-footer-hint');
  const fPrev = document.getElementById('wf-footer-prev');
  const fNext = document.getElementById('wf-footer-next');

  if (pillsContainer) {
    pillsContainer.innerHTML = WORKFLOW_STEPS.map((s) => {
      const isCurrent = stepObj && s.id === stepObj.id;
      const isDone = Boolean(window.WORKFLOW_STATE.completedSteps[s.id]);
      const cls = isCurrent ? 'current' : isDone ? 'completed' : '';
      const icon = isDone && !isCurrent
        ? '<i class="fa-solid fa-check text-[10px]"></i>'
        : `<span class="font-mono font-bold text-[10px]">${s.step}</span>`;
      return `
        <button type="button" onclick="navigate('${s.id}')" class="wf-step-pill ${cls}" title="${_wfEsc(s.title)}">
          ${icon}
          <span>${_wfEsc(s.shortLabel)}</span>
        </button>
      `;
    }).join('');
  }

  if (progressBadge) {
    progressBadge.textContent = stepObj
      ? `Paso ${stepObj.step} de ${WORKFLOW_STEPS.length} · ${completedCount}/6 listos (${pct}%)`
      : `Módulo auxiliar · ${completedCount}/6 pasos listos`;
  }

  if (stepObj) {
    if (curBadge) curBadge.textContent = `Paso ${stepObj.step} de ${WORKFLOW_STEPS.length}`;
    if (curTitle) curTitle.textContent = stepObj.title;
    if (curDesc) curDesc.textContent = stepObj.desc;
    if (btnReturn) btnReturn.classList.add('hidden');

    const prevStep = activeStepIdx > 0 ? WORKFLOW_STEPS[activeStepIdx - 1] : null;
    const nextStep = activeStepIdx < WORKFLOW_STEPS.length - 1 ? WORKFLOW_STEPS[activeStepIdx + 1] : null;

    if (btnPrev) {
      btnPrev.classList.toggle('hidden', !prevStep);
      btnPrev.textContent = prevStep ? `← ${prevStep.shortLabel}` : '← Paso anterior';
    }
    if (btnNext) {
      btnNext.classList.toggle('hidden', !nextStep);
      btnNext.textContent = nextStep ? `Siguiente: ${nextStep.shortLabel} →` : 'Siguiente paso →';
    }
    if (fPrev) {
      fPrev.classList.toggle('hidden', !prevStep);
      fPrev.textContent = prevStep ? `← Anterior: ${prevStep.shortLabel}` : '← Paso anterior';
    }
    if (fNext) {
      fNext.classList.toggle('hidden', !nextStep);
      fNext.textContent = nextStep ? `Siguiente paso (${nextStep.step}/6): ${nextStep.shortLabel} →` : 'Siguiente paso →';
    }
    if (fHint) {
      fHint.textContent = nextStep
        ? `Estás en el Paso ${stepObj.step} de 6 (${stepObj.shortLabel}). Al terminar continúa con "${nextStep.title}".`
        : 'Has llegado al Paso 6 de 6 (Resumen Final). Puedes revisar lo procesado, copiar el reporte o iniciar un nuevo expediente.';
    }
  } else {
    const auxLabel = MODULE_DISPLAY_LABELS[activeSectionId] || 'Módulo de Consulta';
    if (curBadge) curBadge.textContent = 'Consulta / Herramienta';
    if (curTitle) curTitle.textContent = auxLabel;
    if (curDesc) curDesc.textContent = 'Pantalla de apoyo o consulta histórica. Puedes regresar en cualquier momento a tu paso activo del flujo principal.';
    if (btnReturn) btnReturn.classList.remove('hidden');
    if (btnPrev) btnPrev.classList.add('hidden');
    if (btnNext) btnNext.classList.add('hidden');
    if (fPrev) fPrev.classList.add('hidden');
    if (fNext) {
      fNext.classList.remove('hidden');
      const resumeStep = _getWorkflowStepById(window.WORKFLOW_STATE.currentStepId) || WORKFLOW_STEPS[0];
      fNext.textContent = `Regresar al Paso ${resumeStep.step}: ${resumeStep.shortLabel} →`;
    }
    if (fHint) {
      fHint.textContent = 'Esta pantalla es complementaria. Vuelve al flujo guiado para continuar con tus pasos.';
    }
  }

  if (typeof window.renderBarrasContextoMovimiento === 'function') {
    window.renderBarrasContextoMovimiento();
  }
}

function goWorkflowPrev() {
  const curId = window.WORKFLOW_STATE?.currentStepId || 'buzon';
  const idx = WORKFLOW_STEPS.findIndex(s => s.id === curId);
  if (idx > 0 && typeof navigate === 'function') {
    navigate(WORKFLOW_STEPS[idx - 1].id);
  }
}

function goWorkflowNext() {
  const curId = window.WORKFLOW_STATE?.currentStepId || 'buzon';
  const resumeTarget = document.getElementById('sec-' + curId);
  const onAuxScreen = !(resumeTarget && resumeTarget.style.display === 'block');
  if (onAuxScreen && typeof navigate === 'function') {
    navigate(curId);
    return;
  }
  const idx = WORKFLOW_STEPS.findIndex(s => s.id === curId);
  if (idx >= 0 && idx < WORKFLOW_STEPS.length - 1 && typeof navigate === 'function') {
    navigate(WORKFLOW_STEPS[idx + 1].id);
  }
}

function _collectSummarySnapshot() {
  const profile = getSavedOperatorProfile() || { nombre: 'Operador', correo: '—', empresa: '—', rol: 'Operador', credencial: '' };
  const graph = (typeof BACKEND_STATE !== 'undefined' && BACKEND_STATE.currentGraph) ? BACKEND_STATE.currentGraph : null;
  const meta = (typeof BACKEND_STATE !== 'undefined' && BACKEND_STATE.expedienteMeta) ? BACKEND_STATE.expedienteMeta : null;
  const movAnalysis = (typeof BACKEND_STATE !== 'undefined' && BACKEND_STATE.movementAnalysis) ? BACKEND_STATE.movementAnalysis : null;
  const cove = (typeof APP_STATE !== 'undefined' && APP_STATE.cove) ? APP_STATE.cove : {};
  const mve = (typeof APP_STATE !== 'undefined' && APP_STATE.mve) ? APP_STATE.mve : {};

  const id = graph?.identidad || {};
  const calc = graph?.calculo_aduanal || null;
  const estructura = graph?.estructura_ordenada || [];
  const nodes = graph?.nodes || [];
  const alertsCount = nodes.reduce((acc, n) => acc + ((n?.audit?.alertas || []).length), 0);
  const phantomCount = nodes.filter(n => n.format === 'FALTANTE' || n.status === 'danger').length;
  const scoreVal = graph?.metrics?.score_auditoria ?? null;

  const movStats = movAnalysis?.stats || {};
  const movementsList = Array.isArray(movAnalysis?.movements) ? movAnalysis.movements : [];
  const badDocsList = Array.isArray(movAnalysis?.badDocs) ? movAnalysis.badDocs : [];
  const totalFilesEvaluated = movStats.totalFilesEvaluated ?? estructura.length;
  const validDocsCount = movStats.validDocsCount ?? Math.max(0, estructura.length - badDocsList.length);
  const badDocsCount = movStats.badDocsCount ?? badDocsList.length;
  const badDocsPct = movStats.badDocsPct ?? (totalFilesEvaluated > 0 ? Math.round((badDocsCount / totalFilesEvaluated) * 1000) / 10 : 0);
  const totalMovements = movStats.totalMovements ?? (movementsList.length || (estructura.length > 0 ? 1 : 0));
  const movementQualityById = {};
  movementsList.forEach(mov => {
    const q = (typeof window.evaluarCalidadMovimiento === 'function')
      ? window.evaluarCalidadMovimiento(mov, movAnalysis, graph)
      : (mov.quality || null);
    if (q) movementQualityById[mov.id] = q;
  });
  const avgMovementScore = movementsList.length > 0
    ? Math.round(movementsList.reduce((acc, m) => acc + (movementQualityById[m.id]?.score ?? 0), 0) / movementsList.length)
    : 0;

  const folderCounts = {};
  estructura.forEach(d => {
    const f = d.carpeta_normativa || 'Sin carpeta';
    folderCounts[f] = (folderCounts[f] || 0) + 1;
  });

  const valComercialMxn = Number(calc?.valorComercialMxn || ((Number(mve.precioPagado) || 0) + (Number(mve.precioPorPagar) || 0)));
  const valIncrMxn = Number(calc?.totalIncrementablesMxn || ((Number(mve.fletes) || 0) + (Number(mve.seguros) || 0) + (Number(mve.embalajes) || 0) + (Number(mve.otrosIncrementables) || 0)));
  const valAduanaMxn = Number(calc?.valorAduanaMxn || (valComercialMxn + valIncrMxn - (Number(mve.decrementables) || 0)));
  const valFactUsd = Number(calc?.valorFacturasUsd || (cove.mercancias || []).reduce((a, m) => a + (Number(m.valorDolares || m.valorTotal) || 0), 0));

  return {
    profile,
    hasExpediente: Boolean(graph && (estructura.length > 0 || nodes.length > 0)),
    dbId: graph?.expediente_db_id || graph?.batchId || '—',
    batchName: graph?.batchName || 'Sin expediente cargado',
    pedimento: id.numero_pedimento && id.numero_pedimento !== 'SIN_PEDIMENTO' ? id.numero_pedimento : (meta?.m3?.pedimento || '—'),
    patente: id.patente && id.patente !== 'DESC' ? id.patente : (meta?.m3?.patente || cove.patenteAduanal?.[0] || '—'),
    aduana: id.aduana && id.aduana !== 'DESC' ? id.aduana : (meta?.m3?.aduana || '—'),
    clave: id.cve_pedimento && id.cve_pedimento !== 'DESC' ? id.cve_pedimento : (calc?.cvePedimento || meta?.m3?.cvePedimento || '—'),
    rfc: id.rfc && id.rfc !== 'SIN_RFC' ? id.rfc : (cove.emisor?.identificacion || meta?.m3?.rfcMx || '—'),
    totalDocs: estructura.length,
    totalFilesEvaluated,
    totalNodes: nodes.length,
    totalCoves: meta?.coveList?.length || (cove.numeroFacturaOriginal ? 1 : 0),
    facturaActiva: cove.numeroFacturaOriginal || '—',
    fechaExpedicion: cove.fechaExpedicion || meta?.fechaExpedicion || '—',
    alertsCount,
    phantomCount,
    scoreVal,
    totalMovements,
    isMultiMovement: Boolean(movStats.isMultiMovement || totalMovements > 1),
    movements: movementsList,
    movementQualityById,
    avgMovementScore,
    validDocsCount,
    badDocsCount,
    badDocsPct,
    badDocs: badDocsList,
    folderCounts,
    valFactUsd,
    valComercialMxn,
    valIncrMxn,
    valAduanaMxn
  };
}

/**
 * Render the Step 6 Executive Summary screen (#workflow-summary-root).
 */
function renderWorkflowSummaryScreen() {
  const root = document.getElementById('workflow-summary-root');
  if (!root) return;

  const snap = _collectSummarySnapshot();
  const wf = window.WORKFLOW_STATE || _defaultWorkflowState();
  const completedCount = WORKFLOW_STEPS.filter(s => Boolean(wf.completedSteps[s.id])).length;
  const pct = Math.round((completedCount / WORKFLOW_STEPS.length) * 100);
  const fmtUsd = n => Number(n) > 0 ? `USD $${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—';
  const fmtMxn = n => Number(n) > 0 ? `MXN $${Number(n).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—';

  const foldersHtml = Object.keys(snap.folderCounts).length > 0
    ? Object.entries(snap.folderCounts).map(([folder, count]) => `
        <div class="flex items-start justify-between gap-3 py-2 border-b border-slate-100 dark:border-gray-700/60 last:border-0 text-xs">
          <span class="font-mono text-slate-700 dark:text-gray-200 break-all min-w-0">${_wfEsc(folder)}</span>
          <span class="px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-sky-300 font-bold whitespace-nowrap shrink-0">${count} archivo(s)</span>
        </div>
      `).join('')
    : '<p class="text-xs text-slate-500 dark:text-gray-400">Aún no se ha cargado un expediente en esta sesión. Ve al Paso 1 (Buzón) para subir tu carpeta o .ZIP.</p>';

  const ctxMov = (typeof window.obtenerContextoMovimientoActivo === 'function') ? window.obtenerContextoMovimientoActivo() : null;
  const movProgressMap = wf.movementProgress || {};
  const activePedDisplay = ctxMov?.pedimento || snap.pedimento;
  const activeClaveDisplay = ctxMov?.cvePedimento || snap.clave;
  const activeRfcDisplay = ctxMov?.rfc || snap.rfc;
  const activePatenteDisplay = ctxMov?.patente || snap.patente;
  const activeAduanaDisplay = ctxMov?.aduana || snap.aduana;
  const activeMovBadge = ctxMov?.shortLabel
    ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200">${_wfEsc(ctxMov.shortLabel)}</span>`
    : '';

  const _qualityColorClasses = color => {
    if (color === 'emerald') return { badge: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700', bar: 'bg-emerald-500', text: 'text-emerald-700 dark:text-emerald-300' };
    if (color === 'sky') return { badge: 'bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300 border-sky-300 dark:border-sky-700', bar: 'bg-sky-500', text: 'text-sky-700 dark:text-sky-300' };
    if (color === 'amber') return { badge: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border-amber-300 dark:border-amber-700', bar: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-300' };
    return { badge: 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300 border-rose-300 dark:border-rose-700', bar: 'bg-rose-500', text: 'text-rose-700 dark:text-rose-300' };
  };

  const movChipsHtml = snap.movements.length > 0
    ? snap.movements.map(mov => {
        const isMovAct = ctxMov?.movementId === mov.id;
        const mProg = movProgressMap[mov.id] || {};
        const q = snap.movementQualityById?.[mov.id] || mov.quality || null;
        const qStyle = q ? _qualityColorClasses(q.tierColor) : null;
        const progPills = [
          mProg.cove ? `<span class="px-2 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-200 font-semibold text-[10px]">COVE: ${_wfEsc(mProg.cove)}</span>` : '',
          mProg.comparator ? `<span class="px-2 py-0.5 rounded-md bg-teal-100 dark:bg-teal-950/60 text-teal-800 dark:text-teal-200 font-semibold text-[10px]">SAT: ${_wfEsc(mProg.comparator)}</span>` : '',
          mProg.mve ? `<span class="px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 font-semibold text-[10px]">MVE: ${_wfEsc(mProg.mve)}</span>` : ''
        ].filter(Boolean).join('');
        const qualityBlockHtml = q ? `
            <div class="p-3.5 rounded-xl bg-white dark:bg-gray-800/90 border border-slate-200/80 dark:border-gray-700 space-y-2.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-gray-400">Calidad documental del movimiento</span>
                <div class="flex items-center gap-2">
                  <span class="text-base font-extrabold font-mono ${qStyle.text}">${q.score}%</span>
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${qStyle.badge}">${_wfEsc(q.tier)}</span>
                </div>
              </div>
              <div class="w-full h-2.5 rounded-full bg-slate-200 dark:bg-gray-700 overflow-hidden">
                <div class="h-full rounded-full ${qStyle.bar} transition-all duration-300" style="width: ${q.score}%"></div>
              </div>
              ${q.presentPillars.length > 0 ? `
                <div class="flex flex-wrap gap-1.5">
                  ${q.presentPillars.map(p => `<span class="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70 text-[10px] font-semibold">✓ ${_wfEsc(p)}</span>`).join('')}
                </div>
              ` : ''}
              ${q.isComplete ? `
                <div class="p-2.5 rounded-xl bg-emerald-50/90 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[11px] font-semibold text-emerald-800 dark:text-emerald-200">
                  ✓ Alcanzó el 100%: cuenta con todos los documentos base del movimiento y sin alertas críticas.
                </div>
              ` : `
                <div class="p-2.5 rounded-xl bg-amber-50/90 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/80 text-[11px] space-y-1">
                  <div class="font-bold text-amber-900 dark:text-amber-200">¿Qué le falta para dar el 100%? (Falta ${q.missingTotalPct}%):</div>
                  <ul class="space-y-0.5 text-amber-800 dark:text-amber-300">
                    ${q.missingItems.map(item => `<li>• ${_wfEsc(item.label)} <strong class="font-mono">(+${item.points}%)</strong></li>`).join('')}
                  </ul>
                </div>
              `}
            </div>
        ` : '';
        return `
        <div class="p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-gray-900/60 ${isMovAct ? 'border-2 border-blue-500 ring-2 ring-blue-500/15' : 'border border-slate-200 dark:border-gray-700'} flex flex-col justify-between gap-3.5 min-w-0">
          <div class="min-w-0 flex-1 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-sky-300">${_wfEsc(mov.shortLabel)}</span>
                ${isMovAct ? '<span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-600 text-white">Activo</span>' : ''}
              </div>
              <span class="text-xs font-mono font-bold text-slate-600 dark:text-gray-300">${mov.docIndices.length} archivo(s)</span>
            </div>

            ${qualityBlockHtml}

            <div class="px-3 py-2 rounded-xl bg-white dark:bg-gray-800/80 border border-slate-200/80 dark:border-gray-700">
              <span class="block text-[10px] font-bold uppercase tracking-wider text-slate-400">Carpeta .ZIP Nivel 1</span>
              <strong class="block text-xs font-mono text-slate-900 dark:text-white break-words mt-0.5">${_wfEsc(mov.folderName)}</strong>
            </div>

            <div class="grid grid-cols-2 gap-2 text-xs">
              <div class="p-2.5 rounded-xl bg-white dark:bg-gray-800/70 border border-slate-200/70 dark:border-gray-700/70 min-w-0">
                <span class="block text-[10px] uppercase font-bold text-slate-400">Pedimento / Clave</span>
                <strong class="block font-mono text-slate-900 dark:text-white break-words mt-0.5">${_wfEsc(mov.pedimento || '—')} · ${_wfEsc(mov.cvePedimento || '—')}</strong>
              </div>
              <div class="p-2.5 rounded-xl bg-white dark:bg-gray-800/70 border border-slate-200/70 dark:border-gray-700/70 min-w-0">
                <span class="block text-[10px] uppercase font-bold text-slate-400">RFC</span>
                <strong class="block font-mono text-slate-900 dark:text-white break-words mt-0.5">${_wfEsc(mov.rfc || '—')}</strong>
              </div>
              ${mov.dateLabel ? `
                <div class="p-2.5 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200/70 dark:border-sky-800/60 min-w-0">
                  <span class="block text-[10px] uppercase font-bold text-sky-700 dark:text-sky-300">Fechas</span>
                  <strong class="block font-mono text-slate-900 dark:text-white break-words mt-0.5">${_wfEsc(mov.dateLabel)}</strong>
                </div>
              ` : ''}
              ${mov.materialSummary ? `
                <div class="p-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-800/60 min-w-0">
                  <span class="block text-[10px] uppercase font-bold text-amber-700 dark:text-amber-300">Material</span>
                  <strong class="block text-slate-900 dark:text-white break-words mt-0.5">${_wfEsc(mov.materialSummary)}</strong>
                </div>
              ` : ''}
            </div>

            ${progPills ? `<div class="flex flex-wrap gap-1.5 pt-1">${progPills}</div>` : ''}
          </div>
          ${snap.hasExpediente ? `
            <div class="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-200/70 dark:border-gray-700/70">
              <button type="button" onclick="if(typeof trabajarMovimientoEnPaso==='function') trabajarMovimientoEnPaso('${_wfEsc(mov.id)}', 'cove')" class="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold whitespace-nowrap cursor-pointer">
                <i class="fa-solid fa-file-invoice mr-1"></i>COVE
              </button>
              <button type="button" onclick="if(typeof trabajarMovimientoEnPaso==='function') trabajarMovimientoEnPaso('${_wfEsc(mov.id)}', 'comparator')" class="px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold whitespace-nowrap cursor-pointer">
                <i class="fa-solid fa-shield-halved mr-1"></i>SAT
              </button>
              <button type="button" onclick="if(typeof apiDescargarZipOrdenado==='function') apiDescargarZipOrdenado('${_wfEsc(snap.dbId)}', '${_wfEsc(mov.id)}')" class="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold whitespace-nowrap cursor-pointer">
                <i class="fa-solid fa-file-zipper mr-1"></i>.ZIP ${_wfEsc(mov.shortLabel)}
              </button>
            </div>
          ` : ''}
        </div>
      `;
      }).join('')
    : '<p class="text-xs text-slate-500 dark:text-gray-400">Sin movimientos analizados todavía en esta sesión.</p>';

  const badDocsHtml = snap.badDocs.length > 0
    ? `
      <div class="mt-4 p-4 sm:p-5 rounded-2xl border-2 border-rose-500 bg-rose-50/90 dark:bg-rose-950/35 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h4 class="text-sm font-extrabold text-rose-800 dark:text-rose-200 flex items-center gap-2">
            <i class="fa-solid fa-triangle-exclamation text-rose-600 dark:text-rose-400"></i>
            <span>Documentos marcados en rojo (mal o no pertenecen al expediente): ${snap.badDocsCount}</span>
          </h4>
          <span class="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-rose-600 text-white">
            ${snap.badDocsPct}% del lote
          </span>
        </div>
        <div class="space-y-2.5 max-h-80 overflow-y-auto">
          ${snap.badDocs.map(b => {
            const explainText = b.rejectionSummary || (b.reasons || []).map(r => r.text || r).join(' · ');
            const actionText = b.rejectionAction || '';
            return `
            <div class="p-3.5 rounded-xl bg-white/95 dark:bg-gray-900/85 border border-rose-300 dark:border-rose-800 flex flex-col sm:flex-row sm:items-start justify-between gap-3 min-w-0">
              <div class="min-w-0 flex-1 space-y-1.5">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-600 text-white">${_wfEsc(b.badgeLabel || 'NO PERTENECE')}</span>
                  <strong class="text-xs font-mono text-rose-900 dark:text-rose-100 break-all">${_wfEsc(b.archivo_original)}</strong>
                  ${b.detectedDate ? `<span class="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-900/50 text-rose-800 dark:text-rose-200 font-mono text-[10px]">${_wfEsc(b.detectedDate)}</span>` : ''}
                  ${b.materialPreview ? `<span class="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200 text-[10px]">${_wfEsc(b.materialPreview)}</span>` : ''}
                </div>
                <div class="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800/80 text-xs text-rose-900 dark:text-rose-100 leading-relaxed break-words">
                  <strong class="text-rose-700 dark:text-rose-300">¿Por qué no es aceptado?:</strong> ${_wfEsc(explainText)}
                </div>
                ${actionText ? `<p class="text-[11px] text-slate-600 dark:text-gray-300 break-words"><strong>Qué hacer:</strong> ${_wfEsc(actionText)}</p>` : ''}
              </div>
              <div class="flex items-center gap-2 shrink-0">
                ${Number.isInteger(b.docIndex) && b.docIndex >= 0 ? `
                  <button type="button" onclick="if(typeof abrirArchivoExpediente==='function') abrirArchivoExpediente(${b.docIndex})" class="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold whitespace-nowrap cursor-pointer">
                    <i class="fa-solid fa-eye mr-1"></i>Abrir
                  </button>
                ` : `
                  <span class="px-2 py-1 rounded-lg bg-rose-100 dark:bg-rose-900/50 text-rose-800 dark:text-rose-200 text-[10px] font-mono">Solo local (0 KB)</span>
                `}
              </div>
            </div>
          `;
          }).join('')}
        </div>
      </div>
    `
    : '';

  const checklistHtml = WORKFLOW_STEPS.map((s) => {
    const doneTxt = wf.completedSteps[s.id];
    const visited = Boolean(wf.visitedSteps[s.id]);
    const badgeCls = doneTxt
      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
      : visited
      ? 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-sky-300'
      : 'bg-slate-100 text-slate-600 dark:bg-gray-800 dark:text-gray-400';
    const statusLabel = doneTxt ? `Completado · ${doneTxt}` : visited ? 'Revisado en pantalla' : 'Pendiente';

    return `
      <div class="p-4 rounded-2xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0">
        <div class="flex items-start gap-3 min-w-0">
          <span class="w-8 h-8 rounded-xl ${doneTxt ? 'bg-emerald-600 text-white' : 'bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-sky-300'} font-bold text-xs flex items-center justify-center shrink-0">
            ${doneTxt ? '<i class="fa-solid fa-check"></i>' : s.step}
          </span>
          <div class="min-w-0">
            <h4 class="text-sm font-bold text-slate-900 dark:text-white break-words">Paso ${s.step}: ${_wfEsc(s.title)}</h4>
            <p class="text-xs text-slate-500 dark:text-gray-400 break-words mt-0.5">${_wfEsc(statusLabel)}</p>
          </div>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <span class="px-2.5 py-1 rounded-full text-[11px] font-bold ${badgeCls}">${doneTxt ? 'Listo' : visited ? 'Visitado' : 'Pendiente'}</span>
          <button type="button" onclick="navigate('${s.id}')" class="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-gray-700 hover:border-blue-400 text-xs font-semibold text-slate-700 dark:text-gray-200 cursor-pointer whitespace-nowrap">
            Ir al paso
          </button>
        </div>
      </div>
    `;
  }).join('');

  const actionsHtml = wf.userActions.length > 0
    ? wf.userActions.map(act => `
        <div class="p-3.5 rounded-2xl bg-slate-50 dark:bg-gray-900/60 border border-slate-200/70 dark:border-gray-700/70 space-y-1.5 min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <span class="px-2 py-0.5 rounded-md bg-blue-100 dark:bg-blue-950 text-blue-800 dark:text-sky-300 text-[10px] font-bold shrink-0">${_wfEsc(act.stepLabel)}</span>
            <span class="font-mono text-[11px] text-slate-500 dark:text-gray-400 shrink-0">${_wfEsc(act.time)}</span>
          </div>
          <p class="text-xs sm:text-[13px] font-bold text-slate-900 dark:text-white break-words leading-snug">${_wfEsc(act.title)}</p>
          ${act.detail ? `<p class="text-xs text-slate-600 dark:text-gray-300 break-words leading-relaxed">${_wfEsc(act.detail)}</p>` : ''}
        </div>
      `).join('')
    : '<p class="text-xs text-slate-500 dark:text-gray-400">No hay acciones registradas todavía en esta sesión.</p>';

  root.innerHTML = `
    <!-- A. Header Banner -->
    <div class="rounded-3xl bg-gradient-to-r from-[#0f294a] via-[#123766] to-[#1d4ed8] text-white p-7 sm:p-9 shadow-xl">
      <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div class="min-w-0 space-y-2">
          <span class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/15 text-sky-100 text-xs font-bold">
            <i class="fa-solid fa-clipboard-check"></i> Paso 6 de 6 · Resumen Ejecutivo de Operación (Summary)
          </span>
          <h1 class="text-2xl sm:text-3xl font-extrabold tracking-tight break-words">
            Resumen de lo procesado y realizado en sesión
          </h1>
          <p class="text-xs sm:text-sm text-blue-100/90 break-words">
            Operador: <strong>${_wfEsc(snap.profile.nombre)}</strong> · ${_wfEsc(snap.profile.rol || 'Operador')}${snap.profile.empresa ? ` · ${_wfEsc(snap.profile.empresa)}` : ''} · Avance del flujo: <strong>${completedCount}/6 pasos (${pct}%)</strong>
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2.5 shrink-0">
          <button type="button" onclick="copyWorkflowSummaryText()" class="px-4 py-2.5 rounded-xl bg-white text-[#0f294a] hover:bg-blue-50 text-xs sm:text-sm font-bold shadow-sm transition-colors cursor-pointer inline-flex items-center gap-2">
            <i class="fa-regular fa-copy"></i>
            <span>Copiar resumen</span>
          </button>
          <button type="button" onclick="limpiarExpedienteActual(); navigate('buzon');" class="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white text-xs sm:text-sm font-bold shadow-sm transition-colors cursor-pointer inline-flex items-center gap-2">
            <i class="fa-solid fa-plus"></i>
            <span>Nuevo expediente</span>
          </button>
        </div>
      </div>
    </div>

    <!-- A2. Movimientos y Estadísticas Finales de Calidad Documental -->
    <div class="bg-white dark:bg-gray-800 rounded-3xl p-6 sm:p-7 border border-slate-200 dark:border-gray-700 shadow-sm space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200/80 dark:border-gray-700">
        <div>
          <h3 class="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
            <i class="fa-solid fa-layer-group text-blue-600"></i> Estadísticas de Movimientos y Validación Documental
          </h3>
          <p class="text-xs text-slate-500 dark:text-gray-400 mt-0.5">
            Separación automática de movimientos aduanales, conteo de archivos válidos y anomalías marcadas en rojo.
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          ${snap.movements.length > 0 ? `
            <span class="px-3 py-1 rounded-full text-xs font-bold ${snap.avgMovementScore >= 90 ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' : snap.avgMovementScore >= 70 ? 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300' : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'}">
              Calidad promedio: ${snap.avgMovementScore}%
            </span>
          ` : ''}
          ${snap.isMultiMovement ? `
            <span class="px-3 py-1 rounded-full text-xs font-bold bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300">
              Múltiples movimientos detectados (${snap.totalMovements})
            </span>
          ` : ''}
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 text-xs">
        <div class="p-4 rounded-2xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/70">
          <span class="text-sky-700 dark:text-sky-400 uppercase text-[10px] font-bold block">Movimientos separados</span>
          <strong class="text-xl font-extrabold font-mono text-slate-900 dark:text-white mt-1 block">${snap.totalMovements}</strong>
        </div>
        <div class="p-4 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70">
          <span class="text-emerald-700 dark:text-emerald-400 uppercase text-[10px] font-bold block">Documentos válidos</span>
          <strong class="text-xl font-extrabold font-mono text-slate-900 dark:text-white mt-1 block">${snap.validDocsCount} <span class="text-xs font-normal text-slate-500">/ ${snap.totalFilesEvaluated}</span></strong>
        </div>
        <div class="p-4 rounded-2xl ${snap.badDocsCount > 0 ? 'bg-rose-100/90 dark:bg-rose-950/50 border-2 border-rose-500' : 'bg-slate-50 dark:bg-gray-900/60 border border-slate-200 dark:border-gray-700'}">
          <span class="${snap.badDocsCount > 0 ? 'text-rose-700 dark:text-rose-300' : 'text-slate-400'} uppercase text-[10px] font-bold block">En rojo / No pertenecen</span>
          <strong class="text-xl font-extrabold font-mono ${snap.badDocsCount > 0 ? 'text-rose-700 dark:text-rose-300' : 'text-slate-900 dark:text-white'} mt-1 block">${snap.badDocsCount} <span class="text-xs font-bold">(${snap.badDocsPct}%)</span></strong>
        </div>
        <div class="p-4 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70">
          <span class="text-amber-700 dark:text-amber-400 uppercase text-[10px] font-bold block">Faltantes Anexo 22</span>
          <strong class="text-xl font-extrabold font-mono text-slate-900 dark:text-white mt-1 block">${snap.phantomCount}</strong>
        </div>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">${movChipsHtml}</div>
      ${badDocsHtml}
    </div>

    <!-- B. What Was Processed -->
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div class="lg:col-span-7 bg-white dark:bg-gray-800 rounded-3xl p-6 sm:p-7 border border-slate-200 dark:border-gray-700 shadow-sm space-y-5 min-w-0">
        <div class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200/80 dark:border-gray-700">
          <h3 class="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
            <i class="fa-solid fa-box-archive text-blue-600"></i> Lo que se procesó del expediente ${activeMovBadge}
          </h3>
          <span class="px-2.5 py-1 rounded-full text-xs font-bold ${snap.hasExpediente ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' : 'bg-slate-100 text-slate-600'}">
            ${snap.hasExpediente ? `Expediente #${_wfEsc(snap.dbId)}` : 'Sin carga activa'}
          </span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
          <div class="p-4 rounded-2xl bg-slate-50 dark:bg-gray-900/60 border border-slate-200/70 dark:border-gray-700 min-w-0 space-y-1">
            <span class="text-slate-500 dark:text-gray-400 block uppercase text-[10px] font-bold tracking-wider">Pedimento y Clave</span>
            <strong class="text-sm font-mono text-slate-900 dark:text-white break-words block">${_wfEsc(activePedDisplay)} · ${_wfEsc(activeClaveDisplay)}</strong>
          </div>
          <div class="p-4 rounded-2xl bg-slate-50 dark:bg-gray-900/60 border border-slate-200/70 dark:border-gray-700 min-w-0 space-y-1">
            <span class="text-slate-500 dark:text-gray-400 block uppercase text-[10px] font-bold tracking-wider">RFC Contribuyente</span>
            <strong class="text-sm font-mono text-slate-900 dark:text-white break-words block">${_wfEsc(activeRfcDisplay)}</strong>
            <span class="text-[11px] font-mono text-slate-500 dark:text-gray-400 block">Patente ${_wfEsc(activePatenteDisplay)} / Aduana ${_wfEsc(activeAduanaDisplay)}</span>
          </div>
          <div class="p-4 rounded-2xl bg-slate-50 dark:bg-gray-900/60 border border-slate-200/70 dark:border-gray-700 min-w-0 space-y-1">
            <span class="text-slate-500 dark:text-gray-400 block uppercase text-[10px] font-bold tracking-wider">Documentos y COVEs</span>
            <strong class="text-sm font-mono text-slate-900 dark:text-white break-words block">${snap.totalDocs} archivos · ${snap.totalCoves} COVE(s)</strong>
          </div>
          <div class="p-4 rounded-2xl bg-slate-50 dark:bg-gray-900/60 border border-slate-200/70 dark:border-gray-700 min-w-0 space-y-1">
            <span class="text-slate-500 dark:text-gray-400 block uppercase text-[10px] font-bold tracking-wider">Factura Activa</span>
            <strong class="text-sm font-mono text-slate-900 dark:text-white break-words block">${_wfEsc(snap.facturaActiva)}</strong>
            <span class="text-[11px] font-mono text-slate-500 dark:text-gray-400 block">Expedición: ${_wfEsc(snap.fechaExpedicion)}</span>
          </div>
          <div class="p-4 rounded-2xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/70 min-w-0 space-y-1">
            <span class="text-blue-700 dark:text-sky-400 block uppercase text-[10px] font-bold tracking-wider">Valor Facturas (USD)</span>
            <strong class="text-base font-mono text-slate-900 dark:text-white break-words block">${fmtUsd(snap.valFactUsd)}</strong>
          </div>
          <div class="p-4 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800/70 min-w-0 space-y-1">
            <span class="text-indigo-700 dark:text-indigo-300 block uppercase text-[10px] font-bold tracking-wider">Valor en Aduana (MXN)</span>
            <strong class="text-base font-mono text-slate-900 dark:text-white break-words block">${fmtMxn(snap.valAduanaMxn)}</strong>
          </div>
        </div>

        <div class="p-4 rounded-2xl bg-slate-50 dark:bg-gray-900/60 border border-slate-200/70 dark:border-gray-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <span class="text-slate-700 dark:text-gray-200">
            Diagnóstico normativo: <strong>${snap.scoreVal !== null ? `Score ${snap.scoreVal}/100` : 'Sin auditar'}</strong> · ${snap.alertsCount} alerta(s) · ${snap.phantomCount} faltante(s)
          </span>
          <span class="font-mono text-xs text-slate-600 dark:text-gray-300 break-words">${_wfEsc(snap.batchName)}</span>
        </div>
      </div>

      <div class="lg:col-span-5 bg-white dark:bg-gray-800 rounded-3xl p-6 sm:p-7 border border-slate-200 dark:border-gray-700 shadow-sm space-y-4 min-w-0">
        <div class="pb-3 border-b border-slate-200/80 dark:border-gray-700">
          <h3 class="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
            <i class="fa-solid fa-folder-tree text-amber-500"></i> Carpetas normativas clasificadas
          </h3>
          <p class="text-xs text-slate-500 dark:text-gray-400 mt-0.5">Distribución de archivos en las 5 carpetas del estándar COMOD.</p>
        </div>
        <div class="space-y-1">${foldersHtml}</div>

        <div class="pt-3 border-t border-slate-200/80 dark:border-gray-700 grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button type="button" onclick="if(typeof downloadCovePdf==='function') downloadCovePdf()" class="px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer">
            <i class="fa-solid fa-file-pdf mr-1"></i> COVE PDF${ctxMov?.isMultiMovement ? ` (${_wfEsc(ctxMov.shortLabel)})` : ''}
          </button>
          <button type="button" onclick="if(typeof exportSatAuditReport==='function') exportSatAuditReport()" class="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer">
            <i class="fa-solid fa-shield-halved mr-1"></i> Dictamen SAT PDF${ctxMov?.isMultiMovement ? ` (${_wfEsc(ctxMov.shortLabel)})` : ''}
          </button>
          ${snap.hasExpediente ? `
            <button type="button" onclick="if(typeof apiDescargarZipOrdenado==='function') apiDescargarZipOrdenado('${_wfEsc(snap.dbId)}')" class="sm:col-span-2 px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold cursor-pointer">
              <i class="fa-solid fa-file-zipper mr-1"></i> Descargar .ZIP por Movimientos
            </button>
          ` : ''}
        </div>
      </div>
    </div>

    <!-- C. Checklist de los 6 Pasos -->
    <div class="bg-white dark:bg-gray-800 rounded-3xl p-6 sm:p-7 border border-slate-200 dark:border-gray-700 shadow-sm space-y-4">
      <div>
        <h3 class="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
          <i class="fa-solid fa-list-check text-emerald-600"></i> Estado de cada paso del flujo guiado
        </h3>
        <p class="text-xs text-slate-500 dark:text-gray-400 mt-0.5">Verifica lo que ya completaste y regresa con un clic a cualquier pantalla si deseas ajustar algo.</p>
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">${checklistHtml}</div>
    </div>

    <!-- D. Lo que realizó el usuario en esta sesión -->
    <div class="bg-white dark:bg-gray-800 rounded-3xl p-6 sm:p-7 border border-slate-200 dark:border-gray-700 shadow-sm space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/80 dark:border-gray-700">
        <div>
          <h3 class="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
            <i class="fa-solid fa-clock-rotate-left text-blue-600"></i> Lo que realizaste en esta sesión (${wf.userActions.length} acciones)
          </h3>
          <p class="text-xs text-slate-500 dark:text-gray-400 mt-0.5">Registro cronológico en lenguaje claro de tus movimientos dentro del sistema.</p>
        </div>
      </div>
      <div class="space-y-2 max-h-80 overflow-y-auto">${actionsHtml}</div>
    </div>
  `;
}

function copyWorkflowSummaryText() {
  const snap = _collectSummarySnapshot();
  const wf = window.WORKFLOW_STATE || _defaultWorkflowState();
  const ctxMov = (typeof window.obtenerContextoMovimientoActivo === 'function') ? window.obtenerContextoMovimientoActivo() : null;
  const movProgMap = wf.movementProgress || {};
  const lines = [
    'RESUMEN EJECUTIVO DE OPERACIÓN · COMOD',
    `Operador: ${snap.profile.nombre} (${snap.profile.rol || 'Operador'}${snap.profile.empresa ? ' · ' + snap.profile.empresa : ''})`,
    `Expediente: #${snap.dbId} · ${snap.batchName}`,
    ...(ctxMov?.shortLabel ? [`Movimiento activo en flujo: ${ctxMov.shortLabel}${ctxMov.pedimento ? ' · Pedimento ' + ctxMov.pedimento : ''}`] : []),
    `Pedimento: ${ctxMov?.pedimento || snap.pedimento} · Clave: ${ctxMov?.cvePedimento || snap.clave} · RFC: ${ctxMov?.rfc || snap.rfc} · Patente/Aduana: ${ctxMov?.patente || snap.patente}/${ctxMov?.aduana || snap.aduana}`,
    `Movimientos detectados: ${snap.totalMovements} · Válidos: ${snap.validDocsCount}/${snap.totalFilesEvaluated} · En rojo (mal / no pertenecen): ${snap.badDocsCount} (${snap.badDocsPct}%)`,
    `Documentos: ${snap.totalDocs} archivos · COVEs: ${snap.totalCoves} · Factura activa: ${snap.facturaActiva} (${snap.fechaExpedicion})`,
    `Valor Facturas USD: ${snap.valFactUsd || 0} · Valor Aduana MXN: ${snap.valAduanaMxn || 0}`,
    `Score Auditoría: ${snap.scoreVal !== null ? snap.scoreVal + '/100' : 'Sin auditar'} · Alertas: ${snap.alertsCount} · Faltantes: ${snap.phantomCount}`,
  ];
  if (snap.movements.length > 0) {
    lines.push('', 'MOVIMIENTOS SEPARADOS:');
    snap.movements.forEach(m => {
      const mProg = movProgMap[m.id] || {};
      const q = snap.movementQualityById?.[m.id] || m.quality || null;
      const qTxt = q
        ? (q.isComplete
          ? `Calidad: 100% (${q.tier})`
          : `Calidad: ${q.score}% (${q.tier}) · Falta ${q.missingTotalPct}% para 100%: ${q.missingItems.map(it => `${it.label} (+${it.points}%)`).join(', ')}`)
        : '';
      const progTxt = [mProg.cove ? `COVE: ${mProg.cove}` : '', mProg.comparator ? `SAT: ${mProg.comparator}` : '', mProg.mve ? `MVE: ${mProg.mve}` : ''].filter(Boolean).join(' · ');
      const extraMov = [m.dateLabel ? `Fechas ${m.dateLabel}` : '', m.materialSummary ? `Material: ${m.materialSummary}` : '', progTxt, qTxt].filter(Boolean).join(' · ');
      lines.push(`- ${m.shortLabel} (${m.folderName}): Pedimento ${m.pedimento || '—'} · Clave ${m.cvePedimento || '—'} · ${m.docIndices.length} archivo(s)${extraMov ? ' · ' + extraMov : ''}`);
    });
  }
  if (snap.badDocs.length > 0) {
    lines.push('', 'DOCUMENTOS MARCADOS EN ROJO (MAL O NO PERTENECEN):');
    snap.badDocs.forEach(b => {
      const ctx = [b.detectedDate ? `Fecha: ${b.detectedDate}` : '', b.materialPreview ? `Material: ${b.materialPreview}` : ''].filter(Boolean).join(' · ');
      const whyTxt = b.rejectionSummary || (b.reasons || []).map(r => r.text || r).join('; ');
      lines.push(`- ${b.archivo_original} [${b.badgeLabel || 'NO PERTENECE'}]${ctx ? ' (' + ctx + ')' : ''}: Por qué no es aceptado -> ${whyTxt}${b.rejectionAction ? ' | Acción: ' + b.rejectionAction : ''}`);
    });
  }
  lines.push('', 'ACCIONES REALIZADAS POR EL USUARIO:');
  wf.userActions.slice(0, 25).forEach(a => {
    lines.push(`- [${a.time}] (${a.stepLabel}) ${a.title}${a.detail ? ' — ' + a.detail : ''}`);
  });

  const text = lines.join('\n');
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(text).then(() => {
      if (typeof showToast === 'function') showToast('✓ Resumen ejecutivo copiado al portapapeles.', 'success');
    }).catch(() => {
      if (typeof showToast === 'function') showToast('Resumen listo.', 'info');
    });
  } else if (typeof showToast === 'function') {
    showToast('✓ Resumen generado en pantalla.', 'success');
  }
  return text;
}

/**
 * Check whether the current viewport uses the desktop docked sidebar layout.
 */
function isDesktopViewport() {
  return typeof window.innerWidth === 'number' ? window.innerWidth >= 1024 : true;
}

/**
 * Apply visual open/closed state for the workspace collapsible left sidebar.
 */
function applySidebarState(isOpen) {
  const sidebar = document.getElementById('workspace-sidebar');
  const openBtn = document.getElementById('btn-sidebar-open');
  const closeBtn = document.getElementById('btn-sidebar-close');
  const backdrop = document.getElementById('workspace-sidebar-backdrop');
  const desktop = isDesktopViewport();
  const body = document.body;

  if (body) {
    body.classList.toggle('sidebar-open', Boolean(isOpen));
    body.classList.toggle('sidebar-closed', !isOpen);
  }
  if (sidebar) {
    sidebar.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
  }
  if (openBtn) {
    const showOpenBtn = body && body.classList.contains('workspace-mode') && !isOpen;
    openBtn.classList.toggle('hidden', !showOpenBtn);
    openBtn.classList.toggle('inline-flex', showOpenBtn);
    openBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  }
  if (closeBtn) {
    closeBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  }
  if (backdrop) {
    const showBackdrop = body && body.classList.contains('workspace-mode') && Boolean(isOpen) && !desktop;
    backdrop.classList.toggle('hidden', !showBackdrop);
  }
}

function toggleWorkspaceSidebar(forceState = null) {
  const body = document.body;
  const currentlyOpen = body ? body.classList.contains('sidebar-open') : false;
  const shouldOpen = forceState !== null ? Boolean(forceState) : !currentlyOpen;

  applySidebarState(shouldOpen);

  if (isDesktopViewport()) {
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, shouldOpen ? '0' : '1');
    } catch (e) {}
  }
}

function closeSidebarOnMobile() {
  if (!isDesktopViewport() && document.body && document.body.classList.contains('workspace-mode')) {
    applySidebarState(false);
  }
}

function toggleModulesMenu(forceState = null) {
  if (forceState === false) {
    closeSidebarOnMobile();
    return;
  }
  toggleWorkspaceSidebar(forceState);
}

function getSavedOperatorProfile() {
  try {
    const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.nombre) {
        return parsed;
      }
    }
  } catch (e) {}

  const legacyAlias = localStorage.getItem('comod_user_alias');
  const legacyEmail = localStorage.getItem('comod_user_email') || '';
  if (legacyAlias && legacyAlias.trim()) {
    return {
      nombre: legacyAlias.trim(),
      correo: legacyEmail.trim(),
      empresa: '',
      rol: 'Operador',
      credencial: ''
    };
  }
  return null;
}

function isOperatorSessionActive() {
  try {
    if (sessionStorage.getItem(SESSION_ACTIVE_KEY) !== '1') return false;
    const profile = getSavedOperatorProfile();
    return Boolean(profile && profile.nombre && String(profile.nombre).trim());
  } catch (e) {
    return false;
  }
}

function getOperatorInitials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'OP';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function updateLoginTargetHint(targetId) {
  const banner = document.getElementById('login-target-banner');
  const label = document.getElementById('login-target-label');
  if (!banner || !label) return;

  if (targetId && !PUBLIC_ROUTES.has(targetId) && MODULE_DISPLAY_LABELS[targetId]) {
    label.textContent = MODULE_DISPLAY_LABELS[targetId];
    banner.classList.remove('hidden');
  } else {
    banner.classList.add('hidden');
  }
}

function enterSystemFlow(targetModule = 'buzon', forceRegister = false) {
  const dest = targetModule && !PUBLIC_ROUTES.has(targetModule) ? targetModule : 'buzon';
  window.PENDING_SYSTEM_ROUTE = dest;
  updateLoginTargetHint(dest);

  if (!forceRegister && isOperatorSessionActive()) {
    if (typeof navigate === 'function') {
      navigate(dest);
    }
    return;
  }

  if (typeof navigate === 'function') {
    navigate('login');
  }
}

function syncOperatorUI() {
  const profile = getSavedOperatorProfile();
  const active = isOperatorSessionActive();

  const guestActions = document.getElementById('landing-guest-actions');
  const sessionActions = document.getElementById('landing-session-actions');
  const chipName = document.getElementById('landing-operator-chip-name');
  const mobileCtaLabel = document.getElementById('landing-mobile-cta-label');

  if (guestActions) {
    guestActions.classList.toggle('hidden', active);
    guestActions.classList.toggle('flex', !active);
  }
  if (sessionActions) {
    sessionActions.classList.toggle('hidden', !active);
    sessionActions.classList.toggle('flex', active);
  }
  if (chipName && profile) {
    chipName.textContent = profile.nombre;
  }
  if (mobileCtaLabel) {
    mobileCtaLabel.textContent = active ? 'Sistema' : 'Ingresar';
  }

  const initials = getOperatorInitials(profile ? profile.nombre : 'OP');
  const metaText = profile
    ? [profile.rol, profile.empresa, profile.credencial].filter(Boolean).join(' · ') || 'Sesión activa'
    : 'Sesión activa';

  const menuInitials = document.getElementById('menu-operator-initials');
  const menuName = document.getElementById('menu-operator-name');
  const menuMeta = document.getElementById('menu-operator-meta');
  if (menuInitials) menuInitials.textContent = initials;
  if (menuName) menuName.textContent = profile ? profile.nombre : 'Operador';
  if (menuMeta) menuMeta.textContent = metaText;

  const wsInitials = document.getElementById('ws-operator-initials');
  const wsSummary = document.getElementById('ws-operator-summary');
  if (wsInitials) wsInitials.textContent = initials;
  if (wsSummary && profile) {
    wsSummary.textContent = [profile.nombre, profile.rol, profile.empresa].filter(Boolean).join(' · ');
  }

  const returningBox = document.getElementById('returning-operator-box');
  const returningSummary = document.getElementById('returning-operator-summary');
  const returningBtnText = document.getElementById('returning-operator-btn-text');
  if (returningBox && profile && profile.nombre) {
    returningBox.classList.remove('hidden');
    if (returningSummary) {
      returningSummary.textContent = [profile.nombre, profile.rol, profile.empresa].filter(Boolean).join(' · ');
    }
    if (returningBtnText) {
      const firstName = String(profile.nombre).trim().split(/\s+/)[0] || profile.nombre;
      returningBtnText.textContent = `Continuar como ${firstName} →`;
    }
  } else if (returningBox) {
    returningBox.classList.add('hidden');
  }
}

function prefillRegistrationFormFromProfile() {
  const profile = getSavedOperatorProfile();
  if (!profile) return;

  const aliasInput = document.getElementById('login-alias');
  const emailInput = document.getElementById('login-email');
  const companyInput = document.getElementById('login-company');
  const roleInput = document.getElementById('login-role');
  const credInput = document.getElementById('login-credential');

  if (aliasInput && profile.nombre) aliasInput.value = profile.nombre;
  if (emailInput && profile.correo) emailInput.value = profile.correo;
  if (companyInput && profile.empresa) companyInput.value = profile.empresa;
  if (roleInput && profile.rol) {
    const match = Array.from(roleInput.options).some(opt => opt.value === profile.rol);
    if (match) roleInput.value = profile.rol;
  }
  if (credInput && profile.credencial) credInput.value = profile.credencial;
}

function continueWithSavedOperator() {
  const profile = getSavedOperatorProfile();
  if (!profile || !profile.nombre) return;

  if (!profile.correo || !profile.empresa || !profile.rol || profile.rol === 'Operador') {
    prefillRegistrationFormFromProfile();
    if (typeof showToast === 'function') {
      showToast('Completa tu empresa y puesto operativo para ingresar.', 'info');
    }
    return;
  }

  sessionStorage.setItem(SESSION_ACTIVE_KEY, '1');
  syncOperatorUI();
  recordWorkflowAction('login', `Inició sesión como ${profile.nombre}`, `${profile.rol} · ${profile.empresa}`);

  if (typeof addMovimientoRecord === 'function') {
    addMovimientoRecord({
      tipo: 'INICIO_SESION',
      descripcion: `Acceso de operador: ${profile.nombre} (${profile.rol}${profile.empresa ? ' · ' + profile.empresa : ''})`,
      referencia: profile.credencial || profile.correo,
      estatus: 'ACTIVO'
    });
  }

  if (typeof showToast === 'function') {
    showToast(`Bienvenido, ${profile.nombre}`, 'success');
  }

  const dest = window.PENDING_SYSTEM_ROUTE && !PUBLIC_ROUTES.has(window.PENDING_SYSTEM_ROUTE)
    ? window.PENDING_SYSTEM_ROUTE
    : 'buzon';
  window.PENDING_SYSTEM_ROUTE = null;
  if (typeof navigate === 'function') {
    navigate(dest);
  }
}

function resetRegistrationForm() {
  const form = document.getElementById('operator-registration-form');
  if (form) form.reset();

  const returningBox = document.getElementById('returning-operator-box');
  if (returningBox) returningBox.classList.add('hidden');

  const aliasInput = document.getElementById('login-alias');
  if (aliasInput) aliasInput.focus();
}

/**
 * Handle shell transitions across Stage 1 (inicio), Stage 2 (login), and Stage 3 (workspace steps).
 */
window.onSectionChange = function(id) {
  const isLanding = id === 'inicio' || id === 'login';
  const landingNavbar = document.getElementById('landing-navbar');
  const workspaceSidebar = document.getElementById('workspace-sidebar');
  const openBtn = document.getElementById('btn-sidebar-open');
  const backdrop = document.getElementById('workspace-sidebar-backdrop');
  const landingMobileMenu = document.getElementById('landing-mobile-menu');
  const activePill = document.getElementById('active-module-pill');
  const wfBar = document.getElementById('workspace-workflow-bar');
  const wfFooter = document.getElementById('workspace-step-footer');

  const landingNavLinks = document.getElementById('landing-nav-links');
  const landingAuthActions = document.getElementById('landing-auth-actions');
  const loginBackAction = document.getElementById('login-back-action');
  const landingMobileCta = document.getElementById('landing-mobile-cta');
  const body = document.body;

  if (landingNavbar) {
    landingNavbar.classList.toggle('hidden', !isLanding);
  }
  if (workspaceSidebar) {
    workspaceSidebar.classList.toggle('hidden', isLanding);
    workspaceSidebar.classList.toggle('flex', !isLanding);
  }
  if (wfBar) {
    wfBar.classList.toggle('hidden', isLanding);
  }
  if (wfFooter) {
    wfFooter.classList.toggle('hidden', isLanding);
  }
  if (landingMobileMenu) {
    landingMobileMenu.classList.add('hidden');
  }

  if (body) {
    body.classList.toggle('workspace-mode', !isLanding);
  }

  if (isLanding) {
    if (body) {
      body.classList.remove('sidebar-open', 'sidebar-closed');
    }
    if (openBtn) {
      openBtn.classList.add('hidden');
      openBtn.classList.remove('inline-flex');
    }
    if (backdrop) {
      backdrop.classList.add('hidden');
    }
  } else {
    const desktopCollapsed = localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
    const shouldBeOpen = isDesktopViewport() ? !desktopCollapsed : false;
    applySidebarState(shouldBeOpen);

    window.WORKFLOW_STATE.visitedSteps[id] = true;
    const stepMeta = _getWorkflowStepById(id);
    if (stepMeta) {
      window.WORKFLOW_STATE.currentStepId = id;
      const hasGraph = Boolean(typeof BACKEND_STATE !== 'undefined' && BACKEND_STATE.currentGraph);
      if ((id === 'mve' || id === 'lineage') && hasGraph && !window.WORKFLOW_STATE.completedSteps[id]) {
        window.WORKFLOW_STATE.completedSteps[id] = id === 'mve' ? 'Valoración revisada' : 'Trazabilidad inspeccionada';
      } else if (id === 'resumen') {
        window.WORKFLOW_STATE.completedSteps[id] = 'Resumen consultado';
      }
      saveWorkflowState();
    }
    renderWorkflowBar(id);
    if (id === 'resumen') {
      renderWorkflowSummaryScreen();
    }
  }

  if (landingNavLinks) {
    landingNavLinks.classList.toggle('lg:flex', id === 'inicio');
    landingNavLinks.classList.toggle('hidden', id !== 'inicio');
  }
  if (landingAuthActions) {
    landingAuthActions.classList.toggle('sm:flex', id === 'inicio');
    landingAuthActions.classList.toggle('hidden', id !== 'inicio');
  }
  if (loginBackAction) {
    loginBackAction.classList.toggle('hidden', id !== 'login');
    loginBackAction.classList.toggle('flex', id === 'login');
  }
  if (landingMobileCta) {
    landingMobileCta.classList.toggle('hidden', id !== 'inicio');
  }

  if (activePill) {
    activePill.textContent = MODULE_DISPLAY_LABELS[id] || 'Workspace';
  }
  if (id === 'login') {
    updateLoginTargetHint(window.PENDING_SYSTEM_ROUTE);
  }

  syncOperatorUI();
};

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeSidebarOnMobile();
  }
});

window.addEventListener('resize', () => {
  if (!document.body || !document.body.classList.contains('workspace-mode')) return;
  const desktopCollapsed = localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
  const shouldBeOpen = isDesktopViewport() ? !desktopCollapsed : false;
  applySidebarState(shouldBeOpen);
});

function scrollToLanding(anchorId) {
  const secInicio = document.getElementById('sec-inicio');
  const alreadyInInicio = secInicio && secInicio.classList.contains('active') && secInicio.style.display !== 'none';

  const doScroll = () => {
    const target = document.getElementById(anchorId);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  if (!alreadyInInicio && typeof navigate === 'function') {
    navigate('inicio');
    setTimeout(doScroll, 80);
  } else {
    doScroll();
  }
}

function toggleLandingMenu() {
  const menu = document.getElementById('landing-mobile-menu');
  if (menu) {
    menu.classList.toggle('hidden');
  }
}

function handleLandingLogin(e) {
  if (e) e.preventDefault();
  const aliasInput = document.getElementById('login-alias');
  const emailInput = document.getElementById('login-email');
  const companyInput = document.getElementById('login-company');
  const roleInput = document.getElementById('login-role');
  const credInput = document.getElementById('login-credential');

  const nombre = aliasInput ? aliasInput.value.trim() : '';
  const correo = emailInput ? emailInput.value.trim() : '';
  const empresa = companyInput ? companyInput.value.trim() : '';
  const rol = roleInput ? roleInput.value.trim() : '';
  const credencial = credInput ? credInput.value.trim().toUpperCase() : '';

  if (!nombre || !correo || !empresa || !rol) {
    if (typeof showToast === 'function') {
      showToast('Completa nombre, correo, empresa y perfil operativo.', 'error');
    }
    return;
  }

  const profile = {
    nombre,
    correo,
    empresa,
    rol,
    credencial,
    registradoEn: new Date().toISOString()
  };

  localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  localStorage.setItem('comod_user_alias', nombre);
  localStorage.setItem('comod_user_email', correo);
  sessionStorage.setItem(SESSION_ACTIVE_KEY, '1');

  syncOperatorUI();
  recordWorkflowAction('login', `Registró e inició sesión: ${nombre}`, `${rol} · ${empresa}`);

  if (typeof addMovimientoRecord === 'function') {
    addMovimientoRecord({
      tipo: 'INICIO_SESION',
      descripcion: `Registro de operador: ${nombre} (${rol} · ${empresa})`,
      referencia: credencial || correo,
      estatus: 'ACTIVO'
    });
  }

  if (typeof showToast === 'function') {
    showToast(`Bienvenido, ${nombre}. Sesión iniciada.`, 'success');
  }

  const dest = window.PENDING_SYSTEM_ROUTE && !PUBLIC_ROUTES.has(window.PENDING_SYSTEM_ROUTE)
    ? window.PENDING_SYSTEM_ROUTE
    : 'buzon';
  window.PENDING_SYSTEM_ROUTE = null;

  if (typeof navigate === 'function') {
    navigate(dest);
  }
}

function logoutOperator() {
  sessionStorage.removeItem(SESSION_ACTIVE_KEY);
  sessionStorage.removeItem(WORKFLOW_STATE_KEY);
  window.WORKFLOW_STATE = _defaultWorkflowState();
  window.PENDING_SYSTEM_ROUTE = null;
  syncOperatorUI();

  if (typeof showToast === 'function') {
    showToast('Sesión cerrada. Regresando al inicio.', 'info');
  }
  if (typeof navigate === 'function') {
    navigate('inicio');
  }
}

async function refreshLandingStats() {
  const clasesEl = document.getElementById('landing-stat-clases');
  const expedientesEl = document.getElementById('landing-stat-expedientes');
  const apiStatusEl = document.getElementById('landing-api-status');
  const apiDotEl = document.getElementById('landing-api-dot');

  try {
    if (typeof apiFetchHealth !== 'function') {
      throw new Error('apiFetchHealth no disponible');
    }
    const h = await apiFetchHealth();
    if (clasesEl && h.clases_soportadas !== undefined) {
      clasesEl.textContent = String(h.clases_soportadas);
    }
    if (expedientesEl) {
      expedientesEl.textContent = String(h.database?.total_expedientes ?? 0);
    }
    if (apiStatusEl) {
      apiStatusEl.textContent = 'API v1 en línea';
    }
    if (apiDotEl) {
      apiDotEl.className = 'w-2 h-2 rounded-full bg-emerald-500';
    }
  } catch (err) {
    if (apiStatusEl) {
      apiStatusEl.textContent = 'API offline · localhost:8000';
    }
    if (apiDotEl) {
      apiDotEl.className = 'w-2 h-2 rounded-full bg-amber-500';
    }
  }
}

window.WORKFLOW_STEPS = WORKFLOW_STEPS;
window.recordWorkflowAction = recordWorkflowAction;
window.markWorkflowStepCompleted = markWorkflowStepCompleted;
window.markMovementStepProgress = markMovementStepProgress;
window.resetWorkflowExpedienteProgress = resetWorkflowExpedienteProgress;
window.renderWorkflowBar = renderWorkflowBar;
window.goWorkflowPrev = goWorkflowPrev;
window.goWorkflowNext = goWorkflowNext;
window.renderWorkflowSummaryScreen = renderWorkflowSummaryScreen;
window.copyWorkflowSummaryText = copyWorkflowSummaryText;

window.toggleWorkspaceSidebar = toggleWorkspaceSidebar;
window.closeSidebarOnMobile = closeSidebarOnMobile;
window.toggleModulesMenu = toggleModulesMenu;
window.getSavedOperatorProfile = getSavedOperatorProfile;
window.isOperatorSessionActive = isOperatorSessionActive;
window.updateLoginTargetHint = updateLoginTargetHint;
window.enterSystemFlow = enterSystemFlow;
window.continueWithSavedOperator = continueWithSavedOperator;
window.resetRegistrationForm = resetRegistrationForm;
window.logoutOperator = logoutOperator;
window.syncOperatorUI = syncOperatorUI;
window.scrollToLandingSection = scrollToLanding;

document.addEventListener('DOMContentLoaded', () => {
  prefillRegistrationFormFromProfile();
  syncOperatorUI();
  refreshLandingStats();
  if (typeof window.onSectionChange === 'function') {
    window.onSectionChange('inicio');
  }
});
