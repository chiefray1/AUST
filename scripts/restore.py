#!/usr/bin/env python3
"""Restore a backup produced by scripts/backup.py.

Supported inputs:
* SQLite   -> ``db_<timestamp>.sqlite3.gz`` or ``db_<timestamp>.sqlite3``
* PostgreSQL -> ``db_<timestamp>.dump`` (pg_dump custom format; needs ``pg_restore``)
* Local storage -> ``storage_<timestamp>.tar.gz``

By default the newest matching archive in ``--backup-dir`` is used and the
destination comes from DATABASE_URL / STORAGE_BACKEND / STORAGE_DIR (process
environment, then repo-root ``.env``). Relative SQLite and local-storage paths
are resolved against ``apps/api``, matching the API process working directory.

Safety:
* Nothing is changed in ``--dry-run`` mode.
* You are shown the plan and asked to confirm unless ``--yes`` is passed.
* Existing SQLite databases are copied to ``<name>.pre-restore-<ts>.bak`` first.
* Existing local storage is moved to ``<dir>.pre-restore-<ts>`` first.
* Stop the API and worker services before restoring.

Exit status: 0 on success, 1 on failure.
"""

from __future__ import annotations

import argparse
import gzip
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import unquote, urlsplit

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
        if not path_part or path_part.startswith(":memory:"):
            raise ValueError("SQLite in-memory databases cannot be restored from a file archive.")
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


def latest_archive(directory: Path, patterns: list[str]) -> Path | None:
    if not directory.is_dir():
        return None
    candidates: list[Path] = []
    for pattern in patterns:
        candidates.extend(p for p in directory.glob(pattern) if p.is_file() and not p.name.startswith("."))
    if not candidates:
        return None
    return max(candidates, key=lambda p: (p.stat().st_mtime, p.name))


def _confirm(prompt: str) -> bool:
    try:
        answer = input(f"{prompt} [y/N] ").strip().lower()
    except EOFError:
        return False
    return answer in {"y", "yes"}


def _safety_name(path: Path, suffix: str) -> Path:
    candidate = path.with_name(f"{path.name}{suffix}")
    counter = 1
    while candidate.exists():
        candidate = path.with_name(f"{path.name}{suffix}.{counter}")
        counter += 1
    return candidate


# --------------------------------------------------------------------------- database restore
def restore_sqlite(archive: Path, target: Path) -> Path | None:
    name = archive.name.lower()
    if not (name.endswith(".sqlite3.gz") or name.endswith(".sqlite3")):
        raise RuntimeError(f"Not a SQLite backup archive: {archive.name}")
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.parent / f".restore-{os.getpid()}.tmp.sqlite3"
    try:
        if name.endswith(".gz"):
            with gzip.open(archive, "rb") as fin, tmp.open("wb") as fout:
                shutil.copyfileobj(fin, fout)
        else:
            shutil.copyfile(archive, tmp)
        conn = sqlite3.connect(str(tmp))
        try:
            row = conn.execute("PRAGMA quick_check").fetchone()
        finally:
            conn.close()
        if not row or str(row[0]).lower() != "ok":
            raise RuntimeError(f"Backup archive failed SQLite integrity check: {row!r}")
        safety = None
        if target.exists():
            safety = _safety_name(target, f".pre-restore-{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}.bak")
            shutil.copy2(target, safety)
        os.replace(tmp, target)
        return safety
    finally:
        tmp.unlink(missing_ok=True)


def restore_postgres(archive: Path, info: dict) -> None:
    if not archive.name.lower().endswith(".dump"):
        raise RuntimeError(f"Not a PostgreSQL custom-format backup archive: {archive.name}")
    pg_restore = shutil.which("pg_restore")
    if not pg_restore:
        raise RuntimeError("pg_restore was not found on PATH. Install the PostgreSQL client tools to restore a PostgreSQL backup.")
    env = os.environ.copy()
    if info["password"]:
        env["PGPASSWORD"] = info["password"]
    cmd = [
        pg_restore,
        "--clean",
        "--if-exists",
        "--no-owner",
        "--no-privileges",
        "--host",
        str(info["host"]),
        "--port",
        str(info["port"]),
        "--username",
        info["user"],
        "--dbname",
        info["database"],
        str(archive),
    ]
    proc = subprocess.run(cmd, env=env, capture_output=True, text=True)
    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout or "").strip()[:2000]
        raise RuntimeError(f"pg_restore failed (exit {proc.returncode}): {detail}")


# --------------------------------------------------------------------------- storage restore
def restore_storage(archive: Path, target: Path) -> Path | None:
    if not archive.name.lower().endswith(".tar.gz"):
        raise RuntimeError(f"Not a storage archive: {archive.name}")
    target.parent.mkdir(parents=True, exist_ok=True)
    tmpdir = Path(tempfile.mkdtemp(prefix=".restore-", dir=str(target.parent)))
    moved_old: Path | None = None
    try:
        with tarfile.open(archive, "r:gz") as tar:
            try:
                tar.extractall(tmpdir, filter="data")
            except TypeError:  # pragma: no cover - Python < 3.12 fallback
                tar.extractall(tmpdir)
        nested = tmpdir / "storage"
        source_root = nested if nested.is_dir() else tmpdir
        if target.exists():
            moved_old = _safety_name(target, f".pre-restore-{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}")
            os.replace(target, moved_old)
        shutil.move(str(source_root), str(target))
        return moved_old
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


