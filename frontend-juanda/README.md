# Propuesta Frontend — `frontend-juanda` (COMOD · Comercio App)

Propuesta de diseño e integración completa de Frontend en la rama **`frontend/juanda`**, conectada al motor Backend FastAPI (`http://localhost:8000/api/v1/*`) sin modificar ningún archivo de `backend/` ni `main`.

## Inicio Rápido

1. **Levantar el Backend (`http://localhost:8000`)**
   - Con Docker:
     ```bash
     docker compose up --build -d
     ```
   - O con Python local:
     ```bash
     cd backend
     python3 -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
     ```

2. **Levantar el Frontend (`http://localhost:5173`)**
   ```bash
   cd frontend-juanda
   python3 -m http.server 5173
   ```

## Endpoints `/api/v1/*` Integrados

- `GET /api/v1/health`: Barra de estado en vivo con versión del motor, modelo RandomForest (`.joblib`, 23 clases) y estadísticas de la bóveda SQLite (`archivos_binarios`).
- `POST /api/v1/expedientes/analizar`: Subida de `.zip`, `.pdf`, `.xml`, `.xlsx`, `.m3`, `.092`, `.err` desde el **Buzón de Ingesta** (y simuladores 1-clic de **Importación A1** y **Exportación RT**).
- `GET /api/v1/expedientes/{id}/exportar-zip`: Descarga del paquete `.ZIP` ordenado anti-multas en las 5 carpetas normativas con los archivos originales intactos desde SQLite + dictamen JSON + índice TXT.
- `GET /api/v1/expedientes`, `GET /api/v1/expedientes/{db_id}`, `DELETE /api/v1/expedientes/{db_id}`: Historial interactivo en **Movimientos** con filtros por semáforo, clave de pedimento y búsqueda, recarga de grafo/cálculo sin re-subir el ZIP y eliminación de expedientes de prueba.
- `GET /api/v1/bitacora`: Tabla de Audit Trail en tiempo real con tiempos en `ms` y consumo de `RAM MB`.
- `GET /api/v1/catalogo/clases`: Catálogo oficial de las 23 clases documentales y 5 carpetas normativas en **Documentación**.

