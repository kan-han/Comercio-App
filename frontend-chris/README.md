# Comercio App — Propuesta Frontend (`frontend-chris`)

Consola web de **Auditoría Documental y Cálculo Aduanal (Anexo 22 RGCE · Ley Aduanera)** con estética **corporativa técnica**, construida sobre el contrato oficial `/api/v1/*` (`backend/docs/api-types.ts` y `backend/docs/openapi.json`).

## Características Principales

- **Ingesta y Auditoría Multiformato (`POST /api/v1/expedientes/analizar`):** arrastre y carga de `.zip` (incluidos ZIPs anidados) o archivos sueltos (`.pdf`, `.xml`, `.xlsx`, `.m3`, `.092`, `.err`).
- **Grafo Normativo Anexo 22 (4 Columnas Semánticas):** lienzo interactivo con zoom, paneo, aristas Bézier (`from` → `to`), nodos fantasma de omisiones críticas (`format: "FALTANTE"`, `status: "danger"`, aristas punteadas) e inspector lateral técnico con linaje `SHA-256` y fundamento legal.
- **Conciliación Aritmética (`IMP` vs `EXP`):** distingue automáticamente **Importación** (`Valor Comercial + Incrementables Art. 65 = Valor en Aduana`) vs **Exportación / Retorno** (`Valor en Aduana = $0.00` e `Incrementables = $0.00`), desglose de contribuciones (`DTA`, `PRV`, `IVA_PRV`, `IGI`, `IVA`) y tabla de validaciones matemáticas y cotejos cruzados (`COVE`, `Art. 59 LA`, `CFDI`).
- **Paquete `.ZIP` Anti-Multas (`GET /api/v1/expedientes/{id}/exportar-zip`):** vista previa de las 5 carpetas normativas (`01_` a `05_`) + dictamen JSON e índice TXT con descarga directa respetando `Content-Disposition`.
- **Historial SQLite (`GET/DELETE /api/v1/expedientes`), Bitácora Audit Trail (`GET /api/v1/bitacora`) y Catálogo de 23 Clases ML (`GET /api/v1/catalogo/clases`).**

## Cómo Ejecutar (Sin dependencias de Node.js)

1. Asegúrate de tener el backend corriendo (`docker compose up --build -d` en puerto `8000` o en local con `uvicorn` en `8000`/`8001`).
2. Levanta el servidor local con proxy automático hacia `/api/v1/*`:

```bash
python3 frontend-chris/serve.py --host 0.0.0.0 --port 5173
```

Para apuntar explícitamente a otro puerto del backend:

```bash
python3 frontend-chris/serve.py --host 0.0.0.0 --port 5173 --backend http://127.0.0.1:8000
```

Abre en tu navegador:
- Local: `http://localhost:5173`
- Red local (LAN): `http://<tu-ip-local>:5173`
