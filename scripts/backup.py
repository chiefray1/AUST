#!/usr/bin/env python3
"""Back up the AUST Innovation & Startup Development Ecosystem data.

Standard-library only. What is backed up:

* SQLite (default local development)
    Consistent online snapshot via the sqlite3 backup API, verified with
    PRAGMA quick_check, then gzip-compressed as ``db_<timestamp>.sqlite3.gz``.
* PostgreSQL (``postgresql+psycopg://...`` / ``postgresql://...``)
    Custom-format archive written by ``pg_dump`` as ``db_<timestamp>.dump``.
    Requires the PostgreSQL client tools (``pg_dump``) on PATH.
* Local file storage (``STORAGE_BACKEND=local``)
    Gzip-compressed tar archive ``storage_<timestamp>.tar.gz`` of ``STORAGE_DIR``.
* S3 / MinIO storage (``STORAGE_BACKEND=s3``)
    NOT copied by this script. Back up the bucket separately (for example with
    ``mc mirror``) and restore it the same way.

Settings are read from the process environment first and then from a ``.env``
file (the repo-root ``.env`` by default, or ``--env-file``). Relative SQLite and
local-storage paths are resolved against ``apps/api`` because that is the
working directory the API process uses when those settings are relative.

Examples:
    python scripts/backup.py
    python scripts/backup.py --backup-dir D:\\backups\\aust
    python scripts/backup.py --env-file .env.production --backup-dir /srv/backups
    python scripts/backup.py --skip-storage --database-url sqlite:///C:/data/aust.db

Exit status: 0 when every requested backup succeeds, 1 otherwise.
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tarfile
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import unquote, urlsplit

TOOL_NAME = "aust-backup"
TOOL_VERSION = 1

ROOT = Path(__file__).resolve().parents[1]
API_DIR = ROOT / "apps" / "api"
DEFAULT_ENV_FILE = ROOT / ".env"


# --------------------------------------------------------------------------- helpers
def _resolve(value: str, base: Path) -> Path:
    path = Path(value).expanduser()
    if not path.is_absolute():
        path = base / path
    return Path(os.path.normpath(str(path)))


def _parse_env_line(line: str) -> tuple[str, str] | None:
    line = line.strip()
    if not line or line.startswith("#"):
        return None
    if line.startswith("export "):
        line = line[7:].strip()
    if "=" not in line:
        return None
    key, value = line.split("=", 1)
    key = key.strip()
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
        quote = value[0]
        value = value[1:-1]
        if quote == '"':
            value = value.replace('\\"', '"').replace("\\n", "\n").replace("\\\\", "\\")
    else:
        match = re.search(r"\s+#", value)
        if match:
            value = value[: match.start()].rstrip()
    return key, value


def load_env(env_file: str | None) -> dict[str, str]:
    """Process environment wins; values from the .env file fill the gaps."""
    env = dict(os.environ)
    if env_file:
        path = Path(env_file).expanduser().resolve()
        if not path.is_file():
            raise RuntimeError(f"Env file not found: {path}")
    else:
        path = DEFAULT_ENV_FILE
        if not path.is_file():
            return env
    for raw in path.read_text(encoding="utf-8-sig").splitlines():
        parsed = _parse_env_line(raw)
        if parsed is None:
            continue
        key, value = parsed
        env.setdefault(key, value)
    return env


def parse_db_url(url: str) -> dict:
    raw = (url or "").strip()
    if not raw:
        raise ValueError("DATABASE_URL is empty.")
    lower = raw.lower()
    if lower.startswith("sqlite"):
        marker = ":///"
        idx = raw.find(marker)
        if idx == -1:
            raise ValueError(f"Unsupported SQLite URL (use sqlite:///path/to.db): {raw}")
        path_part = raw[idx + len(marker):].split("?", 1)[0]
        if not path_part or path_part == ":memory:" or path_part.startswith(":memory:"):
            raise ValueError("SQLite in-memory databases cannot be backed up.")
        db_path = _resolve(unquote(path_part), API_DIR)
        return {"kind": "sqlite", "path": db_path, "display": str(db_path)}
    if lower.startswith("postgres"):
        scheme, sep, remainder = raw.partition("://")
        if not sep:
            raise ValueError("Invalid PostgreSQL DATABASE_URL.")
        base_scheme = scheme.split("+", 1)[0]
        if base_scheme == "postgres":
            base_scheme = "postgresql"
        parts = urlsplit(f"{base_scheme}://{remainder}")
        host = parts.hostname or "localhost"
        port = parts.port or 5432
        database = unquote((parts.path or "").lstrip("/"))
        return {
            "kind": "postgres",
            "host": host,
            "port": port,
            "user": unquote(parts.username or ""),
            "password": unquote(parts.password or ""),
            "database": database,
            "display": f"{base_scheme}://{host}:{port}/{database}",
        }
    scheme = raw.split(":", 1)[0]
    raise ValueError(f"Unsupported DATABASE_URL scheme '{scheme}'. Supported: sqlite, postgresql.")


# --------------------------------------------------------------------------- database backups
def backup_sqlite(db_path: Path, dest_dir: Path, ts: str) -> Path:
    if not db_path.is_file():
        raise FileNotFoundError(f"SQLite database not found: {db_path}")
    out = dest_dir / f"db_{ts}.sqlite3.gz"
    partial_db = dest_dir / f".db_{ts}.partial.sqlite3"
    partial_out = dest_dir / f".db_{ts}.sqlite3.gz.partial"
    try:
        src = sqlite3.connect(str(db_path), timeout=30)
        try:
            dst = sqlite3.connect(str(partial_db))
            try:
                src.backup(dst)
            finally:
                dst.close()
        finally:
            src.close()

        check = sqlite3.connect(str(partial_db))
        try:
            row = check.execute("PRAGMA quick_check").fetchone()
        finally:
            check.close()
        if not row or str(row[0]).lower() != "ok":
            raise RuntimeError(f"SQLite snapshot failed integrity check: {row!r}")

        with partial_db.open("rb") as fin, gzip.open(partial_out, "wb", compresslevel=6) as fout:
            shutil.copyfileobj(fin, fout)
        partial_out.replace(out)
    finally:
        partial_db.unlink(missing_ok=True)
        partial_out.unlink(missing_ok=True)
    return out


def backup_postgres(info: dict, dest_dir: Path, ts: str) -> Path:
    pg_dump = shutil.which("pg_dump")
    if not pg_dump:
        raise RuntimeError(
            "pg_dump was not found on PATH. Install the PostgreSQL client tools "
            "to back up a PostgreSQL DATABASE_URL."
        )
    out = dest_dir / f"db_{ts}.dump"
    partial = dest_dir / f".db_{ts}.dump.partial"
    env = os.environ.copy()
    if info["password"]:
        env["PGPASSWORD"] = info["password"]
    cmd = [
        pg_dump,
        "--format=custom",
        "--no-owner",
        "--no-privileges",
        "--file",
        str(partial),
        "--host",
        str(info["host"]),
        "--port",
        str(info["port"]),
        "--username",
        info["user"],
        "--dbname",
        info["database"],
    ]
    try:
        proc = subprocess.run(cmd, env=env, capture_output=True, text=True)
        if proc.returncode != 0:
            detail = (proc.stderr or proc.stdout or "").strip()[:2000]
            raise RuntimeError(f"pg_dump failed (exit {proc.returncode}): {detail}")
        partial.replace(out)
    finally:
        partial.unlink(missing_ok=True)
    return out


# --------------------------------------------------------------------------- storage backup
def backup_storage(env: dict[str, str], dest_dir: Path, ts: str, storage_override: str | None) -> tuple[Path | None, dict]:
    backend = (env.get("STORAGE_BACKEND") or "local").strip().lower()
    if backend != "local":
        message = (
            f"STORAGE_BACKEND={backend}: object storage is not copied by this script. "
            "Back up the S3/MinIO bucket separately (for example `mc mirror`)."
        )
        print(f"[backup] NOTE: {message}")
        return None, {"skipped": True, "backend": backend, "reason": message}

    raw_dir = storage_override or env.get("STORAGE_DIR") or "./var/storage"
    storage_dir = _resolve(raw_dir, API_DIR)
    if not storage_dir.is_dir():
        message = f"local storage directory not found at {storage_dir}; storage archive skipped."
        print(f"[backup] WARNING: {message}")
        return None, {"skipped": True, "backend": "local", "source": str(storage_dir), "reason": message}

    out = dest_dir / f"storage_{ts}.tar.gz"
    partial = dest_dir / f".storage_{ts}.tar.gz.partial"
    try:
        with tarfile.open(partial, "w:gz") as tar:
            tar.add(str(storage_dir), arcname="storage")
        partial.replace(out)
    finally:
        partial.unlink(missing_ok=True)
    return out, {"backend": "local", "source": str(storage_dir), "archive": out.name, "bytes": out.stat().st_size}


# --------------------------------------------------------------------------- main
def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="backup.py",
        description="Back up the AUST ecosystem database (SQLite or PostgreSQL) and local file storage.",
        epilog=(
            "Environment: DATABASE_URL, STORAGE_BACKEND, STORAGE_DIR, BACKUP_DIR. "
            "Values from the repo-root .env are used when not already set in the process environment."
        ),
    )
    parser.add_argument("--backup-dir", default=None, help="Destination directory (default: $BACKUP_DIR or ./backups).")
    parser.add_argument("--env-file", default=None, help="Optional .env file to read settings from (default: repo-root .env if present).")
    parser.add_argument("--database-url", default=None, help="Override DATABASE_URL for this run.")
    parser.add_argument("--storage-dir", default=None, help="Override STORAGE_DIR (local storage only).")
    parser.add_argument("--skip-db", action="store_true", help="Do not back up the database.")
    parser.add_argument("--skip-storage", action="store_true", help="Do not back up local storage.")
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.skip_db and args.skip_storage:
        parser.error("Nothing to do: both --skip-db and --skip-storage were given.")

    try:
        env = load_env(args.env_file)
    except Exception as exc:
        print(f"[backup] ERROR: {exc}", file=sys.stderr)
        return 1

    backup_dir = _resolve(args.backup_dir or env.get("BACKUP_DIR") or "backups", Path.cwd())
    try:
        backup_dir.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        print(f"[backup] ERROR: cannot create backup directory {backup_dir}: {exc}", file=sys.stderr)
        return 1

    ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    print(f"[backup] {ts} UTC -> {backup_dir}")

    errors: list[str] = []
    manifest: dict = {
        "tool": TOOL_NAME,
        "version": TOOL_VERSION,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "database": None,
        "storage": None,
        "errors": errors,
    }

    if not args.skip_db:
        url = args.database_url or env.get("DATABASE_URL") or "sqlite:///./var/aust_dev.db"
        try:
            info = parse_db_url(url)
            print(f"[backup] database: {info['kind']} -> {info['display']}")
            if info["kind"] == "sqlite":
                archive = backup_sqlite(info["path"], backup_dir, ts)
            else:
                archive = backup_postgres(info, backup_dir, ts)
            size = archive.stat().st_size
            manifest["database"] = {
                "backend": info["kind"],
                "target": info["display"],
                "archive": archive.name,
                "bytes": size,
            }
            print(f"[backup] database OK: {archive.name} ({size} bytes)")
        except Exception as exc:
            message = f"database backup failed: {exc}"
            errors.append(message)
            print(f"[backup] ERROR: {message}", file=sys.stderr)

    if not args.skip_storage:
        try:
            archive, storage_info = backup_storage(env, backup_dir, ts, args.storage_dir)
            manifest["storage"] = storage_info
            if archive is not None:
                print(f"[backup] storage OK: {archive.name} ({archive.stat().st_size} bytes)")
        except Exception as exc:
            message = f"storage backup failed: {exc}"
            errors.append(message)
            print(f"[backup] ERROR: {message}", file=sys.stderr)

    manifest_path = backup_dir / f"manifest_{ts}.json"
    try:
        manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    except OSError as exc:
        print(f"[backup] WARNING: could not write manifest {manifest_path}: {exc}", file=sys.stderr)

    if errors:
        print(f"[backup] Completed with {len(errors)} error(s).", file=sys.stderr)
        return 1
    print(f"[backup] Done. Manifest: {manifest_path.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
