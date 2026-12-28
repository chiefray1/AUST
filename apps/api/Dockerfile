# syntax=docker/dockerfile:1
# AUST Innovation & Startup Development Ecosystem — API & worker image.
#
# Build context: apps/api
#   docker build -t aust-api ./apps/api
#
# Runs as an unprivileged user. All dependencies in requirements.txt ship as
# pre-built wheels for linux/amd64 & linux/arm64, so no compiler toolchain is
# installed in the image. The build context includes alembic.ini and alembic/
# (the initial schema migration), so the Compose `api` service can run
# `alembic upgrade head` before Uvicorn starts.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Create the unprivileged runtime user and a writable local-storage directory
# (used only when STORAGE_BACKEND=local; S3/MinIO is used in docker-compose).
RUN groupadd --system --gid 10001 aust \
    && useradd --system --uid 10001 --gid aust --create-home --home-dir /home/aust --shell /usr/sbin/nologin aust \
    && mkdir -p /app/var/storage \
    && chown -R aust:aust /app

COPY --chown=aust:aust . .

USER aust

EXPOSE 8000

# Uses the Python standard library so no curl/wget is required in the image.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4)"]

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
