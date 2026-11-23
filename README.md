# Comercio App — Motor Backend de Auditoría Documental y Cálculo Aduanal

API REST construida con **FastAPI + SQLite (`BLOB` Vault) + Machine Learning (`.joblib`)** para la ingesta, clasificación automática, auditoría normativa (**Anexo 22 RGCE** y **Ley Aduanera de México**), conciliación aritmética (**Importación vs Exportación**) y organización anti-multas en `.zip` de expedientes aduanales.

---

## Inicio Rápido (Levantar el Backend)

### Opción 1: Con Docker Compose (Recomendada)

```bash
docker compose up --build -d
```

### Opción 2: En local con Python 3.11+

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

> **Nota sobre la base de datos:** Al iniciar, el backend crea automáticamente `aduana_sistema.db` desde `0` (sin datos de prueba precargados) e inicializa las 5 tablas SQLite, incluida la bóveda de binarios originales (`archivos_binarios`).

### URLs disponibles al levantar (`http://localhost:8000`)

| Recurso | URL |
| :--- | :--- |
| **Swagger UI interactivo** | `http://localhost:8000/docs` |
| **ReDoc** | `http://localhost:8000/redoc` |
| **Esquema OpenAPI 3.1** | `http://localhost:8000/openapi.json` |
| **Health Check** | `http://localhost:8000/api/v1/health` |

---

## Flujo de Trabajo para el Equipo de Frontend (Propuestas por Ramas)

En este repositorio cada compañero desarrolla su propia propuesta de diseño de Frontend en una **rama independiente** para comparar diseños y elegir el mejor, utilizando todos el mismo motor Backend sin interferir entre sí.

### Reglas obligatorias antes de empezar

1. **Identifica quién está desarrollando (si usas un agente de IA):** al iniciar la sesión, el asistente de IA preguntará tu **nombre/alias** y tu **enfoque visual / stack** para ubicarte en la rama correcta y adaptar el diseño sin mezclar archivos con otros compañeros.
2. **Nunca trabajes ni hagas `push` directo en `main`** (`main` se mantiene limpia únicamente con el Backend + Docker + Docs).
3. **Crea tu rama personal** desde `main` antes de editar o crear archivos:
   ```bash
   git checkout main
   git pull origin main
   git checkout -b frontend/<tu-nombre>
   ```
   *(Ejemplo: `git checkout -b frontend/carlos`, `git checkout -b frontend/ana`).*
4. **Crea tu proyecto en tu propia carpeta `frontend-<tu-nombre>/`** en la raíz del repositorio (por ejemplo `frontend-carlos/`).
   - No uses el nombre genérico `frontend/`, ya que está intencionalmente ignorado en `.gitignore`.
5. **No modifiques `backend/` ni `docker-compose.yml`**: el backend está terminado y probado; solo consúmelo vía `/api/v1/*`.
6. **Libertad creativa total**: puedes usar el stack que prefieras (React, Next.js, Vue, Svelte, Vite, Tailwind, etc.) y proponer tu propio diseño visual y UX.
7. **Sube tus avances solo a tu rama**:
   ```bash
   git add frontend-<tu-nombre>
   git commit -m "feat(frontend): propuesta de diseño <tu-nombre>"
   git push -u origin frontend/<tu-nombre>
   ```

---

## Kit de Documentación para Frontend y Asistentes de IA

Si vas a apoyarte en un asistente de IA (**Antigravity, Cursor, GitHub Copilot, Claude, ChatGPT**), adjunta estos archivos desde [`backend/docs/`](./backend/docs/):

| Archivo | Para qué sirve |
| :--- | :--- |
| [`backend/docs/FRONTEND_AI_CONTEXT.md`](./backend/docs/FRONTEND_AI_CONTEXT.md) | **Empieza aquí.** Prompt maestro con las reglas de ramas, contratos y comportamiento esperado del Frontend para copiar/adjuntar a tu IA. |
| [`backend/docs/api-types.ts`](./backend/docs/api-types.ts) | Interfaces TypeScript listas para copiar e importar en tu Frontend. |
| [`backend/docs/API_CONTRACT.md`](./backend/docs/API_CONTRACT.md) | Documentación detallada en español de los 8 endpoints, reglas de Importación vs Exportación, códigos de error y flujos de pantalla. |
| [`backend/docs/openapi.json`](./backend/docs/openapi.json) | Especificación OpenAPI 3.1.0 completa (8 rutas y 27 esquemas con ejemplos reales). |

---

## Endpoints Principales (`/api/v1`)

