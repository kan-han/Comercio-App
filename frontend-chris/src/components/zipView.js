import { escapeHtml, formatKb, iconSvg } from '../utils.js';

const FOLDER_ACCENTS = ['#9a5f35', '#c8955c', '#733e59', '#6e452f', '#52303c'];

export function renderZipView(container, graph, onExportZip, onToast) {
  const plan = Array.isArray(graph?.estructura_ordenada) ? graph.estructura_ordenada : [];
  const exportId = graph?.expediente_db_id ?? graph?.batchId;

  const grouped = new Map();
  for (const item of plan) {
    const folder = item.carpeta_normativa || '99_Sin_Clasificar';
    if (!grouped.has(folder)) grouped.set(folder, []);
    grouped.get(folder).push(item);
  }
  const sortedFolders = Array.from(grouped.entries()).sort(([a], [b]) => a.localeCompare(b));

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:18px;">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Empaquetado Normativo Anti-Multas (.ZIP desde Bóveda SQLite BLOB)</h3>
            <div class="panel-subtitle">
              Archivos binarios originales intactos bit-a-bit renombrados y organizados en 5 carpetas normativas + dictamen JSON e índice TXT
            </div>
          </div>
          <button class="btn btn-success btn-sm" id="zip-view-download-btn" type="button" ${
            exportId ? '' : 'disabled'
          }>
            <span class="btn-icon">${iconSvg('download')}</span>
            <span>Descargar .ZIP Ordenado</span>
          </button>
        </div>

        <div class="panel-body">
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;margin-bottom:18px;">
            <div class="spec-row">
              <div class="spec-num">00</div>
              <div class="spec-content">
                <strong class="mono">00_DICTAMEN_AUDITORIA_Y_CUMPLIMIENTO.json</strong>
                <span>Dictamen estructurado completo con grafo, hallazgos y conciliación aritmética.</span>
              </div>
            </div>
            <div class="spec-row">
              <div class="spec-num">00</div>
              <div class="spec-content">
                <strong class="mono">00_INDICE_NORMATIVO_EXPEDIENTE.txt</strong>
                <span>Índice legible para auditoría SAT / ANAM con inventario y hashes SHA-256.</span>
              </div>
            </div>
          </div>

          ${
            sortedFolders.length
              ? sortedFolders
                  .map(
                    ([folder, items], fIdx) => `
                <div class="folder-group">
                  <div class="folder-group-head" style="border-left-color:${FOLDER_ACCENTS[fIdx % FOLDER_ACCENTS.length]};">
                    <div class="folder-name">
                      <span class="btn-icon" style="color:${FOLDER_ACCENTS[fIdx % FOLDER_ACCENTS.length]};">${iconSvg('folder')}</span>
                      <span>${escapeHtml(folder)}/</span>
                    </div>
                    <span class="badge badge-neutral mono">${items.length} ${
                      items.length === 1 ? 'archivo' : 'archivos'
                    }</span>
                  </div>
                  <div class="table-wrap">
                    <table class="data-table">
                      <thead>
                        <tr>
                          <th>Nombre Estandarizado Destino</th>
                          <th>Archivo Original</th>
                          <th>Clase ML</th>
                          <th class="text-right">Confianza ML</th>
                          <th class="text-right">Peso</th>
                          <th>Origen Binario</th>
                          <th>SHA-256</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${items
                          .map((doc) => {
                            const conf = Math.max(0, Math.min(100, Number(doc.confianza_pct || 0)));
                            const confColor = conf >= 80 ? '#0d6e59' : conf >= 55 ? '#a15c07' : '#b42318';
                            return `
                              <tr>
                                <td class="mono" style="font-weight:600;color:var(--ink-primary);">${escapeHtml(
                                  doc.nombre_estandarizado
                                )}</td>
                                <td class="mono" style="font-size:11.5px;color:var(--ink-secondary);">${escapeHtml(
                                  doc.archivo_original
                                )}</td>
                                <td>
                                  <div style="font-weight:600;font-size:12px;">${escapeHtml(doc.nombre_amigable)}</div>
                                  <div class="mono" style="font-size:10.5px;color:var(--ink-muted);">${escapeHtml(
                                    doc.clase_documento
                                  )}</div>
                                </td>
                                <td class="text-right">
                                  <div class="conf-meter">
                                    <div class="conf-track">
                                      <div class="conf-fill" style="width:${conf}%;background:${confColor};"></div>
                                    </div>
                                    <span class="mono" style="font-size:11.5px;font-weight:700;color:${confColor};">${conf.toFixed(1)}%</span>
                                  </div>
                                </td>
                                <td class="text-right mono">${formatKb(doc.peso_kb)}</td>
                                <td>
                                  <span class="badge badge-info">${escapeHtml(
                                    doc.origen_contenido || 'BINARIO_ORIGINAL_SQLITE'
                                  )}</span>
                                </td>
                                <td class="mono" style="font-size:11px;">
                                  ${
                                    doc.sha256
                                      ? `<button class="btn btn-secondary btn-xs copy-sha-btn" data-sha="${escapeHtml(
                                          doc.sha256
                                        )}" type="button" title="${escapeHtml(doc.sha256)}">${escapeHtml(
                                          doc.sha256.slice(0, 12)
                                        )}…</button>`
                                      : '—'
                                  }
                                </td>
                              </tr>
                            `;
                          })
                          .join('')}
                      </tbody>
                    </table>
                  </div>
                </div>
              `
                  )
                  .join('')
              : `<div class="empty-state"><h3>Sin plan de archivos ordenados</h3><p>No hay documentos clasificados en este expediente.</p></div>`
          }
        </div>
      </div>
    </div>
  `;

  const dlBtn = container.querySelector('#zip-view-download-btn');
  if (dlBtn && exportId) {
    dlBtn.addEventListener('click', () => onExportZip(exportId));
  }

  container.querySelectorAll('.copy-sha-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sha = btn.getAttribute('data-sha');
      if (sha) {
        navigator.clipboard?.writeText(sha);
        onToast?.('SHA-256 copiado al portapapeles.', 'ok');
      }
    });
  });
}
