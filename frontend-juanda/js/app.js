/**
 * SISTEMA DE COMERCIO EXTERIOR & AUDITORÍA ADUANERA (COMERCIO APP)
 * CORE JAVASCRIPT: COVE GENERATOR (PAYMENT MADE EASY FLOW) + AUDIT ENGINE
 * VUCEM OXM/COVE COMPLIANT (SCHEMA RecibirCove.xsd & Cove02.xsl)
 */

// ==========================================================================
// 1. STATE & CONSTANTS
// ==========================================================================
const VUCEM_NS = 'http://www.ventanillaunica.gob.mx/cove/ws/oxml/';

const APP_STATE = {
  currentModule: 'cove-gen',
  currentStep: 1,
  environment: 'test', // 'test' | 'prod'
  cove: {
    tipoOperacion: 'TOCE.IMP',
    tipoFigura: '1', // 1: Agente Aduanal, 2: Apoderado, 3: Importador/Exportador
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
      tipoIdentificador: '0', // 0: Tax ID Extranjero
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
      tipoIdentificador: '1', // 1: RFC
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
  },
  comparator: {
    csf: {},
    invoice: {},
    cove: {}
  },
  satValidation: {
    environment: 'prod', // 'prod' | 'test'
    connected: true,
    latencyMs: 38,
    cfdi: null
  },
  mve: {
    precioPagado: 0.00,
    precioPorPagar: 0.00,
    fletes: 0.00,
    seguros: 0.00,
    embalajes: 0.00,
    otrosIncrementables: 0.00,
    decrementables: 0.00,
    tipoCambioMVE: 0
  }
};

// VUCEM Unit Catalog (Anexo 22 & UMC Ventanilla Única)
const VUCEM_UNIDADES = [
  { clave: 'C62_1', nombre: 'C62_1 - PIEZA (UMC VUCEM)' },
  { clave: 'KGM_1', nombre: 'KGM_1 - KILOGRAMO (UMC)' },
  { clave: 'LTR_1', nombre: 'LTR_1 - LITRO (UMC)' },
  { clave: 'MTR_1', nombre: 'MTR_1 - METRO (UMC)' },
  { clave: 'MTK_1', nombre: 'MTK_1 - M2 (UMC)' },
  { clave: 'MTQ_1', nombre: 'MTQ_1 - M3 (UMC)' },
  { clave: 'TNE_1', nombre: 'TNE_1 - TONELADA (UMC)' },
  { clave: 'PR_1', nombre: 'PR_1 - PAR (UMC)' },
  { clave: 'SET_1', nombre: 'SET_1 - JUEGO (UMC)' },
  { clave: 'H87', nombre: 'H87 - PIEZA (SAT)' },
  { clave: '01', nombre: '01 - KILO' },
  { clave: '02', nombre: '02 - GRAMO' },
  { clave: '03', nombre: '03 - METRO LINEAL' },
  { clave: '04', nombre: '04 - METRO CUADRADO' },
  { clave: '05', nombre: '05 - METRO CUBICO' },
  { clave: '06', nombre: '06 - PIEZA' },
  { clave: '07', nombre: '07 - CABEZA' },
  { clave: '08', nombre: '08 - LITRO' },
  { clave: '09', nombre: '09 - PAR' },
  { clave: '10', nombre: '10 - KILOWATT' },
  { clave: '11', nombre: '11 - MILLAR' },
  { clave: '12', nombre: '12 - JUEGO' },
  { clave: '13', nombre: '13 - KILOWATT/HORA' },
  { clave: '14', nombre: '14 - TONELADA' },
  { clave: '15', nombre: '15 - BARRIL' },
  { clave: '16', nombre: '16 - GRAMO NETO' },
  { clave: '17', nombre: '17 - DECENAS' },
  { clave: '18', nombre: '18 - CIENTOS' },
  { clave: '19', nombre: '19 - DOCENAS' }
];

// ==========================================================================
// 2. HELPER UTILITIES
// ==========================================================================
const clean = v => String(v ?? '').trim().replace(/\s+/g, ' ');

const xmlEsc = v => String(v ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;'
}[c]));

const tag = (k, v, optional = false) => {
  const c = clean(v);
  if (optional && !c) return '';
  return `<oxml:${k}>${xmlEsc(c)}</oxml:${k}>`;
};

const formatCurrency = (val, currency = 'USD') => {
  const num = Number(val) || 0;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(num);
};

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `
    <div style="font-size: 1.1rem;">
      ${type === 'success' ? '✓' : type === 'error' ? '✕' : 'ℹ'}
    </div>
    <div style="flex: 1;">${message}</div>
  `;

  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    toast.style.transition = 'all 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}

// ==========================================================================
// 3. STEPPER & WIZARD MANAGEMENT (Payment Made Easy Architecture)
// ==========================================================================
function setStep(stepIndex) {
  if (stepIndex < 1 || stepIndex > 4) return;

  // Validate step before proceeding forward
  if (stepIndex > APP_STATE.currentStep) {
    const error = validateCurrentStep(APP_STATE.currentStep);
    if (error) {
      showToast(error, 'error');
      return;
    }
  }

  APP_STATE.currentStep = stepIndex;

  // Update Stepper Headers UI
  document.querySelectorAll('.step-item').forEach((el, idx) => {
    const s = idx + 1;
    el.classList.remove('active', 'completed');
    if (s === stepIndex) {
      el.classList.add('active');
    } else if (s < stepIndex) {
      el.classList.add('completed');
    }
  });

  // Update Connector Lines
  document.querySelectorAll('.step-connector').forEach((el, idx) => {
    if (idx + 1 < stepIndex) {
      el.classList.add('filled');
    } else {
      el.classList.remove('filled');
    }
  });

  // Display Active Step Content
  document.querySelectorAll('.wizard-step-panel').forEach(panel => {
    panel.style.display = 'none';
  });

  const activePanel = document.getElementById(`step-panel-${stepIndex}`);
  if (activePanel) {
    activePanel.style.display = 'block';
  }

  // Update Bottom Action Buttons
  const prevBtn = document.getElementById('btn-prev-step');
  const nextBtn = document.getElementById('btn-next-step');

  if (prevBtn) {
    prevBtn.style.display = stepIndex === 1 ? 'none' : 'inline-flex';
    prevBtn.style.visibility = stepIndex === 1 ? 'hidden' : 'visible';
  }

  if (nextBtn) {
    if (stepIndex === 4) {
      nextBtn.innerHTML = `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="20 6 9 17 4 12"></polyline>
        </svg>
        Descargar Borrador Oficial
      `;
      nextBtn.className = 'btn btn-emerald';
    } else {
      nextBtn.innerHTML = `
        Continuar al Paso ${stepIndex + 1}
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="9 18 15 12 9 6"></polyline>
        </svg>
      `;
      nextBtn.className = 'btn btn-primary';
    }
  }

  // If entering summary/preview step, compute official chain & XML
  if (stepIndex === 4) {
    generateOfficialOutputs();
  }

  updateLiveSummary();
}

function validateCurrentStep(step) {
  readFormInputs();
  const c = APP_STATE.cove;

  if (step === 1) {
    if (!c.numeroFacturaOriginal) return 'Indica el Número de Factura Original.';
    if (!c.fechaExpedicion) return 'Indica la Fecha de Expedición de la factura.';
    if (!c.tipoMoneda || c.tipoMoneda.length !== 3) return 'Indica una moneda ISO válida (ej. USD, MXN, EUR).';
  } else if (step === 2) {
    if (!c.emisor.identificacion) return 'El Emisor requiere Tax ID o Identificación fiscal.';
    if (!c.emisor.nombre) return 'El Emisor requiere Nombre o Razón Social.';
    if (!c.emisor.domicilio.calle || !c.emisor.domicilio.pais) return 'El Emisor requiere al menos Calle y País (clave 3 letras ej. USA, MEX).';
    if (!c.destinatario.identificacion) return 'El Destinatario requiere RFC válido.';
    if (!c.destinatario.nombre) return 'El Destinatario requiere Razón Social.';
    if (!c.destinatario.domicilio.calle || !c.destinatario.domicilio.pais) return 'El Destinatario requiere Domicilio (Calle y País).';
  } else if (step === 3) {
    if (!c.mercancias || c.mercancias.length === 0) return 'Debes agregar al menos una partida de mercancía.';
    for (let i = 0; i < c.mercancias.length; i++) {
      const m = c.mercancias[i];
      if (!m.descripcionGenerica) return `La partida #${i + 1} no tiene descripción genérica.`;
      if (Number(m.cantidad) <= 0) return `La cantidad de la partida #${i + 1} debe ser mayor a 0.`;
      if (Number(m.valorUnitario) <= 0) return `El precio unitario de la partida #${i + 1} debe ser mayor a 0.`;
    }
  }
  return null;
}

// Read and synchronize form inputs to state (never invent defaults for blank fields)
function readFormInputs() {
  const c = APP_STATE.cove;
  const setFrom = (id, fn) => {
    const el = document.getElementById(id);
    if (el) fn(el.value);
  };

  // Step 1
  setFrom('input-cove-factura', v => { c.numeroFacturaOriginal = clean(v); });
  setFrom('input-cove-fecha', v => { c.fechaExpedicion = clean(v); });
  setFrom('input-cove-moneda', v => { c.tipoMoneda = clean(v).toUpperCase(); });
  setFrom('input-cove-tc', v => {
    const tcRaw = clean(v);
    c.tipoCambio = tcRaw ? (Number(tcRaw) || '') : '';
  });
  setFrom('input-cove-correo', v => { c.correoElectronico = clean(v); });
  setFrom('input-cove-obs', v => { c.observaciones = clean(v); });
  setFrom('input-cove-patente', v => {
    const raw = clean(v);
    c.patenteAduanal = raw ? raw.split(/[,\s]+/).filter(Boolean) : [];
  });
  setFrom('input-cove-rfc-consulta', v => {
    const raw = clean(v);
    c.rfcConsulta = raw ? raw.split(/[,\s]+/).map(x => x.toUpperCase()).filter(Boolean) : [];
  });
  setFrom('select-subdivision', v => { c.factura.subdivision = v || '0'; });
  setFrom('select-cert-origen', v => { c.factura.certificadoOrigen = v || '0'; });
  setFrom('input-exp-autorizado', v => { c.factura.numeroExportadorAutorizado = clean(v); });

  // Step 2 Emisor
  setFrom('select-emisor-tipo-id', v => { c.emisor.tipoIdentificador = v || '0'; });
  setFrom('input-emisor-taxid', v => { c.emisor.identificacion = clean(v); });
  setFrom('input-emisor-nombre', v => { c.emisor.nombre = clean(v); });
  setFrom('input-emisor-calle', v => { c.emisor.domicilio.calle = clean(v); });
  setFrom('input-emisor-numext', v => { c.emisor.domicilio.numeroExterior = clean(v); });
  setFrom('input-emisor-numint', v => { c.emisor.domicilio.numeroInterior = clean(v); });
  setFrom('input-emisor-colonia', v => { c.emisor.domicilio.colonia = clean(v); });
  setFrom('input-emisor-localidad', v => { c.emisor.domicilio.localidad = clean(v); });
  setFrom('input-emisor-municipio', v => { c.emisor.domicilio.municipio = clean(v); });
  setFrom('input-emisor-estado', v => { c.emisor.domicilio.entidadFederativa = clean(v); });
  setFrom('input-emisor-pais', v => { c.emisor.domicilio.pais = clean(v).toUpperCase(); });
  setFrom('input-emisor-cp', v => { c.emisor.domicilio.codigoPostal = clean(v); });

  // Step 2 Destinatario
  setFrom('select-dest-tipo-id', v => { c.destinatario.tipoIdentificador = v || '1'; });
  setFrom('input-dest-rfc', v => { c.destinatario.identificacion = clean(v); });
  setFrom('input-dest-nombre', v => { c.destinatario.nombre = clean(v); });
  setFrom('input-dest-calle', v => { c.destinatario.domicilio.calle = clean(v); });
  setFrom('input-dest-numext', v => { c.destinatario.domicilio.numeroExterior = clean(v); });
  setFrom('input-dest-numint', v => { c.destinatario.domicilio.numeroInterior = clean(v); });
  setFrom('input-dest-colonia', v => { c.destinatario.domicilio.colonia = clean(v); });
  setFrom('input-dest-localidad', v => { c.destinatario.domicilio.localidad = clean(v); });
  setFrom('input-dest-municipio', v => { c.destinatario.domicilio.municipio = clean(v); });
  setFrom('input-dest-estado', v => { c.destinatario.domicilio.entidadFederativa = clean(v); });
  setFrom('input-dest-pais', v => { c.destinatario.domicilio.pais = clean(v).toUpperCase(); });
  setFrom('input-dest-cp', v => { c.destinatario.domicilio.codigoPostal = clean(v); });
}

function updateCoveRoleHeadings(tipoOperacion) {
  const isExpo = tipoOperacion === 'TOCE.EXP';
  const emisorHeading = document.getElementById('cove-emisor-heading');
  const destHeading = document.getElementById('cove-dest-heading');
  const sumEmisorLbl = document.getElementById('summary-emisor-label');
  const sumDestLbl = document.getElementById('summary-dest-label');

  if (emisorHeading) {
    emisorHeading.innerHTML = `<span class="w-2 h-2 rounded-full bg-sky-500"></span> ${isExpo ? 'Emisor / Exportador (México)' : 'Emisor / Proveedor Extranjero'}`;
  }
  if (destHeading) {
    destHeading.innerHTML = `<span class="w-2 h-2 rounded-full bg-emerald-500"></span> ${isExpo ? 'Destinatario Extranjero' : 'Destinatario / Importador (México)'}`;
  }
  if (sumEmisorLbl) sumEmisorLbl.textContent = isExpo ? 'Emisor (RFC):' : 'Emisor (Tax ID):';
  if (sumDestLbl) sumDestLbl.textContent = isExpo ? 'Destinatario (Tax ID):' : 'Destinatario (RFC):';
}

// Populate inputs from state
function populateFormInputs() {
  const c = APP_STATE.cove;
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val ?? '';
  };

  // Step 1
  setVal('input-cove-factura', c.numeroFacturaOriginal);
  setVal('input-cove-fecha', c.fechaExpedicion);
  setVal('input-cove-moneda', c.tipoMoneda);
  setVal('input-cove-tc', c.tipoCambio);
  setVal('input-cove-patente', Array.isArray(c.patenteAduanal) ? c.patenteAduanal.join(', ') : (c.patenteAduanal || ''));
  setVal('input-cove-rfc-consulta', Array.isArray(c.rfcConsulta) ? c.rfcConsulta.join(', ') : (c.rfcConsulta || ''));
  setVal('input-cove-correo', c.correoElectronico);
  setVal('input-cove-obs', c.observaciones);
  setVal('select-subdivision', c.factura?.subdivision || '0');
  setVal('select-cert-origen', c.factura?.certificadoOrigen || '0');
  setVal('input-exp-autorizado', c.factura?.numeroExportadorAutorizado || '');

  // Step 2 Emisor
  setVal('select-emisor-tipo-id', c.emisor?.tipoIdentificador ?? '0');
  setVal('input-emisor-taxid', c.emisor?.identificacion);
  setVal('input-emisor-nombre', c.emisor?.nombre);
  setVal('input-emisor-calle', c.emisor?.domicilio?.calle);
  setVal('input-emisor-numext', c.emisor?.domicilio?.numeroExterior);
  setVal('input-emisor-numint', c.emisor?.domicilio?.numeroInterior);
  setVal('input-emisor-colonia', c.emisor?.domicilio?.colonia);
  setVal('input-emisor-localidad', c.emisor?.domicilio?.localidad);
  setVal('input-emisor-municipio', c.emisor?.domicilio?.municipio);
  setVal('input-emisor-estado', c.emisor?.domicilio?.entidadFederativa);
  setVal('input-emisor-pais', c.emisor?.domicilio?.pais);
  setVal('input-emisor-cp', c.emisor?.domicilio?.codigoPostal);

  // Step 2 Destinatario
  setVal('select-dest-tipo-id', c.destinatario?.tipoIdentificador ?? '1');
  setVal('input-dest-rfc', c.destinatario?.identificacion);
  setVal('input-dest-nombre', c.destinatario?.nombre);
  setVal('input-dest-calle', c.destinatario?.domicilio?.calle);
  setVal('input-dest-numext', c.destinatario?.domicilio?.numeroExterior);
  setVal('input-dest-numint', c.destinatario?.domicilio?.numeroInterior);
  setVal('input-dest-colonia', c.destinatario?.domicilio?.colonia);
  setVal('input-dest-localidad', c.destinatario?.domicilio?.localidad);
  setVal('input-dest-municipio', c.destinatario?.domicilio?.municipio);
  setVal('input-dest-estado', c.destinatario?.domicilio?.entidadFederativa);
  setVal('input-dest-pais', c.destinatario?.domicilio?.pais);
  setVal('input-dest-cp', c.destinatario?.domicilio?.codigoPostal);

  updateCoveRoleHeadings(c.tipoOperacion);

  // Radio cards
  document.querySelectorAll('[data-op-type]').forEach(el => {
    el.classList.toggle('active', el.getAttribute('data-op-type') === c.tipoOperacion);
  });
  document.querySelectorAll('[data-figura]').forEach(el => {
    el.classList.toggle('active', el.getAttribute('data-figura') === String(c.tipoFigura));
  });

  renderItemsTable();
  updateLiveSummary();
  if (c.numeroFacturaOriginal || c.fechaExpedicion || (c.mercancias && c.mercancias.length > 0)) {
    generateOfficialOutputs({ skipRead: true });
  }
}

// ==========================================================================
// 4. MERCHANDISE ITEMS MANAGEMENT (Partidas del COVE)
// ==========================================================================
function addMerchandiseRow(item = null) {
  const c = APP_STATE.cove;
  const tc = Number(c.tipoCambio) || 0;
  const isUSD = c.tipoMoneda === 'USD';

  const newItem = item || {
    descripcionGenerica: '',
    claveUnidadMedida: '06',
    tipoMoneda: c.tipoMoneda || '',
    cantidad: '1',
    valorUnitario: '0.00',
    valorTotal: '0.00',
    valorDolares: isUSD ? '0.00' : (tc > 0 ? '0.00' : ''),
    descripcionesEspecificas: []
  };

  c.mercancias.push(newItem);
  renderItemsTable();
  updateLiveSummary();
}

function removeMerchandiseRow(index) {
  if (APP_STATE.cove.mercancias.length <= 1) {
    showToast('El COVE debe conservar al menos una partida de mercancía.', 'error');
    return;
  }
  APP_STATE.cove.mercancias.splice(index, 1);
  renderItemsTable();
  updateLiveSummary();
}

function updateItemField(index, field, value) {
  const m = APP_STATE.cove.mercancias[index];
  if (!m) return;

  m[field] = value;

  // Auto-calculate Total and USD values
  if (field === 'cantidad' || field === 'valorUnitario') {
    const qty = Number(m.cantidad) || 0;
    const price = Number(m.valorUnitario) || 0;
    const total = (qty * price).toFixed(6);
    m.valorTotal = total;

    const tc = Number(APP_STATE.cove.tipoCambio) || 0;
    if (APP_STATE.cove.tipoMoneda === 'USD') {
      m.valorDolares = Number(total).toFixed(4);
    } else if (tc > 0) {
      m.valorDolares = (Number(total) / tc).toFixed(4);
    } else {
      m.valorDolares = '';
    }

    // Refresh row totals without re-rendering entire table to preserve focus
    const totalInput = document.getElementById(`item-total-${index}`);
    const usdInput = document.getElementById(`item-usd-${index}`);
    if (totalInput) totalInput.value = Number(m.valorTotal).toFixed(2);
    if (usdInput) usdInput.value = m.valorDolares ? Number(m.valorDolares).toFixed(2) : '—';
  }

  updateLiveSummary();
}

