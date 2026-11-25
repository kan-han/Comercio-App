/**
 * ============================================================================
 * INTEGRACIÓN OFICIAL BACKEND API v1 — COMERCIO APP (frontend-juanda)
 * Consume todos los endpoints REST de http://localhost:8000/api/v1/*
 * respetando estrictamente backend/docs/api-types.ts y FRONTEND_AI_CONTEXT.md
 * ============================================================================
 */

const API_BASE_URL = window.COMERCIO_API_URL || 'http://localhost:8000/api/v1';

const BACKEND_STATE = {
  online: false,
  health: null,
  catalogo: null,
  currentGraph: null,
  currentExpedienteId: null,
  expedienteMeta: null,
  fileEntries: [],
  viewerBlobUrl: null,
  viewerActiveDocIndex: null,
  viewerMovementFilter: 'ALL',
  selectedNodeId: null,
  graphView: {
    scale: 1,
    minScale: 0.15,
    maxScale: 2.2,
    panX: 0,
    panY: 0,
    contentWidth: 1480,
    contentHeight: 540,
    needsInitialFit: true,
    userInteracted: false,
    isExpanded: false,
    inspectorCollapsed: false,
    lastContextKey: null,
    _suppressClickUntil: 0
  },
  movementAnalysis: null,
  activeMovementFilter: 'ALL',
  activeWorkflowMovementId: null,
  movementCoveDrafts: {},
  generatedCovesByMovement: {},
  coveInheritedFromByMovement: {},
  manualMovementOverrides: {},
  localZeroByteFiles: [],
  expedientesList: [],
  bitacoraList: [],
  filters: {
    q: '',
    semaforo: '',
    cve_pedimento: ''
  }
};

// ============================================================================
// 1. CLIENTE HTTP REST (/api/v1/*)
// ============================================================================

async function apiFetchHealth() {
  const res = await fetch(`${API_BASE_URL}/health`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function apiFetchCatalogoClases() {
  const res = await fetch(`${API_BASE_URL}/catalogo/clases`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function apiAnalizarExpediente(filesArray) {
  const formData = new FormData();
  for (const file of filesArray) {
    formData.append('files', file, file.name);
  }
  const res = await fetch(`${API_BASE_URL}/expedientes/analizar`, {
    method: 'POST',
    body: formData
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: `Error HTTP ${res.status}` }));
    throw new Error(err.detail || 'Error al analizar expediente en el backend');
  }
  return res.json();
}

async function apiListarExpedientes(params = {}) {
  const qs = new URLSearchParams();
  if (params.q) qs.set('q', params.q);
  if (params.semaforo) qs.set('semaforo', params.semaforo);
  if (params.cve_pedimento) qs.set('cve_pedimento', params.cve_pedimento);
  qs.set('limit', String(params.limit || 50));
  qs.set('offset', String(params.offset || 0));

  const res = await fetch(`${API_BASE_URL}/expedientes?${qs.toString()}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function apiObtenerExpedienteDetalle(dbId) {
  const res = await fetch(`${API_BASE_URL}/expedientes/${encodeURIComponent(String(dbId))}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
    throw new Error(err.detail || 'No se pudo cargar el expediente');
  }
  return res.json();
}

async function apiEliminarExpediente(dbId) {
  const res = await fetch(`${API_BASE_URL}/expedientes/${encodeURIComponent(String(dbId))}`, {
    method: 'DELETE'
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
    throw new Error(err.detail || 'No se pudo eliminar el expediente');
  }
  return res.json();
}

function _dedupZipPath(pathStr, usedSet) {
  let cleanPath = String(pathStr || '').replace(/^\/+/, '');
  if (!usedSet.has(cleanPath)) {
    usedSet.add(cleanPath);
    return cleanPath;
  }
  const slashIdx = cleanPath.lastIndexOf('/');
  const dir = slashIdx >= 0 ? cleanPath.slice(0, slashIdx + 1) : '';
  const base = slashIdx >= 0 ? cleanPath.slice(slashIdx + 1) : cleanPath;
  const dotIdx = base.lastIndexOf('.');
  const stem = dotIdx > 0 ? base.slice(0, dotIdx) : base;
  const ext = dotIdx > 0 ? base.slice(dotIdx) : '';
  let n = 2;
  let candidate = `${dir}${stem}_(${n})${ext}`;
  while (usedSet.has(candidate)) {
    n += 1;
    candidate = `${dir}${stem}_(${n})${ext}`;
  }
  usedSet.add(candidate);
  return candidate;
}

async function reorganizarZipPorMovimientos(srcZipData, analysis, movementFilterId = null) {
  if (typeof JSZip === 'undefined') {
    throw new Error('JSZip no está disponible para reorganizar el paquete por movimientos.');
  }
  const srcZip = await JSZip.loadAsync(srcZipData);
  const outZip = new JSZip();
  const usedOutPaths = new Set();
  const docMetaList = (analysis?.docMetaList || []).filter(m => !m.isLocalOnly);
  const usedDocKeys = new Set();

  let dictamenBytes = null;
  let indiceBytes = null;
  const entries = [];
  srcZip.forEach((relPath, zipEntry) => {
    if (!zipEntry.dir) entries.push({ relPath, zipEntry });
  });

  const findDocMetaForZipEntry = (relPath) => {
    const normRel = _normPathLower(relPath);
    const baseRel = _basenameLower(relPath);
    const matchers = [
      (m) => {
        const dst = _normPathLower(m.ruta_destino_zip || `${m.carpeta_normativa}/${m.nombre_estandarizado}`);
        return Boolean(dst) && (normRel === dst || normRel.endsWith('/' + dst));
      },
      (m) => {
        const std = _basenameLower(m.nombre_estandarizado);
        return Boolean(std) && baseRel === std;
      },
      (m) => {
        const orig = _basenameLower(m.archivo_original);
        return Boolean(orig) && baseRel === orig;
      }
    ];
    for (const fn of matchers) {
      const found = docMetaList.find(m => !usedDocKeys.has(m.docKey) && fn(m));
      if (found) {
        usedDocKeys.add(found.docKey);
        return found;
      }
    }
    return null;
  };

  for (const { relPath, zipEntry } of entries) {
    const normRel = _normPathLower(relPath);
    const baseRel = _basenameLower(relPath);
    if (!baseRel || normRel.includes('__macosx/') || baseRel === '.ds_store' || baseRel === 'thumbs.db') {
      continue;
    }
    const u8 = await zipEntry.async('uint8array');
    if (baseRel === '00_dictamen_auditoria_y_cumplimiento.json') {
      dictamenBytes = u8;
      continue;
    }
    if (baseRel === '00_indice_expediente.txt') {
      indiceBytes = u8;
      continue;
    }

    const metaMatch = findDocMetaForZipEntry(relPath);
    if (metaMatch) {
      if (movementFilterId === 'ANOMALIES' && !metaMatch.isBad) continue;
      if (movementFilterId && movementFilterId !== 'ANOMALIES' && metaMatch.movementId !== movementFilterId) continue;
      const targetPath = _dedupZipPath(metaMatch.zipPathByMovement, usedOutPaths);
      outZip.file(targetPath, u8);
    } else if (!movementFilterId) {
      const fallbackFolder = analysis?.movements?.[0]?.folderName || 'MOV_01_EXPEDIENTE';
      const targetPath = _dedupZipPath(`${fallbackFolder}/${relPath.replace(/^\/+/, '')}`, usedOutPaths);
      outZip.file(targetPath, u8);
    }
  }

  const allMovements = Array.isArray(analysis?.movements) ? analysis.movements : [];
  const includedMovs = movementFilterId === 'ANOMALIES'
    ? []
    : movementFilterId
      ? allMovements.filter(m => m.id === movementFilterId)
      : allMovements;

  for (const mv of includedMovs) {
    if (dictamenBytes) {
      outZip.file(_dedupZipPath(`${mv.folderName}/00_DICTAMEN_AUDITORIA_Y_CUMPLIMIENTO.json`, usedOutPaths), dictamenBytes);
    }
    if (indiceBytes) {
      outZip.file(_dedupZipPath(`${mv.folderName}/00_INDICE_EXPEDIENTE.txt`, usedOutPaths), indiceBytes);
    }
  }

  const badDocs = Array.isArray(analysis?.badDocs) ? analysis.badDocs : [];
  if ((!movementFilterId || movementFilterId === 'ANOMALIES') && badDocs.length > 0) {
    const rejectLines = [
      'REPORTE DE DOCUMENTOS CON ERROR O QUE NO PERTENECEN AL EXPEDIENTE',
      `Generado: ${new Date().toISOString()}`,
      `Total detectados en rojo: ${badDocs.length}`,
      '========================================================================',
      ''
    ];
    badDocs.forEach((b, i) => {
      rejectLines.push(`${i + 1}. ${b.archivo_original} [${b.badgeLabel || 'NO PERTENECE'}]`);
      rejectLines.push(`   ¿Por qué no es aceptado?: ${b.rejectionSummary || (b.reasons || []).map(r => r.text || r).join(' | ')}`);
      if (b.rejectionAction) rejectLines.push(`   Acción sugerida: ${b.rejectionAction}`);
      rejectLines.push(`   Motivo(s) técnicos: ${(b.reasons || []).map(r => r.text || r).join(' | ')}`);
      rejectLines.push(`   Ubicación sugerida: ${b.zipPathByMovement || '99_DOCUMENTOS_CON_ERROR_O_NO_PERTENECEN/' + b.archivo_original}`);
      if (b.isLocalOnly) rejectLines.push('   Nota: Archivo de 0 bytes detectado localmente (no contiene bytes válidos).');
      rejectLines.push('');
    });
    outZip.file(
      _dedupZipPath('99_DOCUMENTOS_CON_ERROR_O_NO_PERTENECEN/00_REPORTE_DOCUMENTOS_RECHAZADOS.txt', usedOutPaths),
      rejectLines.join('\n')
    );
  }

  const stats = analysis?.stats || {};
  const resumenPayload = {
    generado_en: new Date().toISOString(),
    filtro_movimiento: movementFilterId || 'TODOS_LOS_MOVIMIENTOS',
    estadisticas: {
      movimientos_detectados: stats.totalMovements || allMovements.length,
      total_archivos_evaluados: stats.totalFilesEvaluated || 0,
      documentos_validos: stats.validDocsCount || 0,
      documentos_en_rojo: stats.badDocsCount || badDocs.length,
      porcentaje_en_rojo: stats.badDocsPct || 0,
      faltantes_anexo22: stats.phantomMissingCount || 0,
      calidad_promedio_pct: stats.avgMovementScore ?? 0
    },
    movimientos: includedMovs.map(mv => ({
      id: mv.id,
      carpeta_nivel_1: mv.folderName,
      pedimento: mv.pedimento || null,
      cve_pedimento: mv.cvePedimento || null,
      rfc: mv.rfc || null,
      patente: mv.patente || null,
      aduana: mv.aduana || null,
      fechas: mv.dateLabel || null,
      materiales_detectados: Array.from(mv.materialTokens || []).slice(0, 12),
      fracciones: Array.from(mv.fracciones || []),
      total_documentos: mv.docIndices.length,
      calidad_pct: mv.quality?.score ?? null,
      nivel_calidad: mv.quality?.tier || null,
      faltantes_para_100: (mv.quality?.missingItems || []).map(it => `${it.label} (+${it.points}%)`)
    })),
    documentos: (analysis?.docMetaList || []).map(d => ({
      archivo: d.archivo_original,
      movimiento: d.movementId,
      carpeta_normativa: d.carpeta_normativa,
      ruta_zip: d.zipPathByMovement,
      fecha_detectada: d.detectedDate || null,
      material_detectado: d.materialPreview || null,
      fracciones: d.fracciones || [],
      criterio_asignacion: d.matchSummary || null,
      en_rojo: Boolean(d.isBad),
      explicacion_rechazo: d.rejectionSummary || null
    })),
    documentos_en_rojo: badDocs.map(b => ({
      archivo: b.archivo_original,
      clasificacion_anomalia: b.badgeLabel || 'NO PERTENECE',
      fecha_detectada: b.detectedDate || null,
      material_detectado: b.materialPreview || null,
      por_que_no_es_aceptado: b.rejectionSummary || null,
      accion_sugerida: b.rejectionAction || null,
      motivos: (b.reasons || []).map(r => r.text || r),
      ruta_zip: b.zipPathByMovement
    }))
  };
  outZip.file(
    _dedupZipPath('00_RESUMEN_MOVIMIENTOS_Y_ESTADISTICAS.json', usedOutPaths),
    JSON.stringify(resumenPayload, null, 2)
  );

  const indexLines = [
    'INDICE DE EXPEDIENTE ORDENADO POR MOVIMIENTOS (NIVEL 1) Y CARPETAS NORMATIVAS (NIVEL 2)',
    `Generado: ${new Date().toISOString()}`,
    `Movimientos detectados: ${allMovements.length} | Validos: ${stats.validDocsCount || 0} | En rojo / No pertenecen: ${badDocs.length} (${stats.badDocsPct || 0}%)`,
    '========================================================================================',
    ''
  ];
  includedMovs.forEach(mv => {
    const extraMov = [mv.dateLabel ? `Fechas: ${mv.dateLabel}` : '', mv.materialSummary ? `Material: ${mv.materialSummary}` : ''].filter(Boolean).join(' | ');
    indexLines.push(`[NIVEL 1] ${mv.folderName}/  (Pedimento: ${mv.pedimento || 'SIN_PEDIMENTO'} | Clave: ${mv.cvePedimento || 'DESC'} | RFC: ${mv.rfc || 'SIN_RFC'} | ${mv.docIndices.length} archivo(s)${extraMov ? ' | ' + extraMov : ''})`);
    const mvDocs = (analysis?.docMetaList || []).filter(m => !m.isLocalOnly && !m.isBad && m.movementId === mv.id);
    mvDocs.forEach(m => {
      const ctx = [m.detectedDate ? `fecha:${m.detectedDate}` : '', m.materialPreview ? `mat:${m.materialPreview}` : ''].filter(Boolean).join(' · ');
      indexLines.push(`   -> ${m.carpeta_normativa}/${m.nombre_estandarizado}  (orig: ${m.archivo_original}${ctx ? ' | ' + ctx : ''})`);
    });
    indexLines.push('');
  });
  if (badDocs.length > 0 && (!movementFilterId || movementFilterId === 'ANOMALIES')) {
    indexLines.push(`[ALERTA ROJA] 99_DOCUMENTOS_CON_ERROR_O_NO_PERTENECEN/ (${badDocs.length} archivo(s))`);
    badDocs.forEach(b => {
      indexLines.push(`   -> ${b.archivo_original} [${b.badgeLabel || 'NO PERTENECE'}]: ${(b.reasons || []).map(r => r.text || r).join('; ')}`);
    });
  }
  outZip.file(_dedupZipPath('00_INDICE_MOVIMIENTOS.txt', usedOutPaths), indexLines.join('\n'));

  const u8Out = await outZip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const blob = typeof Blob !== 'undefined' ? new Blob([u8Out], { type: 'application/zip' }) : null;
  const filePaths = Object.keys(outZip.files).filter(p => !outZip.files[p].dir).sort();
  return { blob, uint8array: u8Out, filePaths };
}

async function apiDescargarZipOrdenado(identificador, movementFilterId = null) {
  if (!identificador) {
    showToast('Primero analiza o selecciona un expediente para exportar su .ZIP por movimientos.', 'error');
    return;
  }
  const scopeLabel = movementFilterId ? ` (${movementFilterId})` : '';
  showToast(`Generando paquete .ZIP organizado por movimientos para expediente #${identificador}${scopeLabel}...`, 'info');
  const res = await fetch(
    `${API_BASE_URL}/expedientes/${encodeURIComponent(String(identificador))}/exportar-zip`
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
    throw new Error(err.detail || 'No se pudo exportar el paquete ZIP ordenado');
  }

  const srcArrayBuffer = await res.arrayBuffer();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  let filename = match ? match[1] : `EXPEDIENTE_${identificador}_ORDENADO.zip`;
  let finalBlob = null;

  if (typeof JSZip !== 'undefined') {
    try {
      let analysis = null;
      const isCurrentActive = (
        String(identificador) === String(BACKEND_STATE.currentExpedienteId) ||
        String(identificador) === String(BACKEND_STATE.currentGraph?.expediente_db_id)
      );
      if (isCurrentActive && BACKEND_STATE.movementAnalysis) {
        analysis = BACKEND_STATE.movementAnalysis;
      } else if (typeof analizarMovimientosYAnomalias === 'function') {
        const tmpZip = await JSZip.loadAsync(srcArrayBuffer);
        let fallbackGraph = null;
        const dictEntry = Object.values(tmpZip.files).find(f => !f.dir && _basenameLower(f.name) === '00_dictamen_auditoria_y_cumplimiento.json');
        if (dictEntry) {
          try {
            const parsedDict = JSON.parse(await dictEntry.async('string'));
            if (parsedDict && (parsedDict.estructura_ordenada || parsedDict.grafo || parsedDict.identidad)) {
              fallbackGraph = parsedDict.grafo || parsedDict;
            }
          } catch (_) { }
        }
        if (!fallbackGraph && typeof apiObtenerExpedienteDetalle === 'function') {
          try {
            const det = await apiObtenerExpedienteDetalle(identificador);
            fallbackGraph = det?.grafo || null;
          } catch (_) { }
        }
        if (fallbackGraph) {
          analysis = analizarMovimientosYAnomalias(fallbackGraph, { storeInState: false });
        }
      }

      if (analysis) {
        const resZip = await reorganizarZipPorMovimientos(srcArrayBuffer, analysis, movementFilterId);
        finalBlob = resZip.blob;
        if (movementFilterId) {
          const mv = (analysis.movements || []).find(m => m.id === movementFilterId);
          filename = mv ? `${mv.folderName}.zip` : `EXPEDIENTE_${identificador}_${movementFilterId}.zip`;
        } else {
          filename = filename.replace(/\.zip$/i, '') + '_POR_MOVIMIENTOS.zip';
        }
      }
    } catch (reorgErr) {
      console.warn('No se pudo reorganizar ZIP por movimientos en cliente, usando descarga directa:', reorgErr);
    }
  }

  if (!finalBlob) {
    finalBlob = new Blob([srcArrayBuffer], { type: 'application/zip' });
  }

  const url = window.URL.createObjectURL(finalBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
  if (typeof window.recordWorkflowAction === 'function') {
    window.recordWorkflowAction('buzon', 'Descargó paquete .ZIP separado por movimientos', filename);
  }
  showToast(`✓ Paquete descargado: ${filename} (Nivel 1: Movimientos -> Nivel 2: Carpetas normativas)`, 'success');
  await refreshHistorialYBitacora();
}

async function apiConsultarBitacora(params = {}) {
  const qs = new URLSearchParams();
  if (params.expediente_id) qs.set('expediente_id', String(params.expediente_id));
  if (params.modulo) qs.set('modulo', params.modulo);
  if (params.nivel) qs.set('nivel', params.nivel);
  qs.set('limit', String(params.limit || 100));

  const res = await fetch(`${API_BASE_URL}/bitacora?${qs.toString()}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// ============================================================================
// 2. FORMATEADORES Y UTILIDADES
// ============================================================================

function fmtMoney(val, currency = 'MXN') {
  const num = Number(val) || 0;
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: currency === 'USD' ? 'USD' : 'MXN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(num) + ` ${currency}`;
}

function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function extraerScoreAuditoria(data) {
  if (data?.metrics?.score_auditoria !== undefined && data.metrics.score_auditoria !== null) {
    return Number(data.metrics.score_auditoria);
  }
  const logs = data?.logs || [];
  for (let i = logs.length - 1; i >= 0; i--) {
    const m = String(logs[i]?.msg || logs[i]?.message || '').match(/Score\s+([0-9]+(?:\.[0-9]+)?)%/i);
    if (m) return Number(m[1]);
  }
  return null;
}

// ============================================================================
// 3. SINCRONIZACIÓN DE ESTADO Y HEADER BADGE
// ============================================================================

async function checkBackendConnection() {
  const badge = document.getElementById('sat-connection-badge');
  const label = document.getElementById('sat-header-label');
  try {
    const health = await apiFetchHealth();
    BACKEND_STATE.online = true;
    BACKEND_STATE.health = health;

    if (badge) {
      badge.className = 'flex w-full items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700 cursor-pointer shadow-sm transition-all';
      badge.setAttribute('title', `Backend FastAPI v${health.version} Activo · Modelo ML: ${health.modelo_cargado ? 'Cargado' : 'Fallback'} (${health.clases_soportadas} clases) · SQLite: ${health.database?.total_expedientes || 0} expedientes`);
    }
    if (label) {
      label.textContent = `API Activa · ${health.clases_soportadas} ML`;
    }
    renderBackendHealthBanner();
    if (typeof refreshLandingStats === 'function') {
      refreshLandingStats();
    }
    return health;
  } catch (err) {
    BACKEND_STATE.online = false;
    if (badge) {
      badge.className = 'flex w-full items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap bg-rose-100 text-rose-800 dark:bg-rose-950/80 dark:text-rose-300 border border-rose-300 dark:border-rose-700 cursor-pointer shadow-sm';
    }
    if (label) {
      label.textContent = 'API Offline';
    }
    renderBackendHealthBanner();
    return null;
  }
}

function renderBackendHealthBanner() {
  const container = document.getElementById('backend-live-status-bar');
  if (!container) return;

  const h = BACKEND_STATE.health;
  if (!BACKEND_STATE.online || !h) {
    container.innerHTML = `
      <div class="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex flex-col sm:flex-row items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <span class="w-3 h-3 rounded-full bg-rose-500 animate-ping"></span>
          <div class="text-xs sm:text-sm text-rose-800 dark:text-rose-200">
            <strong>Motor Backend no detectado en <code>http://localhost:8000</code>.</strong>
            Levanta el servidor con <code>docker compose up --build -d</code> o <code>uvicorn app.main:app --port 8000</code>.
          </div>
        </div>
        <button onclick="checkBackendConnection()" class="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold">
          Reintentar Conexión
        </button>
      </div>
    `;
    return;
  }

  const db = h.database || {};
  container.innerHTML = `
    <div class="p-4 rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 flex flex-wrap items-center justify-between gap-4">
      <div class="flex items-center gap-3">
        <span class="w-3 h-3 rounded-full bg-emerald-500 animate-pulse"></span>
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-xs sm:text-sm font-extrabold text-gray-900 dark:text-white">
              Motor Backend FastAPI v${esc(h.version)} Conectado
            </span>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700">
              RandomForest .joblib (${h.clases_soportadas} clases)
            </span>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-sky-100 text-sky-800 dark:bg-sky-900/60 dark:text-sky-300 border border-sky-300 dark:border-sky-700">
              SQLite BLOB Vault (${db.db_size_kb || 0} KB)
            </span>
          </div>
          <p class="text-xs text-gray-600 dark:text-gray-300 mt-0.5">
            Expedientes en BD: <strong>${db.total_expedientes || 0}</strong> · Documentos clasificados: <strong>${db.total_documentos || 0}</strong> · Binarios originales: <strong>${db.total_archivos_binarios || 0}</strong> (${db.volumen_binarios_kb || 0} KB) · Hallazgos: <strong>${db.total_hallazgos || 0}</strong>
          </p>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <a href="http://localhost:8000/docs" target="_blank" rel="noopener" class="px-3 py-1.5 rounded-xl bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 hover:border-sky-500 text-xs font-bold text-sky-600 dark:text-sky-400 flex items-center gap-1.5">
          <i class="fa-solid fa-book-open"></i> Swagger /docs
        </a>
        <button onclick="navigate('movimientos'); refreshHistorialYBitacora();" class="px-3 py-1.5 rounded-xl bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 hover:border-emerald-500 text-xs font-bold text-gray-700 dark:text-gray-200 flex items-center gap-1.5">
          <i class="fa-solid fa-database text-emerald-500"></i> Ver Historial SQLite (${db.total_expedientes || 0})
        </button>
      </div>
    </div>
  `;
}

// ============================================================================
// 4. LIMPIEZA INTEGRAL, SOPORTE DE CARPETAS Y INGESTA (POST /api/v1/expedientes/analizar)
// ============================================================================

const OS_JUNK_BASENAMES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini', '.localized']);

function esBasuraSistemaOperativo(file, relPath = '') {
  const name = (file?.name || '').trim();
  const lower = name.toLowerCase();
  const pathLower = String(relPath || name).replace(/\\/g, '/').toLowerCase();
  if (!name) return true;
  if (lower.startsWith('.') || lower.startsWith('._')) return true;
  if (OS_JUNK_BASENAMES.has(lower)) return true;
  if (pathLower.includes('__macosx/')) return true;
  return false;
}

function esArchivoSistemaOBasura(file, relPath = '') {
  if (esBasuraSistemaOperativo(file, relPath)) return true;
  if (file?.size === 0) return true;
  return false;
}

function limpiarExpedienteActual(silent = false) {
  window._insideLimpiarExpediente = true;
  try {
    BACKEND_STATE.currentGraph = null;
    BACKEND_STATE.currentExpedienteId = null;
    BACKEND_STATE.expedienteMeta = null;
    BACKEND_STATE.fileEntries = [];
    BACKEND_STATE.movementAnalysis = null;
    BACKEND_STATE.activeMovementFilter = 'ALL';
    BACKEND_STATE.activeWorkflowMovementId = null;
    BACKEND_STATE.movementCoveDrafts = {};
    BACKEND_STATE.generatedCovesByMovement = {};
    BACKEND_STATE.coveInheritedFromByMovement = {};
    BACKEND_STATE.manualMovementOverrides = {};
    BACKEND_STATE.localZeroByteFiles = [];
    BACKEND_STATE.viewerActiveDocIndex = null;
    BACKEND_STATE.viewerMovementFilter = 'ALL';
    if (BACKEND_STATE.viewerBlobUrl) {
      try {
        URL.revokeObjectURL(BACKEND_STATE.viewerBlobUrl);
      } catch (e) { }
      BACKEND_STATE.viewerBlobUrl = null;
    }
    BACKEND_STATE.selectedNodeId = null;
    BACKEND_STATE.graphView = {
      scale: 1,
      minScale: 0.15,
      maxScale: 2.2,
      panX: 0,
      panY: 0,
      contentWidth: 1480,
      contentHeight: 540,
      needsInitialFit: true,
      userInteracted: false,
      isExpanded: false,
      inspectorCollapsed: false,
      lastContextKey: null,
      _suppressClickUntil: 0
    };
    if (document && document.body && document.body.classList) {
      document.body.classList.remove('overflow-hidden');
    }

    ['wf-movement-context-bar', 'cove-movement-context-bar', 'sat-movement-context-bar', 'mve-movement-context-bar'].forEach(barId => {
      const barEl = document.getElementById(barId);
      if (barEl) {
        barEl.innerHTML = '';
        barEl.classList.add('hidden');
      }
    });

    const dash = document.getElementById('backend-analysis-dashboard');
    if (dash) {
      dash.innerHTML = '';
      dash.classList.add('hidden');
    }

    const movTabs = document.getElementById('buzon-movement-tabs');
    if (movTabs) {
      movTabs.innerHTML = '';
      movTabs.classList.add('hidden');
    }

    const staging = document.getElementById('staging-pipeline-panel');
    if (staging) staging.classList.add('hidden');

    const zipReport = document.getElementById('zip-extraction-report');
    if (zipReport) zipReport.classList.add('hidden');
    const zipList = document.getElementById('zip-extracted-files-list');
    if (zipList) zipList.innerHTML = '';

    const grid = document.getElementById('separated-docs-grid');
    if (grid) grid.innerHTML = '';

    const graphCanvas = document.getElementById('backend-semantic-graph-canvas');
    if (graphCanvas) {
      graphCanvas.innerHTML = `
        <div class="p-8 rounded-3xl bg-white dark:bg-gray-800 border border-dashed border-gray-300 dark:border-gray-700 text-center text-sm text-gray-500">
          Sube una carpeta o archivo <code>.ZIP</code> en el Buzón de Ingesta para visualizar el grafo de 4 columnas y detectar omisiones.
        </div>
      `;
    }

    const fi = document.getElementById('master-file-input');
    if (fi) fi.value = '';
    const fo = document.getElementById('master-folder-input');
    if (fo) fo.value = '';

    if (typeof APP_STATE !== 'undefined') {
      APP_STATE.cove = {
        tipoOperacion: 'TOCE.IMP',
        tipoFigura: '1',
        numeroFacturaOriginal: '',
        fechaExpedicion: '',
        tipoMoneda: '',
        tipoCambio: '',
        correoElectronico: '',
        observaciones: '',
        rfcConsulta: [],
        patenteAduanal: [],
        factura: {
          subdivision: '0',
          certificadoOrigen: '0',
          numeroExportadorAutorizado: ''
        },
        emisor: {
          tipoIdentificador: '0',
          identificacion: '',
          nombre: '',
          apellidoPaterno: '',
          apellidoMaterno: '',
          domicilio: {
            calle: '',
            numeroExterior: '',
            numeroInterior: '',
            colonia: '',
            localidad: '',
            municipio: '',
            entidadFederativa: '',
            pais: '',
            codigoPostal: ''
          }
        },
        destinatario: {
          tipoIdentificador: '1',
          identificacion: '',
          nombre: '',
          apellidoPaterno: '',
          apellidoMaterno: '',
          domicilio: {
            calle: '',
            numeroExterior: '',
            numeroInterior: '',
            colonia: '',
            localidad: '',
            municipio: '',
            entidadFederativa: '',
            pais: '',
            codigoPostal: ''
          }
        },
        mercancias: []
      };

      if (APP_STATE.satValidation) {
        APP_STATE.satValidation.cfdi = null;
      }
      APP_STATE.mve = {
        precioPagado: 0,
        precioPorPagar: 0,
        fletes: 0,
        seguros: 0,
        embalajes: 0,
        otrosIncrementables: 0,
        decrementables: 0,
        tipoCambioMVE: 0
      };
    }

    ['mve-pagado', 'mve-por-pagar', 'mve-fletes', 'mve-seguros', 'mve-embalajes', 'mve-otros', 'mve-decrementables'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });

    const resetTextMap = {
      'summary-ocr-pct': '—',
      'summary-ocr-detail': 'Sin documento cargado',
      'summary-multa-riesgo': '—',
      'summary-multa-detail': 'Sin documento cargado',
      'summary-usd-status': 'Sin expediente cargado',
      'summary-tc-footer': 'TC: —',
      'cove-fecha-source': '',
      'cove-expediente-count': '0',
      'cove-expediente-source': '',
      'lineage-step1-meta': '—',
      'lineage-step2-meta': '—',
      'lineage-step3-meta': '—',
      'cove-cadena-original': '|TOCE.IMP|... — Completa o carga un expediente para construir la Cadena Original (Cove02.xsl)',
      'code-cove-xml': '<oxml:solicitarRecibirCoveServicio xmlns:oxml="http://www.ventanillaunica.gob.mx/cove/ws/oxml/">...</oxml:solicitarRecibirCoveServicio>'
    };
    Object.entries(resetTextMap).forEach(([id, txt]) => {
      const el = document.getElementById(id);
      if (el) el.textContent = txt;
    });

    ['edoc-tipo-doc', 'edoc-rfc-firmante'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });

    const coveSelBar = document.getElementById('cove-expediente-selector-bar');
    if (coveSelBar) coveSelBar.classList.add('hidden');
    const coveSel = document.getElementById('cove-expediente-select');
    if (coveSel) coveSel.innerHTML = '';

    if (typeof populateFormInputs === 'function') populateFormInputs();
    if (typeof renderItemsTable === 'function') renderItemsTable();
    if (typeof renderMercanciasTable === 'function') renderMercanciasTable();
    if (typeof updateLiveSummary === 'function') updateLiveSummary();
    if (typeof recalculateMveTotals === 'function') recalculateMveTotals();
    if (typeof updateSatKpiCards === 'function') updateSatKpiCards();
    if (typeof updateSatComparatorTable === 'function') updateSatComparatorTable();

    if (!silent) {
      if (typeof window.resetWorkflowExpedienteProgress === 'function') {
        window.resetWorkflowExpedienteProgress();
      }
      showToast('✓ Datos anteriores borrados. Ya puedes subir tu nueva carpeta o expediente para rectificación.', 'success');
    }
  } finally {
    window._insideLimpiarExpediente = false;
  }
}

async function purgarExpedientesSqlite() {
  try {
    showToast('Limpiando expedientes almacenados en SQLite...', 'info');
    const listado = await apiListarExpedientes({ limit: 200, offset: 0 });
    const items = listado.items || [];
    for (const item of items) {
      await apiEliminarExpediente(item.id);
    }
    limpiarExpedienteActual(true);
    await checkBackendConnection();
    await refreshHistorialYBitacora();
    showToast(`✓ Historial SQLite vaciado (${items.length} expediente(s) previos eliminados). Listo para tus carpetas.`, 'success');
  } catch (err) {
    showToast(`Error al vaciar historial SQLite: ${err.message}`, 'error');
  }
}

async function extraerArchivosDeDataTransfer(dataTransfer) {
  const items = Array.from(dataTransfer?.items || []);
  if (items.length && typeof items[0].webkitGetAsEntry === 'function') {
    const collected = [];

    const readFileEntry = (entry, pathPrefix) =>
      new Promise((resolve) => {
        entry.file(
          (file) => {
            const rel = pathPrefix ? `${pathPrefix}/${file.name}` : (entry.fullPath || file.name).replace(/^\/+/, '');
            try {
              Object.defineProperty(file, '_relativePath', { value: rel, configurable: true });
            } catch (_) {
              file._relativePath = rel;
            }
            collected.push(file);
            resolve();
          },
          () => resolve()
        );
      });

    const readAllDirEntries = (reader) =>
      new Promise((resolve) => {
        const all = [];
        const nextBatch = () => {
          reader.readEntries(
            (batch) => {
              if (!batch || batch.length === 0) resolve(all);
              else {
                all.push(...batch);
                nextBatch();
              }
            },
            () => resolve(all)
          );
        };
        nextBatch();
      });

    const traverse = async (entry, pathPrefix = '') => {
      if (!entry) return;
      if (entry.isFile) {
        await readFileEntry(entry, pathPrefix);
      } else if (entry.isDirectory) {
        const subPrefix = pathPrefix ? `${pathPrefix}/${entry.name}` : entry.name;
        const entries = await readAllDirEntries(entry.createReader());
        for (const child of entries) {
          await traverse(child, subPrefix);
        }
      }
    };

    for (const item of items) {
      const entry = item.webkitGetAsEntry();
      if (entry) await traverse(entry, '');
    }
    if (collected.length > 0) return collected;
  }
  return Array.from(dataTransfer?.files || []);
}

async function empaquetarCarpetaComoZipSiAplica(validFiles) {
  const hasFolderPaths = validFiles.some((f) => {
    const rel = f._relativePath || f.webkitRelativePath || '';
    return rel.includes('/');
  });
  if (!hasFolderPaths || typeof JSZip === 'undefined') {
    return validFiles;
  }

  const firstRel = (validFiles[0]._relativePath || validFiles[0].webkitRelativePath || '').replace(/^\/+/, '');
  const rootFolderName = (firstRel.split('/')[0] || 'CARPETA_EXPEDIENTE').replace(/[^\w.-]+/g, '_');

  const zip = new JSZip();
  for (const f of validFiles) {
    const rel = (f._relativePath || f.webkitRelativePath || f.name).replace(/^\/+/, '');
    zip.file(rel, f);
  }
  const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  return [new File([zipBlob], `${rootFolderName}.zip`, { type: 'application/zip' })];
}

function normalizarFechaIso(raw, { allowCompact = false } = {}) {
  const s = String(raw || '').trim();
  if (!s) return '';

  let y = 0;
  let m = 0;
  let d = 0;
  let match = s.match(/^(\d{4})[-/](\d{2})[-/](\d{2})(?:$|[T\s])/);
  if (match) {
    y = Number(match[1]);
    m = Number(match[2]);
    d = Number(match[3]);
  } else if ((match = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})(?:$|\s)/))) {
    d = Number(match[1]);
    m = Number(match[2]);
    y = Number(match[3]);
  } else if (allowCompact && (match = s.match(/^(20\d{2})(\d{2})(\d{2})$/))) {
    y = Number(match[1]);
    m = Number(match[2]);
    d = Number(match[3]);
  } else if (allowCompact && (match = s.match(/^(\d{2})(\d{2})(20\d{2})$/))) {
    d = Number(match[1]);
    m = Number(match[2]);
    y = Number(match[3]);
  } else {
    return '';
  }

  if (y < 2000 || y > 2035 || m < 1 || m > 12 || d < 1 || d > 31) return '';
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return '';
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function esXmlCuentaGastos(nombre, contenido) {
  const upperName = String(nombre || '').toUpperCase();
  if (upperName.includes('-CG-')) return true;
  const upperTxt = String(contenido || '').toUpperCase();
  return (
    upperTxt.includes('CUENTA DE GASTOS') ||
    upperTxt.includes('HONORARIOS ADUANALES') ||
    upperTxt.includes('SERVICIOS ADUANALES')
  );
}

function extraerMetadatosDeTextoM3(txt) {
  const res = {
    esM3: false,
    tipoOperacion: 'TOCE.IMP',
    patente: '',
    pedimento: '',
    aduana: '',
    cvePedimento: '',
    rfcMx: '',
    tipoCambio: 0,
    nombreMx: '',
    calleMx: '',
    numIntMx: '',
    numExtMx: '',
    cpMx: '',
    municipioMx: '',
    estadoMx: '',
    paisMx: 'MEX',
    fecha505: '',
    fecha506: '',
    folio505: '',
    moneda505: '',
    taxId505: '',
    proveedor505: '',
    facturas505: [],
    partidas551: []
  };
  const lines = String(txt || '').split(/\r?\n/);
  const fechas506PorTipo = {};

  for (const rawLn of lines) {
    const ln = rawLn.trim();
    if (!ln || !ln.includes('|')) continue;
    const p = ln.split('|').map(x => x.trim());
    const rec = p[0];

    if (rec === '501') {
      res.esM3 = true;
      if (p[1]) res.patente = p[1];
      if (p[2]) res.pedimento = p[2];
      if (p[3]) res.aduana = p[3];
      if (p[4] === '2') res.tipoOperacion = 'TOCE.EXP';
      else if (p[4] === '1') res.tipoOperacion = 'TOCE.IMP';
      if (p[5]) res.cvePedimento = p[5];
      if (p[8] || p[7]) res.rfcMx = p[8] || p[7];
      const tc = Number(p[10]);
      if (tc > 0) res.tipoCambio = tc;
      if (p[21]) res.nombreMx = p[21];
      if (p[22]) res.calleMx = p[22];
      if (p[23]) res.numIntMx = p[23];
      if (p[24]) res.numExtMx = p[24];
      if (p[25]) res.cpMx = p[25];
      if (p[26]) res.municipioMx = p[26];
      if (p[27]) res.estadoMx = p[27];
      if (p[28]) res.paisMx = p[28].toUpperCase();
    } else if (rec === '505') {
      res.esM3 = true;
      const f505 = normalizarFechaIso(p[2], { allowCompact: true });
      const folio = p[3] || '';
      const incoterm = p[4] || '';
      const moneda = (p[5] || '').toUpperCase();
      const valorDolares = Number(p[6]) || 0;
      const valorMoneda = Number(p[7]) || 0;

      // Anexo 22 completo (p[8]=pais, p[9]=estado, p[10]=taxId, p[11]=nombre, p[12..16]=domicilio)
      // vs formato corto (<=11 columnas con taxId en p[8] y proveedor en p[9])
      const isShort505 = p.length <= 11 && Boolean(p[8]) && !/^[A-Z]{3}$/i.test(p[8]);
      const paisExt = isShort505 ? '' : (p[8] || '').toUpperCase();
      let estadoExt = isShort505 ? '' : (p[9] || '');
      const taxIdExt = isShort505 ? (p[8] || '') : (p[10] || '');
      const nombreExt = isShort505 ? (p[9] || '') : (p[11] || '');
      const calleExt = isShort505 ? '' : (p[12] || '');
      const numIntExt = isShort505 ? '' : (p[13] || '');
      const numExtExt = isShort505 ? '' : (p[14] || '');
      const cpExt = isShort505 ? '' : (p[15] || '');
      const ciudadEstadoExt = isShort505 ? '' : (p[16] || '');

      let localidadExt = ciudadEstadoExt;
      if (ciudadEstadoExt.includes(',')) {
        const parts = ciudadEstadoExt.split(',').map(x => x.trim()).filter(Boolean);
        localidadExt = parts[0] || ciudadEstadoExt;
        if (!estadoExt && parts[1]) estadoExt = parts[1];
      }

      res.facturas505.push({
        fecha: f505,
        folio,
        incoterm,
        moneda,
        valorDolares,
        valorMoneda,
        paisExt,
        estadoExt,
        taxIdExt,
        nombreExt,
        calleExt,
        numIntExt,
        numExtExt,
        cpExt,
        localidadExt
      });

      if (!res.fecha505 && f505) res.fecha505 = f505;
      if (!res.folio505 && folio) res.folio505 = folio;
      if (!res.moneda505 && moneda) res.moneda505 = moneda;
      if (!res.taxId505 && taxIdExt) res.taxId505 = taxIdExt;
      if (!res.proveedor505 && nombreExt) res.proveedor505 = nombreExt;
    } else if (rec === '506') {
      res.esM3 = true;
      const tipoFecha = String(p[2] || '0').replace(/^0+/, '') || '0';
      const f506 = normalizarFechaIso(p[3], { allowCompact: true });
      if (f506 && !fechas506PorTipo[tipoFecha]) {
        fechas506PorTipo[tipoFecha] = f506;
      }
    } else if (rec === '551') {
      res.esM3 = true;
      const uRaw = String(p[11] || '').trim();
      res.partidas551.push({
        fraccion: p[2] || '',
        secuencia: p[3] || '',
        descripcion: p[5] || '',
        valorComercialMxn: Number(p[8]) || 0,
        valorDolares: Number(p[9]) || 0,
        cantidad: Number(p[10]) || 0,
        unidad: uRaw ? uRaw.padStart(2, '0') : '06',
        paisOrigenDestino: (p[20] || '').toUpperCase()
      });
    }
  }

  for (const tipoPref of ['1', '2', '5']) {
    if (fechas506PorTipo[tipoPref]) {
      res.fecha506 = fechas506PorTipo[tipoPref];
      break;
    }
  }
  if (!res.fecha506) {
    const firstKey = Object.keys(fechas506PorTipo)[0];
    if (firstKey) res.fecha506 = fechas506PorTipo[firstKey];
  }
  return res;
}

function extraerFechaDeTexto(txt) {
  const src = String(txt || '');
  if (!src) return '';

  const labelRe = /(?:fechaExpedicion|FechaTimbrado|fecha\s+de\s+expedici[oó]n|fecha\s+de\s+pago|fecha\s+entrada|fecha\s+emisi[oó]n|fecha\s*[:=]|date\s*[:=])\s*["']?\s*(\d{4}[-/]\d{2}[-/]\d{2}|\d{2}[-/]\d{2}[-/]\d{4}|\d{8})/gi;
  let m;
  while ((m = labelRe.exec(src)) !== null) {
    const norm = normalizarFechaIso(m[1], { allowCompact: true });
    if (norm) return norm;
  }

  const isoRe = /\b(20[0-3]\d[-/]\d{2}[-/]\d{2})\b/g;
  while ((m = isoRe.exec(src)) !== null) {
    const norm = normalizarFechaIso(m[1], { allowCompact: false });
    if (norm) return norm;
  }

  const dmyRe = /\b(\d{2}[-/]\d{2}[-/]20[0-3]\d)\b/g;
  while ((m = dmyRe.exec(src)) !== null) {
    const norm = normalizarFechaIso(m[1], { allowCompact: false });
    if (norm) return norm;
  }
  return '';
}

function extraerFechaDePdfBytes(uint8Array) {
  if (!uint8Array || uint8Array.length === 0) return '';
  let decoded = '';
  const sliceLen = Math.min(uint8Array.length, 1500000);
  const view = uint8Array.subarray(0, sliceLen);
  if (typeof TextDecoder !== 'undefined') {
    decoded = new TextDecoder('latin1').decode(view);
  } else {
    for (let i = 0; i < view.length; i++) decoded += String.fromCharCode(view[i]);
  }

  const metaRe = /\/(?:CreationDate|ModDate)\s*\(\s*D:(\d{8})/gi;
  let m;
  while ((m = metaRe.exec(decoded)) !== null) {
    const norm = normalizarFechaIso(m[1], { allowCompact: true });
    if (norm) return norm;
  }
  return extraerFechaDeTexto(decoded);
}

function extraerFechaDeNombreArchivo(nombre) {
  const s = String(nombre || '');
  if (!s) return '';

  const sepRe = /(?:^|[^\d])(20[0-3]\d)[-_/.](\d{2})[-_/.](\d{2})(?:[^\d]|$)/;
  let m = s.match(sepRe);
  if (m) {
    const norm = normalizarFechaIso(`${m[1]}-${m[2]}-${m[3]}`);
    if (norm) return norm;
  }

  const dmyRe = /(?:^|[^\d])(\d{2})[-_/.](\d{2})[-_/.](20[0-3]\d)(?:[^\d]|$)/;
  m = s.match(dmyRe);
  if (m) {
    const norm = normalizarFechaIso(`${m[1]}-${m[2]}-${m[3]}`);
    if (norm) return norm;
  }

  const compactRe = /(?:^|[^\d])(20[0-3]\d{5}|\d{4}20[0-3]\d)(?:[^\d]|$)/g;
  while ((m = compactRe.exec(s)) !== null) {
    const norm = normalizarFechaIso(m[1], { allowCompact: true });
    if (norm) return norm;
  }
  return '';
}

function _aplicarDomicilioM3(persona, tipoId, ident, nombre, dom) {
  if (!persona) return;
  if (!persona.identificacion && ident) {
    persona.tipoIdentificador = tipoId;
    persona.identificacion = ident;
  }
  if (!persona.nombre && nombre) persona.nombre = nombre;
  if (!persona.domicilio) persona.domicilio = {};
  const d = persona.domicilio;
  if (!d.calle && dom.calle) d.calle = dom.calle;
  if (!d.numeroExterior && dom.numeroExterior) d.numeroExterior = dom.numeroExterior;
  if (!d.numeroInterior && dom.numeroInterior) d.numeroInterior = dom.numeroInterior;
  if (!d.localidad && dom.localidad) d.localidad = dom.localidad;
  if (!d.municipio && dom.municipio) d.municipio = dom.municipio;
  if (!d.entidadFederativa && dom.entidadFederativa) d.entidadFederativa = dom.entidadFederativa;
  if (!d.pais && dom.pais) d.pais = dom.pais;
  if (!d.codigoPostal && dom.codigoPostal) d.codigoPostal = dom.codigoPostal;
}

function _enriquecerCoveConM3(cove, m3, fac505) {
  if (!cove || !m3) return;
  if (!cove.tipoOperacion && m3.tipoOperacion) cove.tipoOperacion = m3.tipoOperacion;
  if ((!cove.patenteAduanal || cove.patenteAduanal.length === 0) && m3.patente) {
    cove.patenteAduanal = [m3.patente];
  }
  if (!cove.tipoCambio && m3.tipoCambio > 0) cove.tipoCambio = m3.tipoCambio;
  if (!cove.fechaExpedicion) cove.fechaExpedicion = fac505?.fecha || m3.fecha505 || m3.fecha506 || '';
  if (!cove.tipoMoneda && fac505?.moneda) cove.tipoMoneda = fac505.moneda;

  const isExpo = cove.tipoOperacion === 'TOCE.EXP';
  const mxRole = isExpo ? cove.emisor : cove.destinatario;
  const extRole = isExpo ? cove.destinatario : cove.emisor;

  _aplicarDomicilioM3(mxRole, '1', m3.rfcMx, m3.nombreMx, {
    calle: m3.calleMx,
    numeroExterior: m3.numExtMx,
    numeroInterior: m3.numIntMx,
    municipio: m3.municipioMx,
    entidadFederativa: m3.estadoMx,
    pais: m3.paisMx || 'MEX',
    codigoPostal: m3.cpMx
  });

  if (fac505) {
    _aplicarDomicilioM3(extRole, '0', fac505.taxIdExt, fac505.nombreExt, {
      calle: fac505.calleExt,
      numeroExterior: fac505.numExtExt,
      numeroInterior: fac505.numIntExt,
      localidad: fac505.localidadExt,
      entidadFederativa: fac505.estadoExt,
      pais: fac505.paisExt,
      codigoPostal: fac505.cpExt
    });
  }
}

const ALLOWED_CUSTOMS_EXTENSIONS = new Set([
  '.pdf', '.xml', '.m3', '.err', '.txt', '.xlsx', '.xls', '.csv'
]);

const GENERIC_RFCS = new Set(['XEXX010101000', 'XAXX010101000', 'SIN_RFC', 'DESC']);

const MONTH_NAME_MAP = {
  ene: 1, enero: 1, jan: 1, january: 1,
  feb: 2, febrero: 2, february: 2,
  mar: 3, marzo: 3, march: 3,
  abr: 4, abril: 4, apr: 4, april: 4,
  may: 5, mayo: 5,
  jun: 6, junio: 6, june: 6,
  jul: 7, julio: 7, jul: 7, july: 7,
  ago: 8, agosto: 8, aug: 8, august: 8,
  sep: 9, sept: 9, septiembre: 9, setiembre: 9, september: 9,
  oct: 10, octubre: 10, october: 10,
  nov: 11, noviembre: 11, november: 11,
  dic: 12, diciembre: 12, dec: 12, december: 12
};

const MATERIAL_STOPWORDS = new Set([
  'PEDIMENTO', 'FACTURA', 'INVOICE', 'MEXICO', 'ADUANA', 'ADUANAS', 'ADUANAL', 'TOTAL', 'CANTIDAD',
  'PRECIO', 'VALOR', 'PESO', 'BRUTO', 'NETO', 'FECHA', 'NUMERO', 'CLIENTE', 'PROVEEDOR', 'DOMICILIO',
  'CALLE', 'COLONIA', 'ESTADO', 'MUNICIPIO', 'LOCALIDAD', 'CODIGO', 'POSTAL', 'IMPORTE', 'MONEDA',
  'DOLARES', 'PESOS', 'ORIGINAL', 'COPIA', 'PAGINA', 'DOCUMENTO', 'COMERCIAL', 'EXPORTACION',
  'IMPORTACION', 'FEDERAL', 'CONTRIBUYENTE', 'REGISTRO', 'SERVICIO', 'ADMINISTRACION', 'TRIBUTARIA',
  'VENTANILLA', 'UNICA', 'ANEXO', 'ARTICULO', 'FRACCION', 'ARANCELARIA', 'UNIDAD', 'MEDIDA',
  'SUBTOTAL', 'DESCUENTO', 'IMPUESTO', 'IMPUESTOS', 'AGENTE', 'PATENTE', 'FOLIO', 'SERIE',
  'CERTIFICADO', 'ORIGEN', 'CALIDAD', 'EMPAQUE', 'LISTA', 'PACKING', 'LIST', 'SHIPPING', 'BILL',
  'LADING', 'WEIGHT', 'GROSS', 'QUANTITY', 'PRICE', 'AMOUNT', 'CURRENCY', 'COUNTRY', 'ORIGIN',
  'DATE', 'PAGE', 'SHIPPER', 'CONSIGNEE', 'NOTIFY', 'ADDRESS', 'PHONE', 'EMAIL', 'TERMS',
  'PAYMENT', 'SIGNATURE', 'COMPANY', 'CORP', 'INC', 'LLC', 'LTD', 'MXN', 'USD', 'EUR',
  'PIEZA', 'PIEZAS', 'KILO', 'KILOS', 'KILOGRAMO', 'KILOGRAMOS', 'LITRO', 'LITROS', 'METRO',
  'METROS', 'TONELADA', 'TONELADAS', 'CAJA', 'CAJAS', 'PALLET', 'PALLETS', 'BULTO', 'BULTOS',
  'CONTENEDOR', 'CONTENEDORES', 'SELLO', 'INCOTERM', 'INCOTERMS', 'CFDI', 'COVE', 'VUCEM',
  'SAAI', 'EDOCUMENT', 'MANIFESTACION', 'HOJA', 'CALCULO', 'DODA', 'PITA', 'CARTA', 'PORTE',
  'ESCRITO', 'CUENTA', 'GASTOS', 'HONORARIOS', 'TIMBRADO', 'FISCAL', 'DIGITAL', 'COMPROBANTE',
  'EMISOR', 'RECEPTOR', 'DESTINATARIO', 'IMPORTADOR', 'EXPORTADOR', 'NOMBRE', 'RAZON', 'SOCIAL',
  'CLAVE', 'FORMA', 'METODO', 'PAGO', 'EXHIBICION', 'TRANSFERENCIA', 'ELECTRONICA', 'TRANSFER',
  'XMLNS', 'SCHEMALOCATION', 'HTTP', 'HTTPS', 'UTF', 'ENCODING', 'VERSION', 'DEFINITIVA',
  'TEMPORAL', 'RETORNO', 'REGIMEN', 'MERCANCIA', 'MERCANCIAS', 'DESCRIPCION', 'DESCRIPTION',
  'MATERIAL', 'COMMODITY', 'PRODUCT', 'PRODUCTO', 'PRODUCTS', 'PARTIDA', 'PARTIDAS', 'ITEMS',
  'ITEM', 'GRADE', 'ALLOY', 'UNIT', 'UNITS', 'PACK', 'PACKAGES', 'CARTON', 'CARTONS',
  'ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE',
  'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE', 'JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'JUNE',
  'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER',
  'ENDOBJ', 'STREAM', 'ENDSTREAM', 'XREF', 'TRAILER', 'STARTXREF', 'FONT', 'TYPE', 'SUBTYPE',
  'FILTER', 'FLATEDECODE', 'LENGTH', 'MEDIABOX', 'RESOURCES', 'PROCSET', 'CONTENTS', 'PARENT',
  'KIDS', 'COUNT', 'CATALOG', 'PAGES', 'CREATIONDATE', 'MODDATE', 'PRODUCER', 'CREATOR',
  'TITLE', 'AUTHOR', 'SUBJECT', 'HELVETICA', 'ARIAL', 'TIMES', 'ROMAN', 'TRUE', 'FALSE',
  'NULL', 'NONE', 'FROM', 'WITH', 'THIS', 'THAT', 'PARA', 'COMO', 'DESDE', 'HASTA', 'CUAL',
  'ENTRE', 'SOBRE', 'TODO', 'TODOS', 'BAJO', 'PROTESTA', 'DECIR', 'VERDAD', 'EXPEDICION',
  'EMISION', 'ENTREGA', 'EMBARQUE', 'GUIA', 'TRANSPORTISTA', 'ADUANALES', 'ELECTRONICO',
  'ACUSE', 'RECIBO', 'VALIDACION', 'PREVALIDACION', 'SANCION', 'MULTA', 'TIEMPO'
]);

const SHORT_MATERIAL_CODES = new Set(['304', '316', 'PVC', 'ABS', 'PET', 'PCB', 'LED', 'MDF', 'A36', 'SAE', 'CNC']);

function _obtenerExtensionLower(filename) {
  const clean = String(filename || '').trim().toLowerCase();
  const lastDot = clean.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === clean.length - 1) return '';
  return clean.slice(lastDot);
}

function _esExtensionAduanalValida(extLower) {
  if (!extLower) return false;
  if (ALLOWED_CUSTOMS_EXTENSIONS.has(extLower)) return true;
  return /^\.\d{3}$/.test(extLower);
}

function _decodificarBytesTexto(u8, encoding = 'utf-8', maxBytes = 600000) {
  if (!u8 || u8.length === 0) return '';
  const slice = u8.length > maxBytes ? u8.subarray(0, maxBytes) : u8;
  if (typeof TextDecoder !== 'undefined') {
    try {
      return new TextDecoder(encoding).decode(slice);
    } catch (_) { }
  }
  let out = '';
  for (let i = 0; i < slice.length; i++) out += String.fromCharCode(slice[i]);
  return out;
}

function _parseFlexibleDateString(raw) {
  const direct = normalizarFechaIso(raw, { allowCompact: true });
  if (direct) return direct;
  const s = String(raw || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  if (!s) return '';

  let m = s.match(/^(\d{1,2})\s*[-\/\s]\s*(?:de\s+)?([a-z]{3,10})\s*[-\/\s,]*(?:de(?:l)?\s+)?(20\d{2})$/i);
  if (m && MONTH_NAME_MAP[m[2]]) {
    return normalizarFechaIso(`${m[3]}-${String(MONTH_NAME_MAP[m[2]]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`);
  }
  m = s.match(/^([a-z]{3,10})\s+(\d{1,2}),?\s+(20\d{2})$/i);
  if (m && MONTH_NAME_MAP[m[1]]) {
    return normalizarFechaIso(`${m[3]}-${String(MONTH_NAME_MAP[m[1]]).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`);
  }
  return '';
}

function _extraerTodasLasFechasDeTexto(txt) {
  const src = String(txt || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (!src) return { dates: [], primaryDate: '' };

  const labeledDates = [];
  const allDates = [];
  const addDate = (iso, isLabeled = false) => {
    if (!iso) return;
    if (!allDates.includes(iso)) allDates.push(iso);
    if (isLabeled && !labeledDates.includes(iso)) labeledDates.push(iso);
  };

  const labelRe = /(?:fecha\s*(?:de)?\s*(?:expedicion|emision|timbrado|pago|entrada|cruce|documento|factura)?|invoice\s*date|issue\s*date|ship(?:ping)?\s*date|date\s*of\s*issue|bl\s*date|fecha|date)\s*[:=\s"']*(\d{4}[-/]\d{2}[-/]\d{2}|\d{2}[-/]\d{2}[-/]\d{4}|\d{8}|\d{1,2}\s*(?:de\s+)?[a-z]{3,10}\s*(?:de\s+)?,?\s*20\d{2}|[a-z]{3,10}\s+\d{1,2},?\s+20\d{2})/gi;
  let m;
  while ((m = labelRe.exec(src)) !== null) {
    addDate(_parseFlexibleDateString(m[1]), true);
  }

  const isoRe = /\b(20[0-3]\d[-/]\d{2}[-/]\d{2})\b/g;
  while ((m = isoRe.exec(src)) !== null) {
    addDate(normalizarFechaIso(m[1], { allowCompact: false }), false);
  }

  const dmyRe = /\b(\d{2}[-/]\d{2}[-/]20[0-3]\d)\b/g;
  while ((m = dmyRe.exec(src)) !== null) {
    addDate(normalizarFechaIso(m[1], { allowCompact: false }), false);
  }

  const textDmyRe = /\b(\d{1,2}\s*[-\/\s]\s*(?:de\s+)?[a-z]{3,10}\s*[-\/\s,]*(?:de(?:l)?\s+)?20[0-3]\d)\b/gi;
  while ((m = textDmyRe.exec(src)) !== null) {
    addDate(_parseFlexibleDateString(m[1]), false);
  }

  const textMdyRe = /\b([a-z]{3,10}\s+\d{1,2},?\s+20[0-3]\d)\b/gi;
  while ((m = textMdyRe.exec(src)) !== null) {
    addDate(_parseFlexibleDateString(m[1]), false);
  }

  return {
    dates: allDates,
    primaryDate: labeledDates[0] || allDates[0] || ''
  };
}

function _diasEntreFechasIso(isoA, isoB) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoA || '')) || !/^\d{4}-\d{2}-\d{2}$/.test(String(isoB || ''))) {
    return Infinity;
  }
  const tA = Date.parse(`${isoA}T00:00:00Z`);
  const tB = Date.parse(`${isoB}T00:00:00Z`);
  if (Number.isNaN(tA) || Number.isNaN(tB)) return Infinity;
  return Math.round(Math.abs(tA - tB) / 86400000);
}

function _extraerFraccionesArancelarias(txt) {
  const src = String(txt || '');
  const found = new Set();
  const isLikelyDate = (digits) => /^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/.test(digits);

  let m;
  const dottedRe = /\b(\d{4})[.\s-](\d{2})[.\s-](\d{2})\b/g;
  while ((m = dottedRe.exec(src)) !== null) {
    const code = `${m[1]}${m[2]}${m[3]}`;
    if (!isLikelyDate(code)) found.add(code);
  }

  const labeledRe = /(?:FRACCI[OÓ]N(?:\s*ARANCELARIA)?|HS\s*CODE|HTS|TARIFF(?:\s*CODE)?|NICO|SUBPARTIDA)\s*[:#|\-\s]*(\d{8})\b/gi;
  while ((m = labeledRe.exec(src)) !== null) {
    if (!isLikelyDate(m[1])) found.add(m[1]);
  }
  return Array.from(found);
}

function _extraerReferenciasComerciales(txt) {
  const src = String(txt || '');
  const found = new Set();
  const pushRef = (raw) => {
    const clean = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9\-\/]/g, '');
    if (clean.length < 4 || clean.length > 26) return;
    if (!/\d/.test(clean)) return;
    if (/^\d{7}$/.test(clean)) return;
    if (/^(?:19|20)\d{6}$/.test(clean)) return;
    found.add(clean);
  };

  let m;
  const refRe = /(?:INVOICE|FACTURA|REMISI[OÓ]N|PURCHASE\s*ORDER|ORDEN\s*DE\s*COMPRA|BILL\s*OF\s*LADING|CARTA\s*PORTE|AWB|GU[IÍ]A|B\/?L)\s*(?:NO\.?|NUM\.?|N[UÚ]MERO|#|:)?\s*[:#\-\s]*([A-Z0-9][A-Z0-9\-\/]{3,24})\b/gi;
  while ((m = refRe.exec(src)) !== null) pushRef(m[1]);

  const prefixedRe = /\b((?:INV|FAC|FACT|PO|BL|AWB|GUIA|REM)[-_][A-Z0-9\-]{3,20})\b/gi;
  while ((m = prefixedRe.exec(src)) !== null) pushRef(m[1]);

  return Array.from(found);
}

function _extraerTokensMaterial(txt, extraTexts = []) {
  const weights = new Map();
  const ingestText = (chunk, weight) => {
    const norm = String(chunk || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
    const rawTokens = norm.match(/\b[A-Z0-9]{3,20}\b/g) || [];
    for (const tok of rawTokens) {
      if (MATERIAL_STOPWORDS.has(tok)) continue;
      if (/^\d+$/.test(tok) && !SHORT_MATERIAL_CODES.has(tok)) continue;
      if (tok.length < 4 && !SHORT_MATERIAL_CODES.has(tok)) continue;
      if (/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(tok)) continue;
      if (/^COVE[A-Z0-9]{6,}$/.test(tok)) continue;
      if (/^(?:19|20)\d{2}$/.test(tok)) continue;
      if (/^[0-9A-F]{8,}$/.test(tok)) continue;
      weights.set(tok, (weights.get(tok) || 0) + weight);
    }
  };

  (extraTexts || []).forEach(t => ingestText(t, 4));
  const lines = String(txt || '').split(/\r?\n/);
  for (const ln of lines) {
    const isMaterialLine = /(?:DESCRIP|MATERIAL|MERCAN|COMMODITY|PRODUCT|PARTIDA|GRADE|ALLOY|ITEM|GOODS|ESPECIFIC)/i.test(ln);
    ingestText(ln, isMaterialLine ? 3 : 1);
  }

  const sorted = Array.from(weights.entries())
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .map(e => e[0]);

  const tokens = sorted.slice(0, 25);
  return {
    tokens,
    preview: tokens.slice(0, 4).join(' · ')
  };
}

function _detectarCarpetaNormativaPorContenido(txt, filename = '') {
  const combined = `${filename || ''}\n${txt || ''}`;
  if (/\b(PACKING\s*LIST|LISTA\s*DE\s*EMPAQUE|BILL\s*OF\s*LADING|AIR\s*WAYBILL|CARTA\s*PORTE|GU[IÍ]A\s*A[EÉ]REA|CONOCIMIENTO\s*DE\s*EMBARQUE)\b/i.test(combined)) {
    return '04_Transporte_Logistica_y_Empaque';
  }
  if (/\b(MILL\s*TEST\s*REPORT|CERTIFICATE\s*OF\s*ANALYSIS|CERTIFICADO\s*DE\s*CALIDAD|CERTIFICADO\s*DE\s*ORIGEN|CERTIFICATION\s*OF\s*ORIGIN|T-?MEC|USMCA|MANIFESTACI[OÓ]N\s*DE\s*VALOR|HOJA\s*DE\s*C[AÁ]LCULO)\b/i.test(combined)) {
    return '05_Valoracion_Art59_Origen_y_Calidad';
  }
  if (/\b(ACUSE\s*DE\s*VALOR|COMPROBANTE\s*DE\s*VALOR\s*ELECTR[OÓ]NICO|COMPROBANTE\s*VALOR\s*ELECTRONICO|E-?DOCUMENT|ACUSE\s*DE\s*EDOCUMENT)\b/i.test(combined)) {
    return '03_Declaraciones_VUCEM_COVE_y_eDoc';
  }
  if (/\b(COMMERCIAL\s*INVOICE|FACTURA\s*COMERCIAL|COMPROBANTE\s*FISCAL\s*DIGITAL|CUENTA\s*DE\s*GASTOS)\b/i.test(combined)) {
    return '02_Valor_Comercial_y_CFDI';
  }
  if (/\b(NUM\.?\s*PEDIMENTO|PEDIMENTO\s*DE\s*IMPORTACI[OÓ]N|PEDIMENTO\s*DE\s*EXPORTACI[OÓ]N|DISPOSITIVO\s*TECNOL[OÓ]GICO\s*PITA)\b/i.test(combined) || /^501\|/m.test(txt || '')) {
    return '01_Pedimento_y_Despacho_SAAI';
  }
  return '';
}

async function _extraerTextoPdfProfundo(u8) {
  const latinTxt = _decodificarBytesTexto(u8, 'latin1', 600000);
  const metaDates = [];
  const metaRe = /\/(?:CreationDate|ModDate)\s*\(\s*D:(\d{8})/gi;
  let mm;
  while ((mm = metaRe.exec(latinTxt)) !== null) {
    const iso = normalizarFechaIso(mm[1], { allowCompact: true });
    if (iso && !metaDates.includes(iso)) metaDates.push(iso);
  }

  const bodyNoMeta = latinTxt.replace(/\/(?:CreationDate|ModDate)\s*\([^)]*\)/gi, ' ');
  const chunks = [bodyNoMeta];

  const parenRe = /\(([^()\\]{3,160})\)/g;
  const literalFragments = [];
  let pm;
  while ((pm = parenRe.exec(bodyNoMeta)) !== null && literalFragments.length < 1500) {
    if (/[A-Za-z0-9]/.test(pm[1])) literalFragments.push(pm[1]);
  }
  if (literalFragments.length > 0) chunks.push(literalFragments.join(' '));

  if (typeof DecompressionStream !== 'undefined' && typeof Response !== 'undefined') {
    let searchFrom = 0;
    let streamsChecked = 0;
    while (streamsChecked < 24) {
      const sIdx = latinTxt.indexOf('stream', searchFrom);
      if (sIdx < 0) break;
      const eIdx = latinTxt.indexOf('endstream', sIdx + 6);
      if (eIdx < 0) break;
      searchFrom = eIdx + 9;
      streamsChecked += 1;

      let startByte = sIdx + 6;
      if (u8[startByte] === 13 && u8[startByte + 1] === 10) startByte += 2;
      else if (u8[startByte] === 10 || u8[startByte] === 13) startByte += 1;
      if (eIdx <= startByte || eIdx - startByte > 300000) continue;

      try {
        const compressedSlice = u8.subarray(startByte, eIdx);
        const ds = new DecompressionStream('deflate');
        const writer = ds.writable.getWriter();
        writer.write(compressedSlice).catch(() => { });
        writer.close().catch(() => { });
        const decompBuf = await new Response(ds.readable).arrayBuffer();
        const decompTxt = _decodificarBytesTexto(new Uint8Array(decompBuf), 'latin1', 200000);
        const ops = [];
        let om;
        const opRe = /\(([^()\\]{2,180})\)/g;
        while ((om = opRe.exec(decompTxt)) !== null && ops.length < 1200) {
          ops.push(om[1]);
        }
        chunks.push(ops.length > 0 ? ops.join(' ') : decompTxt);
      } catch (_) { }
    }
  }

  return {
    text: chunks.join('\n').slice(0, 450000),
    metaDates
  };
}

async function _extraerTextoXlsx(u8) {
  if (!u8 || u8.length === 0 || typeof JSZip === 'undefined') return '';
  try {
    const zip = await JSZip.loadAsync(u8);
    const out = [];
    const shared = zip.file('xl/sharedStrings.xml');
    if (shared) {
      const sXml = await shared.async('string');
      out.push(sXml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    }
    const sheets = Object.keys(zip.files)
      .filter(n => /^xl\/worksheets\/sheet\d+\.xml$/i.test(n) && !zip.files[n].dir)
      .sort()
      .slice(0, 4);
    for (const shName of sheets) {
      const shXml = await zip.files[shName].async('string');
      out.push(shXml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    }
    return out.join('\n').slice(0, 300000);
  } catch (_) {
    return '';
  }
}

function _extraerRfcsDeTexto(txt) {
  const found = new Set();
  const matches = String(txt || '').toUpperCase().match(/\b([A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3})\b/g) || [];
  matches.forEach(rfc => {
    if (!GENERIC_RFCS.has(rfc) && !/^COVE\d/i.test(rfc)) found.add(rfc);
  });
  return Array.from(found);
}

function _extraerPistasTextoAduanal(txt, allowFilenameTokens = false) {
  const s = String(txt || '');
  let pedimento = '';
  let cvePedimento = '';
  const mPedLabel = s.match(/NUM\.?\s*PEDIMENTO[:\s#|]*(?:\d{2}\s+\d{4}\s*)?(\d{7})\b/i);
  if (mPedLabel) {
    pedimento = mPedLabel[1];
  } else {
    const mPedPat = s.match(/\b\d{2}\s+\d{4}\s+(\d{7})\b/);
    if (mPedPat) pedimento = mPedPat[1];
  }
  if (!pedimento && allowFilenameTokens) {
    const mFilePed =
      s.match(/(?:^|[_\-\s/])(?:PED|EXP|PEDIMENTO)[_\-]?(\d{7})(?:[^\d]|$)/i) ||
      s.match(/(?:^|\/)m(\d{7})\.\d{3}(?:$)/i);
    if (mFilePed) pedimento = mFilePed[1];
  }

  const mCve = s.match(/(?:CVE\.?\s*PEDIMENTO|CLAVE\s*PED)[:\s#|]*\b(A1|IN|V1|RT|R1|AF|F4|BO)\b/i);
  if (mCve) cvePedimento = mCve[1].toUpperCase();

  const rfcs = _extraerRfcsDeTexto(s);
  const coveMatches = s.toUpperCase().match(/\b(COVE[A-Z0-9]{6,})\b/g) || [];
  return {
    pedimento,
    cvePedimento,
    rfcs,
    coveFolios: Array.from(new Set(coveMatches))
  };
}

function _limpiarTokenCarpetaMovimiento(valor, fallback = 'MOVIMIENTO') {
  const clean = String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || fallback;
}

function _extraerSegmentosCarpetaSinNormativas(rutaStr) {
  const norm = String(rutaStr || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!norm.includes('/')) return [];
  const parts = norm.split('/').filter(Boolean);
  if (parts.length <= 1) return [];
  const dirs = parts.slice(0, -1);
  return dirs.filter(seg => !/^0[1-5]_/.test(seg) && seg.toUpperCase() !== '99_DOCUMENTOS_CON_ERROR_O_NO_PERTENECEN');
}

function _mergeUniqueArray(target, items) {
  (items || []).forEach(v => {
    if (v && !target.includes(v)) target.push(v);
  });
}

async function _sha256HexFromUint8(u8) {
  if (!u8 || u8.length === 0) return '';
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
      const copy = new Uint8Array(u8.length);
      copy.set(u8);
      const buf = await crypto.subtle.digest('SHA-256', copy.buffer);
      return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    }
  } catch (_) { }
  return '';
}

async function _desempaquetarZipLocal(zipSource, sourceZipName, prefixPath = '', depth = 0) {
  const unpacked = [];
  if (depth > 3 || typeof JSZip === 'undefined') return unpacked;
  try {
    const zip = await JSZip.loadAsync(zipSource);
    const zipNames = Object.keys(zip.files).sort();
    for (const zPath of zipNames) {
      const zObj = zip.files[zPath];
      if (zObj.dir) continue;
      const baseName = zPath.split('/').pop() || zPath;
      if (esBasuraSistemaOperativo({ name: baseName, size: 1 }, zPath)) continue;
      const combinedRel = prefixPath ? `${prefixPath}::${zPath}` : zPath;
      if (baseName.toLowerCase().endsWith('.zip')) {
        try {
          const nestedU8 = await zObj.async('uint8array');
          const nested = await _desempaquetarZipLocal(nestedU8, baseName, combinedRel, depth + 1);
          unpacked.push(...nested);
          continue;
        } catch (nestedErr) {
          console.warn('No se pudo descomprimir ZIP anidado:', baseName, nestedErr);
        }
      }
      unpacked.push({
        name: baseName,
        relPath: combinedRel,
        sourceZip: sourceZipName,
        sha256: '',
        byteLength: null,
        getText: () => zObj.async('string'),
        getUint8: () => zObj.async('uint8array')
      });
    }
  } catch (err) {
    console.warn('No se pudo inspeccionar ZIP localmente:', sourceZipName, err);
  }
  return unpacked;
}

function _extraerCoveDeTextoPdf(pdfText, entry = null) {
  const rawName = String(entry?.name || '');
  const txt = String(pdfText || '');
  const looksLikeCovePdf = /\bCOVE\b|informaci[oó]n de valor y de comercializaci[oó]n|acuse de valor|TOCE\.(IMP|EXP)/i.test(`${rawName}\n${txt}`);
  if (!looksLikeCovePdf) return null;

  const pick = (re) => {
    const m = txt.match(re);
    return m ? String(m[1] || '').trim() : '';
  };

  const tipoOpRaw = pick(/\b(TOCE\.(?:IMP|EXP))\b/i).toUpperCase();
  const tipoOperacion = tipoOpRaw || (/EXPORTACI[ÓO]N/i.test(txt) && !/IMPORTACI[ÓO]N/i.test(txt) ? 'TOCE.EXP' : 'TOCE.IMP');
  const figMatch = txt.match(/Tipo\s*(?:de\s*)?Figura\s*[:|]?\s*([1-4])\b/i);
  const tipoFigura = figMatch ? figMatch[1] : (tipoOperacion === 'TOCE.EXP' ? '4' : '1');
  const coveFolio = pick(/(?:Acuse\s*COVE|Folio\s*COVE|Folio\s*Acuse|COVE)\s*[:#]?\s*(COVE[A-Z0-9-]{4,30})/i).toUpperCase();
  const numeroFactura = pick(/(?:No\.?\s*Factura(?:\s*Original)?|Factura\s*\/\s*UUID|Factura\s*Original)\s*[:#]?\s*([A-Z0-9][A-Z0-9._\/-]{2,45})/i);
  const fechaExp = normalizarFechaIso(pick(/(?:Fecha\s*(?:de\s*)?Exp(?:edici[oó]n|\.)?)\s*[:#]?\s*([^\n\r]{6,24})/i)) || extraerFechaDeTexto(txt) || '';
  const moneda = pick(/(?:Moneda(?:\s*\/\s*T\.?C\.?)?|Tipo\s*Moneda)\s*[:#]?\s*([A-Z]{3})\b/i).toUpperCase() || (/\bUSD\b/i.test(txt) ? 'USD' : '');
  const tcStr = pick(/(?:\bTC\b|Tipo\s*(?:de\s*)?Cambio)\s*[:#]?\s*(\d{1,3}(?:\.\d{1,6})?)/i);
  const patente = pick(/Patente\s*Aduanal\s*[:#]?\s*(\d{4})\b/i);
  const correo = pick(/([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i);

  const rfcs = Array.from(new Set((txt.toUpperCase().match(/\b[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}\b/g) || []).filter(r => !GENERIC_RFCS.has(r) && !/^COVE\d/i.test(r))));
  const pedMatch = txt.match(/(?:Pedimento|Ped\.?)\s*[:#]?\s*(?:\d{2}\s+\d{2}\s+\d{4}\s+)?(\d{7})\b/i);
  const isExpo = tipoOperacion === 'TOCE.EXP';
  const rfcMx = entry?._hint?.rfcs?.[0] || rfcs[0] || '';
  const emisorNombre = pick(/(?:Emisor\s*\/\s*Proveedor|Raz[oó]n\s*Social\s*Emisor)\s*[:\n\r]+\s*([^\n\r]{3,90})/i);
  const destNombre = pick(/(?:Destinatario\s*\/\s*Importador|Raz[oó]n\s*Social\s*Destinatario)\s*[:\n\r]+\s*([^\n\r]{3,90})/i);
  const emisorId = pick(/(?:Tax\s*ID\s*Emisor|RFC\s*\/\s*Tax\s*ID\s*Emisor)\s*[:#]?\s*([A-Z0-9-]{4,25})/i);

  if (!coveFolio && !numeroFactura && !rfcMx && !emisorNombre && !destNombre) {
    return null;
  }

  const base = typeof _createBlankCoveRecord === 'function' ? _createBlankCoveRecord() : {
    tipoOperacion,
    tipoFigura,
    numeroFacturaOriginal: '',
    fechaExpedicion: '',
    tipoMoneda: '',
    tipoCambio: '',
    correoElectronico: '',
    observaciones: '',
    rfcConsulta: [],
    patenteAduanal: [],
    factura: { subdivision: '0', certificadoOrigen: '0', numeroExportadorAutorizado: '' },
    emisor: { tipoIdentificador: '0', identificacion: '', nombre: '', apellidoPaterno: '', apellidoMaterno: '', domicilio: { calle: '', numeroExterior: '', numeroInterior: '', colonia: '', localidad: '', municipio: '', entidadFederativa: '', pais: '', codigoPostal: '' } },
    destinatario: { tipoIdentificador: '1', identificacion: '', nombre: '', apellidoPaterno: '', apellidoMaterno: '', domicilio: { calle: '', numeroExterior: '', numeroInterior: '', colonia: '', localidad: '', municipio: '', entidadFederativa: '', pais: '', codigoPostal: '' } },
    mercancias: []
  };

  base.tipoOperacion = tipoOperacion;
  base.tipoFigura = tipoFigura;
  base.numeroFacturaOriginal = numeroFactura || coveFolio || '';
  base.fechaExpedicion = fechaExp;
  if (moneda) base.tipoMoneda = moneda;
  if (tcStr && Number(tcStr) > 0) base.tipoCambio = Number(tcStr);
  if (patente) base.patenteAduanal = [patente];
  if (correo) base.correoElectronico = correo;

  if (isExpo) {
    if (rfcMx) {
      base.emisor.tipoIdentificador = '1';
      base.emisor.identificacion = rfcMx;
    }
    if (emisorNombre) base.emisor.nombre = emisorNombre;
    if (emisorId && !base.emisor.identificacion) base.emisor.identificacion = emisorId;
    if (destNombre) base.destinatario.nombre = destNombre;
  } else {
    if (emisorId) base.emisor.identificacion = emisorId;
    if (emisorNombre) base.emisor.nombre = emisorNombre;
    if (rfcMx) {
      base.destinatario.tipoIdentificador = '1';
      base.destinatario.identificacion = rfcMx;
    }
    if (destNombre) base.destinatario.nombre = destNombre;
  }

  base._isGeneratedCove = true;
  base._sourceKind = 'COVE_PDF';
  base._coveFolio = coveFolio || '';
  base._sourceLabel = rawName ? `Acuse COVE PDF (${rawName})` : 'Acuse COVE PDF';
  base._sourceRelPath = entry?.relPath || rawName || '';
  base._sourceName = rawName;
  base._sourceSha256 = entry?.sha256 || '';
  base._sourceZip = entry?.sourceZip || '';
  base._pedimentoHint = entry?._hint?.pedimento || (pedMatch ? pedMatch[1] : '') || '';
  return base;
}
window._extraerCoveDeTextoPdf = _extraerCoveDeTextoPdf;

async function inspeccionarArchivosExpedienteLocal(files) {
  const meta = {
    fechaExpedicion: '',
    fechaFuente: '',
    folio505: '',
    moneda505: '',
    taxId505: '',
    proveedor505: '',
    m3: null,
    m3List: [],
    coveList: [],
    satCfdiList: [],
    selectedIndex: 0,
    satCfdiByUuid: {},
    sourceLabel: '',
    fileHints: {},
    fileHintsBySha256: {},
    sourceZips: []
  };

  const sourceZipSet = new Set();
  const entries = [];
  for (const f of files || []) {
    const rel = f._relativePath || f.webkitRelativePath || f.name;
    const lower = String(f.name || '').toLowerCase();
    if (lower.endsWith('.zip') && typeof JSZip !== 'undefined') {
      sourceZipSet.add(f.name);
      const zipEntries = await _desempaquetarZipLocal(f, f.name, '', 0);
      if (zipEntries.length > 0) {
        entries.push(...zipEntries);
        continue;
      }
    }
    entries.push({
      name: f.name,
      relPath: rel,
      sourceZip: '',
      sha256: '',
      byteLength: Number(f.size) || null,
      getText: () => f.text(),
      getUint8: async () => new Uint8Array(await f.arrayBuffer())
    });
  }
  meta.sourceZips = Array.from(sourceZipSet);

  const ensureHint = (e) => {
    const ext = _obtenerExtensionLower(e.name);
    const keyPath = _normPathLower(e.relPath || e.name);
    const keyZipPath = e.sourceZip ? _normPathLower(`${e.sourceZip}/${e.relPath || e.name}`) : '';
    const keyBase = _basenameLower(e.name);
    const nameHints = _extraerPistasTextoAduanal(e.relPath || e.name, true);
    const nameDates = _extraerTodasLasFechasDeTexto(e.relPath || e.name);
    const hint = {
      name: e.name,
      relPath: e.relPath || e.name,
      sourceZip: e.sourceZip || '',
      extension: ext,
      byteLength: null,
      sha256: '',
      isForeignExtension: !_esExtensionAduanalValida(ext),
      isCorrupt: false,
      corruptReason: '',
      isUnrelatedXml: false,
      pedimento: nameHints.pedimento,
      cvePedimento: nameHints.cvePedimento,
      rfcs: [...nameHints.rfcs],
      coveFolios: [...nameHints.coveFolios],
      dates: [...nameDates.dates],
      primaryDate: nameDates.primaryDate,
      metaDates: [],
      fracciones: [],
      invoiceRefs: [],
      materialTokens: [],
      materialPreview: '',
      supplierTokens: [],
      contentFolderHint: '',
      dirSegments: _extraerSegmentosCarpetaSinNormativas(String(e.relPath || e.name).replace(/::/g, '/'))
    };
    if (keyPath) meta.fileHints[keyPath] = hint;
    if (keyZipPath) meta.fileHints[keyZipPath] = hint;
    if (keyBase && !meta.fileHints[keyBase]) meta.fileHints[keyBase] = hint;
    e._hint = hint;
    return hint;
  };

  const enriquecerHintConContenido = (hint, txt, extraMaterialTexts = [], metaDates = []) => {
    if (!hint) return;
    const fRes = _extraerTodasLasFechasDeTexto(txt);
    _mergeUniqueArray(hint.dates, fRes.dates);
    if (!hint.primaryDate && fRes.primaryDate) hint.primaryDate = fRes.primaryDate;
    if (Array.isArray(metaDates) && metaDates.length > 0) {
      _mergeUniqueArray(hint.metaDates, metaDates);
    }

    const pHints = _extraerPistasTextoAduanal(txt, false);
    if (!hint.pedimento && pHints.pedimento) hint.pedimento = pHints.pedimento;
    if (!hint.cvePedimento && pHints.cvePedimento) hint.cvePedimento = pHints.cvePedimento;
    _mergeUniqueArray(hint.rfcs, pHints.rfcs);
    _mergeUniqueArray(hint.coveFolios, pHints.coveFolios);

    _mergeUniqueArray(hint.fracciones, _extraerFraccionesArancelarias(txt));
    _mergeUniqueArray(hint.invoiceRefs, _extraerReferenciasComerciales(txt));

    const mat = _extraerTokensMaterial(txt, extraMaterialTexts);
    if (mat.tokens.length > 0) {
      _mergeUniqueArray(hint.materialTokens, mat.tokens);
      hint.materialPreview = hint.materialTokens.slice(0, 4).join(' · ');
    }
    if (!hint.contentFolderHint) {
      hint.contentFolderHint = _detectarCarpetaNormativaPorContenido(txt, hint.name);
    }
  };

  for (const e of entries) {
    const hint = ensureHint(e);
    const u8 = await e.getUint8().catch(() => null);
    hint.byteLength = u8 ? u8.length : 0;
    e.byteLength = hint.byteLength;
    if (!u8 || u8.length === 0) {
      hint.isCorrupt = true;
      hint.corruptReason = 'Archivo vacío (0 bytes) o dañado';
      continue;
    }
    e._cachedU8 = u8;
    const shaHex = await _sha256HexFromUint8(u8);
    if (shaHex) {
      e.sha256 = shaHex;
      hint.sha256 = shaHex;
      meta.fileHintsBySha256[shaHex] = hint;
    }

    if (hint.extension === '.pdf') {
      const headerTxt = _decodificarBytesTexto(u8, 'latin1', 1024);
      if (!headerTxt.includes('%PDF-')) {
        hint.isCorrupt = true;
        hint.corruptReason = 'PDF dañado o cabecera %PDF- inválida';
        continue;
      }
      e._cachedU8 = u8;
      const pdfExtracted = await _extraerTextoPdfProfundo(u8);
      e._cachedPdfText = pdfExtracted.text || '';
      enriquecerHintConContenido(hint, pdfExtracted.text, [], pdfExtracted.metaDates);
      if (!hint.primaryDate && pdfExtracted.metaDates.length > 0) {
        hint.primaryDate = pdfExtracted.metaDates[0];
        _mergeUniqueArray(hint.dates, pdfExtracted.metaDates);
      }
    } else if (hint.extension === '.xml') {
      const txt = _decodificarBytesTexto(u8, 'utf-8', 600000);
      e._cachedText = txt;
      const trimmed = txt.trim();
      let xmlBad = !trimmed.startsWith('<') || !trimmed.includes('>') || !/<[a-zA-Z_:][\w:.-]*[\s/>]/.test(trimmed);
      if (!xmlBad && typeof DOMParser !== 'undefined') {
        try {
          const docXml = new DOMParser().parseFromString(txt, 'application/xml');
          if (docXml.getElementsByTagName('parsererror').length > 0) xmlBad = true;
        } catch (_) {
          xmlBad = true;
        }
      }
      if (xmlBad) {
        hint.isCorrupt = true;
        hint.corruptReason = 'XML mal formado o archivo corrupto';
        continue;
      }
      const lowerTxt = txt.toLowerCase();
      const hasCustomsTag = /(cfdi|comprobante|cove|ventanillaunica|pedimento|edocument|recibo|envio|tfd:|factura|vucem)/i.test(lowerTxt);
      if (!hasCustomsTag) {
        hint.isUnrelatedXml = true;
      }
      const extraXmlTexts = [];
      let mDesc;
      const descXmlRe = /<(?:[a-z0-9_]+:)?descripcionGenerica>([^<]+)<|(?:Descripcion|descripcion|Concepto)="([^"]+)"/gi;
      while ((mDesc = descXmlRe.exec(txt)) !== null) {
        extraXmlTexts.push(mDesc[1] || mDesc[2]);
      }
      enriquecerHintConContenido(hint, txt, extraXmlTexts);
    } else if (hint.extension === '.xlsx') {
      const xTxt = await _extraerTextoXlsx(u8);
      if (xTxt) enriquecerHintConContenido(hint, xTxt, [xTxt]);
    } else if (!hint.isForeignExtension) {
      const txt = _decodificarBytesTexto(u8, 'utf-8', 600000);
      e._cachedText = txt;
      enriquecerHintConContenido(hint, txt);
    }
  }

  // 1. Parsear todos los COVE_XML y CFDI_XML comerciales (excluyendo cuenta de gastos -CG-)
  const coveXmlList = [];
  const cfdiList = [];
  let xmlFallbackFecha = '';

  for (const e of entries) {
    const lower = e.name.toLowerCase();
    if (!lower.endsWith('.xml') || e._hint?.isCorrupt || e._hint?.isUnrelatedXml) continue;
    const txt = e._cachedText !== undefined ? e._cachedText : await e.getText().catch(() => '');
    if (!txt) continue;

    if (esXmlCuentaGastos(e.name, txt)) {
      if (!xmlFallbackFecha) xmlFallbackFecha = extraerFechaDeTexto(txt);
      continue;
    }

    if (typeof parseCoveXmlList === 'function') {
      const parsedCoves = parseCoveXmlList(txt);
      if (parsedCoves.length > 0) {
        parsedCoves.forEach(cRec => {
          cRec._sourceLabel = `XML COVE (${e.name})`;
          cRec._sourceRelPath = e.relPath || e.name;
          cRec._sourceName = e.name;
          cRec._sourceSha256 = e.sha256 || '';
          cRec._sourceZip = e.sourceZip || '';
          cRec._pedimentoHint = e._hint?.pedimento || '';
          if (e._hint) {
            if (cRec.fechaExpedicion) {
              _mergeUniqueArray(e._hint.dates, [cRec.fechaExpedicion]);
              e._hint.primaryDate = cRec.fechaExpedicion;
            }
            if (cRec.numeroFacturaOriginal) _mergeUniqueArray(e._hint.invoiceRefs, [String(cRec.numeroFacturaOriginal).toUpperCase()]);
            if (cRec.emisor?.nombre) _mergeUniqueArray(e._hint.supplierTokens, _extraerTokensMaterial(cRec.emisor.nombre).tokens);
            const matTexts = (cRec.mercancias || []).map(m => `${m.descripcionGenerica || ''} ${m.marca || ''} ${m.modelo || ''}`);
            const matRes = _extraerTokensMaterial('', matTexts);
            _mergeUniqueArray(e._hint.materialTokens, matRes.tokens);
            if (e._hint.materialTokens.length > 0) e._hint.materialPreview = e._hint.materialTokens.slice(0, 4).join(' · ');
            [cRec.emisor?.identificacion, cRec.destinatario?.identificacion].filter(Boolean).forEach(r => {
              const up = String(r).trim().toUpperCase();
              if (/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(up) && !GENERIC_RFCS.has(up) && !e._hint.rfcs.includes(up)) {
                e._hint.rfcs.push(up);
              }
            });
          }
          coveXmlList.push(cRec);
        });
        continue;
      }
    }

    if (typeof parseCfdiToCoveRecord === 'function') {
      const cfdiRes = parseCfdiToCoveRecord(txt);
      if (cfdiRes && cfdiRes.cove) {
        cfdiRes.cove._sourceLabel = `CFDI XML (${e.name})`;
        cfdiRes.cove._sourceRelPath = e.relPath || e.name;
        cfdiRes.cove._sourceName = e.name;
        cfdiRes.cove._sourceSha256 = e.sha256 || '';
        cfdiRes.cove._sourceZip = e.sourceZip || '';
        cfdiRes.cove._pedimentoHint = e._hint?.pedimento || '';
        if (cfdiRes.satCfdi) {
          cfdiRes.satCfdi._sourceRelPath = e.relPath || e.name;
          cfdiRes.satCfdi._sourceName = e.name;
          cfdiRes.satCfdi._sourceSha256 = e.sha256 || '';
          cfdiRes.satCfdi._sourceZip = e.sourceZip || '';
          cfdiRes.satCfdi._pedimentoHint = e._hint?.pedimento || '';
          meta.satCfdiList.push(cfdiRes.satCfdi);
        }
        if (e._hint) {
          if (cfdiRes.cove.fechaExpedicion) {
            _mergeUniqueArray(e._hint.dates, [cfdiRes.cove.fechaExpedicion]);
            e._hint.primaryDate = cfdiRes.cove.fechaExpedicion;
          }
          if (cfdiRes.cove.emisor?.nombre) _mergeUniqueArray(e._hint.supplierTokens, _extraerTokensMaterial(cfdiRes.cove.emisor.nombre).tokens);
          const matTexts = (cfdiRes.cove.mercancias || []).map(m => m.descripcionGenerica || '');
          const matRes = _extraerTokensMaterial('', matTexts);
          _mergeUniqueArray(e._hint.materialTokens, matRes.tokens);
          if (e._hint.materialTokens.length > 0) e._hint.materialPreview = e._hint.materialTokens.slice(0, 4).join(' · ');
        }
        cfdiList.push(cfdiRes);
        if (cfdiRes.satCfdi?.uuid) {
          meta.satCfdiByUuid[cfdiRes.satCfdi.uuid.toUpperCase()] = cfdiRes.satCfdi;
        }
        if (cfdiRes.serieFolio && cfdiRes.satCfdi) {
          meta.satCfdiByUuid[cfdiRes.serieFolio.toUpperCase()] = cfdiRes.satCfdi;
        }
        continue;
      }
    }

    if (!xmlFallbackFecha) {
      xmlFallbackFecha = extraerFechaDeTexto(txt);
    }
  }

  // 2. Archivos SAAI M3 (registros 501 / 505 / 506 / 551) y texto plano
  let mergedM3 = null;
  for (const e of entries) {
    const lower = e.name.toLowerCase();
    const isM3Candidate =
      lower.endsWith('.m3') ||
      lower.endsWith('.txt') ||
      lower.endsWith('.err') ||
      /\.\d{3}$/.test(lower) ||
      /^m\d+/.test(lower);
    if (!isM3Candidate || e._hint?.isCorrupt) continue;
    const txt = e._cachedText !== undefined ? e._cachedText : await e.getText().catch(() => '');
    if (!txt) continue;
    const m3Info = extraerMetadatosDeTextoM3(txt);
    if (m3Info.esM3) {
      const m3Dates = [];
      if (m3Info.fecha506) m3Dates.push(m3Info.fecha506);
      if (m3Info.fecha505) m3Dates.push(m3Info.fecha505);
      (m3Info.facturas505 || []).forEach(f => { if (f.fecha) _mergeUniqueArray(m3Dates, [f.fecha]); });
      const m3MatTexts = (m3Info.partidas551 || []).map(p => p.descripcion).filter(Boolean);
      const m3Mat = _extraerTokensMaterial(m3MatTexts.join('\n'), m3MatTexts);
      const m3Fracc = Array.from(new Set((m3Info.partidas551 || []).map(p => String(p.fraccion || '').replace(/\D/g, '')).filter(c => c.length >= 6)));
      const m3InvRefs = Array.from(new Set((m3Info.facturas505 || []).map(f => String(f.folio || '').toUpperCase()).filter(Boolean)));
      const m3Suppliers = Array.from(new Set((m3Info.facturas505 || []).flatMap(f => _extraerTokensMaterial(f.nombreExt || '').tokens)));

      meta.m3List.push({
        ...m3Info,
        relPath: e.relPath || e.name,
        name: e.name,
        sha256: e.sha256 || '',
        sourceZip: e.sourceZip || '',
        dates: m3Dates,
        materialTokens: m3Mat.tokens,
        fracciones: m3Fracc,
        invoiceRefs: m3InvRefs,
        supplierTokens: m3Suppliers
      });
      if (e._hint) {
        if (m3Info.pedimento) e._hint.pedimento = m3Info.pedimento;
        if (m3Info.cvePedimento) e._hint.cvePedimento = m3Info.cvePedimento;
        _mergeUniqueArray(e._hint.dates, m3Dates);
        if (m3Dates[0]) e._hint.primaryDate = m3Dates[0];
        _mergeUniqueArray(e._hint.materialTokens, m3Mat.tokens);
        if (e._hint.materialTokens.length > 0) e._hint.materialPreview = e._hint.materialTokens.slice(0, 4).join(' · ');
        _mergeUniqueArray(e._hint.fracciones, m3Fracc);
        _mergeUniqueArray(e._hint.invoiceRefs, m3InvRefs);
        _mergeUniqueArray(e._hint.supplierTokens, m3Suppliers);
        if (m3Info.rfcMx && !GENERIC_RFCS.has(m3Info.rfcMx.toUpperCase()) && !e._hint.rfcs.includes(m3Info.rfcMx.toUpperCase())) {
          e._hint.rfcs.push(m3Info.rfcMx.toUpperCase());
        }
        m3InvRefs.forEach(cf => _mergeUniqueArray(e._hint.coveFolios, [cf]));
      }
      if (!mergedM3) {
        mergedM3 = m3Info;
      } else {
        mergedM3.facturas505.push(...m3Info.facturas505);
        mergedM3.partidas551.push(...m3Info.partidas551);
      }
      if (!meta.folio505 && m3Info.folio505) meta.folio505 = m3Info.folio505;
      if (!meta.moneda505 && m3Info.moneda505) meta.moneda505 = m3Info.moneda505;
      if (!meta.taxId505 && m3Info.taxId505) meta.taxId505 = m3Info.taxId505;
      if (!meta.proveedor505 && m3Info.proveedor505) meta.proveedor505 = m3Info.proveedor505;
    } else if (!xmlFallbackFecha) {
      xmlFallbackFecha = extraerFechaDeTexto(txt);
    }
  }
  meta.m3 = mergedM3;

  // 2B. Detectar Acuses / Comprobantes COVE ya generados en PDF (cuando no vengan como XML)
  const covePdfList = [];
  for (const e of entries) {
    if (e._hint?.extension !== '.pdf' || e._hint?.isCorrupt) continue;
    const pdfRec = _extraerCoveDeTextoPdf(e._cachedPdfText || '', e);
    if (pdfRec) covePdfList.push(pdfRec);
  }

  // Helper para asociar cada XML COVE/CFDI/PDF al archivo SAAI M3 de su mismo movimiento/carpeta
  const _buscarM3ParaRecurso = (resObj) => {
    if (meta.m3List.length === 0) return mergedM3;
    if (meta.m3List.length === 1) return meta.m3List[0];
    const ped = String(resObj?._pedimentoHint || '').trim();
    if (ped) {
      const byPed = meta.m3List.find(m => m.pedimento === ped);
      if (byPed) return byPed;
    }
    const segs = _extraerSegmentosCarpetaSinNormativas(String(resObj?._sourceRelPath || '').replace(/::/g, '/'));
    const topDir = String(segs[0] || '').toLowerCase();
    if (topDir) {
      const byDir = meta.m3List.find(m => {
        const mSegs = _extraerSegmentosCarpetaSinNormativas(String(m.relPath || '').replace(/::/g, '/'));
        return String(mSegs[0] || '').toLowerCase() === topDir;
      });
      if (byDir) return byDir;
    }
    const refKey = String(resObj?._coveFolio || resObj?.numeroFacturaOriginal || '').toUpperCase();
    if (refKey) {
      const byFolio = meta.m3List.find(m => (m.facturas505 || []).some(f => String(f.folio || '').toUpperCase() === refKey));
      if (byFolio) return byFolio;
    }
    return mergedM3;
  };

  // 3. Consolidar coveList multi-fuente sin descartar otros movimientos (COVE XML -> COVE PDF -> CFDI -> SAAI M3)
  const combinedCoveList = [];
  const coveredScopeKeys = new Set();
  const _scopeKeysForObj = (obj) => {
    const keys = [];
    const ped = String(obj?._pedimentoHint || obj?.pedimento || '').trim();
    if (ped) keys.push(`ped:${ped}`);
    const segs = _extraerSegmentosCarpetaSinNormativas(String(obj?._sourceRelPath || obj?.relPath || '').replace(/::/g, '/'));
    if (segs[0]) keys.push(`dir:${String(segs[0]).toLowerCase()}`);
    const inv = String(obj?.numeroFacturaOriginal || obj?._coveFolio || '').trim().toUpperCase();
    if (inv) keys.push(`inv:${inv}`);
    return keys;
  };
  const _isScopeCovered = (obj) => _scopeKeysForObj(obj).some(k => coveredScopeKeys.has(k));
  const _markScopeCovered = (obj) => _scopeKeysForObj(obj).forEach(k => coveredScopeKeys.add(k));

  if (coveXmlList.length > 0) {
    coveXmlList.forEach((cRec, idx) => {
      const m3Match = _buscarM3ParaRecurso(cRec);
      const key = String(cRec.numeroFacturaOriginal || '').toUpperCase();
      const matchedCfdi = cfdiList.find(
        x => String(x.satCfdi?.uuid || '').toUpperCase() === key || String(x.serieFolio || '').toUpperCase() === key
      );
      if (!cRec.tipoCambio) {
        const tc = Number(matchedCfdi?.cove?.tipoCambio || m3Match?.tipoCambio || 0);
        if (tc > 0) cRec.tipoCambio = tc;
      }
      if (!cRec.fechaExpedicion && m3Match) {
        cRec.fechaExpedicion = m3Match.fecha505 || m3Match.fecha506 || '';
      }
      const tcNum = Number(cRec.tipoCambio) || 0;
      (cRec.mercancias || []).forEach(m => {
        if (!m.valorDolares && m.valorTotal) {
          if (cRec.tipoMoneda === 'USD') m.valorDolares = Number(m.valorTotal).toFixed(4);
          else if (tcNum > 0) m.valorDolares = (Number(m.valorTotal) / tcNum).toFixed(4);
        }
      });
      cRec._isGeneratedCove = true;
      cRec._sourceKind = 'COVE_XML';
      cRec._satCfdi = matchedCfdi?.satCfdi || null;
      cRec._coveFolio = m3Match?.facturas505?.[idx]?.folio || m3Match?.facturas505?.[0]?.folio || cRec._coveFolio || '';
      cRec._pedimentoHint = cRec._pedimentoHint || m3Match?.pedimento || '';
      combinedCoveList.push(cRec);
      _markScopeCovered(cRec);
    });
  }

  covePdfList.forEach((pRec) => {
    if (_isScopeCovered(pRec)) return;
    const m3Match = _buscarM3ParaRecurso(pRec);
    if (m3Match) _enriquecerCoveConM3(pRec, m3Match, m3Match.facturas505?.[0]);
    pRec._isGeneratedCove = true;
    pRec._sourceKind = 'COVE_PDF';
    combinedCoveList.push(pRec);
    _markScopeCovered(pRec);
  });

  if (cfdiList.length > 0) {
    const used505ByM3 = new Map();
    cfdiList.forEach((cfdiRes, idx) => {
      if (_isScopeCovered(cfdiRes.cove)) return;
      const cRec = JSON.parse(JSON.stringify(cfdiRes.cove));
      cRec._satCfdi = cfdiRes.satCfdi || null;
      cRec._sourceKind = 'CFDI_XML';
      const m3Match = _buscarM3ParaRecurso(cRec);
      if (m3Match && m3Match.facturas505.length > 0) {
        const usedSet = used505ByM3.get(m3Match) || new Set();
        used505ByM3.set(m3Match, usedSet);
        const totUsd = (cRec.mercancias || []).reduce((acc, m) => acc + (Number(m.valorDolares || m.valorTotal) || 0), 0);
        const foundIdx = m3Match.facturas505.findIndex(
          (f, fIdx) => !usedSet.has(fIdx) && Math.abs((Number(f.valorDolares) || 0) - totUsd) < 0.05
        );
        const chosenIdx = foundIdx >= 0 ? foundIdx : (m3Match.facturas505[idx] ? idx : 0);
        usedSet.add(chosenIdx);
        const facMatch = m3Match.facturas505[chosenIdx];
        _enriquecerCoveConM3(cRec, m3Match, facMatch);
        cRec._coveFolio = facMatch?.folio || '';
        cRec._pedimentoHint = cRec._pedimentoHint || m3Match.pedimento || '';
      }
      combinedCoveList.push(cRec);
      _markScopeCovered(cRec);
    });
  }

  const m3ConFacturas = meta.m3List.filter(m => (m.facturas505 || []).length > 0);
  m3ConFacturas.forEach((m3Item) => {
    const itemScope = { pedimento: m3Item.pedimento, relPath: m3Item.relPath };
    if (_isScopeCovered(itemScope)) return;
    m3Item.facturas505.forEach((fac, idx) => {
      const blank = typeof _createBlankCoveRecord === 'function' ? _createBlankCoveRecord() : {
        tipoOperacion: m3Item.tipoOperacion || 'TOCE.IMP',
        tipoFigura: m3Item.tipoOperacion === 'TOCE.EXP' ? '4' : '1',
        numeroFacturaOriginal: '',
        fechaExpedicion: '',
        tipoMoneda: '',
        tipoCambio: '',
        correoElectronico: '',
        observaciones: '',
        rfcConsulta: [],
        patenteAduanal: [],
        factura: { subdivision: '0', certificadoOrigen: '0', numeroExportadorAutorizado: '' },
        emisor: { tipoIdentificador: '0', identificacion: '', nombre: '', apellidoPaterno: '', apellidoMaterno: '', domicilio: {} },
        destinatario: { tipoIdentificador: '1', identificacion: '', nombre: '', apellidoPaterno: '', apellidoMaterno: '', domicilio: {} },
        mercancias: []
      };
      blank.tipoOperacion = m3Item.tipoOperacion || 'TOCE.IMP';
      blank.tipoFigura = blank.tipoOperacion === 'TOCE.EXP' ? '4' : '1';
      blank.numeroFacturaOriginal = fac.folio || (m3Item.pedimento ? `PED-${m3Item.pedimento}` : '');
      blank.fechaExpedicion = fac.fecha || m3Item.fecha506 || '';
      blank.tipoMoneda = fac.moneda || 'USD';
      blank.tipoCambio = m3Item.tipoCambio > 0 ? m3Item.tipoCambio : '';
      blank.patenteAduanal = m3Item.patente ? [m3Item.patente] : [];
      blank._coveFolio = fac.folio || '';
      blank._sourceKind = 'SAAI_M3';
      blank._sourceLabel = `SAAI M3 (${m3Item.pedimento || fac.folio || idx + 1})`;
      blank._sourceRelPath = m3Item.relPath || m3Item.name || '';
      blank._sourceName = m3Item.name || '';
      blank._sourceSha256 = m3Item.sha256 || '';
      blank._sourceZip = m3Item.sourceZip || '';
      blank._pedimentoHint = m3Item.pedimento || '';
      _enriquecerCoveConM3(blank, m3Item, fac);

      if (m3Item.facturas505.length === 1 && m3Item.partidas551.length > 0) {
        blank.mercancias = m3Item.partidas551.map(pt => {
          const mon = blank.tipoMoneda || 'USD';
          const tc = Number(blank.tipoCambio) || 0;
          const valTot = mon === 'MXN' ? pt.valorComercialMxn : pt.valorDolares;
          const unit = pt.cantidad > 0 ? valTot / pt.cantidad : valTot;
          return {
            descripcionGenerica: pt.descripcion || `FRACCION ${pt.fraccion}`,
            claveUnidadMedida: pt.unidad || '06',
            tipoMoneda: mon,
            cantidad: String(pt.cantidad || 1),
            valorUnitario: Number(unit || 0).toFixed(6),
            valorTotal: Number(valTot || 0).toFixed(6),
            valorDolares: Number(pt.valorDolares || (tc > 0 ? valTot / tc : valTot)).toFixed(4),
            descripcionesEspecificas: []
          };
        });
      } else if (fac.valorDolares > 0 || fac.valorMoneda > 0) {
        const valTot = fac.valorMoneda || fac.valorDolares;
        blank.mercancias = [{
          descripcionGenerica: m3Item.partidas551[0]?.descripcion || `OPERACION ${m3Item.cvePedimento || 'ADUANAL'} (${fac.folio || ''})`.trim(),
          claveUnidadMedida: m3Item.partidas551[0]?.unidad || '06',
          tipoMoneda: blank.tipoMoneda || 'USD',
          cantidad: '1',
          valorUnitario: Number(valTot).toFixed(6),
          valorTotal: Number(valTot).toFixed(6),
          valorDolares: Number(fac.valorDolares || valTot).toFixed(4),
          descripcionesEspecificas: []
        }];
      }
      combinedCoveList.push(blank);
    });
  });

  meta.coveList = combinedCoveList;
  const srcKinds = new Set(combinedCoveList.map(c => c._sourceKind).filter(Boolean));
  if (combinedCoveList.length === 0) {
    meta.sourceLabel = '';
  } else if (srcKinds.size === 1 && srcKinds.has('COVE_XML')) {
    meta.sourceLabel = `XML COVE oficial (${combinedCoveList.length})`;
  } else if (srcKinds.size === 1 && srcKinds.has('COVE_PDF')) {
    meta.sourceLabel = `Acuse COVE PDF (${combinedCoveList.length})`;
  } else if (srcKinds.size === 1 && srcKinds.has('CFDI_XML')) {
    meta.sourceLabel = `CFDI XML + SAAI M3 (${combinedCoveList.length})`;
  } else if (srcKinds.size === 1 && srcKinds.has('SAAI_M3')) {
    meta.sourceLabel = `SAAI M3 Reg. 505 (${combinedCoveList.length})`;
  } else {
    meta.sourceLabel = `Multi-fuente COVE/CFDI/M3 (${combinedCoveList.length})`;
  }

  // 4. Resolver fecha global del expediente
  if (meta.coveList.length > 0 && meta.coveList[0].fechaExpedicion) {
    meta.fechaExpedicion = meta.coveList[0].fechaExpedicion;
    meta.fechaFuente = meta.coveList[0]._sourceLabel || meta.sourceLabel || 'Expediente';
  }
  if (!meta.fechaExpedicion && mergedM3?.fecha505) {
    meta.fechaExpedicion = mergedM3.fecha505;
    meta.fechaFuente = 'SAAI M3 (Reg. 505)';
  }
  if (!meta.fechaExpedicion && mergedM3?.fecha506) {
    meta.fechaExpedicion = mergedM3.fecha506;
    meta.fechaFuente = 'SAAI M3 (Reg. 506)';
  }
  if (!meta.fechaExpedicion && xmlFallbackFecha) {
    meta.fechaExpedicion = xmlFallbackFecha;
    meta.fechaFuente = 'Documento TXT/XML';
  }

  // 5. PDFs (priorizando factura/COVE/pedimento) si sigue sin fecha
  if (!meta.fechaExpedicion) {
    const pdfEntries = entries
      .filter(e => e.name.toLowerCase().endsWith('.pdf') && !e._hint?.isCorrupt)
      .sort((a, b) => {
        const score = n => (/factura|invoice|cove|pedimento/i.test(n) ? 0 : 1);
        return score(a.name) - score(b.name);
      });
    for (const e of pdfEntries) {
      if (e._hint?.primaryDate) {
        meta.fechaExpedicion = e._hint.primaryDate;
        meta.fechaFuente = 'PDF del expediente';
        break;
      }
      const u8 = e._cachedU8 || (await e.getUint8().catch(() => null));
      if (!u8) continue;
      const fPdf = extraerFechaDePdfBytes(u8);
      if (fPdf) {
        meta.fechaExpedicion = fPdf;
        meta.fechaFuente = 'PDF del expediente';
        break;
      }
    }
  }

  // 6. Nombres de archivo / carpeta
  if (!meta.fechaExpedicion) {
    for (const e of entries) {
      const fName = extraerFechaDeNombreArchivo(e.relPath || e.name);
      if (fName) {
        meta.fechaExpedicion = fName;
        meta.fechaFuente = 'Nombre de archivo';
        break;
      }
    }
  }

  meta.fileEntries = entries;
  BACKEND_STATE.fileEntries = entries;
  return meta;
}

const MOVEMENT_BADGE_PALETTES = ['sky', 'indigo', 'emerald', 'violet', 'amber', 'teal'];

function _finalizarPerfilMovimiento(mv) {
  const sortedDates = Array.from(mv.dates || []).filter(Boolean).sort();
  mv.dateMin = sortedDates[0] || '';
  mv.dateMax = sortedDates[sortedDates.length - 1] || '';
  if (mv.dateMin && mv.dateMax && mv.dateMin !== mv.dateMax) {
    mv.dateLabel = `${mv.dateMin} a ${mv.dateMax}`;
  } else {
    mv.dateLabel = mv.dateMin || '';
  }

  const counts = mv.materialCounts || new Map();
  const topMat = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(e => e[0]);
  mv.materialTokens = new Set(topMat.slice(0, 30));
  mv.materialSummary = topMat.slice(0, 4).join(' · ');
  return mv;
}

function _construirExplicacionRechazo(reasons = [], ctx = {}) {
  const list = Array.isArray(reasons) ? reasons : [];
  if (list.length === 0) {
    return {
      rejectionSummary: 'No se acepta porque presenta inconsistencias respecto a los documentos válidos del expediente.',
      rejectionAction: 'Ábrelo para revisar si corresponde al movimiento o debe descartarse.'
    };
  }

  const totalMovs = Number(ctx.totalMovements || 1);
  const extLabel = ctx.docExt ? `.${String(ctx.docExt).replace(/^\./, '').toUpperCase()}` : 'desconocido';
  const confLabel = Number.isFinite(Number(ctx.confPct)) ? `${Number(ctx.confPct).toFixed(0)}%` : 'baja';
  const rfcLabel = ctx.rfcs?.[0] || 'distinto';
  const datePart = ctx.docDateStr ? ` (${ctx.docDateStr})` : '';
  const matPart = ctx.docMatPreview ? ` (${ctx.docMatPreview})` : '';

  const messages = [];
  const actions = [];

  list.forEach(r => {
    const code = r?.code || '';
    const detail = r?.text || String(r || '');
    if (code === 'ARCHIVO_DANADO') {
      messages.push('No se acepta porque el archivo está vacío (0 KB) o dañado y no se puede leer su contenido.');
      actions.push('Solicita o genera nuevamente el archivo íntegro y súbelo otra vez.');
    } else if (code === 'FORMATO_NO_ADUANAL') {
      messages.push(`No se acepta porque el formato (${extLabel}) no corresponde a un documento aduanal válido (PDF, XML, M3 o soporte).`);
      actions.push('Retira el archivo o sustitúyelo por el documento oficial en PDF/XML.');
    } else if (code === 'XML_AJENO') {
      messages.push('No se acepta porque el XML no tiene estructura fiscal ni aduanal válida (no es CFDI, COVE ni eDocument).');
      actions.push('Verifica que sea el XML timbrado de CFDI o el acuse XML de VUCEM.');
    } else if (code === 'NO_CLASIFICADO') {
      messages.push(`No se acepta porque su contenido no coincide con ningún documento aduanal reconocible (${confLabel} confianza).`);
      actions.push('Ábrelo para confirmar que sea legible y corresponda a esta operación.');
    } else if (code === 'RFC_DISTINTO') {
      messages.push(`No se acepta porque el RFC encontrado (${rfcLabel}) no coincide con los importadores/exportadores de este expediente.`);
      actions.push('Confirma si pertenece a otro cliente u operación antes de incluirlo.');
    } else if (code === 'ALERTA_CRITICA') {
      messages.push(`No se acepta por error crítico de validación Anexo 22: ${detail.replace(/\.$/, '')}.`);
      actions.push('Revisa la alerta detectada y corrige el documento antes del despacho.');
    } else if (code === 'FECHA_MATERIAL_FUERA') {
      messages.push(`No se acepta porque la fecha${datePart} y/o material${matPart} no coinciden con los movimientos activos del lote.`);
      actions.push('Verifica si se mezcló de otro embarque o asígnalo manualmente al movimiento correcto.');
    } else if (code === 'SIN_VINCULO') {
      messages.push(`No se acepta automáticamente porque no contiene pedimento, RFC, fecha ni material que lo relacione con ninguno de los ${totalMovs} movimiento(s).`);
      actions.push('Revísalo con el botón Abrir y asígnalo manualmente si sí pertenece.');
    } else if (code === 'MANUAL_ROJO') {
      messages.push('No se acepta porque fue marcado manualmente como documento erróneo o ajeno al expediente.');
      actions.push('Puedes reasignarlo a un movimiento desde el selector si decides conservarlo.');
    } else {
      messages.push(`No se acepta: ${detail}`);
      actions.push('Revisa el contenido del archivo y decide si pertenece al movimiento.');
    }
  });

  const uniqueMsgs = [...new Set(messages)];
  let rejectionSummary = uniqueMsgs[0] || '';
  if (uniqueMsgs.length > 1) {
    const secondary = uniqueMsgs.slice(1).map(m => m.replace(/^No se acepta\s*(porque|por|automáticamente)?[:\s]*/i, '').trim());
    const combined = `${rejectionSummary} Además, ${secondary.join('; ')}`;
    rejectionSummary = combined.length <= 240 ? combined : `${combined.slice(0, 237)}...`;
  }
  const rejectionAction = [...new Set(actions)][0] || 'Revisa el archivo antes de incluirlo en el movimiento.';
  return { rejectionSummary, rejectionAction };
}

function evaluarCalidadMovimiento(mv, analysis, graph) {
  if (!mv) return null;
  const estructura = Array.isArray(graph?.estructura_ordenada) ? graph.estructura_ordenada : [];
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const docMetaByIndex = analysis?.docMetaByIndex || {};
  const validIndices = (mv.docIndices || []).filter(idx => {
    const meta = docMetaByIndex[idx];
    return meta ? !meta.isBad : Boolean(estructura[idx]);
  });

  const docs = validIndices
    .map(idx => ({ idx, doc: estructura[idx] || {}, meta: docMetaByIndex[idx] || {} }))
    .filter(item => item.doc || item.meta);

  const hasDocMatching = (folderName, regex) => docs.some(({ doc, meta }) => {
    const folder = String(meta.carpeta_normativa || doc.carpeta_normativa || '');
    const cls = String(doc.clase_documento || meta.clase_documento || '');
    const fname = String(doc.archivo_original || meta.archivo_original || '');
    return folder === folderName || regex.test(cls) || regex.test(fname);
  });

  const genCove = BACKEND_STATE.generatedCovesByMovement?.[mv.id] || null;
  const hasGeneratedCove = Boolean(
    genCove && genCove.cove && (genCove.updatedByUser || genCove.isOfficial || /COVE/i.test(String(genCove.sourceLabel || '')))
  );

  const pillars = [
    {
      key: 'pedimento',
      shortLabel: 'Pedimento / M3',
      label: 'Pedimento o archivo SAAI M3',
      points: 25,
      present: hasDocMatching('01_Pedimento_y_Despacho_SAAI', /(PEDIMENTO|SAAI|M3|SIMPLIFICADO|ACUSE_PAGO)/i)
    },
    {
      key: 'factura',
      shortLabel: 'Factura / CFDI',
      label: 'Factura comercial o CFDI XML/PDF',
      points: 25,
      present: hasDocMatching('02_Valor_Comercial_y_CFDI', /(FACTURA|CFDI|INVOICE|PROFORMA|COMERCIAL)/i)
    },
    {
      key: 'cove',
      shortLabel: hasGeneratedCove ? 'COVE (en sesión)' : 'COVE / eDoc',
      label: 'COVE o Acuse VUCEM / eDocument (o generarlo en Paso 2)',
      points: 20,
      present: hasDocMatching('03_Declaraciones_VUCEM_COVE_y_eDoc', /(COVE|EDOC|VUCEM|ACUSE)/i) || hasGeneratedCove
    },
    {
      key: 'transporte',
      shortLabel: 'Transporte / Packing',
      label: 'Packing List, BL, Guía aérea o Carta Porte',
      points: 15,
      present: hasDocMatching('04_Transporte_Logistica_y_Empaque', /(PACKING|EMPAQUE|BL|BILL_OF_LADING|GUIA|AWB|CARTA_PORTE|TRANSPORTE|CONOCIMIENTO)/i)
    },
    {
      key: 'valoracion',
      shortLabel: 'MVE / Valoración',
      label: 'Manifestación de Valor (MVE), Hoja de Cálculo, Origen o Cuenta de Gastos',
      points: 15,
      present: hasDocMatching('05_Valoracion_Art59_Origen_y_Calidad', /(MVE|MANIFESTACION|HOJA_CALCULO|VALOR|ORIGEN|TMEC|CERTIFICADO|CUENTA_GASTOS|COMPROBANTE_PAGO|TRANSFERENCIA)/i)
    }
  ];

  const presentPillars = [];
  const missingItems = [];
  let rawScore = 0;

  pillars.forEach(p => {
    if (p.present) {
      rawScore += p.points;
      presentPillars.push(p.shortLabel);
    } else {
      missingItems.push({ key: p.key, label: p.label, points: p.points });
    }
  });

  // Penalización por alertas Anexo 22 sobre documentos asignados al movimiento
  let alertedDocsCount = 0;
  docs.forEach(({ idx, doc, meta }) => {
    const targetSha = String(doc.sha256 || meta.sha256 || '').trim().toLowerCase();
    const targetBase = String(doc.archivo_original || '').split('/').pop().toLowerCase();
    const matchedNode = nodes.find(n => {
      if (!n || n.format === 'FALTANTE') return false;
      const nSha = String(n.lineage?.sha256 || '').trim().toLowerCase();
      if (targetSha && nSha && nSha === targetSha) return true;
      const nBase = String(n.lineage?.archivoOrigen || '').split('/').pop().toLowerCase();
      if (targetBase && nBase && nBase === targetBase) return true;
      return false;
    }) || (nodes[doc.index] && nodes[doc.index].format !== 'FALTANTE' ? nodes[doc.index] : null);

    if (matchedNode && (matchedNode.status === 'danger' || (matchedNode.audit?.alertas?.length || 0) > 0)) {
      alertedDocsCount++;
    }
  });

  const alertPenalty = Math.min(rawScore, Math.min(10, alertedDocsCount * 5));
  const score = Math.max(0, Math.min(100, rawScore - alertPenalty));
  if (alertPenalty > 0) {
    missingItems.push({
      key: 'alertas',
      label: `Corregir ${alertedDocsCount} documento(s) con alerta de auditoría Anexo 22`,
      points: alertPenalty
    });
  }

  let tier = 'Incompleto';
  let tierColor = 'rose';
  if (score === 100) {
    tier = 'Completo';
    tierColor = 'emerald';
  } else if (score >= 90) {
    tier = 'Excelente';
    tierColor = 'emerald';
  } else if (score >= 75) {
    tier = 'Bueno';
    tierColor = 'sky';
  } else if (score >= 50) {
    tier = 'Regular';
    tierColor = 'amber';
  }

  const missingTotalPct = Math.max(0, 100 - score);
  const summaryText = score === 100
    ? '100% · Completo (todos los documentos clave presentes y sin alertas)'
    : `${score}% (${tier}) · Falta ${missingTotalPct}%: ${missingItems.map(m => `${m.label} (+${m.points}%)`).join('; ')}`;

  return {
    score,
    maxScore: 100,
    tier,
    tierColor,
    docCount: docs.length,
    presentPillars,
    missingItems,
    missingTotalPct,
    isComplete: score === 100,
    summaryText
  };
}

function analizarMovimientosYAnomalias(data, options = {}) {
  const graph = data || BACKEND_STATE.currentGraph;
  if (!graph) return null;

  const storeInState = options.storeInState !== false;
  const estructura = Array.isArray(graph.estructura_ordenada) ? graph.estructura_ordenada : [];
  const nodes = Array.isArray(graph.nodes) ? graph.nodes : [];
  const meta = BACKEND_STATE.expedienteMeta || {};
  const fileHints = meta.fileHints || {};
  const fileHintsBySha256 = meta.fileHintsBySha256 || {};
  const m3List = Array.isArray(meta.m3List) ? meta.m3List : [];
  const zeroFiles = storeInState ? (BACKEND_STATE.localZeroByteFiles || []) : [];
  const overrides = storeInState ? (BACKEND_STATE.manualMovementOverrides || {}) : {};
  const idObj = graph.identidad || {};
  const calc = graph.calculo_aduanal || null;
  const dbId = graph.expediente_db_id || graph.batchId || 'EXP';

  const findHintForDoc = (doc) => {
    const sha = String(doc?.sha256 || '').trim().toLowerCase();
    if (sha && fileHintsBySha256[sha]) return fileHintsBySha256[sha];
    const p1 = _normPathLower(doc?.ruta_interna_origen);
    const p2 = _normPathLower(doc?.archivo_original);
    const b1 = _basenameLower(doc?.archivo_original);
    if (p1 && fileHints[p1]) return fileHints[p1];
    if (p1) {
      const suffixMatch = Object.keys(fileHints).find(k => k.endsWith('/' + p1) || k.endsWith('::' + p1));
      if (suffixMatch) return fileHints[suffixMatch];
    }
    return (p2 && fileHints[p2]) || (b1 && fileHints[b1]) || null;
  };

  const findNodeForDoc = (doc, idx) => {
    const direct = nodes[doc?.index];
    if (direct && (!doc?.archivo_original || !direct.lineage?.archivoOrigen || _basenameLower(direct.lineage.archivoOrigen) === _basenameLower(doc.archivo_original))) {
      return direct;
    }
    const targetBase = _basenameLower(doc?.archivo_original);
    return nodes.find(n => targetBase && _basenameLower(n?.lineage?.archivoOrigen) === targetBase) || nodes[idx] || null;
  };

  const rawDirsPerDoc = estructura.map((doc) => {
    const hint = findHintForDoc(doc);
    if (hint && Array.isArray(hint.dirSegments) && hint.dirSegments.length > 0) {
      return [...hint.dirSegments];
    }
    return _extraerSegmentosCarpetaSinNormativas(doc.ruta_interna_origen || doc.archivo_original);
  });

  const nonEmptyDirs = rawDirsPerDoc.filter(d => d.length > 0);
  const firstSegments = new Set(nonEmptyDirs.map(d => d[0]));
  const hasDeeperChildren = nonEmptyDirs.some(d => d.length > 1);
  const strippedDirsPerDoc = rawDirsPerDoc.map(d => (firstSegments.size === 1 && hasDeeperChildren && d.length > 1 ? d.slice(1) : d));

  const createEmptyMovProfile = (base) => ({
    pedimento: '',
    cvePedimento: '',
    rfc: '',
    patente: '',
    aduana: '',
    sourceFolder: '',
    sourceZip: '',
    coveFolios: new Set(),
    invoiceRefs: new Set(),
    fracciones: new Set(),
    supplierTokens: new Set(),
    dates: new Set(),
    materialCounts: new Map(),
    materialTokens: new Set(),
    materialSummary: '',
    dateMin: '',
    dateMax: '',
    dateLabel: '',
    docIndices: [],
    ...base
  });

  const mergeHintIntoMovProfile = (mv, extra = {}) => {
    (extra.dates || []).forEach(d => { if (d) mv.dates.add(d); });
    (extra.materialTokens || []).forEach(tok => {
      mv.materialCounts.set(tok, (mv.materialCounts.get(tok) || 0) + 1);
    });
    (extra.fracciones || []).forEach(fr => mv.fracciones.add(fr));
    (extra.invoiceRefs || []).forEach(ir => mv.invoiceRefs.add(String(ir).toUpperCase()));
    (extra.coveFolios || []).forEach(cf => mv.coveFolios.add(String(cf).toUpperCase()));
    (extra.supplierTokens || []).forEach(st => mv.supplierTokens.add(st));
  };

  const pedInfoMap = new Map();
  const upsertPedInfo = (ped, extra = {}) => {
    const cleanPed = String(ped || '').trim();
    if (!/^\d{7}$/.test(cleanPed)) return;
    const prev = pedInfoMap.get(cleanPed) || createEmptyMovProfile({ pedimento: cleanPed, sourceFolders: new Set(), sourceZips: new Set() });
    if (!prev.cvePedimento && extra.cvePedimento && extra.cvePedimento !== 'DESC') prev.cvePedimento = extra.cvePedimento;
    if (!prev.rfc && extra.rfc && !GENERIC_RFCS.has(String(extra.rfc).toUpperCase())) prev.rfc = String(extra.rfc).toUpperCase();
    if (!prev.patente && extra.patente && extra.patente !== 'DESC') prev.patente = extra.patente;
    if (!prev.aduana && extra.aduana && extra.aduana !== 'DESC') prev.aduana = extra.aduana;
    if (extra.sourceFolder) prev.sourceFolders.add(extra.sourceFolder);
    if (extra.sourceZip) prev.sourceZips.add(extra.sourceZip);
    mergeHintIntoMovProfile(prev, extra);
    pedInfoMap.set(cleanPed, prev);
  };

  m3List.forEach(m => {
    const segs = _extraerSegmentosCarpetaSinNormativas(m.relPath);
    const folder = firstSegments.size === 1 && hasDeeperChildren && segs.length > 1 ? segs[1] : segs[0] || '';
    upsertPedInfo(m.pedimento, {
      cvePedimento: m.cvePedimento,
      rfc: m.rfcMx,
      patente: m.patente,
      aduana: m.aduana,
      sourceFolder: folder,
      sourceZip: m.sourceZip,
      dates: m.dates || [],
      materialTokens: m.materialTokens || [],
      fracciones: m.fracciones || [],
      invoiceRefs: m.invoiceRefs || [],
      supplierTokens: m.supplierTokens || [],
      coveFolios: (m.facturas505 || []).map(f => f.folio).filter(Boolean)
    });
  });

  estructura.forEach((doc, idx) => {
    const hint = findHintForDoc(doc);
    const node = findNodeForDoc(doc, idx);
    const folder = strippedDirsPerDoc[idx]?.[0] || '';
    const pedCand = hint?.pedimento || (node?.attributes?.pedimento && /^\d{7}$/.test(String(node.attributes.pedimento).trim()) ? String(node.attributes.pedimento).trim() : '');
    if (pedCand) {
      upsertPedInfo(pedCand, {
        cvePedimento: hint?.cvePedimento || node?.attributes?.cve_pedimento || '',
        rfc: hint?.rfcs?.[0] || node?.attributes?.rfc || '',
        sourceFolder: folder,
        sourceZip: hint?.sourceZip || '',
        dates: hint?.dates || [],
        materialTokens: hint?.materialTokens || [],
        fracciones: hint?.fracciones || [],
        invoiceRefs: hint?.invoiceRefs || [],
        supplierTokens: hint?.supplierTokens || [],
        coveFolios: hint?.coveFolios || []
      });
    } else if (node?.folio) {
      const mFolio = String(node.folio).match(/\b(\d{7})\b/);
      if (mFolio && /PED|M3|SAAI/i.test(String(node.type || node.folio))) {
        upsertPedInfo(mFolio[1], {
          sourceFolder: folder,
          sourceZip: hint?.sourceZip || '',
          dates: hint?.dates || [],
          materialTokens: hint?.materialTokens || [],
          fracciones: hint?.fracciones || [],
          invoiceRefs: hint?.invoiceRefs || []
        });
      }
    }
  });

  if (idObj.numero_pedimento && /^\d{7}$/.test(String(idObj.numero_pedimento).trim())) {
    upsertPedInfo(idObj.numero_pedimento, {
      cvePedimento: idObj.cve_pedimento || calc?.cvePedimento || '',
      rfc: idObj.rfc || '',
      patente: idObj.patente || '',
      aduana: idObj.aduana || ''
    });
  }

  const distinctTopFolders = Array.from(new Set(strippedDirsPerDoc.map(d => d[0]).filter(Boolean)));
  const distinctSourceZips = Array.from(new Set([
    ...(meta.sourceZips || []),
    ...Object.values(fileHints).map(h => h.sourceZip).filter(Boolean)
  ]));

  const movements = [];
  if (pedInfoMap.size >= 2) {
    let i = 0;
    for (const info of pedInfoMap.values()) {
      i += 1;
      const numPad = String(i).padStart(2, '0');
      const cveSuffix = info.cvePedimento ? `_${_limpiarTokenCarpetaMovimiento(info.cvePedimento, '')}` : '';
      movements.push(createEmptyMovProfile({
        ...info,
        id: `MOV_${i}`,
        shortLabel: `MOV ${numPad}`,
        folderName: `MOV_${numPad}_PED_${info.pedimento}${cveSuffix}`,
        title: `Movimiento ${numPad} · Pedimento ${info.pedimento}${info.cvePedimento ? ' (' + info.cvePedimento + ')' : ''}`,
        sourceFolder: Array.from(info.sourceFolders)[0] || '',
        sourceZip: Array.from(info.sourceZips)[0] || '',
        color: MOVEMENT_BADGE_PALETTES[(i - 1) % MOVEMENT_BADGE_PALETTES.length]
      }));
    }
  } else if (distinctTopFolders.length >= 2) {
    const singlePedInfo = pedInfoMap.size === 1 ? Array.from(pedInfoMap.values())[0] : null;
    distinctTopFolders.forEach((folder, idx) => {
      const i = idx + 1;
      const numPad = String(i).padStart(2, '0');
      const folderToken = _limpiarTokenCarpetaMovimiento(folder, `OP_${numPad}`);
      const mv = createEmptyMovProfile({
        id: `MOV_${i}`,
        shortLabel: `MOV ${numPad}`,
        folderName: `MOV_${numPad}_${folderToken}`,
        title: `Movimiento ${numPad} · Carpeta ${folder}`,
        pedimento: singlePedInfo?.pedimento || (idObj.numero_pedimento !== 'SIN_PEDIMENTO' ? idObj.numero_pedimento : ''),
        cvePedimento: singlePedInfo?.cvePedimento || (idObj.cve_pedimento !== 'DESC' ? idObj.cve_pedimento : ''),
        rfc: singlePedInfo?.rfc || (idObj.rfc !== 'SIN_RFC' ? idObj.rfc : ''),
        patente: singlePedInfo?.patente || '',
        aduana: singlePedInfo?.aduana || '',
        sourceFolder: folder,
        color: MOVEMENT_BADGE_PALETTES[idx % MOVEMENT_BADGE_PALETTES.length]
      });
      estructura.forEach((doc, dIdx) => {
        if ((strippedDirsPerDoc[dIdx]?.[0] || '') === folder) {
          const h = findHintForDoc(doc);
          if (h && !h.isCorrupt && !h.isForeignExtension && !h.isUnrelatedXml) mergeHintIntoMovProfile(mv, h);
        }
      });
      movements.push(mv);
    });
  } else if (distinctSourceZips.length >= 2) {
    const singlePedInfo = pedInfoMap.size === 1 ? Array.from(pedInfoMap.values())[0] : null;
    distinctSourceZips.forEach((zName, idx) => {
      const i = idx + 1;
      const numPad = String(i).padStart(2, '0');
      const zipStem = zName.replace(/\.zip$/i, '');
      const zipToken = _limpiarTokenCarpetaMovimiento(zipStem, `LOTE_${numPad}`);
      const mv = createEmptyMovProfile({
        id: `MOV_${i}`,
        shortLabel: `MOV ${numPad}`,
        folderName: `MOV_${numPad}_${zipToken}`,
        title: `Movimiento ${numPad} · Paquete ${zName}`,
        pedimento: singlePedInfo?.pedimento || '',
        cvePedimento: singlePedInfo?.cvePedimento || '',
        rfc: singlePedInfo?.rfc || '',
        patente: singlePedInfo?.patente || '',
        aduana: singlePedInfo?.aduana || '',
        sourceZip: zName,
        color: MOVEMENT_BADGE_PALETTES[idx % MOVEMENT_BADGE_PALETTES.length]
      });
      estructura.forEach((doc) => {
        const h = findHintForDoc(doc);
        if (h && h.sourceZip === zName && !h.isCorrupt && !h.isForeignExtension && !h.isUnrelatedXml) {
          mergeHintIntoMovProfile(mv, h);
        }
      });
      movements.push(mv);
    });
  } else {
    const clusterCandidates = [];
    estructura.forEach((doc, idx) => {
      const h = findHintForDoc(doc);
      if (!h || h.isCorrupt || h.isForeignExtension || h.isUnrelatedXml) return;
      if (!h.primaryDate || (h.materialTokens || []).length === 0) return;
      clusterCandidates.push({ idx, h });
    });
    clusterCandidates.sort((a, b) => a.h.primaryDate.localeCompare(b.h.primaryDate));

    const clusters = [];
    clusterCandidates.forEach(item => {
      const matchCluster = clusters.find(cl => {
        const shareMat = item.h.materialTokens.some(t => cl.matSet.has(t));
        const shareHs = (item.h.fracciones || []).some(f => cl.hsSet.has(f));
        const shareInv = (item.h.invoiceRefs || []).some(r => cl.invSet.has(r));
        const nearDate = cl.dates.some(d => _diasEntreFechasIso(item.h.primaryDate, d) <= 30);
        return nearDate || shareHs || shareInv || (shareMat && cl.dates.some(d => _diasEntreFechasIso(item.h.primaryDate, d) <= 90));
      });
      if (matchCluster) {
        matchCluster.items.push(item);
        matchCluster.dates.push(item.h.primaryDate);
        item.h.materialTokens.forEach(t => matchCluster.matSet.add(t));
        (item.h.fracciones || []).forEach(f => matchCluster.hsSet.add(f));
        (item.h.invoiceRefs || []).forEach(r => matchCluster.invSet.add(r));
      } else {
        clusters.push({
          items: [item],
          dates: [item.h.primaryDate],
          matSet: new Set(item.h.materialTokens),
          hsSet: new Set(item.h.fracciones || []),
          invSet: new Set(item.h.invoiceRefs || [])
        });
      }
    });

    let validClusters = false;
    if (clusters.length >= 2) {
      validClusters = true;
      for (let a = 0; a < clusters.length && validClusters; a++) {
        for (let b = a + 1; b < clusters.length; b++) {
          const shareAnyMat = Array.from(clusters[a].matSet).some(t => clusters[b].matSet.has(t));
          const minGap = Math.min(...clusters[a].dates.flatMap(da => clusters[b].dates.map(db => _diasEntreFechasIso(da, db))));
          if (shareAnyMat || minGap < 35) {
            validClusters = false;
            break;
          }
        }
      }
    }

    if (validClusters) {
      const singlePedInfo = pedInfoMap.size === 1 ? Array.from(pedInfoMap.values())[0] : null;
      clusters.forEach((cl, idx) => {
        const i = idx + 1;
        const numPad = String(i).padStart(2, '0');
        const minDate = [...cl.dates].sort()[0] || '';
        const dateTag = minDate ? minDate.slice(0, 7).replace('-', '_') : `C${numPad}`;
        const topMatTok = _limpiarTokenCarpetaMovimiento(Array.from(cl.matSet)[0] || '', 'LOTE');
        const mv = createEmptyMovProfile({
          id: `MOV_${i}`,
          shortLabel: `MOV ${numPad}`,
          folderName: `MOV_${numPad}_${dateTag}_${topMatTok}`,
          title: `Movimiento ${numPad} · ${minDate || 'Fecha'} · ${topMatTok}`,
          pedimento: singlePedInfo?.pedimento || '',
          cvePedimento: singlePedInfo?.cvePedimento || '',
          rfc: singlePedInfo?.rfc || (idObj.rfc !== 'SIN_RFC' ? idObj.rfc : ''),
          patente: singlePedInfo?.patente || '',
          aduana: singlePedInfo?.aduana || '',
          color: MOVEMENT_BADGE_PALETTES[idx % MOVEMENT_BADGE_PALETTES.length]
        });
        cl.items.forEach(it => mergeHintIntoMovProfile(mv, it.h));
        movements.push(mv);
      });
    } else {
      const singlePedInfo = pedInfoMap.size === 1 ? Array.from(pedInfoMap.values())[0] : null;
      const ped = singlePedInfo?.pedimento || (idObj.numero_pedimento && idObj.numero_pedimento !== 'SIN_PEDIMENTO' ? idObj.numero_pedimento : '');
      const cve = singlePedInfo?.cvePedimento || (idObj.cve_pedimento && idObj.cve_pedimento !== 'DESC' ? idObj.cve_pedimento : calc?.cvePedimento || '');
      const rfc = singlePedInfo?.rfc || (idObj.rfc && idObj.rfc !== 'SIN_RFC' ? idObj.rfc : '');
      const cveSuffix = cve ? `_${_limpiarTokenCarpetaMovimiento(cve, '')}` : '';
      const folderName = ped ? `MOV_01_PED_${_limpiarTokenCarpetaMovimiento(ped, 'EXP')}${cveSuffix}` : `MOV_01_EXPEDIENTE_${_limpiarTokenCarpetaMovimiento(String(dbId), 'ACTUAL')}`;
      const mv = createEmptyMovProfile({
        ...(singlePedInfo || {}),
        id: 'MOV_1',
        shortLabel: 'MOV 01',
        folderName,
        title: ped ? `Movimiento 01 · Pedimento ${ped}${cve ? ' (' + cve + ')' : ''}` : `Movimiento 01 · Expediente #${dbId}`,
        pedimento: ped,
        cvePedimento: cve,
        rfc,
        patente: singlePedInfo?.patente || (idObj.patente !== 'DESC' ? idObj.patente : ''),
        aduana: singlePedInfo?.aduana || (idObj.aduana !== 'DESC' ? idObj.aduana : ''),
        sourceFolder: distinctTopFolders[0] || '',
        sourceZip: distinctSourceZips[0] || '',
        color: 'sky'
      });
      estructura.forEach(doc => {
        const h = findHintForDoc(doc);
        if (h && !h.isCorrupt && !h.isForeignExtension && !h.isUnrelatedXml) mergeHintIntoMovProfile(mv, h);
      });
      movements.push(mv);
    }
  }

  (meta.coveList || []).forEach(cRec => {
    const folio = String(cRec._coveFolio || cRec.numeroFacturaOriginal || '').toUpperCase();
    const rEmisor = String(cRec.emisor?.identificacion || '').toUpperCase();
    const rDest = String(cRec.destinatario?.identificacion || '').toUpperCase();
    const cMat = _extraerTokensMaterial('', (cRec.mercancias || []).map(m => `${m.descripcionGenerica || ''} ${m.marca || ''}`));
    movements.forEach(mv => {
      if ((mv.rfc && (mv.rfc === rEmisor || mv.rfc === rDest)) || (folio && mv.invoiceRefs.has(folio)) || movements.length === 1) {
        if (folio) mv.coveFolios.add(folio);
        if (cRec.fechaExpedicion) mv.dates.add(cRec.fechaExpedicion);
        cMat.tokens.forEach(t => mv.materialCounts.set(t, (mv.materialCounts.get(t) || 0) + 1));
      }
    });
  });

  movements.forEach(_finalizarPerfilMovimiento);

  const knownMovementRfcs = new Set(
    movements.map(m => String(m.rfc || '').toUpperCase()).filter(r => r && !GENERIC_RFCS.has(r))
  );

  const scoreDocAgainstMovement = (doc, hint, nodeMatch, docFolder, mv) => {
    let score = 0;
    const signals = [];
    let hasExactAnchor = false;
    let sharedMat = [];
    let minDayDiff = Infinity;

    const docPed = hint?.pedimento || (nodeMatch?.attributes?.pedimento ? String(nodeMatch.attributes.pedimento).trim() : '');
    if (docPed && mv.pedimento && docPed === mv.pedimento) {
      score += 100;
      hasExactAnchor = true;
      signals.push(`Ped. ${mv.pedimento}`);
    }

    const docRefs = new Set([
      ...(hint?.coveFolios || []).map(x => String(x).toUpperCase()),
      ...(hint?.invoiceRefs || []).map(x => String(x).toUpperCase())
    ]);
    const matchedRefs = Array.from(docRefs).filter(r => mv.coveFolios.has(r) || mv.invoiceRefs.has(r));
    if (matchedRefs.length > 0) {
      score += 85;
      hasExactAnchor = true;
      signals.push(`Ref. ${matchedRefs[0]}`);
    }

    const matchedHs = (hint?.fracciones || []).filter(f => mv.fracciones.has(f));
    if (matchedHs.length > 0) {
      score += 60;
      hasExactAnchor = true;
      signals.push(`Fracc. ${matchedHs[0]}`);
    }

    if (docFolder && mv.sourceFolder && docFolder === mv.sourceFolder) {
      score += 45;
      signals.push(`Carpeta ${docFolder}`);
    }
    if (hint?.sourceZip && mv.sourceZip && hint.sourceZip === mv.sourceZip) {
      score += 40;
      signals.push(`ZIP ${hint.sourceZip}`);
    }

    if (hint?.materialTokens?.length > 0 && mv.materialTokens?.size > 0) {
      sharedMat = hint.materialTokens.filter(t => mv.materialTokens.has(t));
      if (sharedMat.length > 0) {
        score += Math.min(54, sharedMat.length * 18);
        signals.push(`Material: ${sharedMat.slice(0, 3).join(', ')}`);
      }
    }

    if (hint?.supplierTokens?.length > 0 && mv.supplierTokens?.size > 0) {
      const sharedSup = hint.supplierTokens.filter(t => mv.supplierTokens.has(t));
      if (sharedSup.length > 0) {
        score += 20;
        signals.push(`Proveedor: ${sharedSup[0]}`);
      }
    }

    const docDates = hint?.dates || [];
    const mvDates = Array.from(mv.dates || []);
    if (docDates.length > 0 && mvDates.length > 0) {
      for (const dd of docDates) {
        for (const md of mvDates) {
          const diff = _diasEntreFechasIso(dd, md);
          if (diff < minDayDiff) minDayDiff = diff;
        }
      }
      const refDate = hint?.primaryDate || docDates[0];
      if (minDayDiff <= 7) {
        score += 35;
        signals.push(`Fecha ${refDate} (±${minDayDiff}d)`);
      } else if (minDayDiff <= 21) {
        score += 22;
        signals.push(`Fecha ${refDate} (±${minDayDiff}d)`);
      } else if (minDayDiff <= 45) {
        score += 10;
        signals.push(`Fecha ${refDate} (±${minDayDiff}d)`);
      } else if (minDayDiff > 90 && !hasExactAnchor) {
        score -= 35;
      }
    }

    if (hint?.rfcs?.length > 0 && mv.rfc && hint.rfcs.includes(mv.rfc)) {
      const matchingRfcMovs = movements.filter(m2 => m2.rfc && hint.rfcs.includes(m2.rfc));
      if (matchingRfcMovs.length === 1) {
        score += 20;
        signals.push(`RFC único ${mv.rfc}`);
      }
    }

    return { score, signals, hasExactAnchor, sharedMat, minDayDiff };
  };

  // 3. Evaluar cada documento (pertenencia + fechas/material + errores en rojo + asignación)
  const docMetaByIndex = {};
  const docMetaList = [];
  const badDocs = [];

  estructura.forEach((doc, idx) => {
    const docKey = `${doc.index ?? idx}::${doc.archivo_original || doc.nombre_estandarizado || ''}`;
    const hint = findHintForDoc(doc);
    const nodeMatch = findNodeForDoc(doc, idx);
    const docFolder = strippedDirsPerDoc[idx]?.[0] || '';
    const docExt = _obtenerExtensionLower(doc.archivo_original) || String(doc.extension || '').toLowerCase();
    const reasons = [];

    if (hint?.isCorrupt || Number(doc.peso_kb || 0) <= 0) {
      reasons.push({
        code: 'ARCHIVO_DANADO',
        text: hint?.corruptReason || 'Archivo vacío (0 KB) o estructura dañada'
      });
    }
    if (hint?.isForeignExtension || (docExt && !_esExtensionAduanalValida(docExt))) {
      reasons.push({
        code: 'FORMATO_NO_ADUANAL',
        text: `Formato no aduanal o archivo ajeno al expediente (${docExt || 'sin extensión'})`
      });
    }
    if (hint?.isUnrelatedXml) {
      reasons.push({
        code: 'XML_AJENO',
        text: 'XML sin nodos fiscales/VUCEM (no corresponde a CFDI, COVE ni eDocument)'
      });
    }
    const confPct = Number(doc.confianza_pct ?? 100);
    if (confPct < 55 || /^(DESCONOCIDO|NO_CLASIFICADO|OTRO|AJENO)$/i.test(String(doc.clase_documento || ''))) {
      reasons.push({
        code: 'NO_CLASIFICADO',
        text: `Contenido no clasificado como documento aduanal válido (${confPct.toFixed(1)}% confianza ML)`
      });
    }

    const isCuentaGastos =
      doc.clase_documento === 'CUENTA_GASTOS_ADUANAL_PDF' ||
      String(doc.archivo_original || '').toUpperCase().includes('-CG-');
    if (!isCuentaGastos && knownMovementRfcs.size > 0 && hint?.rfcs?.length > 0) {
      const hasMatchingRfc = hint.rfcs.some(r => knownMovementRfcs.has(String(r).toUpperCase()));
      if (!hasMatchingRfc) {
        reasons.push({
          code: 'RFC_DISTINTO',
          text: `RFC detectado (${hint.rfcs[0]}) no pertenece a los importadores/exportadores del expediente`
        });
      }
    }

    if (nodeMatch && nodeMatch.status === 'danger' && nodeMatch.format !== 'FALTANTE') {
      const alertMsg = nodeMatch.audit?.alertas?.[0]?.titulo || nodeMatch.audit?.alertas?.[0]?.descripcion || 'Error crítico de validación Anexo 22';
      reasons.push({
        code: 'ALERTA_CRITICA',
        text: alertMsg
      });
    }

    const evals = movements.map(mv => ({
      mv,
      ...scoreDocAgainstMovement(doc, hint, nodeMatch, docFolder, mv)
    }));
    const sortedEvals = [...evals].sort((a, b) => b.score - a.score);
    const bestEval = sortedEvals[0] || null;
    const secondEval = sortedEvals[1] || null;
    const bestMinDayDiff = evals.reduce((min, ev) => Math.min(min, ev.minDayDiff), Infinity);
    const anyExactAnchor = evals.some(ev => ev.hasExactAnchor);
    const maxMatOverlap = evals.reduce((mx, ev) => Math.max(mx, ev.sharedMat.length), 0);
    const anyMovHasDates = movements.some(mv => mv.dates.size > 0);
    const anyMovHasMaterial = movements.some(mv => mv.materialTokens.size > 0);
    const docDateStr = hint?.primaryDate || (hint?.dates?.[0] || '');
    const docMatPreview = hint?.materialPreview || '';
    const isMerchandiseDoc = /(FACTURA|CFDI|COVE|PACKING|TRANSPORTE|CERTIFICADO|MANIFESTACION|HOJA_CALCULO)/i.test(String(doc.clase_documento || '')) || Boolean(hint?.contentFolderHint);

    if (reasons.length === 0 && !anyExactAnchor && maxMatOverlap === 0) {
      if (docDateStr && anyMovHasDates && bestMinDayDiff !== Infinity && bestMinDayDiff > 90) {
        reasons.push({
          code: 'FECHA_MATERIAL_FUERA',
          text: `Fecha detectada (${docDateStr}) fuera de rango (${bestMinDayDiff} días de diferencia) y sin coincidencia de material${docMatPreview ? ' (' + docMatPreview + ')' : ''}`
        });
      } else if (
        isMerchandiseDoc &&
        (hint?.materialTokens?.length || 0) >= 3 &&
        anyMovHasMaterial &&
        docDateStr &&
        bestMinDayDiff !== Infinity &&
        bestMinDayDiff > 30
      ) {
        reasons.push({
          code: 'FECHA_MATERIAL_FUERA',
          text: `Material (${docMatPreview}) y fecha (${docDateStr}) no coinciden con los movimientos del lote`
        });
      }
    }

    const overrideId = overrides[docKey];
    let assignedMov = null;
    let isBad = false;
    let badgeLabel = '';
    let matchSignals = bestEval?.signals ? [...bestEval.signals] : [];

    if (overrideId === 'ANOMALIES') {
      isBad = true;
      badgeLabel = 'NO PERTENECE';
      if (reasons.length === 0) {
        reasons.push({ code: 'MANUAL_ROJO', text: 'Marcado manualmente como documento ajeno o con error' });
      }
    } else if (overrideId && movements.some(mv => mv.id === overrideId)) {
      assignedMov = movements.find(mv => mv.id === overrideId);
      isBad = false;
      matchSignals = [`Asignación manual a ${assignedMov.shortLabel}`];
    } else if (reasons.length > 0) {
      isBad = true;
    } else if (movements.length === 1) {
      assignedMov = movements[0];
      if (matchSignals.length === 0) matchSignals = ['Expediente único'];
    } else if (bestEval && bestEval.score >= 20 && (!secondEval || bestEval.score > secondEval.score)) {
      assignedMov = bestEval.mv;
    } else if (bestEval && bestEval.score > 0 && secondEval && bestEval.score === secondEval.score && (hint?.pedimento || bestEval.hasExactAnchor)) {
      assignedMov = bestEval.mv;
    } else {
      isBad = true;
      const detailParts = [];
      if (docDateStr) detailParts.push(`fecha ${docDateStr}`);
      if (docMatPreview) detailParts.push(`material ${docMatPreview}`);
      reasons.push({
        code: 'SIN_VINCULO',
        text: `Sin vínculo claro con ninguno de los ${movements.length} movimientos${detailParts.length ? ' (' + detailParts.join(' · ') + ')' : ''}; revísalo o asígnalo manualmente`
      });
    }

    if (isBad && !badgeLabel) {
      const codes = reasons.map(r => r.code);
      if (codes.includes('ARCHIVO_DANADO')) badgeLabel = 'ARCHIVO DAÑADO';
      else if (codes.includes('ALERTA_CRITICA')) badgeLabel = 'ERROR CRÍTICO';
      else if (codes.includes('FORMATO_NO_ADUANAL')) badgeLabel = 'FORMATO INVÁLIDO';
      else if (codes.includes('RFC_DISTINTO')) badgeLabel = 'RFC DISTINTO';
      else if (codes.includes('XML_AJENO')) badgeLabel = 'XML AJENO';
      else badgeLabel = 'NO PERTENECE';
    }

    const rejectionInfo = isBad
      ? _construirExplicacionRechazo(reasons, {
          docExt,
          confPct,
          rfcs: hint?.rfcs || [],
          docDateStr,
          docMatPreview,
          totalMovements: movements.length
        })
      : { rejectionSummary: '', rejectionAction: '' };

    let effectiveCarpetaNormativa = doc.carpeta_normativa;
    let folderAdjustedNote = '';
    if (!isBad && hint?.contentFolderHint && hint.contentFolderHint !== doc.carpeta_normativa) {
      if (confPct < 78 || !doc.carpeta_normativa) {
        effectiveCarpetaNormativa = hint.contentFolderHint;
        folderAdjustedNote = `Carpeta verificada por contenido (${hint.contentFolderHint})`;
      }
    }
    if (folderAdjustedNote) matchSignals.push(folderAdjustedNote);

    const movementId = isBad ? 'ANOMALIES' : assignedMov.id;
    const movementLabel = isBad ? 'En rojo / No pertenece' : assignedMov.shortLabel;
    const movementColor = isBad ? 'rose' : assignedMov.color;
    const zipPathByMovement = isBad
      ? `99_DOCUMENTOS_CON_ERROR_O_NO_PERTENECEN/${doc.archivo_original || doc.nombre_estandarizado}`
      : `${assignedMov.folderName}/${effectiveCarpetaNormativa}/${doc.nombre_estandarizado}`;

    if (!isBad && assignedMov) {
      assignedMov.docIndices.push(idx);
      if (hint) mergeHintIntoMovProfile(assignedMov, hint);
    }

    const matchSummary = isBad
      ? (rejectionInfo.rejectionSummary || reasons[0]?.text || 'No pertenece')
      : (matchSignals.length > 0 ? matchSignals.join(' · ') : assignedMov.title);

    const metaItem = {
      docKey,
      docIndex: idx,
      archivo_original: doc.archivo_original,
      ruta_interna_origen: doc.ruta_interna_origen || doc.archivo_original,
      sha256: doc.sha256 || hint?.sha256 || '',
      nombre_amigable: doc.nombre_amigable || doc.clase_documento,
      clase_documento: doc.clase_documento,
      carpeta_normativa: effectiveCarpetaNormativa,
      nombre_estandarizado: doc.nombre_estandarizado,
      ruta_destino_zip: doc.ruta_destino_zip || `${doc.carpeta_normativa}/${doc.nombre_estandarizado}`,
      zipPathByMovement,
      movementId,
      movementLabel,
      movementColor,
      isBad,
      badgeLabel,
      reasons,
      rejectionSummary: rejectionInfo.rejectionSummary,
      rejectionAction: rejectionInfo.rejectionAction,
      detectedDate: docDateStr,
      materialPreview: docMatPreview,
      fracciones: hint?.fracciones || [],
      matchSummary,
      isLocalOnly: false
    };
    docMetaByIndex[idx] = metaItem;
    docMetaList.push(metaItem);
    if (isBad) badDocs.push(metaItem);
  });

  movements.forEach(_finalizarPerfilMovimiento);

  zeroFiles.forEach((zf, zIdx) => {
    const zeroReasons = [{ code: 'ARCHIVO_DANADO', text: zf.reason || 'Archivo vacío (0 bytes) o dañado' }];
    const zeroRejection = _construirExplicacionRechazo(zeroReasons, { isZeroByte: true });
    const metaZero = {
      docKey: `ZERO::${zIdx}::${zf.archivo_original}`,
      docIndex: -1,
      archivo_original: zf.archivo_original,
      nombre_amigable: 'Archivo vacío (0 bytes)',
      clase_documento: 'ARCHIVO_VACIO_0KB',
      carpeta_normativa: '99_DOCUMENTOS_CON_ERROR_O_NO_PERTENECEN',
      nombre_estandarizado: zf.archivo_original,
      ruta_destino_zip: `99_DOCUMENTOS_CON_ERROR_O_NO_PERTENECEN/${zf.archivo_original}`,
      zipPathByMovement: `99_DOCUMENTOS_CON_ERROR_O_NO_PERTENECEN/${zf.archivo_original}`,
      movementId: 'ANOMALIES',
      movementLabel: 'En rojo / Dañado',
      movementColor: 'rose',
      isBad: true,
      badgeLabel: 'ARCHIVO DAÑADO',
      reasons: zeroReasons,
      rejectionSummary: zeroRejection.rejectionSummary,
      rejectionAction: zeroRejection.rejectionAction,
      detectedDate: '',
      materialPreview: '',
      fracciones: [],
      matchSummary: zeroRejection.rejectionSummary,
      isLocalOnly: true
    };
    docMetaList.push(metaZero);
    badDocs.push(metaZero);
  });

  const phantomMissingCount = nodes.filter(n => n.format === 'FALTANTE' || n.status === 'danger').length;
  const totalFilesEvaluated = estructura.length + zeroFiles.length;
  const badDocsCount = badDocs.length;
  const validDocsCount = Math.max(0, totalFilesEvaluated - badDocsCount);
  const badDocsPct = totalFilesEvaluated > 0 ? Math.round((badDocsCount / totalFilesEvaluated) * 1000) / 10 : 0;

  const analysis = {
    movements,
    docMetaByIndex,
    docMetaList,
    badDocs,
    stats: {
      totalFilesEvaluated,
      totalMovements: movements.length,
      isMultiMovement: movements.length > 1,
      validDocsCount,
      badDocsCount,
      badDocsPct,
      phantomMissingCount,
      avgMovementScore: 0
    }
  };

  movements.forEach(mv => {
    mv.quality = evaluarCalidadMovimiento(mv, analysis, graph);
  });
  analysis.stats.avgMovementScore = movements.length > 0
    ? Math.round(movements.reduce((acc, mv) => acc + (mv.quality?.score ?? 0), 0) / movements.length)
    : 0;

  if (storeInState) {
    BACKEND_STATE.movementAnalysis = analysis;
    const validFilters = new Set(['ALL', 'ANOMALIES', ...movements.map(m => m.id)]);
    if (!validFilters.has(BACKEND_STATE.activeMovementFilter)) {
      BACKEND_STATE.activeMovementFilter = 'ALL';
    }
    const validMovIds = new Set(movements.map(m => m.id));
    if (!BACKEND_STATE.activeWorkflowMovementId || !validMovIds.has(BACKEND_STATE.activeWorkflowMovementId)) {
      BACKEND_STATE.activeWorkflowMovementId = movements[0]?.id || null;
    }
  }
  return analysis;
}

function seleccionarFiltroMovimientoBuzon(filterId = 'ALL') {
  BACKEND_STATE.activeMovementFilter = filterId || 'ALL';
  if (BACKEND_STATE.currentGraph) {
    renderDocumentosClasificadosEnBuzon(BACKEND_STATE.currentGraph);
  }
}

function reasignarDocumentoAMovimiento(docKey, targetMovementId) {
  if (!docKey || !targetMovementId) return;
  if (targetMovementId === 'AUTO') {
    delete BACKEND_STATE.manualMovementOverrides[docKey];
  } else {
    BACKEND_STATE.manualMovementOverrides[docKey] = targetMovementId;
  }
  if (BACKEND_STATE.currentGraph) {
    analizarMovimientosYAnomalias(BACKEND_STATE.currentGraph);
    renderBackendAnalysisDashboard(BACKEND_STATE.currentGraph);
    renderDocumentosClasificadosEnBuzon(BACKEND_STATE.currentGraph);
    sincronizarModulosConBackend(BACKEND_STATE.currentGraph, false);
    renderSemanticGraph4Columns(BACKEND_STATE.currentGraph);
    renderAuditorValidacionesEnComparator(BACKEND_STATE.currentGraph);
    renderBarrasContextoMovimiento();
    if (typeof window.renderWorkflowSummaryScreen === 'function') {
      const secRes = document.getElementById('sec-resumen');
      if (secRes && secRes.style.display !== 'none') window.renderWorkflowSummaryScreen();
    }
    if (typeof window.recordWorkflowAction === 'function') {
      window.recordWorkflowAction('buzon', `Reasignó documento a ${targetMovementId}`, docKey);
    }
    showToast(`✓ Documento reasignado a ${targetMovementId}.`, 'success');
  }
}

window.analizarMovimientosYAnomalias = analizarMovimientosYAnomalias;
window.seleccionarFiltroMovimientoBuzon = seleccionarFiltroMovimientoBuzon;
window.reasignarDocumentoAMovimiento = reasignarDocumentoAMovimiento;
window.reorganizarZipPorMovimientos = reorganizarZipPorMovimientos;

// ============================================================================
// VISOR INTEGRADO DE ARCHIVOS ESPECÍFICOS DEL EXPEDIENTE
// ============================================================================

function detectarMimeArchivo(filename) {
  const lower = String(filename || '').toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.xml')) return 'application/xml;charset=utf-8';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (lower.endsWith('.xls')) return 'application/vnd.ms-excel';
  if (lower.endsWith('.csv')) return 'text/csv;charset=utf-8';
  if (lower.endsWith('.json')) return 'application/json;charset=utf-8';
  if (lower.endsWith('.txt') || lower.endsWith('.err') || lower.endsWith('.m3') || /\.\d{3}$/.test(lower)) {
    return 'text/plain;charset=utf-8';
  }
  return 'application/octet-stream';
}

function _normPathLower(p) {
  return String(p || '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
}

function _basenameLower(p) {
  const norm = _normPathLower(p);
  const parts = norm.split('/').filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : '';
}

function _candidatosRutasEntry(entry) {
  const out = [];
  const p = _normPathLower(entry?.relPath || entry?.name);
  if (p) {
    out.push(p);
    if (p.includes('::')) {
      p.split('::').filter(Boolean).forEach(part => out.push(part));
    }
  }
  const sz = _normPathLower(entry?.sourceZip);
  if (sz && p) out.push(`${sz}/${p}`, `${sz}::${p}`);
  return out;
}

function buscarEntradaBinariaDocumento(doc, entriesList) {
  const list = Array.isArray(entriesList) ? entriesList : (BACKEND_STATE.fileEntries || []);
  if (!doc || list.length === 0) return null;

  // 1. Coincidencia criptográfica exacta por SHA-256 (desempata archivos con nombre idéntico entre movimientos)
  const docSha = String(doc.sha256 || '').trim().toLowerCase();
  if (docSha && docSha !== 'n/a') {
    const bySha = list.find(e => String(e.sha256 || '').trim().toLowerCase() === docSha);
    if (bySha) return bySha;
  }

  // 2. Coincidencia exacta por ruta interna o destino ZIP
  const targetPaths = [doc.ruta_interna_origen, doc.ruta_destino_zip].map(_normPathLower).filter(Boolean);
  for (const tp of targetPaths) {
    const exact = list.find(e => _candidatosRutasEntry(e).includes(tp));
    if (exact) return exact;
  }

  // 3. Coincidencia por sufijo de ruta (/ o ::)
  for (const tp of targetPaths) {
    const suffix = list.find(e => _candidatosRutasEntry(e).some(cand => cand.endsWith('/' + tp) || cand.endsWith('::' + tp)));
    if (suffix) return suffix;
  }

  // 4. Coincidencia por nombre estandarizado único
  const stdBase = _basenameLower(doc.nombre_estandarizado);
  if (stdBase) {
    const stdMatches = list.filter(e => _basenameLower(e.name) === stdBase || _basenameLower(e.relPath) === stdBase);
    if (stdMatches.length === 1) return stdMatches[0];
    if (stdMatches.length > 1 && Number(doc.peso_kb) > 0) {
      return [...stdMatches].sort((a, b) =>
        Math.abs(((Number(a.byteLength) || 0) / 1024) - Number(doc.peso_kb)) -
        Math.abs(((Number(b.byteLength) || 0) / 1024) - Number(doc.peso_kb))
      )[0];
    }
  }

  // 5. Coincidencia por archivo original desempatando por peso_kb si existe en ambos movimientos
  const origBase = _basenameLower(doc.archivo_original);
  if (origBase) {
    const baseMatches = list.filter(e => _basenameLower(e.name) === origBase || _basenameLower(e.relPath) === origBase);
    if (baseMatches.length === 1) return baseMatches[0];
    if (baseMatches.length > 1) {
      if (Number(doc.peso_kb) > 0) {
        return [...baseMatches].sort((a, b) =>
          Math.abs(((Number(a.byteLength) || 0) / 1024) - Number(doc.peso_kb)) -
          Math.abs(((Number(b.byteLength) || 0) / 1024) - Number(doc.peso_kb))
        )[0];
      }
      return baseMatches[0];
    }
  }
  return null;
}

async function asegurarEntradasExpedienteParaVisor() {
  if (Array.isArray(BACKEND_STATE.fileEntries) && BACKEND_STATE.fileEntries.length > 0) {
    return BACKEND_STATE.fileEntries;
  }
  const dbId = BACKEND_STATE.currentExpedienteId || BACKEND_STATE.currentGraph?.expediente_db_id;
  if (!dbId || typeof JSZip === 'undefined') return [];

  const zipResp = await fetch(`${API_BASE_URL}/expedientes/${encodeURIComponent(String(dbId))}/exportar-zip`);
  if (!zipResp.ok) throw new Error(`HTTP ${zipResp.status}`);
  const buf = await zipResp.arrayBuffer();
  const unpacked = await _desempaquetarZipLocal(buf, `EXPEDIENTE_${dbId}.zip`, '', 0);
  for (const uEntry of unpacked) {
    const u8 = await uEntry.getUint8().catch(() => null);
    if (u8) {
      uEntry._cachedU8 = u8;
      uEntry.byteLength = u8.length;
      uEntry.sha256 = await _sha256HexFromUint8(u8);
    }
  }
  BACKEND_STATE.fileEntries = unpacked;
  if (BACKEND_STATE.expedienteMeta) {
    BACKEND_STATE.expedienteMeta.fileEntries = unpacked;
  }
  return unpacked;
}

function _colLettersToIdx(colRef) {
  const letters = String(colRef || '').replace(/[^A-Z]/gi, '').toUpperCase();
  let n = 0;
  for (let i = 0; i < letters.length; i++) {
    n = n * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, n - 1);
}

function _decodeXmlEntities(s) {
  return String(s || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

async function _renderXlsxPreviewHtml(u8, filename) {
  if (!u8 || typeof JSZip === 'undefined') return null;
  try {
    const zip = await JSZip.loadAsync(u8);
    const shared = [];
    const ssFile = zip.file('xl/sharedStrings.xml');
    if (ssFile) {
      const ssXml = await ssFile.async('string');
      const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/gi;
      let siM;
      while ((siM = siRe.exec(ssXml)) !== null) {
        const inner = siM[1];
        const parts = [];
        const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
        let tM;
        while ((tM = tRe.exec(inner)) !== null) parts.push(_decodeXmlEntities(tM[1]));
        shared.push(parts.join(''));
      }
    }

    const sheetNames = Object.keys(zip.files)
      .filter(n => /^xl\/worksheets\/sheet\d+\.xml$/i.test(n) && !zip.files[n].dir)
      .sort()
      .slice(0, 3);
    if (sheetNames.length === 0) return null;

    const sections = [];
    for (let sIdx = 0; sIdx < sheetNames.length; sIdx++) {
      const sXml = await zip.files[sheetNames[sIdx]].async('string');
      const rows = [];
      const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/gi;
      let rM;
      while ((rM = rowRe.exec(sXml)) !== null && rows.length < 150) {
        const cells = [];
        const cRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/gi;
        let cM;
        while ((cM = cRe.exec(rM[1])) !== null) {
          const attrs = cM[1] || '';
          const body = cM[2] || '';
          const refM = attrs.match(/\br="([A-Z]+\d+)"/i);
          const typeM = attrs.match(/\bt="([^"]+)"/i);
          const colIdx = refM ? _colLettersToIdx(refM[1]) : cells.length;
          let val = '';
          if (typeM && typeM[1] === 'inlineStr') {
            const itM = body.match(/<t\b[^>]*>([\s\S]*?)<\/t>/i);
            val = itM ? _decodeXmlEntities(itM[1]) : '';
          } else {
            const vM = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/i);
            if (vM) {
              const rawV = _decodeXmlEntities(vM[1]);
              val = (typeM && typeM[1] === 's') ? (shared[Number(rawV)] ?? rawV) : rawV;
            }
          }
          while (cells.length < colIdx && cells.length < 24) cells.push('');
          if (colIdx < 24) cells[colIdx] = val;
        }
        if (cells.some(c => String(c).trim() !== '')) rows.push(cells);
      }

      const maxCols = Math.max(1, rows.reduce((mx, r) => Math.max(mx, r.length), 0));
      const rowsHtml = rows.length > 0
        ? rows.map((r, rIdx) => `
            <tr class="${rIdx === 0 ? 'bg-slate-100 dark:bg-gray-800 font-bold' : 'bg-white dark:bg-gray-900 hover:bg-slate-50 dark:hover:bg-gray-800/60'} border-b border-slate-200 dark:border-gray-800">
              <td class="px-2.5 py-1.5 font-mono text-[10px] text-slate-400 border-r border-slate-200 dark:border-gray-800 select-none">${rIdx + 1}</td>
              ${Array.from({ length: maxCols }, (_, ci) => `<td class="px-3 py-1.5 text-xs text-slate-800 dark:text-gray-200 border-r border-slate-100 dark:border-gray-800/80 whitespace-pre-wrap break-words max-w-xs">${esc(r[ci] ?? '')}</td>`).join('')}
            </tr>
          `).join('')
        : '<tr><td class="p-4 text-xs text-slate-500">Hoja sin datos visibles.</td></tr>';

      sections.push(`
        <div class="rounded-2xl border border-slate-200 dark:border-gray-700 overflow-hidden bg-white dark:bg-gray-900 shadow-sm">
          <div class="px-4 py-2 bg-emerald-50 dark:bg-emerald-950/40 border-b border-slate-200 dark:border-gray-700 flex items-center justify-between text-xs font-bold text-emerald-800 dark:text-emerald-300">
            <span><i class="fa-solid fa-file-excel mr-1.5"></i>${esc(filename)} · Hoja ${sIdx + 1}</span>
            <span class="font-mono text-[11px]">${rows.length} fila(s)</span>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-left border-collapse">${rowsHtml}</table>
          </div>
        </div>
      `);
    }
    return `<div class="p-4 sm:p-6 space-y-5">${sections.join('')}</div>`;
  } catch (err) {
    console.warn('No se pudo renderizar XLSX en visor:', err);
    return null;
  }
}

function _obtenerItemsVisiblesEnVisor(filterId = null) {
  const estructura = BACKEND_STATE.currentGraph?.estructura_ordenada || [];
  const analysis = BACKEND_STATE.movementAnalysis || (BACKEND_STATE.currentGraph ? analizarMovimientosYAnomalias(BACKEND_STATE.currentGraph, { storeInState: false }) : null);
  const docMetaByIndex = analysis?.docMetaByIndex || {};
  const activeMov = filterId || BACKEND_STATE.viewerMovementFilter || 'ALL';

  const allItems = estructura.map((doc, idx) => ({
    docIndex: idx,
    doc,
    metaItem: docMetaByIndex[idx] || {
      movementId: 'MOV_1',
      movementLabel: 'MOV 01',
      isBad: false,
      carpeta_normativa: doc.carpeta_normativa
    }
  }));

  if (activeMov === 'ALL') return allItems;
  if (activeMov === 'ANOMALIES') return allItems.filter(it => Boolean(it.metaItem?.isBad));
  return allItems.filter(it => !it.metaItem?.isBad && it.metaItem?.movementId === activeMov);
}

function renderVisorMovimientoBar() {
  const bar = document.getElementById('fv-movement-bar');
  if (!bar) return;
  const estructura = BACKEND_STATE.currentGraph?.estructura_ordenada || [];
  if (estructura.length === 0) {
    bar.innerHTML = '';
    bar.classList.add('hidden');
    return;
  }

  const analysis = BACKEND_STATE.movementAnalysis || analizarMovimientosYAnomalias(BACKEND_STATE.currentGraph, { storeInState: false });
  const movements = analysis?.movements || [];
  const badCount = analysis?.stats?.badDocsCount || 0;
  const activeMov = BACKEND_STATE.viewerMovementFilter || 'ALL';
  const items = _obtenerItemsVisiblesEnVisor(activeMov);
  const curIdx = BACKEND_STATE.viewerActiveDocIndex;
  const curPos = items.findIndex(it => it.docIndex === curIdx);

  const tabBtn = (id, label, count) => {
    const sel = activeMov === id;
    const cls = sel
      ? (id === 'ANOMALIES' ? 'bg-rose-600 text-white border-rose-700' : 'bg-blue-600 text-white border-blue-700')
      : (id === 'ANOMALIES' && count > 0
        ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-300 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-700'
        : 'bg-slate-100 hover:bg-slate-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-slate-700 dark:text-gray-200 border-slate-200 dark:border-gray-700');
    return `
      <button type="button" onclick="cambiarMovimientoEnVisor('${esc(id)}')" class="px-2.5 py-1 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${cls}">
        <span>${esc(label)}</span>
        <span class="px-1.5 py-0.2 rounded-full text-[10px] font-mono ${sel ? 'bg-white/20 text-white' : 'bg-white dark:bg-gray-900 text-slate-700 dark:text-gray-300'}">${count}</span>
      </button>
    `;
  };

  const optionsHtml = items.map((it, i) => {
    const movTag = it.metaItem?.movementLabel || 'MOV 01';
    const selAttr = it.docIndex === curIdx ? 'selected' : '';
    return `<option value="${it.docIndex}" ${selAttr}>#${i + 1} · [${esc(movTag)}] ${esc(it.doc.archivo_original)} (${esc(it.metaItem?.carpeta_normativa || it.doc.carpeta_normativa || '')})</option>`;
  }).join('');

  bar.classList.remove('hidden');
  bar.innerHTML = `
    <div class="flex flex-col gap-2.5">
      <div class="flex flex-wrap items-center gap-1.5">
        <span class="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-gray-400 mr-1">Movimiento:</span>
        ${tabBtn('ALL', 'Todos', estructura.length)}
        ${movements.map(mv => tabBtn(mv.id, `${mv.shortLabel}${mv.pedimento ? ' · Ped. ' + mv.pedimento : ''}`, mv.docIndices.length)).join('')}
        ${badCount > 0 ? tabBtn('ANOMALIES', 'En rojo', badCount) : ''}
      </div>
      <div class="flex items-center gap-2 min-w-0 w-full">
        <button type="button" onclick="navegarVisorArchivo(-1)" ${items.length <= 1 ? 'disabled' : ''} class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-slate-50 dark:bg-gray-800 hover:border-blue-400 text-xs font-bold text-slate-700 dark:text-gray-200 disabled:opacity-40 cursor-pointer shrink-0" title="Archivo anterior (←)">
          <i class="fa-solid fa-chevron-left"></i>
        </button>
        <select id="fv-file-select" onchange="abrirArchivoExpediente(Number(this.value))" class="flex-1 min-w-0 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs sm:text-[13px] font-mono text-slate-800 dark:text-gray-100">
          ${optionsHtml || '<option value="">Sin archivos en este movimiento</option>'}
        </select>
        <span class="text-xs font-mono font-semibold text-slate-600 dark:text-gray-300 whitespace-nowrap shrink-0 px-1">${curPos >= 0 ? `${curPos + 1}/${items.length}` : `0/${items.length}`}</span>
        <button type="button" onclick="navegarVisorArchivo(1)" ${items.length <= 1 ? 'disabled' : ''} class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-slate-50 dark:bg-gray-800 hover:border-blue-400 text-xs font-bold text-slate-700 dark:text-gray-200 disabled:opacity-40 cursor-pointer shrink-0" title="Siguiente archivo (→)">
          <i class="fa-solid fa-chevron-right"></i>
        </button>
      </div>
    </div>
  `;
}

async function abrirVisorPorMovimiento(movementId = 'ALL') {
  const items = _obtenerItemsVisiblesEnVisor(movementId);
  if (items.length === 0) {
    if (typeof showToast === 'function') {
      showToast(`No hay archivos cargados para visualizar en ${movementId}.`, 'info');
    }
    return;
  }
  BACKEND_STATE.viewerMovementFilter = movementId || 'ALL';
  await abrirArchivoExpediente(items[0].docIndex, movementId);
}

async function cambiarMovimientoEnVisor(movementId = 'ALL') {
  BACKEND_STATE.viewerMovementFilter = movementId || 'ALL';
  const items = _obtenerItemsVisiblesEnVisor(movementId);
  if (items.length > 0) {
    const keepSame = items.find(it => it.docIndex === BACKEND_STATE.viewerActiveDocIndex);
    await abrirArchivoExpediente((keepSame || items[0]).docIndex, movementId);
  } else {
    renderVisorMovimientoBar();
  }
}

async function navegarVisorArchivo(delta = 1) {
  const items = _obtenerItemsVisiblesEnVisor(BACKEND_STATE.viewerMovementFilter || 'ALL');
  if (items.length === 0) return;
  const pos = items.findIndex(it => it.docIndex === BACKEND_STATE.viewerActiveDocIndex);
  const nextPos = pos < 0 ? 0 : (pos + delta + items.length) % items.length;
  await abrirArchivoExpediente(items[nextPos].docIndex, BACKEND_STATE.viewerMovementFilter || 'ALL');
}

async function abrirArchivoExpediente(docIndex, movementFilterOpt = null) {
  const estructura = BACKEND_STATE.currentGraph?.estructura_ordenada || [];
  const idx = Number(docIndex);
  const doc = Number.isInteger(idx) && idx >= 0 && idx < estructura.length ? estructura[idx] : null;
  if (!doc) {
    if (typeof showToast === 'function') showToast('No se encontró la referencia del archivo seleccionado.', 'error');
    return;
  }

  const analysis = BACKEND_STATE.movementAnalysis || (BACKEND_STATE.currentGraph ? analizarMovimientosYAnomalias(BACKEND_STATE.currentGraph, { storeInState: false }) : null);
  const metaItem = analysis?.docMetaByIndex?.[idx] || null;
  BACKEND_STATE.viewerActiveDocIndex = idx;
  if (movementFilterOpt) {
    BACKEND_STATE.viewerMovementFilter = movementFilterOpt;
  } else if (!BACKEND_STATE.viewerMovementFilter) {
    BACKEND_STATE.viewerMovementFilter = metaItem?.movementId || 'ALL';
  }

  let entry = buscarEntradaBinariaDocumento(doc);
  if (!entry) {
    try {
      if (typeof showToast === 'function') showToast(`Recuperando "${doc.archivo_original}" desde SQLite...`, 'info');
      await asegurarEntradasExpedienteParaVisor();
      entry = buscarEntradaBinariaDocumento(doc);
    } catch (err) {
      if (typeof showToast === 'function') showToast(`No se pudo descargar el archivo desde SQLite: ${err.message}`, 'error');
      return;
    }
  }

  if (!entry || typeof entry.getUint8 !== 'function') {
    if (typeof showToast === 'function') showToast(`Binario no disponible en memoria ni SQLite para ${doc.archivo_original}.`, 'warning');
    return;
  }

  const u8 = entry._cachedU8 || (await entry.getUint8());
  const filename = doc.archivo_original || entry.name || 'archivo';
  const mime = detectarMimeArchivo(filename);

  if (BACKEND_STATE.viewerBlobUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(BACKEND_STATE.viewerBlobUrl);
    } catch (e) { }
  }
  let url = '#';
  if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const blob = new Blob([u8], { type: mime });
    url = URL.createObjectURL(blob);
    BACKEND_STATE.viewerBlobUrl = url;
  }

  const modal = document.getElementById('file-viewer-modal');
  const titleEl = document.getElementById('fv-title');
  const metaEl = document.getElementById('fv-meta');
  const openTabEl = document.getElementById('fv-open-tab');
  const downloadEl = document.getElementById('fv-download-link');
  const bodyEl = document.getElementById('fv-body');

  const metaParts = [
    metaItem?.movementLabel || 'MOV 01',
    doc.nombre_amigable || doc.clase_documento || '',
    metaItem?.carpeta_normativa || doc.carpeta_normativa || '',
    metaItem?.detectedDate ? `Fecha: ${metaItem.detectedDate}` : '',
    metaItem?.materialPreview ? `Material: ${metaItem.materialPreview}` : '',
    `${Number(doc.peso_kb || (u8.length / 1024)).toFixed(2)} KB`
  ].filter(Boolean);

  if (titleEl) titleEl.textContent = filename;
  if (metaEl) metaEl.textContent = metaParts.join(' · ');
  if (openTabEl) openTabEl.href = url;
  if (downloadEl) {
    downloadEl.href = url;
    downloadEl.download = filename;
  }

  if (bodyEl) {
    const lower = filename.toLowerCase();
    if (mime === 'application/pdf') {
      bodyEl.innerHTML = `<iframe src="${url}" title="${esc(filename)}" class="w-full h-full border-0 bg-white"></iframe>`;
    } else if (mime.startsWith('image/')) {
      bodyEl.innerHTML = `<div class="w-full h-full flex items-center justify-center p-6"><img src="${url}" alt="${esc(filename)}" class="max-w-full max-h-full object-contain rounded-xl shadow-lg bg-white"></div>`;
    } else if (lower.endsWith('.xlsx')) {
      const xlsxHtml = await _renderXlsxPreviewHtml(u8, filename);
      if (xlsxHtml) {
        bodyEl.innerHTML = xlsxHtml;
      } else {
        bodyEl.innerHTML = `<div class="p-8 text-center text-xs text-slate-500">No se pudo previsualizar el archivo Excel. Usa el botón <strong>Descargar</strong>.</div>`;
      }
    } else if (mime.startsWith('text/') || mime === 'application/xml;charset=utf-8' || mime.startsWith('application/json')) {
      const decoded = _decodificarBytesTexto(u8, 'utf-8', 600000);
      const linePrefix = lower.endsWith('.xml') ? 'XML' : 'TEXTO';
      bodyEl.innerHTML = `
        <div class="p-4 sm:p-6">
          <div class="mb-2 text-[11px] font-mono text-slate-500 dark:text-gray-400">Vista previa (${linePrefix} · ${u8.length.toLocaleString()} bytes)</div>
          <pre class="p-5 rounded-2xl bg-slate-900 text-slate-100 font-mono text-xs leading-relaxed overflow-x-auto whitespace-pre-wrap break-words border border-slate-700">${esc(decoded)}</pre>
        </div>
      `;
    } else {
      bodyEl.innerHTML = `
        <div class="w-full h-full flex flex-col items-center justify-center p-8 text-center">
          <div class="w-16 h-16 rounded-2xl bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 flex items-center justify-center text-2xl mb-4">
            <i class="fa-solid fa-file-arrow-down"></i>
          </div>
          <h4 class="text-base font-bold text-slate-900 dark:text-white mb-1">${esc(filename)}</h4>
          <p class="text-xs sm:text-sm text-slate-500 dark:text-gray-400 max-w-md mb-5">
            Este formato (${esc(doc.extension || mime)}) no se previsualiza directamente en el navegador. Descárgalo para abrirlo con tu aplicación local.
          </p>
          <a href="${url}" download="${esc(filename)}" class="px-5 py-2.5 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-bold shadow-md inline-flex items-center gap-2">
            <i class="fa-solid fa-download"></i>
            <span>Descargar ${esc(filename)}</span>
          </a>
        </div>
      `;
    }
  }

  renderVisorMovimientoBar();
  if (modal) {
    modal.classList.remove('hidden');
  }
  if (typeof window.recordWorkflowAction === 'function') {
    window.recordWorkflowAction('buzon', `Abrió archivo [${metaItem?.movementLabel || 'MOV 01'}]: ${filename}`, `${metaItem?.carpeta_normativa || doc.carpeta_normativa || ''} · ${Number(doc.peso_kb || (u8.length / 1024)).toFixed(1)} KB`);
  }
}

function cerrarVisorArchivoExpediente() {
  const modal = document.getElementById('file-viewer-modal');
  const bodyEl = document.getElementById('fv-body');
  const barEl = document.getElementById('fv-movement-bar');
  if (modal) modal.classList.add('hidden');
  if (bodyEl) bodyEl.innerHTML = '';
  if (barEl) {
    barEl.innerHTML = '';
    barEl.classList.add('hidden');
  }
  BACKEND_STATE.viewerActiveDocIndex = null;
  if (BACKEND_STATE.viewerBlobUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(BACKEND_STATE.viewerBlobUrl);
    } catch (e) { }
    BACKEND_STATE.viewerBlobUrl = null;
  }
}

document.addEventListener('keydown', (e) => {
  const modal = document.getElementById('file-viewer-modal');
  if (!modal || modal.classList.contains('hidden')) return;
  if (e.key === 'Escape') {
    cerrarVisorArchivoExpediente();
  } else if (e.key === 'ArrowLeft' && !/^(INPUT|SELECT|TEXTAREA)$/i.test(e.target?.tagName || '')) {
    navegarVisorArchivo(-1);
  } else if (e.key === 'ArrowRight' && !/^(INPUT|SELECT|TEXTAREA)$/i.test(e.target?.tagName || '')) {
    navegarVisorArchivo(1);
  }
});

window.detectarMimeArchivo = detectarMimeArchivo;
window.buscarEntradaBinariaDocumento = buscarEntradaBinariaDocumento;
window.abrirArchivoExpediente = abrirArchivoExpediente;
window.abrirVisorPorMovimiento = abrirVisorPorMovimiento;
window.cambiarMovimientoEnVisor = cambiarMovimientoEnVisor;
window.navegarVisorArchivo = navegarVisorArchivo;
window.cerrarVisorArchivoExpediente = cerrarVisorArchivoExpediente;

function _resolverMovimientoDeRecurso(res, analysis) {
  const movements = analysis?.movements || [];
  if (movements.length === 0) return null;
  if (movements.length === 1) return movements[0].id;

  const docList = analysis?.docMetaList || [];
  const resSha = String(res?._sourceSha256 || res?.sha256 || '').trim().toLowerCase();
  if (resSha && resSha !== 'n/a') {
    const bySha = docList.find(m => String(m.sha256 || '').trim().toLowerCase() === resSha && !m.isBad && m.movementId !== 'ANOMALIES');
    if (bySha) return bySha.movementId;
  }

  const resRel = _normPathLower(res?._sourceRelPath || res?.relPath || res?._sourceName || res?.name);
  if (resRel) {
    const byExactPath = docList.find(m => {
      if (m.isBad || m.movementId === 'ANOMALIES') return false;
      const cand = _normPathLower(m.ruta_interna_origen || m.archivo_original);
      return cand === resRel || cand.endsWith('/' + resRel) || cand.endsWith('::' + resRel) || resRel.endsWith('/' + cand) || resRel.endsWith('::' + cand);
    });
    if (byExactPath) return byExactPath.movementId;
  }

  const ped = String(res?._pedimentoHint || res?.pedimento || '').trim();
  if (ped) {
    const byPed = movements.find(mv => String(mv.pedimento || '').trim() === ped);
    if (byPed) return byPed.id;
  }

  const invRef = String(res?._coveFolio || res?.numeroFacturaOriginal || '').trim().toUpperCase();
  if (invRef) {
    const byInv = movements.find(mv => mv.invoiceRefs && mv.invoiceRefs.has(invRef));
    if (byInv) return byInv.id;
  }

  if (resRel) {
    const segs = _extraerSegmentosCarpetaSinNormativas(resRel.replace(/::/g, '/'));
    const topDir = String(segs[0] || '').toLowerCase();
    if (topDir) {
      const byFolder = movements.find(mv => {
        const mvFolders = Array.from(mv.folders || []).map(f => String(f).toLowerCase());
        return mvFolders.includes(topDir) || String(mv.folderName || '').toLowerCase().includes(topDir);
      });
      if (byFolder) return byFolder.id;
    }
  }
  return null;
}

function obtenerContextoMovimientoActivo(movementIdOpt = null) {
  const graph = BACKEND_STATE.currentGraph || null;
  const meta = BACKEND_STATE.expedienteMeta || {};
  const analysis = BACKEND_STATE.movementAnalysis || (graph ? analizarMovimientosYAnomalias(graph, { storeInState: false }) : null);
  const movements = analysis?.movements || [];
  if (!graph || movements.length === 0) return null;

  const targetId = movementIdOpt || BACKEND_STATE.activeWorkflowMovementId || movements[0].id;
  const movement = movements.find(m => m.id === targetId) || movements[0];
  const isMultiMovement = movements.length > 1;
  const estructura = graph.estructura_ordenada || [];
  const docIndicesSet = new Set(movement.docIndices || []);
  const docs = estructura.filter((_, idx) => docIndicesSet.has(idx));

  const m3List = Array.isArray(meta.m3List) ? meta.m3List : [];
  const matchingM3s = m3List.filter(m => {
    const rId = _resolverMovimientoDeRecurso(m, analysis);
    if (rId) return rId === movement.id;
    if (movement.pedimento && m.pedimento) return String(m.pedimento) === String(movement.pedimento);
    return !isMultiMovement;
  });
  const m3 = matchingM3s[0] || (!isMultiMovement ? meta.m3 : null);

  const allCoves = Array.isArray(meta.coveList) ? meta.coveList : [];
  const coveEntries = [];
  allCoves.forEach((cRec, globalIdx) => {
    const ownerMov = _resolverMovimientoDeRecurso(cRec, analysis);
    if (ownerMov === movement.id || (!ownerMov && !isMultiMovement)) {
      coveEntries.push({ cove: cRec, globalIndex: globalIdx });
    }
  });

  const allSatCfdis = Array.isArray(meta.satCfdiList) ? meta.satCfdiList : [];
  const satCfdiList = allSatCfdis.filter(cf => {
    const ownerMov = _resolverMovimientoDeRecurso(cf, analysis);
    return ownerMov === movement.id || (!ownerMov && !isMultiMovement);
  });

  const docsShaSet = new Set(docs.map(d => String(d.sha256 || '').trim().toLowerCase()).filter(s => s && s !== 'n/a'));
  const docsPathSet = new Set(docs.flatMap(d => [_normPathLower(d.ruta_interna_origen), _normPathLower(d.archivo_original)].filter(Boolean)));
  const docsNameSet = new Set(docs.map(d => _basenameLower(d.archivo_original)).filter(Boolean));
  const allNodes = graph.nodes || [];
  const allEdges = graph.edges || [];

  let graphNodes = allNodes;
  let graphEdges = allEdges;
  if (isMultiMovement && allNodes.length > 0) {
    const matchedNodes = allNodes.filter(n => {
      const nSha = String(n?.lineage?.sha256 || '').trim().toLowerCase();
      if (nSha && docsShaSet.has(nSha)) return true;
      const nFile = _normPathLower(n?.lineage?.archivoOrigen);
      if (nFile && (docsPathSet.has(nFile) || docsNameSet.has(_basenameLower(nFile)))) return true;
      const nFolio = String(n?.folio || '').toUpperCase();
      if (movement.pedimento && nFolio.includes(String(movement.pedimento).toUpperCase())) return true;
      return false;
    });
    if (matchedNodes.length > 0) {
      graphNodes = matchedNodes;
      const nodeIdSet = new Set(matchedNodes.map(n => n.id));
      graphEdges = allEdges.filter(e => nodeIdSet.has(e.from || e.from_node) && nodeIdSet.has(e.to));
    }
  }

  const globalId = graph.identidad || {};
  const pedimento = movement.pedimento || m3?.pedimento || (!isMultiMovement && globalId.numero_pedimento !== 'SIN_PEDIMENTO' ? globalId.numero_pedimento : '') || '';
  const patente = movement.patente || m3?.patente || (!isMultiMovement && globalId.patente !== 'DESC' ? globalId.patente : '') || '';
  const aduana = movement.aduana || m3?.aduana || (!isMultiMovement && globalId.aduana !== 'DESC' ? globalId.aduana : '') || '';
  const cvePedimento = movement.cvePedimento || m3?.cvePedimento || (!isMultiMovement && globalId.cve_pedimento !== 'DESC' ? globalId.cve_pedimento : '') || '';
  const rfc = movement.rfc || m3?.rfcMx || (!isMultiMovement && globalId.rfc !== 'SIN_RFC' && globalId.rfc !== 'DESC' ? globalId.rfc : '') || '';

  let calcScoped = null;
  const globalCalc = graph.calculo_aduanal || null;
  if (!isMultiMovement) {
    calcScoped = globalCalc;
  } else if (globalCalc && pedimento && String(globalId.numero_pedimento || '') === String(pedimento)) {
    calcScoped = globalCalc;
  } else if (m3) {
    const tc = Number(m3.tipoCambio) || Number(globalCalc?.tipoCambio) || 0;
    const valUsd = (m3.partidas551 || []).reduce((acc, p) => acc + (Number(p.valorDolares) || 0), 0) ||
      (m3.facturas505 || []).reduce((acc, f) => acc + (Number(f.valorDolares) || 0), 0);
    const valComercialMxn = (m3.partidas551 || []).reduce((acc, p) => acc + (Number(p.valorComercialMxn) || 0), 0) ||
      (tc > 0 && valUsd > 0 ? Math.round(valUsd * tc * 100) / 100 : 0);
    if (valUsd > 0 || valComercialMxn > 0 || m3.cvePedimento) {
      calcScoped = {
        fuenteDatos: `SAAI M3 ${movement.shortLabel}`,
        tipoOperacion: m3.tipoOperacion === 'TOCE.EXP' ? 'EXPORTACION_RETORNO' : 'IMPORTACION',
        cvePedimento: m3.cvePedimento || cvePedimento || '',
        tipoCambio: tc,
        monedasDetectadas: [m3.moneda505 || 'USD'],
        totalPartidas551: (m3.partidas551 || []).length || 1,
        valorFacturasUsd: Math.round(valUsd * 100) / 100,
        valorPartidasUsd: Math.round(valUsd * 100) / 100,
        valorComercialMxn: Math.round(valComercialMxn * 100) / 100,
        fletesMxn: 0,
        segurosMxn: 0,
        embalajesMxn: 0,
        otrosIncrementablesMxn: 0,
        totalIncrementablesMxn: 0,
        valorAduanaMxn: Math.round(valComercialMxn * 100) / 100,
        contribuciones: [],
        validaciones: [],
        exposicionMultasMxn: 0,
        estadoAritmetico: `Datos aislados ${movement.shortLabel}`
      };
    }
  } else if (coveEntries.length > 0) {
    const valUsd = coveEntries.reduce((acc, entry) => {
      return acc + (entry.cove.mercancias || []).reduce((a2, m) => a2 + (Number(m.valorDolares || m.valorTotal) || 0), 0);
    }, 0);
    const tc = Number(coveEntries[0].cove.tipoCambio) || 0;
    const valComMxn = tc > 0 && valUsd > 0 ? Math.round(valUsd * tc * 100) / 100 : 0;
    if (valUsd > 0) {
      calcScoped = {
        fuenteDatos: `COVE/CFDI ${movement.shortLabel}`,
        tipoOperacion: coveEntries[0].cove.tipoOperacion === 'TOCE.EXP' ? 'EXPORTACION_RETORNO' : 'IMPORTACION',
        cvePedimento: cvePedimento || '',
        tipoCambio: tc,
        monedasDetectadas: [coveEntries[0].cove.tipoMoneda || 'USD'],
        totalPartidas551: coveEntries[0].cove.mercancias?.length || 1,
        valorFacturasUsd: Math.round(valUsd * 100) / 100,
        valorPartidasUsd: Math.round(valUsd * 100) / 100,
        valorComercialMxn: valComMxn,
        fletesMxn: 0,
        segurosMxn: 0,
        embalajesMxn: 0,
        otrosIncrementablesMxn: 0,
        totalIncrementablesMxn: 0,
        valorAduanaMxn: valComMxn,
        contribuciones: [],
        validaciones: [],
        exposicionMultasMxn: 0,
        estadoAritmetico: `Comprobante ${movement.shortLabel}`
      };
    }
  }

  return {
    analysis,
    movements,
    movement,
    movementId: movement.id,
    shortLabel: movement.shortLabel,
    fileTag: isMultiMovement ? String(movement.shortLabel || movement.id).replace(/\s+/g, '').toUpperCase() : '',
    isMultiMovement,
    docs,
    m3,
    coveEntries,
    satCfdiList,
    defaultSatCfdi: satCfdiList[0] || null,
    graphNodes,
    graphEdges,
    calcScoped,
    pedimento,
    patente,
    aduana,
    cvePedimento,
    rfc
  };
}
window.obtenerContextoMovimientoActivo = obtenerContextoMovimientoActivo;

function _tieneDatosRealesCove(cove) {
  if (!cove || typeof cove !== 'object') return false;
  return Boolean(
    cove._isGeneratedCove ||
    cove.emisor?.nombre ||
    cove.emisor?.domicilio?.calle ||
    cove.destinatario?.nombre ||
    cove.destinatario?.domicilio?.calle ||
    cove.correoElectronico ||
    (cove.patenteAduanal || []).length > 0 ||
    (cove.mercancias || []).length > 0
  );
}

function _limpiarClonCove(cRec) {
  if (!cRec || typeof cRec !== 'object') return null;
  const clone = JSON.parse(JSON.stringify(cRec));
  ['_satCfdi', '_coveFolio', '_sourceRelPath', '_sourceName', '_sourceSha256', '_sourceZip', '_pedimentoHint', '_sourceLabel', '_sourceKind', '_isGeneratedCove'].forEach(k => {
    delete clone[k];
  });
  return clone;
}

function _sincronizarGeneratedCovesDesdeMeta(analysis, meta) {
  const movements = analysis?.movements || [];
  const coveList = meta?.coveList || [];
  if (movements.length === 0 || coveList.length === 0) return;

  coveList.forEach(cRec => {
    const ownerMov = _resolverMovimientoDeRecurso(cRec, analysis) || (movements.length === 1 ? movements[0].id : null);
    if (!ownerMov) return;
    const isOfficial = Boolean(cRec._isGeneratedCove || cRec._sourceKind === 'COVE_XML' || cRec._sourceKind === 'COVE_PDF' || (cRec.emisor?.nombre && cRec.destinatario?.identificacion && (cRec.mercancias || []).length > 0));
    if (!isOfficial) return;
    const existing = BACKEND_STATE.generatedCovesByMovement?.[ownerMov];
    if (existing && existing.updatedByUser) return;
    const mv = movements.find(m => m.id === ownerMov);
    BACKEND_STATE.generatedCovesByMovement[ownerMov] = {
      movementId: ownerMov,
      shortLabel: mv?.shortLabel || ownerMov,
      pedimento: mv?.pedimento || cRec._pedimentoHint || '',
      sourceLabel: cRec._sourceLabel || (cRec._sourceKind === 'COVE_PDF' ? 'Acuse COVE PDF' : 'XML COVE / Expediente'),
      cove: _limpiarClonCove(cRec),
      isOfficial: true,
      updatedByUser: false,
      updatedAt: existing?.updatedAt || new Date().toISOString()
    };
  });
}

function registrarCoveGeneradoEnMovimiento(coveObj, opts = {}) {
  if (!coveObj || typeof coveObj !== 'object') return;
  const ctx = obtenerContextoMovimientoActivo(opts.movementId || null);
  const mvId = opts.movementId || ctx?.movementId || BACKEND_STATE.activeWorkflowMovementId;
  if (!mvId) return;

  const cleanClone = _limpiarClonCove(coveObj);
  if (!cleanClone) return;
  BACKEND_STATE.generatedCovesByMovement[mvId] = {
    movementId: mvId,
    shortLabel: ctx?.shortLabel || mvId,
    pedimento: ctx?.pedimento || '',
    sourceLabel: opts.sourceLabel || 'COVE generado en sesión',
    cove: cleanClone,
    isOfficial: true,
    updatedByUser: opts.updatedByUser !== false,
    updatedAt: new Date().toISOString()
  };
  BACKEND_STATE.movementCoveDrafts[mvId] = JSON.parse(JSON.stringify(cleanClone));
  if (typeof renderBarrasContextoMovimiento === 'function') {
    renderBarrasContextoMovimiento();
  }
}
window.registrarCoveGeneradoEnMovimiento = registrarCoveGeneradoEnMovimiento;

function _listarMovimientosConCoveDisponible(excludeMovementId = null) {
  const graph = BACKEND_STATE.currentGraph || null;
  const analysis = BACKEND_STATE.movementAnalysis || (graph ? analizarMovimientosYAnomalias(graph, { storeInState: false }) : null);
  const meta = BACKEND_STATE.expedienteMeta || {};
  const movements = analysis?.movements || [];
  const results = [];

  _sincronizarGeneratedCovesDesdeMeta(analysis, meta);

  movements.forEach(mv => {
    if (excludeMovementId && mv.id === excludeMovementId) return;

    const gen = BACKEND_STATE.generatedCovesByMovement?.[mv.id];
    if (gen && _tieneDatosRealesCove(gen.cove)) {
      results.push({
        movementId: mv.id,
        shortLabel: mv.shortLabel,
        pedimento: mv.pedimento || gen.pedimento || '',
        sourceLabel: gen.sourceLabel || 'COVE generado',
        cove: gen.cove,
        priority: 1
      });
      return;
    }

    const draft = BACKEND_STATE.movementCoveDrafts?.[mv.id];
    if (draft && _tieneDatosRealesCove(draft)) {
      results.push({
        movementId: mv.id,
        shortLabel: mv.shortLabel,
        pedimento: mv.pedimento || '',
        sourceLabel: `Borrador ${mv.shortLabel}`,
        cove: draft,
        priority: 2
      });
      return;
    }

    const covesInMov = (meta.coveList || []).filter(c => _resolverMovimientoDeRecurso(c, analysis) === mv.id);
    const bestCove = covesInMov.find(c => _tieneDatosRealesCove(c));
    if (bestCove) {
      results.push({
        movementId: mv.id,
        shortLabel: mv.shortLabel,
        pedimento: mv.pedimento || bestCove._pedimentoHint || '',
        sourceLabel: bestCove._sourceLabel || `Expediente ${mv.shortLabel}`,
        cove: bestCove,
        priority: 3
      });
    }
  });

  return results.sort((a, b) => a.priority - b.priority);
}

function _buscarPlantillaCoveExistente(excludeMovementId = null) {
  const list = _listarMovimientosConCoveDisponible(excludeMovementId);
  return list.length > 0 ? list[0] : null;
}

function _mezclarPlantillaCoveEnDestino(targetCove, templateCove, ctx = null, forceOverwrite = false) {
  if (!targetCove || !templateCove) return { cove: targetCove, fieldsCopied: 0 };
  let fieldsCopied = 0;
  const _isBlank = (v) => v === null || v === undefined || String(v).trim() === '' || String(v).trim() === '—';
  const _copyScalar = (dstObj, srcObj, key) => {
    if (!dstObj || !srcObj) return;
    if ((forceOverwrite || _isBlank(dstObj[key])) && !_isBlank(srcObj[key])) {
      dstObj[key] = srcObj[key];
      fieldsCopied++;
    }
  };

  if (forceOverwrite || _isBlank(targetCove.tipoOperacion)) _copyScalar(targetCove, templateCove, 'tipoOperacion');
  if (forceOverwrite || _isBlank(targetCove.tipoFigura)) _copyScalar(targetCove, templateCove, 'tipoFigura');
  _copyScalar(targetCove, templateCove, 'tipoMoneda');
  if ((forceOverwrite || !(Number(targetCove.tipoCambio) > 0)) && Number(templateCove.tipoCambio) > 0) {
    targetCove.tipoCambio = templateCove.tipoCambio;
    fieldsCopied++;
  }
  _copyScalar(targetCove, templateCove, 'correoElectronico');
  _copyScalar(targetCove, templateCove, 'observaciones');

  if ((forceOverwrite || !(targetCove.patenteAduanal || []).length) && Array.isArray(templateCove.patenteAduanal) && templateCove.patenteAduanal.length > 0) {
    targetCove.patenteAduanal = [...templateCove.patenteAduanal];
    fieldsCopied++;
  }
  if ((forceOverwrite || !(targetCove.rfcConsulta || []).length) && Array.isArray(templateCove.rfcConsulta) && templateCove.rfcConsulta.length > 0) {
    targetCove.rfcConsulta = [...templateCove.rfcConsulta];
    fieldsCopied++;
  }

  targetCove.factura = targetCove.factura || {};
  if (templateCove.factura) {
    if (forceOverwrite || _isBlank(targetCove.factura.subdivision) || targetCove.factura.subdivision === '0') {
      if (!_isBlank(templateCove.factura.subdivision) && templateCove.factura.subdivision !== targetCove.factura.subdivision) {
        targetCove.factura.subdivision = templateCove.factura.subdivision;
        fieldsCopied++;
      }
    }
    if (forceOverwrite || _isBlank(targetCove.factura.certificadoOrigen) || targetCove.factura.certificadoOrigen === '0') {
      if (!_isBlank(templateCove.factura.certificadoOrigen) && templateCove.factura.certificadoOrigen !== targetCove.factura.certificadoOrigen) {
        targetCove.factura.certificadoOrigen = templateCove.factura.certificadoOrigen;
        fieldsCopied++;
      }
    }
    _copyScalar(targetCove.factura, templateCove.factura, 'numeroExportadorAutorizado');
  }

  const domKeys = ['calle', 'numeroExterior', 'numeroInterior', 'colonia', 'localidad', 'municipio', 'entidadFederativa', 'pais', 'codigoPostal'];
  const copyParty = (dstParty, srcParty, allowFullCopy = true) => {
    if (!srcParty) return;
    dstParty.domicilio = dstParty.domicilio || {};
    const srcDom = srcParty.domicilio || {};
    if (allowFullCopy) {
      if (forceOverwrite || _isBlank(dstParty.tipoIdentificador) || dstParty.identificacion === '') {
        _copyScalar(dstParty, srcParty, 'tipoIdentificador');
      }
      _copyScalar(dstParty, srcParty, 'identificacion');
      _copyScalar(dstParty, srcParty, 'nombre');
      _copyScalar(dstParty, srcParty, 'apellidoPaterno');
      _copyScalar(dstParty, srcParty, 'apellidoMaterno');
      domKeys.forEach(dk => _copyScalar(dstParty.domicilio, srcDom, dk));
    } else {
      _copyScalar(dstParty.domicilio, srcDom, 'pais');
    }
  };

  targetCove.emisor = targetCove.emisor || { tipoIdentificador: '0', identificacion: '', nombre: '', apellidoPaterno: '', apellidoMaterno: '', domicilio: {} };
  targetCove.destinatario = targetCove.destinatario || { tipoIdentificador: '1', identificacion: '', nombre: '', apellidoPaterno: '', apellidoMaterno: '', domicilio: {} };

  const ownRfc = String(ctx?.rfc || targetCove.destinatario?.identificacion || '').trim().toUpperCase();
  const tplRfc = String(templateCove.destinatario?.identificacion || '').trim().toUpperCase();
  const isExpo = (targetCove.tipoOperacion || templateCove.tipoOperacion) === 'TOCE.EXP';
  const sameContributor = !ownRfc || !tplRfc || ownRfc === tplRfc;

  if (isExpo) {
    const ownExpRfc = String(ctx?.rfc || targetCove.emisor?.identificacion || '').trim().toUpperCase();
    const tplExpRfc = String(templateCove.emisor?.identificacion || '').trim().toUpperCase();
    copyParty(targetCove.emisor, templateCove.emisor, forceOverwrite || !ownExpRfc || !tplExpRfc || ownExpRfc === tplExpRfc);
    copyParty(targetCove.destinatario, templateCove.destinatario, true);
  } else {
    copyParty(targetCove.emisor, templateCove.emisor, true);
    copyParty(targetCove.destinatario, templateCove.destinatario, forceOverwrite || sameContributor);
    if (!forceOverwrite && ownRfc) {
      targetCove.destinatario.identificacion = ownRfc;
    }
  }

  const hasOwnMercancias = Array.isArray(targetCove.mercancias) && targetCove.mercancias.length > 0;
  const hasValuedOwnMercancias = hasOwnMercancias && targetCove.mercancias.some(it =>
    Number(it.valorTotal || it.valorDolares || 0) > 0 || (it.descripcionGenerica && !/^OPERACION\s/i.test(String(it.descripcionGenerica)))
  );
  const hasOwnScopedValuation = Number(ctx?.calcScoped?.valorFacturasUsd || 0) > 0;
  if (Array.isArray(templateCove.mercancias) && templateCove.mercancias.length > 0) {
    if (forceOverwrite || (!hasValuedOwnMercancias && !hasOwnScopedValuation)) {
      targetCove.mercancias = JSON.parse(JSON.stringify(templateCove.mercancias));
      fieldsCopied++;
    } else if (hasOwnMercancias) {
      const tplItem = templateCove.mercancias[0];
      targetCove.mercancias.forEach(item => {
        if (_isBlank(item.claveUnidadMedida) && !_isBlank(tplItem.claveUnidadMedida)) {
          item.claveUnidadMedida = tplItem.claveUnidadMedida;
          fieldsCopied++;
        }
        if (_isBlank(item.tipoMoneda) && !_isBlank(tplItem.tipoMoneda)) {
          item.tipoMoneda = tplItem.tipoMoneda;
          fieldsCopied++;
        }
      });
    }
  }

  if (_isBlank(targetCove.numeroFacturaOriginal) && (!ctx?.pedimento || forceOverwrite) && !_isBlank(templateCove.numeroFacturaOriginal)) {
    targetCove.numeroFacturaOriginal = templateCove.numeroFacturaOriginal;
    fieldsCopied++;
  }
  if (_isBlank(targetCove.fechaExpedicion) && !_isBlank(templateCove.fechaExpedicion)) {
    targetCove.fechaExpedicion = templateCove.fechaExpedicion;
    fieldsCopied++;
  }

  return { cove: targetCove, fieldsCopied };
}

function copiarCoveDesdeMovimiento(sourceMovId) {
  const ctx = obtenerContextoMovimientoActivo();
  if (!ctx || !ctx.movement) return;
  const sources = _listarMovimientosConCoveDisponible(ctx.movementId);
  const chosenSrc = sources.find(s => s.movementId === sourceMovId);
  if (!chosenSrc || !chosenSrc.cove) {
    if (typeof showToast === 'function') showToast('No se encontró un COVE generado en el movimiento seleccionado.', 'warning');
    return;
  }

  if (typeof readFormInputs === 'function') readFormInputs();
  const baseTarget = JSON.parse(JSON.stringify(APP_STATE.cove || (typeof _createBlankCoveRecord === 'function' ? _createBlankCoveRecord() : {})));
  const preservedFactura = String(baseTarget.numeroFacturaOriginal || '').trim();
  const preservedFecha = String(baseTarget.fechaExpedicion || '').trim();

  const merged = _mezclarPlantillaCoveEnDestino(baseTarget, chosenSrc.cove, ctx, true);
  if (preservedFactura) merged.cove.numeroFacturaOriginal = preservedFactura;
  if (preservedFecha) merged.cove.fechaExpedicion = preservedFecha;
  merged.cove._manualEdited = true;

  APP_STATE.cove = merged.cove;
  BACKEND_STATE.movementCoveDrafts[ctx.movementId] = JSON.parse(JSON.stringify(merged.cove));
  BACKEND_STATE.coveInheritedFromByMovement[ctx.movementId] = {
    sourceMovId: chosenSrc.movementId,
    sourceMovLabel: chosenSrc.shortLabel,
    sourceLabel: chosenSrc.sourceLabel,
    fieldsCopied: merged.fieldsCopied
  };

  if (typeof populateFormInputs === 'function') populateFormInputs();
  if (typeof renderItemsTable === 'function') renderItemsTable();
  if (typeof updateLiveSummary === 'function') updateLiveSummary();
  if (typeof updateSatKpiCards === 'function') updateSatKpiCards();
  if (typeof updateSatComparatorTable === 'function') updateSatComparatorTable();
  renderBarrasContextoMovimiento();

  if (typeof window.recordWorkflowAction === 'function') {
    window.recordWorkflowAction('cove', `[${ctx.shortLabel}] Jaló COVE desde ${chosenSrc.shortLabel}`, `${chosenSrc.sourceLabel} · ${merged.fieldsCopied} campo(s) aplicados`);
  }
  if (typeof showToast === 'function') {
    showToast(`✓ Se jaló el COVE de ${chosenSrc.shortLabel} hacia ${ctx.shortLabel} (${merged.fieldsCopied} campo(s) aplicados).`, 'success');
  }
}
window.copiarCoveDesdeMovimiento = copiarCoveDesdeMovimiento;

function _renderMovementContextBannerHtml(ctx, opts = {}) {
  if (!ctx || !ctx.movement) return '';
  const mv = ctx.movement;
  const compact = Boolean(opts.compact);
  const pillButtons = ctx.movements.map(m => {
    const isAct = m.id === ctx.movementId;
    const cls = isAct
      ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
      : 'bg-white dark:bg-gray-900 text-slate-700 dark:text-gray-200 border-slate-300 dark:border-gray-600 hover:border-blue-500';
    return `
      <button type="button" onclick="seleccionarMovimientoTrabajo('${esc(m.id)}', { fromUser: true })"
              class="px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${cls}"
              title="${esc(m.title)}">
        <span class="font-mono">${esc(m.shortLabel)}</span>
        <span class="opacity-85 font-normal">${esc(m.pedimento ? 'Ped. ' + m.pedimento : m.docIndices.length + ' docs')}</span>
      </button>
    `;
  }).join('');

  const metaChips = [
    ctx.pedimento ? { label: 'Pedimento', value: ctx.pedimento } : null,
    ctx.cvePedimento ? { label: 'Clave', value: ctx.cvePedimento } : null,
    ctx.rfc ? { label: 'RFC', value: ctx.rfc } : null,
    mv.dateLabel ? { label: 'Fecha', value: mv.dateLabel } : null,
    mv.materialSummary ? { label: 'Material', value: mv.materialSummary } : null
  ].filter(Boolean);

  if (compact) {
    return `
      <div class="flex flex-wrap items-center gap-2.5 min-w-0 flex-1">
        <span class="px-2.5 py-1 rounded-full text-[11px] font-mono font-bold ${_movBadgeClasses(mv.color)} shrink-0">
          Activo: ${esc(mv.shortLabel)}
        </span>
        <span class="text-xs sm:text-[13px] text-slate-700 dark:text-gray-200 font-semibold break-words leading-snug">
          ${esc(mv.title)}${ctx.pedimento ? ` · Ped. ${esc(ctx.pedimento)}` : ''}
        </span>
      </div>
      <div class="flex flex-wrap items-center gap-1.5 shrink-0">${pillButtons}</div>
    `;
  }

  const metaChipsHtml = metaChips.length > 0
    ? `
      <div class="flex flex-wrap items-center gap-2 pt-2 border-t border-indigo-200/70 dark:border-indigo-800/60">
        ${metaChips.map(ch => `
          <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/90 dark:bg-gray-900/75 border border-indigo-200/80 dark:border-indigo-800/80 text-xs">
            <span class="text-[10px] font-bold uppercase tracking-wide text-slate-500 dark:text-gray-400">${esc(ch.label)}:</span>
            <strong class="font-mono text-slate-900 dark:text-white break-words">${esc(ch.value)}</strong>
          </span>
        `).join('')}
      </div>
    `
    : '';

  const isCoveStep = opts.stepId === 'cove';
  let coveInheritanceRow = '';
  if (isCoveStep) {
    const inheritedInfo = BACKEND_STATE.coveInheritedFromByMovement?.[ctx.movementId];
    const ownGen = BACKEND_STATE.generatedCovesByMovement?.[ctx.movementId];
    const hasOwnXmlOrPdf = (ctx.coveEntries || []).some(en => en.cove?._isGeneratedCove || en.cove?._sourceKind === 'COVE_XML' || en.cove?._sourceKind === 'COVE_PDF');
    const availableSources = _listarMovimientosConCoveDisponible(ctx.movementId);

    const originChip = (ownGen || hasOwnXmlOrPdf)
      ? `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-100/90 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-700 text-xs font-bold text-emerald-800 dark:text-emerald-200"><i class="fa-solid fa-circle-check"></i> COVE propio detectado</span>`
      : inheritedInfo
        ? `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-100/90 dark:bg-indigo-950/60 border border-indigo-300 dark:border-indigo-700 text-xs font-bold text-indigo-800 dark:text-indigo-200"><i class="fa-solid fa-code-merge"></i> Datos jalados automáticamente desde ${esc(inheritedInfo.sourceMovLabel)}</span>`
        : `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/90 dark:bg-gray-900/75 border border-slate-200 dark:border-gray-700 text-xs font-semibold text-slate-600 dark:text-gray-300">Prellenado base del movimiento</span>`;

    const copyButtons = availableSources.map(src => `
      <button type="button" onclick="copiarCoveDesdeMovimiento('${esc(src.movementId)}')" class="px-3 py-1 rounded-xl bg-white dark:bg-gray-900 hover:bg-indigo-600 hover:text-white border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-200 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer" title="Copiar estructura, domicilios y datos del COVE de ${esc(src.shortLabel)}">
        <i class="fa-solid fa-clone"></i>
        <span>Jalar COVE de ${esc(src.shortLabel)}${src.pedimento ? ' (' + esc(src.pedimento) + ')' : ''}</span>
      </button>
    `).join('');

    coveInheritanceRow = `
      <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-indigo-200/70 dark:border-indigo-800/60">
        ${originChip}
        ${copyButtons ? `<div class="flex flex-wrap items-center gap-1.5">${copyButtons}</div>` : ''}
      </div>
    `;
  }

  return `
    <div class="p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-indigo-50 via-blue-50 to-sky-50 dark:from-indigo-950/40 dark:via-blue-950/35 dark:to-sky-950/35 border border-indigo-200 dark:border-indigo-800 space-y-3">
      <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-2.5 min-w-0">
          <span class="px-2.5 py-1 rounded-full text-[11px] font-mono font-bold ${_movBadgeClasses(mv.color)} shrink-0">
            Movimiento activo: ${esc(mv.shortLabel)}
          </span>
          <strong class="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white break-words leading-snug">
            ${esc(opts.heading || mv.title)}
          </strong>
        </div>
        <div class="flex flex-wrap items-center gap-1.5 shrink-0">
          <span class="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-gray-400 mr-1">Cambiar movimiento:</span>
          ${pillButtons}
        </div>
      </div>
      <p class="text-xs sm:text-[13px] text-slate-600 dark:text-gray-300 leading-relaxed break-words">
        ${esc(opts.subtitle || 'Selecciona si deseas trabajar esta pantalla con el Movimiento 1, 2 u otro del lote.')}
      </p>
      ${metaChipsHtml}
      ${coveInheritanceRow}
    </div>
  `;
}

function renderBarrasContextoMovimiento() {
  const ctx = obtenerContextoMovimientoActivo();
  const barIds = ['wf-movement-context-bar', 'cove-movement-context-bar', 'sat-movement-context-bar', 'mve-movement-context-bar'];

  if (!ctx || !ctx.movement) {
    barIds.forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.innerHTML = '';
        el.classList.add('hidden');
      }
    });
    return;
  }

  const wfBar = document.getElementById('wf-movement-context-bar');
  if (wfBar) {
    if (ctx.isMultiMovement) {
      wfBar.innerHTML = _renderMovementContextBannerHtml(ctx, { compact: true });
      wfBar.classList.remove('hidden');
    } else {
      wfBar.innerHTML = '';
      wfBar.classList.add('hidden');
    }
  }

  const stepConfigs = [
    {
      id: 'cove-movement-context-bar',
      stepId: 'cove',
      heading: `${ctx.shortLabel} · Generador COVE VUCEM`,
      subtitle: 'Si otro movimiento ya tiene COVE generado, se heredan automáticamente emisor, domicilios y configuración reutilizable.'
    },
    {
      id: 'sat-movement-context-bar',
      stepId: 'comparator',
      heading: `${ctx.shortLabel} · Auditoría y Cotejo SAT`,
      subtitle: 'La validación 3-Vías (CSF, CFDI, COVE), UUID fiscal y el Dictamen PDF se generan para este movimiento.'
    },
    {
      id: 'mve-movement-context-bar',
      stepId: 'mve',
      heading: `${ctx.shortLabel} · Manifestación de Valor (MVE E2)`,
      subtitle: 'Los importes comerciales, incrementables y valor en aduana corresponden a este movimiento.'
    }
  ];

  stepConfigs.forEach(cfg => {
    const el = document.getElementById(cfg.id);
    if (!el) return;
    if (ctx.movements.length > 0) {
      el.innerHTML = _renderMovementContextBannerHtml(ctx, cfg);
      el.classList.remove('hidden');
    } else {
      el.innerHTML = '';
      el.classList.add('hidden');
    }
  });
}
window.renderBarrasContextoMovimiento = renderBarrasContextoMovimiento;

function seleccionarMovimientoTrabajo(movementId, options = {}) {
  const graph = BACKEND_STATE.currentGraph;
  const analysis = BACKEND_STATE.movementAnalysis || (graph ? analizarMovimientosYAnomalias(graph, { storeInState: false }) : null);
  const movements = analysis?.movements || [];
  const mv = movements.find(m => m.id === movementId);
  if (!mv) return;

  const prevId = BACKEND_STATE.activeWorkflowMovementId;
  if (prevId && prevId !== mv.id && typeof APP_STATE !== 'undefined' && APP_STATE.cove) {
    if (typeof readFormInputs === 'function') readFormInputs();
    BACKEND_STATE.movementCoveDrafts[prevId] = JSON.parse(JSON.stringify(APP_STATE.cove));
  }

  BACKEND_STATE.activeWorkflowMovementId = mv.id;
  if (graph) {
    sincronizarModulosConBackend(graph, false, mv.id);
    renderSemanticGraph4Columns(graph);
    renderAuditorValidacionesEnComparator(graph);
    renderBackendAnalysisDashboard(graph);
  }
  renderBarrasContextoMovimiento();

  if (typeof window.renderWorkflowSummaryScreen === 'function') {
    const secRes = document.getElementById('sec-resumen');
    if (secRes && secRes.style.display !== 'none') window.renderWorkflowSummaryScreen();
  }

  if (options.fromUser) {
    const stepId = window.WORKFLOW_STATE?.currentStepId || 'buzon';
    if (typeof window.recordWorkflowAction === 'function') {
      window.recordWorkflowAction(stepId, `Seleccionó ${mv.shortLabel} para trabajar`, `${mv.title}${mv.pedimento ? ' · Ped. ' + mv.pedimento : ''}`);
    }
    if (!options.silentToast && typeof showToast === 'function') {
      showToast(`✓ Trabajando sobre ${mv.shortLabel}${mv.pedimento ? ' (Ped. ' + mv.pedimento + ')' : ''}`, 'info');
    }
  }
}
window.seleccionarMovimientoTrabajo = seleccionarMovimientoTrabajo;

function trabajarMovimientoEnPaso(movementId, stepId = 'cove') {
  seleccionarMovimientoTrabajo(movementId, { fromUser: true });
  if (typeof navigate === 'function') {
    navigate(stepId);
  }
}
window.trabajarMovimientoEnPaso = trabajarMovimientoEnPaso;

function guardarMveMovimientoActivo() {
  if (typeof recalculateMveTotals === 'function') recalculateMveTotals();
  const ctx = obtenerContextoMovimientoActivo();
  const tag = ctx ? `${ctx.shortLabel}${ctx.pedimento ? ' · Ped. ' + ctx.pedimento : ''}` : 'Expediente actual';
  if (ctx && typeof window.markMovementStepProgress === 'function') {
    window.markMovementStepProgress(ctx.movementId, 'mve', 'MVE E2 guardada');
  }
  if (typeof window.markWorkflowStepCompleted === 'function') {
    window.markWorkflowStepCompleted('mve', `MVE (${tag})`);
  }
  if (typeof window.recordWorkflowAction === 'function') {
    window.recordWorkflowAction('mve', `Guardó cálculo MVE E2 (${tag})`, document.getElementById('mve-calc-aduana')?.textContent || '');
  }
  if (typeof showToast === 'function') {
    showToast(`✓ MVE E2 guardada para ${tag}.`, 'success');
  }
}
window.guardarMveMovimientoActivo = guardarMveMovimientoActivo;

function renderSelectorCovesExpediente(ctxOpt = null) {
  const bar = document.getElementById('cove-expediente-selector-bar');
  const select = document.getElementById('cove-expediente-select');
  const countEl = document.getElementById('cove-expediente-count');
  const sourceEl = document.getElementById('cove-expediente-source');
  const meta = BACKEND_STATE.expedienteMeta;
  const ctx = ctxOpt || obtenerContextoMovimientoActivo();
  const scopedEntries = ctx
    ? ctx.coveEntries
    : (meta?.coveList || []).map((cove, idx) => ({ cove, globalIndex: idx }));

  if (!bar || !select) return;
  if (scopedEntries.length === 0) {
    bar.classList.add('hidden');
    select.innerHTML = '';
    if (countEl) countEl.textContent = '0';
    if (sourceEl) sourceEl.textContent = '';
    return;
  }

  bar.classList.remove('hidden');
  if (countEl) countEl.textContent = String(scopedEntries.length);
  if (sourceEl) {
    const parts = [];
    if (ctx?.shortLabel) parts.push(ctx.shortLabel);
    if (meta?.sourceLabel) parts.push(meta.sourceLabel);
    sourceEl.textContent = parts.length > 0 ? `· ${parts.join(' · ')}` : '';
  }

  select.innerHTML = scopedEntries.map((entry, localIdx) => {
    const cRec = entry.cove;
    const gIdx = entry.globalIndex;
    const totalUsd = (cRec.mercancias || []).reduce((acc, m) => acc + (Number(m.valorDolares || m.valorTotal) || 0), 0);
    const labelFactura = cRec._coveFolio || cRec.numeroFacturaOriginal || `COVE #${localIdx + 1}`;
    const shortId = labelFactura.length > 22 ? `${labelFactura.slice(0, 12)}...${labelFactura.slice(-6)}` : labelFactura;
    const mon = cRec.tipoMoneda || 'USD';
    const usdTxt = totalUsd > 0 ? ` · ${mon} ${totalUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '';
    const dateTxt = cRec.fechaExpedicion ? ` · ${cRec.fechaExpedicion}` : '';
    return `<option value="${gIdx}" ${gIdx === (meta?.selectedIndex || 0) ? 'selected' : ''}>#${localIdx + 1} · ${esc(shortId)}${esc(usdTxt)}${esc(dateTxt)}</option>`;
  }).join('');
}

function seleccionarCoveDeExpediente(indexRaw, ctxOpt = null) {
  const meta = BACKEND_STATE.expedienteMeta;
  const list = meta?.coveList || [];
  const idx = Number(indexRaw);
  if (!Number.isInteger(idx) || idx < 0 || idx >= list.length) return;

  meta.selectedIndex = idx;
  const ctx = ctxOpt || obtenerContextoMovimientoActivo();
  const chosen = JSON.parse(JSON.stringify(list[idx]));
  const satMatch = chosen._satCfdi || meta.satCfdiByUuid?.[String(chosen.numeroFacturaOriginal || '').toUpperCase()] || ctx?.defaultSatCfdi || null;
  delete chosen._satCfdi;
  delete chosen._coveFolio;
  delete chosen._sourceRelPath;
  delete chosen._sourceName;
  delete chosen._sourceSha256;
  delete chosen._sourceZip;
  delete chosen._pedimentoHint;
  const sourceLbl = chosen._sourceLabel || meta.fechaFuente || meta.sourceLabel || '';
  delete chosen._sourceLabel;

  if (typeof APP_STATE !== 'undefined') {
    APP_STATE.cove = chosen;
    if (APP_STATE.satValidation) {
      APP_STATE.satValidation.cfdi = satMatch || null;
    }
  }

  const elFechaSrc = document.getElementById('cove-fecha-source');
  if (elFechaSrc) elFechaSrc.textContent = chosen.fechaExpedicion && sourceLbl ? `(${sourceLbl})` : '';

  if (typeof populateFormInputs === 'function') populateFormInputs();
  if (typeof renderItemsTable === 'function') renderItemsTable();
  if (typeof updateLiveSummary === 'function') updateLiveSummary();
  if (typeof updateSatKpiCards === 'function') updateSatKpiCards();
  if (typeof updateSatComparatorTable === 'function') updateSatComparatorTable();

  const sel = document.getElementById('cove-expediente-select');
  if (sel && String(sel.value) !== String(idx)) sel.value = String(idx);
}
window.seleccionarCoveDeExpediente = seleccionarCoveDeExpediente;

async function procesarArchivosEnBackendReal(fileListOrArray) {
  const rawFiles = Array.from(fileListOrArray || []);
  const candidateFiles = rawFiles.filter(
    (f) => !esBasuraSistemaOperativo(f, f._relativePath || f.webkitRelativePath || f.name)
  );
  if (candidateFiles.length === 0) {
    showToast('No se encontraron archivos válidos en la carpeta o selección (solo ocultos o de sistema).', 'error');
    return;
  }

  const zeroByteList = candidateFiles
    .filter((f) => (Number(f.size) || 0) === 0)
    .map((f) => ({
      archivo_original: f.name,
      ruta_interna_origen: f._relativePath || f.webkitRelativePath || f.name,
      peso_kb: 0,
      reason: 'Archivo vacío (0 bytes) o dañado',
      code: 'ARCHIVO_DANADO'
    }));
  const files = candidateFiles.filter((f) => (Number(f.size) || 0) > 0);
  if (files.length === 0) {
    showToast(`Todos los archivos seleccionados (${zeroByteList.length}) están vacíos (0 bytes) o dañados.`, 'error');
    return;
  }

  limpiarExpedienteActual(true);
  BACKEND_STATE.localZeroByteFiles = zeroByteList;

  const spinner = document.getElementById('master-processing-spinner');
  const statusTxt = document.getElementById('master-processing-status');
  if (spinner) spinner.classList.remove('hidden');
  if (statusTxt) {
    statusTxt.textContent = `Empaquetando y analizando ${files.length} archivo(s) reales en POST /api/v1/expedientes/analizar...`;
  }

  try {
    // Inspeccionar localmente XMLs, SAAI M3, PDFs y archivos dentro de ZIP para obtener fecha, movimientos y anomalías
    BACKEND_STATE.expedienteMeta = await inspeccionarArchivosExpedienteLocal(files);

    const payloadFiles = await empaquetarCarpetaComoZipSiAplica(files);
    const graphResponse = await apiAnalizarExpediente(payloadFiles);
    BACKEND_STATE.currentGraph = graphResponse;
    BACKEND_STATE.currentExpedienteId = graphResponse.expediente_db_id || graphResponse.batchId;

    // Renderizar todos los paneles con la respuesta oficial CustomsGraphResponse
    aplicarCustomsGraphResponse(graphResponse);

    // Actualizar salud e historial SQLite
    await checkBackendConnection();
    await refreshHistorialYBitacora();

    if (spinner) spinner.classList.add('hidden');
    const docsLen = graphResponse.estructura_ordenada?.length || 0;
    const pedNum = graphResponse.identidad?.numero_pedimento || 'Sin pedimento';
    const movStats = BACKEND_STATE.movementAnalysis?.stats || {};
    const movSummary = movStats.totalMovements > 1 ? ` · ${movStats.totalMovements} movimientos` : '';
    const badSummary = movStats.badDocsCount > 0 ? ` · ${movStats.badDocsCount} en rojo` : '';
    if (typeof window.markWorkflowStepCompleted === 'function') {
      window.markWorkflowStepCompleted('buzon', `${docsLen} docs${movSummary}${badSummary} · Ped. ${pedNum}`);
    }
    if (typeof window.recordWorkflowAction === 'function') {
      window.recordWorkflowAction(
        'buzon',
        'Procesó y clasificó expediente con IA',
        `Expediente #${graphResponse.expediente_db_id || graphResponse.batchId} · ${docsLen} documentos${movSummary}${badSummary} · Pedimento ${pedNum}`
      );
    }
    showToast(
      `✓ Expediente #${graphResponse.expediente_db_id || graphResponse.batchId} auditado (${docsLen} docs, ${movStats.totalMovements || 1} mov.${movStats.badDocsCount ? `, ${movStats.badDocsCount} en rojo` : ''}).`,
      movStats.badDocsCount > 0 ? 'warning' : 'success'
    );
  } catch (err) {
    if (spinner) spinner.classList.add('hidden');
    showToast(`Error en Backend API v1: ${err.message}`, 'error');
    console.error('Error en apiAnalizarExpediente:', err);
  }
}

// ============================================================================
// 5. RENDERIZADO COMPLETO DE CustomsGraphResponse EN LA UI
// ============================================================================

function aplicarCustomsGraphResponse(data) {
  if (!data) return;
  BACKEND_STATE.currentGraph = data;
  if (data.expediente_db_id) {
    BACKEND_STATE.currentExpedienteId = data.expediente_db_id;
  }

  // 0. Identificar movimientos y marcar archivos con error o que no pertenecen
  analizarMovimientosYAnomalias(data);

  // 1. Renderizar Dashboard Completo del Backend en Buzón Ingesta
  renderBackendAnalysisDashboard(data);

  // 2. Actualizar panel de documentos separados / ZIP con los resultados reales del Backend
  renderDocumentosClasificadosEnBuzon(data);

  // 3. Sincronizar campos con MVE E2, COVE y Auditoría
  sincronizarModulosConBackend(data, false);

  // 4. Renderizar Grafo Altana de 4 Columnas Semánticas (x = 80, 440, 800, 1160)
  renderSemanticGraph4Columns(data);

  // 5. Actualizar tabla de Auditoría con las validaciones reales del backend
  renderAuditorValidacionesEnComparator(data);
}

function sincronizarModulosConBackend(data, notify = false, movementIdOpt = null) {
  if (!data) return;

  const setIfPositive = (id, val) => {
    const el = document.getElementById(id);
    if (!el) return;
    const num = Number(val);
    el.value = num > 0 ? String(num) : '';
  };

  const ctx = obtenerContextoMovimientoActivo(movementIdOpt);
  const calc = ctx ? ctx.calcScoped : (data.calculo_aduanal || null);
  if (calc) {
    setIfPositive('mve-pagado', calc.valorComercialMxn);
    setIfPositive('mve-por-pagar', 0);
    setIfPositive('mve-fletes', calc.fletesMxn);
    setIfPositive('mve-seguros', calc.segurosMxn);
    setIfPositive('mve-embalajes', calc.embalajesMxn);
    setIfPositive('mve-otros', calc.otrosIncrementablesMxn);
    setIfPositive('mve-decrementables', 0);
    if (typeof recalculateMveTotals === 'function') recalculateMveTotals();
  } else {
    ['mve-pagado', 'mve-por-pagar', 'mve-fletes', 'mve-seguros', 'mve-embalajes', 'mve-otros', 'mve-decrementables'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    if (typeof recalculateMveTotals === 'function') recalculateMveTotals();
  }

  const id = data.identidad || {};
  const expMeta = BACKEND_STATE.expedienteMeta || {};
  const activePed = ctx ? ctx.pedimento : (id.numero_pedimento && id.numero_pedimento !== 'SIN_PEDIMENTO' ? id.numero_pedimento : '');
  const activePatente = ctx ? ctx.patente : (id.patente && id.patente !== 'DESC' ? id.patente : '');
  const activeAduana = ctx ? ctx.aduana : (id.aduana && id.aduana !== 'DESC' ? id.aduana : '');
  const activeCve = ctx ? ctx.cvePedimento : (id.cve_pedimento && id.cve_pedimento !== 'DESC' ? id.cve_pedimento : (calc?.cvePedimento || ''));
  const activeRfc = ctx ? ctx.rfc : (id.rfc && id.rfc !== 'SIN_RFC' && id.rfc !== 'DESC' ? id.rfc : '');

  if (APP_STATE?.cove) {
    _sincronizarGeneratedCovesDesdeMeta(ctx?.analysis, expMeta);
    const scopedEntries = ctx ? ctx.coveEntries : (expMeta.coveList || []).map((cove, idx) => ({ cove, globalIndex: idx }));
    if (scopedEntries.length > 0) {
      const stillInScope = scopedEntries.some(en => en.globalIndex === (expMeta.selectedIndex || 0));
      const targetIdx = stillInScope ? (expMeta.selectedIndex || 0) : scopedEntries[0].globalIndex;
      const chosenEntry = scopedEntries.find(en => en.globalIndex === targetIdx)?.cove;
      renderSelectorCovesExpediente(ctx);
      seleccionarCoveDeExpediente(targetIdx, ctx);

      if (ctx && chosenEntry && !chosenEntry._isGeneratedCove && chosenEntry._sourceKind !== 'COVE_XML' && chosenEntry._sourceKind !== 'COVE_PDF') {
        const savedDraft = BACKEND_STATE.movementCoveDrafts?.[ctx.movementId];
        if (savedDraft) {
          _mezclarPlantillaCoveEnDestino(APP_STATE.cove, savedDraft, ctx, false);
        }
        const needsReusedFields = !APP_STATE.cove.correoElectronico || !APP_STATE.cove.emisor?.nombre || !APP_STATE.cove.emisor?.domicilio?.calle || !(APP_STATE.cove.patenteAduanal || []).length;
        if (needsReusedFields) {
          const tpl = _buscarPlantillaCoveExistente(ctx.movementId);
          if (tpl) {
            const inh = _mezclarPlantillaCoveEnDestino(APP_STATE.cove, tpl.cove, ctx, false);
            if (inh.fieldsCopied > 0) {
              BACKEND_STATE.coveInheritedFromByMovement[ctx.movementId] = {
                sourceMovId: tpl.movementId,
                sourceMovLabel: tpl.shortLabel,
                sourceLabel: tpl.sourceLabel,
                fieldsCopied: inh.fieldsCopied
              };
              if (typeof populateFormInputs === 'function') populateFormInputs();
              if (typeof renderItemsTable === 'function') renderItemsTable();
              if (typeof updateLiveSummary === 'function') updateLiveSummary();
              if (typeof updateSatKpiCards === 'function') updateSatKpiCards();
              if (typeof updateSatComparatorTable === 'function') updateSatComparatorTable();
            }
          }
        }
      }
    } else {
      renderSelectorCovesExpediente(ctx);
      const savedDraft = ctx && BACKEND_STATE.movementCoveDrafts?.[ctx.movementId];
      const freshCove = savedDraft
        ? JSON.parse(JSON.stringify(savedDraft))
        : (typeof _createBlankCoveRecord === 'function' ? _createBlankCoveRecord() : {
          tipoOperacion: 'TOCE.IMP',
          tipoFigura: '1',
          numeroFacturaOriginal: '',
          fechaExpedicion: '',
          tipoMoneda: '',
          tipoCambio: '',
          correoElectronico: '',
          observaciones: '',
          rfcConsulta: [],
          patenteAduanal: [],
          factura: { subdivision: '0', certificadoOrigen: '0', numeroExportadorAutorizado: '' },
          emisor: { tipoIdentificador: '0', identificacion: '', nombre: '', apellidoPaterno: '', apellidoMaterno: '', domicilio: { calle: '', numeroExterior: '', numeroInterior: '', colonia: '', localidad: '', municipio: '', entidadFederativa: '', pais: '', codigoPostal: '' } },
          destinatario: { tipoIdentificador: '1', identificacion: '', nombre: '', apellidoPaterno: '', apellidoMaterno: '', domicilio: { calle: '', numeroExterior: '', numeroInterior: '', colonia: '', localidad: '', municipio: '', entidadFederativa: '', pais: '', codigoPostal: '' } },
          mercancias: []
        });
      APP_STATE.cove = freshCove;
      if (APP_STATE.satValidation) {
        APP_STATE.satValidation.cfdi = ctx?.defaultSatCfdi || null;
      }

      if (calc) {
        APP_STATE.cove.tipoCambio = Number(calc.tipoCambio) > 0 ? Number(calc.tipoCambio) : '';
        if (!APP_STATE.cove.tipoMoneda && Array.isArray(calc.monedasDetectadas) && calc.monedasDetectadas.length > 0) {
          APP_STATE.cove.tipoMoneda = calc.monedasDetectadas[0];
        }
        APP_STATE.cove.tipoOperacion = calc.tipoOperacion === 'EXPORTACION_RETORNO' ? 'TOCE.EXP' : 'TOCE.IMP';
        APP_STATE.cove.tipoFigura = APP_STATE.cove.tipoOperacion === 'TOCE.EXP' ? '4' : '1';
      }

      // Resolver fecha del movimiento activo con prioridad estricta (movimiento -> meta -> docs -> grafo)
      const mvDates = ctx?.movement?.dates ? Array.from(ctx.movement.dates) : [];
      let fechaFinal = normalizarFechaIso(APP_STATE.cove.fechaExpedicion) || normalizarFechaIso(mvDates[0]);
      let fechaFuente = fechaFinal ? (ctx?.shortLabel ? `Documentos ${ctx.shortLabel}` : 'XML COVE / CFDI') : '';

      if (!fechaFinal && (!ctx || !ctx.isMultiMovement) && expMeta.fechaExpedicion) {
        fechaFinal = normalizarFechaIso(expMeta.fechaExpedicion);
        fechaFuente = expMeta.fechaFuente || 'Expediente';
      }

      if (!fechaFinal) {
        const docsToCheck = ctx ? ctx.docs : (data.estructura_ordenada || []);
        const candidates = [data.batchName];
        docsToCheck.forEach(doc => {
          candidates.push(doc.archivo_original, doc.ruta_interna_origen);
        });
        (ctx ? ctx.graphNodes : (data.nodes || [])).forEach(n => {
          candidates.push(n.folio);
          if (n.attributes) Object.values(n.attributes).forEach(v => candidates.push(v));
          (n.summaryMetrics || []).forEach(m => candidates.push(m.value));
        });
        for (const cand of candidates) {
          const norm = extraerFechaDeTexto(cand) || extraerFechaDeNombreArchivo(cand);
          if (norm) {
            fechaFinal = norm;
            fechaFuente = 'Metadatos del movimiento';
            break;
          }
        }
      }

      if (!fechaFinal && (data.expediente_db_id || (data.nodes && data.nodes.length > 0))) {
        fechaFinal = normalizarFechaIso(data.expediente_fecha || data.generatedAt);
        if (fechaFinal) fechaFuente = 'Registro expediente';
      }

      APP_STATE.cove.fechaExpedicion = fechaFinal;
      const elFechaSrc = document.getElementById('cove-fecha-source');
      if (elFechaSrc) elFechaSrc.textContent = fechaFinal && fechaFuente ? `(${fechaFuente})` : '';

      const isExpo = APP_STATE.cove.tipoOperacion === 'TOCE.EXP';
      if (activeRfc) {
        if (isExpo) {
          if (!APP_STATE.cove.emisor.identificacion) {
            APP_STATE.cove.emisor.tipoIdentificador = '1';
            APP_STATE.cove.emisor.identificacion = activeRfc;
          }
        } else if (!APP_STATE.cove.destinatario.identificacion) {
          APP_STATE.cove.destinatario.tipoIdentificador = '1';
          APP_STATE.cove.destinatario.identificacion = activeRfc;
        }
      }
      if (activePatente && (!APP_STATE.cove.patenteAduanal || APP_STATE.cove.patenteAduanal.length === 0)) {
        APP_STATE.cove.patenteAduanal = [activePatente];
      }
      if (!APP_STATE.cove.numeroFacturaOriginal && activePed) {
        const firstInv = ctx?.movement?.invoiceRefs ? Array.from(ctx.movement.invoiceRefs)[0] : '';
        APP_STATE.cove.numeroFacturaOriginal = firstInv || `PED-${activePed}`;
      }
      const valUsd = Number(calc?.valorFacturasUsd || calc?.valorPartidasUsd || 0);
      if ((!APP_STATE.cove.mercancias || APP_STATE.cove.mercancias.length === 0) && (valUsd > 0 || ctx?.movement?.materialSummary)) {
        const mon = APP_STATE.cove.tipoMoneda || 'USD';
        if (!APP_STATE.cove.tipoMoneda) APP_STATE.cove.tipoMoneda = mon;
        const matLabel = ctx?.movement?.materialSummary ? ` (${ctx.movement.materialSummary})` : '';
        APP_STATE.cove.mercancias = [{
          descripcionGenerica: `OPERACION ${activeCve || 'ADUANAL'} · PEDIMENTO ${activePed || ''}${matLabel}`.trim(),
          claveUnidadMedida: '06',
          tipoMoneda: mon,
          cantidad: '1',
          valorUnitario: valUsd.toFixed(6),
          valorTotal: valUsd.toFixed(6),
          valorDolares: valUsd.toFixed(4),
          descripcionesEspecificas: []
        }];
      }

      // Jalar automáticamente estructura reutilizable desde cualquier COVE ya generado o capturado en otro movimiento
      if (ctx) {
        const tpl = _buscarPlantillaCoveExistente(ctx.movementId);
        if (tpl && (!savedDraft || !savedDraft._manualEdited)) {
          const inh = _mezclarPlantillaCoveEnDestino(APP_STATE.cove, tpl.cove, ctx, false);
          if (inh.fieldsCopied > 0) {
            BACKEND_STATE.coveInheritedFromByMovement[ctx.movementId] = {
              sourceMovId: tpl.movementId,
              sourceMovLabel: tpl.shortLabel,
              sourceLabel: tpl.sourceLabel,
              fieldsCopied: inh.fieldsCopied
            };
          }
        }
        BACKEND_STATE.movementCoveDrafts[ctx.movementId] = JSON.parse(JSON.stringify(APP_STATE.cove));
      }

      if (typeof populateFormInputs === 'function') populateFormInputs();
      if (typeof renderItemsTable === 'function') renderItemsTable();
      if (typeof updateLiveSummary === 'function') updateLiveSummary();
      if (typeof updateSatKpiCards === 'function') updateSatKpiCards();
      if (typeof updateSatComparatorTable === 'function') updateSatComparatorTable();
    }
  }

  // Actualizar métricas reales de COVE, eDoc y Linaje (aisladas al movimiento activo)
  const score = extraerScoreAuditoria(data);
  const docsCountScoped = ctx ? ctx.docs.length : (data.estructura_ordenada || []).length;
  const elOcrPct = document.getElementById('summary-ocr-pct');
  const elOcrDet = document.getElementById('summary-ocr-detail');
  if (elOcrPct) elOcrPct.textContent = score !== null ? `${score}%` : '—';
  if (elOcrDet) elOcrDet.textContent = score !== null ? `${docsCountScoped} archivo(s) (${ctx?.shortLabel || 'Lote'})` : 'Sin documento cargado';

  const elMulta = document.getElementById('summary-multa-riesgo');
  const elMultaDet = document.getElementById('summary-multa-detail');
  const multa = Number(calc?.exposicionMultasMxn || 0);
  if (elMulta) elMulta.textContent = multa > 0 ? fmtMoney(multa, 'MXN') : (calc ? '$0.00 MXN' : '—');
  if (elMultaDet) elMultaDet.textContent = multa > 0 ? 'Discrepancia por corregir' : (calc ? 'Sin exposición detectada' : 'Sin documento cargado');

  const elUsdSt = document.getElementById('summary-usd-status');
  if (elUsdSt) elUsdSt.textContent = calc?.estadoAritmetico || (ctx?.shortLabel ? `${ctx.shortLabel} activo` : 'Expediente cargado');

  const elEdocRfc = document.getElementById('edoc-rfc-firmante');
  if (elEdocRfc) elEdocRfc.value = activeRfc || '';

  const elLin1 = document.getElementById('lineage-step1-meta');
  const elLin2 = document.getElementById('lineage-step2-meta');
  const elLin3 = document.getElementById('lineage-step3-meta');
  const valUsdMeta = Number(calc?.valorFacturasUsd || calc?.valorPartidasUsd || 0);
  if (elLin1) elLin1.textContent = APP_STATE?.cove?.numeroFacturaOriginal || data.batchName || '—';
  if (elLin2) elLin2.textContent = valUsdMeta > 0 ? `${calc?.totalPartidas551 || 1} Partida(s) · USD ${valUsdMeta.toLocaleString('en-US', { minimumFractionDigits: 2 })}` : '—';
  if (elLin3) elLin3.textContent = activePed
    ? `${ctx?.shortLabel ? ctx.shortLabel + ' · ' : ''}Ped. ${activePed} · Pat. ${activePatente || '—'} · Ad. ${activeAduana || '—'}`
    : '—';

  renderBarrasContextoMovimiento();

  if (notify) {
    showToast(`⚡ Datos reales (${ctx?.shortLabel || 'Expediente'}) sincronizados en COVE, Auditoría SAT, MVE E2 y Grafo.`, 'success');
  }
}

function _movBadgeClasses(color) {
  const map = {
    sky: 'bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-300 border border-sky-300 dark:border-sky-700',
    indigo: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-300 border border-indigo-300 dark:border-indigo-700',
    emerald: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700',
    violet: 'bg-violet-100 text-violet-800 dark:bg-violet-900/50 dark:text-violet-300 border border-violet-300 dark:border-violet-700',
    amber: 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300 border border-amber-300 dark:border-amber-700',
    teal: 'bg-teal-100 text-teal-800 dark:bg-teal-900/50 dark:text-teal-300 border border-teal-300 dark:border-teal-700',
    rose: 'bg-rose-600 text-white border border-rose-700'
  };
  return map[color] || map.sky;
}

function renderBuzonMovementTabs(analysis) {
  const tabsEl = document.getElementById('buzon-movement-tabs');
  if (!tabsEl) return;
  if (!analysis || !analysis.stats || analysis.stats.totalFilesEvaluated === 0) {
    tabsEl.innerHTML = '';
    tabsEl.classList.add('hidden');
    return;
  }

  const active = BACKEND_STATE.activeMovementFilter || 'ALL';
  const movements = analysis.movements || [];
  const badCount = analysis.stats.badDocsCount || 0;
  const totalEvaluated = analysis.stats.totalFilesEvaluated || 0;

  const tabBtn = (filterId, label, count, extraCls = '') => {
    const isSel = active === filterId;
    const baseCls = isSel
      ? (filterId === 'ANOMALIES'
        ? 'bg-rose-600 text-white border-rose-700 shadow-sm'
        : 'bg-blue-600 text-white border-blue-700 shadow-sm')
      : (extraCls || 'bg-slate-100 hover:bg-slate-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-slate-700 dark:text-gray-200 border-slate-200 dark:border-gray-700');
    return `
      <button type="button" onclick="seleccionarFiltroMovimientoBuzon('${esc(filterId)}')" class="px-3.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-2 transition-all cursor-pointer">
        <span>${label}</span>
        <span class="px-2 py-0.5 rounded-full text-[10px] font-mono ${isSel ? 'bg-white/20 text-white' : 'bg-white dark:bg-gray-900/80 text-slate-700 dark:text-gray-200'}">${count}</span>
      </button>
    `.replace('class="px-3.5 py-2', `class="${baseCls} px-3.5 py-2`);
  };

  tabsEl.classList.remove('hidden');
  tabsEl.innerHTML = `
    <div class="p-4 rounded-2xl bg-slate-50/90 dark:bg-gray-900/60 border border-slate-200 dark:border-gray-700 space-y-2.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-gray-300 flex items-center gap-2">
          <i class="fa-solid fa-code-branch text-blue-600"></i>
          <span>Separar y filtrar por Movimiento (${movements.length} detectado${movements.length === 1 ? '' : 's'})</span>
        </span>
        <span class="text-[11px] text-slate-500 dark:text-gray-400">
          Nivel 1 del .ZIP separado por movimiento · Nivel 2 carpetas normativas
        </span>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        ${tabBtn('ALL', 'Todos los archivos', totalEvaluated)}
        ${movements.map(mv => tabBtn(mv.id, `${esc(mv.shortLabel)}${mv.pedimento ? ' · Ped. ' + esc(mv.pedimento) : ''}`, mv.docIndices.length)).join('')}
        ${tabBtn(
    'ANOMALIES',
    '<i class="fa-solid fa-triangle-exclamation"></i> En rojo / No pertenecen',
    badCount,
    badCount > 0
      ? 'bg-rose-100 hover:bg-rose-200 text-rose-800 border-rose-400 dark:bg-rose-950/60 dark:text-rose-200 dark:border-rose-700'
      : 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-gray-800 dark:text-gray-400 dark:border-gray-700'
  )}
      </div>
    </div>
  `;
}

function renderDocumentosClasificadosEnBuzon(data) {
  const estructura = data.estructura_ordenada || [];
  const nodes = data.nodes || [];
  const phantomNodes = nodes.filter(n => n.format === 'FALTANTE' || n.status === 'danger');
  const analysis = BACKEND_STATE.movementAnalysis || analizarMovimientosYAnomalias(data);
  const docMetaByIndex = analysis?.docMetaByIndex || {};
  const zeroDocs = (analysis?.docMetaList || []).filter(m => m.isLocalOnly);
  const movements = analysis?.movements || [];
  const activeFilter = BACKEND_STATE.activeMovementFilter || 'ALL';

  renderBuzonMovementTabs(analysis);

  const isDocVisible = (metaItem) => {
    if (activeFilter === 'ALL') return true;
    if (activeFilter === 'ANOMALIES') return Boolean(metaItem?.isBad);
    return !metaItem?.isBad && metaItem?.movementId === activeFilter;
  };

  const indexedDocs = estructura.map((doc, idx) => ({
    doc,
    idx,
    metaItem: docMetaByIndex[idx] || {
      docKey: `${doc.index ?? idx}::${doc.archivo_original || ''}`,
      docIndex: idx,
      movementId: movements[0]?.id || 'MOV_1',
      movementLabel: movements[0]?.shortLabel || 'MOV 01',
      movementColor: movements[0]?.color || 'sky',
      isBad: false,
      badgeLabel: '',
      reasons: [],
      zipPathByMovement: doc.ruta_destino_zip || `${doc.carpeta_normativa}/${doc.nombre_estandarizado}`
    }
  }));

  const visibleDocs = indexedDocs.filter(item => isDocVisible(item.metaItem));
  const visibleZeroDocs = (activeFilter === 'ALL' || activeFilter === 'ANOMALIES') ? zeroDocs : [];

  // Actualizar bloque de reporte ZIP/lote si existen archivos procesados
  const zipReport = document.getElementById('zip-extraction-report');
  const zipFilename = document.getElementById('zip-report-filename');
  const zipCount = document.getElementById('zip-report-count');
  const zipSize = document.getElementById('zip-report-size');
  const zipList = document.getElementById('zip-extracted-files-list');

  if (zipReport && (estructura.length > 0 || zeroDocs.length > 0)) {
    const totalKb = estructura.reduce((acc, d) => acc + (Number(d.peso_kb) || 0), 0);
    if (zipFilename) zipFilename.textContent = data.batchName || `Expediente #${data.expediente_db_id || ''}`;
    if (zipCount) zipCount.textContent = String(visibleDocs.length + visibleZeroDocs.length);
    if (zipSize) zipSize.textContent = `${totalKb.toFixed(1)} KB`;
    if (zipList) {
      const listHtml = [
        ...visibleDocs.map(({ doc, idx, metaItem }) => {
          const isBad = Boolean(metaItem.isBad);
          const rowBorder = isBad
            ? 'bg-rose-50/90 dark:bg-rose-950/40 border-2 border-rose-500'
            : 'bg-white dark:bg-gray-800/80 border border-amber-200/60 dark:border-amber-800/40';
          const iconBox = isBad
            ? 'bg-rose-100 dark:bg-rose-900/50 text-rose-600 dark:text-rose-300'
            : 'bg-sky-50 dark:bg-sky-900/30 text-sky-600 dark:text-sky-400';

          return `
            <div class="p-4 rounded-xl ${rowBorder} space-y-2.5 min-w-0">
              <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-3 min-w-0">
                <div class="flex items-start gap-3 min-w-0 flex-1">
                  <div class="w-9 h-9 rounded-lg ${iconBox} flex items-center justify-center text-sm shrink-0">
                    <i class="fa-solid ${isBad ? 'fa-triangle-exclamation' : 'fa-file-lines'}"></i>
                  </div>
                  <div class="min-w-0 flex-1 space-y-1">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${_movBadgeClasses(metaItem.movementColor)}">${esc(metaItem.movementLabel)}</span>
                      ${isBad ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-600 text-white">${esc(metaItem.badgeLabel || 'NO PERTENECE')}</span>` : ''}
                      ${metaItem.detectedDate ? `<span class="px-2 py-0.5 rounded bg-slate-100 dark:bg-gray-700 text-slate-700 dark:text-gray-200 font-mono text-[10px]"><i class="fa-regular fa-calendar mr-1"></i>${esc(metaItem.detectedDate)}</span>` : ''}
                      ${metaItem.materialPreview ? `<span class="px-2 py-0.5 rounded bg-amber-100/80 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200 font-mono text-[10px]">${esc(metaItem.materialPreview)}</span>` : ''}
                    </div>
                    <div class="text-xs sm:text-[13px] font-bold ${isBad ? 'text-rose-900 dark:text-rose-100' : 'text-gray-900 dark:text-white'} break-words leading-snug font-mono">${esc(doc.archivo_original || doc.ruta_interna_origen)}</div>
                    <p class="text-xs ${isBad ? 'text-rose-700 dark:text-rose-300 font-semibold' : 'text-gray-600 dark:text-gray-300'} break-words leading-relaxed">
                      ${isBad ? esc((metaItem.reasons || []).map(r => r.text || r).join(' · ')) : `${esc(doc.nombre_amigable)} · ${esc(metaItem.matchSummary || doc.clase_documento)}`}
                    </p>
                  </div>
                </div>
                <div class="flex items-center gap-2.5 shrink-0">
                  <span class="text-gray-500 dark:text-gray-400 font-mono text-xs whitespace-nowrap">${Number(doc.peso_kb || 0).toFixed(1)} KB</span>
                  <button type="button" onclick="abrirArchivoExpediente(${idx}, '${esc(metaItem.movementId)}')" class="px-3 py-1.5 rounded-lg ${isBad ? 'bg-rose-600 hover:bg-rose-700' : 'bg-blue-600 hover:bg-blue-700'} text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap">
                    <i class="fa-solid fa-eye"></i>
                    <span>Abrir</span>
                  </button>
                </div>
              </div>
              <div class="px-3 py-2 rounded-lg ${isBad ? 'bg-rose-100/70 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200 border border-rose-200 dark:border-rose-800' : 'bg-slate-50 dark:bg-gray-900/70 text-sky-800 dark:text-sky-300 border border-slate-200/80 dark:border-gray-700'} text-[11px] font-mono break-words leading-relaxed">
                <span class="text-[10px] font-sans font-bold uppercase tracking-wider text-slate-500 dark:text-gray-400 mr-1.5">Destino .ZIP:</span>${esc(metaItem.zipPathByMovement)}
              </div>
            </div>
          `;
        }),
        ...visibleZeroDocs.map(zm => `
          <div class="flex flex-col sm:flex-row sm:items-center justify-between p-3.5 rounded-xl bg-rose-50/90 dark:bg-rose-950/40 border-2 border-rose-500 gap-3 min-w-0">
            <div class="flex items-start gap-3 min-w-0 flex-1">
              <div class="w-8 h-8 rounded-lg bg-rose-100 dark:bg-rose-900/50 text-rose-600 dark:text-rose-300 flex items-center justify-center text-sm shrink-0 mt-0.5">
                <i class="fa-solid fa-triangle-exclamation"></i>
              </div>
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-rose-600 text-white">${esc(zm.badgeLabel)}</span>
                </div>
                <span class="text-xs font-bold text-rose-900 dark:text-rose-100 break-all leading-snug font-mono block mt-1">${esc(zm.archivo_original)}</span>
                <span class="text-[11px] text-rose-700 dark:text-rose-300 font-semibold break-words leading-snug block mt-0.5">${esc((zm.reasons || []).map(r => r.text || r).join(' · '))}</span>
              </div>
            </div>
            <span class="text-rose-700 dark:text-rose-300 font-mono text-[11px] font-bold whitespace-nowrap">0.0 KB</span>
          </div>
        `)
      ];
      zipList.innerHTML = listHtml.length > 0
        ? listHtml.join('')
        : '<div class="p-4 rounded-xl bg-white dark:bg-gray-800 text-xs text-slate-500 dark:text-gray-400 text-center">No hay archivos en esta pestaña de filtro.</div>';
    }
    zipReport.classList.remove('hidden');
  }

  const stagingPanel = document.getElementById('staging-pipeline-panel');
  if (stagingPanel && (estructura.length > 0 || zeroDocs.length > 0 || phantomNodes.length > 0)) {
    stagingPanel.classList.remove('hidden');
  }

  // Reemplazar tarjetas estáticas en #separated-docs-grid con los documentos reales y omisiones
  const grid = document.getElementById('separated-docs-grid');
  if (!grid || (estructura.length === 0 && zeroDocs.length === 0 && phantomNodes.length === 0)) return;

  const docCards = visibleDocs.map(({ doc, idx, metaItem }) => {
    const nodeMatch = nodes[doc.index] || null;
    const alertsCount = nodeMatch?.audit?.alertas?.length || 0;
    const isBad = Boolean(metaItem.isBad);
    const isWarn = !isBad && (nodeMatch?.status === 'warn' || alertsCount > 0);
    const borderCol = isBad
      ? 'border-2 border-rose-500 bg-rose-50/90 dark:bg-rose-950/40'
      : isWarn
        ? 'border-amber-300 dark:border-amber-700 bg-amber-50/40 dark:bg-amber-950/20'
        : 'border-sky-200 dark:border-sky-800/60 bg-sky-50/40 dark:bg-sky-950/20';

    const overrideVal = BACKEND_STATE.manualMovementOverrides?.[metaItem.docKey] || '';
    const moveOptionsHtml = [
      `<option value="AUTO" ${!overrideVal ? 'selected' : ''}>Asignación automática (${esc(metaItem.movementLabel)})</option>`,
      ...movements.map(mv => `<option value="${esc(mv.id)}" ${overrideVal === mv.id ? 'selected' : ''}>Mover a ${esc(mv.shortLabel)}${mv.pedimento ? ' · Ped. ' + esc(mv.pedimento) : ''}</option>`),
      `<option value="ANOMALIES" ${overrideVal === 'ANOMALIES' ? 'selected' : ''}>Marcar en rojo (No pertenece / Error)</option>`
    ].join('');

    return `
      <div class="p-5 rounded-2xl border ${borderCol} hover:shadow-md transition-all flex flex-col justify-between gap-4 min-w-0">
        <div class="min-w-0 space-y-3.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold ${_movBadgeClasses(metaItem.movementColor)}">
              ${esc(metaItem.movementLabel)}
            </span>
            ${isBad ? `
              <span class="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-rose-600 text-white shrink-0 whitespace-nowrap">
                ${esc(metaItem.badgeLabel || 'NO PERTENECE')}
              </span>
            ` : `
              <span class="text-[11px] font-bold px-2.5 py-0.5 rounded-full shrink-0 whitespace-nowrap ${isWarn ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'}">
                ${Number(doc.confianza_pct || 100).toFixed(1)}% ML
              </span>
            `}
          </div>

          <div class="space-y-1.5 min-w-0">
            <h4 class="text-[15px] font-extrabold ${isBad ? 'text-rose-900 dark:text-rose-100' : 'text-gray-900 dark:text-white'} break-words leading-snug">${esc(doc.nombre_amigable)}</h4>
            <div class="px-3 py-2 rounded-xl bg-white/85 dark:bg-gray-900/75 border ${isBad ? 'border-rose-200 dark:border-rose-800' : 'border-slate-200/80 dark:border-gray-700'} text-xs font-mono ${isBad ? 'text-rose-800 dark:text-rose-200' : 'text-slate-700 dark:text-gray-200'} break-words leading-snug" title="${esc(doc.archivo_original)}">
              ${esc(doc.archivo_original)}
            </div>
          </div>

          ${isBad ? `
            <div class="p-3 rounded-xl bg-rose-100/90 dark:bg-rose-900/40 border border-rose-300 dark:border-rose-700 text-xs text-rose-900 dark:text-rose-100 break-words leading-relaxed space-y-1">
              <div class="font-bold text-rose-800 dark:text-rose-200"><i class="fa-solid fa-circle-exclamation mr-1.5"></i>¿Por qué no es aceptado?</div>
              <div class="font-medium">${esc(metaItem.rejectionSummary || (metaItem.reasons || []).map(r => r.text || r).join(' · '))}</div>
              ${metaItem.rejectionAction ? `<div class="text-[11px] text-rose-700 dark:text-rose-300 pt-0.5"><strong>Acción:</strong> ${esc(metaItem.rejectionAction)}</div>` : ''}
            </div>
          ` : ''}

          <div class="grid grid-cols-2 gap-2.5 pt-3 border-t ${isBad ? 'border-rose-200 dark:border-rose-800/70' : 'border-gray-200/70 dark:border-gray-700/60'}">
            <div class="data-kv-block p-2.5 rounded-xl bg-white/75 dark:bg-gray-900/50 border border-slate-200/70 dark:border-gray-700/60">
              <span class="data-kv-label">Fecha doc.</span>
              <strong class="data-kv-value font-mono font-bold">${esc(metaItem.detectedDate || 'Sin fecha')}</strong>
            </div>
            <div class="data-kv-block p-2.5 rounded-xl bg-white/75 dark:bg-gray-900/50 border border-slate-200/70 dark:border-gray-700/60">
              <span class="data-kv-label">Tamaño</span>
              <strong class="data-kv-value font-mono font-bold">${Number(doc.peso_kb || 0).toFixed(2)} KB</strong>
            </div>
          </div>

          <div class="space-y-2.5">
            <div class="data-kv-block">
              <span class="data-kv-label">Clase ML</span>
              <strong class="data-kv-value font-mono font-semibold">${esc(doc.clase_documento)}</strong>
            </div>
            ${metaItem.materialPreview ? `
              <div class="data-kv-block">
                <span class="data-kv-label">Material detectado</span>
                <strong class="data-kv-value font-mono font-semibold text-amber-800 dark:text-amber-300">${esc(metaItem.materialPreview)}</strong>
              </div>
            ` : ''}
            ${(metaItem.fracciones || []).length > 0 ? `
              <div class="data-kv-block">
                <span class="data-kv-label">Fracciones arancelarias</span>
                <strong class="data-kv-value font-mono font-semibold">${esc(metaItem.fracciones.join(', '))}</strong>
              </div>
            ` : ''}
            <div class="data-kv-block p-2.5 rounded-xl bg-white/80 dark:bg-gray-900/60 border border-slate-200/70 dark:border-gray-700/60">
              <span class="data-kv-label">Destino .ZIP</span>
              <strong class="data-kv-value font-mono text-[11px] font-semibold">${esc(metaItem.zipPathByMovement)}</strong>
            </div>
            <div class="data-kv-block">
              <span class="data-kv-label">Criterio de asignación</span>
              <strong class="data-kv-value font-semibold ${isBad ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-300'}">${esc(metaItem.matchSummary || 'Clasificado')}</strong>
            </div>
          </div>
        </div>

        <div class="pt-3 border-t ${isBad ? 'border-rose-200 dark:border-rose-800/70' : 'border-gray-200/70 dark:border-gray-700/60'} space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
            <span class="text-gray-500 dark:text-gray-400">SHA-256: ${esc((doc.sha256 || '').slice(0, 12))}...</span>
            <span class="shrink-0 ${isBad ? 'text-rose-600 dark:text-rose-300 font-bold' : isWarn ? 'text-amber-600 font-bold' : 'text-emerald-600 font-bold'}">
              ${isBad ? 'Marcado en rojo' : isWarn ? `${alertsCount} alerta(s)` : 'Validado'}
            </span>
          </div>
          <select onchange="reasignarDocumentoAMovimiento('${esc(metaItem.docKey)}', this.value)" class="w-full px-3 py-2 rounded-xl border ${isBad ? 'border-rose-300 dark:border-rose-700 bg-white dark:bg-gray-900 text-rose-900 dark:text-rose-100' : 'border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-slate-700 dark:text-gray-200'} text-xs font-semibold">
            ${moveOptionsHtml}
          </select>
          <button type="button" onclick="abrirArchivoExpediente(${idx}, '${esc(metaItem.movementId)}')" class="w-full py-2.5 px-3 rounded-xl ${isBad ? 'bg-rose-600 hover:bg-rose-700' : 'bg-blue-600 hover:bg-blue-700'} text-white text-xs font-bold shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer">
            <i class="fa-solid fa-eye"></i>
            <span>Abrir archivo</span>
          </button>
        </div>
      </div>
    `;
  });

  const zeroCards = visibleZeroDocs.map(zm => `
    <div class="p-5 rounded-2xl border-2 border-rose-500 bg-rose-50/90 dark:bg-rose-950/40 flex flex-col justify-between min-w-0 overflow-hidden">
      <div class="min-w-0 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-rose-600 text-white">0.00 KB</span>
          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-600 text-white">${esc(zm.badgeLabel)}</span>
        </div>
        <h4 class="text-sm font-bold text-rose-900 dark:text-rose-100 break-words leading-snug">${esc(zm.nombre_amigable)}</h4>
        <span class="text-[11px] font-mono text-rose-700 dark:text-rose-300 break-all block">${esc(zm.archivo_original)}</span>
        <div class="p-2.5 rounded-xl bg-rose-100/90 dark:bg-rose-900/40 border border-rose-300 dark:border-rose-700 text-xs text-rose-900 dark:text-rose-100 break-words leading-relaxed space-y-1">
          <div class="font-bold text-rose-800 dark:text-rose-200">¿Por qué no es aceptado?</div>
          <div>${esc(zm.rejectionSummary || (zm.reasons || []).map(r => r.text || r).join(' · '))}</div>
          ${zm.rejectionAction ? `<div class="text-[11px] text-rose-700 dark:text-rose-300"><strong>Acción:</strong> ${esc(zm.rejectionAction)}</div>` : ''}
        </div>
      </div>
      <div class="mt-3 pt-2 border-t border-rose-200 dark:border-rose-800 text-[11px] font-mono text-rose-700 dark:text-rose-300 break-all">
        ${esc(zm.zipPathByMovement)}
      </div>
    </div>
  `);

  const phantomCards = activeFilter === 'ALL'
    ? phantomNodes.map(n => `
      <div class="p-5 rounded-2xl border-2 border-dashed border-rose-400 dark:border-rose-700 bg-rose-50/70 dark:bg-rose-950/30 flex flex-col justify-between min-w-0 overflow-hidden">
        <div class="min-w-0">
          <div class="flex items-start justify-between gap-2 mb-2">
            <div class="min-w-0 flex-1">
              <h4 class="text-sm font-bold text-rose-800 dark:text-rose-200 break-words leading-snug">${esc(n.type)}</h4>
              <span class="text-[11px] font-mono text-rose-600 dark:text-rose-400 break-all block mt-0.5">${esc(n.folio)}</span>
            </div>
            <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-600 text-white shrink-0">FALTANTE</span>
          </div>
          <p class="text-xs text-rose-700 dark:text-rose-300 mt-2 break-words leading-relaxed">
            ${esc(n.audit?.alertas?.[0]?.descripcion || n.subtype)}
          </p>
        </div>
        <div class="mt-3 pt-2 border-t border-rose-200 dark:border-rose-800 text-[11px] font-semibold text-rose-700 dark:text-rose-300 break-words">
          ${esc(n.audit?.alertas?.[0]?.infraccion || 'Omisión detectada Anexo 22')}
        </div>
      </div>
    `)
    : [];

  const allCards = [...docCards, ...zeroCards, ...phantomCards];
  grid.innerHTML = allCards.length > 0
    ? allCards.join('')
    : '<div class="col-span-full p-6 rounded-2xl bg-slate-50 dark:bg-gray-900/60 border border-slate-200 dark:border-gray-700 text-center text-xs text-slate-500 dark:text-gray-400">✓ Sin documentos en rojo ni coincidencias para este filtro.</div>';
}

function renderMovimientosSeparacionPanel(analysis, dbId) {
  if (!analysis || !analysis.stats) return '';
  const stats = analysis.stats;
  const movements = analysis.movements || [];
  const badDocs = analysis.badDocs || [];
  const docMetaByIndex = analysis.docMetaByIndex || {};

  const movCardsHtml = movements.map(mv => {
    const hsList = Array.from(mv.fracciones || []);
    const filesListHtml = mv.docIndices.map(dIdx => {
      const mItem = docMetaByIndex[dIdx] || {};
      const fname = mItem.archivo_original || `Documento ${dIdx + 1}`;
      const subInfo = [mItem.detectedDate || '', mItem.carpeta_normativa || ''].filter(Boolean).join(' · ');
      return `
        <div class="flex items-start justify-between gap-2.5 px-3 py-2 rounded-xl bg-white dark:bg-gray-800/85 border ${mItem.isBad ? 'border-rose-300 dark:border-rose-800' : 'border-slate-200 dark:border-gray-700'} text-xs min-w-0">
          <div class="min-w-0 flex-1">
            <div class="font-mono font-bold text-slate-800 dark:text-gray-100 break-words leading-snug" title="${esc(fname)}">${esc(fname)}</div>
            ${subInfo ? `<div class="text-[11px] text-slate-500 dark:text-gray-400 break-words leading-snug mt-0.5">${esc(subInfo)}</div>` : ''}
          </div>
          <button type="button" onclick="abrirArchivoExpediente(${dIdx}, '${esc(mv.id)}')" class="px-2.5 py-1 rounded-lg ${mItem.isBad ? 'bg-rose-600 hover:bg-rose-700' : 'bg-blue-600 hover:bg-blue-700'} text-white text-[11px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors">
            <i class="fa-solid fa-eye"></i>
            <span>Ver</span>
          </button>
        </div>
      `;
    }).join('');

    const isMovActive = mv.id === (BACKEND_STATE.activeWorkflowMovementId || movements[0]?.id);
    const q = mv.quality || evaluarCalidadMovimiento(mv, analysis, BACKEND_STATE.currentGraph);
    const qBadgeCls = q?.tierColor === 'emerald'
      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
      : q?.tierColor === 'sky'
      ? 'bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300'
      : q?.tierColor === 'amber'
      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
      : 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300';
    const qBarCls = q?.tierColor === 'emerald'
      ? 'bg-emerald-500'
      : q?.tierColor === 'sky'
      ? 'bg-sky-500'
      : q?.tierColor === 'amber'
      ? 'bg-amber-500'
      : 'bg-rose-500';
    return `
    <div class="p-5 sm:p-6 rounded-2xl bg-slate-50 dark:bg-gray-900/70 ${isMovActive ? 'border-2 border-blue-500 ring-2 ring-blue-500/15' : 'border border-slate-200 dark:border-gray-700'} flex flex-col justify-between gap-4 min-w-0">
      <div class="min-w-0 space-y-3.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold ${_movBadgeClasses(mv.color)}">
              ${esc(mv.shortLabel)}
            </span>
            ${q ? `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold ${qBadgeCls}">${q.score}% · ${esc(q.tier)}</span>` : ''}
            ${isMovActive ? `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-600 text-white">Activo en flujo</span>` : ''}
          </div>
          <span class="text-xs font-mono font-bold text-slate-600 dark:text-gray-300 whitespace-nowrap">
            ${mv.docIndices.length} documento(s)
          </span>
        </div>

        <h5 class="text-base font-extrabold text-slate-900 dark:text-white break-words leading-snug">${esc(mv.title)}</h5>

        ${q ? `
          <div class="p-2.5 rounded-xl bg-white dark:bg-gray-800/80 border border-slate-200/80 dark:border-gray-700 space-y-1.5">
            <div class="w-full h-2 rounded-full bg-slate-200 dark:bg-gray-700 overflow-hidden">
              <div class="h-full rounded-full ${qBarCls}" style="width: ${q.score}%"></div>
            </div>
            <div class="text-[11px] ${q.isComplete ? 'text-emerald-700 dark:text-emerald-300 font-semibold' : 'text-amber-800 dark:text-amber-300'} leading-snug break-words">
              ${q.isComplete
                ? '✓ Completo al 100% (documentos clave completos y sin alertas).'
                : `Falta ${q.missingTotalPct}% para 100%: ${esc(q.missingItems.map(it => `${it.label} (+${it.points}%)`).join(' · '))}`}
            </div>
          </div>
        ` : ''}

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div class="data-kv-block p-2.5 rounded-xl bg-white dark:bg-gray-800/80 border border-slate-200/80 dark:border-gray-700">
            <span class="data-kv-label">RFC</span>
            <strong class="data-kv-value font-mono font-bold">${esc(mv.rfc || '—')}</strong>
          </div>
          <div class="data-kv-block p-2.5 rounded-xl bg-white dark:bg-gray-800/80 border border-slate-200/80 dark:border-gray-700">
            <span class="data-kv-label">Patente / Aduana</span>
            <strong class="data-kv-value font-mono font-bold">${esc(mv.patente || '—')} / ${esc(mv.aduana || '—')}</strong>
          </div>
          ${mv.dateLabel ? `
            <div class="data-kv-block p-2.5 rounded-xl bg-sky-50/80 dark:bg-sky-950/35 border border-sky-200/80 dark:border-sky-800/70">
              <span class="data-kv-label text-sky-700 dark:text-sky-300">Fechas detectadas</span>
              <strong class="data-kv-value font-mono font-bold text-sky-900 dark:text-sky-100">${esc(mv.dateLabel)}</strong>
            </div>
          ` : ''}
          ${mv.materialSummary || hsList.length > 0 ? `
            <div class="data-kv-block p-2.5 rounded-xl bg-amber-50/80 dark:bg-amber-950/35 border border-amber-200/80 dark:border-amber-800/70">
              <span class="data-kv-label text-amber-700 dark:text-amber-300">Material / Fracciones</span>
              <strong class="data-kv-value font-mono font-bold text-amber-900 dark:text-amber-100">${esc([mv.materialSummary, hsList.length > 0 ? 'Fracc. ' + hsList.slice(0, 3).join(', ') : ''].filter(Boolean).join(' · '))}</strong>
            </div>
          ` : ''}
        </div>

        <div class="data-kv-block px-3 py-2 rounded-xl bg-white dark:bg-gray-800/80 border border-slate-200/80 dark:border-gray-700">
          <span class="data-kv-label">Carpeta Nivel 1 (.ZIP)</span>
          <strong class="data-kv-value font-mono text-xs font-bold">${esc(mv.folderName)}/</strong>
        </div>

        ${filesListHtml ? `
          <div class="max-h-56 overflow-y-auto space-y-2 pr-1">
            ${filesListHtml}
          </div>
        ` : ''}
      </div>

      <div class="pt-3 border-t border-slate-200/80 dark:border-gray-700/80 space-y-2">
        <div class="flex flex-wrap items-center gap-2">
          <button type="button" onclick="abrirVisorPorMovimiento('${esc(mv.id)}')" class="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 shadow-sm">
            <i class="fa-solid fa-eye"></i> Visualizar (${esc(mv.shortLabel)})
          </button>
          <button type="button" onclick="trabajarMovimientoEnPaso('${esc(mv.id)}', 'cove')" class="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 shadow-sm" title="Abrir Generador COVE con los datos de ${esc(mv.shortLabel)}">
            <i class="fa-solid fa-file-invoice"></i> COVE
          </button>
          <button type="button" onclick="trabajarMovimientoEnPaso('${esc(mv.id)}', 'comparator')" class="px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 shadow-sm" title="Abrir Auditoría SAT con los datos de ${esc(mv.shortLabel)}">
            <i class="fa-solid fa-shield-halved"></i> SAT
          </button>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <button type="button" onclick="seleccionarFiltroMovimientoBuzon('${esc(mv.id)}'); document.getElementById('staging-pipeline-panel')?.scrollIntoView({behavior:'smooth'});" class="px-3 py-1.5 rounded-xl bg-white dark:bg-gray-800 border border-slate-300 dark:border-gray-600 hover:border-blue-500 text-xs font-bold text-slate-700 dark:text-gray-200 cursor-pointer">
            <i class="fa-solid fa-filter mr-1 text-blue-600"></i> Filtrar lista
          </button>
          <button type="button" onclick="apiDescargarZipOrdenado('${esc(dbId)}', '${esc(mv.id)}')" class="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer">
            <i class="fa-solid fa-file-zipper mr-1"></i> Descargar .ZIP ${esc(mv.shortLabel)}
          </button>
        </div>
      </div>
    </div>
  `;
  }).join('');

  const redAlertBox = badDocs.length > 0
    ? `
      <div class="p-4 sm:p-5 rounded-2xl border-2 border-rose-500 bg-rose-50/90 dark:bg-rose-950/35 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 text-rose-800 dark:text-rose-200 font-extrabold text-sm">
            <i class="fa-solid fa-triangle-exclamation text-rose-600 dark:text-rose-400 text-base"></i>
            <span>Documentos marcados en rojo (mal o no pertenecen): ${badDocs.length} archivo(s) · ${stats.badDocsPct}% del lote</span>
          </div>
          <button type="button" onclick="seleccionarFiltroMovimientoBuzon('ANOMALIES'); document.getElementById('staging-pipeline-panel')?.scrollIntoView({behavior:'smooth'});" class="px-3 py-1 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer">
            Filtrar en rojo
          </button>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          ${badDocs.map(b => `
            <div class="p-3 rounded-xl bg-white/95 dark:bg-gray-900/80 border border-rose-300 dark:border-rose-800 flex items-start justify-between gap-2 min-w-0">
              <div class="min-w-0 flex-1 space-y-1">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-600 text-white">${esc(b.badgeLabel || 'NO PERTENECE')}</span>
                  <strong class="text-xs font-mono text-rose-900 dark:text-rose-100 break-all">${esc(b.archivo_original)}</strong>
                </div>
                <p class="text-[11px] text-rose-800 dark:text-rose-200 break-words leading-relaxed">
                  <strong>¿Por qué no es aceptado?:</strong> ${esc(b.rejectionSummary || (b.reasons || []).map(r => r.text || r).join(' · '))}
                </p>
                ${b.rejectionAction ? `<p class="text-[10px] text-slate-600 dark:text-gray-300 break-words"><strong>Acción:</strong> ${esc(b.rejectionAction)}</p>` : ''}
              </div>
              ${Number.isInteger(b.docIndex) && b.docIndex >= 0 ? `
                <button type="button" onclick="abrirArchivoExpediente(${b.docIndex}, 'ANOMALIES')" class="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold shrink-0 cursor-pointer">
                  Abrir
                </button>
              ` : ''}
            </div>
          `).join('')}
        </div>
      </div>
    `
    : '';

  return `
    <div class="p-6 sm:p-8 rounded-3xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-lg space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-gray-200 dark:border-gray-700">
        <div>
          <span class="text-xs font-mono font-bold uppercase text-blue-600 dark:text-sky-400">
            Separación Automática por Movimientos &amp; Control de Pertenencia
          </span>
          <h4 class="text-lg font-extrabold text-gray-900 dark:text-white">
            ${stats.isMultiMovement ? `Se detectaron ${stats.totalMovements} movimientos aduanales distintos` : 'Identificación de movimiento único y estructura .ZIP'}
          </h4>
        </div>
        <div class="flex flex-wrap items-center gap-2 text-xs font-bold">
          <span class="px-3 py-1 rounded-full bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300">${stats.totalMovements} Movimiento(s)</span>
          <span class="px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">${stats.validDocsCount} Válido(s)</span>
          <span class="px-3 py-1 rounded-full ${stats.badDocsCount > 0 ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-600 dark:bg-gray-900 dark:text-gray-300'}">${stats.badDocsCount} En rojo</span>
        </div>
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">${movCardsHtml}</div>
      ${redAlertBox}
    </div>
  `;
}

function renderBackendAnalysisDashboard(data) {
  const container = document.getElementById('backend-analysis-dashboard');
  if (!container) return;

  const id = data.identidad || {};
  const calc = data.calculo_aduanal || null;
  const estructura = data.estructura_ordenada || [];
  const logs = data.logs || [];
  const metrics = data.metrics || {};
  const nodes = data.nodes || [];
  const dbId = data.expediente_db_id || data.batchId;
  const analysis = BACKEND_STATE.movementAnalysis || analizarMovimientosYAnomalias(data);

  const scoreVal = extraerScoreAuditoria(data);
  const dangerNodes = nodes.filter(n => n.status === 'danger' || n.format === 'FALTANTE');
  const warnNodes = nodes.filter(n => n.status === 'warn');
  const isExpo = calc?.tipoOperacion === 'EXPORTACION_RETORNO';

  container.classList.remove('hidden');
  container.innerHTML = `
    <div class="mt-10 space-y-8">
      <!-- 1. CABECERA DE IDENTIDAD ADUANAL Y ACCIÓN ANTI-MULTAS (.ZIP) -->
      <div class="p-6 sm:p-8 rounded-3xl bg-gradient-to-r from-slate-900 via-sky-950 to-indigo-950 text-white shadow-xl border border-sky-500/30 space-y-5">
        <div class="flex flex-col xl:flex-row xl:items-center justify-between gap-5">
          <div class="min-w-0 flex-1 space-y-2.5">
            <div class="flex flex-wrap items-center gap-2">
              <span class="px-3 py-1 rounded-full text-xs font-mono font-bold bg-sky-500/20 text-sky-300 border border-sky-400/40">
                EXPEDIENTE SQLITE #${esc(dbId)}
              </span>
              <span class="px-3 py-1 rounded-full text-xs font-mono font-bold ${isExpo ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40' : 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'}">
                ${isExpo ? 'EXPORTACIÓN / RETORNO (Art. 65 Exento)' : 'IMPORTACIÓN (Valor Comercial + Incrementables)'}
              </span>
              ${calc ? `<span class="px-2.5 py-1 rounded-full text-xs font-mono bg-white/10 text-gray-200 break-words">Fuente: ${esc(calc.fuenteDatos)}</span>` : ''}
              ${scoreVal !== null ? `<span class="px-3 py-1 rounded-full text-xs font-bold ${scoreVal >= 90 ? 'bg-emerald-500 text-white' : scoreVal >= 70 ? 'bg-amber-500 text-black' : 'bg-rose-600 text-white'}">Score Auditoría: ${scoreVal}/100</span>` : ''}
            </div>
            <h3 class="text-lg sm:text-2xl font-extrabold tracking-tight break-words leading-snug">
              Lote analizado: <span class="text-sky-300 font-mono">${esc(data.batchName)}</span>
            </h3>
          </div>

          <div class="flex flex-wrap items-center gap-3 shrink-0">
            <button onclick="apiDescargarZipOrdenado('${esc(dbId)}')" class="px-5 py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white font-extrabold text-xs sm:text-sm shadow-lg shadow-emerald-500/30 flex items-center gap-2 transition-all transform hover:-translate-y-0.5">
              <i class="fa-solid fa-file-zipper text-base"></i>
              <span>Descargar .ZIP por Movimientos</span>
            </button>
            <button onclick="navigate('lineage')" class="px-4 py-3 rounded-2xl bg-white/10 hover:bg-white/20 border border-white/20 text-white font-bold text-xs sm:text-sm flex items-center gap-2 transition-all">
              <i class="fa-solid fa-diagram-project text-sky-400"></i>
              <span>Ver Grafo 4 Columnas</span>
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 pt-4 border-t border-white/10 text-xs">
          <div class="p-3 rounded-2xl bg-white/5 border border-white/10 min-w-0">
            <span class="block text-[10px] uppercase tracking-wider text-sky-300/80 font-bold">Pedimento y Clave</span>
            <strong class="block text-sm font-mono text-white mt-0.5 break-words">${esc(id.numero_pedimento || 'SIN_PEDIMENTO')} · ${esc(id.cve_pedimento || calc?.cvePedimento || 'DESC')}</strong>
          </div>
          <div class="p-3 rounded-2xl bg-white/5 border border-white/10 min-w-0">
            <span class="block text-[10px] uppercase tracking-wider text-emerald-300/80 font-bold">RFC Importador</span>
            <strong class="block text-sm font-mono text-emerald-200 mt-0.5 break-words">${esc(id.rfc || 'SIN_RFC')}</strong>
          </div>
          <div class="p-3 rounded-2xl bg-white/5 border border-white/10 min-w-0">
            <span class="block text-[10px] uppercase tracking-wider text-amber-300/80 font-bold">Patente / Aduana</span>
            <strong class="block text-sm font-mono text-white mt-0.5 break-words">${esc(id.patente || '----')} / ${esc(id.aduana || '---')}</strong>
          </div>
          <div class="p-3 rounded-2xl bg-white/5 border border-white/10 min-w-0">
            <span class="block text-[10px] uppercase tracking-wider text-slate-300/80 font-bold">Diagnóstico de Nodos</span>
            <strong class="block text-sm text-white mt-0.5 break-words">${nodes.length} nodos (${dangerNodes.length} críticos · ${warnNodes.length} prev.)</strong>
          </div>
        </div>
      </div>

      <!-- 1B. SEPARACIÓN POR MOVIMIENTOS Y ARCHIVOS EN ROJO -->
      ${renderMovimientosSeparacionPanel(analysis, dbId)}

      <!-- 2. LIQUIDACIÓN Y CÁLCULO ADUANAL (CustomsArithmeticSummary) -->
      ${calc ? renderCalculoAduanalCard(calc) : ''}

      <!-- 3. VISTA PREVIA DE ESTRUCTURA ORDENADA DEL .ZIP (NIVEL 1 MOVIMIENTOS -> NIVEL 2 5 CARPETAS) -->
      ${renderEstructuraOrdenadaCard(estructura, dbId, analysis)}

      <!-- 4. CONSOLA DE TELEMETRÍA Y LOGS DEL PIPELINE (ms y RAM MB) -->
      ${renderPipelineLogsCard(logs, metrics)}
    </div>
  `;
}

function fmtMoneyOrBlank(val, currency = 'MXN') {
  const num = Number(val);
  if (!num || num === 0) return '—';
  return fmtMoney(num, currency);
}

function renderCalculoAduanalCard(calc) {
  const isExpo = calc.tipoOperacion === 'EXPORTACION_RETORNO';
  const contribuciones = calc.contribuciones || [];
  const validaciones = calc.validaciones || [];

  return `
    <div class="p-6 sm:p-8 rounded-3xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-lg space-y-6">
      <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-gray-200 dark:border-gray-700">
        <div class="space-y-2.5 min-w-0">
          <div class="flex items-center gap-2.5">
            <i class="fa-solid fa-calculator text-sky-500 text-lg shrink-0"></i>
            <h4 class="text-lg font-extrabold text-gray-900 dark:text-white leading-snug">
              Conciliación Aritmética y Liquidación Aduanal (${isExpo ? 'Exportación / Retorno' : 'Importación Art. 65 LA'})
            </h4>
          </div>
          <div class="flex flex-wrap gap-2 text-xs">
            <span class="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-gray-900 text-slate-700 dark:text-gray-200 border border-slate-200 dark:border-gray-700">
              <span class="text-slate-500 dark:text-gray-400">Fuente:</span> <strong class="font-mono">${esc(calc.fuenteDatos)}</strong>
            </span>
            <span class="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-gray-900 text-slate-700 dark:text-gray-200 border border-slate-200 dark:border-gray-700">
              <span class="text-slate-500 dark:text-gray-400">Tipo de Cambio:</span> <strong class="font-mono">${Number(calc.tipoCambio) > 0 ? `$${Number(calc.tipoCambio).toFixed(4)} MXN/USD` : '—'}</strong>
            </span>
            <span class="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-gray-900 text-slate-700 dark:text-gray-200 border border-slate-200 dark:border-gray-700">
              <span class="text-slate-500 dark:text-gray-400">Incoterms:</span> <strong class="font-mono">${esc((calc.incotermsDetectados || []).join(', ') || '—')}</strong>
            </span>
            <span class="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-gray-900 text-slate-700 dark:text-gray-200 border border-slate-200 dark:border-gray-700">
              <span class="text-slate-500 dark:text-gray-400">Peso Bruto:</span> <strong class="font-mono">${Number(calc.pesoBrutoKg) > 0 ? `${Number(calc.pesoBrutoKg).toLocaleString('es-MX')} Kg` : '—'}</strong>
            </span>
          </div>
        </div>
        <span class="px-3.5 py-1.5 rounded-xl text-xs font-mono font-bold self-start lg:self-center shrink-0 ${calc.estadoAritmetico === 'CONCILIADO_100' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700' : 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300 border border-amber-300 dark:border-amber-700'}">
          ${esc(calc.estadoAritmetico)}
        </span>
      </div>

      <!-- KPIs Financieros (en blanco '—' cuando un procedimiento no declara cantidad) -->
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div class="p-5 rounded-2xl bg-gray-50 dark:bg-gray-900/70 border border-gray-200 dark:border-gray-700 min-w-0 flex flex-col justify-between gap-2">
          <span class="text-xs font-bold uppercase text-gray-500 dark:text-gray-400 leading-snug">Facturas (505) vs Partidas (551)</span>
          <div class="text-base sm:text-lg font-extrabold font-mono text-gray-900 dark:text-white break-words leading-snug">${fmtMoneyOrBlank(calc.valorFacturasUsd, 'USD')}</div>
          <span class="text-xs text-gray-600 dark:text-gray-300 break-words leading-snug">${Number(calc.valorPartidasUsd) > 0 ? `Partidas: ${fmtMoney(calc.valorPartidasUsd, 'USD')} (${calc.totalPartidas551} ítems)` : 'Sin partidas valoradas'}</span>
        </div>

        <div class="p-5 rounded-2xl bg-sky-50/60 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/60 min-w-0 flex flex-col justify-between gap-2">
          <span class="text-xs font-bold uppercase text-sky-700 dark:text-sky-400 leading-snug">Valor Comercial</span>
          <div class="text-base sm:text-lg font-extrabold font-mono text-gray-900 dark:text-white break-words leading-snug">${fmtMoneyOrBlank(calc.valorComercialMxn, 'MXN')}</div>
          <span class="text-xs text-gray-600 dark:text-gray-300 break-words leading-snug">${Number(calc.valorComercialMxn) > 0 ? (isExpo ? 'Base legal de Exportación' : 'Precio pagado / por pagar') : 'Sin cantidad declarada'}</span>
        </div>

        <div class="p-5 rounded-2xl bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 min-w-0 flex flex-col justify-between gap-2">
          <span class="text-xs font-bold uppercase text-amber-700 dark:text-amber-400 leading-snug">Incrementables Art. 65</span>
          <div class="text-base sm:text-lg font-extrabold font-mono text-gray-900 dark:text-white break-words leading-snug">${fmtMoneyOrBlank(calc.totalIncrementablesMxn, 'MXN')}</div>
          <span class="text-xs text-gray-600 dark:text-gray-300 break-words leading-snug">${Number(calc.totalIncrementablesMxn) > 0 ? `Flete: ${fmtMoneyOrBlank(calc.fletesMxn, 'MXN')} · Seguro: ${fmtMoneyOrBlank(calc.segurosMxn, 'MXN')}` : 'Sin incrementables'}</span>
        </div>

        <div class="p-5 rounded-2xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800/60 min-w-0 flex flex-col justify-between gap-2">
          <span class="text-xs font-bold uppercase text-indigo-700 dark:text-indigo-400 leading-snug">Valor en Aduana</span>
          <div class="text-base sm:text-lg font-extrabold font-mono text-gray-900 dark:text-white break-words leading-snug">${fmtMoneyOrBlank(calc.valorAduanaMxn, 'MXN')}</div>
          <span class="text-xs text-gray-600 dark:text-gray-300 break-words leading-snug">${isExpo ? 'Exento en Exportación' : (Number(calc.valorAduanaMxn) > 0 ? 'Comercial + Incrementables' : 'Sin base gravable')}</span>
        </div>

        <div class="p-5 rounded-2xl min-w-0 flex flex-col justify-between gap-2 sm:col-span-2 lg:col-span-2 ${calc.exposicionMultasMxn > 0 ? 'bg-rose-50/70 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800' : 'bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800'}">
          <span class="text-xs font-bold uppercase leading-snug ${calc.exposicionMultasMxn > 0 ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}">Contribuciones y Exposición a Multas</span>
          <div class="text-base sm:text-lg font-extrabold font-mono text-gray-900 dark:text-white break-words leading-snug">${fmtMoneyOrBlank(calc.totalContribucionesMxn, 'MXN')}</div>
          <span class="text-xs break-words leading-snug ${calc.exposicionMultasMxn > 0 ? 'text-rose-700 dark:text-rose-300 font-bold' : 'text-emerald-700 dark:text-emerald-300'}">
            ${calc.exposicionMultasMxn > 0 ? `Multa expuesta: ${fmtMoney(calc.exposicionMultasMxn, 'MXN')}` : 'Sin multas detectadas'}
          </span>
        </div>
      </div>

      <!-- Tabla de Validaciones Matemáticas y Cotejos Documentales (validaciones[]) -->
      <div class="grid grid-cols-1 gap-6">
        <div class="min-w-0">
          <h5 class="text-xs font-extrabold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-3">
            Validaciones Matemáticas y Cotejo Cruzado (${validaciones.length} reglas ejecutadas)
          </h5>
          <div class="overflow-x-auto rounded-2xl border border-gray-200 dark:border-gray-700">
            <table class="w-full min-w-[700px] text-xs sm:text-[13px] text-left">
              <thead class="bg-gray-100 dark:bg-gray-900 text-gray-600 dark:text-gray-300 uppercase text-[11px]">
                <tr>
                  <th class="py-3.5 px-4">Regla / Fórmula</th>
                  <th class="py-3.5 px-4 text-right whitespace-nowrap">Esperado</th>
                  <th class="py-3.5 px-4 text-right whitespace-nowrap">Declarado</th>
                  <th class="py-3.5 px-4 text-right whitespace-nowrap">Diferencia</th>
                  <th class="py-3.5 px-4 text-center whitespace-nowrap">Estado</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-gray-200 dark:divide-gray-700">
                ${validaciones.length === 0 ? `
                  <tr><td colspan="5" class="py-5 px-4 text-center text-gray-500">Sin registros numéricos M3 o XML suficientes para validaciones aritméticas.</td></tr>
                ` : validaciones.map(v => `
                  <tr class="hover:bg-gray-50 dark:hover:bg-gray-800/50">
                    <td class="py-3.5 px-4 align-top">
                      <div class="font-bold text-gray-900 dark:text-white leading-snug">${esc(v.nombre)}</div>
                      <div class="font-mono text-xs text-sky-700 dark:text-sky-400 mt-0.5">${esc(v.formula)}</div>
                      <div class="text-xs text-gray-600 dark:text-gray-300 mt-1 leading-relaxed">${esc(v.detalle)}</div>
                    </td>
                    <td class="py-3.5 px-4 text-right font-mono whitespace-nowrap align-top">${Number(v.valorEsperado || 0).toLocaleString('es-MX', { minimumFractionDigits: 2 })} ${esc(v.moneda)}</td>
                    <td class="py-3.5 px-4 text-right font-mono whitespace-nowrap align-top">${Number(v.valorDeclarado || 0).toLocaleString('es-MX', { minimumFractionDigits: 2 })} ${esc(v.moneda)}</td>
                    <td class="py-3.5 px-4 text-right font-mono whitespace-nowrap align-top ${v.diferencia > v.tolerancia ? 'text-rose-600 font-bold' : 'text-gray-500'}">${Number(v.diferencia || 0).toLocaleString('es-MX', { minimumFractionDigits: 2 })}</td>
                    <td class="py-3.5 px-4 text-center align-top whitespace-nowrap">
                      <span class="px-2.5 py-1 rounded-full text-[11px] font-bold ${v.cumple ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300' : 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-300'}">
                        ${v.cumple ? '✓ CUMPLE' : '✕ ALERTA'}
                      </span>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <!-- Desglose de Contribuciones (contribuciones[]) -->
        <div class="min-w-0">
          <h5 class="text-xs font-extrabold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-3">
            Liquidación de Contribuciones (${contribuciones.length})
          </h5>
          <div class="overflow-x-auto rounded-2xl border border-gray-200 dark:border-gray-700">
            <table class="w-full text-xs sm:text-[13px] text-left">
              <thead class="bg-gray-100 dark:bg-gray-900 text-gray-600 dark:text-gray-300 uppercase text-[11px]">
                <tr>
                  <th class="py-3.5 px-4">Sigla / Concepto</th>
                  <th class="py-3.5 px-4 text-right whitespace-nowrap">Monto MXN</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-gray-200 dark:divide-gray-700">
                ${contribuciones.length === 0 ? `
                  <tr><td colspan="2" class="py-5 px-4 text-center text-gray-500">Sin contribuciones liquidadas.</td></tr>
                ` : contribuciones.map(c => `
                  <tr>
                    <td class="py-3.5 px-4">
                      <span class="font-mono font-bold text-sky-700 dark:text-sky-400">[${esc(c.clave)}] ${esc(c.sigla)}</span>
                      <div class="text-xs text-gray-600 dark:text-gray-300 mt-0.5">${esc(c.nombre)}</div>
                    </td>
                    <td class="py-3.5 px-4 text-right font-mono font-bold text-gray-900 dark:text-white whitespace-nowrap">
                      ${fmtMoney(c.montoMxn, 'MXN')}
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderEstructuraOrdenadaCard(estructura, dbId, analysis = null) {
  const zeroDocs = (analysis?.docMetaList || []).filter(m => m.isLocalOnly);
  if ((!estructura || estructura.length === 0) && zeroDocs.length === 0) return '';

  const docMetaByIndex = analysis?.docMetaByIndex || {};
  const badCount = analysis?.stats?.badDocsCount || 0;
  const movCount = analysis?.stats?.totalMovements || 1;

  const _splitZipPathVisual = (fullPath) => {
    const cleanP = String(fullPath || '').replace(/^\/+/, '');
    const parts = cleanP.split('/').filter(Boolean);
    if (parts.length <= 1) return { top: '', rest: cleanP };
    return { top: parts[0], rest: parts.slice(1).join('/') };
  };

  return `
    <div class="p-6 sm:p-8 rounded-3xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-lg">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 mb-5 border-b border-gray-200 dark:border-gray-700">
        <div class="space-y-1 min-w-0">
          <h4 class="text-base sm:text-lg font-extrabold text-gray-900 dark:text-white flex items-center gap-2 flex-wrap">
            <i class="fa-solid fa-folder-tree text-amber-500"></i>
            <span>Plan .ZIP Nivel 1 por Movimientos (${movCount} mov. · ${estructura.length + zeroDocs.length} archivos${badCount > 0 ? ` · ${badCount} en rojo` : ''})</span>
          </h4>
          <p class="text-xs sm:text-[13px] text-gray-600 dark:text-gray-300 leading-relaxed">
            Primera separación por carpeta de movimiento (<code class="font-mono">MOV_01_...</code>, <code class="font-mono">MOV_02_...</code>) y subcarpetas normativas dentro de cada movimiento.
          </p>
        </div>
        <button onclick="apiDescargarZipOrdenado('${esc(dbId)}')" class="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold flex items-center gap-2 shrink-0 cursor-pointer">
          <i class="fa-solid fa-download"></i> Exportar .ZIP por Movimientos (${estructura.length})
        </button>
      </div>

      <div class="overflow-x-auto rounded-2xl border border-gray-200 dark:border-gray-700">
        <table class="w-full min-w-[860px] text-xs sm:text-[13px] text-left">
          <thead class="bg-gray-100 dark:bg-gray-900 text-gray-600 dark:text-gray-300 uppercase text-[11px]">
            <tr>
              <th class="py-3.5 px-4 whitespace-nowrap">Mov. / #</th>
              <th class="py-3.5 px-4">Documento y Archivo</th>
              <th class="py-3.5 px-4">Fecha y Material</th>
              <th class="py-3.5 px-4">Clasificación ML</th>
              <th class="py-3.5 px-4">Carpeta Destino .ZIP</th>
              <th class="py-3.5 px-4 text-right whitespace-nowrap">Acción</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-200 dark:divide-gray-700">
            ${estructura.map((doc, idx) => {
    const metaItem = docMetaByIndex[idx];
    const isBad = Boolean(metaItem?.isBad);
    const movLabel = metaItem?.movementLabel || 'MOV 01';
    const movColor = metaItem?.movementColor || 'sky';
    const zipPath = metaItem?.zipPathByMovement || doc.ruta_destino_zip;
    const zipSplit = _splitZipPathVisual(zipPath);
    const rowCls = isBad
      ? 'bg-rose-50/90 dark:bg-rose-950/40 border-l-4 border-rose-500 hover:bg-rose-100/80 dark:hover:bg-rose-950/60'
      : 'hover:bg-gray-50 dark:hover:bg-gray-800/50';

    return `
              <tr class="${rowCls}">
                <td class="py-4 px-4 align-top whitespace-nowrap">
                  <span class="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold ${_movBadgeClasses(movColor)}">${esc(movLabel)}</span>
                  <div class="font-mono text-[11px] mt-1.5 ${isBad ? 'text-rose-700 dark:text-rose-300 font-bold' : 'text-gray-500'}">#${doc.index}</div>
                </td>
                <td class="py-4 px-4 align-top min-w-[220px]">
                  <div class="font-bold ${isBad ? 'text-rose-900 dark:text-rose-100' : 'text-gray-900 dark:text-white'} leading-snug">${esc(doc.nombre_amigable)}</div>
                  <div class="font-mono text-xs ${isBad ? 'text-rose-800 dark:text-rose-200' : 'text-slate-700 dark:text-gray-200'} break-words mt-1">
                    ${esc(doc.archivo_original)} <span class="text-gray-500 whitespace-nowrap">(${doc.peso_kb} KB)</span>
                  </div>
                  ${isBad ? `<div class="text-xs font-semibold text-rose-700 dark:text-rose-300 mt-1.5 leading-relaxed break-words"><strong>¿Por qué no es aceptado?:</strong> ${esc(metaItem.rejectionSummary || (metaItem.reasons || []).map(r => r.text || r).join(' · '))}</div>` : ''}
                </td>
                <td class="py-4 px-4 align-top min-w-[175px]">
                  <div class="font-mono text-xs font-bold text-gray-800 dark:text-gray-100">${esc(metaItem?.detectedDate || 'Sin fecha')}</div>
                  ${metaItem?.materialPreview ? `<div class="font-mono text-[11px] text-amber-800 dark:text-amber-300 mt-1 break-words leading-snug">${esc(metaItem.materialPreview)}</div>` : ''}
                  ${metaItem?.matchSummary && !isBad ? `<div class="text-[11px] text-emerald-700 dark:text-emerald-300 mt-1 break-words leading-snug">${esc(metaItem.matchSummary)}</div>` : ''}
                </td>
                <td class="py-4 px-4 align-top min-w-[170px]">
                  <span class="px-2 py-0.5 rounded ${isBad ? 'bg-rose-600 text-white' : 'bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-300'} font-mono font-bold text-[11px] break-words inline-block">${isBad ? esc(metaItem.badgeLabel || 'NO PERTENECE') : esc(doc.clase_documento)}</span>
                  <div class="font-mono text-xs font-bold mt-1.5 ${isBad ? 'text-rose-600 dark:text-rose-300' : 'text-emerald-600 dark:text-emerald-400'}">${doc.confianza_pct}% confianza</div>
                </td>
                <td class="py-4 px-4 align-top font-mono text-xs min-w-[230px]">
                  ${zipSplit.top ? `<div class="font-bold ${isBad ? 'text-rose-800 dark:text-rose-200' : 'text-slate-900 dark:text-white'} break-words">${esc(zipSplit.top)}/</div>` : ''}
                  <div class="text-[11px] ${isBad ? 'text-rose-700 dark:text-rose-300' : 'text-amber-700 dark:text-amber-300'} break-words leading-relaxed mt-0.5">${esc(zipSplit.rest)}</div>
                </td>
                <td class="py-4 px-4 align-top text-right whitespace-nowrap">
                  <button type="button" onclick="abrirArchivoExpediente(${idx}, '${esc(metaItem?.movementId || 'MOV_1')}')" class="px-3 py-1.5 rounded-lg ${isBad ? 'bg-rose-600 hover:bg-rose-700' : 'bg-blue-600 hover:bg-blue-700'} text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors">
                    <i class="fa-solid fa-eye"></i>
                    <span>Abrir</span>
                  </button>
                  <div class="font-mono text-[10px] text-gray-500 mt-1.5" title="${esc(doc.sha256)}">${esc((doc.sha256 || '').slice(0, 10))}...</div>
                </td>
              </tr>
              `;
  }).join('')}
            ${zeroDocs.map(zm => {
    const zmSplit = _splitZipPathVisual(zm.zipPathByMovement);
    return `
              <tr class="bg-rose-50/90 dark:bg-rose-950/40 border-l-4 border-rose-500">
                <td class="py-4 px-4 align-top whitespace-nowrap">
                  <span class="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-rose-600 text-white">${esc(zm.movementLabel)}</span>
                </td>
                <td class="py-4 px-4 align-top min-w-[220px]">
                  <div class="font-bold text-rose-900 dark:text-rose-100 leading-snug">${esc(zm.nombre_amigable)}</div>
                  <div class="font-mono text-xs text-rose-800 dark:text-rose-200 break-words mt-1">${esc(zm.archivo_original)} <span class="text-rose-600">(0.0 KB)</span></div>
                  <div class="text-xs font-semibold text-rose-700 dark:text-rose-300 mt-1.5 leading-relaxed break-words"><strong>¿Por qué no es aceptado?:</strong> ${esc(zm.rejectionSummary || (zm.reasons || []).map(r => r.text || r).join(' · '))}</div>
                </td>
                <td class="py-4 px-4 align-top font-mono text-xs text-rose-700 dark:text-rose-300">0 bytes</td>
                <td class="py-4 px-4 align-top"><span class="px-2 py-0.5 rounded bg-rose-600 text-white font-mono font-bold text-[11px]">${esc(zm.badgeLabel)}</span></td>
                <td class="py-4 px-4 align-top font-mono text-xs text-rose-700 dark:text-rose-300 break-words">
                  ${zmSplit.top ? `<div class="font-bold">${esc(zmSplit.top)}/</div>` : ''}
                  <div class="text-[11px] leading-relaxed">${esc(zmSplit.rest)}</div>
                </td>
                <td class="py-4 px-4 align-top text-right text-xs font-mono text-rose-600 whitespace-nowrap">Sin bytes</td>
              </tr>
              `;
  }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderPipelineLogsCard(logs, metrics) {
  if (!logs || logs.length === 0) return '';
  return `
    <div class="p-5 rounded-3xl bg-gray-900 text-gray-100 border border-gray-700 shadow-lg">
      <div class="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-gray-800">
        <div class="flex items-center gap-2">
          <span class="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse"></span>
          <span class="font-mono text-xs font-bold uppercase tracking-wider text-sky-400">
            Telemetría Pipeline Backend · Job ${esc(metrics?.job_id || 'N/A')}
          </span>
        </div>
        <div class="flex items-center gap-3 text-xs font-mono text-gray-400">
          <span>Tiempo Total: <strong class="text-emerald-400">${metrics?.total_duration_ms || 0} ms</strong></span>
          <span>RAM Proceso: <strong class="text-sky-400">${metrics?.ram_actual_mb || 0} MB</strong></span>
        </div>
      </div>
      <div class="max-h-48 overflow-y-auto space-y-1.5 font-mono text-[11px]">
        ${logs.map(l => `
          <div class="flex items-start gap-2 py-1 px-2 rounded bg-black/30">
            <span class="text-gray-500 shrink-0">[${esc(l.time)}]</span>
            <span class="px-1.5 py-0.2 rounded text-[10px] font-bold shrink-0 ${l.level === 'error' ? 'bg-rose-900 text-rose-200' : l.level === 'warn' ? 'bg-amber-900 text-amber-200' : l.level === 'success' ? 'bg-emerald-900 text-emerald-200' : 'bg-sky-900 text-sky-200'}">${esc(l.module)}</span>
            <span class="text-gray-200 flex-1 min-w-0 break-words">${esc(l.msg || l.message)}</span>
            ${l.duration_ms !== null && l.duration_ms !== undefined ? `<span class="text-emerald-400 shrink-0">${l.duration_ms}ms</span>` : ''}
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

// ============================================================================
// 6. GRAFO SEMÁNTICO DE 4 COLUMNAS (x = 80, 440, 800, 1160) EN #sec-lineage
// ============================================================================

function renderSemanticGraph4Columns(data) {
  const container = document.getElementById('backend-semantic-graph-canvas');
  if (!container || !data) return;

  const ctx = obtenerContextoMovimientoActivo();
  const nodes = (ctx && ctx.graphNodes && ctx.graphNodes.length > 0) ? ctx.graphNodes : (data.nodes || []);
  const edges = (ctx && ctx.graphNodes && ctx.graphNodes.length > 0) ? ctx.graphEdges : (data.edges || []);
  const dbId = data.expediente_db_id || data.batchId;

  const maxY = nodes.reduce((max, n) => Math.max(max, Number(n.y) || 120), 400);
  const svgHeight = Math.max(540, maxY + 150);
  const svgWidth = 1480;

  const gv = BACKEND_STATE.graphView || (BACKEND_STATE.graphView = {
    scale: 1, minScale: 0.15, maxScale: 2.2, panX: 0, panY: 0,
    contentWidth: svgWidth, contentHeight: svgHeight,
    needsInitialFit: true, userInteracted: false, isExpanded: false,
    inspectorCollapsed: false, lastContextKey: null, _suppressClickUntil: 0
  });
  const contextKey = `${dbId || 'local'}::${ctx?.movementId || 'ALL'}::${nodes.length}::${svgHeight}`;
  if (contextKey !== gv.lastContextKey) {
    gv.needsInitialFit = true;
    gv.userInteracted = false;
    gv.lastContextKey = contextKey;
  }
  gv.contentWidth = svgWidth;
  gv.contentHeight = svgHeight;

  const nodeMap = {};
  nodes.forEach(n => { nodeMap[n.id] = n; });

  if (!BACKEND_STATE.selectedNodeId || !nodeMap[BACKEND_STATE.selectedNodeId]) {
    BACKEND_STATE.selectedNodeId = nodes[0]?.id || null;
  }

  const edgesSvg = edges.map(e => {
    const src = nodeMap[e.from || e.from_node];
    const dst = nodeMap[e.to];
    if (!src || !dst) return '';

    const x1 = Number(src.x) + 130;
    const y1 = Number(src.y) + 42;
    const x2 = Number(dst.x) + 130;
    const y2 = Number(dst.y) + 42;
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2 - 12;

    const strokeColor = e.isDanger ? '#f43f5e' : '#38bdf8';
    const dashAttr = e.isDashed ? 'stroke-dasharray="7,5"' : '';

    return `
      <g class="graph-edge-group">
        <path d="M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}"
              fill="none"
              stroke="${strokeColor}"
              stroke-width="${e.isDanger ? '2.8' : '2'}"
              ${dashAttr}
              opacity="0.85" />
        <rect x="${mx - 65}" y="${my - 10}" width="130" height="18" rx="5" fill="#0f172a" stroke="${strokeColor}" stroke-width="0.8" opacity="0.92" />
        <text x="${mx}" y="${my + 2}" text-anchor="middle" fill="${e.isDanger ? '#fda4af' : '#bae6fd'}" font-size="9.5" font-family="Space Mono, monospace">
          ${esc((e.label || '').slice(0, 22))}
        </text>
      </g>
    `;
  }).join('');

  const nodesHtml = nodes.map(n => {
    const isPhantom = n.format === 'FALTANTE' || n.status === 'danger';
    const isWarn = n.status === 'warn';
    const isSelected = n.id === BACKEND_STATE.selectedNodeId;

    const borderClass = isPhantom
      ? 'border-rose-500 bg-rose-950/90 text-rose-100 shadow-rose-500/30 border-dashed'
      : isWarn
        ? 'border-amber-400 bg-slate-900/95 text-amber-100 shadow-amber-500/20'
        : 'border-emerald-500/70 bg-slate-900/95 text-white shadow-sky-500/10';

    const ringClass = isSelected ? 'ring-4 ring-sky-400 scale-[1.03]' : '';

    return `
      <div onclick="selectGraphNode('${esc(n.id)}')"
           data-graph-node-id="${esc(n.id)}"
           style="left: ${Number(n.x)}px; top: ${Number(n.y)}px; width: 260px;"
           class="graph-node-card absolute p-3.5 rounded-2xl border-2 ${borderClass} ${ringClass} shadow-lg cursor-pointer transition-all hover:scale-[1.02] select-none z-10">
        <div class="flex items-center justify-between gap-1 mb-1">
          <span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold ${isPhantom ? 'bg-rose-600 text-white' : 'bg-sky-500/20 text-sky-300'}">
            ${esc(n.format)}
          </span>
          <span class="text-[10px] font-mono font-bold uppercase ${isPhantom ? 'text-rose-400' : isWarn ? 'text-amber-400' : 'text-emerald-400'}">
            ${isPhantom ? '⚠ OMISIÓN CRÍTICA' : isWarn ? '⚡ REVISAR' : '✓ VALIDADO'}
          </span>
        </div>
        <div class="text-xs font-extrabold truncate" title="${esc(n.type)}">${esc(n.type)}</div>
        <div class="text-[11px] font-mono text-gray-300 truncate">${esc(n.folio)}</div>
        <div class="text-[10px] text-gray-400 truncate mt-1">${esc(n.subtype)}</div>
      </div>
    `;
  }).join('');

  const selectedNode = nodeMap[BACKEND_STATE.selectedNodeId] || nodes[0];
  const graphMovPills = ctx && ctx.isMultiMovement
    ? ctx.movements.map(mv => {
      const active = mv.id === ctx.movementId;
      return `<button type="button" onclick="seleccionarMovimientoTrabajo('${esc(mv.id)}', { fromUser: true })" class="px-2.5 py-1 rounded-lg text-xs font-mono font-bold cursor-pointer ${active ? 'bg-blue-600 text-white' : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700'}">${esc(mv.shortLabel)}</button>`;
    }).join('')
    : '';
  const initialPercent = Math.round((gv.scale || 1) * 100);

  container.innerHTML = `
    <div id="semantic-graph-stage" class="semantic-graph-stage space-y-4 ${gv.isExpanded ? 'is-expanded' : ''}">
      <div class="flex flex-wrap items-center justify-between gap-4 p-4 rounded-2xl bg-slate-900 text-white border border-slate-700">
        <div>
          <span class="text-xs font-mono uppercase text-sky-400 font-bold">
            Grafo Normativo Anexo 22 · 4 Columnas Semánticas${ctx?.shortLabel ? ` · ${esc(ctx.shortLabel)}` : ''}
          </span>
          <h3 class="text-lg font-extrabold">
            Expediente #${esc(dbId)} · ${esc(data.batchName)} (${nodes.length} Nodos / ${edges.length} Aristas)
          </h3>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          ${graphMovPills}
          <button onclick="navigate('buzon')" class="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center gap-1.5">
            <i class="fa-solid fa-folder-open"></i> Subir Expediente
          </button>
          <button onclick="apiDescargarZipOrdenado('${esc(dbId)}', '${esc(ctx?.isMultiMovement ? ctx.movementId : '')}')" class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5">
            <i class="fa-solid fa-file-zipper"></i> Descargar .ZIP${ctx?.isMultiMovement ? ' ' + esc(ctx.shortLabel) : ' Ordenado'}
          </button>
        </div>
      </div>

      <div class="grid grid-cols-1 ${gv.inspectorCollapsed ? '' : 'xl:grid-cols-4'} gap-6 semantic-graph-layout">
        <div class="${gv.inspectorCollapsed ? 'col-span-1' : 'xl:col-span-3'} flex flex-col rounded-3xl bg-slate-950 border border-slate-800 shadow-2xl overflow-hidden semantic-graph-card">
          <div class="semantic-graph-toolbar">
            <div class="flex flex-wrap items-center gap-2">
              <button type="button" onclick="zoomSemanticGraph(-0.15)" class="semantic-graph-tool-btn" title="Alejar / Minimizar">
                <i class="fa-solid fa-minus"></i>
              </button>
              <input id="semantic-graph-zoom-slider"
                     type="range"
                     min="15"
                     max="220"
                     step="5"
                     value="${initialPercent}"
                     class="semantic-graph-zoom-slider"
                     aria-label="Zoom del grafo"
                     oninput="onSemanticGraphZoomSlider(this.value)">
              <span id="semantic-graph-zoom-label" class="text-xs font-mono font-bold text-sky-300 min-w-[46px] text-center">${initialPercent}%</span>
              <button type="button" onclick="zoomSemanticGraph(0.15)" class="semantic-graph-tool-btn" title="Acercar / Aumentar">
                <i class="fa-solid fa-plus"></i>
              </button>
              <button type="button" onclick="fitSemanticGraphToView()" class="semantic-graph-tool-btn" title="Ajustar todo el grafo en pantalla">
                <i class="fa-solid fa-compress"></i> Ajustar todo
              </button>
              <button type="button" onclick="resetSemanticGraphZoom()" class="semantic-graph-tool-btn" title="Tamaño real 100%">
                100%
              </button>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <button type="button" id="semantic-graph-inspector-toggle-btn" onclick="toggleSemanticGraphInspector()" class="semantic-graph-tool-btn ${gv.inspectorCollapsed ? 'is-active' : ''}" title="Mostrar u ocultar panel inspector">
                <i class="fa-solid fa-sidebar-flip"></i> ${gv.inspectorCollapsed ? 'Ver inspector' : 'Ocultar panel'}
              </button>
              <button type="button" id="semantic-graph-fullscreen-btn" onclick="toggleSemanticGraphFullscreen()" class="semantic-graph-tool-btn ${gv.isExpanded ? 'is-active' : ''}" title="Expandir o minimizar vista del grafo">
                <i class="fa-solid ${gv.isExpanded ? 'fa-down-left-and-up-right-to-center' : 'fa-up-right-and-down-left-from-center'}"></i> ${gv.isExpanded ? 'Salir' : 'Expandir'}
              </button>
            </div>
          </div>

          <div id="semantic-graph-viewport" class="semantic-graph-viewport relative flex-1">
            <div id="semantic-graph-world" class="semantic-graph-world relative" style="width: ${svgWidth}px; height: ${svgHeight}px;">
              <div style="left: 80px; top: 12px; width: 260px;" class="absolute text-center py-1.5 rounded-xl bg-sky-950/80 border border-sky-700/50 text-sky-300 font-mono text-xs font-bold">
                COL 1 (x=80) · VUCEM / COVE / eDoc
              </div>
              <div style="left: 440px; top: 12px; width: 260px;" class="absolute text-center py-1.5 rounded-xl bg-indigo-950/80 border border-indigo-700/50 text-indigo-300 font-mono text-xs font-bold">
                COL 2 (x=440) · Pedimento & SAAI M3
              </div>
              <div style="left: 800px; top: 12px; width: 260px;" class="absolute text-center py-1.5 rounded-xl bg-amber-950/80 border border-amber-700/50 text-amber-300 font-mono text-xs font-bold">
                COL 3 (x=800) · Comercial & Transporte
              </div>
              <div style="left: 1160px; top: 12px; width: 260px;" class="absolute text-center py-1.5 rounded-xl bg-emerald-950/80 border border-emerald-700/50 text-emerald-300 font-mono text-xs font-bold">
                COL 4 (x=1160) · Valoración Art. 59 & Finanzas
              </div>

              <svg width="${svgWidth}" height="${svgHeight}" class="absolute inset-0 pointer-events-none">
                ${edgesSvg}
              </svg>

              ${nodesHtml}
            </div>
            <div class="pointer-events-none absolute bottom-3 left-3 px-2.5 py-1 rounded-lg bg-slate-900/85 border border-slate-700/80 text-[11px] font-mono text-slate-300">
              Arrastra para mover · Rueda/Pinch para zoom · Doble clic para ajustar
            </div>
          </div>
        </div>

        <div id="semantic-graph-inspector-panel" class="${gv.inspectorCollapsed ? 'hidden' : ''} p-5 rounded-3xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-xl flex flex-col justify-between overflow-y-auto semantic-graph-inspector">
          ${selectedNode ? renderNodeInspector(selectedNode) : '<p class="text-xs text-gray-400">Selecciona un nodo del grafo para inspeccionar su linaje SHA-256 y auditoría Anexo 22.</p>'}
        </div>
      </div>
    </div>
  `;

  _bindSemanticGraphInteractions();
  if (gv.needsInitialFit) {
    fitSemanticGraphToView({ silent: true });
  } else {
    _applySemanticGraphTransform();
  }
}

function _applySemanticGraphTransform() {
  const gv = BACKEND_STATE.graphView;
  if (!gv) return;
  const world = document.getElementById('semantic-graph-world');
  if (world && world.style) {
    const px = Number(gv.panX || 0).toFixed(1);
    const py = Number(gv.panY || 0).toFixed(1);
    const sc = Number(gv.scale || 1).toFixed(4);
    world.style.transform = `translate3d(${px}px, ${py}px, 0) scale(${sc})`;
  }
  const pct = Math.round((gv.scale || 1) * 100);
  const label = document.getElementById('semantic-graph-zoom-label');
  if (label) label.textContent = `${pct}%`;
  const slider = document.getElementById('semantic-graph-zoom-slider');
  if (slider) slider.value = String(pct);
}

function fitSemanticGraphToView(options = {}) {
  const gv = BACKEND_STATE.graphView;
  const vp = document.getElementById('semantic-graph-viewport');
  if (!gv || !vp) return;

  const vpW = Number(vp.clientWidth || 0);
  const vpH = Number(vp.clientHeight || 0);
  const isVisible = vpW >= 60 && vpH >= 60;

  if (!isVisible && options.onlyIfPending) return;
  if (isVisible && options.onlyIfPending && !gv.needsInitialFit) return;

  const effW = isVisible ? vpW : 920;
  const effH = isVisible ? vpH : 560;
  gv.needsInitialFit = !isVisible;

  const pad = 28;
  const contentW = Number(gv.contentWidth || 1480);
  const contentH = Number(gv.contentHeight || 540);
  const rawScale = Math.min((effW - pad) / contentW, (effH - pad) / contentH);
  const scale = Math.max(gv.minScale || 0.15, Math.min(1.0, rawScale));

  gv.scale = scale;
  gv.panX = Math.round((effW - contentW * scale) / 2);
  gv.panY = Math.round((effH - contentH * scale) / 2);
  if (!options.keepInteracted) {
    gv.userInteracted = false;
  }
  _applySemanticGraphTransform();
}

function setSemanticGraphZoom(targetScale, anchorX, anchorY) {
  const gv = BACKEND_STATE.graphView;
  if (!gv) return;
  const vp = document.getElementById('semantic-graph-viewport');
  const vpW = Number(vp?.clientWidth || 0) >= 60 ? Number(vp.clientWidth) : 920;
  const vpH = Number(vp?.clientHeight || 0) >= 60 ? Number(vp.clientHeight) : 560;

  const oldScale = Number(gv.scale || 1);
  const newScale = Math.max(gv.minScale || 0.15, Math.min(gv.maxScale || 2.2, Number(targetScale || 1)));
  const ax = typeof anchorX === 'number' && !Number.isNaN(anchorX) ? anchorX : vpW / 2;
  const ay = typeof anchorY === 'number' && !Number.isNaN(anchorY) ? anchorY : vpH / 2;

  const worldX = (ax - (gv.panX || 0)) / oldScale;
  const worldY = (ay - (gv.panY || 0)) / oldScale;

  gv.scale = newScale;
  gv.panX = Math.round(ax - worldX * newScale);
  gv.panY = Math.round(ay - worldY * newScale);
  gv.userInteracted = true;
  gv.needsInitialFit = false;
  _applySemanticGraphTransform();
}

function zoomSemanticGraph(delta) {
  const gv = BACKEND_STATE.graphView;
  if (!gv) return;
  setSemanticGraphZoom((gv.scale || 1) + Number(delta || 0));
}

function onSemanticGraphZoomSlider(percentVal) {
  const num = Number(percentVal);
  setSemanticGraphZoom((Number.isFinite(num) ? num : 100) / 100);
}

function resetSemanticGraphZoom() {
  const gv = BACKEND_STATE.graphView;
  if (!gv) return;
  gv.scale = 1;
  gv.panX = 16;
  gv.panY = 16;
  gv.userInteracted = true;
  gv.needsInitialFit = false;
  _applySemanticGraphTransform();
}

function toggleSemanticGraphFullscreen(forceState) {
  const gv = BACKEND_STATE.graphView;
  if (!gv) return;
  gv.isExpanded = typeof forceState === 'boolean' ? forceState : !gv.isExpanded;

  const stage = document.getElementById('semantic-graph-stage');
  if (stage && stage.classList) {
    stage.classList.toggle('is-expanded', gv.isExpanded);
  }
  if (document && document.body && document.body.classList) {
    document.body.classList.toggle('overflow-hidden', gv.isExpanded);
  }

  const btn = document.getElementById('semantic-graph-fullscreen-btn');
  if (btn) {
    btn.classList?.toggle?.('is-active', gv.isExpanded);
    btn.innerHTML = gv.isExpanded
      ? '<i class="fa-solid fa-down-left-and-up-right-to-center"></i> Salir'
      : '<i class="fa-solid fa-up-right-and-down-left-from-center"></i> Expandir';
  }

  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => fitSemanticGraphToView());
  } else {
    fitSemanticGraphToView();
  }
}

function toggleSemanticGraphInspector() {
  const gv = BACKEND_STATE.graphView;
  if (!gv) return;
  gv.inspectorCollapsed = !gv.inspectorCollapsed;
  const shouldRefit = !gv.userInteracted;
  if (BACKEND_STATE.currentGraph) {
    renderSemanticGraph4Columns(BACKEND_STATE.currentGraph);
    if (shouldRefit) {
      fitSemanticGraphToView();
    }
  }
}

function _bindSemanticGraphInteractions() {
  const vp = document.getElementById('semantic-graph-viewport');
  const gv = BACKEND_STATE.graphView;
  if (!vp || !gv) return;

  if (!vp.dataset?.bound && typeof vp.addEventListener === 'function') {
    if (vp.dataset) vp.dataset.bound = '1';
    let drag = null;

    vp.addEventListener('pointerdown', e => {
      if (typeof e.button === 'number' && e.button !== 0) return;
      drag = {
        startX: Number(e.clientX || 0),
        startY: Number(e.clientY || 0),
        startPanX: Number(gv.panX || 0),
        startPanY: Number(gv.panY || 0),
        pointerId: e.pointerId,
        moved: false
      };
    });

    vp.addEventListener('pointermove', e => {
      if (!drag) return;
      const dx = Number(e.clientX || 0) - drag.startX;
      const dy = Number(e.clientY || 0) - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) > 5) {
        drag.moved = true;
        vp.classList?.add?.('is-panning');
        if (typeof vp.setPointerCapture === 'function' && drag.pointerId !== undefined) {
          try { vp.setPointerCapture(drag.pointerId); } catch (_) { }
        }
      }
      if (drag.moved) {
        gv.panX = drag.startPanX + dx;
        gv.panY = drag.startPanY + dy;
        gv.userInteracted = true;
        gv.needsInitialFit = false;
        _applySemanticGraphTransform();
      }
    });

    const endDrag = () => {
      if (!drag) return;
      if (drag.moved) {
        gv._suppressClickUntil = Date.now() + 140;
      }
      vp.classList?.remove?.('is-panning');
      if (typeof vp.releasePointerCapture === 'function' && drag.pointerId !== undefined) {
        try { vp.releasePointerCapture(drag.pointerId); } catch (_) { }
      }
      drag = null;
    };

    vp.addEventListener('pointerup', endDrag);
    vp.addEventListener('pointercancel', endDrag);

    vp.addEventListener('wheel', e => {
      e.preventDefault?.();
      const rect = typeof vp.getBoundingClientRect === 'function' ? vp.getBoundingClientRect() : null;
      const localX = rect ? Number(e.clientX || 0) - rect.left : undefined;
      const localY = rect ? Number(e.clientY || 0) - rect.top : undefined;
      const deltaY = Number(e.deltaY || 0);
      const factor = e.ctrlKey
        ? Math.exp(-deltaY * 0.01)
        : (deltaY < 0 ? 1.12 : 0.89);
      setSemanticGraphZoom((gv.scale || 1) * factor, localX, localY);
    }, { passive: false });

    vp.addEventListener('dblclick', e => {
      if (e.target?.closest?.('.graph-node-card')) return;
      const rect = typeof vp.getBoundingClientRect === 'function' ? vp.getBoundingClientRect() : null;
      const localX = rect ? Number(e.clientX || 0) - rect.left : undefined;
      const localY = rect ? Number(e.clientY || 0) - rect.top : undefined;
      if (Math.abs((gv.scale || 1) - 1) < 0.08) {
        fitSemanticGraphToView();
      } else {
        setSemanticGraphZoom(1, localX, localY);
      }
    });
  }

  if (typeof window !== 'undefined' && !window._semanticGraphGlobalBound) {
    window._semanticGraphGlobalBound = true;
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('resize', () => {
        const sec = document.getElementById('sec-lineage');
        const gvs = BACKEND_STATE.graphView;
        if (!sec || !gvs || gvs.userInteracted) return;
        const visible = sec.classList?.contains?.('active') || sec.style?.display === 'block';
        if (visible) {
          fitSemanticGraphToView();
        }
      });
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && BACKEND_STATE.graphView?.isExpanded) {
          toggleSemanticGraphFullscreen(false);
        }
      });
    }
  }
}

function renderNodeInspector(node) {
  const alerts = node.audit?.alertas || [];
  const metrics = node.summaryMetrics || [];
  const lineage = node.lineage || {};

  return `
    <div class="space-y-4">
      <div class="pb-3 border-b border-gray-200 dark:border-gray-700">
        <div class="flex items-center justify-between">
          <span class="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${node.status === 'danger' ? 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-300' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300'}">
            ${esc(node.format)} · ${esc(node.status.toUpperCase())}
          </span>
          <span class="font-mono text-[11px] text-gray-400">(${node.x}, ${node.y})</span>
        </div>
        <h4 class="text-base font-extrabold text-gray-900 dark:text-white mt-2">${esc(node.type)}</h4>
        <p class="text-xs font-mono text-sky-600 dark:text-sky-400">${esc(node.folio)}</p>
        <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">${esc(node.subtype)}</p>
      </div>

      <div>
        <h5 class="text-[11px] font-bold uppercase text-gray-400 mb-2">Métricas Extraídas</h5>
        <div class="space-y-1.5">
          ${metrics.map(m => `
            <div class="flex justify-between text-xs bg-gray-50 dark:bg-gray-900/60 px-3 py-1.5 rounded-lg">
              <span class="text-gray-500">${esc(m.label)}:</span>
              <strong class="font-mono text-gray-900 dark:text-white">${esc(m.value)}</strong>
            </div>
          `).join('')}
        </div>
      </div>

      <div>
        <h5 class="text-[11px] font-bold uppercase text-gray-400 mb-2">Linaje y Trazabilidad</h5>
        <div class="text-xs space-y-1 bg-gray-50 dark:bg-gray-900/60 p-3 rounded-xl font-mono">
          <div><span class="text-gray-400">Archivo:</span> ${esc(lineage.archivoOrigen)}</div>
          <div><span class="text-gray-400">Extractor:</span> ${esc(lineage.moduloExtractor)}</div>
          <div><span class="text-gray-400">Tiempo:</span> ${esc(lineage.tiempoProcesamiento)}</div>
          <div class="truncate" title="${esc(lineage.sha256)}"><span class="text-gray-400">SHA-256:</span> ${esc((lineage.sha256 || '').slice(0, 18))}...</div>
        </div>
      </div>

      <div>
        <h5 class="text-[11px] font-bold uppercase text-gray-400 mb-2">Dictamen Anexo 22 (${esc(node.audit?.estado || 'OK')})</h5>
        ${alerts.length === 0 ? `
          <div class="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-300">
            ✓ Sin infracciones detectadas en este documento.
          </div>
        ` : alerts.map(a => `
          <div class="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs space-y-1 mb-2">
            <div class="font-bold text-rose-700 dark:text-rose-300">[${esc(a.codigo)}] ${esc(a.titulo)}</div>
            <p class="text-gray-700 dark:text-gray-300">${esc(a.descripcion)}</p>
            <div class="text-[11px] font-mono text-rose-600 dark:text-rose-400">Fundamento: ${esc(a.infraccion)}</div>
            <div class="text-[11px] font-bold text-rose-800 dark:text-rose-200">Sanción: ${esc(a.sancionEstimada)}</div>
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

function selectGraphNode(nodeId) {
  const gv = BACKEND_STATE.graphView;
  if (gv && gv._suppressClickUntil && Date.now() < gv._suppressClickUntil) {
    return;
  }
  BACKEND_STATE.selectedNodeId = nodeId;
  const inspector = document.getElementById('semantic-graph-inspector-panel');
  const world = document.getElementById('semantic-graph-world');
  if (inspector && world && BACKEND_STATE.currentGraph) {
    const cards = world.querySelectorAll?.('.graph-node-card') || [];
    cards.forEach(card => {
      const cardId = card.getAttribute?.('data-graph-node-id') || card.dataset?.graphNodeId;
      const isActive = cardId === nodeId;
      if (card.classList) {
        card.classList.toggle('ring-4', isActive);
        card.classList.toggle('ring-sky-400', isActive);
        card.classList.toggle('scale-[1.03]', isActive);
      }
    });
    const ctx = obtenerContextoMovimientoActivo();
    const nodes = (ctx && ctx.graphNodes && ctx.graphNodes.length > 0)
      ? ctx.graphNodes
      : (BACKEND_STATE.currentGraph.nodes || []);
    const selectedNode = nodes.find(n => n.id === nodeId) || nodes[0];
    inspector.innerHTML = selectedNode
      ? renderNodeInspector(selectedNode)
      : '<p class="text-xs text-gray-400">Selecciona un nodo del grafo para inspeccionar su linaje SHA-256 y auditoría Anexo 22.</p>';
    return;
  }
  if (BACKEND_STATE.currentGraph) {
    renderSemanticGraph4Columns(BACKEND_STATE.currentGraph);
  }
}

if (typeof window !== 'undefined') {
  window.fitSemanticGraphToView = fitSemanticGraphToView;
  window.zoomSemanticGraph = zoomSemanticGraph;
  window.setSemanticGraphZoom = setSemanticGraphZoom;
  window.onSemanticGraphZoomSlider = onSemanticGraphZoomSlider;
  window.resetSemanticGraphZoom = resetSemanticGraphZoom;
  window.toggleSemanticGraphFullscreen = toggleSemanticGraphFullscreen;
  window.toggleSemanticGraphInspector = toggleSemanticGraphInspector;
  window.selectGraphNode = selectGraphNode;
  window.evaluarCalidadMovimiento = evaluarCalidadMovimiento;
  window._construirExplicacionRechazo = _construirExplicacionRechazo;
}

// ============================================================================
// 7. HISTORIAL SQLITE Y BITÁCORA EN #sec-movimientos
// ============================================================================

async function refreshHistorialYBitacora() {
  try {
    const [expResp, bitResp] = await Promise.all([
      apiListarExpedientes(BACKEND_STATE.filters),
      apiConsultarBitacora({ limit: 60 })
    ]);
    BACKEND_STATE.expedientesList = expResp.items || [];
    BACKEND_STATE.bitacoraList = bitResp.eventos || [];
    renderHistorialExpedientesPanel(expResp);
    renderBitacoraSqlTable(bitResp);
  } catch (err) {
    console.warn('Backend historial no disponible aún:', err.message);
  }
}

function applyExpedientesFilter() {
  const qEl = document.getElementById('filter-exp-q');
  const semEl = document.getElementById('filter-exp-semaforo');
  const cveEl = document.getElementById('filter-exp-cve');

  BACKEND_STATE.filters.q = qEl ? qEl.value.trim() : '';
  BACKEND_STATE.filters.semaforo = semEl ? semEl.value : '';
  BACKEND_STATE.filters.cve_pedimento = cveEl ? cveEl.value : '';
  refreshHistorialYBitacora();
}

async function recargarExpedienteDesdeSqlite(dbId) {
  try {
    showToast(`Cargando expediente #${dbId} desde SQLite...`, 'info');
    const detalle = await apiObtenerExpedienteDetalle(dbId);
    const exp = detalle.expediente || {};
    const grafo = detalle.grafo || {
      batchId: exp.codigo_lote || `exp_${dbId}`,
      batchName: `Expediente ${exp.zip_raiz || dbId} (${exp.semaforo || ''})`,
      generatedAt: exp.actualizado_en || new Date().toISOString(),
      nodes: [],
      edges: [],
      logs: []
    };

    // Limpiar estado previo para evitar mezcla entre expedientes recargados
    limpiarExpedienteActual(true);

    const tieneBinarios = Array.isArray(detalle.documentos) && detalle.documentos.some(d => d.tiene_binario);
    if (tieneBinarios) {
      try {
        const zipResp = await fetch(`${API_BASE_URL}/expedientes/${encodeURIComponent(dbId)}/exportar-zip`);
        if (zipResp.ok) {
          const zipBlob = await zipResp.blob();
          const zipFile = new File([zipBlob], exp.zip_raiz || `expediente_${dbId}.zip`, { type: 'application/zip' });
          BACKEND_STATE.expedienteMeta = await inspeccionarArchivosExpedienteLocal([zipFile]);
        }
      } catch (zipErr) {
        console.warn('No se pudo inspeccionar el ZIP desde SQLite para COVE:', zipErr);
      }
    }

    grafo.expediente_db_id = exp.id || dbId;
    grafo.expediente_fecha = exp.creado_en || exp.actualizado_en || '';
    grafo.identidad = grafo.identidad || {
      numero_pedimento: exp.numero_pedimento || 'SIN_PEDIMENTO',
      patente: exp.patente || 'DESC',
      aduana: exp.aduana || 'DESC',
      cve_pedimento: exp.cve_pedimento || 'DESC',
      rfc: exp.rfc_importador || 'SIN_RFC'
    };
    grafo.calculo_aduanal = detalle.calculo_aduanal || grafo.calculo_aduanal || null;
    if (!grafo.metrics) grafo.metrics = {};
    if (grafo.metrics.score_auditoria === undefined && exp.score_auditoria !== undefined) {
      grafo.metrics.score_auditoria = exp.score_auditoria;
    }

    if ((!grafo.estructura_ordenada || grafo.estructura_ordenada.length === 0) && Array.isArray(detalle.documentos)) {
      grafo.estructura_ordenada = detalle.documentos.map((d, idx) => ({
        index: idx,
        archivo_original: d.nombre_original,
        ruta_interna_origen: d.ruta_interna || d.nombre_original,
        sha256: d.sha256 || 'N/A',
        extension: d.extension || '',
        peso_kb: d.peso_kb || 0,
        clase_documento: d.clase_ml,
        nombre_amigable: d.nombre_amigable || d.clase_ml,
        confianza_pct: d.confianza_pct || 100,
        carpeta_normativa: d.carpeta_normativa,
        nombre_estandarizado: d.nombre_estandarizado,
        ruta_destino_zip: `${d.carpeta_normativa}/${d.nombre_estandarizado}`,
        origen_contenido: d.tiene_binario ? 'BINARIO_ORIGINAL_SQLITE' : 'RESPALDO_TEXTO_CATALOGO'
      }));
    }

    aplicarCustomsGraphResponse(grafo);
    if (typeof window.markWorkflowStepCompleted === 'function') {
      window.markWorkflowStepCompleted('buzon', `SQLite #${dbId} · ${(grafo.estructura_ordenada || []).length} docs`);
    }
    if (typeof window.recordWorkflowAction === 'function') {
      window.recordWorkflowAction('buzon', `Cargó expediente #${dbId} desde SQLite`, `Pedimento ${exp.numero_pedimento || 'S/N'} · ${(grafo.estructura_ordenada || []).length} documentos`);
    }
    navigate('buzon');
    showToast(`✓ Expediente #${dbId} (${exp.numero_pedimento || 'S/N'}) restaurado desde SQLite.`, 'success');
  } catch (err) {
    showToast(`Error al abrir expediente #${dbId}: ${err.message}`, 'error');
  }
}

async function eliminarExpedienteDesdeSqlite(dbId) {
  try {
    await apiEliminarExpediente(dbId);
    showToast(`Expediente #${dbId} eliminado de SQLite.`, 'info');
    await checkBackendConnection();
    await refreshHistorialYBitacora();
  } catch (err) {
    showToast(`No se pudo eliminar: ${err.message}`, 'error');
  }
}

function renderHistorialExpedientesPanel(expResp) {
  const container = document.getElementById('sqlite-expedientes-panel');
  if (!container) return;

  const stats = expResp.estadisticas || {};
  const items = expResp.items || [];

  // Sincronizar las 4 tarjetas KPI superiores de #sec-movimientos con DatabaseStats reales
  const elDocs = document.getElementById('mov-stat-docs');
  const elExps = document.getElementById('mov-stat-exps');
  const elBlobs = document.getElementById('mov-stat-blobs');
  const elEvents = document.getElementById('mov-stat-events');
  if (elDocs) elDocs.textContent = String(stats.total_documentos ?? 0);
  if (elExps) elExps.textContent = String(stats.total_expedientes ?? 0);
  if (elBlobs) elBlobs.textContent = `${stats.total_archivos_binarios ?? 0}`;
  if (elEvents) elEvents.textContent = String(stats.total_eventos_bitacora ?? 0);

  container.innerHTML = `
    <div class="bg-white dark:bg-gray-800 rounded-3xl p-6 shadow-md border border-gray-200 dark:border-gray-700 mb-8">
      <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 mb-5 border-b border-gray-200 dark:border-gray-700">
        <div>
          <span class="text-xs font-mono font-bold uppercase text-sky-600 dark:text-sky-400">Persistencia Relacional SQLite + Bóveda BLOB</span>
          <h3 class="text-xl font-extrabold text-gray-900 dark:text-white">
            Historial de Expedientes Auditados (${expResp.total || 0})
          </h3>
          <p class="text-xs text-gray-500 dark:text-gray-400">
            Re-abre cualquier expediente sin volver a subir el .ZIP, o descarga sus archivos originales ordenados.
          </p>
        </div>

        <!-- Filtros conectados a GET /api/v1/expedientes -->
        <div class="flex flex-wrap items-center gap-2">
          <input type="text" id="filter-exp-q" value="${esc(BACKEND_STATE.filters.q)}" placeholder="Buscar pedimento, RFC o ZIP..."
                 oninput="applyExpedientesFilter()"
                 class="px-3 py-2 rounded-xl bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 text-xs">
          <select id="filter-exp-semaforo" onchange="applyExpedientesFilter()" class="px-3 py-2 rounded-xl bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 text-xs">
            <option value="">Todos los semáforos</option>
            <option value="APROBADO" ${BACKEND_STATE.filters.semaforo === 'APROBADO' ? 'selected' : ''}>🟢 APROBADO</option>
            <option value="OBSERVACIÓN" ${BACKEND_STATE.filters.semaforo === 'OBSERVACIÓN' ? 'selected' : ''}>🟡 OBSERVACIÓN</option>
            <option value="INCOMPLETO" ${BACKEND_STATE.filters.semaforo === 'INCOMPLETO' ? 'selected' : ''}>🔴 INCOMPLETO / RIESGO</option>
          </select>
          <select id="filter-exp-cve" onchange="applyExpedientesFilter()" class="px-3 py-2 rounded-xl bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 text-xs">
            <option value="">Todas las claves</option>
            <option value="A1" ${BACKEND_STATE.filters.cve_pedimento === 'A1' ? 'selected' : ''}>A1</option>
            <option value="IN" ${BACKEND_STATE.filters.cve_pedimento === 'IN' ? 'selected' : ''}>IN</option>
            <option value="RT" ${BACKEND_STATE.filters.cve_pedimento === 'RT' ? 'selected' : ''}>RT</option>
            <option value="V1" ${BACKEND_STATE.filters.cve_pedimento === 'V1' ? 'selected' : ''}>V1</option>
            <option value="R1" ${BACKEND_STATE.filters.cve_pedimento === 'R1' ? 'selected' : ''}>R1</option>
            <option value="AF" ${BACKEND_STATE.filters.cve_pedimento === 'AF' ? 'selected' : ''}>AF</option>
            <option value="F4" ${BACKEND_STATE.filters.cve_pedimento === 'F4' ? 'selected' : ''}>F4</option>
            <option value="BO" ${BACKEND_STATE.filters.cve_pedimento === 'BO' ? 'selected' : ''}>BO</option>
          </select>
          <button onclick="refreshHistorialYBitacora()" class="px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold" title="Refrescar historial SQLite">
            <i class="fa-solid fa-rotate"></i>
          </button>
          <button onclick="purgarExpedientesSqlite()" class="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold flex items-center gap-1.5" title="Borrar todos los expedientes guardados en SQLite">
            <i class="fa-solid fa-trash-can"></i>
            <span>Vaciar BD</span>
          </button>
        </div>
      </div>

      ${items.length === 0 ? `
        <div class="p-8 text-center text-gray-500 dark:text-gray-400 text-sm">
          Aún no hay expedientes registrados en SQLite con estos filtros. Sube una carpeta o paquete <code>.ZIP</code> en el Buzón de Ingesta para iniciar la auditoría.
        </div>
      ` : `
        <div class="overflow-x-auto">
          <table class="w-full text-xs text-left">
            <thead class="bg-gray-100 dark:bg-gray-900 text-gray-600 dark:text-gray-300 uppercase">
              <tr>
                <th class="py-3 px-4">ID</th>
                <th class="py-3 px-4">Pedimento / Clave</th>
                <th class="py-3 px-4">RFC Importador</th>
                <th class="py-3 px-4">Archivo / Lote</th>
                <th class="py-3 px-4">Score / Semáforo</th>
                <th class="py-3 px-4">Docs / Alertas</th>
                <th class="py-3 px-4 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-200 dark:divide-gray-700">
              ${items.map(item => {
    const sem = String(item.semaforo || '').toUpperCase();
    const badgeCls = sem.includes('APROBADO')
      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300'
      : sem.includes('OBSERV')
        ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300'
        : 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-300';

    return `
                  <tr class="hover:bg-gray-50 dark:hover:bg-gray-800/60">
                    <td class="py-3 px-4 font-mono font-bold text-sky-600 dark:text-sky-400">#${item.id}</td>
                    <td class="py-3 px-4 font-mono">
                      <strong>${esc(item.numero_pedimento)}</strong>
                      <span class="ml-1 px-1.5 py-0.5 rounded bg-gray-200 dark:bg-gray-700 text-[10px] font-bold">${esc(item.cve_pedimento || 'DESC')}</span>
                    </td>
                    <td class="py-3 px-4 font-mono">${esc(item.rfc_importador || 'SIN_RFC')}</td>
                    <td class="py-3 px-4 font-mono text-gray-600 dark:text-gray-300">${esc(item.zip_raiz)} <span class="text-gray-400">(${item.peso_total_kb} KB)</span></td>
                    <td class="py-3 px-4">
                      <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold ${badgeCls}">
                        ${esc(item.semaforo)} (${item.score_auditoria}/100)
                      </span>
                    </td>
                    <td class="py-3 px-4 font-mono">${item.total_documentos} docs · ${item.total_alertas} alertas</td>
                    <td class="py-3 px-4 text-right space-x-1.5">
                      <button onclick="recargarExpedienteDesdeSqlite(${item.id})" class="px-2.5 py-1 rounded-lg bg-sky-100 hover:bg-sky-200 dark:bg-sky-900/50 text-sky-700 dark:text-sky-300 font-bold">
                        Ver Grafo/Cálculo
                      </button>
                      <button onclick="apiDescargarZipOrdenado(${item.id})" class="px-2.5 py-1 rounded-lg bg-emerald-100 hover:bg-emerald-200 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 font-bold">
                        .ZIP
                      </button>
                      <button onclick="eliminarExpedienteDesdeSqlite(${item.id})" class="px-2 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 dark:bg-rose-900/50 text-rose-700 dark:text-rose-300 font-bold" title="Eliminar expediente">
                        <i class="fa-solid fa-trash"></i>
                      </button>
                    </td>
                  </tr>
                `;
  }).join('')}
            </tbody>
          </table>
        </div>
      `}
    </div>
  `;
}

function renderBitacoraSqlTable(bitResp) {
  const tbody = document.getElementById('movimientos-tbody');
  if (!tbody) return;
  if (!bitResp?.eventos || bitResp.eventos.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5" class="px-6 py-8 text-center text-xs text-gray-500 dark:text-gray-400">
          Sin eventos registrados aún en la bitácora SQLite. Sube una carpeta o archivo <code>.ZIP</code> para auditar.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = bitResp.eventos.map(ev => `
    <tr class="hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors">
      <td class="px-6 py-3.5 font-mono font-bold text-brand-600 dark:text-brand-400">#${ev.id}</td>
      <td class="px-6 py-3.5 text-xs font-mono text-gray-500 dark:text-gray-400">${esc(ev.timestamp)}</td>
      <td class="px-6 py-3.5 text-xs font-semibold text-gray-900 dark:text-white">${esc(ev.accion)}</td>
      <td class="px-6 py-3.5 text-xs font-mono text-gray-700 dark:text-gray-300">${esc(ev.modulo)} (${ev.duracion_ms ?? 0} ms · ${ev.ram_mb ?? 0} MB)</td>
      <td class="px-6 py-3.5">
        <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold ${ev.nivel === 'error' ? 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300' : ev.nivel === 'warn' ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'}">
          ${esc(ev.nivel.toUpperCase())}
        </span>
      </td>
    </tr>
  `).join('');
}

// ============================================================================
// 8. CATÁLOGO OFICIAL DE 23 CLASES DOCUMENTALES ML EN #sec-documentacion
// ============================================================================

async function cargarYRenderizarCatalogoClases() {
  const container = document.getElementById('backend-catalogo-clases-panel');
  if (!container) return;

  try {
    const cat = await apiFetchCatalogoClases();
    BACKEND_STATE.catalogo = cat;

    container.innerHTML = `
      <div class="bg-white dark:bg-gray-800 rounded-3xl p-6 shadow-md border border-gray-200 dark:border-gray-700 mb-10">
        <div class="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 mb-5 border-b border-gray-200 dark:border-gray-700">
          <div>
            <span class="text-xs font-mono font-bold uppercase text-sky-600 dark:text-sky-400">
              GET /api/v1/catalogo/clases · Modelo RandomForest (clasificador_aduanal.joblib)
            </span>
            <h3 class="text-xl font-extrabold text-gray-900 dark:text-white">
              Catálogo Oficial de ${cat.total_clases} Clases Documentales y ${cat.total_carpetas_normativas} Carpetas Normativas
            </h3>
          </div>
          <div class="flex flex-wrap gap-1.5">
            ${(cat.carpetas_normativas || []).map(c => `
              <span class="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-[11px] font-mono font-semibold text-amber-800 dark:text-amber-300">
                ${esc(c)}
              </span>
            `).join('')}
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          ${(cat.clases || []).map(item => `
            <div class="p-4 rounded-2xl bg-gray-50 dark:bg-gray-900/60 border border-gray-200 dark:border-gray-700 hover:border-sky-500 transition-all min-w-0">
              <div class="flex items-start justify-between gap-2 mb-1.5">
                <span class="px-2 py-0.5 rounded bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-300 font-mono font-bold text-[10px] shrink-0">
                  ${esc(item.codigo)}
                </span>
                <span class="text-[10px] font-mono text-amber-600 dark:text-amber-400 break-all text-right min-w-0 leading-snug" title="${esc(item.carpeta_normativa)}">
                  ${esc(item.carpeta_normativa)}
                </span>
              </div>
              <h4 class="text-sm font-bold text-gray-900 dark:text-white break-words">${esc(item.nombre_amigable)}</h4>
              <p class="text-xs text-gray-500 dark:text-gray-400 mt-1 break-words leading-relaxed">${esc(item.descripcion)}</p>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  } catch (err) {
    console.warn('No se pudo cargar catálogo de clases ML:', err.message);
  }
}

function renderAuditorValidacionesEnComparator(data) {
  const tbody = document.getElementById('comparator-table-body');
  if (!tbody) return;
  if (!BACKEND_STATE._defaultComparatorTbodyHtml) {
    BACKEND_STATE._defaultComparatorTbodyHtml = tbody.innerHTML;
  }

  const ctx = obtenerContextoMovimientoActivo();
  const calc = ctx ? ctx.calcScoped : data?.calculo_aduanal;
  if (!calc?.validaciones || calc.validaciones.length === 0) {
    if (BACKEND_STATE._defaultComparatorTbodyHtml) {
      tbody.innerHTML = BACKEND_STATE._defaultComparatorTbodyHtml;
    }
    if (typeof updateSatComparatorTable === 'function') updateSatComparatorTable();
    return;
  }

  const rows = calc.validaciones.map(v => `
    <tr>
      <td class="field-name-cell">${esc(v.nombre)}</td>
      <td><span class="val-tag font-mono">${esc(v.formula)}</span></td>
      <td><span class="val-tag font-mono">${Number(v.valorEsperado || 0).toLocaleString('es-MX', { minimumFractionDigits: 2 })} ${esc(v.moneda)}</span></td>
      <td><span class="val-tag font-mono">${Number(v.valorDeclarado || 0).toLocaleString('es-MX', { minimumFractionDigits: 2 })} ${esc(v.moneda)}</span></td>
      <td>
        <span class="status-badge ${v.cumple ? 'match' : 'mismatch'}">
          ${v.cumple ? '✓' : '✕'} ${esc(v.detalle)}
        </span>
      </td>
    </tr>
  `).join('');

  tbody.innerHTML = rows;
}

// ============================================================================
// 9. HOOKS SOBRE FUNCIONES EXISTENTES DEL PROTOTIPO
// ============================================================================

if (typeof window.renderItemsTable === 'function' && typeof window.renderMercanciasTable === 'undefined') {
  window.renderMercanciasTable = window.renderItemsTable;
}

document.addEventListener('DOMContentLoaded', async () => {
  if (typeof window.renderItemsTable === 'function' && typeof window.renderMercanciasTable === 'undefined') {
    window.renderMercanciasTable = window.renderItemsTable;
  }

  // Enviar archivos o carpetas subidas directamente al Backend FastAPI (con soporte Drag & Drop de carpetas)
  window.handleMasterFiles = async function (fileList) {
    if (!fileList || fileList.length === 0) return;
    await procesarArchivosEnBackendReal(fileList);
  };

  window.handleMasterDrop = async function (e) {
    e.preventDefault();
    e.stopPropagation();
    if (typeof handleDragLeave === 'function') handleDragLeave(e);
    const extracted = await extraerArchivosDeDataTransfer(e.dataTransfer);
    if (extracted && extracted.length > 0) {
      await procesarArchivosEnBackendReal(extracted);
    }
  };

  window.limpiarExpedienteActual = limpiarExpedienteActual;
  window.purgarExpedientesSqlite = purgarExpedientesSqlite;

  // Sincronizar módulos usando el expediente real auditado
  const originalDistribute = window.distributeExtractedData;
  window.distributeExtractedData = function () {
    if (BACKEND_STATE.currentGraph) {
      sincronizarModulosConBackend(BACKEND_STATE.currentGraph, true);
      return;
    }
    if (typeof originalDistribute === 'function') {
      originalDistribute();
    }
  };

  // Inicializar conexión con el backend
  const health = await checkBackendConnection();
  if (health) {
    await cargarYRenderizarCatalogoClases();
    await refreshHistorialYBitacora();
  }
});
