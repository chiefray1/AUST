"""Pluggable object storage: local filesystem (development) or S3-compatible (production)."""

from __future__ import annotations

import io
from functools import lru_cache
from pathlib import Path

from app.core.config import get_settings


class StorageError(Exception):
    pass


class LocalStorage:
    def __init__(self, base_dir: Path):
        self.base_dir = Path(base_dir)
        self.base_dir.mkdir(parents=True, exist_ok=True)

    def _path(self, key: str) -> Path:
        target = (self.base_dir / key).resolve()
        if not str(target).startswith(str(self.base_dir.resolve())):
            raise StorageError("Invalid storage key")
        return target

    def save(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> None:
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    def read(self, key: str) -> bytes:
        path = self._path(key)
        if not path.exists():
            raise StorageError("Object not found")
        return path.read_bytes()

    def delete(self, key: str) -> None:
        path = self._path(key)
        if path.exists():
            path.unlink()

    def exists(self, key: str) -> bool:
        return self._path(key).exists()


class S3Storage:
    def __init__(self):
        import boto3
        from botocore.config import Config

        settings = get_settings()
        self.bucket = settings.s3_bucket
        self.client = boto3.client(
            "s3",
            endpoint_url=settings.s3_endpoint_url or None,
            region_name=settings.s3_region,
            aws_access_key_id=settings.s3_access_key_id or None,
            aws_secret_access_key=settings.s3_secret_access_key or None,
            config=Config(signature_version="s3v4"),
        )

    def save(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> None:
        self.client.put_object(Bucket=self.bucket, Key=key, Body=data, ContentType=content_type)

    def read(self, key: str) -> bytes:
        obj = self.client.get_object(Bucket=self.bucket, Key=key)
        return obj["Body"].read()

    def delete(self, key: str) -> None:
        self.client.delete_object(Bucket=self.bucket, Key=key)

    def exists(self, key: str) -> bool:
        try:
            self.client.head_object(Bucket=self.bucket, Key=key)
            return True
        except Exception:
            return False


@lru_cache
def get_storage():
    settings = get_settings()
    if settings.storage_backend.lower() == "s3":
        try:
            return S3Storage()
        except Exception as exc:  # pragma: no cover - configuration failure path
            raise StorageError(f"S3 storage is configured but unavailable: {exc}") from exc
    return LocalStorage(settings.storage_path)


def reset_storage_cache() -> None:
    get_storage.cache_clear()


ALLOWED_EXTENSIONS = {
    ".pdf", ".doc", ".docx", ".ppt", ".pptx", ".xls", ".xlsx", ".csv", ".txt", ".md", ".rtf",
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".tif", ".tiff",
    ".mp4", ".mov", ".webm", ".avi", ".mp3", ".wav", ".m4a",
    ".zip", ".tar", ".gz", ".7z",
    ".json", ".ipynb", ".py", ".js", ".ts", ".tsx", ".html", ".css", ".sql",
    ".fig", ".drawio", ".stl", ".step", ".stp", ".obj", ".glb", ".gltf", ".dwg", ".dxf",
}

MAX_FILENAME_LENGTH = 180


def sanitize_filename(name: str) -> str:
    import re

    name = (name or "file").replace("\\", "/").split("/")[-1].strip()
    name = re.sub(r"[^A-Za-z0-9._ \-()]+", "_", name)
    return name[:MAX_FILENAME_LENGTH] or "file"


def read_upload_limited(upload_file, max_mb: int) -> bytes:
    """Read an UploadFile enforcing the byte limit without trusting Content-Length."""
    from app.core.errors import AppError

    limit = max_mb * 1024 * 1024
    if hasattr(upload_file, "file"):
        upload_file.file.seek(0)
        data = upload_file.file.read(limit + 1)
        upload_file.file.seek(0)
    else:  # pragma: no cover
        data = upload_file.read(limit + 1)
    if len(data) > limit:
        raise AppError(413, "file_too_large", f"Uploads are limited to {max_mb} MB.")
    return data


def validate_upload(filename: str, data: bytes) -> str:
    from app.core.errors import AppError

    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise AppError(415, "unsupported_file_type", f"File type '{ext or 'unknown'}' is not allowed.")
    if not data:
        raise AppError(422, "empty_file", "The uploaded file is empty.")
    return ext


def bytes_stream(data: bytes):
    return io.BytesIO(data)
