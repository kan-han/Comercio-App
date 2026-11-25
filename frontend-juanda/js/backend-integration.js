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
  selectedNodeId: null,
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

async function apiDescargarZipOrdenado(identificador) {
  if (!identificador) {
    showToast('Primero analiza o selecciona un expediente para exportar su .ZIP ordenado.', 'error');
    return;
  }
  showToast(`Generando paquete .ZIP ordenado anti-multas para expediente #${identificador}...`, 'info');
  const res = await fetch(
    `${API_BASE_URL}/expedientes/${encodeURIComponent(String(identificador))}/exportar-zip`
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
    throw new Error(err.detail || 'No se pudo exportar el paquete ZIP ordenado');
  }

  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match ? match[1] : `EXPEDIENTE_${identificador}_ORDENADO.zip`;

  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
  if (typeof window.recordWorkflowAction === 'function') {
    window.recordWorkflowAction('buzon', 'Descargó paquete .ZIP ordenado anti-multas', filename);
  }
  showToast(`✓ Paquete descargado: ${filename} (con archivos originales intactos + dictamen JSON + índice TXT)`, 'success');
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

function esArchivoSistemaOBasura(file, relPath = '') {
  const name = (file?.name || '').trim();
  const lower = name.toLowerCase();
  const pathLower = String(relPath || name).replace(/\\/g, '/').toLowerCase();
  if (!name || file.size === 0) return true;
  if (lower.startsWith('.') || lower.startsWith('._')) return true;
  if (OS_JUNK_BASENAMES.has(lower)) return true;
  if (pathLower.includes('__macosx/')) return true;
  return false;
}

function limpiarExpedienteActual(silent = false) {
  window._insideLimpiarExpediente = true;
  try {
    BACKEND_STATE.currentGraph = null;
    BACKEND_STATE.currentExpedienteId = null;
    BACKEND_STATE.expedienteMeta = null;
    BACKEND_STATE.fileEntries = [];
    if (BACKEND_STATE.viewerBlobUrl) {
      try {
        URL.revokeObjectURL(BACKEND_STATE.viewerBlobUrl);
      } catch (e) {}
      BACKEND_STATE.viewerBlobUrl = null;
    }
    BACKEND_STATE.selectedNodeId = null;

    const dash = document.getElementById('backend-analysis-dashboard');
    if (dash) {
      dash.innerHTML = '';
      dash.classList.add('hidden');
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

async function inspeccionarArchivosExpedienteLocal(files) {
  const meta = {
    fechaExpedicion: '',
    fechaFuente: '',
    folio505: '',
    moneda505: '',
    taxId505: '',
    proveedor505: '',
    m3: null,
    coveList: [],
    selectedIndex: 0,
    satCfdiByUuid: {},
    sourceLabel: ''
  };

  const entries = [];
  for (const f of files || []) {
    const rel = f._relativePath || f.webkitRelativePath || f.name;
    const lower = String(f.name || '').toLowerCase();
    if (lower.endsWith('.zip') && typeof JSZip !== 'undefined') {
      try {
        const zip = await JSZip.loadAsync(f);
        const zipNames = Object.keys(zip.files).sort();
        for (const zPath of zipNames) {
          const zObj = zip.files[zPath];
          if (zObj.dir) continue;
          const baseName = zPath.split('/').pop() || zPath;
          if (esArchivoSistemaOBasura({ name: baseName, size: 1 }, zPath)) continue;
          entries.push({
            name: baseName,
            relPath: zPath,
            getText: () => zObj.async('string'),
            getUint8: () => zObj.async('uint8array')
          });
        }
        continue;
      } catch (err) {
        console.warn('No se pudo inspeccionar ZIP localmente:', err);
      }
    }
    entries.push({
      name: f.name,
      relPath: rel,
      getText: () => f.text(),
      getUint8: async () => new Uint8Array(await f.arrayBuffer())
    });
  }

  // 1. Parsear todos los COVE_XML y CFDI_XML comerciales (excluyendo cuenta de gastos -CG-)
  const coveXmlList = [];
  const cfdiList = [];
  let xmlFallbackFecha = '';

  for (const e of entries) {
    const lower = e.name.toLowerCase();
    if (!lower.endsWith('.xml')) continue;
    const txt = await e.getText().catch(() => '');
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
          coveXmlList.push(cRec);
        });
        continue;
      }
    }

    if (typeof parseCfdiToCoveRecord === 'function') {
      const cfdiRes = parseCfdiToCoveRecord(txt);
      if (cfdiRes && cfdiRes.cove) {
        cfdiRes.cove._sourceLabel = `CFDI XML (${e.name})`;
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
    if (!isM3Candidate) continue;
    const txt = await e.getText().catch(() => '');
    if (!txt) continue;
    const m3Info = extraerMetadatosDeTextoM3(txt);
    if (m3Info.esM3) {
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

  // 3. Consolidar coveList completa del expediente
  if (coveXmlList.length > 0) {
    meta.sourceLabel = `XML COVE oficial (${coveXmlList.length})`;
    meta.coveList = coveXmlList.map((cRec, idx) => {
      const key = String(cRec.numeroFacturaOriginal || '').toUpperCase();
      const matchedCfdi = cfdiList.find(
        x => String(x.satCfdi?.uuid || '').toUpperCase() === key || String(x.serieFolio || '').toUpperCase() === key
      );
      if (!cRec.tipoCambio) {
        const tc = Number(matchedCfdi?.cove?.tipoCambio || mergedM3?.tipoCambio || 0);
        if (tc > 0) cRec.tipoCambio = tc;
      }
      if (!cRec.fechaExpedicion && mergedM3) {
        cRec.fechaExpedicion = mergedM3.fecha505 || mergedM3.fecha506 || '';
      }
      const tcNum = Number(cRec.tipoCambio) || 0;
      (cRec.mercancias || []).forEach(m => {
        if (!m.valorDolares && m.valorTotal) {
          if (cRec.tipoMoneda === 'USD') m.valorDolares = Number(m.valorTotal).toFixed(4);
          else if (tcNum > 0) m.valorDolares = (Number(m.valorTotal) / tcNum).toFixed(4);
        }
      });
      cRec._satCfdi = matchedCfdi?.satCfdi || null;
      cRec._coveFolio = mergedM3?.facturas505?.[idx]?.folio || '';
      return cRec;
    });
  } else if (cfdiList.length > 0) {
    meta.sourceLabel = `CFDI XML + SAAI M3 (${cfdiList.length})`;
    const used505 = new Set();
    meta.coveList = cfdiList.map((cfdiRes, idx) => {
      const cRec = JSON.parse(JSON.stringify(cfdiRes.cove));
      cRec._satCfdi = cfdiRes.satCfdi || null;
      if (mergedM3 && mergedM3.facturas505.length > 0) {
        const totUsd = (cRec.mercancias || []).reduce((acc, m) => acc + (Number(m.valorDolares || m.valorTotal) || 0), 0);
        const foundIdx = mergedM3.facturas505.findIndex(
          (f, fIdx) => !used505.has(fIdx) && Math.abs((Number(f.valorDolares) || 0) - totUsd) < 0.05
        );
        const chosenIdx = foundIdx >= 0 ? foundIdx : (mergedM3.facturas505[idx] ? idx : 0);
        used505.add(chosenIdx);
        const facMatch = mergedM3.facturas505[chosenIdx];
        _enriquecerCoveConM3(cRec, mergedM3, facMatch);
        cRec._coveFolio = facMatch?.folio || '';
      }
      return cRec;
    });
  } else if (mergedM3 && mergedM3.facturas505.length > 0) {
    meta.sourceLabel = `SAAI M3 Reg. 505 (${mergedM3.facturas505.length})`;
    meta.coveList = mergedM3.facturas505.map((fac, idx) => {
      const blank = typeof _createBlankCoveRecord === 'function' ? _createBlankCoveRecord() : {
        tipoOperacion: mergedM3.tipoOperacion || 'TOCE.IMP',
        tipoFigura: mergedM3.tipoOperacion === 'TOCE.EXP' ? '4' : '1',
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
      blank.tipoOperacion = mergedM3.tipoOperacion || 'TOCE.IMP';
      blank.tipoFigura = blank.tipoOperacion === 'TOCE.EXP' ? '4' : '1';
      blank.numeroFacturaOriginal = fac.folio || (mergedM3.pedimento ? `PED-${mergedM3.pedimento}` : '');
      blank.fechaExpedicion = fac.fecha || mergedM3.fecha506 || '';
      blank.tipoMoneda = fac.moneda || 'USD';
      blank.tipoCambio = mergedM3.tipoCambio > 0 ? mergedM3.tipoCambio : '';
      blank.patenteAduanal = mergedM3.patente ? [mergedM3.patente] : [];
      blank._coveFolio = fac.folio || '';
      blank._sourceLabel = `SAAI M3 (${fac.folio || idx + 1})`;
      _enriquecerCoveConM3(blank, mergedM3, fac);

      if (mergedM3.facturas505.length === 1 && mergedM3.partidas551.length > 0) {
        blank.mercancias = mergedM3.partidas551.map(pt => {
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
          descripcionGenerica: mergedM3.partidas551[0]?.descripcion || `OPERACION ${mergedM3.cvePedimento || 'ADUANAL'} (${fac.folio || ''})`.trim(),
          claveUnidadMedida: mergedM3.partidas551[0]?.unidad || '06',
          tipoMoneda: blank.tipoMoneda || 'USD',
          cantidad: '1',
          valorUnitario: Number(valTot).toFixed(6),
          valorTotal: Number(valTot).toFixed(6),
          valorDolares: Number(fac.valorDolares || valTot).toFixed(4),
          descripcionesEspecificas: []
        }];
      }
      return blank;
    });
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
      .filter(e => e.name.toLowerCase().endsWith('.pdf'))
      .sort((a, b) => {
        const score = n => (/factura|invoice|cove|pedimento/i.test(n) ? 0 : 1);
        return score(a.name) - score(b.name);
      });
    for (const e of pdfEntries) {
      const u8 = await e.getUint8().catch(() => null);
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

function buscarEntradaBinariaDocumento(doc, entriesList) {
  const list = Array.isArray(entriesList) ? entriesList : (BACKEND_STATE.fileEntries || []);
  if (!doc || list.length === 0) return null;

  const targetPaths = [doc.ruta_destino_zip, doc.ruta_interna_origen].map(_normPathLower).filter(Boolean);
  const targetNames = [doc.archivo_original, doc.nombre_estandarizado].map(_basenameLower).filter(Boolean);

  for (const tp of targetPaths) {
    const exact = list.find(e => _normPathLower(e.relPath || e.name) === tp);
    if (exact) return exact;
  }
  for (const tp of targetPaths) {
    const suffix = list.find(e => _normPathLower(e.relPath || e.name).endsWith('/' + tp));
    if (suffix) return suffix;
  }
  for (const tn of targetNames) {
    const baseExact = list.find(e => _basenameLower(e.name) === tn || _basenameLower(e.relPath) === tn);
    if (baseExact) return baseExact;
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
  const zip = await JSZip.loadAsync(buf);
  const unpacked = [];
  zip.forEach((relPath, zipEntry) => {
    if (zipEntry.dir) return;
    const base = relPath.split('/').pop() || relPath;
    if (esArchivoSistemaOBasura({ size: 1 }, relPath)) return;
    unpacked.push({
      name: base,
      relPath,
      getText: () => zipEntry.async('string'),
      getUint8: () => zipEntry.async('uint8array')
    });
  });
  BACKEND_STATE.fileEntries = unpacked;
  if (BACKEND_STATE.expedienteMeta) {
    BACKEND_STATE.expedienteMeta.fileEntries = unpacked;
  }
  return unpacked;
}

async function abrirArchivoExpediente(docIndex) {
  const estructura = BACKEND_STATE.currentGraph?.estructura_ordenada || [];
  const idx = Number(docIndex);
  const doc = Number.isInteger(idx) && idx >= 0 && idx < estructura.length ? estructura[idx] : null;
  if (!doc) {
    if (typeof showToast === 'function') showToast('No se encontró la referencia del archivo seleccionado.', 'error');
    return;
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

  const u8 = await entry.getUint8();
  const filename = doc.archivo_original || entry.name || 'archivo';
  const mime = detectarMimeArchivo(filename);
  const blob = new Blob([u8], { type: mime });

  if (BACKEND_STATE.viewerBlobUrl) {
    try {
      URL.revokeObjectURL(BACKEND_STATE.viewerBlobUrl);
    } catch (e) {}
  }
  const url = URL.createObjectURL(blob);
  BACKEND_STATE.viewerBlobUrl = url;

  const modal = document.getElementById('file-viewer-modal');
  const titleEl = document.getElementById('fv-title');
  const metaEl = document.getElementById('fv-meta');
  const openTabEl = document.getElementById('fv-open-tab');
  const downloadEl = document.getElementById('fv-download-link');
  const bodyEl = document.getElementById('fv-body');

  if (titleEl) titleEl.textContent = filename;
  if (metaEl) {
    metaEl.textContent = `${doc.nombre_amigable || doc.clase_documento || ''} · ${doc.carpeta_normativa || ''} · ${Number(doc.peso_kb || (u8.length / 1024)).toFixed(2)} KB`;
  }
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
    } else if (mime.startsWith('text/') || mime === 'application/xml;charset=utf-8' || mime.startsWith('application/json')) {
      let decoded = '';
      try {
        decoded = new TextDecoder('utf-8').decode(u8);
      } catch (e) {
        decoded = Array.from(u8).map(b => String.fromCharCode(b)).join('');
      }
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
            Este formato (${esc(doc.extension || mime)}) no se previsualiza directamente en el navegador. Descárgalo para abrirlo con tu aplicación local (por ejemplo Excel).
          </p>
          <a href="${url}" download="${esc(filename)}" class="px-5 py-2.5 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-bold shadow-md inline-flex items-center gap-2">
            <i class="fa-solid fa-download"></i>
            <span>Descargar ${esc(filename)}</span>
          </a>
        </div>
      `;
    }
  }

  if (modal) {
    modal.classList.remove('hidden');
  }
  if (typeof window.recordWorkflowAction === 'function') {
    window.recordWorkflowAction('buzon', `Abrió archivo: ${filename}`, `${doc.carpeta_normativa || ''} · ${Number(doc.peso_kb || (u8.length / 1024)).toFixed(1)} KB`);
  }
}

function cerrarVisorArchivoExpediente() {
  const modal = document.getElementById('file-viewer-modal');
  const bodyEl = document.getElementById('fv-body');
  if (modal) modal.classList.add('hidden');
  if (bodyEl) bodyEl.innerHTML = '';
  if (BACKEND_STATE.viewerBlobUrl) {
    try {
      URL.revokeObjectURL(BACKEND_STATE.viewerBlobUrl);
    } catch (e) {}
    BACKEND_STATE.viewerBlobUrl = null;
  }
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const modal = document.getElementById('file-viewer-modal');
    if (modal && !modal.classList.contains('hidden')) {
      cerrarVisorArchivoExpediente();
    }
  }
});

window.detectarMimeArchivo = detectarMimeArchivo;
window.buscarEntradaBinariaDocumento = buscarEntradaBinariaDocumento;
window.abrirArchivoExpediente = abrirArchivoExpediente;
window.cerrarVisorArchivoExpediente = cerrarVisorArchivoExpediente;

function renderSelectorCovesExpediente() {
  const bar = document.getElementById('cove-expediente-selector-bar');
  const select = document.getElementById('cove-expediente-select');
  const countEl = document.getElementById('cove-expediente-count');
  const sourceEl = document.getElementById('cove-expediente-source');
  const meta = BACKEND_STATE.expedienteMeta;
  const list = meta?.coveList || [];

  if (!bar || !select) return;
  if (list.length === 0) {
    bar.classList.add('hidden');
    select.innerHTML = '';
    if (countEl) countEl.textContent = '0';
    if (sourceEl) sourceEl.textContent = '';
    return;
  }

  bar.classList.remove('hidden');
  if (countEl) countEl.textContent = String(list.length);
  if (sourceEl) sourceEl.textContent = meta.sourceLabel ? `· ${meta.sourceLabel}` : '';

  select.innerHTML = list.map((cRec, idx) => {
    const totalUsd = (cRec.mercancias || []).reduce((acc, m) => acc + (Number(m.valorDolares || m.valorTotal) || 0), 0);
    const labelFactura = cRec._coveFolio || cRec.numeroFacturaOriginal || `COVE #${idx + 1}`;
    const shortId = labelFactura.length > 22 ? `${labelFactura.slice(0, 12)}...${labelFactura.slice(-6)}` : labelFactura;
    const mon = cRec.tipoMoneda || 'USD';
    const usdTxt = totalUsd > 0 ? ` · ${mon} ${totalUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '';
    const dateTxt = cRec.fechaExpedicion ? ` · ${cRec.fechaExpedicion}` : '';
    return `<option value="${idx}" ${idx === (meta.selectedIndex || 0) ? 'selected' : ''}>#${idx + 1} · ${esc(shortId)}${esc(usdTxt)}${esc(dateTxt)}</option>`;
  }).join('');
}

function seleccionarCoveDeExpediente(indexRaw) {
  const meta = BACKEND_STATE.expedienteMeta;
  const list = meta?.coveList || [];
  const idx = Number(indexRaw);
  if (!Number.isInteger(idx) || idx < 0 || idx >= list.length) return;

  meta.selectedIndex = idx;
  const chosen = JSON.parse(JSON.stringify(list[idx]));
  const satMatch = chosen._satCfdi || meta.satCfdiByUuid?.[String(chosen.numeroFacturaOriginal || '').toUpperCase()] || null;
  delete chosen._satCfdi;
  delete chosen._coveFolio;
  const sourceLbl = chosen._sourceLabel || meta.fechaFuente || meta.sourceLabel || '';
  delete chosen._sourceLabel;

  if (typeof APP_STATE !== 'undefined') {
    APP_STATE.cove = chosen;
    if (APP_STATE.satValidation && satMatch) {
      APP_STATE.satValidation.cfdi = satMatch;
    }
  }

  const elFechaSrc = document.getElementById('cove-fecha-source');
  if (elFechaSrc) elFechaSrc.textContent = chosen.fechaExpedicion && sourceLbl ? `(${sourceLbl})` : '';

  if (typeof populateFormInputs === 'function') populateFormInputs();
  if (typeof updateSatKpiCards === 'function') updateSatKpiCards();
  if (typeof updateSatComparatorTable === 'function') updateSatComparatorTable();

  const sel = document.getElementById('cove-expediente-select');
  if (sel && String(sel.value) !== String(idx)) sel.value = String(idx);
}
window.seleccionarCoveDeExpediente = seleccionarCoveDeExpediente;

async function procesarArchivosEnBackendReal(fileListOrArray) {
  const rawFiles = Array.from(fileListOrArray || []);
  const files = rawFiles.filter((f) => !esArchivoSistemaOBasura(f, f._relativePath || f.webkitRelativePath || f.name));
  if (files.length === 0) {
    showToast('No se encontraron archivos aduanales válidos en la carpeta o selección (solo ocultos o vacíos).', 'error');
    return;
  }

  limpiarExpedienteActual(true);

  const spinner = document.getElementById('master-processing-spinner');
  const statusTxt = document.getElementById('master-processing-status');
  if (spinner) spinner.classList.remove('hidden');
  if (statusTxt) {
    statusTxt.textContent = `Empaquetando y analizando ${files.length} archivo(s) reales en POST /api/v1/expedientes/analizar...`;
  }

  try {
    // Inspeccionar localmente XMLs, SAAI M3, PDFs y archivos dentro de ZIP para obtener fecha y metadatos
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
    if (typeof window.markWorkflowStepCompleted === 'function') {
      window.markWorkflowStepCompleted('buzon', `${docsLen} docs · Ped. ${pedNum}`);
    }
    if (typeof window.recordWorkflowAction === 'function') {
      window.recordWorkflowAction('buzon', 'Procesó y clasificó expediente con IA', `Expediente #${graphResponse.expediente_db_id || graphResponse.batchId} · ${docsLen} documentos · Pedimento ${pedNum}`);
    }
    showToast(
      `✓ Carpeta/Expediente #${graphResponse.expediente_db_id || graphResponse.batchId} auditado (${graphResponse.nodes?.length || 0} nodos, ${docsLen} documentos clasificados).`,
      'success'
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

function sincronizarModulosConBackend(data, notify = false) {
  if (!data) return;

  const setIfPositive = (id, val) => {
    const el = document.getElementById(id);
    if (!el) return;
    const num = Number(val);
    el.value = num > 0 ? String(num) : '';
  };

  const calc = data.calculo_aduanal || null;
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
  if (APP_STATE?.cove) {
    if (Array.isArray(expMeta.coveList) && expMeta.coveList.length > 0) {
      renderSelectorCovesExpediente();
      seleccionarCoveDeExpediente(expMeta.selectedIndex || 0);
    } else {
      renderSelectorCovesExpediente();
      if (calc) {
        APP_STATE.cove.tipoCambio = Number(calc.tipoCambio) > 0 ? Number(calc.tipoCambio) : '';
        if (!APP_STATE.cove.tipoMoneda && Array.isArray(calc.monedasDetectadas) && calc.monedasDetectadas.length > 0) {
          APP_STATE.cove.tipoMoneda = calc.monedasDetectadas[0];
        }
        APP_STATE.cove.tipoOperacion = calc.tipoOperacion === 'EXPORTACION_RETORNO' ? 'TOCE.EXP' : 'TOCE.IMP';
        APP_STATE.cove.tipoFigura = APP_STATE.cove.tipoOperacion === 'TOCE.EXP' ? '4' : '1';
      }

      // Resolver fecha real del expediente con prioridad estricta (XML -> M3/PDF/archivo -> grafo -> registro SQLite)
      let fechaFinal = normalizarFechaIso(APP_STATE.cove.fechaExpedicion);
      let fechaFuente = fechaFinal ? 'XML COVE / CFDI' : '';

      if (!fechaFinal && expMeta.fechaExpedicion) {
        fechaFinal = normalizarFechaIso(expMeta.fechaExpedicion);
        fechaFuente = expMeta.fechaFuente || 'Expediente';
      }

      if (!fechaFinal) {
        const candidates = [data.batchName];
        (data.estructura_ordenada || []).forEach(doc => {
          candidates.push(doc.archivo_original, doc.ruta_interna_origen);
        });
        (data.nodes || []).forEach(n => {
          candidates.push(n.folio);
          if (n.attributes) {
            Object.values(n.attributes).forEach(v => candidates.push(v));
          }
          (n.summaryMetrics || []).forEach(m => candidates.push(m.value));
        });
        for (const cand of candidates) {
          const norm = extraerFechaDeTexto(cand) || extraerFechaDeNombreArchivo(cand);
          if (norm) {
            fechaFinal = norm;
            fechaFuente = 'Metadatos del grafo';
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
      if (id.rfc && id.rfc !== 'SIN_RFC' && id.rfc !== 'DESC') {
        if (isExpo) {
          if (!APP_STATE.cove.emisor.identificacion) {
            APP_STATE.cove.emisor.tipoIdentificador = '1';
            APP_STATE.cove.emisor.identificacion = id.rfc;
          }
        } else if (!APP_STATE.cove.destinatario.identificacion) {
          APP_STATE.cove.destinatario.tipoIdentificador = '1';
          APP_STATE.cove.destinatario.identificacion = id.rfc;
        }
      }
      if (id.patente && id.patente !== 'DESC' && (!APP_STATE.cove.patenteAduanal || APP_STATE.cove.patenteAduanal.length === 0)) {
        APP_STATE.cove.patenteAduanal = [id.patente];
      }
      if (!APP_STATE.cove.numeroFacturaOriginal && id.numero_pedimento && id.numero_pedimento !== 'SIN_PEDIMENTO') {
        APP_STATE.cove.numeroFacturaOriginal = `PED-${id.numero_pedimento}`;
      }
      const valUsd = Number(calc?.valorFacturasUsd || calc?.valorPartidasUsd || 0);
      if ((!APP_STATE.cove.mercancias || APP_STATE.cove.mercancias.length === 0) && valUsd > 0) {
        const mon = APP_STATE.cove.tipoMoneda || 'USD';
        if (!APP_STATE.cove.tipoMoneda) APP_STATE.cove.tipoMoneda = mon;
        APP_STATE.cove.mercancias = [{
          descripcionGenerica: `OPERACION ${id.cve_pedimento || 'ADUANAL'} · PEDIMENTO ${id.numero_pedimento || ''}`.trim(),
          claveUnidadMedida: '06',
          tipoMoneda: mon,
          cantidad: '1',
          valorUnitario: valUsd.toFixed(6),
          valorTotal: valUsd.toFixed(6),
          valorDolares: valUsd.toFixed(4),
          descripcionesEspecificas: []
        }];
      }
      if (typeof populateFormInputs === 'function') populateFormInputs();
      if (typeof renderItemsTable === 'function') renderItemsTable();
      if (typeof updateLiveSummary === 'function') updateLiveSummary();
      if (typeof updateSatKpiCards === 'function') updateSatKpiCards();
      if (typeof updateSatComparatorTable === 'function') updateSatComparatorTable();
    }
  }

  // Actualizar métricas reales de COVE, eDoc y Linaje (dejando '—' donde no haya cantidad)
  const score = extraerScoreAuditoria(data);
  const elOcrPct = document.getElementById('summary-ocr-pct');
  const elOcrDet = document.getElementById('summary-ocr-detail');
  if (elOcrPct) elOcrPct.textContent = score !== null ? `${score}%` : '—';
  if (elOcrDet) elOcrDet.textContent = score !== null ? `${(data.estructura_ordenada || []).length} archivo(s) auditados` : 'Sin documento cargado';

  const elMulta = document.getElementById('summary-multa-riesgo');
  const elMultaDet = document.getElementById('summary-multa-detail');
  const multa = Number(calc?.exposicionMultasMxn || 0);
  if (elMulta) elMulta.textContent = multa > 0 ? fmtMoney(multa, 'MXN') : (calc ? '$0.00 MXN' : '—');
  if (elMultaDet) elMultaDet.textContent = multa > 0 ? 'Discrepancia por corregir' : (calc ? 'Sin exposición detectada' : 'Sin documento cargado');

  const elUsdSt = document.getElementById('summary-usd-status');
  if (elUsdSt) elUsdSt.textContent = calc?.estadoAritmetico || 'Expediente cargado';

  const elEdocRfc = document.getElementById('edoc-rfc-firmante');
  if (elEdocRfc) elEdocRfc.value = (id.rfc && id.rfc !== 'SIN_RFC' && id.rfc !== 'DESC') ? id.rfc : '';

  const elLin1 = document.getElementById('lineage-step1-meta');
  const elLin2 = document.getElementById('lineage-step2-meta');
  const elLin3 = document.getElementById('lineage-step3-meta');
  const valUsdMeta = Number(calc?.valorFacturasUsd || calc?.valorPartidasUsd || 0);
  if (elLin1) elLin1.textContent = APP_STATE?.cove?.numeroFacturaOriginal || data.batchName || '—';
  if (elLin2) elLin2.textContent = valUsdMeta > 0 ? `${calc?.totalPartidas551 || 1} Partida(s) · USD ${valUsdMeta.toLocaleString('en-US', { minimumFractionDigits: 2 })}` : '—';
  if (elLin3) elLin3.textContent = (id.numero_pedimento && id.numero_pedimento !== 'SIN_PEDIMENTO')
    ? `Ped. ${id.numero_pedimento} · Pat. ${id.patente || '—'} · Ad. ${id.aduana || '—'}`
    : '—';

  if (notify) {
    showToast('⚡ Datos reales del expediente auditado sincronizados en COVE, Auditoría, MVE E2 y Grafo.', 'success');
  }
}

function renderDocumentosClasificadosEnBuzon(data) {
  const estructura = data.estructura_ordenada || [];
  const nodes = data.nodes || [];
  const phantomNodes = nodes.filter(n => n.format === 'FALTANTE' || n.status === 'danger');

  // Actualizar bloque de reporte ZIP/lote si existen archivos procesados
  const zipReport = document.getElementById('zip-extraction-report');
  const zipFilename = document.getElementById('zip-report-filename');
  const zipCount = document.getElementById('zip-report-count');
  const zipSize = document.getElementById('zip-report-size');
  const zipList = document.getElementById('zip-extracted-files-list');

  if (zipReport && estructura.length > 0) {
    const totalKb = estructura.reduce((acc, d) => acc + (Number(d.peso_kb) || 0), 0);
    if (zipFilename) zipFilename.textContent = data.batchName || `Expediente #${data.expediente_db_id || ''}`;
    if (zipCount) zipCount.textContent = String(estructura.length);
    if (zipSize) zipSize.textContent = `${totalKb.toFixed(1)} KB`;
    if (zipList) {
      zipList.innerHTML = estructura.map((doc, idx) => `
        <div class="flex flex-col sm:flex-row sm:items-center justify-between p-3.5 rounded-xl bg-white dark:bg-gray-800/80 border border-amber-200/60 dark:border-amber-800/40 gap-3 min-w-0">
          <div class="flex items-start gap-3 min-w-0 flex-1">
            <div class="w-8 h-8 rounded-lg bg-sky-50 dark:bg-sky-900/30 text-sky-600 dark:text-sky-400 flex items-center justify-center text-sm shrink-0 mt-0.5">
              <i class="fa-solid fa-file-lines"></i>
            </div>
            <div class="min-w-0 flex-1">
              <span class="text-xs font-bold text-gray-900 dark:text-white break-all leading-snug font-mono block">${esc(doc.ruta_interna_origen || doc.archivo_original)}</span>
              <span class="text-[11px] text-gray-500 dark:text-gray-400 font-medium break-words leading-snug block mt-0.5">${esc(doc.nombre_amigable)} (${esc(doc.clase_documento)})</span>
            </div>
          </div>
          <div class="flex items-center flex-wrap gap-2 shrink-0 max-w-full text-xs">
            <span class="text-gray-400 font-mono text-[11px] whitespace-nowrap">${Number(doc.peso_kb || 0).toFixed(1)} KB</span>
            <span class="px-2 py-0.5 rounded text-[10px] font-semibold bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300 border border-sky-200 dark:border-sky-800 font-mono break-all">
              ${esc(doc.carpeta_normativa)}
            </span>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 whitespace-nowrap">
              ${Number(doc.confianza_pct || 100).toFixed(1)}%
            </span>
            <button type="button" onclick="abrirArchivoExpediente(${idx})" class="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap">
              <i class="fa-solid fa-eye"></i>
              <span>Abrir</span>
            </button>
          </div>
        </div>
      `).join('');
    }
    zipReport.classList.remove('hidden');
  }

  const stagingPanel = document.getElementById('staging-pipeline-panel');
  if (stagingPanel && (estructura.length > 0 || phantomNodes.length > 0)) {
    stagingPanel.classList.remove('hidden');
  }

  // Reemplazar tarjetas estáticas en #separated-docs-grid con los documentos reales y omisiones
  const grid = document.getElementById('separated-docs-grid');
  if (!grid || (estructura.length === 0 && phantomNodes.length === 0)) return;

  const docCards = estructura.map((doc, idx) => {
    const nodeMatch = nodes[doc.index] || null;
    const alertsCount = nodeMatch?.audit?.alertas?.length || 0;
    const isWarn = nodeMatch?.status === 'warn' || alertsCount > 0;
    const borderCol = isWarn ? 'border-amber-300 dark:border-amber-700 bg-amber-50/40 dark:bg-amber-950/20' : 'border-sky-200 dark:border-sky-800/60 bg-sky-50/40 dark:bg-sky-950/20';

    return `
      <div class="p-5 rounded-2xl border ${borderCol} hover:shadow-md transition-all flex flex-col justify-between min-w-0 overflow-hidden">
        <div class="min-w-0">
          <div class="flex items-start justify-between gap-2.5 mb-3">
            <div class="min-w-0 flex-1">
              <h4 class="text-sm font-bold text-gray-900 dark:text-white break-words leading-snug">${esc(doc.nombre_amigable)}</h4>
              <span class="text-[11px] font-mono text-gray-500 dark:text-gray-400 break-all leading-snug block mt-1" title="${esc(doc.archivo_original)}">${esc(doc.archivo_original)}</span>
            </div>
            <span class="text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap ${isWarn ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'}">
              ${Number(doc.confianza_pct || 100).toFixed(1)}% ML
            </span>
          </div>
          <div class="space-y-2 text-xs text-gray-600 dark:text-gray-300 pt-2.5 border-t border-gray-200/70 dark:border-gray-700/60">
            <div class="flex items-start justify-between gap-3"><span class="text-gray-400 shrink-0">Clase:</span> <strong class="font-mono text-[11px] text-right break-all leading-snug min-w-0">${esc(doc.clase_documento)}</strong></div>
            <div class="flex items-start justify-between gap-3"><span class="text-gray-400 shrink-0">Carpeta ZIP:</span> <strong class="font-mono text-[11px] text-right break-all leading-snug min-w-0">${esc(doc.carpeta_normativa)}</strong></div>
            <div class="flex items-start justify-between gap-3"><span class="text-gray-400 shrink-0">Nombre Std:</span> <strong class="font-mono text-[11px] text-right break-all leading-snug min-w-0">${esc(doc.nombre_estandarizado)}</strong></div>
            <div class="flex items-start justify-between gap-3"><span class="text-gray-400 shrink-0">Tamaño:</span> <strong class="text-right whitespace-nowrap">${Number(doc.peso_kb || 0).toFixed(2)} KB</strong></div>
          </div>
        </div>
        <div class="mt-4 pt-3 border-t border-gray-200/70 dark:border-gray-700/60">
          <div class="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono">
            <span class="text-gray-500 break-all">SHA-256: ${esc((doc.sha256 || '').slice(0, 12))}...</span>
            <span class="shrink-0 ${isWarn ? 'text-amber-600 font-bold' : 'text-emerald-600 font-bold'}">${isWarn ? `${alertsCount} alerta(s)` : 'Validado'}</span>
          </div>
          <button type="button" onclick="abrirArchivoExpediente(${idx})" class="mt-3 w-full py-2 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer">
            <i class="fa-solid fa-eye"></i>
            <span>Abrir archivo</span>
          </button>
        </div>
      </div>
    `;
  });

  const phantomCards = phantomNodes.map(n => `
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
  `);

  grid.innerHTML = [...docCards, ...phantomCards].join('');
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

  const scoreVal = extraerScoreAuditoria(data);
  const dangerNodes = nodes.filter(n => n.status === 'danger' || n.format === 'FALTANTE');
  const warnNodes = nodes.filter(n => n.status === 'warn');
  const isExpo = calc?.tipoOperacion === 'EXPORTACION_RETORNO';

  container.classList.remove('hidden');
  container.innerHTML = `
    <div class="mt-10 space-y-8">
      <!-- 1. CABECERA DE IDENTIDAD ADUANAL Y ACCIÓN ANTI-MULTAS (.ZIP) -->
      <div class="p-6 sm:p-8 rounded-3xl bg-gradient-to-r from-slate-900 via-sky-950 to-indigo-950 text-white shadow-xl border border-sky-500/30">
        <div class="flex flex-col xl:flex-row xl:items-center justify-between gap-6">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2 mb-2">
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
              Pedimento: <span class="font-mono text-sky-400">${esc(id.numero_pedimento || 'SIN_PEDIMENTO')}</span>
              · Clave: <span class="font-mono text-amber-300">${esc(id.cve_pedimento || calc?.cvePedimento || 'DESC')}</span>
              · RFC: <span class="font-mono text-emerald-300 break-all">${esc(id.rfc || 'SIN_RFC')}</span>
            </h3>
            <p class="text-xs sm:text-sm text-gray-300 mt-1.5 break-words leading-relaxed">
              Patente: <strong class="font-mono">${esc(id.patente || '----')}</strong> ·
              Aduana: <strong class="font-mono">${esc(id.aduana || '---')}</strong> ·
              Lote: <strong class="font-mono break-all">${esc(data.batchName)}</strong> ·
              Nodos: <strong>${nodes.length}</strong> (${dangerNodes.length} alertas críticas / nodos fantasma, ${warnNodes.length} advertencias)
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-3 shrink-0">
            <button onclick="apiDescargarZipOrdenado('${esc(dbId)}')" class="px-5 py-3.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white font-extrabold text-xs sm:text-sm shadow-lg shadow-emerald-500/30 flex items-center gap-2 transition-all transform hover:-translate-y-0.5">
              <i class="fa-solid fa-file-zipper text-base"></i>
              <span>Descargar .ZIP Ordenado Anti-Multas</span>
            </button>
            <button onclick="navigate('lineage')" class="px-4 py-3.5 rounded-2xl bg-white/10 hover:bg-white/20 border border-white/20 text-white font-bold text-xs sm:text-sm flex items-center gap-2 transition-all">
              <i class="fa-solid fa-diagram-project text-sky-400"></i>
              <span>Ver Grafo 4 Columnas</span>
            </button>
          </div>
        </div>
      </div>

      <!-- 2. LIQUIDACIÓN Y CÁLCULO ADUANAL (CustomsArithmeticSummary) -->
      ${calc ? renderCalculoAduanalCard(calc) : ''}

      <!-- 3. VISTA PREVIA DE ESTRUCTURA ORDENADA DEL .ZIP (5 CARPETAS NORMATIVAS) -->
      ${renderEstructuraOrdenadaCard(estructura, dbId)}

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
    <div class="p-7 sm:p-8 rounded-3xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-lg space-y-7">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-gray-200 dark:border-gray-700">
        <div>
          <div class="flex items-center gap-2">
            <i class="fa-solid fa-calculator text-sky-500 text-lg"></i>
            <h4 class="text-lg font-extrabold text-gray-900 dark:text-white">
              Conciliación Aritmética y Liquidación Aduanal (${isExpo ? 'Exportación / Retorno' : 'Importación Art. 65 LA'})
            </h4>
          </div>
          <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
            Fuente de cálculo: <strong class="font-mono">${esc(calc.fuenteDatos)}</strong> ·
            Tipo de Cambio: <strong class="font-mono">${Number(calc.tipoCambio) > 0 ? `$${Number(calc.tipoCambio).toFixed(4)} MXN/USD` : '—'}</strong> ·
            Incoterms: <strong class="font-mono">${esc((calc.incotermsDetectados || []).join(', ') || '—')}</strong> ·
            Peso Bruto: <strong class="font-mono">${Number(calc.pesoBrutoKg) > 0 ? `${Number(calc.pesoBrutoKg).toLocaleString('es-MX')} Kg` : '—'}</strong>
          </p>
        </div>
        <span class="px-3 py-1.5 rounded-xl text-xs font-mono font-bold ${calc.estadoAritmetico === 'CONCILIADO_100' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700' : 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300 border border-amber-300 dark:border-amber-700'}">
          ${esc(calc.estadoAritmetico)}
        </span>
      </div>

      <!-- KPIs Financieros (en blanco '—' cuando un procedimiento no declara cantidad) -->
      <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5 gap-4">
        <div class="p-4 rounded-2xl bg-gray-50 dark:bg-gray-900/70 border border-gray-200 dark:border-gray-700 min-w-0 flex flex-col justify-between gap-1.5">
          <span class="text-[11px] font-bold uppercase text-gray-400 leading-snug">Facturas (505) vs Partidas (551)</span>
          <div class="text-sm sm:text-base font-extrabold font-mono text-gray-900 dark:text-white break-words leading-snug">${fmtMoneyOrBlank(calc.valorFacturasUsd, 'USD')}</div>
          <span class="text-[11px] text-gray-500 break-words leading-snug">${Number(calc.valorPartidasUsd) > 0 ? `Partidas: ${fmtMoney(calc.valorPartidasUsd, 'USD')} (${calc.totalPartidas551} ítems)` : 'Sin partidas valoradas'}</span>
        </div>

        <div class="p-4 rounded-2xl bg-sky-50/60 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/60 min-w-0 flex flex-col justify-between gap-1.5">
          <span class="text-[11px] font-bold uppercase text-sky-600 dark:text-sky-400 leading-snug">Valor Comercial</span>
          <div class="text-sm sm:text-base font-extrabold font-mono text-gray-900 dark:text-white break-words leading-snug">${fmtMoneyOrBlank(calc.valorComercialMxn, 'MXN')}</div>
          <span class="text-[11px] text-gray-500 break-words leading-snug">${Number(calc.valorComercialMxn) > 0 ? (isExpo ? 'Base legal de Exportación' : 'Precio pagado / por pagar') : 'Sin cantidad declarada'}</span>
        </div>

        <div class="p-4 rounded-2xl bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 min-w-0 flex flex-col justify-between gap-1.5">
          <span class="text-[11px] font-bold uppercase text-amber-600 dark:text-amber-400 leading-snug">Incrementables Art. 65</span>
          <div class="text-sm sm:text-base font-extrabold font-mono text-gray-900 dark:text-white break-words leading-snug">${fmtMoneyOrBlank(calc.totalIncrementablesMxn, 'MXN')}</div>
          <span class="text-[11px] text-gray-500 break-words leading-snug">${Number(calc.totalIncrementablesMxn) > 0 ? `Flete: ${fmtMoneyOrBlank(calc.fletesMxn, 'MXN')} · Seg: ${fmtMoneyOrBlank(calc.segurosMxn, 'MXN')}` : 'Sin incrementables'}</span>
        </div>

        <div class="p-4 rounded-2xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800/60 min-w-0 flex flex-col justify-between gap-1.5">
          <span class="text-[11px] font-bold uppercase text-indigo-600 dark:text-indigo-400 leading-snug">Valor en Aduana</span>
          <div class="text-sm sm:text-base font-extrabold font-mono text-gray-900 dark:text-white break-words leading-snug">${fmtMoneyOrBlank(calc.valorAduanaMxn, 'MXN')}</div>
          <span class="text-[11px] text-gray-500 break-words leading-snug">${isExpo ? 'Exento en Exportación' : (Number(calc.valorAduanaMxn) > 0 ? 'Comercial + Incrementables' : 'Sin base gravable')}</span>
        </div>

        <div class="p-4 rounded-2xl min-w-0 flex flex-col justify-between gap-1.5 ${calc.exposicionMultasMxn > 0 ? 'bg-rose-50/70 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800' : 'bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800'}">
          <span class="text-[11px] font-bold uppercase leading-snug ${calc.exposicionMultasMxn > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}">Contribuciones / Riesgo</span>
          <div class="text-sm sm:text-base font-extrabold font-mono text-gray-900 dark:text-white break-words leading-snug">${fmtMoneyOrBlank(calc.totalContribucionesMxn, 'MXN')}</div>
          <span class="text-[11px] break-words leading-snug ${calc.exposicionMultasMxn > 0 ? 'text-rose-600 dark:text-rose-300 font-bold' : 'text-emerald-600 dark:text-emerald-300'}">
            ${calc.exposicionMultasMxn > 0 ? `Multa expuesta: ${fmtMoney(calc.exposicionMultasMxn, 'MXN')}` : 'Sin multas detectadas'}
          </span>
        </div>
      </div>

      <!-- Tabla de Validaciones Matemáticas y Cotejos Documentales (validaciones[]) -->
      <div class="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div class="xl:col-span-2 min-w-0">
          <h5 class="text-xs font-extrabold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-3">
            Validaciones Matemáticas y Cotejo Cruzado (${validaciones.length} reglas ejecutadas)
          </h5>
          <div class="overflow-x-auto rounded-2xl border border-gray-200 dark:border-gray-700">
            <table class="w-full text-xs text-left">
              <thead class="bg-gray-100 dark:bg-gray-900 text-gray-600 dark:text-gray-300 uppercase">
                <tr>
                  <th class="py-3.5 px-4">Regla / Fórmula</th>
                  <th class="py-3.5 px-4 text-right">Esperado</th>
                  <th class="py-3.5 px-4 text-right">Declarado</th>
                  <th class="py-3.5 px-4 text-right">Diferencia</th>
                  <th class="py-3.5 px-4 text-center">Estado</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-gray-200 dark:divide-gray-700">
                ${validaciones.length === 0 ? `
                  <tr><td colspan="5" class="py-5 px-4 text-center text-gray-500">Sin registros numéricos M3 o XML suficientes para validaciones aritméticas.</td></tr>
                ` : validaciones.map(v => `
                  <tr class="hover:bg-gray-50 dark:hover:bg-gray-800/50">
                    <td class="py-3.5 px-4">
                      <div class="font-bold text-gray-900 dark:text-white">${esc(v.nombre)}</div>
                      <div class="font-mono text-[11px] text-sky-600 dark:text-sky-400">${esc(v.formula)}</div>
                      <div class="text-[11px] text-gray-500 dark:text-gray-400 mt-1">${esc(v.detalle)}</div>
                    </td>
                    <td class="py-3.5 px-4 text-right font-mono">${Number(v.valorEsperado || 0).toLocaleString('es-MX', { minimumFractionDigits: 2 })} ${esc(v.moneda)}</td>
                    <td class="py-3.5 px-4 text-right font-mono">${Number(v.valorDeclarado || 0).toLocaleString('es-MX', { minimumFractionDigits: 2 })} ${esc(v.moneda)}</td>
                    <td class="py-3.5 px-4 text-right font-mono ${v.diferencia > v.tolerancia ? 'text-rose-600 font-bold' : 'text-gray-500'}">${Number(v.diferencia || 0).toLocaleString('es-MX', { minimumFractionDigits: 2 })}</td>
                    <td class="py-3.5 px-4 text-center">
                      <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${v.cumple ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300' : 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-300'}">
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
            <table class="w-full text-xs text-left">
              <thead class="bg-gray-100 dark:bg-gray-900 text-gray-600 dark:text-gray-300 uppercase">
                <tr>
                  <th class="py-3.5 px-4">Sigla / Concepto</th>
                  <th class="py-3.5 px-4 text-right">Monto MXN</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-gray-200 dark:divide-gray-700">
                ${contribuciones.length === 0 ? `
                  <tr><td colspan="2" class="py-5 px-4 text-center text-gray-500">Sin contribuciones liquidadas.</td></tr>
                ` : contribuciones.map(c => `
                  <tr>
                    <td class="py-3.5 px-4">
                      <span class="font-mono font-bold text-sky-600 dark:text-sky-400">[${esc(c.clave)}] ${esc(c.sigla)}</span>
                      <div class="text-[11px] text-gray-500">${esc(c.nombre)}</div>
                    </td>
                    <td class="py-3.5 px-4 text-right font-mono font-bold text-gray-900 dark:text-white">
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

function renderEstructuraOrdenadaCard(estructura, dbId) {
  if (!estructura || estructura.length === 0) return '';

  return `
    <div class="p-7 sm:p-8 rounded-3xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-lg">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 mb-5 border-b border-gray-200 dark:border-gray-700">
        <div>
          <h4 class="text-base font-extrabold text-gray-900 dark:text-white flex items-center gap-2">
            <i class="fa-solid fa-folder-tree text-amber-500"></i>
            Plan de Organización Normativa Anti-Multas (${estructura.length} archivos clasificados por IA)
          </h4>
          <p class="text-xs text-gray-500 dark:text-gray-400">
            Estructura lista para descarga en <code>GET /api/v1/expedientes/${esc(dbId)}/exportar-zip</code> con binarios originales intactos desde SQLite.
          </p>
        </div>
        <button onclick="apiDescargarZipOrdenado('${esc(dbId)}')" class="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold flex items-center gap-2 shrink-0">
          <i class="fa-solid fa-download"></i> Exportar .ZIP (${estructura.length} docs)
        </button>
      </div>

      <div class="overflow-x-auto">
        <table class="w-full text-xs text-left">
          <thead class="bg-gray-100 dark:bg-gray-900 text-gray-600 dark:text-gray-300 uppercase">
            <tr>
              <th class="py-3.5 px-4">#</th>
              <th class="py-3.5 px-4">Archivo Original</th>
              <th class="py-3.5 px-4">Clase ML (.joblib)</th>
              <th class="py-3.5 px-4">Confianza</th>
              <th class="py-3.5 px-4">Carpeta Normativa y Nombre Estandarizado</th>
              <th class="py-3.5 px-4">SHA-256 / Bóveda</th>
              <th class="py-3.5 px-4 text-right">Acción</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-200 dark:divide-gray-700">
            ${estructura.map((doc, idx) => `
              <tr class="hover:bg-gray-50 dark:hover:bg-gray-800/50">
                <td class="py-3.5 px-4 font-mono text-gray-400 whitespace-nowrap">${doc.index}</td>
                <td class="py-3.5 px-4 font-mono font-semibold text-gray-900 dark:text-white break-all min-w-[160px]">${esc(doc.archivo_original)} <span class="text-gray-400 whitespace-nowrap">(${doc.peso_kb} KB)</span></td>
                <td class="py-3.5 px-4 min-w-[150px]">
                  <span class="px-2 py-0.5 rounded bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-300 font-mono font-bold text-[10px] break-all inline-block">${esc(doc.clase_documento)}</span>
                  <div class="text-[11px] text-gray-500 mt-0.5 break-words">${esc(doc.nombre_amigable)}</div>
                </td>
                <td class="py-3.5 px-4 font-mono font-bold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">${doc.confianza_pct}%</td>
                <td class="py-3.5 px-4 font-mono text-[11px] text-amber-700 dark:text-amber-300 break-all min-w-[180px]">${esc(doc.ruta_destino_zip)}</td>
                <td class="py-3.5 px-4 font-mono text-[10px] text-gray-500 whitespace-nowrap" title="${esc(doc.sha256)}">
                  ${esc((doc.sha256 || '').slice(0, 12))}...
                  <span class="block text-[9px] text-emerald-600 dark:text-emerald-400">${esc(doc.origen_contenido || 'SQLITE_BLOB')}</span>
                </td>
                <td class="py-3.5 px-4 text-right">
                  <button type="button" onclick="abrirArchivoExpediente(${idx})" class="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap">
                    <i class="fa-solid fa-eye"></i>
                    <span>Abrir</span>
                  </button>
                </td>
              </tr>
            `).join('')}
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

  const nodes = data.nodes || [];
  const edges = data.edges || [];
  const dbId = data.expediente_db_id || data.batchId;

  const maxY = nodes.reduce((max, n) => Math.max(max, Number(n.y) || 120), 400);
  const svgHeight = Math.max(540, maxY + 150);
  const svgWidth = 1480;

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
           style="left: ${Number(n.x)}px; top: ${Number(n.y)}px; width: 260px;"
           class="absolute p-3.5 rounded-2xl border-2 ${borderClass} ${ringClass} shadow-lg cursor-pointer transition-all hover:scale-[1.02] select-none z-10">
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

  container.innerHTML = `
    <div class="space-y-6">
      <div class="flex flex-wrap items-center justify-between gap-4 p-4 rounded-2xl bg-slate-900 text-white border border-slate-700">
        <div>
          <span class="text-xs font-mono uppercase text-sky-400 font-bold">Grafo Normativo Anexo 22 · 4 Columnas Semánticas</span>
          <h3 class="text-lg font-extrabold">
            Expediente #${esc(dbId)} · ${esc(data.batchName)} (${nodes.length} Nodos / ${edges.length} Aristas)
          </h3>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <button onclick="navigate('buzon')" class="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center gap-1.5">
            <i class="fa-solid fa-folder-open"></i> Subir Expediente
          </button>
          <button onclick="apiDescargarZipOrdenado('${esc(dbId)}')" class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5">
            <i class="fa-solid fa-file-zipper"></i> Descargar .ZIP Ordenado
          </button>
        </div>
      </div>

      <div class="grid grid-cols-1 xl:grid-cols-4 gap-6">
        <div class="xl:col-span-3 overflow-x-auto rounded-3xl bg-slate-950 border border-slate-800 shadow-2xl p-4">
          <div class="relative" style="width: ${svgWidth}px; height: ${svgHeight}px;">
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
        </div>

        <div class="p-5 rounded-3xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-xl flex flex-col justify-between">
          ${selectedNode ? renderNodeInspector(selectedNode) : '<p class="text-xs text-gray-400">Selecciona un nodo del grafo para inspeccionar su linaje SHA-256 y auditoría Anexo 22.</p>'}
        </div>
      </div>
    </div>
  `;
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
  BACKEND_STATE.selectedNodeId = nodeId;
  if (BACKEND_STATE.currentGraph) {
    renderSemanticGraph4Columns(BACKEND_STATE.currentGraph);
  }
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
  if (!tbody || !data?.calculo_aduanal?.validaciones) return;

  const calc = data.calculo_aduanal;
  if (calc.validaciones.length === 0) return;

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
  window.handleMasterFiles = async function(fileList) {
    if (!fileList || fileList.length === 0) return;
    await procesarArchivosEnBackendReal(fileList);
  };

  window.handleMasterDrop = async function(e) {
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
  window.distributeExtractedData = function() {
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
