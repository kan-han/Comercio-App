# Contexto de Integración Backend para Asistentes de IA (Frontend Prompt)

> **Instrucciones para compañeros del equipo:**
> Adjunta este archivo junto con `api-types.ts` (y opcionalmente `openapi.json`) en tu asistente de IA (ChatGPT, Claude, Cursor, Antigravity, Copilot) cuando le pidas diseñar o conectar tu propuesta de Frontend.

---

## ⚠️ Reglas Obligatorias de Onboarding, Git y Alcance (EJECUTAR ANTES DE ESCRIBIR CÓDIGO)

Este repositorio usa un flujo de **diseño en paralelo por ramas**: cada compañero desarrolla su propia propuesta visual de Frontend en una rama independiente para comparar diseños y elegir el mejor, utilizando todos el mismo motor Backend sin interferir entre sí.

**Como agente de IA, DEBES cumplir estas reglas estrictas antes de crear o editar cualquier archivo:**

1. **Identifica primero quién está desarrollando (Paso 0 obligatorio):**
   - Antes de escribir código o modificar archivos, **pregunta explícitamente al desarrollador**:
     - **¿Quién está desarrollando hoy?** (nombre o alias corto, en minúsculas y sin espacios, ej. `carlos`, `ana`) para asociar correctamente su rama (`frontend/<nombre>`) y su carpeta (`frontend-<nombre>/`).
     - **¿Qué stack y estilo visual quieres para tu propuesta?** (framework preferido, paleta clara/oscura, enfoque de UI) para adaptar mejor cada componente a su idea desde el inicio.
   - Si no conoces su nombre o alias, **detente y pregúntalo antes de crear ramas o carpetas**.
2. **Verificar y crear rama propia antes de empezar:**
   - Ejecuta `git branch --show-current` y `git status`.
   - Si la rama actual es `main` (o `master`), o no corresponde a `frontend/<nombre>`, **NO hagas ningún cambio todavía**. Crea o cámbiate inmediatamente a su rama personal partiendo de `main`:
     ```bash
     git checkout -b frontend/<nombre>
     ```
     *(Ejemplo: `git checkout -b frontend/carlos`, `git checkout -b frontend/ana`).*
3. **Prohibido tocar `main`:**
   - **NUNCA** hagas `git commit`, `git merge`, `git rebase` ni `git push` hacia `main`.
   - Todos los commits y pushes deben ir **exclusivamente** a la rama personal del compañero:
     ```bash
     git push -u origin frontend/<nombre>
     ```
4. **Carpeta dedicada por compañero (`frontend-<nombre>/`):**
   - Crea todo el proyecto de Frontend dentro de una carpeta propia en la raíz del repositorio llamada **`frontend-<nombre>/`** (por ejemplo `frontend-carlos/`, `frontend-ana/`), verificando primero que no exista conflicto con la carpeta de otro compañero.
   - **No** uses el nombre genérico `frontend/`, ya que está intencionalmente ignorado en `.gitignore`.
5. **Backend en modo SOLO LECTURA (no modificar):**
   - **No edites, renombres ni borres** ningún archivo dentro de `backend/` ni `docker-compose.yml`. El motor de IA, la auditoría Anexo 22, la base de datos SQLite y los endpoints `/api/v1/*` ya están terminados, probados y dockerizados.
   - Para levantar el backend localmente y probar tu diseño, ejecuta desde la raíz del repo:
     ```bash
     docker compose up --build -d
     ```
     (Quedará disponible en `http://localhost:8000` con Swagger en `http://localhost:8000/docs`).
6. **Libertad creativa total en diseño y tecnología:**
   - Tienes libertad absoluta para elegir el framework/stack (React, Next.js, Vue, Svelte, Vite, Tailwind, etc.), la identidad visual, paletas de colores, animaciones y arquitectura de pantallas.
   - El único requisito técnico es consumir los endpoints `/api/v1/*` respetando estrictamente los contratos de `backend/docs/api-types.ts` y `backend/docs/openapi.json`.

---

## Contexto del Sistema (Para la IA)

