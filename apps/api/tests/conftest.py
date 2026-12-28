"""Shared pytest fixtures for the AUST Innovation & Startup Development Ecosystem API.

Each test runs against an isolated copy of a fully seeded SQLite database so tests
are deterministic, fast and independent of the developer's `var/aust_dev.db`.
"""

from __future__ import annotations

import os
import shutil
import uuid
from pathlib import Path

import pytest

API_ROOT = Path(__file__).resolve().parents[1]
VAR_DIR = API_ROOT / "var"
TEMPLATE_DB = VAR_DIR / "test_template.db"

# These must be set before the application settings are instantiated.
os.environ["APP_ENV"] = "test"
os.environ["BCRYPT_ROUNDS"] = "4"
os.environ["DATABASE_URL"] = "sqlite:///./var/test_work.db"
os.environ["RATE_LIMIT_ENABLED"] = "false"
os.environ["EAGER_JOBS"] = "true"
os.environ["AI_DEFAULT_PROVIDER"] = "local"
os.environ["OPENROUTER_API_KEY"] = ""
os.environ["SMTP_HOST"] = ""
os.environ["PUSH_PROVIDER"] = "none"
os.environ["REDIS_URL"] = ""
os.environ["QDRANT_URL"] = ""
os.environ["REQUIRE_MFA_FOR_PRIVILEGED"] = "false"
os.environ["SECRET_KEY"] = "test-secret-key-only-not-for-production-0123456789abcdef0123456789"
os.environ["FIRST_ADMIN_EMAIL"] = "admin@test.aust.edu.ng"
os.environ["FIRST_ADMIN_PASSWORD"] = "AdminPass!2026"
os.environ["FIRST_ADMIN_NAME"] = "Test Administrator"
os.environ["DEMO_PASSWORD"] = "DemoPass!2026"
os.environ["STORAGE_DIR"] = str(VAR_DIR / "test_storage")

from app.core.config import get_settings  # noqa: E402

get_settings.cache_clear()

from app.core.database import Base, get_engine, get_session_factory, reset_engine  # noqa: E402
from app.core.storage import reset_storage_cache  # noqa: E402
from app.seed import seed_admin, seed_core, seed_demo  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402

import app.models  # noqa: E402,F401  (register all models)

DEMO_PASSWORD = "DemoPass!2026"
ADMIN_EMAIL = "admin@test.aust.edu.ng"
ADMIN_PASSWORD = "AdminPass!2026"

DEMO_USERS = {
    "management": "management@demo.aust.edu.ng",
    "chancellor": "chancellor@demo.aust.edu.ng",
    "faculty": "faculty@demo.aust.edu.ng",
    "supervisor": "supervisor@demo.aust.edu.ng",
    "mentor": "mentor@demo.aust.edu.ng",
    "panel": "panel@demo.aust.edu.ng",
    "student": "student@demo.aust.edu.ng",
    "student2": "student2@demo.aust.edu.ng",
}


def _build_template() -> None:
    VAR_DIR.mkdir(parents=True, exist_ok=True)
    if TEMPLATE_DB.exists():
        TEMPLATE_DB.unlink()
    engine = create_engine(f"sqlite:///{TEMPLATE_DB.as_posix()}", future=True)
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    db = Session()
    try:
        seed_core(db)
        seed_admin(db)
        seed_demo(db)
    finally:
        db.close()
        engine.dispose()


@pytest.fixture(scope="session", autouse=True)
def _template_db():
    _build_template()
    yield
    try:
        TEMPLATE_DB.unlink()
    except OSError:
        pass


@pytest.fixture()
def db_path(tmp_path):
    """Isolated copy of the seeded template database for a single test."""
    target = VAR_DIR / f"test_work_{uuid.uuid4().hex[:10]}.db"
    shutil.copyfile(TEMPLATE_DB, target)
    os.environ["DATABASE_URL"] = f"sqlite:///{target.as_posix()}"
    get_settings.cache_clear()
    reset_engine()
    reset_storage_cache()
    yield target
    try:
        reset_engine()
    except Exception:
        pass
    try:
        target.unlink()
    except OSError:
        pass


