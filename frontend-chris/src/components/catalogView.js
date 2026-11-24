import { getCatalogoClases } from '../api.js';
import { escapeHtml } from '../utils.js';

export async function renderCatalogView(container, state) {
  container.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Catálogo Normativo de Clasificación Documental (RandomForest ML)</h2>
          <div class="panel-subtitle">23 clases documentales aduanales mapeadas a las 5 carpetas normativas del paquete .ZIP</div>
        </div>
        <div class="filter-bar">
          <input class="input input-search" id="cat-search" type="search" placeholder="Filtrar por código, nombre o descripción..." />
          <select class="select" id="cat-folder">
            <option value="">Todas las carpetas normativas</option>
          </select>
        </div>
      </div>
      <div class="table-wrap" id="cat-table-host">
        <div class="empty-state"><p>Cargando catálogo de clases ML...</p></div>
      </div>
    </div>
  `;

  try {
    const catalog = state.catalogCache || (await getCatalogoClases());
    state.catalogCache = catalog;

    const folderSelect = container.querySelector('#cat-folder');
    for (const f of catalog.carpetas_normativas || []) {
      const opt = document.createElement('option');
      opt.value = f;
      opt.textContent = f;
      folderSelect.appendChild(opt);
    }

    const searchInput = container.querySelector('#cat-search');
    const host = container.querySelector('#cat-table-host');

    const renderTable = () => {
      const q = searchInput.value.trim().toLowerCase();
      const folder = folderSelect.value;
      const rows = (catalog.clases || []).filter((c) => {
        if (folder && c.carpeta_normativa !== folder) return false;
        if (!q) return true;
        return (
          c.codigo.toLowerCase().includes(q) ||
          c.nombre_amigable.toLowerCase().includes(q) ||
          c.descripcion.toLowerCase().includes(q)
        );
      });

      if (!rows.length) {
        host.innerHTML = `<div class="empty-state"><h3>Sin coincidencias</h3><p>Ajusta tu búsqueda o carpeta normativa.</p></div>`;
        return;
      }

      host.innerHTML = `
        <table class="data-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Código ML</th>
              <th>Documento Aduanal</th>
              <th>Descripción Normativa</th>
              <th>Carpeta Destino (.ZIP)</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (c, i) => `
                <tr>
                  <td class="mono" style="color:var(--ink-muted);">${String(i + 1).padStart(2, '0')}</td>
                  <td class="mono" style="font-weight:600;color:var(--ink-primary);">${escapeHtml(c.codigo)}</td>
                  <td style="font-weight:600;">${escapeHtml(c.nombre_amigable)}</td>
                  <td style="font-size:12.5px;color:var(--ink-secondary);">${escapeHtml(c.descripcion)}</td>
                  <td><span class="badge badge-info">${escapeHtml(c.carpeta_normativa)}</span></td>
                </tr>
              `
              )
              .join('')}
          </tbody>
        </table>
      `;
    };

    searchInput.addEventListener('input', renderTable);
    folderSelect.addEventListener('change', renderTable);
    renderTable();
  } catch (err) {
    container.querySelector('#cat-table-host').innerHTML = `
      <div class="empty-state"><h3>Error al cargar catálogo</h3><p>${escapeHtml(err.message)}</p></div>
    `;
  }
}