Estás construyendo el **Frontend** para **Comercio App**, un sistema de **Auditoría Documental y Cálculos Aduanales con IA (Anexo 22 RGCE y Ley Aduanera de México)**.
El **Backend FastAPI** ya está terminado, dockerizado y corriendo en `http://localhost:8000` (o accesible mediante proxy `/api/v1`). **No debes modificar el backend**; debes consumir sus endpoints REST `/api/v1/*` respetando estrictamente las interfaces de `api-types.ts`.

### Reglas Clave del Contrato de Datos
1. **Subida y Análisis (`POST /api/v1/expedientes/analizar`):**
   - Enviar `FormData` con el campo `files` (acepta uno o varios `.zip`, `.pdf`, `.xml`, `.xlsx`, `.m3`, `.092`, `.err`).
   - Devuelve `CustomsGraphResponse`:
     - `expediente_db_id` (`number`): ID persistido en SQLite.
     - `identidad`: `{ numero_pedimento, patente, aduana, cve_pedimento, rfc }`.
     - `calculo_aduanal` (`CustomsArithmeticSummary`):
       - Distingue automáticamente `tipoOperacion`: `"IMPORTACION"` vs `"EXPORTACION_RETORNO"`.
       - En **Importación**, el Valor en Aduana es `valorComercialMxn + totalIncrementablesMxn = valorAduanaMxn`.
       - En **Exportación** (`RT`, `V1`, `A1-EXD`), `valorAduanaMxn` y `totalIncrementablesMxn` son legalmente `0`, y la base es `valorComercialMxn`.
       - Renderiza siempre la lista `calculo_aduanal.validaciones[]` (cada ítem tiene `nombre`, `formula`, `valorEsperado`, `valorDeclarado`, `diferencia`, `moneda`, `cumple`, `detalle`) y `calculo_aduanal.contribuciones[]` (`DTA`, `PRV`, `IVA_PRV`, `IGI`, `IVA`).
     - `nodes` (`GraphNode[]`): ya traen coordenadas `(x, y)` calculadas en 4 columnas semánticas (`x = 80, 440, 800, 1160`). Los nodos con `format === "FALTANTE"` y `status === "danger"` representan omisiones documentales detectadas (nodos fantasma).
     - `edges` (`GraphEdge[]`): usan la propiedad **`from`** (no `from_node`) y **`to`**. Las aristas con `isDashed === true` e `isDanger === true` conectan el pedimento con una omisión crítica.
     - `estructura_ordenada` (`PlanDocumentoOrdenado[]`): muestra a qué carpeta normativa (`01_...` a `05_...`) y con qué `nombre_estandarizado` se moverá cada documento.
     - `logs` (`ConsoleLogEntry[]`) y `metrics` (`PipelineMetrics`): logs detallados del pipeline con tiempos en `ms` y `ram_mb`.

2. **Descarga del Paquete `.ZIP` Ordenado Anti-Multas (`GET /api/v1/expedientes/{id}/exportar-zip`):**
   - Pasa `expediente_db_id` (o `batchId`).
   - El endpoint devuelve un binario `application/zip` con los **archivos originales reales intactos** leídos desde la tabla `archivos_binarios` (`BLOB`) de SQLite, organizados en las 5 carpetas normativas más `00_DICTAMEN_AUDITORIA_Y_CUMPLIMIENTO.json` y `00_INDICE_NORMATIVO_EXPEDIENTE.txt`.
   - Extrae el nombre del archivo desde el header `Content-Disposition`.

3. **Historial SQLite y Bitácora (`GET /api/v1/expedientes`, `GET /api/v1/expedientes/{db_id}`, `DELETE /api/v1/expedientes/{db_id}`, `GET /api/v1/bitacora`):**
   - Permite listar expedientes previos, filtrarlos por `?semaforo=`, `?cve_pedimento=` o `?q=`, recargar su grafo/cálculos sin volver a subir el `.zip`, eliminar expedientes de prueba y visualizar el Audit Trail completo de `bitacora_operaciones`.

4. **Catálogo de las 23 Clases Documentales (`GET /api/v1/catalogo/clases`):**
   - Devuelve las 23 clases que predice el modelo RandomForest (`.joblib`) y las 5 carpetas normativas.