| Método | Ruta | Descripción |
| :--- | :--- | :--- |
| `GET` | `/api/v1/health` | Estado del servidor, versión del modelo ML cargado y estadísticas de SQLite. |
| `GET` | `/api/v1/catalogo/clases` | Catálogo de clases documentales aduanales y las 5 carpetas normativas. |
| `POST` | `/api/v1/expedientes/analizar` | Sube uno o varios archivos (`.zip`, `.pdf`, `.xml`, `.xlsx`, `.m3`, `.007`, `.err`), clasifica, audita, calcula impuestos/cotejos y guarda en SQLite. |
| `GET` | `/api/v1/expedientes` | Lista el historial de expedientes persistidos con filtros (`?semaforo=`, `?cve_pedimento=`, `?q=`, `?limit=`, `?offset=`). |
| `GET` | `/api/v1/expedientes/{db_id}` | Obtiene el grafo completo, documentos, hallazgos y cálculos de un expediente guardado sin volver a subirlo. |
| `GET` | `/api/v1/expedientes/{identificador}/exportar-zip` | Descarga el `.zip` ordenado anti-multas en 5 carpetas con los **archivos originales intactos** desde SQLite + dictamen JSON + índice TXT. |
| `DELETE` | `/api/v1/expedientes/{db_id}` | Elimina un expediente de prueba del historial SQLite. |
| `GET` | `/api/v1/bitacora` | Consulta el Audit Trail completo (`bitacora_operaciones`) con tiempos y consumo de RAM. |

---

## Qué hace el Motor Backend por Dentro

- **Ingesta 100% en RAM (`io.BytesIO`):** soporta `.zip` (incluidos ZIPs anidados) y archivos individuales con deduplicación por `SHA-256`.
- **Clasificación Documental con IA + Fallback Escaneados:** pipeline `.joblib` para las clases documentales aduanales y respaldo inteligente por prefijos oficiales VUCEM (`0170`, `0420`, `0438`, `0192`) para PDFs escaneados sin capa de texto.
- **Auditoría Normativa Anexo 22:** valida presencia de documentos obligatorios según clave de pedimento (`IN`, `A1`, `RT`, `V1`, `F4`, `R1`, etc.), genera nodos fantasma para omisiones críticas y entrega coordenadas `(x, y)` listas para graficar en 4 columnas.
- **Cálculo Aritmético `IMP` vs `EXP` + Cotejo Cruzado:**
  - Lee registros `SAAI M3` (`501`, `505`, `509`, `510`, `551`, `557`) o `PEDIMENTO_PDF` cuando no existe archivo `.m3`.
  - Diferencia automáticamente **Importación** (`Valor Comercial + Incrementables Art. 65 = Valor en Aduana`) vs **Exportación / Retorno** (`RT`, `V1-EXD`, `A1-EXD`, donde Valor en Aduana e Incrementables son `$0.00` por ley e IVA 0%).
  - Realiza cotejo cruzado contra `COVE` (PDF/XML), `Hoja de Cálculo (Art. 59 LA)` y `CFDI`.
- **Bóveda SQLite (`archivos_binarios`):** almacena los binarios originales deduplicados por `SHA-256` para que el `.zip` descargable contenga siempre los PDFs/XMLs reales bit-a-bit intactos.

---

## Estructura del Repositorio (`main`)

```text
.
├── README.md
├── docker-compose.yml
├── .gitignore
└── backend/
    ├── Dockerfile
    ├── .dockerignore
    ├── .env.example
    ├── requirements.txt
    ├── app/
    │   ├── main.py                  # Aplicación FastAPI y endpoints /api/v1/*
    │   ├── schemas.py               # Modelos Pydantic y OpenAPI 3.1
    │   ├── core/
    │   │   ├── database.py          # SQLite3 (5 tablas + bóveda BLOB)
    │   │   ├── http_compat.py       # Compatibilidad FastAPI / OpenAPI
    │   │   └── logger.py            # Telemetría estructurada (ms y RAM)
    │   └── services/
    │       ├── ingesta_zip.py       # Desempaque ZIP en RAM
    │       ├── parser_multiformato.py
    │       ├── clasificador_ml.py   # Inferencia .joblib + fallback escaneados
    │       ├── calculador_aduanal.py # Aritmética IMP/EXP y cotejo cruzado
    │       ├── auditor_grafo.py     # Reglas Anexo 22 y layout de grafo
    │       └── exportador_zip.py    # Empaquetador ZIP anti-multas
    ├── models/
    │   └── clasificador_aduanal.joblib
    └── docs/
        ├── FRONTEND_AI_CONTEXT.md
        ├── API_CONTRACT.md
        ├── api-types.ts
        └── openapi.json
```