@pytest.fixture()
def app(db_path):
    from app.main import app as fastapi_app

    return fastapi_app


@pytest.fixture()
def client(app):
    from fastapi.testclient import TestClient

    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client


@pytest.fixture()
def db_session(db_path):
    """Direct DB session bound to the same database as the test client."""
    Session = get_session_factory()
    session = Session()
    yield session
    session.close()


# --------------------------------------------------------------------------- helpers
class Api:
    """Small convenience wrapper around the TestClient with bearer tokens."""

    def __init__(self, client):
        self.client = client
        self.tokens: dict[str, dict] = {}

    @staticmethod
    def auth(token: str) -> dict:
        return {"Authorization": f"Bearer {token}"}

    def login(self, email: str, password: str = DEMO_PASSWORD, store_as: str | None = None) -> dict:
        resp = self.client.post("/api/v1/auth/login", json={"email": email, "password": password})
        assert resp.status_code == 200, resp.text
        data = resp.json()
        assert "access_token" in data, data
        self.tokens[store_as or email] = data
        return data

    def token(self, who: str) -> str:
        return self.tokens[who]["access_token"]

    def get(self, path: str, who: str | None = None, **kwargs):
        headers = dict(kwargs.pop("headers", {}) or {})
        if who:
            headers.update(self.auth(self.token(who)))
        return self.client.get(path, headers=headers, **kwargs)

    def post(self, path: str, who: str | None = None, **kwargs):
        headers = dict(kwargs.pop("headers", {}) or {})
        if who:
            headers.update(self.auth(self.token(who)))
        return self.client.post(path, headers=headers, **kwargs)

    def patch(self, path: str, who: str | None = None, **kwargs):
        headers = dict(kwargs.pop("headers", {}) or {})
        if who:
            headers.update(self.auth(self.token(who)))
        return self.client.patch(path, headers=headers, **kwargs)

    def put(self, path: str, who: str | None = None, **kwargs):
        headers = dict(kwargs.pop("headers", {}) or {})
        if who:
            headers.update(self.auth(self.token(who)))
        return self.client.put(path, headers=headers, **kwargs)

    def delete(self, path: str, who: str | None = None, **kwargs):
        headers = dict(kwargs.pop("headers", {}) or {})
        if who:
            headers.update(self.auth(self.token(who)))
        return self.client.delete(path, headers=headers, **kwargs)


API = "/api/v1"


@pytest.fixture()
def api(client):
    wrapper = Api(client)
    wrapper.login(DEMO_USERS["student"], DEMO_PASSWORD, "student")
    wrapper.login(DEMO_USERS["student2"], DEMO_PASSWORD, "student2")
    wrapper.login(DEMO_USERS["supervisor"], DEMO_PASSWORD, "supervisor")
    wrapper.login(DEMO_USERS["mentor"], DEMO_PASSWORD, "mentor")
    wrapper.login(DEMO_USERS["panel"], DEMO_PASSWORD, "panel")
    wrapper.login(DEMO_USERS["faculty"], DEMO_PASSWORD, "faculty")
    wrapper.login(DEMO_USERS["chancellor"], DEMO_PASSWORD, "chancellor")
    wrapper.login(DEMO_USERS["management"], DEMO_PASSWORD, "management")
    wrapper.login(ADMIN_EMAIL, ADMIN_PASSWORD, "admin")
    return wrapper


def ok(resp, status: int | tuple[int, ...] = (200, 201)):
    """Assert an HTTP response succeeded and return decoded JSON (or raw response when empty)."""
    expected = (status,) if isinstance(status, int) else status
    assert resp.status_code in expected, f"{resp.request.method} {resp.request.url} -> {resp.status_code}: {resp.text[:800]}"
    if not resp.content:
        return None
    try:
        return resp.json()
    except ValueError:
        return resp