# --------------------------------------------------------------------------- main
def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="restore.py",
        description="Restore an AUST ecosystem database and/or local storage backup created by scripts/backup.py.",
        epilog=(
            "Environment: DATABASE_URL, STORAGE_BACKEND, STORAGE_DIR, BACKUP_DIR. "
            "Stop the API and worker services before restoring. Archives are matched by "
            "newest modification time when --db-file / --storage-archive are omitted."
        ),
    )
    parser.add_argument("--backup-dir", default=None, help="Directory containing backup archives (default: $BACKUP_DIR or ./backups).")
    parser.add_argument("--env-file", default=None, help="Optional .env file to read settings from (default: repo-root .env if present).")
    parser.add_argument("--database-url", default=None, help="Override DATABASE_URL for this run.")
    parser.add_argument("--storage-dir", default=None, help="Override STORAGE_DIR (also allows restoring into a local folder when STORAGE_BACKEND=s3).")
    parser.add_argument("--db-file", default=None, help="Specific database archive (default: newest db_* matching the DATABASE_URL backend).")
    parser.add_argument("--storage-archive", default=None, help="Specific storage archive (default: newest storage_*.tar.gz in --backup-dir).")
    parser.add_argument("--skip-db", action="store_true", help="Do not restore the database.")
    parser.add_argument("--skip-storage", action="store_true", help="Do not restore local storage.")
    parser.add_argument("--yes", "-y", action="store_true", help="Skip the confirmation prompt.")
    parser.add_argument("--dry-run", action="store_true", help="Show what would be restored without changing anything.")
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.skip_db and args.skip_storage:
        parser.error("Nothing to do: both --skip-db and --skip-storage were given.")

    try:
        env = load_env(args.env_file)
        backup_dir = _resolve(args.backup_dir or env.get("BACKUP_DIR") or "backups", Path.cwd())

        plan: list[str] = []
        db_info: dict | None = None
        db_archive: Path | None = None
        storage_target: Path | None = None
        storage_archive: Path | None = None

        if not args.skip_db:
            url = args.database_url or env.get("DATABASE_URL") or "sqlite:///./var/aust_dev.db"
            db_info = parse_db_url(url)
            if args.db_file:
                db_archive = _resolve(args.db_file, Path.cwd())
            else:
                patterns = ["db_*.sqlite3.gz", "db_*.sqlite3"] if db_info["kind"] == "sqlite" else ["db_*.dump"]
                db_archive = latest_archive(backup_dir, patterns)
                if db_archive is None:
                    raise RuntimeError(f"No {db_info['kind']} backup archive found in {backup_dir}. Use --db-file or --backup-dir.")
            if not db_archive.is_file():
                raise RuntimeError(f"Database archive not found: {db_archive}")
            plan.append(f"database ({db_info['kind']}): {db_archive}  ->  {db_info['display']}")

        if not args.skip_storage:
            backend = (env.get("STORAGE_BACKEND") or "local").strip().lower()
            if backend != "local" and not args.storage_dir:
                raise RuntimeError(
                    f"STORAGE_BACKEND={backend}: refusing to unpack local files into STORAGE_DIR. "
                    "Restore object storage with your S3/MinIO tooling (for example `mc mirror`), "
                    "or pass --storage-dir to extract into a specific local folder."
                )
            storage_target = _resolve(args.storage_dir or env.get("STORAGE_DIR") or "./var/storage", API_DIR)
            storage_archive = _resolve(args.storage_archive, Path.cwd()) if args.storage_archive else latest_archive(backup_dir, ["storage_*.tar.gz"])
            if storage_archive is None or not storage_archive.is_file():
                raise RuntimeError(f"No storage backup archive found in {backup_dir}. Use --storage-archive or --backup-dir.")
            plan.append(f"local storage: {storage_archive}  ->  {storage_target}")
    except Exception as exc:
        print(f"[restore] ERROR: {exc}", file=sys.stderr)
        return 1

    print("[restore] Plan:")
    for line in plan:
        print(f"  - {line}")
    print("[restore] Reminder: stop the API and worker services before restoring.")

    if args.dry_run:
        print("[restore] Dry run only — nothing was changed.")
        return 0
    if not args.yes and not _confirm("Proceed with restore?"):
        print("[restore] Aborted; nothing was changed.")
        return 1

    try:
        if db_archive is not None and db_info is not None:
            if db_info["kind"] == "sqlite":
                safety = restore_sqlite(db_archive, db_info["path"])
                print(f"[restore] Database restored to {db_info['path']}")
                if safety is not None:
                    print(f"[restore] Previous database kept at {safety}")
            else:
                restore_postgres(db_archive, db_info)
                print(f"[restore] Database restored from {db_archive.name} to {db_info['display']}")
        if storage_archive is not None and storage_target is not None:
            moved_old = restore_storage(storage_archive, storage_target)
            print(f"[restore] Storage restored to {storage_target}")
            if moved_old is not None:
                print(f"[restore] Previous storage directory kept at {moved_old}")
    except Exception as exc:
        print(f"[restore] ERROR: {exc}", file=sys.stderr)
        return 1
    print("[restore] Done.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
