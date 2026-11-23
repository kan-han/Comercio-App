# Guía de Integración y Contrato de API v1 — Comercio App Backend

Esta guía documenta el **Backend de Auditoría Documental y Cálculos Aduanales (API v1)** para que cualquier desarrollador de Frontend (o asistente de IA) pueda construir interfaces completas sin modificar el backend.

---

## 1. Información General y Documentación Interactiva

- **URL Base local / Docker:** `http://localhost:8000`
- **Prefijo API v1:** `/api/v1`
- **CORS:** Habilitado para cualquier origen (`*`), exponiendo el header `Content-Disposition` para descargas `.zip`.
- **Base de Datos:** SQLite3 autocontenida (`aduana_sistema.db`). Si el archivo `.db` no existe al arrancar el servidor, **se crea automáticamente desde 0** con sus 5 tablas relacionales (`expedientes`, `documentos_expediente`, `archivos_binarios`, `hallazgos_auditoria`, `bitacora_operaciones`).
- **Documentación Interactiva en Vivo:**
  - **Swagger UI:** `http://localhost:8000/docs`
  - **ReDoc:** `http://localhost:8000/redoc`
  - **Esquema OpenAPI 3.1 JSON:** `http://localhost:8000/openapi.json` (también disponible estáticamente en `./openapi.json`)
  - **Tipos TypeScript:** `./api-types.ts`

---

## 2. Resumen de Endpoints (`/api/v1/*`)

| Método | Ruta | Resumen |Modelo de Respuesta |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/health` | Estado del servidor, clasificador ML (`23` clases) y estadísticas SQLite. | `HealthResponse` |
| `GET` | `/api/v1/catalogo/clases` | Lista oficial de las **23 clases documentales** y las **5 carpetas normativas** del `.zip`. | `CatalogoClasesResponse` |
| `POST` | `/api/v1/expedientes/analizar` | Sube uno o varios archivos (`.zip`, `.pdf`, `.xml`, `.xlsx`, `.m3`, `.err`), clasifica, audita, calcula liquidación (`IMP/EXP`), coteja documentos y guarda binarios en SQLite. | `CustomsGraphResponse` |
| `GET` | `/api/v1/expedientes` | Lista expedientes guardados en SQLite con filtros (`?semaforo=`, `?cve_pedimento=`, `?q=`, `?limit=`, `?offset=`). | `ExpedientesListResponse` |
| `GET` | `/api/v1/expedientes/{db_id}` | Obtiene el detalle completo de un expediente guardado en SQLite (cabecera, documentos, hallazgos, cálculo aduanal y grafo). | `ExpedienteDetalleResponse` |
| `GET` | `/api/v1/expedientes/{identificador}/exportar-zip` | Descarga un archivo `.zip` binario con los **archivos originales intactos** renombrados y acomodados en sus 5 carpetas normativas + dictamen JSON e índice TXT. | `application/zip` (Binario) |
| `DELETE` | `/api/v1/expedientes/{db_id}` | Elimina un expediente de prueba de SQLite y registra la operación en la bitácora. | `ExpedienteDeleteResponse` |
| `GET` | `/api/v1/bitacora` | Consulta la bitácora del sistema (`bitacora_operaciones`) con filtros (`?expediente_id=`, `?modulo=`, `?nivel=`, `?limit=`). | `BitacoraResponse` |

---

## 3. Los 4 Flujos Principales para el Frontend

### Flujo 1: Subir un `.zip` o archivos sueltos para Auditoría (`POST /api/v1/expedientes/analizar`)
El endpoint recibe `multipart/form-data` con la llave **`files`** (puede contener un `.zip` completo con subcarpetas/zips anidados o múltiples archivos sueltos).

```typescript
import type { CustomsGraphResponse } from './api-types';

