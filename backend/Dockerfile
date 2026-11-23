FROM python:3.11-slim

# Evitar prompts interactivos y optimizar hilos en librerías C/C++ (OpenMP/OpenBLAS)
ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    OMP_THREAD_LIMIT=1 \
    OPENBLAS_NUM_THREADS=1 \
    MKL_NUM_THREADS=1 \
    PYTHONPATH=/workspace:/workspace/App/backend \
    ADUANA_DB_PATH=/workspace/App/backend/data/aduana_sistema.db \
    MODELO_JOBLIB_PATH=/workspace/App/backend/models/clasificador_aduanal.joblib \
    ENABLE_DEMO_CATALOG=false

# 1. Dependencias nativas del sistema operativo (Tesseract OCR Español/Inglés + OpenCV + OpenMP)
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    rm -f /etc/apt/apt.conf.d/docker-clean && \
    sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources && \
    apt-get -o Acquire::Retries=5 update && \
    apt-get -o Acquire::Retries=5 install -y --no-install-recommends \
        tesseract-ocr \
        tesseract-ocr-spa \
        tesseract-ocr-eng \
        libgl1 \
        libglib2.0-0 \
        libgomp1 \
        curl && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /workspace/App/backend

# 2. Instalación de dependencias de Python desde requirements.txt
COPY requirements.txt .
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install -r requirements.txt

# 3. Copiar código del servidor, modelo .joblib empaquetado y documentación OpenAPI
COPY app ./app
COPY models ./models
COPY docs ./docs

# Crear directorio persistente para SQLite (se autocrea desde 0 al arrancar si no existe)
RUN mkdir -p /workspace/App/backend/data

WORKDIR /workspace

EXPOSE 8000

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
    CMD curl -fsS http://localhost:8000/api/v1/health || exit 1

CMD ["uvicorn", "App.backend.app.main:app", "--host", "0.0.0.0", "--port", "8000"]