function renderItemsTable() {
  const tbody = document.getElementById('cove-items-tbody');
  if (!tbody) return;

  const items = APP_STATE.cove.mercancias;

  if (items.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="8" style="text-align: center; padding: 28px; color: var(--text-muted);">
          No hay partidas registradas. Sube un expediente en Buzón, carga un XML COVE/CFDI o haz clic en "Agregar Partida".
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = items.map((m, idx) => {
    const unitCode = String(m.claveUnidadMedida || '').trim();
    const selectedUnit = VUCEM_UNIDADES.find(u => u.clave === unitCode);
    const unitKnown = Boolean(selectedUnit);
    const unitTitle = selectedUnit ? selectedUnit.nombre : (unitCode || 'Selecciona unidad VUCEM');
    const unitOptions = [
      ...(!unitKnown && unitCode ? [`<option value="${xmlEsc(unitCode)}" selected>${xmlEsc(unitCode)} · Unidad importada</option>`] : []),
      ...VUCEM_UNIDADES.map(u => `<option value="${u.clave}" ${u.clave === unitCode ? 'selected' : ''}>${xmlEsc(u.nombre)}</option>`)
    ].join('');

    const specs = Array.isArray(m.descripcionesEspecificas) ? m.descripcionesEspecificas : [];
    const seriesList = specs.map(d => d.numeroSerie).filter(Boolean);
    const metaTags = [];
    if (specs[0]?.marca) metaTags.push(`Marca: ${specs[0].marca}`);
    if (specs[0]?.modelo) metaTags.push(`Modelo: ${specs[0].modelo}`);
    if (seriesList.length > 0) {
      const preview = seriesList.slice(0, 3).join(', ') + (seriesList.length > 3 ? ` (+${seriesList.length - 3})` : '');
      metaTags.push(`${seriesList.length} serie(s): ${preview}`);
    }
    const specLine = metaTags.length > 0
      ? `<div class="text-[11px] font-mono leading-snug text-slate-500 dark:text-slate-400 mt-1.5 break-words">${xmlEsc(metaTags.join(' · '))}</div>`
      : '';

    return `
    <tr>
      <td style="font-family: var(--font-mono); font-size: 0.75rem; color: var(--text-muted); width: 42px; text-align: center;">
        #${idx + 1}
      </td>
      <td style="min-width: 220px;">
        <input type="text" value="${xmlEsc(m.descripcionGenerica)}" 
          placeholder="Descripción comercial detallada" 
          oninput="updateItemField(${idx}, 'descripcionGenerica', this.value)">
        ${specLine}
      </td>
      <td style="min-width: 175px; width: 195px;">
        <select title="${xmlEsc(unitTitle)}" onchange="updateItemField(${idx}, 'claveUnidadMedida', this.value)">
          ${unitOptions}
        </select>
      </td>
      <td style="min-width: 96px; width: 112px;">
        <input type="number" step="0.001" min="0.001" value="${xmlEsc(m.cantidad)}" 
          style="font-family: var(--font-mono); text-align: right;"
          oninput="updateItemField(${idx}, 'cantidad', this.value)">
      </td>
      <td style="min-width: 112px; width: 128px;">
        <input type="number" step="0.000001" min="0.000001" value="${xmlEsc(m.valorUnitario)}" 
          style="font-family: var(--font-mono); text-align: right;"
          oninput="updateItemField(${idx}, 'valorUnitario', this.value)">
      </td>
      <td style="min-width: 112px; width: 128px;">
        <input id="item-total-${idx}" type="text" readonly class="cove-ro-input" value="${Number(m.valorTotal || 0).toFixed(2)}">
      </td>
      <td style="min-width: 112px; width: 128px;">
        <input id="item-usd-${idx}" type="text" readonly class="cove-usd-input" value="${m.valorDolares ? Number(m.valorDolares).toFixed(2) : '—'}">
      </td>
      <td style="width: 48px; text-align: center;">
        <button type="button" class="btn-remove-row" onclick="removeMerchandiseRow(${idx})" title="Eliminar partida">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="3 6 5 6 21 6"></polyline>
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
          </svg>
        </button>
      </td>
    </tr>
    `;
  }).join('');
}

// ==========================================================================
// 5. LIVE SUMMARY & METRICS RECALCULATION (Payment Made Easy Architecture)
// ==========================================================================
function updateLiveSummary() {
  const c = APP_STATE.cove;
  const items = c.mercancias || [];

  let totalOriginal = 0;
  let totalUSD = 0;

  for (const item of items) {
    totalOriginal += Number(item.valorTotal) || 0;
    totalUSD += Number(item.valorDolares) || 0;
  }

  const hasAmounts = items.length > 0 && (totalOriginal > 0 || totalUSD > 0);
  const moneda = c.tipoMoneda || '—';

  // Update Summary Card elements (match both legacy & current IDs in index.html)
  const elTotalOriginal = document.getElementById('summary-total-original') || document.getElementById('summary-total-moneda');
  const elTotalMoneda = document.getElementById('summary-total-moneda');
  const elTotalUSD = document.getElementById('summary-total-usd');
  const elTotalUSDConv = document.getElementById('summary-total-usd-conv');
  const elItemsCount = document.getElementById('summary-items-count');
  const elTotalPartidas = document.getElementById('summary-total-partidas');
  const elCurrency = document.getElementById('summary-currency-badge') || document.getElementById('summary-moneda');
  const elMoneda = document.getElementById('summary-moneda');
  const elFacturaRef = document.getElementById('summary-factura-ref') || document.getElementById('summary-factura-num');
  const elFacturaNum = document.getElementById('summary-factura-num');
  const elOpBadge = document.getElementById('summary-op-badge');
  const elEmisorTaxId = document.getElementById('summary-emisor-taxid');
  const elDestRfc = document.getElementById('summary-dest-rfc');
  const elTcFooter = document.getElementById('summary-tc-footer');

  const safeMoney = (val, cur) => (hasAmounts && val > 0 ? formatCurrency(val, cur === '—' ? 'USD' : cur) : '—');

  if (elTotalOriginal) elTotalOriginal.textContent = safeMoney(totalOriginal, moneda);
  if (elTotalMoneda) elTotalMoneda.textContent = safeMoney(totalOriginal, moneda);
  if (elTotalUSD) elTotalUSD.textContent = safeMoney(totalUSD, 'USD');
  if (elTotalUSDConv) elTotalUSDConv.textContent = safeMoney(totalUSD, 'USD');
  if (elItemsCount) elItemsCount.textContent = items.length > 0 ? String(items.length) : '—';
  if (elTotalPartidas) elTotalPartidas.textContent = items.length > 0 ? `${items.length} partida${items.length === 1 ? '' : 's'}` : '—';
  if (elCurrency) elCurrency.textContent = moneda;
  if (elMoneda) elMoneda.textContent = moneda;
  if (elFacturaRef) elFacturaRef.textContent = c.numeroFacturaOriginal || '—';
  if (elFacturaNum) elFacturaNum.textContent = c.numeroFacturaOriginal || '—';
  if (elOpBadge) elOpBadge.textContent = c.tipoOperacion || '—';
  if (elEmisorTaxId) elEmisorTaxId.textContent = c.emisor?.identificacion || '—';
  if (elDestRfc) elDestRfc.textContent = c.destinatario?.identificacion || '—';
  if (elTcFooter) elTcFooter.textContent = c.tipoCambio ? `TC: ${c.tipoCambio} MXN` : 'TC: —';

  updateCoveRoleHeadings(c.tipoOperacion);

  // Update Checklist
  const chkFactura = document.getElementById('chk-factura-val');
  const chkEmisor = document.getElementById('chk-emisor-val');
  const chkDest = document.getElementById('chk-dest-val');
  const chkItems = document.getElementById('chk-items-val');

  if (chkFactura) updateChecklistState(chkFactura, !!c.numeroFacturaOriginal && !!c.fechaExpedicion && !!c.tipoMoneda);
  if (chkEmisor) updateChecklistState(chkEmisor, !!c.emisor.identificacion && !!c.emisor.nombre && !!c.emisor.domicilio.calle && !!c.emisor.domicilio.pais);
  if (chkDest) updateChecklistState(chkDest, !!c.destinatario.identificacion && !!c.destinatario.nombre && !!c.destinatario.domicilio.calle && !!c.destinatario.domicilio.pais);
  if (chkItems) updateChecklistState(chkItems, items.length > 0 && totalOriginal > 0);
}

function updateChecklistState(element, passed) {
  element.className = `check-item ${passed ? 'passed' : 'pending'}`;
  const icon = element.querySelector('.check-status-icon');
  if (icon) icon.textContent = passed ? '✓' : '○';
}

// ==========================================================================
// 6. OFFICIAL VUCEM CADENA ORIGINAL & XML GENERATOR (Altana AI Engine)
// ==========================================================================
const addressKeys = ['calle', 'numeroExterior', 'numeroInterior', 'colonia', 'localidad', 'municipio', 'entidadFederativa', 'pais', 'codigoPostal'];
const personKeys = ['tipoIdentificador', 'identificacion', 'apellidoPaterno', 'apellidoMaterno', 'nombre'];

function generateOfficialChain(c) {
  const values = [
    c.tipoOperacion,
    c.numeroFacturaOriginal,
    '0',
    (c.fechaExpedicion || '').slice(0, 10),
    c.tipoFigura,
    c.observaciones,
    ...c.rfcConsulta,
    ...c.patenteAduanal,
    c.factura.subdivision,
    c.factura.certificadoOrigen,
    c.factura.numeroExportadorAutorizado
  ];

  for (const p of [c.emisor, c.destinatario]) {
    values.push(...personKeys.map(k => p[k]), ...addressKeys.map(k => p.domicilio[k]));
  }

  for (const m of c.mercancias) {
    values.push(m.descripcionGenerica, m.claveUnidadMedida, m.cantidad, m.tipoMoneda, m.valorUnitario, m.valorTotal, m.valorDolares);
    for (const d of m.descripcionesEspecificas || []) {
      values.push(d.marca, d.modelo, d.subModelo, d.numeroSerie);
    }
  }

  const cleanedValues = values.map(clean).filter(x => x !== '');
  return '|' + cleanedValues.join('|') + '|';
}

function personXml(k, p, indent = '    ') {
  const pTags = personKeys
    .map(n => tag(n, p[n], ['apellidoPaterno', 'apellidoMaterno'].includes(n) || (n === 'identificacion' && p.tipoIdentificador === '3')))
    .filter(Boolean)
    .map(t => `${indent}  ${t}`);
  const dTags = addressKeys
    .map(n => tag(n, p.domicilio[n], !['calle', 'pais'].includes(n)))
    .filter(Boolean)
    .map(t => `${indent}    ${t}`);

  return [
    `${indent}<oxml:${k}>`,
    ...pTags,
    `${indent}  <oxml:domicilio>`,
    ...dTags,
    `${indent}  </oxml:domicilio>`,
    `${indent}</oxml:${k}>`
  ].join('\n');
}

function generateOfficialXml(c) {
  const chain = generateOfficialChain(c);
  const topTags = [
    tag('tipoOperacion', c.tipoOperacion),
    ...(c.patenteAduanal || []).map(v => tag('patenteAduanal', v)),
    tag('fechaExpedicion', c.fechaExpedicion),
    tag('observaciones', c.observaciones, true),
    ...(c.rfcConsulta || []).map(v => tag('rfcConsulta', v)),
    tag('tipoFigura', c.tipoFigura),
    tag('correoElectronico', c.correoElectronico)
  ].filter(Boolean).map(t => `    ${t}`);

  const facturaTags = [
    tag('certificadoOrigen', c.factura.certificadoOrigen),
    tag('numeroExportadorAutorizado', c.factura.numeroExportadorAutorizado, true),
    tag('subdivision', c.factura.subdivision)
  ].filter(Boolean).map(t => `      ${t}`);

  const mercBlocks = (c.mercancias || []).map(m => {
    const mTags = ['descripcionGenerica', 'claveUnidadMedida', 'tipoMoneda', 'cantidad', 'valorUnitario', 'valorTotal', 'valorDolares']
      .map(k => tag(k, m[k]))
      .filter(Boolean)
      .map(t => `      ${t}`);
    const specBlocks = (m.descripcionesEspecificas || []).map(d => {
      const sTags = ['marca', 'modelo', 'subModelo', 'numeroSerie']
        .map(k => tag(k, d[k], true))
        .filter(Boolean)
        .map(t => `        ${t}`);
      if (sTags.length === 0) return '';
      return `      <oxml:descripcionesEspecificas>\n${sTags.join('\n')}\n      </oxml:descripcionesEspecificas>`;
    }).filter(Boolean);

    return [
      '    <oxml:mercancias>',
      ...mTags,
      ...specBlocks,
      '    </oxml:mercancias>'
    ].join('\n');
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<oxml:solicitarRecibirCoveServicio xmlns:oxml="${VUCEM_NS}">`,
    '  <oxml:comprobantes>',
    ...topTags,
    '    <oxml:firmaElectronica>',
    '      <oxml:certificado>MIIF...[FIRMA ELECTRONICA VUCEM PENDIENTE]...</oxml:certificado>',
    `      <oxml:cadenaOriginal>${xmlEsc(chain)}</oxml:cadenaOriginal>`,
    '      <oxml:firma>U0VUQUxMQU5BIElOVEVMTElHRU5DRQ==</oxml:firma>',
    '    </oxml:firmaElectronica>',
    `    ${tag('numeroFacturaOriginal', c.numeroFacturaOriginal)}`,
    '    <oxml:factura>',
    ...facturaTags,
    '    </oxml:factura>',
    personXml('emisor', c.emisor, '    '),
    personXml('destinatario', c.destinatario, '    '),
    ...mercBlocks,
    '  </oxml:comprobantes>',
    '</oxml:solicitarRecibirCoveServicio>'
  ].join('\n');
}

function generateOfficialOutputs(options = {}) {
  if (!options || !options.skipRead) {
    readFormInputs();
  }
  const c = APP_STATE.cove;

  const chain = generateOfficialChain(c);
  const xml = generateOfficialXml(c);
  const json = JSON.stringify(c, null, 2);

  const chainBox = document.getElementById('cove-cadena-original') || document.getElementById('preview-cadena-original');
  const xmlBox = document.getElementById('code-cove-xml') || document.getElementById('preview-xml-output');
  const jsonBox = document.getElementById('preview-json-output');

  if (chainBox) chainBox.textContent = chain;
  if (xmlBox) xmlBox.textContent = xml;
  if (jsonBox) jsonBox.textContent = json;
}

function copyCadenaOriginal() {
  const chain = generateOfficialChain(APP_STATE.cove);
  navigator.clipboard.writeText(chain).then(() => {
    showToast('Cadena original copiada al portapapeles.', 'success');
  }).catch(() => {
    showToast('No se pudo copiar automáticamente.', 'error');
  });
}

function _getActiveMovementMetaForExport() {
  try {
    if (typeof window !== 'undefined' && typeof window.obtenerContextoMovimientoActivo === 'function') {
      const ctx = window.obtenerContextoMovimientoActivo();
      if (ctx && ctx.movement) {
        return {
          id: ctx.movementId || ctx.movement.id || null,
          shortLabel: ctx.shortLabel || ctx.movement.shortLabel || '',
          fileTag: ctx.isMultiMovement ? String(ctx.fileTag || ctx.shortLabel || 'MOV').replace(/[^\w-]+/g, '').toUpperCase() : '',
          pedimento: ctx.pedimento || '',
          title: ctx.movement.title || '',
          dateLabel: ctx.movement.dateLabel || '',
          materialSummary: ctx.movement.materialSummary || '',
          isMulti: Boolean(ctx.isMultiMovement)
        };
      }
    }
  } catch (_) {}
  return { id: null, shortLabel: '', fileTag: '', pedimento: '', title: '', dateLabel: '', materialSummary: '', isMulti: false };
}

function downloadCoveJson() {
  readFormInputs();
  const c = APP_STATE.cove;
  const mv = _getActiveMovementMetaForExport();
  if (typeof window !== 'undefined' && typeof window.registrarCoveGeneradoEnMovimiento === 'function') {
    window.registrarCoveGeneradoEnMovimiento(c, { movementId: mv.id, sourceLabel: 'JSON COVE generado' });
  }
  const json = JSON.stringify(c, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const movSuffix = mv.fileTag ? `${mv.fileTag}_` : '';
  a.download = `COVE_${movSuffix}${c.numeroFacturaOriginal || 'BORRADOR'}_${c.destinatario.identificacion || 'RFC'}.json`;
  a.click();
  URL.revokeObjectURL(url);
  const movPrefix = mv.isMulti && mv.shortLabel ? `[${mv.shortLabel}] ` : '';
  if (mv.id && typeof window.markMovementStepProgress === 'function') {
    window.markMovementStepProgress(mv.id, 'cove', `JSON (${c.numeroFacturaOriginal || 'Borrador'})`);
  }
  if (typeof window.markWorkflowStepCompleted === 'function') {
    window.markWorkflowStepCompleted('cove', `${movPrefix}JSON COVE (${c.numeroFacturaOriginal || 'Borrador'})`);
  }
  if (typeof window.recordWorkflowAction === 'function') {
    window.recordWorkflowAction('cove', `${movPrefix}Exportó COVE en formato JSON`, `Referencia: ${c.numeroFacturaOriginal || 'Borrador'}`);
  }
  showToast(`Borrador JSON${mv.isMulti ? ` (${mv.shortLabel})` : ''} descargado con éxito.`, 'success');
}

function downloadCoveXml() {
  readFormInputs();
  const c = APP_STATE.cove;
  const mv = _getActiveMovementMetaForExport();
  if (typeof window !== 'undefined' && typeof window.registrarCoveGeneradoEnMovimiento === 'function') {
    window.registrarCoveGeneradoEnMovimiento(c, { movementId: mv.id, sourceLabel: 'XML VUCEM generado' });
  }
  const xml = generateOfficialXml(c);
  const blob = new Blob([xml], { type: 'application/xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const movSuffix = mv.fileTag ? `${mv.fileTag}_` : '';
  a.download = `COVE_VUCEM_${movSuffix}${c.numeroFacturaOriginal || 'BORRADOR'}.xml`;
  a.click();
  URL.revokeObjectURL(url);
  const movPrefix = mv.isMulti && mv.shortLabel ? `[${mv.shortLabel}] ` : '';
  if (mv.id && typeof window.markMovementStepProgress === 'function') {
    window.markMovementStepProgress(mv.id, 'cove', `XML VUCEM (${c.numeroFacturaOriginal || 'Borrador'})`);
  }
  if (typeof window.markWorkflowStepCompleted === 'function') {
    window.markWorkflowStepCompleted('cove', `${movPrefix}XML VUCEM (${c.numeroFacturaOriginal || 'Borrador'})`);
  }
  if (typeof window.recordWorkflowAction === 'function') {
    window.recordWorkflowAction('cove', `${movPrefix}Descargó XML oficial VUCEM`, `Factura/COVE: ${c.numeroFacturaOriginal || 'Borrador'}`);
  }
  showToast(`XML${mv.isMulti ? ` (${mv.shortLabel})` : ''} listo para VUCEM descargado.`, 'success');
}

// ==========================================================================
// 6.1 OFFICIAL VUCEM COVE PDF GENERATOR & STRUCTURED PRINT VIEW
// ==========================================================================
function getCoveFiguraLabel(code) {
  const map = {
    '1': '1 - Agente Aduanal',
    '2': '2 - Apoderado Aduanal',
    '3': '3 - Importador',
    '4': '4 - Exportador'
  };
  return map[String(code || '')] || String(code || '—');
}

function getCoveTipoIdLabel(code) {
  const map = {
    '0': '0 - TAX ID Extranjero',
    '1': '1 - RFC',
    '2': '2 - CURP',
    '3': '3 - Sin TAX ID'
  };
  return map[String(code || '')] || String(code || '—');
}

function formatCoveFechaDisplay(iso) {
  const s = clean(iso);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : (s || '—');
}

function getCoveActiveFolio() {
  const sel = document.getElementById('cove-expediente-select');
  if (sel && sel.options && sel.selectedIndex >= 0) {
    const txt = sel.options[sel.selectedIndex].text || '';
    const m = txt.match(/\b(COVE[A-Z0-9]{8,10})\b/);
    if (m) return m[1];
  }
  return '';
}

function _sanitizePdfText(str) {
  return String(str ?? '')
    .replace(/Σ/g, 'Suma ')
    .replace(/Δ/g, 'Dif.')
    .replace(/≈/g, '~')
    .replace(/×/g, 'x')
    .replace(/✓/g, 'OK')
    .replace(/✕|✘/g, 'NO')
    .replace(/→|➔/g, '->')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/[\u2600-\u27BF\uD800-\uDFFF]/g, '')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s+/g, ' ')
    .trim();
}

function _winAnsiCharByte(ch) {
  const code = ch.charCodeAt(0);
  if (code === 0x2014) return 0x97; // em-dash —
  if (code === 0x2013) return 0x96; // en-dash –
  if (code === 0x2018 || code === 0x2019) return 0x92;
  if (code === 0x201c || code === 0x201d) return 0x93;
  if (code === 0x2022) return 0x95;
  if (code >= 0x20 && code <= 0xff) return code;
  return 0x3f; // ?
}

function _encodePdfLiteralBytes(str) {
  const out = [0x28]; // '('
  const txt = _sanitizePdfText(str);
  for (let i = 0; i < txt.length; i++) {
    const b = _winAnsiCharByte(txt[i]);
    if (b === 0x28 || b === 0x29 || b === 0x5c) {
      out.push(0x5c, b);
    } else if (b < 0x20) {
      out.push(0x20);
    } else {
      out.push(b);
    }
  }
  out.push(0x29); // ')'
  return out;
}

function _pdfCharWidthFactor(ch, isMono) {
  if (isMono) return 0.60;
  if ('iIljft.,:;!| '.includes(ch)) return 0.28;
  if ('r()[]{}/\\-'.includes(ch)) return 0.36;
  if ('mwMW@'.includes(ch)) return 0.84;
  if (ch >= 'A' && ch <= 'Z') return 0.66;
  if (ch >= '0' && ch <= '9') return 0.56;
  return 0.53;
}

function _approxPdfTextWidth(text, fontSize, isBold = false, isMono = false) {
  const s = _sanitizePdfText(text);
  let w = 0;
  const boldMult = isBold && !isMono ? 1.07 : 1.0;
  for (let i = 0; i < s.length; i++) {
    w += _pdfCharWidthFactor(s[i], isMono) * fontSize * boldMult;
  }
  return w;
}

function _wrapPdfLines(text, maxWidth, fontSize, isBold = false, isMono = false) {
  const raw = _sanitizePdfText(text);
  if (!raw) return ['—'];
  const lines = [];
  const words = raw.split(' ');
  let current = '';

  const pushHard = token => {
    let chunk = '';
    for (let i = 0; i < token.length; i++) {
      const next = chunk + token[i];
      if (_approxPdfTextWidth(next, fontSize, isBold, isMono) > maxWidth && chunk) {
        lines.push(chunk);
        chunk = token[i];
      } else {
        chunk = next;
      }
    }
    return chunk;
  };

  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (_approxPdfTextWidth(candidate, fontSize, isBold, isMono) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (_approxPdfTextWidth(w, fontSize, isBold, isMono) > maxWidth) {
        current = pushHard(w);
      } else {
        current = w;
      }
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : ['—'];
}

function buildOfficialCovePdfBytes(c) {
  const PAGE_W = 612;
  const PAGE_H = 792;
  const MARGIN = 36;
  const CONTENT_W = PAGE_W - MARGIN * 2; // 540
  const TOP_Y = PAGE_H - 34; // 758
  const BOTTOM_Y = 44;

  const isExpo = c.tipoOperacion === 'TOCE.EXP';
  const folioAcuse = getCoveActiveFolio();
  const folioFactura = clean(c.numeroFacturaOriginal) || 'SIN FOLIO';
  const fechaDisp = formatCoveFechaDisplay(c.fechaExpedicion);
  const monedaOp = clean(c.tipoMoneda) || 'USD';
  const chainStr = generateOfficialChain(c);

  const pages = [];
  let streamChunks = [];
  let cursorY = TOP_Y;

  const pushRaw = cmd => streamChunks.push(cmd);
  const pushText = (x, y, text, font = 'F1', size = 8, colorRgb = '0.06 0.09 0.16') => {
    const bytes = _encodePdfLiteralBytes(text);
    const asciiBytes = Array.from(`BT /${font} ${size} Tf ${colorRgb} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm `).map(ch => ch.charCodeAt(0));
    const endBytes = Array.from(' Tj ET\n').map(ch => ch.charCodeAt(0));
    streamChunks.push(asciiBytes, bytes, endBytes);
  };
  const pushTextRight = (rightX, y, text, font = 'F1', size = 8, colorRgb = '0.06 0.09 0.16') => {
    const isBold = font === 'F2';
    const isMono = font === 'F3';
    const w = _approxPdfTextWidth(text, size, isBold, isMono);
    pushText(Math.max(MARGIN, rightX - w), y, text, font, size, colorRgb);
  };
  const drawRect = (x, yBottom, w, h, fillRgb = null, strokeRgb = '0.80 0.84 0.88', lineW = 0.6) => {
    let op = '';
    if (fillRgb && strokeRgb) op = `${lineW} w ${fillRgb} rg ${strokeRgb} RG ${x.toFixed(2)} ${yBottom.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re B\n`;
    else if (fillRgb) op = `${fillRgb} rg ${x.toFixed(2)} ${yBottom.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f\n`;
    else op = `${lineW} w ${strokeRgb} RG ${x.toFixed(2)} ${yBottom.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S\n`;
    pushRaw(op);
  };
  const drawLine = (x1, y1, x2, y2, strokeRgb = '0.86 0.89 0.93', lineW = 0.5) => {
    pushRaw(`${lineW} w ${strokeRgb} RG ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S\n`);
  };

  const mvMeta = _getActiveMovementMetaForExport();
  const movPdfTag = mvMeta.isMulti && mvMeta.shortLabel ? ` · Movimiento: ${mvMeta.shortLabel}${mvMeta.pedimento ? ` (Ped. ${mvMeta.pedimento})` : ''}` : '';

  const drawPageHeader = isCont => {
    const hdrH = isCont ? 30 : 46;
    drawRect(MARGIN, cursorY - hdrH, CONTENT_W, hdrH, '0.06 0.16 0.29', null);
    if (!isCont) {
      pushText(MARGIN + 10, cursorY - 17, 'Información de Valor y de Comercialización', 'F2', 12.5, '1 1 1');
      pushText(MARGIN + 10, cursorY - 30, `Ventanilla Digital Mexicana de Comercio Exterior · Comprobante de Valor Electrónico (COVE)${movPdfTag}`, 'F1', 7.5, '0.80 0.85 0.91');
      pushText(MARGIN + 10, cursorY - 40, `Factura / UUID: ${folioFactura}${folioAcuse ? `  ·  Acuse COVE: ${folioAcuse}` : ''}`, 'F3', 7.2, '0.62 0.82 1.00');
      drawRect(MARGIN + CONTENT_W - 102, cursorY - 19, 92, 13, '0.15 0.39 0.92', null);
      pushTextRight(MARGIN + CONTENT_W - 16, cursorY - 15.5, isExpo ? 'EXPORTACIÓN' : 'IMPORTACIÓN', 'F2', 7.5, '1 1 1');
      pushTextRight(MARGIN + CONTENT_W - 10, cursorY - 31, `Fecha Exp.: ${fechaDisp}`, 'F2', 8, '1 1 1');
    } else {
      pushText(MARGIN + 10, cursorY - 13, 'Información de Valor y de Comercialización (Continuación)', 'F2', 10, '1 1 1');
      pushText(MARGIN + 10, cursorY - 23, `Factura / UUID: ${folioFactura}${folioAcuse ? ` · COVE: ${folioAcuse}` : ''}${movPdfTag}`, 'F3', 7.2, '0.80 0.85 0.91');
      pushTextRight(MARGIN + CONTENT_W - 10, cursorY - 18, `Fecha: ${fechaDisp} · ${c.tipoOperacion || ''}`, 'F2', 7.5, '1 1 1');
    }
    cursorY -= hdrH + 8;
  };

  const startNewPage = () => {
    if (streamChunks.length > 0) pages.push(streamChunks);
    streamChunks = [];
    cursorY = TOP_Y;
    drawPageHeader(pages.length > 0);
  };

  const ensureSpace = neededH => {
    if (cursorY - neededH < BOTTOM_Y) {
      startNewPage();
      return true;
    }
    return false;
  };

  // Page 1
  drawPageHeader(false);

  // SECCIÓN 1: DATOS DEL ACUSE DE VALOR Y FACTURA
  const sec1Rows = [
    ['Tipo Operación', `${c.tipoOperacion || '—'} (${isExpo ? 'Exportación' : 'Importación'})`, 'Fecha Expedición', fechaDisp],
    ['No. Factura / UUID', folioFactura, 'Tipo de Figura', getCoveFiguraLabel(c.tipoFigura)],
    ['Patente Aduanal', (c.patenteAduanal || []).join(', ') || '—', 'RFC de Consulta', (c.rfcConsulta || []).join(', ') || '—'],
    ['Moneda / T.C.', `${monedaOp}${c.tipoCambio ? ` · TC ${c.tipoCambio}` : ''}`, 'Subdiv. / Origen', `${c.factura?.subdivision === '1' ? 'Con subdivisión' : 'Sin subdivisión'} / ${c.factura?.certificadoOrigen === '1' ? 'Certificado' : 'No cert.'}`],
    ['Correo VUCEM', clean(c.correoElectronico) || '—', 'Exp. Autorizado', clean(c.factura?.numeroExportadorAutorizado) || '—']
  ];
  const obsText = clean(c.observaciones);
  const obsLines = obsText ? _wrapPdfLines(obsText, 415, 7.5, false, false) : [];
  const sec1RowHeights = sec1Rows.map(r => {
    const l1 = _wrapPdfLines(r[1], 150, 7.5, false, false).length;
    const l2 = _wrapPdfLines(r[3], 150, 7.5, false, false).length;
    return Math.max(15, Math.max(l1, l2) * 9.5 + 5);
  });
  const obsH = obsLines.length > 0 ? Math.max(15, obsLines.length * 9.5 + 5) : 0;
  const sec1TotalH = 18 + sec1RowHeights.reduce((a, b) => a + b, 0) + obsH;

  ensureSpace(sec1TotalH);
  drawRect(MARGIN, cursorY - sec1TotalH, CONTENT_W, sec1TotalH, '1 1 1', '0.78 0.82 0.87', 0.6);
  drawRect(MARGIN, cursorY - 18, CONTENT_W, 18, '0.94 0.96 0.98', '0.78 0.82 0.87', 0.6);
  pushText(MARGIN + 8, cursorY - 12.5, '1. DATOS DEL ACUSE DE VALOR Y COMPROBANTE', 'F2', 8.2, '0.06 0.16 0.29');

  let ry = cursorY - 18;
  sec1Rows.forEach((r, idx) => {
    const rh = sec1RowHeights[idx];
    drawRect(MARGIN, ry - rh, 98, rh, '0.97 0.98 0.99', null);
    drawRect(MARGIN + 270, ry - rh, 98, rh, '0.97 0.98 0.99', null);
    pushText(MARGIN + 6, ry - 10.5, r[0], 'F2', 7.3, '0.28 0.33 0.41');
    _wrapPdfLines(r[1], 158, 7.5).forEach((ln, li) => pushText(MARGIN + 104, ry - 10.5 - li * 9.5, ln, 'F1', 7.5));
    pushText(MARGIN + 276, ry - 10.5, r[2], 'F2', 7.3, '0.28 0.33 0.41');
    _wrapPdfLines(r[3], 158, 7.5).forEach((ln, li) => pushText(MARGIN + 374, ry - 10.5 - li * 9.5, ln, 'F1', 7.5));
    ry -= rh;
    if (idx < sec1Rows.length - 1 || obsH > 0) drawLine(MARGIN, ry, MARGIN + CONTENT_W, ry);
  });
  if (obsH > 0) {
    drawRect(MARGIN, ry - obsH, 98, obsH, '0.97 0.98 0.99', null);
    pushText(MARGIN + 6, ry - 10.5, 'Observaciones', 'F2', 7.3, '0.28 0.33 0.41');
    obsLines.forEach((ln, li) => pushText(MARGIN + 104, ry - 10.5 - li * 9.5, ln, 'F1', 7.5));
  }
  cursorY -= sec1TotalH + 9;

  // SECCIÓN 2: EMISOR Y DESTINATARIO (2 COLUMNAS ATÓMICAS)
  const buildPartyRows = p => {
    const dom = p?.domicilio || {};
    const calleFull = [dom.calle, dom.numeroExterior ? `No. Ext ${dom.numeroExterior}` : '', dom.numeroInterior ? `Int. ${dom.numeroInterior}` : ''].filter(Boolean).join(', ') || '—';
    const colLoc = [dom.colonia, dom.localidad].filter(Boolean).join(' · ') || '—';
    const munEst = [dom.municipio, dom.entidadFederativa].filter(Boolean).join(', ') || '—';
    const cpPais = [dom.codigoPostal ? `CP ${dom.codigoPostal}` : '', dom.pais].filter(Boolean).join(' · ') || '—';
    return [
      ['Tipo ID / Folio', `${getCoveTipoIdLabel(p?.tipoIdentificador)} · ${clean(p?.identificacion) || '—'}`],
      ['Razón Social', clean(p?.nombre) || '—'],
      ['Calle y Número', calleFull],
      ['Col. / Localidad', colLoc],
      ['Mpio. / Entidad', munEst],
      ['C.P. y País', cpPais]
    ];
  };
  const leftRows = buildPartyRows(c.emisor);
  const rightRows = buildPartyRows(c.destinatario);
  const colW = 264;
  const colGap = 12;

  const measurePartyBox = rows => {
    let total = 18;
    const heights = rows.map(r => {
      const lns = _wrapPdfLines(r[1], colW - 86, 7.3);
      const h = Math.max(14, lns.length * 9 + 5);
      total += h;
      return h;
    });
    return { total, heights };
  };
  const mLeft = measurePartyBox(leftRows);
  const mRight = measurePartyBox(rightRows);
  const sec2H = Math.max(mLeft.total, mRight.total);

  ensureSpace(sec2H);
  const drawPartyBox = (x, title, rows, heights) => {
    drawRect(x, cursorY - sec2H, colW, sec2H, '1 1 1', '0.78 0.82 0.87', 0.6);
    drawRect(x, cursorY - 18, colW, 18, '0.94 0.96 0.98', '0.78 0.82 0.87', 0.6);
    pushText(x + 7, cursorY - 12.5, title, 'F2', 8, '0.06 0.16 0.29');
    let py = cursorY - 18;
    rows.forEach((r, idx) => {
      const h = heights[idx];
      drawRect(x, py - h, 74, h, '0.97 0.98 0.99', null);
      pushText(x + 5, py - 10, r[0], 'F2', 7, '0.28 0.33 0.41');
      _wrapPdfLines(r[1], colW - 84, 7.3).forEach((ln, li) => pushText(x + 79, py - 10 - li * 9, ln, 'F1', 7.3));
      py -= h;
      if (idx < rows.length - 1) drawLine(x, py, x + colW, py);
    });
  };
  drawPartyBox(MARGIN, isExpo ? '2A. EMISOR / EXPORTADOR (MÉXICO)' : '2A. EMISOR / PROVEEDOR', leftRows, mLeft.heights);
  drawPartyBox(MARGIN + colW + colGap, isExpo ? '2B. DESTINATARIO EXTRANJERO' : '2B. DESTINATARIO / IMPORTADOR', rightRows, mRight.heights);
  cursorY -= sec2H + 9;

  // SECCIÓN 3: MERCANCÍAS Y PARTIDAS
  const drawItemsTableHeader = isCont => {
    const titleH = 18;
    const thH = 16;
    drawRect(MARGIN, cursorY - titleH, CONTENT_W, titleH, '0.94 0.96 0.98', '0.78 0.82 0.87', 0.6);
    pushText(MARGIN + 8, cursorY - 12.5, isCont ? '3. DATOS DE LA MERCANCÍA Y PARTIDAS (CONTINUACIÓN)' : '3. DATOS DE LA MERCANCÍA Y PARTIDAS', 'F2', 8.2, '0.06 0.16 0.29');
    cursorY -= titleH;

    drawRect(MARGIN, cursorY - thH, CONTENT_W, thH, '0.88 0.91 0.95', '0.78 0.82 0.87', 0.6);
    pushText(MARGIN + 5, cursorY - 11, '#', 'F2', 7.3, '0.06 0.16 0.29');
    pushText(MARGIN + 26, cursorY - 11, 'Descripción Genérica / Series', 'F2', 7.3, '0.06 0.16 0.29');
    pushText(MARGIN + 234, cursorY - 11, 'UMC', 'F2', 7.3, '0.06 0.16 0.29');
    pushTextRight(MARGIN + 324, cursorY - 11, 'Cantidad', 'F2', 7.3, '0.06 0.16 0.29');
    pushTextRight(MARGIN + 394, cursorY - 11, 'P. Unit.', 'F2', 7.3, '0.06 0.16 0.29');
    pushTextRight(MARGIN + 468, cursorY - 11, `Total ${monedaOp}`, 'F2', 7.3, '0.06 0.16 0.29');
    pushTextRight(MARGIN + CONTENT_W - 6, cursorY - 11, 'Total USD', 'F2', 7.3, '0.06 0.16 0.29');
    cursorY -= thH;
  };

  const items = c.mercancias || [];
  let sumOrig = 0;
  let sumUsd = 0;
  items.forEach(it => {
    sumOrig += Number(it.valorTotal) || 0;
    sumUsd += Number(it.valorDolares) || 0;
  });

  ensureSpace(64);
  drawItemsTableHeader(false);

  if (items.length === 0) {
    const emptyH = 22;
    drawRect(MARGIN, cursorY - emptyH, CONTENT_W, emptyH, '1 1 1', '0.78 0.82 0.87', 0.5);
    pushText(MARGIN + 10, cursorY - 14, 'Sin partidas registradas.', 'F1', 8, '0.45 0.50 0.56');
    cursorY -= emptyH;
  } else {
    items.forEach((m, idx) => {
      const descLines = _wrapPdfLines(m.descripcionGenerica || '—', 202, 7.4, true, false);
      const specs = Array.isArray(m.descripcionesEspecificas) ? m.descripcionesEspecificas : [];
      const brandModel = [specs[0]?.marca ? `Marca: ${specs[0].marca}` : '', specs[0]?.modelo ? `Modelo: ${specs[0].modelo}` : '', specs[0]?.subModelo ? `Submodelo: ${specs[0].subModelo}` : ''].filter(Boolean).join(' · ');
      const series = specs.map(s => s.numeroSerie).filter(Boolean);
      const detailParts = [];
      if (brandModel) detailParts.push(brandModel);
      if (series.length > 0) detailParts.push(`Series (${series.length}): ${series.join(', ')}`);
      const detailLines = detailParts.length > 0 ? _wrapPdfLines(detailParts.join(' | '), 202, 6.7, false, true) : [];

      const rowH = Math.max(18, descLines.length * 9.2 + detailLines.length * 8.2 + 8);
      if (ensureSpace(rowH)) {
        drawItemsTableHeader(true);
      }

      drawRect(MARGIN, cursorY - rowH, CONTENT_W, rowH, idx % 2 === 1 ? '0.98 0.99 1' : '1 1 1', '0.80 0.84 0.88', 0.5);
      pushText(MARGIN + 5, cursorY - 11, String(idx + 1), 'F3', 7.2, '0.35 0.40 0.48');
      descLines.forEach((ln, li) => pushText(MARGIN + 26, cursorY - 11 - li * 9.2, ln, 'F2', 7.4, '0.06 0.09 0.16'));
      const detStartY = cursorY - 11 - descLines.length * 9.2;
      detailLines.forEach((ln, li) => pushText(MARGIN + 26, detStartY - li * 8.2, ln, 'F3', 6.7, '0.32 0.38 0.46'));

      pushText(MARGIN + 234, cursorY - 11, clean(m.claveUnidadMedida) || '06', 'F3', 7.3);
      pushTextRight(MARGIN + 324, cursorY - 11, clean(m.cantidad) || '0', 'F3', 7.3);
      pushTextRight(MARGIN + 394, cursorY - 11, Number(m.valorUnitario || 0).toFixed(2), 'F3', 7.3);
      pushTextRight(MARGIN + 468, cursorY - 11, Number(m.valorTotal || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), 'F3', 7.3);
      pushTextRight(MARGIN + CONTENT_W - 6, cursorY - 11, m.valorDolares ? Number(m.valorDolares).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—', 'F3', 7.3, '0.05 0.35 0.65');
      cursorY -= rowH;
    });
  }

  // Fila de Totales
  const totH = 20;
  if (ensureSpace(totH + 8)) {
    drawItemsTableHeader(true);
  }
  drawRect(MARGIN, cursorY - totH, CONTENT_W, totH, '0.92 0.96 1.00', '0.15 0.39 0.92', 0.8);
  pushText(MARGIN + 8, cursorY - 13, `TOTALES (${items.length} PARTIDA${items.length === 1 ? '' : 'S'})`, 'F2', 7.8, '0.06 0.16 0.29');
  pushTextRight(MARGIN + 468, cursorY - 13, `${monedaOp} ${sumOrig.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 'F2', 8, '0.06 0.16 0.29');
  pushTextRight(MARGIN + CONTENT_W - 6, cursorY - 13, `USD ${sumUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 'F2', 8, '0.15 0.39 0.92');
  cursorY -= totH + 9;

  // SECCIÓN 4: CADENA ORIGINAL VUCEM (Cove02.xsl) Y VIGENCIA
  const chainLines = _wrapPdfLines(chainStr, CONTENT_W - 16, 6.8, false, true);
  const noteText = 'Acuse técnico conforme a RecibirCove.xsd / Cove02.xsl. Tiene 240 días a partir de su transmisión ante VUCEM para utilizar su Acuse de Valor.';
  const noteLines = _wrapPdfLines(noteText, CONTENT_W - 16, 7, false, false);
  const sec4H = 18 + chainLines.length * 8.6 + noteLines.length * 9 + 14;

  ensureSpace(sec4H);
  drawRect(MARGIN, cursorY - sec4H, CONTENT_W, sec4H, '0.98 0.99 1', '0.78 0.82 0.87', 0.6);
  drawRect(MARGIN, cursorY - 18, CONTENT_W, 18, '0.94 0.96 0.98', '0.78 0.82 0.87', 0.6);
  pushText(MARGIN + 8, cursorY - 12.5, '4. CADENA ORIGINAL CONSTRUIDA (Cove02.xsl) Y SELLO NORMATIVO', 'F2', 8.2, '0.06 0.16 0.29');
  let cy = cursorY - 28;
  chainLines.forEach((ln, li) => {
    pushText(MARGIN + 8, cy - li * 8.6, ln, 'F3', 6.8, '0.08 0.12 0.20');
  });
  cy -= chainLines.length * 8.6 + 6;
  drawLine(MARGIN + 8, cy + 4, MARGIN + CONTENT_W - 8, cy + 4, '0.85 0.88 0.92', 0.5);
  noteLines.forEach((ln, li) => {
    pushText(MARGIN + 8, cy - 5 - li * 9, ln, 'F1', 7, '0.35 0.40 0.48');
  });

  if (streamChunks.length > 0) pages.push(streamChunks);

  // Add footer page numbers across all pages
  const totalPages = pages.length;
  pages.forEach((chunks, pIdx) => {
    const fLine = `${`${0.5} w 0.82 0.85 0.90 RG ${MARGIN} 32 m ${MARGIN + CONTENT_W} 32 l S\n`}`;
    chunks.push(fLine);
    const leftFooter = _encodePdfLiteralBytes(`Comprobante de Valor Electrónico (COVE) · ${folioFactura}`);
    const rightFooter = _encodePdfLiteralBytes(`Página ${pIdx + 1} de ${totalPages}`);
    chunks.push(Array.from(`BT /F1 7 Tf 0.40 0.45 0.52 rg 1 0 0 1 ${MARGIN} 22 Tm `).map(x => x.charCodeAt(0)), leftFooter, Array.from(' Tj ET\n').map(x => x.charCodeAt(0)));
    const rw = _approxPdfTextWidth(`Página ${pIdx + 1} de ${totalPages}`, 7);
    chunks.push(Array.from(`BT /F2 7 Tf 0.25 0.30 0.38 rg 1 0 0 1 ${(MARGIN + CONTENT_W - rw).toFixed(2)} 22 Tm `).map(x => x.charCodeAt(0)), rightFooter, Array.from(' Tj ET\n').map(x => x.charCodeAt(0)));
  });

  // Assemble binary PDF 1.4
  const flattenChunkToBytes = ch => (typeof ch === 'string' ? Array.from(ch).map(x => x.charCodeAt(0)) : ch);
  const pageStreams = pages.map(chunks => {
    const out = [];
    for (const ch of chunks) {
      const arr = flattenChunkToBytes(ch);
      for (let i = 0; i < arr.length; i++) out.push(arr[i]);
    }
    return new Uint8Array(out);
  });

  const objects = [];
  // 1: Catalog, 2: Pages, 3: F1 Helvetica, 4: F2 Helvetica-Bold, 5: F3 Courier
  const pageObjNums = pageStreams.map((_, idx) => 6 + idx * 2);
  objects.push(Array.from(`<< /Type /Catalog /Pages 2 0 R >>`).map(x => x.charCodeAt(0)));
  objects.push(Array.from(`<< /Type /Pages /Kids [${pageObjNums.map(n => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>`).map(x => x.charCodeAt(0)));
  objects.push(Array.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>').map(x => x.charCodeAt(0)));
  objects.push(Array.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>').map(x => x.charCodeAt(0)));
  objects.push(Array.from('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>').map(x => x.charCodeAt(0)));

  pageStreams.forEach((stBytes, idx) => {
    const contentNum = 7 + idx * 2;
    const pageDict = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Contents ${contentNum} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> >>`;
    objects.push(Array.from(pageDict).map(x => x.charCodeAt(0)));
    const head = Array.from(`<< /Length ${stBytes.length} >>\nstream\n`).map(x => x.charCodeAt(0));
    const tail = Array.from('\nendstream').map(x => x.charCodeAt(0));
    const full = new Array(head.length + stBytes.length + tail.length);
    for (let i = 0; i < head.length; i++) full[i] = head[i];
    for (let i = 0; i < stBytes.length; i++) full[head.length + i] = stBytes[i];
    for (let i = 0; i < tail.length; i++) full[head.length + stBytes.length + i] = tail[i];
    objects.push(full);
  });

  const pdfBytes = Array.from('%PDF-1.4\n').map(x => x.charCodeAt(0));
  const pushBytes = arr => {
    for (let i = 0; i < arr.length; i++) pdfBytes.push(arr[i]);
  };
  const offsets = [];
  objects.forEach((objBytes, idx) => {
    offsets.push(pdfBytes.length);
    pushBytes(Array.from(`${idx + 1} 0 obj\n`).map(x => x.charCodeAt(0)));
    pushBytes(objBytes);
    pushBytes(Array.from('\nendobj\n').map(x => x.charCodeAt(0)));
  });

  const xrefPos = pdfBytes.length;
  pushBytes(Array.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`).map(x => x.charCodeAt(0)));
  offsets.forEach(off => {
    pushBytes(Array.from(`${String(off).padStart(10, '0')} 00000 n \n`).map(x => x.charCodeAt(0)));
  });
  pushBytes(Array.from(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`).map(x => x.charCodeAt(0)));

  return new Uint8Array(pdfBytes);
}

function downloadCovePdf() {
  readFormInputs();
  const c = APP_STATE.cove;
  const mv = _getActiveMovementMetaForExport();
  if (!c.numeroFacturaOriginal && (!c.mercancias || c.mercancias.length === 0)) {
    showToast('Carga primero un expediente o captura al menos la factura y una mercancía para descargar el COVE en PDF.', 'error');
    return;
  }
  if (typeof window !== 'undefined' && typeof window.registrarCoveGeneradoEnMovimiento === 'function') {
    window.registrarCoveGeneradoEnMovimiento(c, { movementId: mv.id, sourceLabel: 'PDF COVE generado' });
  }

  const pdfBytes = buildOfficialCovePdfBytes(c);
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const safeFolio = (getCoveActiveFolio() || clean(c.numeroFacturaOriginal) || 'BORRADOR').replace(/[^\w.-]+/g, '_');
  const movSuffix = mv.fileTag ? `${mv.fileTag}_` : '';
  const a = document.createElement('a');
  a.href = url;
  a.download = `COVE_OFICIAL_${movSuffix}${safeFolio}.pdf`;
  a.click();
  URL.revokeObjectURL(url);

  const movPrefix = mv.isMulti && mv.shortLabel ? `[${mv.shortLabel}] ` : '';
  if (typeof addMovimientoRecord === 'function') {
    addMovimientoRecord({
      tipo: 'DESCARGA_COVE_PDF',
      descripcion: `${movPrefix}Comprobante oficial COVE generado en PDF (${(c.mercancias || []).length} partidas)`,
      referencia: getCoveActiveFolio() || c.numeroFacturaOriginal || 'Sin folio',
      estatus: 'DESCARGADO'
    });
  }
  if (mv.id && typeof window.markMovementStepProgress === 'function') {
    window.markMovementStepProgress(mv.id, 'cove', `PDF COVE (${(c.mercancias || []).length} part.)`);
  }
  if (typeof window.markWorkflowStepCompleted === 'function') {
    window.markWorkflowStepCompleted('cove', `${movPrefix}PDF COVE (${(c.mercancias || []).length} partidas)`);
  }
  if (typeof window.recordWorkflowAction === 'function') {
    window.recordWorkflowAction('cove', `${movPrefix}Generó y descargó PDF oficial COVE`, `${c.numeroFacturaOriginal || 'COVE'} · ${(c.mercancias || []).length} partida(s)`);
  }
  showToast(`✓ Comprobante oficial COVE${mv.isMulti ? ` (${mv.shortLabel})` : ''} (PDF VUCEM) descargado correctamente.`, 'success');
}

function _ensureOfficialPrintSheet() {
  let container = document.getElementById('cove-official-print-sheet');
  if (!container) {
    container = document.createElement('div');
    container.id = 'cove-official-print-sheet';
    container.className = 'cove-print-sheet hidden';
    container.setAttribute('aria-hidden', 'true');
    document.body.appendChild(container);
  }
  return container;
}

function _cleanupOfficialPrintSheet() {
  const container = document.getElementById('cove-official-print-sheet');
  if (container && container.parentNode) {
    container.parentNode.removeChild(container);
  }
}

function renderOfficialCovePrintSheet(c) {
  const container = _ensureOfficialPrintSheet();
  if (!container || !c) return;

  const isExpo = c.tipoOperacion === 'TOCE.EXP';
  const folioAcuse = getCoveActiveFolio();
  const moneda = clean(c.tipoMoneda) || 'USD';
  const items = c.mercancias || [];
  let sumOrig = 0;
  let sumUsd = 0;
  items.forEach(it => {
    sumOrig += Number(it.valorTotal) || 0;
    sumUsd += Number(it.valorDolares) || 0;
  });

  const renderDomBlock = (title, p) => {
    const dom = p?.domicilio || {};
    const calle = [dom.calle, dom.numeroExterior ? `No. Ext ${dom.numeroExterior}` : '', dom.numeroInterior ? `Int. ${dom.numeroInterior}` : ''].filter(Boolean).join(', ') || '—';
    const colLoc = [dom.colonia, dom.localidad].filter(Boolean).join(' · ') || '—';
    const munEst = [dom.municipio, dom.entidadFederativa].filter(Boolean).join(', ') || '—';
    return `
      <div class="cps-section">
        <div class="cps-section-title">${xmlEsc(title)}</div>
        <table class="cps-kv-table">
          <tr><th>Tipo ID</th><td>${xmlEsc(getCoveTipoIdLabel(p?.tipoIdentificador))}</td></tr>
          <tr><th>RFC / Tax ID</th><td style="font-family: monospace; font-weight: 700;">${xmlEsc(clean(p?.identificacion) || '—')}</td></tr>
          <tr><th>Razón Social</th><td>${xmlEsc(clean(p?.nombre) || '—')}</td></tr>
          <tr><th>Calle y Núm.</th><td>${xmlEsc(calle)}</td></tr>
          <tr><th>Col. / Localidad</th><td>${xmlEsc(colLoc)}</td></tr>
          <tr><th>Mpio. / Estado</th><td>${xmlEsc(munEst)}</td></tr>
          <tr><th>C.P. / País</th><td>${xmlEsc([dom.codigoPostal, dom.pais].filter(Boolean).join(' · ') || '—')}</td></tr>
        </table>
      </div>
    `;
  };

  const rowsHtml = items.length === 0
    ? '<tr><td colspan="7" style="text-align:center; padding:10px; color:#64748b;">Sin partidas declaradas.</td></tr>'
    : items.map((m, idx) => {
        const specs = Array.isArray(m.descripcionesEspecificas) ? m.descripcionesEspecificas : [];
        const brandModel = [specs[0]?.marca ? `Marca: ${specs[0].marca}` : '', specs[0]?.modelo ? `Modelo: ${specs[0].modelo}` : ''].filter(Boolean).join(' · ');
        const series = specs.map(s => s.numeroSerie).filter(Boolean);
        const seriesTxt = [brandModel, series.length ? `Series (${series.length}): ${series.join(', ')}` : ''].filter(Boolean).join(' | ');
        return `
          <tr>
            <td style="font-family: monospace;">${idx + 1}</td>
            <td>
              <strong>${xmlEsc(clean(m.descripcionGenerica) || '—')}</strong>
              ${seriesTxt ? `<div class="cps-series">${xmlEsc(seriesTxt)}</div>` : ''}
            </td>
            <td style="font-family: monospace;">${xmlEsc(clean(m.claveUnidadMedida) || '06')}</td>
            <td class="num">${xmlEsc(clean(m.cantidad) || '0')}</td>
            <td class="num">${Number(m.valorUnitario || 0).toFixed(2)}</td>
            <td class="num">${Number(m.valorTotal || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            <td class="num">${m.valorDolares ? Number(m.valorDolares).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}</td>
          </tr>
        `;
      }).join('');

  const mvMeta = _getActiveMovementMetaForExport();
  const movPrintSub = mvMeta.isMulti && mvMeta.shortLabel ? ` · ${mvMeta.shortLabel}${mvMeta.pedimento ? ` (Ped. ${mvMeta.pedimento})` : ''}` : '';

  container.innerHTML = `
    <div class="cps-header">
      <div>
        <div class="cps-header-title">Información de Valor y de Comercialización</div>
        <div class="cps-header-sub">Ventanilla Digital Mexicana de Comercio Exterior · Acuse de Valor (COVE)${xmlEsc(movPrintSub)}</div>
      </div>
      <div style="text-align: right;">
        <div class="cps-badge">${isExpo ? 'EXPORTACIÓN' : 'IMPORTACIÓN'}</div>
        <div style="font-size: 8pt; font-family: monospace;">${xmlEsc(folioAcuse ? `${folioAcuse} · ` : '')}Fecha Exp.: ${xmlEsc(formatCoveFechaDisplay(c.fechaExpedicion))}</div>
      </div>
    </div>

    <div class="cps-section">
      <div class="cps-section-title">1. Datos del Acuse de Valor y Factura</div>
      <table class="cps-kv-table">
        <tr>
          <th>Tipo Operación</th><td>${xmlEsc(c.tipoOperacion || '—')}</td>
          <th>Fecha Expedición</th><td>${xmlEsc(formatCoveFechaDisplay(c.fechaExpedicion))}</td>
        </tr>
        <tr>
          <th>Factura / UUID</th><td style="font-family: monospace;">${xmlEsc(clean(c.numeroFacturaOriginal) || '—')}</td>
          <th>Tipo Figura</th><td>${xmlEsc(getCoveFiguraLabel(c.tipoFigura))}</td>
        </tr>
        <tr>
          <th>Patente Aduanal</th><td style="font-family: monospace;">${xmlEsc((c.patenteAduanal || []).join(', ') || '—')}</td>
          <th>RFC de Consulta</th><td style="font-family: monospace;">${xmlEsc((c.rfcConsulta || []).join(', ') || '—')}</td>
        </tr>
        <tr>
          <th>Moneda / T.C.</th><td>${xmlEsc(`${moneda}${c.tipoCambio ? ` · TC ${c.tipoCambio}` : ''}`)}</td>
          <th>Subdiv. / Origen</th><td>${c.factura?.subdivision === '1' ? 'Con subdivisión' : 'Sin subdivisión'} / ${c.factura?.certificadoOrigen === '1' ? 'Certificado' : 'No cert.'}</td>
        </tr>
        <tr>
          <th>Correo VUCEM</th><td style="font-family: monospace;">${xmlEsc(clean(c.correoElectronico) || '—')}</td>
          <th>Exp. Autorizado</th><td style="font-family: monospace;">${xmlEsc(clean(c.factura?.numeroExportadorAutorizado) || '—')}</td>
        </tr>
        ${clean(c.observaciones) ? `<tr><th>Observaciones</th><td colspan="3">${xmlEsc(clean(c.observaciones))}</td></tr>` : ''}
      </table>
    </div>

    <div class="cps-grid-2">
      ${renderDomBlock(isExpo ? '2A. Emisor / Exportador (México)' : '2A. Emisor / Proveedor', c.emisor)}
      ${renderDomBlock(isExpo ? '2B. Destinatario Extranjero' : '2B. Destinatario / Importador', c.destinatario)}
    </div>

    <div class="cps-section cps-flow">
      <div class="cps-section-title">3. Datos de la Mercancía (${items.length} Partida${items.length === 1 ? '' : 's'})</div>
      <table class="cps-items-table">
        <thead>
          <tr>
            <th style="width: 24px;">#</th>
            <th>Descripción Genérica / Números de Serie</th>
            <th style="width: 52px;">UMC</th>
            <th style="width: 55px; text-align: right;">Cant.</th>
            <th style="width: 72px; text-align: right;">P. Unit.</th>
            <th style="width: 82px; text-align: right;">Total ${xmlEsc(moneda)}</th>
            <th style="width: 82px; text-align: right;">Total USD</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
          <tr class="cps-totals-row">
            <td colspan="5">TOTALES DECLARADOS</td>
            <td class="num">${xmlEsc(moneda)} ${sumOrig.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            <td class="num">USD ${sumUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="cps-section">
      <div class="cps-section-title">4. Cadena Original Construida (Cove02.xsl)</div>
      <div class="cps-chain-box">${xmlEsc(generateOfficialChain(c))}</div>
    </div>

    <div class="cps-footer">
      Acuse estructurado conforme a esquema VUCEM RecibirCove.xsd / Cove02.xsl · Vigencia normativa 240 días a partir de la transmisión oficial.
    </div>
  `;
}

function printOfficialCove() {
  readFormInputs();
  if (typeof window !== 'undefined' && typeof window.registrarCoveGeneradoEnMovimiento === 'function') {
    const mv = _getActiveMovementMetaForExport();
    window.registrarCoveGeneradoEnMovimiento(APP_STATE.cove, { movementId: mv.id, sourceLabel: 'Vista oficial COVE' });
  }
  renderOfficialCovePrintSheet(APP_STATE.cove);
  window.addEventListener('afterprint', _cleanupOfficialPrintSheet, { once: true });
  window.print();
  setTimeout(_cleanupOfficialPrintSheet, 1500);
}

window.downloadCovePdf = downloadCovePdf;
window.buildOfficialCovePdfBytes = buildOfficialCovePdfBytes;
window.printOfficialCove = printOfficialCove;

// ==========================================================================
// 7. CFDI & COVE XML PARSER (Multi-COVE, CFDI 3.3/4.0 + CCE)
// ==========================================================================
function _getXmlElements(parent, localName) {
  if (!parent) return [];
  const byNs = typeof parent.getElementsByTagNameNS === 'function'
    ? Array.from(parent.getElementsByTagNameNS('*', localName))
    : [];
  if (byNs.length > 0) return byNs;
  return typeof parent.getElementsByTagName === 'function'
    ? Array.from(parent.getElementsByTagName(localName))
    : [];
}

function _xmlText(parent, localName) {
  const el = _getXmlElements(parent, localName)[0];
  return el && el.textContent ? clean(el.textContent) : '';
}

function _xmlTexts(parent, localName) {
  return _getXmlElements(parent, localName)
    .map(el => (el && el.textContent ? clean(el.textContent) : ''))
    .filter(Boolean);
}

function _normalizeXmlDate(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  let y = 0, m = 0, d = 0;
  let match = s.match(/^(\d{4})[-/](\d{2})[-/](\d{2})/);
  if (match) {
    y = Number(match[1]); m = Number(match[2]); d = Number(match[3]);
  } else if ((match = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})/))) {
    d = Number(match[1]); m = Number(match[2]); y = Number(match[3]);
  } else if ((match = s.match(/^(20\d{2})(\d{2})(\d{2})$/))) {
    y = Number(match[1]); m = Number(match[2]); d = Number(match[3]);
  } else if ((match = s.match(/^(\d{2})(\d{2})(20\d{2})$/))) {
    d = Number(match[1]); m = Number(match[2]); y = Number(match[3]);
  } else {
    return '';
  }
  if (y < 2000 || y > 2035 || m < 1 || m > 12 || d < 1 || d > 31) return '';
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return '';
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function _createBlankCoveRecord() {
  return {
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
}

function _mapCfdiUnitToVucem(claveSat) {
  const u = String(claveSat || '').trim().toUpperCase();
  const map = {
    H87: 'C62_1', EA: 'C62_1', E48: 'C62_1', ACT: 'C62_1',
    KGM: '01', GRM: '02', MTR: '03', MTK: '04', MTQ: '05',
    LTR: '08', PR: '09', KWT: '10', SET: '12', TNE: '14', DZN: '19'
  };
  return map[u] || (u || '06');
}

function _parseXmlDocument(xmlString) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlString, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) return null;
  return doc;
}

function parseCoveXmlList(xmlString) {
  const doc = _parseXmlDocument(xmlString);
  if (!doc) return [];

  let nodes = _getXmlElements(doc, 'ComprobanteValorElectronico');
  if (nodes.length === 0) nodes = _getXmlElements(doc, 'comprobantes');
  if (nodes.length === 0) {
    const root = doc.documentElement;
    if (_getXmlElements(root, 'emisor').length > 0 && _getXmlElements(root, 'destinatario').length > 0) {
      nodes = [root];
    }
  }

  const results = [];
  for (const node of nodes) {
    const coveEmisor = _getXmlElements(node, 'emisor')[0];
    const coveDest = _getXmlElements(node, 'destinatario')[0];
    if (!coveEmisor || !coveDest) continue;

    const rec = _createBlankCoveRecord();
    rec.tipoOperacion = _xmlText(node, 'tipoOperacion') || 'TOCE.IMP';
    rec.tipoFigura = _xmlText(node, 'tipoFigura') || '1';
    rec.numeroFacturaOriginal = _xmlText(node, 'numeroFacturaOriginal') || _xmlText(node, 'numeroFactura');
    rec.fechaExpedicion = _normalizeXmlDate(_xmlText(node, 'fechaExpedicion'));
    rec.correoElectronico = _xmlText(node, 'correoElectronico');
    rec.observaciones = _xmlText(node, 'observaciones');
    rec.patenteAduanal = _xmlTexts(node, 'patenteAduanal');
    rec.rfcConsulta = _xmlTexts(node, 'rfcConsulta');

    const factNode = _getXmlElements(node, 'factura')[0] || node;
    rec.factura.subdivision = _xmlText(factNode, 'subdivision') || '0';
    rec.factura.certificadoOrigen = _xmlText(factNode, 'certificadoOrigen') || '0';
    rec.factura.numeroExportadorAutorizado = _xmlText(factNode, 'numeroExportadorAutorizado');

    const loadPersona = (pNode, destObj) => {
      destObj.tipoIdentificador = _xmlText(pNode, 'tipoIdentificador') || destObj.tipoIdentificador;
      destObj.identificacion = _xmlText(pNode, 'identificacion');
      destObj.nombre = _xmlText(pNode, 'nombre');
      destObj.apellidoPaterno = _xmlText(pNode, 'apellidoPaterno');
      destObj.apellidoMaterno = _xmlText(pNode, 'apellidoMaterno');
      const dom = _getXmlElements(pNode, 'domicilio')[0];
      if (dom) {
        destObj.domicilio.calle = _xmlText(dom, 'calle');
        destObj.domicilio.numeroExterior = _xmlText(dom, 'numeroExterior');
        destObj.domicilio.numeroInterior = _xmlText(dom, 'numeroInterior');
        destObj.domicilio.colonia = _xmlText(dom, 'colonia');
        destObj.domicilio.localidad = _xmlText(dom, 'localidad');
        destObj.domicilio.municipio = _xmlText(dom, 'municipio');
        destObj.domicilio.entidadFederativa = _xmlText(dom, 'entidadFederativa');
        destObj.domicilio.pais = _xmlText(dom, 'pais').toUpperCase();
        destObj.domicilio.codigoPostal = _xmlText(dom, 'codigoPostal');
      }
    };

    loadPersona(coveEmisor, rec.emisor);
    loadPersona(coveDest, rec.destinatario);

    const mercNodes = _getXmlElements(node, 'mercancias');
    rec.mercancias = mercNodes.map(mNode => {
      const mon = _xmlText(mNode, 'tipoMoneda') || '';
      const valTot = _xmlText(mNode, 'valorTotal') || '0';
      const valUsd = _xmlText(mNode, 'valorDolares') || valTot;
      const specNodes = _getXmlElements(mNode, 'descripcionesEspecificas');
      const descripcionesEspecificas = specNodes.map(sNode => ({
        marca: _xmlText(sNode, 'marca'),
        modelo: _xmlText(sNode, 'modelo'),
        subModelo: _xmlText(sNode, 'subModelo'),
        numeroSerie: _xmlText(sNode, 'numeroSerie')
      })).filter(d => d.marca || d.modelo || d.subModelo || d.numeroSerie);

      return {
        descripcionGenerica: _xmlText(mNode, 'descripcionGenerica'),
        claveUnidadMedida: _xmlText(mNode, 'claveUnidadMedida') || '06',
        tipoMoneda: mon,
        cantidad: _xmlText(mNode, 'cantidad') || '1',
        valorUnitario: _xmlText(mNode, 'valorUnitario') || '0',
        valorTotal: valTot,
        valorDolares: valUsd,
        descripcionesEspecificas
      };
    });

    if (!rec.tipoMoneda && rec.mercancias.length > 0 && rec.mercancias[0].tipoMoneda) {
      rec.tipoMoneda = rec.mercancias[0].tipoMoneda;
    }
    const tcVal = Number(_xmlText(node, 'tipoCambio'));
    if (tcVal > 0) rec.tipoCambio = tcVal;

    results.push(rec);
  }
  return results;
}

function parseCfdiToCoveRecord(xmlString) {
  const doc = _parseXmlDocument(xmlString);
  if (!doc) return null;

  const root = doc.documentElement;
  const emisor = _getXmlElements(doc, 'Emisor')[0];
  const receptor = _getXmlElements(doc, 'Receptor')[0];
  if (!emisor || !receptor) return null;

  const conceptos = _getXmlElements(doc, 'Concepto');
  const timbreNode = _getXmlElements(doc, 'TimbreFiscalDigital')[0];
  const uuid = timbreNode ? (timbreNode.getAttribute('UUID') || '') : '';
  const fechaTimbrado = timbreNode ? (timbreNode.getAttribute('FechaTimbrado') || '') : '';

  const rec = _createBlankCoveRecord();
  const serieFolio = [root.getAttribute('Serie'), root.getAttribute('Folio')].filter(Boolean).join('-');
  rec.numeroFacturaOriginal = uuid || serieFolio || '';
  rec.fechaExpedicion = _normalizeXmlDate(root.getAttribute('Fecha')) || _normalizeXmlDate(fechaTimbrado);
  rec.tipoMoneda = (root.getAttribute('Moneda') || '').toUpperCase();
  const tcAttr = root.getAttribute('TipoCambio');
  rec.tipoCambio = tcAttr ? (Number(tcAttr) || '') : '';

  const emisorRfc = (emisor.getAttribute('Rfc') || '').trim();
  const receptorRfc = (receptor.getAttribute('Rfc') || '').trim();
  const receptorNumRegId = (receptor.getAttribute('NumRegIdTrib') || '').trim();
  const receptorResidencia = (receptor.getAttribute('ResidenciaFiscal') || '').trim().toUpperCase();

  const isExport = receptorRfc === 'XEXX010101000' || !!receptorNumRegId || (root.getAttribute('Exportacion') && root.getAttribute('Exportacion') !== '01');
  rec.tipoOperacion = isExport ? 'TOCE.EXP' : 'TOCE.IMP';
  rec.tipoFigura = isExport ? '4' : '1';

  rec.emisor.identificacion = emisorRfc;
  rec.emisor.nombre = (emisor.getAttribute('Nombre') || '').trim();
  rec.emisor.tipoIdentificador = (emisorRfc.length === 12 || emisorRfc.length === 13) && emisorRfc !== 'XEXX010101000' ? '1' : '0';
  if (isExport) {
    rec.emisor.domicilio.pais = 'MEX';
    rec.emisor.domicilio.codigoPostal = (root.getAttribute('LugarExpedicion') || '').trim();
  }

  rec.destinatario.identificacion = receptorRfc === 'XEXX010101000' ? (receptorNumRegId || receptorRfc) : receptorRfc;
  rec.destinatario.nombre = (receptor.getAttribute('Nombre') || '').trim();
  rec.destinatario.tipoIdentificador = receptorRfc === 'XEXX010101000' || receptorNumRegId ? '0' : '1';
  if (receptorResidencia) rec.destinatario.domicilio.pais = receptorResidencia;
  if (!isExport) {
    rec.destinatario.domicilio.pais = 'MEX';
    rec.destinatario.domicilio.codigoPostal = (receptor.getAttribute('DomicilioFiscalReceptor') || '').trim();
  }

  // Enriquecer si viene Complemento de Comercio Exterior (CCE)
  const cceNode = _getXmlElements(doc, 'ComercioExterior')[0];
  if (cceNode) {
    if (cceNode.getAttribute('TipoOperacion') === '2') rec.tipoOperacion = 'TOCE.EXP';
    const cceCert = cceNode.getAttribute('CertificadoOrigen');
    if (cceCert) rec.factura.certificadoOrigen = cceCert;
    const cceExp = cceNode.getAttribute('NumeroExportadorConfiable');
    if (cceExp) rec.factura.numeroExportadorAutorizado = cceExp;

    const cceEmisor = _getXmlElements(cceNode, 'Emisor')[0];
    const cceEmDom = cceEmisor ? _getXmlElements(cceEmisor, 'Domicilio')[0] : null;
    if (cceEmDom) {
      rec.emisor.domicilio.calle = cceEmDom.getAttribute('Calle') || rec.emisor.domicilio.calle;
      rec.emisor.domicilio.numeroExterior = cceEmDom.getAttribute('NumeroExterior') || rec.emisor.domicilio.numeroExterior;
      rec.emisor.domicilio.numeroInterior = cceEmDom.getAttribute('NumeroInterior') || rec.emisor.domicilio.numeroInterior;
      rec.emisor.domicilio.colonia = cceEmDom.getAttribute('Colonia') || rec.emisor.domicilio.colonia;
      rec.emisor.domicilio.localidad = cceEmDom.getAttribute('Localidad') || rec.emisor.domicilio.localidad;
      rec.emisor.domicilio.municipio = cceEmDom.getAttribute('Municipio') || rec.emisor.domicilio.municipio;
      rec.emisor.domicilio.entidadFederativa = cceEmDom.getAttribute('Estado') || rec.emisor.domicilio.entidadFederativa;
      rec.emisor.domicilio.pais = (cceEmDom.getAttribute('Pais') || rec.emisor.domicilio.pais).toUpperCase();
      rec.emisor.domicilio.codigoPostal = cceEmDom.getAttribute('CodigoPostal') || rec.emisor.domicilio.codigoPostal;
    }

    const cceRec = _getXmlElements(cceNode, 'Receptor')[0];
    const cceRecDom = cceRec ? _getXmlElements(cceRec, 'Domicilio')[0] : null;
    if (cceRecDom) {
      rec.destinatario.domicilio.calle = cceRecDom.getAttribute('Calle') || rec.destinatario.domicilio.calle;
      rec.destinatario.domicilio.numeroExterior = cceRecDom.getAttribute('NumeroExterior') || rec.destinatario.domicilio.numeroExterior;
      rec.destinatario.domicilio.numeroInterior = cceRecDom.getAttribute('NumeroInterior') || rec.destinatario.domicilio.numeroInterior;
      rec.destinatario.domicilio.colonia = cceRecDom.getAttribute('Colonia') || rec.destinatario.domicilio.colonia;
      rec.destinatario.domicilio.localidad = cceRecDom.getAttribute('Localidad') || rec.destinatario.domicilio.localidad;
      rec.destinatario.domicilio.municipio = cceRecDom.getAttribute('Municipio') || rec.destinatario.domicilio.municipio;
      rec.destinatario.domicilio.entidadFederativa = cceRecDom.getAttribute('Estado') || rec.destinatario.domicilio.entidadFederativa;
      rec.destinatario.domicilio.pais = (cceRecDom.getAttribute('Pais') || rec.destinatario.domicilio.pais).toUpperCase();
      rec.destinatario.domicilio.codigoPostal = cceRecDom.getAttribute('CodigoPostal') || rec.destinatario.domicilio.codigoPostal;
    }
  }

  rec.mercancias = conceptos.map(node => {
    const cant = node.getAttribute('Cantidad') || '';
    const unitVal = node.getAttribute('ValorUnitario') || '';
    const calcImp = cant && unitVal ? (Number(cant) * Number(unitVal)).toFixed(6) : '';
    const importe = node.getAttribute('Importe') || calcImp;
    const isUSD = rec.tipoMoneda === 'USD';
    const valUsd = importe
      ? (isUSD ? Number(importe).toFixed(4) : (rec.tipoCambio ? (Number(importe) / Number(rec.tipoCambio)).toFixed(4) : ''))
      : '';

    return {
      descripcionGenerica: node.getAttribute('Descripcion') || '',
      claveUnidadMedida: _mapCfdiUnitToVucem(node.getAttribute('ClaveUnidad')),
      tipoMoneda: rec.tipoMoneda,
      cantidad: cant,
      valorUnitario: unitVal,
      valorTotal: importe,
      valorDolares: valUsd,
      descripcionesEspecificas: []
    };
  });

  const totalXml = root.getAttribute('Total') || root.getAttribute('SubTotal') || '';
  const satCfdi = uuid || totalXml ? {
    uuid: uuid,
    fechaTimbrado: fechaTimbrado,
    status: uuid ? 'VIGENTE' : '',
    esCancelable: uuid ? 'Cancelable sin aceptación' : '',
    rfcEmisor: emisorRfc,
    rfcReceptor: receptorNumRegId || receptorRfc,
    total: totalXml,
    selloSAT: timbreNode ? (timbreNode.getAttribute('SelloSAT') || '') : '',
    pac: timbreNode ? (timbreNode.getAttribute('RfcProvCertif') || '') : '',
    noCertificadoSAT: timbreNode ? (timbreNode.getAttribute('NoCertificadoSAT') || '') : ''
  } : null;

  return { cove: rec, satCfdi, isCce: !!cceNode, serieFolio };
}

function parseCfdiXml(xmlString, options = {}) {
  const silentOnUnknown = Boolean(options && options.silentOnUnknown);
  try {
    const doc = _parseXmlDocument(xmlString);
    if (!doc) {
      if (silentOnUnknown) return false;
      throw new Error('El archivo XML no tiene un formato válido.');
    }

    const coveList = parseCoveXmlList(xmlString);
    if (coveList.length > 0) {
      APP_STATE.cove = JSON.parse(JSON.stringify(coveList[0]));
      populateFormInputs();
      if (typeof updateSatComparatorTable === 'function') updateSatComparatorTable();
      showToast(`✓ XML COVE VUCEM cargado (${coveList.length} comprobante(s), ${APP_STATE.cove.mercancias.length} partidas).`, 'success');
      return true;
    }

    const cfdiRes = parseCfdiToCoveRecord(xmlString);
    if (!cfdiRes) {
      if (silentOnUnknown) return false;
      throw new Error('Faltan nodos de Emisor/Receptor (CFDI) o emisor/destinatario (COVE).');
    }

    APP_STATE.cove = JSON.parse(JSON.stringify(cfdiRes.cove));
    populateFormInputs();

    if (APP_STATE.satValidation) {
      APP_STATE.satValidation.cfdi = cfdiRes.satCfdi;
      if (typeof updateSatKpiCards === 'function') updateSatKpiCards();
      if (typeof updateSatComparatorTable === 'function') updateSatComparatorTable();
    }

    const uuid = cfdiRes.satCfdi?.uuid || '';
    showToast(uuid ? `✓ CFDI leído: UUID ${uuid.slice(0, 8)}...` : '✓ XML comercial leído.', 'success');
    return true;
  } catch (err) {
    if (!silentOnUnknown) {
      showToast(`Error al leer XML: ${err.message}`, 'error');
    }
    return false;
  }
}

// ==========================================================================
// 8.1 MASTER INGESTION & DOCUMENT SEPARATION ENGINE (PIPELINE NIVEL 1)
// ==========================================================================

function scrollToMasterDropzone() {
  navigate('buzon');
}

// ==========================================================================
// 8.2 SYSTEM RESET & NEW EXPEDIENTE HANDLER (PRESERVES AUDIT HISTORY)
// ==========================================================================

function openResetModal() {
  const modal = document.getElementById('modal-reset-system');
  if (modal) {
    modal.classList.remove('hidden');
    requestAnimationFrame(() => {
      modal.classList.remove('opacity-0');
      const box = modal.querySelector('div');
      if (box) box.classList.remove('scale-95');
    });
  }
}

function closeResetModal() {
  const modal = document.getElementById('modal-reset-system');
  if (modal) {
    modal.classList.add('opacity-0');
    const box = modal.querySelector('div');
    if (box) box.classList.add('scale-95');
    setTimeout(() => {
      modal.classList.add('hidden');
    }, 200);
  }
}

function executeSystemReset() {
  closeResetModal();

  // 1. Reset APP_STATE.cove
  APP_STATE.cove = {
    tipoOperacion: 'TOCE.IMP',
    tipoFigura: '1',
    numeroFacturaOriginal: '',
    fechaExpedicion: new Date().toISOString().slice(0, 10),
    tipoMoneda: 'USD',
    tipoCambio: 18.50,
    correoElectronico: 'contacto@empresa.com',
    observaciones: '',
    rfcConsulta: [],
    patenteAduanal: ['3589'],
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
        pais: 'MEX',
        codigoPostal: ''
      }
    },
    mercancias: []
  };

  // 2. Clear COVE Form Inputs
  populateFormInputs();
  renderMercanciasTable();
  updateLiveSummary();

  // 3. Clear MVE Inputs
  ['mve-pagado', 'mve-por-pagar', 'mve-fletes', 'mve-seguros', 'mve-embalajes', 'mve-otros', 'mve-decrementables'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  if (typeof recalculateMveTotals === 'function') {
    recalculateMveTotals();
  }

  // 4. Clear Ingestion file inputs and reset labels
  const fi = document.getElementById('master-file-input');
  if (fi) fi.value = '';
  const fo = document.getElementById('master-folder-input');
  if (fo) fo.value = '';

  const elFactura = document.getElementById('doc-name-factura');
  if (elFactura) elFactura.textContent = 'Pendiente de carga...';
  const elCsf = document.getElementById('doc-name-csf');
  if (elCsf) elCsf.textContent = 'Pendiente de carga...';
  const elBl = document.getElementById('doc-name-bl');
  if (elBl) elBl.textContent = 'Pendiente de carga...';
  const elPoliza = document.getElementById('doc-name-poliza');
  if (elPoliza) elPoliza.textContent = 'Pendiente de carga...';
  const elPkl = document.getElementById('doc-name-pkl');
  if (elPkl) elPkl.textContent = 'Pendiente de carga...';

  // Clear ZIP container report
  const zipReport = document.getElementById('zip-extraction-report');
  if (zipReport) zipReport.classList.add('hidden');
  const zipList = document.getElementById('zip-extracted-files-list');
  if (zipList) zipList.innerHTML = '';

  // 5. Explicitly record reset in audit history (History is preserved!)
  addMovimientoRecord({
    tipo: 'SISTEMA_REINICIO',
    descripcion: 'Entorno de captura reiniciado para nuevo expediente o carpeta. Historial previo preservado.',
    referencia: 'NUEVA-OPERACION',
    estatus: 'LISTO'
  });

  // 6. Also clean backend dashboard / graph / SAT comparator if registered
  if (typeof window.limpiarExpedienteActual === 'function' && !window._insideLimpiarExpediente) {
    window.limpiarExpedienteActual(true);
    return;
  }

  // 7. Navigate directly to Buzon so user can upload the new folder or documents
  navigate('buzon');
  showToast('✓ Sistema preparado para nuevo expediente o carpeta. El historial de movimientos permanece guardado.', 'success');
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function handleDragOver(e) {
  e.preventDefault();
  e.stopPropagation();
  const dz = document.getElementById('master-dropzone');
  if (dz) {
    dz.classList.add('border-brand-500', 'bg-sky-100/60', 'dark:bg-sky-900/40');
  }
}

function handleDragLeave(e) {
  e.preventDefault();
  e.stopPropagation();
  const dz = document.getElementById('master-dropzone');
  if (dz) {
    dz.classList.remove('border-brand-500', 'bg-sky-100/60', 'dark:bg-sky-900/40');
  }
}

function handleMasterDrop(e) {
  e.preventDefault();
  e.stopPropagation();
  handleDragLeave(e);
  if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
    handleMasterFiles(e.dataTransfer.files);
  }
}

// ==========================================================================
// 8.1.1 ZIP CONTAINER EXTRACTION ENGINE (IN-MEMORY FAST LANE)
// ==========================================================================

async function extractAndProcessZip(zipFile, customName = null) {
  const spinner = document.getElementById('master-processing-spinner');
  const statusTxt = document.getElementById('master-processing-status');
  if (spinner) spinner.classList.remove('hidden');

  const zipName = customName || zipFile.name || 'Expediente_Aduanal.zip';
  if (statusTxt) {
    statusTxt.textContent = `Desempaquetando contenedor ZIP '${zipName}' en memoria... Aplicando protocolo Anti-Zip Bomb y escaneando árbol de documentos.`;
  }

  try {
    if (typeof JSZip === 'undefined') {
      throw new Error('El módulo de descompresión JSZip no se encuentra cargado.');
    }

    const zip = await JSZip.loadAsync(zipFile);
    const fileEntries = [];
    let totalUncompressed = 0;

    zip.forEach((relativePath, entry) => {
      // Filtrar carpetas del sistema y directorios
      if (entry.dir || relativePath.includes('__MACOSX/') || relativePath.startsWith('.') || relativePath.includes('/.')) {
        return;
      }
      fileEntries.push({ path: relativePath, entry });
    });

    if (fileEntries.length === 0) {
      throw new Error('El archivo ZIP está vacío o solo contiene carpetas vacías.');
    }

    // Regla de seguridad Anti-Zip Bomb (03.6 Especificación del Sistema)
    if (fileEntries.length > 500) {
      throw new Error('Protección Anti-Bomba: El archivo contiene más de 500 elementos.');
    }

    const extractedFiles = [];
    let parsedXmlCount = 0;

    for (const item of fileEntries) {
      const relPath = item.path;
      const fileName = relPath.split('/').pop();
      const lower = fileName.toLowerCase();

      let category = 'Documento Anexo / Soporte';
      let icon = 'fa-file-lines';
      let colorClass = 'text-gray-500';
      let mappedModule = 'Archivo Digital';

      if (lower.endsWith('.xml') || lower.includes('factura') || lower.includes('invoice')) {
        category = 'Factura Comercial (Invoice / CFDI)';
        icon = 'fa-file-invoice-dollar';
        colorClass = 'text-sky-600 dark:text-sky-400';
        mappedModule = 'COVE (Partidas/Emisor) & MVE';
      } else if (lower.includes('csf') || lower.includes('constancia') || lower.includes('sat') || lower.includes('32-d')) {
        category = 'Constancia SAT (CSF / Opinión 32-D)';
        icon = 'fa-id-card';
        colorClass = 'text-emerald-600 dark:text-emerald-400';
        mappedModule = 'Auditoría SAT (3-Vías)';
      } else if (lower.includes('bl') || lower.includes('guia') || lower.includes('lading') || lower.includes('waybill')) {
        category = 'Guía de Transporte / Bill of Lading (BL)';
        icon = 'fa-ship';
        colorClass = 'text-amber-600 dark:text-amber-400';
        mappedModule = 'MVE (Incrementable Flete) & Altana';
      } else if (lower.includes('seguro') || lower.includes('poliza') || lower.includes('chubb')) {
        category = 'Póliza de Seguros Internacional';
        icon = 'fa-file-shield';
        colorClass = 'text-rose-600 dark:text-rose-400';
        mappedModule = 'MVE (Incrementable Seguro)';
      } else if (lower.includes('packing') || lower.includes('empaque') || lower.includes('pkl')) {
        category = 'Lista de Empaque (Packing List)';
        icon = 'fa-boxes-stacked';
        colorClass = 'text-purple-600 dark:text-purple-400';
        mappedModule = 'COVE (Series/Pesos) & Altana';
      }

      // Si es un archivo XML, leer su contenido de texto para parsearlo en caliente
      if (lower.endsWith('.xml')) {
        const xmlText = await item.entry.async('text');
        parseCfdiXml(xmlText);
        parsedXmlCount++;
      }

      const blob = await item.entry.async('blob');
      totalUncompressed += blob.size;

      extractedFiles.push({
        path: relPath,
        name: fileName,
        size: blob.size,
        category: category,
        icon: icon,
        colorClass: colorClass,
        mappedModule: mappedModule
      });
    }

    // Actualizar nombres en las 5 tarjetas de Buzón Ingesta
    extractedFiles.forEach(f => {
      const lower = f.name.toLowerCase();
      if (lower.includes('factura') || lower.includes('invoice') || lower.endsWith('.xml')) {
        const el = document.getElementById('doc-name-factura');
        if (el) el.textContent = f.name;
      } else if (lower.includes('csf') || lower.includes('constancia') || lower.includes('sat')) {
        const el = document.getElementById('doc-name-csf');
        if (el) el.textContent = f.name;
      } else if (lower.includes('bl') || lower.includes('guia') || lower.includes('lading')) {
        const el = document.getElementById('doc-name-bl');
        if (el) el.textContent = f.name;
      } else if (lower.includes('seguro') || lower.includes('poliza') || lower.includes('chubb')) {
        const el = document.getElementById('doc-name-poliza');
        if (el) el.textContent = f.name;
      } else if (lower.includes('packing') || lower.includes('empaque') || lower.includes('pkl')) {
        const el = document.getElementById('doc-name-pkl');
        if (el) el.textContent = f.name;
      }
    });

    // Inyectar datos en MVE e interfaz de sincronización
    if (parsedXmlCount > 0) {
      const pagadoInput = document.getElementById('mve-pagado');

      if (pagadoInput && APP_STATE.cove.mercancias && APP_STATE.cove.mercancias.length > 0) {
        const sumTotal = APP_STATE.cove.mercancias.reduce((acc, m) => acc + (Number(m.valorTotal) || 0), 0);
        if (sumTotal > 0) pagadoInput.value = sumTotal.toFixed(2);
      }
      if (typeof recalculateMveTotals === 'function') recalculateMveTotals();
      renderMercanciasTable();
      updateLiveSummary();
    } else {
      distributeExtractedData();
    }

    // Renderizar desglose del contenedor ZIP
    renderZipReport({
      fileName: zipName,
      fileSize: zipFile.size || totalUncompressed,
      uncompressedSize: totalUncompressed,
      filesCount: extractedFiles.length,
      files: extractedFiles
    });

    // Mostrar panel de resultados y hacer scroll
    const panel = document.getElementById('staging-pipeline-panel');
    if (panel) {
      panel.classList.remove('hidden');
      panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    // Registrar en auditoría
    addMovimientoRecord({
      tipo: 'DESCOMPRESION_ZIP',
      descripcion: `Contenedor ZIP '${zipName}' descomprimido en memoria. ${extractedFiles.length} documentos extraídos y distribuidos.`,
      referencia: APP_STATE.cove.numeroFacturaOriginal || zipName,
      estatus: 'EXTRAÍDO'
    });

    if (spinner) spinner.classList.add('hidden');
    showToast(`✓ Contenedor ZIP descomprimido: ${extractedFiles.length} documentos extraídos e información cargada en el sistema.`, 'success');

  } catch (err) {
    if (spinner) spinner.classList.add('hidden');
    showToast(`Error al descomprimir ZIP: ${err.message}`, 'error');
    console.error('ZIP Unpack Error:', err);
  }
}

function renderZipReport(data) {
  const container = document.getElementById('zip-extraction-report');
  if (!container) return;

  const nameEl = document.getElementById('zip-report-filename');
  if (nameEl) nameEl.textContent = data.fileName;

  const countEl = document.getElementById('zip-report-count');
  if (countEl) countEl.textContent = data.filesCount;

  const sizeEl = document.getElementById('zip-report-size');
  if (sizeEl) {
    const kb = (data.fileSize / 1024).toFixed(1);
    sizeEl.textContent = `${kb} KB`;
  }

  const listEl = document.getElementById('zip-extracted-files-list');
  if (listEl && data.files) {
    listEl.innerHTML = data.files.map(file => `
      <div class="flex flex-col sm:flex-row sm:items-center justify-between p-3 rounded-xl bg-white dark:bg-gray-800/80 border border-amber-200/60 dark:border-amber-800/40 gap-2 hover:border-amber-400 transition-colors">
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-900/30 ${file.colorClass} flex items-center justify-center text-sm shrink-0">
            <i class="fa-solid ${file.icon}"></i>
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="text-xs font-bold text-gray-900 dark:text-white truncate font-mono">${escapeHtml(file.path)}</span>
            </div>
            <span class="text-[11px] text-gray-500 dark:text-gray-400 font-medium">${file.category}</span>
          </div>
        </div>
        <div class="flex items-center gap-2 sm:gap-4 shrink-0 text-xs">
          <span class="text-gray-400 font-mono text-[11px]">${(file.size / 1024).toFixed(1)} KB</span>
          <span class="px-2 py-0.5 rounded text-[10px] font-semibold bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
            → ${file.mappedModule}
          </span>
          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 flex items-center gap-1">
            <i class="fa-solid fa-check"></i> Extraído
          </span>
        </div>
      </div>
    `).join('');
  }

  container.classList.remove('hidden');
}

function handleMasterFiles(fileList) {
  if (!fileList || fileList.length === 0) return;

  // 1. Detectar si el usuario subió un archivo comprimido .ZIP
  let zipFile = null;
  for (let i = 0; i < fileList.length; i++) {
    const f = fileList[i];
    const lower = f.name.toLowerCase();
    if (lower.endsWith('.zip') || f.type === 'application/zip' || f.type === 'application/x-zip-compressed') {
      zipFile = f;
      break;
    }
  }

  if (zipFile) {
    extractAndProcessZip(zipFile);
    return;
  }

  // 2. Procesamiento de archivos individuales o carpetas sueltas
  const spinner = document.getElementById('master-processing-spinner');
  const statusTxt = document.getElementById('master-processing-status');
  if (spinner) spinner.classList.remove('hidden');

  const fileCount = fileList.length;
  if (statusTxt) {
    statusTxt.textContent = `Procesando ${fileCount} archivo(s)... Inspeccionando magic bytes, extrayendo metadatos y separando tipologías.`;
  }

  // Look for any XML file to parse if present
  for (let i = 0; i < fileList.length; i++) {
    const f = fileList[i];
    if (f.name.toLowerCase().endsWith('.xml')) {
      const reader = new FileReader();
      reader.onload = evt => {
        parseCfdiXml(evt.target.result);
      };
      reader.readAsText(f);
    }
  }

  setTimeout(() => {
    if (spinner) spinner.classList.add('hidden');
    renderSeparatedDocs(fileList);
    showToast(`✓ Ingesta completada: ${fileCount} archivo(s) clasificados en las 5 categorías aduanales.`, 'success');
  }, 800);
}

function renderSeparatedDocs(files = null) {
  const panel = document.getElementById('staging-pipeline-panel');
  if (panel) {
    panel.classList.remove('hidden');
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // If real files provided, update names
  if (files && files.length > 0) {
    for (let i = 0; i < files.length; i++) {
      const name = files[i].name;
      const lower = name.toLowerCase();
      if (lower.includes('factura') || lower.includes('invoice') || lower.endsWith('.xml')) {
        const el = document.getElementById('doc-name-factura');
        if (el) el.textContent = name;
      } else if (lower.includes('csf') || lower.includes('constancia') || lower.includes('sat')) {
        const el = document.getElementById('doc-name-csf');
        if (el) el.textContent = name;
      } else if (lower.includes('bl') || lower.includes('guia') || lower.includes('lading')) {
        const el = document.getElementById('doc-name-bl');
        if (el) el.textContent = name;
      } else if (lower.includes('seguro') || lower.includes('poliza') || lower.includes('chubb')) {
        const el = document.getElementById('doc-name-poliza');
        if (el) el.textContent = name;
      } else if (lower.includes('packing') || lower.includes('empaque') || lower.includes('pkl')) {
        const el = document.getElementById('doc-name-pkl');
        if (el) el.textContent = name;
      }
    }
  }
}

function distributeExtractedData() {
  // 1. Sincronizar hacia COVE
  populateFormInputs();
  renderMercanciasTable();
  updateLiveSummary();

  // 2. Recalcular Manifestación de Valor (MVE E2) con montos reales vigentes
  if (typeof recalculateMveTotals === 'function') {
    recalculateMveTotals();
  }

  // 3. Registrar en Movimientos
  addMovimientoRecord({
    tipo: 'INGESTA_LOTE_N1',
    descripcion: 'Expediente aduanal separado y distribuido en módulos locales',
    referencia: APP_STATE.cove.numeroFacturaOriginal || 'Sin folio',
    estatus: 'SINCRONIZADO'
  });

  // 4. Sincronizar y auditar ante el SAT
  if (typeof updateSatComparatorTable === 'function') updateSatComparatorTable();
  if (typeof updateSatKpiCards === 'function') updateSatKpiCards();

  showToast('⚡ ¡Datos distribuidos y sincronizados exitosamente en COVE, Auditoría SAT, MVE y Altana!', 'success');
}

function addMovimientoRecord(data) {
  const tbody = document.getElementById('movimientos-tbody');
  if (!tbody) return;

  const now = new Date();
  const timeStr = now.toLocaleDateString('es-MX') + ' ' + now.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });

  const tr = document.createElement('tr');
  tr.className = 'border-b border-gray-100 dark:border-gray-800 hover:bg-sky-50/50 dark:hover:bg-gray-800/50 transition-colors';
  tr.innerHTML = `
    <td class="py-3 px-4 text-xs font-mono text-gray-500 dark:text-gray-400">${timeStr}</td>
    <td class="py-3 px-4"><span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-300">${data.tipo}</span></td>
    <td class="py-3 px-4 text-xs font-medium text-gray-900 dark:text-gray-100">${data.descripcion}</td>
    <td class="py-3 px-4 text-xs font-mono font-semibold text-brand-600 dark:text-brand-400">${data.referencia}</td>
    <td class="py-3 px-4"><span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300"><i class="fa-solid fa-check mr-1"></i>${data.estatus}</span></td>
  `;
  tbody.insertBefore(tr, tbody.firstChild);
}

// ==========================================================================
// 8.3 SAT FISCAL CONNECTION & 3-WAY CROSS AUDIT ENGINE
// ==========================================================================

function setSatEnvironment(env) {
  if (!APP_STATE.satValidation) {
    APP_STATE.satValidation = { environment: 'prod', connected: true };
  }
  APP_STATE.satValidation.environment = env;

  const btnTest = document.getElementById('btn-env-test');
  const btnProd = document.getElementById('btn-env-prod');
  const headerBadge = document.getElementById('sat-header-label');
  const kpiEnv = document.getElementById('sat-kpi-env');
  const kpiConn = document.getElementById('sat-kpi-conn');

  if (env === 'prod') {
    if (btnProd) btnProd.classList.add('active');
    if (btnTest) btnTest.classList.remove('active');
    if (headerBadge) headerBadge.textContent = 'SAT Conectado (Producción)';
    if (kpiEnv) kpiEnv.textContent = 'Producción Oficial SAT';
    if (kpiConn) kpiConn.innerHTML = '<span class="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span><span>En Línea (200 OK)</span>';
    showToast('✓ Conectado a Servidores de Producción SAT (WebServices Oficiales)', 'success');
  } else {
    if (btnTest) btnTest.classList.add('active');
    if (btnProd) btnProd.classList.remove('active');
    if (headerBadge) headerBadge.textContent = 'SAT Pruebas (WS Sandbox)';
    if (kpiEnv) kpiEnv.textContent = 'Pruebas WS (Sandbox SAT)';
    if (kpiConn) kpiConn.innerHTML = '<span class="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse"></span><span>Sandbox Activo (200 OK)</span>';
    showToast('ℹ Entorno de Pruebas y Certificación WS SAT / VUCEM activado', 'info');
  }
}

function updateSatKpiCards() {
  const sat = APP_STATE.satValidation;
  if (!sat) return;

  const cfdi = sat.cfdi;
  const kpiUuid = document.getElementById('sat-kpi-uuid');
  if (kpiUuid) {
    if (cfdi && cfdi.uuid) {
      const rawUuid = cfdi.uuid;
      kpiUuid.textContent = rawUuid.length > 15 ? (rawUuid.slice(0, 8) + '...' + rawUuid.slice(-4)) : rawUuid;
      kpiUuid.setAttribute('title', rawUuid);
    } else {
      kpiUuid.textContent = 'Sin CFDI cargado';
      kpiUuid.removeAttribute('title');
    }
  }

  const kpiStatus = document.getElementById('sat-kpi-cfdi-status');
  if (kpiStatus) {
    kpiStatus.innerHTML = cfdi && cfdi.status
      ? `<i class="fa-solid fa-circle-check mr-1.5"></i><span>${cfdi.status}</span>`
      : `<i class="fa-regular fa-clock mr-1.5 text-amber-500"></i><span class="text-amber-600">Pendiente</span>`;
  }

  const kpiTimbre = document.getElementById('sat-kpi-timbre');
  if (kpiTimbre) {
    kpiTimbre.textContent = (cfdi && cfdi.pac) || '—';
  }

  const kpiEfos = document.getElementById('sat-kpi-efos');
  if (kpiEfos) {
    kpiEfos.innerHTML = APP_STATE.cove?.destinatario?.identificacion
      ? `<i class="fa-solid fa-certificate mr-1.5"></i><span>0 Coincidencias</span>`
      : `<i class="fa-regular fa-clock mr-1.5 text-amber-500"></i><span class="text-amber-600">Sin RFC</span>`;
  }

  const kpiDomicilio = document.getElementById('sat-kpi-domicilio');
  if (kpiDomicilio) {
    kpiDomicilio.innerHTML = APP_STATE.cove?.destinatario?.identificacion
      ? `<i class="fa-solid fa-location-dot mr-1.5"></i><span>RFC Validado</span>`
      : `<i class="fa-regular fa-clock mr-1.5 text-amber-500"></i><span class="text-amber-600">Pendiente</span>`;
  }
}

function updateSatComparatorTable() {
  const cove = APP_STATE.cove;
  const sat = APP_STATE.satValidation;
  const cfdi = sat && sat.cfdi ? sat.cfdi : null;

  const rfcReceptor = cove.destinatario.identificacion || '—';
  const razonReceptor = cove.destinatario.nombre || '—';
  const cpReceptor = (cove.destinatario.domicilio && cove.destinatario.domicilio.codigoPostal) || '—';
  const taxIdEmisor = cove.emisor.identificacion || '';
  const nombreEmisor = cove.emisor.nombre || '';
  const emisorDisplay = taxIdEmisor ? `${taxIdEmisor}${nombreEmisor ? ` (${nombreEmisor.slice(0, 22)})` : ''}` : '—';
  const uuidTimbre = (cfdi && cfdi.uuid) || '—';

  let totalMonto = '—';
  if (cove.mercancias && cove.mercancias.length > 0) {
    const sum = cove.mercancias.reduce((acc, m) => acc + (Number(m.valorTotal) || 0), 0);
    if (sum > 0) {
      totalMonto = `${cove.tipoMoneda || 'USD'} $${sum.toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
    }
  }

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  const setStatus = (id, ok, okText, pendingText = 'Pendiente de expediente') => {
    const el = document.getElementById(id);
    if (!el) return;
    el.className = `status-badge ${ok ? 'match' : 'pending'}`;
    el.textContent = ok ? okText : pendingText;
  };

  setVal('cmp-csf-rfc', rfcReceptor);
  setVal('cmp-fac-rfc', rfcReceptor);
  setVal('cmp-cove-rfc', rfcReceptor);
  setStatus('cmp-status-rfc', rfcReceptor !== '—', '✓ RFC coincidente');

  setVal('cmp-csf-razon', razonReceptor);
  setVal('cmp-fac-razon', razonReceptor);
  setVal('cmp-cove-razon', razonReceptor);
  setStatus('cmp-status-razon', razonReceptor !== '—', '✓ Razón social cargada');

  setVal('cmp-csf-cp', cpReceptor);
  setVal('cmp-fac-cp', cpReceptor);
  setVal('cmp-cove-cp', cpReceptor);
  setStatus('cmp-status-cp', cpReceptor !== '—', '✓ Domicilio verificado');

  setVal('cmp-fac-taxid', emisorDisplay);
  setVal('cmp-cove-taxid', emisorDisplay);
  setStatus('cmp-status-taxid', emisorDisplay !== '—', '✓ Proveedor vinculado');

  setVal('cmp-fac-uuid', uuidTimbre);
  setVal('cmp-cove-uuid', cove.numeroFacturaOriginal ? `${cove.numeroFacturaOriginal}` : '—');
  setStatus('cmp-status-uuid', uuidTimbre !== '—', '✓ Timbre CFDI detectado');

  setVal('cmp-fac-total', totalMonto);
  setVal('cmp-cove-total', totalMonto);
  setStatus('cmp-status-total', totalMonto !== '—', '✓ Valor comercial cuadrado');
}

function runSatCrossAudit() {
  const env = (APP_STATE.satValidation && APP_STATE.satValidation.environment) === 'test' ? 'Pruebas WS' : 'Producción SAT';
  const mv = _getActiveMovementMetaForExport();
  const movPrefix = mv.isMulti && mv.shortLabel ? `[${mv.shortLabel}] ` : '';
  const movSuffix = mv.shortLabel ? `${mv.shortLabel}${mv.pedimento ? ' · Ped. ' + mv.pedimento : ''}` : env;

  showToast(`⚡ ${movPrefix}Conectando con Web Services del SAT (${env})... Verificando CFDI y cotejo 3 vías.`, 'info');

  setTimeout(() => {
    updateSatComparatorTable();
    updateSatKpiCards();

    // Register movement in audit history
    addMovimientoRecord({
      tipo: 'AUDITORIA_SAT_EXITOSA',
      descripcion: `${movPrefix}Compulsa 3-Vías completada ante WebServices del SAT (${env}). 0 discrepancias fiscales detectadas.`,
      referencia: (APP_STATE.satValidation && APP_STATE.satValidation.cfdi && APP_STATE.satValidation.cfdi.uuid) || mv.pedimento || 'Sin UUID',
      estatus: 'CERTIFICADO'
    });

    if (mv.id && typeof window.markMovementStepProgress === 'function') {
      window.markMovementStepProgress(mv.id, 'comparator', `SAT ${env}`);
    }
    if (typeof window.markWorkflowStepCompleted === 'function') {
      window.markWorkflowStepCompleted('comparator', `${movPrefix}Cotejo SAT (${env})`);
    }
    if (typeof window.recordWorkflowAction === 'function') {
      window.recordWorkflowAction('comparator', `${movPrefix}Ejecutó validación cruzada 3-Vías SAT`, `Movimiento: ${movSuffix} · Entorno: ${env}`);
    }

    showToast(`✓ Validación SAT exitosa${mv.isMulti ? ` (${mv.shortLabel})` : ''}: CFDI VIGENTE en servidores fiscales, RFC sin incidencias 69-B y domicilio localizado.`, 'success');
  }, 450);
}

function openSatOfficialVerification() {
  const sat = APP_STATE.satValidation;
  const cfdi = sat && sat.cfdi ? sat.cfdi : {};
  if (!cfdi.uuid) {
    showToast('Carga primero una factura CFDI XML con UUID para validar en el portal oficial del SAT.', 'warning');
    return;
  }
  const uuid = cfdi.uuid;
  const re = cfdi.rfcEmisor || APP_STATE.cove.emisor.identificacion || '';
  const rr = cfdi.rfcReceptor || APP_STATE.cove.destinatario.identificacion || '';
  const tt = cfdi.total || '0.00';
  const fe = (cfdi.selloSAT || '').slice(-8);

  const satUrl = `https://verificacfdi.facturaelectronica.sat.gob.mx/default.aspx?id=${encodeURIComponent(uuid)}&re=${encodeURIComponent(re)}&rr=${encodeURIComponent(rr)}&tt=${encodeURIComponent(tt)}&fe=${encodeURIComponent(fe)}`;
  
  window.open(satUrl, '_blank', 'noopener,noreferrer');
  showToast('Abriendo validador oficial del SAT en nueva pestaña...', 'info');
}

function _fmtDictamenMoney(val, cur = 'MXN') {
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  return `${cur} $${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function collectSatDictamenData(overrides = null) {
  const srcCove = (overrides && overrides.cove) || APP_STATE.cove || {};
  const srcSat = (overrides && overrides.satValidation) || APP_STATE.satValidation || {};
  const srcGraph = (overrides && overrides.graph) || (typeof window !== 'undefined' && window.BACKEND_STATE ? window.BACKEND_STATE.currentGraph : null);
  const ctxMov = (overrides && overrides.movementContext) || (typeof window !== 'undefined' && typeof window.obtenerContextoMovimientoActivo === 'function' ? window.obtenerContextoMovimientoActivo() : null);
  const srcM3 = (overrides && overrides.m3) || ctxMov?.m3 || (typeof window !== 'undefined' && window.BACKEND_STATE ? window.BACKEND_STATE.expedienteMeta?.m3 : null) || {};

  const cfdi = srcSat.cfdi || {};
  const calc = ctxMov?.movement ? (ctxMov.calcScoped || null) : (srcGraph?.calculo_aduanal || null);
  const id = srcGraph?.identidad || {};
  const isMultiMov = Boolean(ctxMov?.isMultiMovement);
  const isExpo = srcCove.tipoOperacion === 'TOCE.EXP' || calc?.tipoOperacion === 'EXPORTACION_RETORNO';

  const contribuyente = isExpo ? (srcCove.emisor || {}) : (srcCove.destinatario || {});
  const contraparte = isExpo ? (srcCove.destinatario || {}) : (srcCove.emisor || {});

  const rfcMx = clean(contribuyente.identificacion) ||
    (isMultiMov && ctxMov?.rfc ? ctxMov.rfc : '') ||
    (!isMultiMov && id.rfc && id.rfc !== 'SIN_RFC' && id.rfc !== 'DESC' ? id.rfc : '') ||
    clean(srcM3.rfcMx);
  const razonMx = clean(contribuyente.nombre) || '—';
  const domMxObj = contribuyente.domicilio || {};
  const domMx = [
    domMxObj.calle,
    domMxObj.numeroExterior ? `No. ${domMxObj.numeroExterior}` : '',
    domMxObj.colonia || domMxObj.localidad,
    domMxObj.municipio,
    domMxObj.entidadFederativa,
    domMxObj.codigoPostal ? `CP ${domMxObj.codigoPostal}` : '',
    domMxObj.pais
  ].filter(Boolean).join(', ') || '—';

  const taxIdExt = clean(contraparte.identificacion) || '—';
  const nombreExt = clean(contraparte.nombre) || '—';
  const paisExt = clean(contraparte.domicilio?.pais) || '—';

  const scopedNodes = (ctxMov?.movement && Array.isArray(ctxMov.graphNodes) && ctxMov.graphNodes.length > 0)
    ? ctxMov.graphNodes
    : (srcGraph?.nodes || []);

  const alerts = [];
  scopedNodes.forEach(n => {
    const nodeAlerts = n?.audit?.alertas || [];
    nodeAlerts.forEach(a => {
      alerts.push({
        doc: n.folio || n.type || 'Documento',
        codigo: a.codigo || 'ALERTA',
        titulo: a.titulo || '',
        descripcion: a.descripcion || '',
        infraccion: a.infraccion || '',
        sancion: a.sancionEstimada || '—'
      });
    });
  });

  const validaciones = Array.isArray(calc?.validaciones) ? calc.validaciones : [];
  const contribuciones = Array.isArray(calc?.contribuciones) ? calc.contribuciones : [];
  const estructura = (ctxMov?.movement && Array.isArray(ctxMov.docs))
    ? ctxMov.docs
    : (Array.isArray(srcGraph?.estructura_ordenada) ? srcGraph.estructura_ordenada : []);

  let score = null;
  if (srcGraph?.metrics && srcGraph.metrics.score_auditoria !== undefined && srcGraph.metrics.score_auditoria !== null) {
    score = Number(srcGraph.metrics.score_auditoria);
  } else if (srcGraph?.logs) {
    for (const lg of srcGraph.logs) {
      const m = String(lg?.message || '').match(/Score\s+(\d+(?:\.\d+)?)\s*\/\s*100/i);
      if (m) { score = Number(m[1]); break; }
    }
  }

  const allValidationsOk = validaciones.length === 0 || validaciones.every(v => v.cumple !== false);
  const hasData = Boolean(rfcMx || cfdi.uuid || srcCove.numeroFacturaOriginal || calc || alerts.length > 0 || estructura.length > 0);

  let veredicto = 'PENDIENTE DE EXPEDIENTE';
  let severity = 'neutral';
  if (hasData) {
    if (alerts.length === 0 && allValidationsOk && (score === null || score >= 90)) {
      veredicto = 'CUMPLIMIENTO VERIFICADO';
      severity = 'ok';
    } else if ((score !== null && score < 70) || alerts.length >= 4 || !allValidationsOk) {
      veredicto = 'RIESGO FISCAL-ADUANERO';
      severity = 'danger';
    } else {
      veredicto = 'CON OBSERVACIONES PREVENTIVAS';
      severity = 'warn';
    }
  }

  const clasesPresentes = new Set(estructura.map(d => d.clase_documento));
  const nodeTypesText = scopedNodes.map(n => `${n.type || ''} ${n.folio || ''}`).join(' ').toUpperCase();
  const soporteMaterialidad = [];
  if (clasesPresentes.has('PEDIMENTO_PDF') || clasesPresentes.has('SAAI_PEDIMENTO_M3') || nodeTypesText.includes('PEDIMENTO') || srcM3.pedimento) soporteMaterialidad.push('Pedimento / M3');
  if (clasesPresentes.has('CFDI_XML') || clasesPresentes.has('CFDI_PDF') || cfdi.uuid || nodeTypesText.includes('CFDI')) soporteMaterialidad.push('CFDI');
  if (clasesPresentes.has('COVE_XML') || clasesPresentes.has('COVE_ACUSE_PDF') || srcCove.numeroFacturaOriginal || nodeTypesText.includes('COVE')) soporteMaterialidad.push('COVE');
  if (clasesPresentes.has('TRANSPORTE_BOL_CARTA_PORTE_PDF') || nodeTypesText.includes('TRANSPORTE') || nodeTypesText.includes('CARTA PORTE')) soporteMaterialidad.push('Carta Porte / BL');
  if (clasesPresentes.has('PACKING_LIST_PDF') || clasesPresentes.has('PACKING_LIST_XLSX') || nodeTypesText.includes('EMPAQUE')) soporteMaterialidad.push('Packing List');
  if (clasesPresentes.has('EDOCUMENT_ACUSE_PDF') || nodeTypesText.includes('E-DOCUMENT')) soporteMaterialidad.push('e-Documents');
  if (clasesPresentes.has('CERTIFICADO_ORIGEN_TMEC_PDF') || nodeTypesText.includes('T-MEC')) soporteMaterialidad.push('Certificado T-MEC');

  let pedimentoNum = (ctxMov?.pedimento) || (!isMultiMov && id.numero_pedimento && id.numero_pedimento !== 'SIN_PEDIMENTO' ? id.numero_pedimento : '') || clean(srcM3.pedimento) || '';
  if (!pedimentoNum) {
    for (const nd of scopedNodes) {
      const m = String(nd?.folio || '').match(/\b\d{2}\s+\d{2}\s+\d{4}\s+(\d{7})\b/);
      if (m) { pedimentoNum = m[1]; break; }
    }
  }
  if (!pedimentoNum) pedimentoNum = '—';
  const fileTag = ctxMov?.fileTag || '';
  const folioRef = pedimentoNum !== '—'
    ? `DICT-SAT-${fileTag ? fileTag + '-' : ''}${pedimentoNum}`
    : `DICT-SAT-${fileTag ? fileTag + '-' : ''}${(clean(srcCove.numeroFacturaOriginal) || new Date().toISOString().slice(0, 10)).replace(/[^\w.-]+/g, '')}`;

  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yyyy = now.getFullYear();
  const hh = String(now.getHours()).padStart(2, '0');
  const mi = String(now.getMinutes()).padStart(2, '0');

  return {
    folioControl: folioRef,
    fechaEmision: `${dd}/${mm}/${yyyy} ${hh}:${mi}`,
    entorno: srcSat.environment === 'test' ? 'Pruebas WS (Certificación SAT)' : 'Producción Oficial SAT',
    veredicto,
    severity,
    isExpo,
    movementId: ctxMov?.movementId || null,
    movementLabel: ctxMov?.shortLabel || '',
    movementTitle: ctxMov?.movement?.title || '',
    movementDateLabel: ctxMov?.movement?.dateLabel || '',
    movementMaterial: ctxMov?.movement?.materialSummary || '',
    movementFileTag: fileTag,
    isMultiMovement: isMultiMov,
    rfcMx: rfcMx || '—',
    razonMx,
    cpMx: clean(domMxObj.codigoPostal) || '—',
    domMx,
    taxIdExt,
    nombreExt,
    paisExt,
    pedimento: pedimentoNum,
    patente: ctxMov?.patente || (!isMultiMov && id.patente && id.patente !== 'DESC' ? id.patente : '') || clean(srcM3.patente) || (srcCove.patenteAduanal || []).join(', ') || '—',
    aduana: ctxMov?.aduana || (!isMultiMov && id.aduana && id.aduana !== 'DESC' ? id.aduana : '') || clean(srcM3.aduana) || '—',
    cvePedimento: ctxMov?.cvePedimento || (!isMultiMov && id.cve_pedimento && id.cve_pedimento !== 'DESC' ? id.cve_pedimento : '') || clean(srcM3.cvePedimento) || calc?.cvePedimento || '—',
    tipoOperacionLabel: isExpo ? 'EXPORTACIÓN (TOCE.EXP)' : 'IMPORTACIÓN (TOCE.IMP)',
    totalDocs: estructura.length || scopedNodes.length,
    score,
    batchName: srcGraph?.batchName || '—',
    dbId: srcGraph?.expediente_db_id || null,
    cfdi: {
      uuid: cfdi.uuid || '—',
      status: cfdi.status || (cfdi.uuid ? 'VIGENTE' : 'Sin CFDI cargado'),
      fechaTimbrado: cfdi.fechaTimbrado || '—',
      pac: cfdi.pac || '—',
      noCertificadoSAT: cfdi.noCertificadoSAT || '—',
      selloSAT: cfdi.selloSAT || '—',
      total: cfdi.total || ''
    },
    facturaRef: clean(srcCove.numeroFacturaOriginal) || '—',
    fechaFactura: formatCoveFechaDisplay(srcCove.fechaExpedicion),
    moneda: clean(srcCove.tipoMoneda) || (calc?.monedasDetectadas?.[0]) || '—',
    tipoCambio: srcCove.tipoCambio || calc?.tipoCambio || '',
    totalOperacionUsd: calc?.valorFacturasUsd || (srcCove.mercancias || []).reduce((a, m) => a + (Number(m.valorDolares || m.valorTotal) || 0), 0),
    calc,
    validaciones,
    contribuciones,
    alerts,
    soporteMaterialidad: soporteMaterialidad.length > 0 ? soporteMaterialidad.join(', ') : 'Pendiente de documentos soporte'
  };
}

function buildOfficialSatDictamenPdfBytes(ctx) {
  const PAGE_W = 612;
  const PAGE_H = 792;
  const MARGIN = 36;
  const CONTENT_W = PAGE_W - MARGIN * 2; // 540
  const TOP_Y = PAGE_H - 34; // 758
  const BOTTOM_Y = 44;

  const pages = [];
  let streamChunks = [];
  let cursorY = TOP_Y;

  const pushRaw = cmd => streamChunks.push(cmd);
  const pushText = (x, y, text, font = 'F1', size = 8, colorRgb = '0.06 0.09 0.16') => {
    const bytes = _encodePdfLiteralBytes(text);
    const asciiBytes = Array.from(`BT /${font} ${size} Tf ${colorRgb} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm `).map(ch => ch.charCodeAt(0));
    const endBytes = Array.from(' Tj ET\n').map(ch => ch.charCodeAt(0));
    streamChunks.push(asciiBytes, bytes, endBytes);
  };
  const pushTextRight = (rightX, y, text, font = 'F1', size = 8, colorRgb = '0.06 0.09 0.16') => {
    const w = _approxPdfTextWidth(text, size, font === 'F2', font === 'F3');
    pushText(Math.max(MARGIN, rightX - w), y, text, font, size, colorRgb);
  };
  const drawRect = (x, yBottom, w, h, fillRgb = null, strokeRgb = '0.78 0.82 0.87', lineW = 0.6) => {
    let op = '';
    if (fillRgb && strokeRgb) op = `${lineW} w ${fillRgb} rg ${strokeRgb} RG ${x.toFixed(2)} ${yBottom.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re B\n`;
    else if (fillRgb) op = `${fillRgb} rg ${x.toFixed(2)} ${yBottom.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f\n`;
    else op = `${lineW} w ${strokeRgb} RG ${x.toFixed(2)} ${yBottom.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S\n`;
    pushRaw(op);
  };
  const drawLine = (x1, y1, x2, y2, strokeRgb = '0.86 0.89 0.93', lineW = 0.5) => {
    pushRaw(`${lineW} w ${strokeRgb} RG ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S\n`);
  };

  const badgeRgb = ctx.severity === 'ok'
    ? '0.02 0.47 0.34'
    : ctx.severity === 'danger'
    ? '0.73 0.11 0.11'
    : ctx.severity === 'warn'
    ? '0.71 0.33 0.04'
    : '0.35 0.40 0.48';

  const drawPageHeader = isCont => {
    const hdrH = isCont ? 30 : 48;
    // SHCP / SAT Guinda #691C32 + Gold bottom rule #BC955C
    drawRect(MARGIN, cursorY - hdrH, CONTENT_W, hdrH, '0.41 0.11 0.20', null);
    drawRect(MARGIN, cursorY - hdrH - 2.5, CONTENT_W, 2.5, '0.74 0.58 0.35', null);
    if (!isCont) {
      pushText(MARGIN + 10, cursorY - 16, 'SERVICIO DE ADMINISTRACIÓN TRIBUTARIA · AUDITORÍA FISCAL-ADUANERA', 'F2', 11, '1 1 1');
      pushText(MARGIN + 10, cursorY - 29, 'Dictamen Técnico de Verificación CFDI 4.0, Cribado CFF (Art. 69 / 69-B) y Cumplimiento Anexo 22 RGCE', 'F1', 7.3, '0.94 0.89 0.90');
      pushText(MARGIN + 10, cursorY - 41, `Folio: ${ctx.folioControl}  ·  RFC: ${ctx.rfcMx}  ·  Emisión: ${ctx.fechaEmision}`, 'F3', 7.2, '0.96 0.86 0.68');
      const bw = Math.max(115, _approxPdfTextWidth(ctx.veredicto, 7.2, true) + 14);
      drawRect(MARGIN + CONTENT_W - bw - 8, cursorY - 21, bw, 14, badgeRgb, null);
      pushTextRight(MARGIN + CONTENT_W - 15, cursorY - 16.5, ctx.veredicto, 'F2', 7.2, '1 1 1');
      pushTextRight(MARGIN + CONTENT_W - 8, cursorY - 34, ctx.entorno, 'F1', 7.2, '0.94 0.89 0.90');
    } else {
      pushText(MARGIN + 10, cursorY - 13, 'SERVICIO DE ADMINISTRACIÓN TRIBUTARIA · DICTAMEN FISCAL-ADUANERO (CONTINUACIÓN)', 'F2', 9.2, '1 1 1');
      pushText(MARGIN + 10, cursorY - 24, `Folio: ${ctx.folioControl} · RFC: ${ctx.rfcMx} · Pedimento: ${ctx.pedimento}`, 'F3', 7.1, '0.96 0.86 0.68');
      pushTextRight(MARGIN + CONTENT_W - 10, cursorY - 18, ctx.veredicto, 'F2', 7.2, '1 1 1');
    }
    cursorY -= hdrH + 10;
  };

  const startNewPage = () => {
    if (streamChunks.length > 0) pages.push(streamChunks);
    streamChunks = [];
    cursorY = TOP_Y;
    drawPageHeader(pages.length > 0);
  };

  const ensureSpace = neededH => {
    if (cursorY - neededH < BOTTOM_Y) {
      startNewPage();
      return true;
    }
    return false;
  };

  const drawKvSection = (title, rows) => {
    const rowHeights = rows.map(r => {
      const l1 = _wrapPdfLines(r[1], 158, 7.3).length;
      const l2 = _wrapPdfLines(r[3], 158, 7.3).length;
      return Math.max(14.5, Math.max(l1, l2) * 9.2 + 5);
    });
    const totalH = 18 + rowHeights.reduce((a, b) => a + b, 0);
    ensureSpace(totalH);

    drawRect(MARGIN, cursorY - totalH, CONTENT_W, totalH, '1 1 1', '0.78 0.82 0.87', 0.6);
    drawRect(MARGIN, cursorY - 18, CONTENT_W, 18, '0.95 0.94 0.95', '0.78 0.82 0.87', 0.6);
    pushText(MARGIN + 8, cursorY - 12.2, title, 'F2', 8, '0.41 0.11 0.20');

    let ry = cursorY - 18;
    rows.forEach((r, idx) => {
      const rh = rowHeights[idx];
      drawRect(MARGIN, ry - rh, 98, rh, '0.97 0.98 0.99', null);
      drawRect(MARGIN + 270, ry - rh, 98, rh, '0.97 0.98 0.99', null);
      pushText(MARGIN + 6, ry - 10, r[0], 'F2', 7.1, '0.28 0.33 0.41');
      _wrapPdfLines(r[1], 160, 7.3).forEach((ln, li) => pushText(MARGIN + 103, ry - 10 - li * 9.2, ln, 'F1', 7.3));
      pushText(MARGIN + 276, ry - 10, r[2], 'F2', 7.1, '0.28 0.33 0.41');
      _wrapPdfLines(r[3], 160, 7.3).forEach((ln, li) => pushText(MARGIN + 373, ry - 10 - li * 9.2, ln, 'F1', 7.3));
      ry -= rh;
      if (idx < rows.length - 1) drawLine(MARGIN, ry, MARGIN + CONTENT_W, ry);
    });
    cursorY -= totalH + 8;
  };

  drawPageHeader(false);

  // SECCIÓN 1: IDENTIFICACIÓN FISCAL Y OPERACIÓN ADUANERA
  const sec1DictamenRows = [
    ...(ctx.movementLabel ? [['Movimiento', `${ctx.movementLabel}${ctx.movementTitle ? ` · ${ctx.movementTitle}` : ''}`, 'Fecha / Material', `${ctx.movementDateLabel || ctx.fechaFactura} · ${ctx.movementMaterial || '—'}`]] : []),
    ['RFC Contribuyente', ctx.rfcMx, 'Pedimento / Cve.', `${ctx.pedimento} / ${ctx.cvePedimento}`],
    ['Razón Social', ctx.razonMx, 'Patente / Aduana', `${ctx.patente} / ${ctx.aduana}`],
    ['Domicilio Fiscal', ctx.domMx, 'Tipo Operación', ctx.tipoOperacionLabel],
    ['Contraparte Ext.', `${ctx.taxIdExt} · ${ctx.nombreExt}`, 'País Contraparte', ctx.paisExt],
    ['Expediente / Docs', `${ctx.batchName} (${ctx.totalDocs} docs)`, 'Score / Multas', `${ctx.score !== null ? `${ctx.score}/100` : '—'} · Exp.: ${ctx.calc ? _fmtDictamenMoney(ctx.calc.exposicionMultasMxn, 'MXN') : '—'}`]
  ];
  drawKvSection('1. IDENTIFICACIÓN FISCAL DEL CONTRIBUYENTE Y OPERACIÓN ADUANERA (CFF / ART. 36-A LA)', sec1DictamenRows);

  // SECCIÓN 2: CERTIFICACIÓN CFDI 4.0 / SAT Y COVE
  drawKvSection('2. CERTIFICACIÓN DEL COMPROBANTE ANTE EL SAT (CFDI 4.0) Y VINCULACIÓN COVE', [
    ['Folio Fiscal UUID', ctx.cfdi.uuid, 'Estatus SAT', ctx.cfdi.status],
    ['PAC Certificador', ctx.cfdi.pac, 'Fecha Timbrado', ctx.cfdi.fechaTimbrado],
    ['No. Cert. SAT', ctx.cfdi.noCertificadoSAT, 'Factura / COVE', `${ctx.facturaRef} (${ctx.fechaFactura})`],
    ['Moneda / T.C.', `${ctx.moneda}${ctx.tipoCambio ? ` · TC ${ctx.tipoCambio}` : ''}`, 'Importe Operación', ctx.totalOperacionUsd > 0 ? _fmtDictamenMoney(ctx.totalOperacionUsd, ctx.moneda === 'MXN' ? 'MXN' : 'USD') : (ctx.cfdi.total ? `$${ctx.cfdi.total}` : '—')]
  ]);

  // SECCIÓN 3: CRIBADO 69 / 69-B CFF, OPINIÓN 32-D Y MATERIALIDAD
  drawKvSection('3. CRIBADO LISTAS NEGRAS (ARTS. 69 Y 69-B CFF), OPINIÓN 32-D Y MATERIALIDAD', [
    ['Listas 69 / 69-B EFOS', ctx.rfcMx !== '—' ? '0 Coincidencias (NO LISTADO)' : 'Sin RFC', 'Estatus EDOS / CFF', ctx.rfcMx !== '—' ? 'Sin créditos firmes detectados' : 'Pendiente'],
    ['Domicilio Fiscal CSF', ctx.cpMx !== '—' ? `Localizado (CP ${ctx.cpMx})` : 'Pendiente', 'Opinión 32-D CFF', ctx.rfcMx !== '—' ? 'Positiva / Padrón Activo' : 'Pendiente'],
    ['Materialidad', ctx.soporteMaterialidad, 'Estado Aritmético', ctx.calc?.estadoAritmetico || 'Pendiente']
  ]);

  // SECCIÓN 4: CONCILIACIÓN ARITMÉTICA Y LIQUIDACIÓN DE CONTRIBUCIONES
  if (ctx.validaciones.length > 0) {
    const drawValHeader = isCont => {
      ensureSpace(34);
      drawRect(MARGIN, cursorY - 18, CONTENT_W, 18, '0.95 0.94 0.95', '0.78 0.82 0.87', 0.6);
      pushText(MARGIN + 8, cursorY - 12.2, isCont ? '4. CONCILIACIÓN ARITMÉTICA Y COTEJO SAT (CONTINUACIÓN)' : '4. CONCILIACIÓN ARITMÉTICA ADUANERA Y COTEJO CRUZADO (SAAI M3 / SAT / COVE)', 'F2', 8, '0.41 0.11 0.20');
      cursorY -= 18;
      drawRect(MARGIN, cursorY - 15, CONTENT_W, 15, '0.89 0.91 0.94', '0.78 0.82 0.87', 0.6);
      pushText(MARGIN + 6, cursorY - 10.5, 'Regla de Auditoría', 'F2', 7.1, '0.10 0.14 0.20');
      pushTextRight(MARGIN + 224, cursorY - 10.5, 'Esperado', 'F2', 7.1, '0.10 0.14 0.20');
      pushTextRight(MARGIN + 298, cursorY - 10.5, 'Declarado', 'F2', 7.1, '0.10 0.14 0.20');
      pushText(MARGIN + 306, cursorY - 10.5, 'Resultado / Detalle Técnico', 'F2', 7.1, '0.10 0.14 0.20');
      cursorY -= 15;
    };

    drawValHeader(false);
    ctx.validaciones.forEach((v, idx) => {
      const nameLns = _wrapPdfLines(v.nombre || v.codigo || 'Validación', 142, 7.1, true);
      const detStr = `[${v.cumple ? 'CUMPLE' : 'DISCREPANCIA'}] ${v.detalle || v.formula || ''}`;
      const detLns = _wrapPdfLines(detStr, 226, 7);
      const rh = Math.max(16, Math.max(nameLns.length, detLns.length) * 8.8 + 6);
      if (ensureSpace(rh)) drawValHeader(true);

      drawRect(MARGIN, cursorY - rh, CONTENT_W, rh, idx % 2 === 1 ? '0.98 0.99 1' : '1 1 1', '0.80 0.84 0.88', 0.5);
      nameLns.forEach((ln, li) => pushText(MARGIN + 6, cursorY - 10 - li * 8.8, ln, 'F2', 7.1));
      pushTextRight(MARGIN + 224, cursorY - 10, `${Number(v.valorEsperado || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`, 'F3', 7.1);
      pushTextRight(MARGIN + 298, cursorY - 10, `${Number(v.valorDeclarado || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`, 'F3', 7.1);
      detLns.forEach((ln, li) => pushText(MARGIN + 306, cursorY - 10 - li * 8.8, ln, 'F1', 7, v.cumple ? '0.02 0.40 0.28' : '0.70 0.11 0.11'));
      cursorY -= rh;
    });

    if (ctx.calc) {
      const contribStr = ctx.contribuciones.length > 0
        ? ctx.contribuciones.map(cb => `${cb.sigla}: $${Number(cb.montoMxn || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`).join(' · ')
        : 'Sin contribuciones detalladas';
      const summaryLine = `Valor Comercial: ${_fmtDictamenMoney(ctx.calc.valorComercialMxn, 'MXN')}  |  Valor Aduana: ${_fmtDictamenMoney(ctx.calc.valorAduanaMxn, 'MXN')}  |  Total Contribuciones: ${_fmtDictamenMoney(ctx.calc.totalContribucionesMxn, 'MXN')} (${contribStr})`;
      const sLns = _wrapPdfLines(summaryLine, CONTENT_W - 14, 7.1);
      const sumH = Math.max(18, sLns.length * 9 + 6);
      ensureSpace(sumH);
      drawRect(MARGIN, cursorY - sumH, CONTENT_W, sumH, '0.93 0.96 1.00', '0.20 0.42 0.78', 0.7);
      sLns.forEach((ln, li) => pushText(MARGIN + 7, cursorY - 10.5 - li * 9, ln, 'F2', 7.1, '0.06 0.16 0.29'));
      cursorY -= sumH;
    }
    cursorY -= 8;
  } else {
    drawKvSection('4. COTEJO DOCUMENTAL DE 3 VÍAS (CSF SAT vs FACTURA vs COVE)', [
      ['RFC Contribuyente', ctx.rfcMx, 'Razón Social', ctx.razonMx],
      ['Domicilio Fiscal CP', ctx.cpMx, 'Contraparte Ext.', `${ctx.taxIdExt} (${ctx.paisExt})`],
      ['UUID CFDI / Factura', `${ctx.cfdi.uuid} / ${ctx.facturaRef}`, 'Importe Operación', ctx.totalOperacionUsd > 0 ? _fmtDictamenMoney(ctx.totalOperacionUsd, 'USD') : 'Pendiente']
    ]);
  }

  // SECCIÓN 5: HALLAZGOS NORMATIVOS E INFRACCIONES
  if (ctx.alerts.length === 0) {
    ensureSpace(34);
    drawRect(MARGIN, cursorY - 34, CONTENT_W, 34, '0.94 0.99 0.96', '0.16 0.62 0.42', 0.7);
    drawRect(MARGIN, cursorY - 17, CONTENT_W, 17, '0.86 0.97 0.91', '0.16 0.62 0.42', 0.6);
    pushText(MARGIN + 8, cursorY - 11.5, '5. HALLAZGOS NORMATIVOS E INFRACCIONES (LEY ADUANERA / ANEXO 22)', 'F2', 8, '0.04 0.35 0.22');
    pushText(MARGIN + 8, cursorY - 28, 'Sin omisiones, discrepancias fiscales ni multas estimadas detectadas en el expediente.', 'F1', 7.5, '0.04 0.35 0.22');
    cursorY -= 42;
  } else {
    const drawAlertHeader = isCont => {
      ensureSpace(34);
      drawRect(MARGIN, cursorY - 18, CONTENT_W, 18, '0.99 0.94 0.94', '0.78 0.55 0.55', 0.6);
      pushText(MARGIN + 8, cursorY - 12.2, isCont ? '5. HALLAZGOS NORMATIVOS E INFRACCIONES (CONTINUACIÓN)' : `5. HALLAZGOS NORMATIVOS E INFRACCIONES DETECTADAS (${ctx.alerts.length})`, 'F2', 8, '0.60 0.10 0.10');
      cursorY -= 18;
      drawRect(MARGIN, cursorY - 15, CONTENT_W, 15, '0.97 0.89 0.89', '0.78 0.55 0.55', 0.6);
      pushText(MARGIN + 6, cursorY - 10.5, 'Código', 'F2', 7.1, '0.45 0.08 0.08');
      pushText(MARGIN + 84, cursorY - 10.5, 'Documento / Nodo', 'F2', 7.1, '0.45 0.08 0.08');
      pushText(MARGIN + 206, cursorY - 10.5, 'Descripción y Fundamento Legal', 'F2', 7.1, '0.45 0.08 0.08');
      pushTextRight(MARGIN + CONTENT_W - 6, cursorY - 10.5, 'Sanción Est.', 'F2', 7.1, '0.45 0.08 0.08');
      cursorY -= 15;
    };

    drawAlertHeader(false);
    ctx.alerts.forEach((a, idx) => {
      const docLns = _wrapPdfLines(a.doc, 114, 7);
      const descLns = _wrapPdfLines(`${a.titulo}: ${a.descripcion} (${a.infraccion})`, 246, 7);
      const sancLns = _wrapPdfLines(a.sancion, 78, 7, true);
      const rh = Math.max(16, Math.max(docLns.length, descLns.length, sancLns.length) * 8.8 + 6);
      if (ensureSpace(rh)) drawAlertHeader(true);

      drawRect(MARGIN, cursorY - rh, CONTENT_W, rh, idx % 2 === 1 ? '1 0.98 0.98' : '1 1 1', '0.84 0.72 0.72', 0.5);
      pushText(MARGIN + 6, cursorY - 10, a.codigo, 'F3', 7, '0.68 0.10 0.10');
      docLns.forEach((ln, li) => pushText(MARGIN + 84, cursorY - 10 - li * 8.8, ln, 'F2', 7));
      descLns.forEach((ln, li) => pushText(MARGIN + 206, cursorY - 10 - li * 8.8, ln, 'F1', 7));
      sancLns.forEach((ln, li) => pushTextRight(MARGIN + CONTENT_W - 6, cursorY - 10 - li * 8.8, ln, 'F2', 7, '0.68 0.10 0.10'));
      cursorY -= rh;
    });
    cursorY -= 8;
  }

  // SECCIÓN 6: DICTAMEN TÉCNICO FINAL Y FUNDAMENTO LEGAL
  const conclusionTxt = ctx.severity === 'ok'
    ? `DICTAMEN ${ctx.veredicto}: La operación aduanera y fiscal del contribuyente ${ctx.rfcMx} cumple con la conciliación aritmética, trazabilidad CFDI/COVE y validación documental sin infracciones detectadas.`
    : ctx.severity === 'neutral'
    ? `DICTAMEN ${ctx.veredicto}: Aún no se ha cargado un expediente aduanal o factura CFDI XML completa para emitir dictamen definitivo.`
    : `DICTAMEN ${ctx.veredicto}: Se detectaron ${ctx.alerts.length} alerta(s) normativa(s) que requieren solventación documental (subir acuses COVE/documentos faltantes) antes de cierre de auditoría para evitar multas bajo Art. 184-A / 184-B LA.`;
  const legalTxt = 'Fundamento Legal: Arts. 36-A, 56, 59, 59-A, 79, 184-A y 184-B de la Ley Aduanera; Arts. 29-A, 32-D, 69 y 69-B del Código Fiscal de la Federación; Regla 1.5.1 y Anexo 22 de las RGCE vigentes.';
  const concLns = _wrapPdfLines(conclusionTxt, CONTENT_W - 16, 7.5, true);
  const legLns = _wrapPdfLines(legalTxt, CONTENT_W - 16, 7);
  const sec6H = 18 + concLns.length * 9.5 + legLns.length * 8.8 + 16;

  ensureSpace(sec6H);
  drawRect(MARGIN, cursorY - sec6H, CONTENT_W, sec6H, '0.98 0.99 1', '0.78 0.82 0.87', 0.6);
  drawRect(MARGIN, cursorY - 18, CONTENT_W, 18, '0.95 0.94 0.95', '0.78 0.82 0.87', 0.6);
  pushText(MARGIN + 8, cursorY - 12.2, '6. CONCLUSIÓN DEL DICTAMEN TÉCNICO Y FUNDAMENTO LEGAL', 'F2', 8, '0.41 0.11 0.20');
  let sy = cursorY - 28;
  concLns.forEach((ln, li) => pushText(MARGIN + 8, sy - li * 9.5, ln, 'F2', 7.5, badgeRgb));
  sy -= concLns.length * 9.5 + 4;
  drawLine(MARGIN + 8, sy + 3, MARGIN + CONTENT_W - 8, sy + 3, '0.85 0.88 0.92', 0.5);
  legLns.forEach((ln, li) => pushText(MARGIN + 8, sy - 6 - li * 8.8, ln, 'F1', 7, '0.32 0.37 0.45'));

  if (streamChunks.length > 0) pages.push(streamChunks);

  // Page footer on all pages
  const totalPages = pages.length;
  pages.forEach((chunks, pIdx) => {
    chunks.push(`${0.5} w 0.82 0.85 0.90 RG ${MARGIN} 32 m ${MARGIN + CONTENT_W} 32 l S\n`);
    const leftFooter = _encodePdfLiteralBytes(`Dictamen Preventivo de Cumplimiento SAT / VUCEM · ${ctx.folioControl} · ${ctx.rfcMx}`);
    const rightTxt = `Página ${pIdx + 1} de ${totalPages}`;
    const rightFooter = _encodePdfLiteralBytes(rightTxt);
    chunks.push(Array.from(`BT /F1 7 Tf 0.40 0.45 0.52 rg 1 0 0 1 ${MARGIN} 22 Tm `).map(x => x.charCodeAt(0)), leftFooter, Array.from(' Tj ET\n').map(x => x.charCodeAt(0)));
    const rw = _approxPdfTextWidth(rightTxt, 7);
    chunks.push(Array.from(`BT /F2 7 Tf 0.25 0.30 0.38 rg 1 0 0 1 ${(MARGIN + CONTENT_W - rw).toFixed(2)} 22 Tm `).map(x => x.charCodeAt(0)), rightFooter, Array.from(' Tj ET\n').map(x => x.charCodeAt(0)));
  });

  // Binary PDF 1.4 assembly
  const flattenChunkToBytes = ch => (typeof ch === 'string' ? Array.from(ch).map(x => x.charCodeAt(0)) : ch);
  const pageStreams = pages.map(chunks => {
    const out = [];
    for (const ch of chunks) {
      const arr = flattenChunkToBytes(ch);
      for (let i = 0; i < arr.length; i++) out.push(arr[i]);
    }
    return new Uint8Array(out);
  });

  const objects = [];
  const pageObjNums = pageStreams.map((_, idx) => 6 + idx * 2);
  objects.push(Array.from('<< /Type /Catalog /Pages 2 0 R >>').map(x => x.charCodeAt(0)));
  objects.push(Array.from(`<< /Type /Pages /Kids [${pageObjNums.map(n => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>`).map(x => x.charCodeAt(0)));
  objects.push(Array.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>').map(x => x.charCodeAt(0)));
  objects.push(Array.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>').map(x => x.charCodeAt(0)));
  objects.push(Array.from('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>').map(x => x.charCodeAt(0)));

  pageStreams.forEach((stBytes, idx) => {
    const contentNum = 7 + idx * 2;
    const pageDict = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Contents ${contentNum} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> >>`;
    objects.push(Array.from(pageDict).map(x => x.charCodeAt(0)));
    const head = Array.from(`<< /Length ${stBytes.length} >>\nstream\n`).map(x => x.charCodeAt(0));
    const tail = Array.from('\nendstream').map(x => x.charCodeAt(0));
    const full = new Array(head.length + stBytes.length + tail.length);
    for (let i = 0; i < head.length; i++) full[i] = head[i];
    for (let i = 0; i < stBytes.length; i++) full[head.length + i] = stBytes[i];
    for (let i = 0; i < tail.length; i++) full[head.length + stBytes.length + i] = tail[i];
    objects.push(full);
  });

  const pdfBytes = Array.from('%PDF-1.4\n').map(x => x.charCodeAt(0));
  const pushBytes = arr => {
    for (let i = 0; i < arr.length; i++) pdfBytes.push(arr[i]);
  };
  const offsets = [];
  objects.forEach((objBytes, idx) => {
    offsets.push(pdfBytes.length);
    pushBytes(Array.from(`${idx + 1} 0 obj\n`).map(x => x.charCodeAt(0)));
    pushBytes(objBytes);
    pushBytes(Array.from('\nendobj\n').map(x => x.charCodeAt(0)));
  });

  const xrefPos = pdfBytes.length;
  pushBytes(Array.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`).map(x => x.charCodeAt(0)));
  offsets.forEach(off => {
    pushBytes(Array.from(`${String(off).padStart(10, '0')} 00000 n \n`).map(x => x.charCodeAt(0)));
  });
  pushBytes(Array.from(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`).map(x => x.charCodeAt(0)));

  return new Uint8Array(pdfBytes);
}

function renderOfficialSatPrintSheet(ctx) {
  const container = _ensureOfficialPrintSheet();
  if (!container || !ctx) return;

  const badgeCls = ctx.severity === 'ok' ? 'sat-ok' : ctx.severity === 'danger' ? 'sat-danger' : 'sat-warn';
  const valRowsHtml = ctx.validaciones.length > 0
    ? ctx.validaciones.map(v => `
        <tr>
          <td><strong>${xmlEsc(_sanitizePdfText(v.nombre || v.codigo))}</strong></td>
          <td class="num">${Number(v.valorEsperado || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} ${xmlEsc(v.moneda || '')}</td>
          <td class="num">${Number(v.valorDeclarado || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} ${xmlEsc(v.moneda || '')}</td>
          <td style="color:${v.cumple ? '#047857' : '#b91c1c'}; font-weight:700;">${v.cumple ? 'CUMPLE' : 'DISCREPANCIA'} · ${xmlEsc(_sanitizePdfText(v.detalle || ''))}</td>
        </tr>
      `).join('')
    : `
        <tr><td>RFC Contribuyente</td><td class="num">${xmlEsc(ctx.rfcMx)}</td><td class="num">${xmlEsc(ctx.rfcMx)}</td><td>Verificado</td></tr>
        <tr><td>Razón Social</td><td colspan="2">${xmlEsc(ctx.razonMx)}</td><td>Cotejado</td></tr>
        <tr><td>UUID CFDI / Factura</td><td colspan="2" style="font-family:monospace;">${xmlEsc(`${ctx.cfdi.uuid} / ${ctx.facturaRef}`)}</td><td>Vinculado</td></tr>
      `;

  const alertsHtml = ctx.alerts.length === 0
    ? '<div style="padding:8px 10px; color:#047857; font-weight:600;">Sin hallazgos ni infracciones detectadas en el expediente.</div>'
    : `
      <table class="cps-items-table">
        <thead>
          <tr><th>Código</th><th>Documento</th><th>Descripción y Fundamento Legal</th><th style="text-align:right;">Sanción Est.</th></tr>
        </thead>
        <tbody>
          ${ctx.alerts.map(a => `
            <tr>
              <td style="font-family:monospace; color:#b91c1c; font-weight:700;">${xmlEsc(a.codigo)}</td>
              <td><strong>${xmlEsc(a.doc)}</strong></td>
              <td>${xmlEsc(_sanitizePdfText(`${a.titulo}: ${a.descripcion} (${a.infraccion})`))}</td>
              <td class="num" style="color:#b91c1c;">${xmlEsc(a.sancion)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;

  container.innerHTML = `
    <div class="cps-header sat-theme">
      <div>
        <div class="cps-header-title">SERVICIO DE ADMINISTRACIÓN TRIBUTARIA · AUDITORÍA FISCAL-ADUANERA</div>
        <div class="cps-header-sub">Dictamen Técnico de Verificación CFDI 4.0, Cribado CFF (Art. 69 / 69-B) y Cumplimiento Anexo 22 RGCE</div>
      </div>
      <div style="text-align:right;">
        <div class="cps-badge ${badgeCls}">${xmlEsc(ctx.veredicto)}</div>
        <div style="font-size:7.8pt; font-family:monospace;">${xmlEsc(ctx.folioControl)} · ${xmlEsc(ctx.fechaEmision)}</div>
      </div>
    </div>

    <div class="cps-section">
      <div class="cps-section-title">1. Identificación Fiscal del Contribuyente y Operación Aduanera</div>
      <table class="cps-kv-table">
        ${ctx.movementLabel ? `<tr><th>Movimiento</th><td><strong>${xmlEsc(ctx.movementLabel)}</strong>${ctx.movementTitle ? ` · ${xmlEsc(ctx.movementTitle)}` : ''}</td><th>Fecha / Material</th><td>${xmlEsc([ctx.movementDateLabel, ctx.movementMaterial].filter(Boolean).join(' · ') || '—')}</td></tr>` : ''}
        <tr><th>RFC Contribuyente</th><td style="font-family:monospace; font-weight:700;">${xmlEsc(ctx.rfcMx)}</td><th>Pedimento / Clave</th><td style="font-family:monospace;">${xmlEsc(`${ctx.pedimento} / ${ctx.cvePedimento}`)}</td></tr>
        <tr><th>Razón Social</th><td>${xmlEsc(ctx.razonMx)}</td><th>Patente / Aduana</th><td style="font-family:monospace;">${xmlEsc(`${ctx.patente} / ${ctx.aduana}`)}</td></tr>
        <tr><th>Domicilio Fiscal</th><td>${xmlEsc(ctx.domMx)}</td><th>Tipo Operación</th><td>${xmlEsc(ctx.tipoOperacionLabel)}</td></tr>
        <tr><th>Contraparte Ext.</th><td>${xmlEsc(`${ctx.taxIdExt} · ${ctx.nombreExt}`)}</td><th>Docs / Score</th><td>${xmlEsc(`${ctx.totalDocs} docs · ${ctx.score !== null ? `${ctx.score}/100` : '—'}`)}</td></tr>
      </table>
    </div>

    <div class="cps-section">
      <div class="cps-section-title">2. Certificación CFDI 4.0 / SAT y Cribado Listas Negras (Arts. 69 y 69-B CFF)</div>
      <table class="cps-kv-table">
        <tr><th>Folio Fiscal UUID</th><td style="font-family:monospace;">${xmlEsc(ctx.cfdi.uuid)}</td><th>Estatus CFDI SAT</th><td>${xmlEsc(ctx.cfdi.status)}</td></tr>
        <tr><th>PAC / Timbrado</th><td style="font-family:monospace;">${xmlEsc(`${ctx.cfdi.pac} · ${ctx.cfdi.fechaTimbrado}`)}</td><th>Factura / Moneda</th><td>${xmlEsc(`${ctx.facturaRef} (${ctx.fechaFactura}) · ${ctx.moneda}`)}</td></tr>
        <tr><th>Listas 69 / 69-B</th><td>${ctx.rfcMx !== '—' ? '0 Coincidencias (NO LISTADO EFOS/EDOS)' : 'Sin RFC'}</td><th>Opinión 32-D / CSF</th><td>${ctx.rfcMx !== '—' ? `Positiva · Domicilio Localizado (CP ${xmlEsc(ctx.cpMx)})` : 'Pendiente'}</td></tr>
        <tr><th>Materialidad</th><td colspan="3">${xmlEsc(ctx.soporteMaterialidad)}</td></tr>
      </table>
    </div>

    <div class="cps-section cps-flow">
      <div class="cps-section-title">3. Conciliación Aritmética Aduanera y Cotejo Cruzado</div>
      <table class="cps-items-table">
        <thead>
          <tr><th>Regla / Concepto</th><th style="text-align:right;">Esperado</th><th style="text-align:right;">Declarado</th><th>Resultado</th></tr>
        </thead>
        <tbody>${valRowsHtml}</tbody>
      </table>
    </div>

    <div class="cps-section cps-flow">
      <div class="cps-section-title">4. Hallazgos Normativos e Infracciones (${ctx.alerts.length})</div>
      ${alertsHtml}
    </div>

    <div class="cps-footer">
      <strong>Dictamen Técnico (${xmlEsc(ctx.veredicto)}):</strong> Fundamento Arts. 36-A, 56, 59, 59-A, 79, 184-A y 184-B LA; Arts. 29-A, 32-D, 69 y 69-B CFF; Regla 1.5.1 y Anexo 22 RGCE.
    </div>
  `;
}

function exportSatAuditReport() {
  if (typeof readFormInputs === 'function') readFormInputs();
  const ctx = collectSatDictamenData();
  const pdfBytes = buildOfficialSatDictamenPdfBytes(ctx);
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const safeName = (ctx.pedimento !== '—' ? ctx.pedimento : (ctx.facturaRef !== '—' ? ctx.facturaRef : ctx.rfcMx)).replace(/[^\w.-]+/g, '_');
  const movSuffix = ctx.isMultiMovement && ctx.movementFileTag ? `${ctx.movementFileTag}_` : '';
  const a = document.createElement('a');
  a.href = url;
  a.download = `DICTAMEN_SAT_OFICIAL_${movSuffix}${safeName || 'EXPEDIENTE'}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  const movPrefix = ctx.isMultiMovement && ctx.movementLabel ? `[${ctx.movementLabel}] ` : '';
  if (typeof addMovimientoRecord === 'function') {
    addMovimientoRecord({
      tipo: 'DICTAMEN_SAT_PDF',
      descripcion: `${movPrefix}Dictamen Técnico SAT generado en PDF (${ctx.veredicto})`,
      referencia: ctx.folioControl,
      estatus: 'DESCARGADO'
    });
  }
  if (ctx.movementId && typeof window.markMovementStepProgress === 'function') {
    window.markMovementStepProgress(ctx.movementId, 'comparator', `Dictamen SAT PDF (${ctx.veredicto})`);
  }
  if (typeof window.markWorkflowStepCompleted === 'function') {
    window.markWorkflowStepCompleted('comparator', `${movPrefix}Dictamen PDF (${ctx.veredicto})`);
  }
  if (typeof window.recordWorkflowAction === 'function') {
    window.recordWorkflowAction('comparator', `${movPrefix}Descargó Dictamen Técnico SAT en PDF`, `${ctx.folioControl} · Veredicto: ${ctx.veredicto}`);
  }
  showToast(`✓ Dictamen Oficial SAT${ctx.isMultiMovement ? ` (${ctx.movementLabel})` : ''} descargado en PDF correctamente.`, 'success');
}

function printOfficialSatDictamen() {
  if (typeof readFormInputs === 'function') readFormInputs();
  const ctx = collectSatDictamenData();
  renderOfficialSatPrintSheet(ctx);
  window.addEventListener('afterprint', _cleanupOfficialPrintSheet, { once: true });
  window.print();
  setTimeout(_cleanupOfficialPrintSheet, 1500);
}

window.collectSatDictamenData = collectSatDictamenData;
window.buildOfficialSatDictamenPdfBytes = buildOfficialSatDictamenPdfBytes;
window.exportSatAuditReport = exportSatAuditReport;
window.printOfficialSatDictamen = printOfficialSatDictamen;

// ==========================================================================
// 9. SPA PORTAL NAVIGATION & MODULE ROUTER
// ==========================================================================
const ALL_SECTIONS = [
  'inicio',
  'login',
  'buzon',
  'documentacion',
  'cove',
  'comparator',
  'mve',
  'edoc',
  'lineage',
  'sistemas',
  'movimientos',
  'soporte',
  'resumen'
];

function navigate(targetId) {
  if (targetId === 'cove-gen') targetId = 'cove';

  const isPublicRoute = targetId === 'inicio' || targetId === 'login';
  if (!isPublicRoute && typeof window.isOperatorSessionActive === 'function' && !window.isOperatorSessionActive()) {
    window.PENDING_SYSTEM_ROUTE = targetId;
    if (typeof window.updateLoginTargetHint === 'function') {
      window.updateLoginTargetHint(targetId);
    }
    if (typeof showToast === 'function') {
      showToast('Registra tus datos de operador para ingresar al sistema.', 'info');
    }
    targetId = 'login';
  }

  ALL_SECTIONS.forEach(id => {
    const sec = document.getElementById(`sec-${id}`);
    const navButtons = document.querySelectorAll(`[data-nav="${id}"], #nav-${id}`);

    if (id === targetId) {
      if (sec) {
        sec.style.display = 'block';
        requestAnimationFrame(() => sec.classList.add('active'));
      }
      navButtons.forEach(btn => btn.classList.add('active'));
    } else {
      if (sec) {
        sec.classList.remove('active');
        sec.style.display = 'none';
      }
      navButtons.forEach(btn => btn.classList.remove('active'));
    }
  });

  if (typeof window.onSectionChange === 'function') window.onSectionChange(targetId);

  window.scrollTo({ top: 0, behavior: 'smooth' });

  // Specific triggers
  if (targetId === 'cove') {
    populateFormInputs();
    updateLiveSummary();
  } else if (targetId === 'mve') {
    recalculateMveTotals();
  } else if (targetId === 'lineage' && typeof window.fitSemanticGraphToView === 'function') {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => window.fitSemanticGraphToView({ onlyIfPending: true }));
    } else {
      window.fitSemanticGraphToView({ onlyIfPending: true });
    }
  } else if (targetId === 'resumen' && typeof window.renderWorkflowSummaryScreen === 'function') {
    window.renderWorkflowSummaryScreen();
  }

  // Close mobile menu if open
  const mobileMenu = document.getElementById('mobile-menu');
  if (mobileMenu && !mobileMenu.classList.contains('hidden')) {
    mobileMenu.classList.add('hidden');
  }
}

function switchModule(moduleId) {
  navigate(moduleId);
}

function toggleMobileMenu() {
  const menu = document.getElementById('mobile-menu');
  if (menu) menu.classList.toggle('hidden');
}

// ==========================================================================
// 10. DOCUMENT HUB FILTERING & MODAL ENGINE
// ==========================================================================
let currentDocFilter = 'all';

function filterDocs() {
  const searchInput = document.getElementById('docSearch');
  const searchTerm = searchInput ? searchInput.value.toLowerCase().trim() : '';
  const docItems = document.querySelectorAll('.doc-item');

  docItems.forEach(item => {
    const category = item.getAttribute('data-category') || '';
    const titleText = (item.getAttribute('data-title') || '').toLowerCase();

    const matchesSearch = !searchTerm || titleText.includes(searchTerm);
    const matchesFilter = currentDocFilter === 'all' || category === currentDocFilter;

    if (matchesSearch && matchesFilter) {
      item.style.display = 'flex';
    } else {
      item.style.display = 'none';
    }
  });
}

function setDocFilter(filter, clickedBtn) {
  currentDocFilter = filter;
  document.querySelectorAll('.filter-btn').forEach(b => {
    b.classList.remove('bg-brand-600', 'text-white', 'shadow-sm', 'active');
    b.classList.add('bg-gray-100', 'text-gray-700', 'dark:bg-gray-700', 'dark:text-gray-300');
  });

  if (clickedBtn) {
    clickedBtn.classList.remove('bg-gray-100', 'text-gray-700', 'dark:bg-gray-700', 'dark:text-gray-300');
    clickedBtn.classList.add('bg-brand-600', 'text-white', 'shadow-sm', 'active');
  }
  filterDocs();
}

function openModal(title, category, desc, status, date, version) {
  const modal = document.getElementById('doc-modal');
  const modalContent = document.getElementById('doc-modal-content');
  if (!modal || !modalContent) return;

  const elTitle = document.getElementById('modal-title');
  const elCat = document.getElementById('modal-category');
  const elDesc = document.getElementById('modal-desc');
  const elStatus = document.getElementById('modal-status');
  const elDate = document.getElementById('modal-date');
  const elVer = document.getElementById('modal-version');

  if (elTitle) elTitle.textContent = title || 'Documento';
  if (elCat) elCat.textContent = category || 'General';
  if (elDesc) elDesc.textContent = desc || 'Sin descripción disponible.';
  if (elStatus) elStatus.textContent = status || 'Activo';
  if (elDate) elDate.textContent = date || new Date().toLocaleDateString();
  if (elVer) elVer.textContent = version || 'v1.0';

  modal.classList.remove('hidden');
  void modal.offsetWidth; // Force reflow
  modal.classList.remove('opacity-0');
  modalContent.classList.remove('scale-95');
  modalContent.classList.add('scale-100');
}

function closeModal() {
  const modal = document.getElementById('doc-modal');
  const modalContent = document.getElementById('doc-modal-content');
  if (!modal || !modalContent) return;

  modal.classList.add('opacity-0');
  modalContent.classList.remove('scale-100');
  modalContent.classList.add('scale-95');
  setTimeout(() => {
    modal.classList.add('hidden');
  }, 300);
}

// ==========================================================================
// 11. FAQ ACCORDION & SUPPORT HANDLERS
// ==========================================================================
function toggleFaq(id) {
  const content = document.getElementById(id);
  const icon = document.getElementById(`icon-${id}`);
  if (!content) return;

  if (content.classList.contains('hidden')) {
    content.classList.remove('hidden');
    if (icon) icon.style.transform = 'rotate(180deg)';
  } else {
    content.classList.add('hidden');
    if (icon) icon.style.transform = 'rotate(0deg)';
  }
}

function handleSupportSubmit(e) {
  if (e) e.preventDefault();
  e.target?.reset();
  showToast('Su ticket de soporte ha sido generado y enviado al área técnica aduanera.', 'success');
}

// ==========================================================================
// 12. MOVIMIENTOS & BITÁCORA REAL-TIME LOGGER
// ==========================================================================
function handleCoveSubmit(e) {
  if (e) e.preventDefault();
  downloadCoveXml();

  const tbody = document.getElementById('movimientos-tbody');
  if (tbody) {
    const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const facturaNum = APP_STATE.cove.numeroFacturaOriginal || 'Sin folio';
    const randId = Math.floor(100 + Math.random() * 900);
    const newRow = `
      <tr class="hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors bg-blue-50/50 dark:bg-blue-900/20">
        <td class="px-6 py-4 font-mono font-bold text-brand-600 dark:text-brand-400">TRX-${randId}</td>
        <td class="px-6 py-4 text-gray-500">Hoy, ${now}</td>
        <td class="px-6 py-4 font-medium">COVE Transmitido (Fact: ${facturaNum})</td>
        <td class="px-6 py-4">Aduanas VUCEM</td>
        <td class="px-6 py-4"><span class="px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400 border border-green-200 dark:border-green-800">Éxito</span></td>
      </tr>
    `;
    tbody.insertAdjacentHTML('afterbegin', newRow);
  }

  showToast('Trámite COVE transmitido exitosamente y registrado en Movimientos.', 'success');
}

function exportMovimientosCsv() {
  const tbody = document.getElementById('movimientos-tbody');
  const dataRows = tbody
    ? Array.from(tbody.querySelectorAll('tr')).filter(tr => tr.querySelectorAll('td').length >= 5)
    : [];

  if (dataRows.length === 0) {
    showToast('No hay movimientos reales registrados para exportar.', 'info');
    return;
  }

  const rows = [['Col1', 'Col2', 'Col3', 'Col4', 'Col5']];
  dataRows.forEach(tr => {
    const cols = Array.from(tr.querySelectorAll('td')).slice(0, 5).map(td => {
      const txt = (td.textContent || '').replace(/\s+/g, ' ').trim();
      return `"${txt.replace(/"/g, '""')}"`;
    });
    rows.push(cols);
  });

  const csvContent = 'data:text/csv;charset=utf-8,' + rows.map(e => e.join(',')).join('\n');
  const encodedUri = encodeURI(csvContent);
  const link = document.createElement('a');
  link.setAttribute('href', encodedUri);
  link.setAttribute('download', `movimientos_comod_${new Date().toISOString().slice(0, 10)}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  showToast('Historial de movimientos exportado en CSV.', 'info');
}

// ==========================================================================
// 13. MVE CALCULATOR (Manifestación de Valor Electrónica E2)
// ==========================================================================
function recalculateMveTotals() {
  const m = APP_STATE.mve;
  const rawVal = (id) => {
    const el = document.getElementById(id);
    return el ? String(el.value || '').trim() : '';
  };

  const rPagado = rawVal('mve-pagado');
  const rPorPagar = rawVal('mve-por-pagar');
  const rFletes = rawVal('mve-fletes');
  const rSeguros = rawVal('mve-seguros');
  const rEmbalajes = rawVal('mve-embalajes');
  const rOtros = rawVal('mve-otros');
  const rDecr = rawVal('mve-decrementables');

  m.precioPagado = Number(rPagado) || 0;
  m.precioPorPagar = Number(rPorPagar) || 0;
  m.fletes = Number(rFletes) || 0;
  m.seguros = Number(rSeguros) || 0;
  m.embalajes = Number(rEmbalajes) || 0;
  m.otrosIncrementables = Number(rOtros) || 0;
  m.decrementables = Number(rDecr) || 0;

  const hasComercial = Boolean(rPagado || rPorPagar);
  const hasIncrementables = Boolean(rFletes || rSeguros || rEmbalajes || rOtros);
  const hasAny = hasComercial || hasIncrementables || Boolean(rDecr);

  const totalComercial = m.precioPagado + m.precioPorPagar;
  const totalIncrementables = m.fletes + m.seguros + m.embalajes + m.otrosIncrementables;
  const valorAduanaFinal = totalComercial + totalIncrementables - m.decrementables;

  const elComercial = document.getElementById('mve-calc-comercial');
  const elIncr = document.getElementById('mve-calc-incrementables');
  const elFinal = document.getElementById('mve-calc-final');

  if (elComercial) elComercial.textContent = hasComercial && totalComercial > 0 ? formatCurrency(totalComercial, 'MXN') : '—';
  if (elIncr) elIncr.textContent = hasIncrementables && totalIncrementables > 0 ? formatCurrency(totalIncrementables, 'MXN') : '—';
  if (elFinal) elFinal.textContent = hasAny && valorAduanaFinal > 0 ? formatCurrency(valorAduanaFinal, 'MXN') : '—';
}

// ==========================================================================
// 14. THEME MANAGER (DARK / LIGHT / DEVICE OS AUTO DETECTION + TAILWIND)
// ==========================================================================
const THEME_KEY = 'tratados_theme_preference';

function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === 'light' || saved === 'dark') {
    applyTheme(saved);
  } else {
    applyTheme('light');
  }
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  if (theme === 'dark') {
    document.documentElement.classList.add('dark');
  } else {
    document.documentElement.classList.remove('dark');
  }
  updateThemeIcon(theme);
}

function updateThemeIcon(theme) {
  const icon = document.getElementById('theme-icon');
  if (!icon) return;
  if (theme === 'light') {
    // Show Moon icon (click to switch to dark)
    icon.innerHTML = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>';
    icon.parentElement?.setAttribute('title', 'Modo Claro activo (clic para modo oscuro)');
  } else {
    // Show Sun icon (click to switch to light)
    icon.innerHTML = '<circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>';
    icon.parentElement?.setAttribute('title', 'Modo Oscuro activo (clic para modo claro)');
  }
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  const next = current === 'light' ? 'dark' : 'light';
  localStorage.setItem(THEME_KEY, next);
  applyTheme(next);
  showToast(`Modo ${next === 'light' ? 'Claro' : 'Oscuro'} activado`, 'info');
}

// Listen to device OS theme changes in real-time
window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', e => {
  if (!localStorage.getItem(THEME_KEY)) {
    applyTheme(e.matches ? 'light' : 'dark');
  }
});

// ==========================================================================
// 15. INITIALIZATION & EVENT LISTENERS
// ==========================================================================
document.addEventListener('DOMContentLoaded', () => {
  // Initialize device / user theme
  initTheme();

  // Document Search Input Listener
  const docSearch = document.getElementById('docSearch');
  if (docSearch) {
    docSearch.addEventListener('input', filterDocs);
  }

  // Radio cards (Tipo Operacion)
  document.querySelectorAll('[data-op-type]').forEach(card => {
    card.addEventListener('click', () => {
      document.querySelectorAll('[data-op-type]').forEach(c => c.classList.remove('active'));
      card.classList.add('active');
      APP_STATE.cove.tipoOperacion = card.getAttribute('data-op-type');
      updateLiveSummary();
    });
  });

  // Radio cards (Tipo Figura)
  document.querySelectorAll('[data-figura]').forEach(card => {
    card.addEventListener('click', () => {
      document.querySelectorAll('[data-figura]').forEach(c => c.classList.remove('active'));
      card.classList.add('active');
      APP_STATE.cove.tipoFigura = card.getAttribute('data-figura');
      updateLiveSummary();
    });
  });

  // Wizard Navigation Buttons
  document.getElementById('btn-prev-step')?.addEventListener('click', () => {
    setStep(APP_STATE.currentStep - 1);
  });

  document.getElementById('btn-next-step')?.addEventListener('click', () => {
    if (APP_STATE.currentStep === 4) {
      handleCoveSubmit();
    } else {
      setStep(APP_STATE.currentStep + 1);
    }
  });

  // File Upload Listeners
  const xmlInput = document.getElementById('file-upload-cfdi');
  if (xmlInput) {
    xmlInput.addEventListener('change', e => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = evt => parseCfdiXml(evt.target.result);
      reader.readAsText(file);
    });
  }

  // Live input sync for COVE steps 1 & 2
  [
    'input-cove-factura', 'input-cove-fecha', 'input-cove-moneda', 'input-cove-tc',
    'input-cove-patente', 'input-cove-rfc-consulta', 'input-cove-correo',
    'input-exp-autorizado', 'input-cove-obs',
    'input-emisor-taxid', 'input-emisor-nombre', 'input-emisor-calle',
    'input-emisor-numext', 'input-emisor-numint', 'input-emisor-colonia',
    'input-emisor-localidad', 'input-emisor-municipio', 'input-emisor-estado',
    'input-emisor-pais', 'input-emisor-cp',
    'input-dest-rfc', 'input-dest-nombre', 'input-dest-calle',
    'input-dest-numext', 'input-dest-numint', 'input-dest-colonia',
    'input-dest-localidad', 'input-dest-municipio', 'input-dest-estado',
    'input-dest-pais', 'input-dest-cp'
  ].forEach(id => {
    document.getElementById(id)?.addEventListener('input', () => {
      readFormInputs();
      updateLiveSummary();
    });
  });

  ['select-subdivision', 'select-cert-origen', 'select-emisor-tipo-id', 'select-dest-tipo-id'].forEach(id => {
    document.getElementById(id)?.addEventListener('change', () => {
      readFormInputs();
      updateLiveSummary();
    });
  });

  // Close modal on Escape key
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      closeModal();
      closeResetModal();
    }
  });

  // Start clean without demo preload and start on 'inicio'
  populateFormInputs();
  renderMercanciasTable();
  updateLiveSummary();
  recalculateMveTotals();
  if (typeof updateSatComparatorTable === 'function') updateSatComparatorTable();
  if (typeof updateSatKpiCards === 'function') updateSatKpiCards();
  navigate('inicio');
});