export async function analizarExpediente(archivos: File[]): Promise<CustomsGraphResponse> {
  const formData = new FormData();
  for (const file of archivos) {
    formData.append('files', file, file.name);
  }

  const res = await fetch('http://localhost:8000/api/v1/expedientes/analizar', {
    method: 'POST',
    body: formData,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
    throw new Error(err.detail || 'Error al analizar expediente');
  }
  return res.json();
}
```

**Qué devuelve `CustomsGraphResponse`:**
- `expediente_db_id`: ID numérico asignado en SQLite (úsalo para consultar detalle o descargar el `.zip` ordenado).
- `identidad`: `{ numero_pedimento, patente, aduana, cve_pedimento, rfc }`.
- `calculo_aduanal`: Objeto `CustomsArithmeticSummary` con:
  - `tipoOperacion`: `"IMPORTACION"` o `"EXPORTACION_RETORNO"`.
  - `fuenteDatos`: `"SAAI_M3"`, `"PEDIMENTO_PDF"` o `"XML_PDF_RESPALDO"`.
  - Totales financieros: `tipoCambio`, `valorFacturasUsd`, `valorPartidasUsd`, `valorComercialMxn`, `fletesMxn`, `segurosMxn`, `embalajesMxn`, `otrosIncrementablesMxn`, `totalIncrementablesMxn`, `valorAduanaMxn`, `totalContribucionesMxn`, `exposicionMultasMxn`.
  - `contribuciones[]`: desglose de `DTA`, `PRV`, `IVA_PRV`, `IGI`, `IVA`.
  - `validaciones[]`: lista de reglas matemáticas y cotejos documentales ejecutados (`cumple: true | false`, `formula`, `valorEsperado`, `valorDeclarado`, `diferencia`, `detalle`).
- `nodes[]` y `edges[]`: Grafo posicionado en 4 columnas semánticas (`x = 80, 440, 800, 1160`) libre de colisiones. Los documentos obligatorios faltantes aparecen como nodos fantasma con `format: "FALTANTE"` y `status: "danger"`, unidos por aristas con `isDashed: true` e `isDanger: true`.
- `estructura_ordenada[]`: Vista previa de cómo quedará organizado cada documento dentro del `.zip` (`carpeta_normativa`, `nombre_estandarizado`, `ruta_destino_zip`).
- `logs[]` y `metrics`: Telemetría paso a paso con tiempos en `ms` y consumo de `RAM MB`.

---

### Flujo 2: Descargar el `.zip` Ordenado con Archivos Originales (`GET /api/v1/expedientes/{id}/exportar-zip`)
El backend recupera los **bytes originales intactos (`BLOB`)** desde la tabla `archivos_binarios` de SQLite y construye en memoria un `.zip` con las 5 carpetas normativas, `00_DICTAMEN_AUDITORIA_Y_CUMPLIMIENTO.json` y `00_INDICE_NORMATIVO_EXPEDIENTE.txt`.

```typescript
export async function descargarZipOrdenado(expedienteId: number | string): Promise<void> {
  const res = await fetch(
    `http://localhost:8000/api/v1/expedientes/${encodeURIComponent(String(expedienteId))}/exportar-zip`
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
    throw new Error(err.detail || 'No se pudo exportar el ZIP');
  }

  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match ? match[1] : `EXPEDIENTE_${expedienteId}_ORDENADO.zip`;

  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
}
```

**Estructura interna del `.zip` descargado:**
```text
EXPEDIENTE_{PEDIMENTO}_{RFC}_ORDENADO.zip
├── 00_DICTAMEN_AUDITORIA_Y_CUMPLIMIENTO.json
├── 00_INDICE_NORMATIVO_EXPEDIENTE.txt
├── 01_Pedimento_y_Despacho_SAAI/
│   └── PED_{PEDIMENTO}_01_PEDIMENTO_PRINCIPAL.pdf
├── 02_Valor_Comercial_y_CFDI/
│   └── PED_{PEDIMENTO}_01_FACTURA_COMERCIAL.pdf
├── 03_Declaraciones_VUCEM_COVE_y_eDoc/
│   └── PED_{PEDIMENTO}_01_DETALLE_COVE.pdf
├── 04_Transporte_Logistica_y_Empaque/
│   └── PED_{PEDIMENTO}_01_TRANSPORTE_BL_CARTAPORTE.pdf
└── 05_Valoracion_Art59_Origen_y_Calidad/
    ├── PED_{PEDIMENTO}_01_MANIFESTACION_VALOR.pdf
    └── PED_{PEDIMENTO}_01_HOJA_CALCULO_VALOR.pdf
```

---

### Flujo 3: Consultar Historial, Filtrar y Ver Detalle desde SQLite
- **Listar con filtros:**
  `GET /api/v1/expedientes?cve_pedimento=A1&semaforo=APROBADO&q=6090646&limit=50&offset=0`
- **Re-abrir un expediente guardado sin volver a subirlo:**
  `GET /api/v1/expedientes/{db_id}` → devuelve `{ expediente, documentos, hallazgos, calculo_aduanal, grafo }`.
- **Eliminar un expediente de prueba:**
  `DELETE /api/v1/expedientes/{db_id}`

---

### Flujo 4: Visualizar la Bitácora del Sistema (Audit Trail SQLite)
- `GET /api/v1/bitacora?limit=100` (o filtrando por `?expediente_id=1&modulo=AUDITOR-ANEXO22&nivel=warn`).
- Devuelve todos los eventos registrados en `bitacora_operaciones` junto con el bloque `estadisticas` (`total_expedientes`, `total_documentos`, `total_archivos_binarios`, `volumen_binarios_kb`, `total_hallazgos`, `total_eventos_bitacora`).

---

## 4. Códigos de Respuesta HTTP Estándar

- `200 OK`: Operación exitosa (JSON o `application/zip`).
- `400 Bad Request`: No se enviaron archivos (`files` vacío) o el `.zip` subido está corrupto/vacío. Devuelve `{"detail": "..."}`.
- `404 Not Found`: El `db_id` o `identificador` solicitado no existe en SQLite. Devuelve `{"detail": "..."}`.
- `422 Unprocessable Entity`: Parámetro de ruta o query con tipo inválido (ej. `db_id` no numérico).
