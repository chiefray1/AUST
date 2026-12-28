# Deployment & Operations Guide

This guide covers running the AUST Innovation & Startup Development Ecosystem in local development, in the provided Docker Compose stack, and in a production-style deployment.

> **Verification disclaimer**
> - Docker is **not installed** in the environment where the Dockerfiles, `docker-compose.yml` and this guide were authored. The Compose stack and both Docker images have **never been built or run** there; static review and YAML parsing were checked. Validate with `docker compose config` and build them in your own environment.
> - PostgreSQL, Redis, Qdrant, MinIO/S3, SMTP, Expo push and external AI providers are implemented in code with fallbacks, but were **not verified against live services** here.
> - `scripts/backup.py` and `scripts/restore.py` were exercised for **SQLite + local storage** using temporary data. Their PostgreSQL (`pg_dump`/`pg_restore`) paths and S3 handling were not executed.
> - Alembic configuration and the initial migration **are committed** (`apps/api/alembic.ini`, `apps/api/alembic/`). A fresh SQLite upgrade, drift check and offline PostgreSQL SQL generation were verified locally; a live PostgreSQL migration was **not** executed here. See [Database migrations](#7-database-migrations).

---

## 1. Architecture overview

```
            Internet / Campus network
                      │  HTTPS (443)
              ┌───────▼────────┐
              │ Reverse proxy  │  TLS termination, overwrite X-Forwarded-For
              │ (nginx/Caddy)  │
              └───┬────────┬───┘
        /api/*, /docs│        │/
              ┌───▼────┐  ┌▼──────────────┐
              │  api   │  │ web (Next.js) │
              │ :8000  │  │ :3000         │
              └─┬──┬──┬┘  └───────────────┘
                │  │  │
   SQLAlchemy   │  │  └──────────────► S3 / MinIO (private bucket, uploads)
   (psycopg)    │  └───────────────► Redis (optional: distributed rate limits)
                ▼
        PostgreSQL 16 ◄────────────── worker (`python -m app.worker`)
                │                         │ polls `jobs` table every 2s
                └── qdrant (optional vector mirror of library chunks)
                    SMTP / Expo push / OpenRouter (optional external egress from worker/API)
```

- `api` is stateless apart from optional local file storage (`STORAGE_BACKEND=local`) and its database connections.
- `worker` uses the same image/code as `api` and processes the database-backed job queue when `EAGER_JOBS=false`.
- `apps/web` is a browser client calling `NEXT_PUBLIC_API_URL` (default `http://localhost:8000/api/v1`); `NEXT_PUBLIC_*` variables are inlined at **build time**.
- `apps/mobile` (Expo) talks to the same API directly.

---

## 2. Prerequisites

| Purpose | Requirement |
| --- | --- |
| Local API development / tests / scripts | Python 3.12 (CI uses 3.12), pip |
| Web / mobile development | Node.js 22 LTS with npm (CI uses Node 22) |
| Container stack | Docker Engine 24+ with Compose v2 (`docker compose`), ~4 GB free disk |
| PostgreSQL backup/restore | `pg_dump` / `pg_restore` client tools matching (or newer than) the server's major version (PostgreSQL 16) on PATH |
| Production | PostgreSQL 16 (or compatible), reverse proxy with TLS, optional Redis 7, optional S3-compatible storage (MinIO), optional Qdrant |

---

## 3. Configuration reference

### 3.1 How settings are loaded

- `app/core/config.py` uses pydantic-settings: **process environment variables override `.env` files**; variable names are case-insensitive; unknown variables are ignored.
- `.env` lookup when running the API from `apps/api`: `./.env`, `../../.env` (repo root), `../.env`. Copy `.env.example` to the repo root as `.env`.
- Never commit a real `.env`. It is git-ignored and excluded from Docker builds.
- Some runtime behaviour is controlled by **database-backed settings** edited in the Admin Console (`/api/v1/admin/settings`), not by env vars — see [section 4](#4-runtime-settings-database-backed) and [ADMIN_GUIDE.md](ADMIN_GUIDE.md).

### 3.2 Environment variables

| Variable | Default | Notes |
| --- | --- | --- |
| **Application** | | |
| `APP_NAME` | `AUST Innovation & Startup Development Ecosystem` | Shown in OpenAPI/health. |
| `APP_ENV` | `development` | `production`/`prod` enables production mode: SQLite tables are not auto-created on startup and demo seeding is refused. `python -m app.seed --demo` is only allowed for `development`, `dev`, `local`, `test`. |
| `DEBUG` | `true` | Set `false` in production. |
| `API_V1_PREFIX` | `/api/v1` | Prefix for all versioned routers. |
| `WEB_URL` | `http://localhost:3000` | Public web origin used in links (e.g. password-reset link `{WEB_URL}/reset-password?token=...`). |
| `CORS_ORIGINS` | `http://localhost:3000,http://localhost:8081,http://localhost:19006` | Comma-separated allowed origins. |
| **Security** | | |
| `SECRET_KEY` | dev-only placeholder | **Required in production:** long random value (≥ 48 chars). Signs JWTs/tokens and derives the Fernet key if `ENCRYPTION_KEY` is empty. |
| `ENCRYPTION_KEY` | empty | Optional Fernet key (url-safe base64 of 32 bytes). If empty, derived from `SECRET_KEY`. Changing either makes stored AI keys/MFA secrets undecryptable. |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | `30` | Access JWT lifetime. |
| `REFRESH_TOKEN_EXPIRE_DAYS` | `14` | Refresh token lifetime (rotated on every refresh). |
| `BCRYPT_ROUNDS` | `12` | Password hashing cost (tests use 4). |
| `REQUIRE_MFA_FOR_PRIVILEGED` | `false` | Seeds the default for `security.require_mfa_for_privileged` (privileged roles must enroll TOTP MFA at login). Set `true` in production. |
| `RATE_LIMIT_ENABLED` | `true` | Enables the in-app rate limiter for `/api/v1` paths. |
| `RATE_LIMIT_PER_MINUTE` | `240` | General per-IP request budget per minute (minimum 60 enforced for the general bucket). |
| **Database & Redis** | | |
| `DATABASE_URL` | `sqlite:///./var/aust_dev.db` | Local default SQLite (relative to `apps/api` when running there). Production/Compose: `postgresql+psycopg://aust:aust@postgres:5432/aust_ecosystem`. The `psycopg` (v3) driver is the supported PostgreSQL driver. |
| `REDIS_URL` | empty | Optional; e.g. `redis://redis:6379/0`. Used for distributed rate-limit buckets when reachable. |
| **Storage** | | |
| `STORAGE_BACKEND` | `local` | `local` or `s3` (MinIO, AWS S3, any S3-compatible store). |
| `STORAGE_DIR` | `./var/storage` | Local storage directory (relative to `apps/api`). Ignored when `s3`. |
| `MAX_UPLOAD_MB` | `25` | Per-file upload limit. |
| `S3_ENDPOINT_URL` | empty | e.g. `http://minio:9000` in Compose, `https://s3.amazonaws.com` or region endpoint, or your MinIO URL. |
| `S3_REGION` | `us-east-1` | Signing region (`s3v4`). |
| `S3_BUCKET` | `aust-uploads` | Private bucket; must exist and be writable by the credentials. |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | empty | S3 credentials. |
| **Jobs** | | |
| `EAGER_JOBS` | `true` | `true`: queued jobs run inline as FastAPI background tasks (dev/tests). `false`: jobs stay `queued` for `python -m app.worker` (production/Compose). |
| **AI** | | |
| `AI_DEFAULT_PROVIDER` | `local` | Name of the default provider (`local` = deterministic built-in; `openrouter` seeded when `OPENROUTER_API_KEY` is set). Runtime default is stored in DB setting `ai.default_provider`. |
| `OPENROUTER_API_KEY` | empty | Optional. If set during `seed --core`, the `openrouter` provider is seeded active/configured. Prefer storing keys through the admin API (encrypted at rest). |
| `OPENROUTER_BASE_URL` | `https://openrouter.ai/api/v1` | OpenRouter-compatible base URL. |
| `OPENROUTER_DEFAULT_MODEL` | `openai/gpt-4o-mini` | Default model for the seeded OpenRouter provider. |
| `AI_DAILY_TOKEN_LIMIT_PER_USER` | `60000` | Seed value for `ai.daily_token_limit_per_user`. |
| `AI_MONTHLY_TOKEN_BUDGET` | `5000000` | Seed value for `ai.monthly_token_budget` (institution-wide remote AI budget). |
| `QDRANT_URL` | empty | Optional; e.g. `http://qdrant:6333`. Enables mirroring library embeddings to collection `aust_library`. |
| `QDRANT_API_KEY` | empty | Optional Qdrant API key. |
| **Email & push** | | |
| `SMTP_HOST` | empty | Empty → email delivery is disabled; outbox rows are recorded as `skipped`. |
| `SMTP_PORT` | `587` | SMTP port. |
| `SMTP_USERNAME` / `SMTP_PASSWORD` | empty | SMTP auth credentials. |
| `SMTP_FROM` | `AUST Innovation <no-reply@aust.edu.ng>` | Sender address. |
| `SMTP_USE_TLS` | `true` | STARTTLS on the SMTP connection. |
| `PUSH_PROVIDER` | `none` | `none` or `expo`. |
| `EXPO_PUSH_URL` | `https://exp.host/--/api/v2/push/send` | Expo push endpoint. |
| **Seed bootstrap** | | |
| `FIRST_ADMIN_EMAIL` | `admin@aust.edu.ng` | Email for `python -m app.seed --admin`. |
| `FIRST_ADMIN_PASSWORD` | empty | If empty, `--admin` skips admin creation. Set before seeding. |
| `FIRST_ADMIN_NAME` | `System Administrator` | Admin display name. |
| `DEMO_PASSWORD` | `DemoPass!2026` | Read by `seed.py` directly (not in Settings) for `--demo` accounts. Only used in non-production. |
| **SIS (reserved)** | | |
| `SIS_PROVIDER` | `none` | Readiness reports `sis.configured` when not `none`; no external SIS synchronisation was verified. Also related DB flag `integration.sis_enabled` (default `false`). |
| `SIS_BASE_URL` / `SIS_API_KEY` | empty | Reserved configuration. |

`.env.example` in the repo root lists the same variables. Copy it to `.env` for local development and replace the placeholder secrets; `.env` is git-ignored and must never be committed or reused in production.

---

## 4. Runtime settings (database-backed)

Editable via `PUT /api/v1/admin/settings` (`settings:manage`) with body `{"settings": {"key": value}}`; unknown keys or wrong types are rejected. Defaults (`app/core/defaults.py`):

| Key | Default | Effect |
| --- | --- | --- |
| `auth.allow_student_self_registration` | `true` | Allows `POST /api/v1/auth/register`. |
| `security.require_mfa_for_privileged` | `false` | Privileged roles must enroll TOTP MFA. |
| `privacy.management_can_view_projects` | `true` | When false, `university_management` users cannot view project records. |
| `projects.auto_assign_supervisor` | `true` | Auto-assign the least-loaded departmental supervisor when an idea is submitted. |
| `projects.default_ownership` | `"student"` | Default IP ownership model (`student`, `joint`, `university`). |
| `projects.stage_duration_days` | `30` | Default duration per stage. |
| `projects.ai_auto_evaluate_submissions` | `true` | Run provisional AI evaluation when a submission is received. |
| `ai.default_provider` | `"local"` | Active AI provider name. |
| `ai.daily_token_limit_per_user` | `60000` | Per-user daily AI token limit. |
| `ai.monthly_token_budget` | `5000000` | Institutional monthly remote AI token budget. |
| `ai.max_context_messages` | `12` | Conversation history messages included in AI context. |
| `incubation.min_readiness_score` | `60` | Minimum readiness score recommended for incubation approval. |
| `notifications.email_enabled` | `true` | Queue email notifications (delivery still requires SMTP). |
| `notifications.push_enabled` | `true` | Send push notifications (delivery requires `PUSH_PROVIDER=expo`). |
| `academic.current_session_id` | `null` | Active academic session ID (string UUID or null). |
| `academic.current_semester_id` | `null` | Active semester ID (string UUID or null). Locking that semester freezes grade/assessment changes. |
| `integration.sis_enabled` | `false` | SIS integration flag (reserved). |

Note: env defaults for `REQUIRE_MFA_FOR_PRIVILEGED`, `AI_*` etc. only seed the DB settings during `seed --core`; after that, change them through the admin API.

---

## 5. Local development (SQLite)

Quick steps:

```powershell
# 1. API
cd apps/api
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt

# 2. Environment (from repo root)
copy .env.example .env
#    Edit .env: set SECRET_KEY and FIRST_ADMIN_PASSWORD (and optional SMTP/AI settings)

# 3. Seed (from apps/api)
python -m app.seed --core --admin
python -m app.seed --demo

# 4. Run
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

- In non-production SQLite mode, the app runs `Base.metadata.create_all` on startup, so a fresh DB file gets its schema automatically. `seed.py` also creates tables when seeding SQLite. To use the Alembic migration path explicitly (recommended before testing migrations), run `alembic upgrade head` from `apps/api` on a fresh SQLite file.
- Seeding is idempotent.
- Web: `cd apps/web && npm.cmd install && npm.cmd run dev` (see `apps/web/.env.example` and `apps/web/README.md`). Typecheck with `npm.cmd run typecheck`; production build with `npm.cmd run build`.
- Mobile: `cd apps/mobile && npm.cmd install && npx.cmd expo start` (see `apps/mobile/README.md` and `docs/MOBILE.md` for `EXPO_PUBLIC_API_URL` values for emulators and physical devices).
- A single local process runs queued jobs eagerly (`EAGER_JOBS=true`), so no worker is needed for local development.
- Demo accounts (created by `--demo`): `student@demo.aust.edu.ng`, `student2@demo.aust.edu.ng`, `supervisor@demo.aust.edu.ng`, `mentor@demo.aust.edu.ng`, `panel@demo.aust.edu.ng`, `faculty@demo.aust.edu.ng`, `chancellor@demo.aust.edu.ng`, `management@demo.aust.edu.ng`, all with password `DemoPass!2026`; the admin uses `FIRST_ADMIN_EMAIL` / `FIRST_ADMIN_PASSWORD` from `.env`.

---

## 6. Docker Compose stack (provided; not executed in authoring environment)

`docker-compose.yml` at the repo root defines the full local stack:

| Service | Image / build | Host port (default) | Notes |
| --- | --- | --- | --- |
| `postgres` | `postgres:16` | `127.0.0.1:5432` | User/password/db `aust`/`aust`/`aust_ecosystem` (dev defaults). Volume `postgres_data`. Healthcheck `pg_isready`. |
| `redis` | `redis:7` | `127.0.0.1:6379` | Append-only persistence, volume `redis_data`. Healthcheck `redis-cli ping`. |
| `qdrant` | `qdrant/qdrant:latest` | `127.0.0.1:6333` | Volume `qdrant_data`. Optional dependency for the API. |
| `minio` | `minio/minio:latest` | `127.0.0.1:9000` (API), `127.0.0.1:9001` (console) | `server /data --console-address ":9001"`. Volume `minio_data`. Healthcheck via `/minio/health/live`. |
| `minio-init` | `minio/mc:latest` | — | One-shot: sets alias `local`, creates bucket `aust-uploads` with `mc mb --ignore-existing`, exits 0. |
| `api` | build `./apps/api` (`Dockerfile`) | `8000` | Runs `sh -c "alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port 8000"`. Depends on healthy Postgres/Redis/MinIO and completed `minio-init`. |
| `worker` | same image | — | Runs `python -m app.worker` with `EAGER_JOBS=false`. Depends on `api` being healthy. Single replica by design. |
| `web` | build `./apps/web` (`Dockerfile`, Next.js standalone output; Node 22 Alpine, non-root) | `3000` | Next.js production server (`node server.js`); `NEXT_PUBLIC_API_URL` build arg (default `http://localhost:8000/api/v1`). `NEXT_PUBLIC_*` is inlined at build time. |

Starting it:

```powershell
# from repo root
copy .env.example .env          # optional; compose interpolates ${VAR:-default} from root .env
docker compose config           # static validation (not run in authoring environment)
docker compose up --build -d
docker compose ps
docker compose logs -f api worker
```

Environment handling in Compose:

- Compose automatically reads the repo-root `.env` for `${VAR:-default}` interpolation.
- Container-network-critical values are **pinned** so a developer's local SQLite `.env` (`DATABASE_URL=sqlite:///...`, `STORAGE_BACKEND=local`, empty `REDIS_URL`) cannot break the containers:
  - `DATABASE_URL=postgresql+psycopg://${POSTGRES_USER:-aust}:${POSTGRES_PASSWORD:-aust}@postgres:5432/${POSTGRES_DB:-aust_ecosystem}`
  - `REDIS_URL=redis://redis:6379/0`
  - `STORAGE_BACKEND=s3`, `S3_ENDPOINT_URL=http://minio:9000`, `S3_ACCESS_KEY_ID=${MINIO_ROOT_USER:-minioadmin}`, `S3_SECRET_ACCESS_KEY=${MINIO_ROOT_PASSWORD:-minioadmin}`, `S3_BUCKET=${S3_BUCKET:-aust-uploads}`
  - `QDRANT_URL=http://qdrant:6333`
  - `EAGER_JOBS="false"`
- Everything else (`SECRET_KEY`, `DEBUG`, `CORS_ORIGINS`, `OPENROUTER_API_KEY`, `SMTP_*`, `POSTGRES_*`, `MINIO_ROOT_*`, etc.) can be overridden via your shell or root `.env`.
- Do not leave `postgres`/`minio` credentials at `aust`/`minioadmin` or reuse the dev `SECRET_KEY` outside a local sandbox.

### 6.1 Critical caveats

1. **Alembic is wired in:** the `api` service runs `alembic upgrade head` before Uvicorn. `apps/api/Dockerfile` copies the build context, including `alembic.ini` and `alembic/` (initial revision `652c86b1df2c`, 67 tables). The migration was verified on SQLite and via offline PostgreSQL SQL locally, but has **not** been executed against a live PostgreSQL 16 server; watch the first Compose startup `api` logs.
2. **Web image:** `apps/web/Dockerfile` builds the Next.js `standalone` output and serves it with `node server.js` as a non-root user on port 3000. It was **not** built with Docker here (Docker unavailable); `npm run build` succeeded locally. Next.js inlines `NEXT_PUBLIC_API_URL` at build time, so rebuild the web image if the API URL changes.
3. **Docker unverified:** none of the services, healthchecks, `minio-init` bucket creation, or the `mc`/`curl`/`node` checks have been executed here. If a healthcheck command is unavailable in a chosen image tag, adjust the healthcheck (for example MinIO's image tooling differs between releases).
4. **Image tags:** `qdrant/qdrant:latest`, `minio/minio:latest`, `minio/mc:latest` float. Pin exact versions/digests for reproducible production deployments.
5. **Seeding after startup:** the `api` container does not seed automatically.
   ```powershell
   # set FIRST_ADMIN_PASSWORD in .env first (and use a strong SECRET_KEY)
   docker compose exec api python -m app.seed --core --admin
   # development/demo data only (APP_ENV must not be production):
   docker compose exec api python -m app.seed --demo
   ```
6. **Compose is a local/development stack**, not a hardened production topology: it exposes database/cache/object-storage ports on the host loopback, uses default credentials, runs no TLS, and bundles MinIO/Qdrant for convenience. For production, use managed/independent services, private networking and a reverse proxy with TLS.
7. **API image healthcheck:** both Dockerfiles use Node/Python's built-in HTTP client for healthchecks, so no extra packages are required. `worker` uses the same API image and runs `python -m app.worker`; keep a single worker replica unless job locking is added.

### 6.2 Port conflicts and host-port overrides

Compose host ports are parameterised so the stack does not collide with other local applications:

| Variable | Default | Maps to container |
| --- | --- | --- |
| `API_PORT` | `8000` | `api:8000` (also the API healthcheck target inside the container is unchanged) |
| `WEB_PORT` | `3000` | `web:3000` |
| `POSTGRES_PORT` | `5432` | `postgres:5432` (bound to `127.0.0.1`) |
| `REDIS_PORT` | `6379` | `redis:6379` (bound to `127.0.0.1`) |
| `QDRANT_HTTP_PORT` | `6333` | `qdrant:6333` (bound to `127.0.0.1`) |
| `MINIO_API_PORT` | `9000` | `minio:9000` (bound to `127.0.0.1`) |
| `MINIO_CONSOLE_PORT` | `9001` | `minio:9001` (bound to `127.0.0.1`) |

If a default port is already taken (for example another Next.js app on 3000 or another API on 8000), add overrides to the repo-root `.env`:

```dotenv
API_PORT=8110
WEB_PORT=3100
REDIS_PORT=6380
WEB_URL=http://localhost:3100
CORS_ORIGINS=http://localhost:3100,http://localhost:8081,http://localhost:19006
NEXT_PUBLIC_API_URL=http://localhost:8110/api/v1
```

- Only host-side mappings change; intra-container service discovery (`postgres:5432`, `redis:6379`, `qdrant:6333`, `minio:9000`, `http://api:8000`) is unaffected.
- `NEXT_PUBLIC_API_URL` is the URL the **browser** uses to reach the API (including `/api/v1`) and is inlined by Next.js at build time. After changing it, rebuild the web image: `docker compose up --build -d web`.
- `CORS_ORIGINS` must include the browser origin of the web app (scheme + host + port) and should match `WEB_URL` for links.
- For local (non-Docker) runs, apply the same rules manually: start Uvicorn on the chosen API port, set `NEXT_PUBLIC_API_URL` in `apps/web/.env.local`, run `npm.cmd run dev -- -p <WEB_PORT>`, and update `CORS_ORIGINS`.

Stop the stack with `docker compose down` (add `-v` only if you intend to delete the named volumes and all data).

---

## 7. Database migrations

**Current state in this repository:**

- Alembic is configured in `apps/api/alembic.ini`; `apps/api/alembic/env.py` imports the app settings and uses `get_settings().database_url`. `render_as_batch=True` is enabled for SQLite compatibility.
- The initial migration is `apps/api/alembic/versions/652c86b1df2c_initial_schema.py` (revision `652c86b1df2c`), covering all 67 application tables.
- Verified locally: `alembic upgrade head` on a fresh SQLite database; `alembic check` reports no pending model changes; `alembic downgrade base` removes the schema; offline PostgreSQL SQL generation emits 68 `CREATE TABLE` statements (including `alembic_version`) and 36 `JSONB` columns.
- Not verified locally: applying the migration against a live PostgreSQL 16 server. Run that in staging or in the CI/Compose environment before production.
- SQLite in non-production (`APP_ENV != production`) still creates missing tables from ORM metadata at startup (`main.py` lifespan) and via `seed.py`, which is convenient for zero-setup development. PostgreSQL (and production mode) **never** auto-creates tables; it relies on Alembic.
- CI runs `alembic upgrade head` and `alembic check` against a fresh SQLite file before pytest. The workflow's PostgreSQL service is currently used only for a connectivity check.

**Commands** (run from `apps/api`):

```bash
alembic upgrade head                      # apply migrations (also run by compose api service)
alembic check                             # verify models and migrations are in sync
alembic revision --autogenerate -m "..."  # create a new revision after model changes
alembic downgrade -1                      # roll back one revision (when supported)
alembic current                           # show applied revision
alembic history                           # show revision history
```

For a SQLite database, ensure the parent directory (`var/`) exists. For PostgreSQL, set `DATABASE_URL=postgresql+psycopg://...` in the environment or root `.env` before running Alembic.

Production rollout order:

1. Take a backup (`scripts/backup.py` or your PostgreSQL backup tooling).
2. Run `alembic upgrade head` as a one-off job/step before starting new API/worker versions.
3. Seed reference data once (first deployment): `python -m app.seed --core --admin`.
4. Start/roll the `api` replicas and `worker`.

Keep migrations reviewed; do not run `Base.metadata.create_all` against PostgreSQL as a substitute for migrations. Generate new revisions only from migrated databases to keep autogenerate diffs clean.

---

## 8. Seeding & bootstrap

Run from `apps/api` (or inside the `api` container):

| Command | What it does |
| --- | --- |
| `python -m app.seed --core` | Seeds permissions, 8 roles + role-permission mappings, default system settings (if missing), 10 project categories, "AUST Standard" grade scale bands, the default active rubric ("AUST Innovation Project Assessment Framework"), 10 stage templates (stages 1–10), 10 AI agents, and AI providers (`local` deterministic always; `openrouter` active when `OPENROUTER_API_KEY` is set). Idempotent. |
| `python -m app.seed --core --admin` | Also creates the first `super_admin` from `FIRST_ADMIN_EMAIL`, `FIRST_ADMIN_PASSWORD`, `FIRST_ADMIN_NAME`. If `FIRST_ADMIN_PASSWORD` is blank, admin creation is skipped with a message. |
| `python -m app.seed --demo` | Implies `--core`; only allowed when `APP_ENV` is `development`, `dev`, `local` or `test` (refuses production). Creates demo faculty/departments/programmes/session/semester, demo users (password `DemoPass!2026` or `DEMO_PASSWORD`), a demo idea + project, a funding opportunity, etc. |

Demo accounts (password `DemoPass!2026`): `management@demo.aust.edu.ng`, `chancellor@demo.aust.edu.ng`, `faculty@demo.aust.edu.ng`, `supervisor@demo.aust.edu.ng`, `mentor@demo.aust.edu.ng`, `panel@demo.aust.edu.ng`, `student@demo.aust.edu.ng`, `student2@demo.aust.edu.ng`. Admin: `FIRST_ADMIN_EMAIL` / `FIRST_ADMIN_PASSWORD`.

After seeding, change the admin password via `/api/v1/auth/change-password` (or the web UI) and never run `--demo` in production.

---

## 9. Background worker & job queue

- Entry point: `cd apps/api && python -m app.worker` (Compose `worker` service). It polls the `jobs` table every 2 seconds, processing up to 10 due `queued` jobs per cycle.
- Set `EAGER_JOBS=false` for both API and worker in any deployment using the worker; otherwise API requests execute jobs inline and the worker has nothing to pick up. Compose sets this automatically.
- Job types (`app/services/job_runner.py`):
  - `ai_idea_assessment` — provisional AI project/idea analysis.
  - `ai_submission_evaluation` — provisional AI submission evaluation.
  - `send_email` — SMTP delivery of an `email_outbox` row. If `SMTP_HOST` is empty, the outbox row is marked `skipped` (`SMTP is not configured; email was not sent.`).
  - `send_push` — sends queued push notifications to active device tokens via the Expo push URL when `PUSH_PROVIDER=expo`.
- Retries: each job records `attempts`/`max_attempts` (default 3). On failure it is re-queued with a backoff of `30s × attempts`; after the last attempt it becomes `failed` with the error stored. Completed jobs keep the result under `payload._result`.
- Runtime: worker uses the same env as `api` (DB, storage, AI/SMTP/push settings).
- **Concurrency:** job pickup is a simple `SELECT ... WHERE status='queued'` without row-level locking. Run **one** worker process by default; adding replicas requires adding coordination/claim locking first.
- Monitoring: `GET /api/v1/admin/jobs?status=queued|running|completed|failed` and `GET /api/v1/admin/health` (includes job counts and recent failures).

---

## 10. Reverse proxy & TLS

Expose only the reverse proxy (443/80). Keep `api` (8000), `web` (3000), PostgreSQL (5432), Redis (6379), Qdrant (6333) and MinIO (9000/9001) on private networks/loopback.

Nginx example (illustrative, not executed here):

```nginx
server {
    listen 80;
    server_name aust.example.edu.ng;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name aust.example.edu.ng;

    ssl_certificate     /etc/ssl/certs/aust.crt;
    ssl_certificate_key /etc/ssl/private/aust.key;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    client_max_body_size 30m;   # >= MAX_UPLOAD_MB plus form overhead

    # API (including /docs, /redoc on the API host; see note below)
    location /api/ {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;   # overwrite, do NOT append client-supplied headers
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }

    # Optional: expose API docs & health only from a restricted network
    location = /docs { proxy_pass http://127.0.0.1:8000; }
    location = /redoc { proxy_pass http://127.0.0.1:8000; }
    location = /health { proxy_pass http://127.0.0.1:8000; }
    location = /health/ready { proxy_pass http://127.0.0.1:8000; }

    # Web app
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
```

Notes:

- **`X-Forwarded-For` must be overwritten** by the proxy (`$remote_addr`), because the API's rate limiter keys on the first hop of that header. If you trust an upstream CDN/LB, configure real-IP handling deliberately instead.
- If the web app and API are served from the **same origin** (e.g. API at `https://aust.example.edu.ng/api/` proxied to `:8000`), build the web image with `NEXT_PUBLIC_API_URL=https://aust.example.edu.ng/api/v1` and set `CORS_ORIGINS=https://aust.example.edu.ng`, `WEB_URL=https://aust.example.edu.ng`.
- If the SPA calls the API on a **different origin**, CORS handles it (allowed origins from `CORS_ORIGINS`); ensure `WEB_URL` matches the web origin for emailed links.
- Security headers `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` are added by the API on normal `/api/v1` responses; add equivalent headers (and HSTS) at the proxy for the web app and `429` responses.
- Disable proxy buffering/timeouts for large uploads as needed; keep `client_max_body_size` above `MAX_UPLOAD_MB`.

---

## 11. Object storage (S3 / MinIO)

For production, use `STORAGE_BACKEND=s3`:

```env
STORAGE_BACKEND=s3
S3_ENDPOINT_URL=https://minio.example.edu.ng     # or AWS/other endpoint
S3_REGION=us-east-1
S3_BUCKET=aust-uploads
S3_ACCESS_KEY_ID=...
S3_SECRET_ACCESS_KEY=...
```

- Create the bucket ahead of time. The app checks storage availability on startup/readiness (`get_storage()`), but **does not create buckets**.
- In Compose, `minio-init` creates `aust-uploads` using `mc mb --ignore-existing`; the bucket stays private (no anonymous policy is set). For real deployments, apply a bucket policy denying public access and use TLS.
- Keep MinIO/S3 credentials scoped to this bucket; rotate them; do not reuse the `minioadmin` dev defaults.
- If `STORAGE_BACKEND=local`, `STORAGE_DIR` must be a persistent, backed-up, writable volume shared by every API/worker process that handles files (or keep a single API replica). `scripts/backup.py` archives local storage; S3 buckets must be backed up separately (e.g. `mc mirror` or bucket replication).
- Readiness (`/api/v1/health/ready`) checks storage construction; a misconfigured S3 backend returns HTTP 503 with `checks.storage.ok=false`.

---

## 12. Redis (optional)

- When `REDIS_URL` is set and reachable, rate-limit counters use Redis fixed one-minute buckets (`rl:{bucket}:{minute}`), shared across API replicas.
- If Redis is unreachable or unset, the limiter transparently falls back to an in-process sliding window (per replica).
- Redis is not used for sessions, caching or the job queue.
- In Compose, Redis 7 runs with append-only persistence on the `redis_data` volume and no password, bound to host `127.0.0.1:6379`; restrict network access and enable auth/TLS (`rediss://`) if Redis crosses trust boundaries in production.

---

## 13. Qdrant (optional)

- Set `QDRANT_URL` (and optionally `QDRANT_API_KEY`) to mirror library chunk embeddings into collection `aust_library` (384-dimensional vectors from the local deterministic hashing embedder).
- If Qdrant is not configured or a call fails, library/project search falls back to local database lexical search. Qdrant is not required for core functionality.
- In Compose, Qdrant stores data in `qdrant_data` and is exposed on `127.0.0.1:6333`; the API connects to `http://qdrant:6333`.

---

## 14. AI providers

- **Default:** `local` (`local_deterministic`) — always available, no API key, no external calls. Good for evaluation and privacy-sensitive deployments.
- **OpenRouter / OpenAI-compatible (optional):**
  - Preferred: configure in Admin Console (`PUT /api/v1/admin/ai-providers`, permission `ai:configure`) with provider type `openrouter` or `openai_compatible`, `base_url`, model, optional monthly token budget, and `api_key` (encrypted at rest, masked in responses). Only one default provider may be set; `is_default: true` also updates `ai.default_provider`.
  - Alternative: set `OPENROUTER_API_KEY` before the first `seed --core`, which seeds an active `openrouter` provider.
- Budgets & limits: `ai.monthly_token_budget` (institution-wide remote usage), provider `monthly_token_budget`, `ai.daily_token_limit_per_user` (checked on chat, returns `429 ai_usage_limit_exceeded`). When a remote provider is unconfigured, over budget or errors, the app falls back to the local mentor.
- Usage monitoring: `GET /api/v1/admin/ai-usage/summary?days=30` and `/api/v1/admin/health`.
- Privacy: enabling a remote provider sends bounded prompt context (project context up to ~7,000 characters, recent messages) to that provider. Confirm data-handling policy first.
- Worker jobs `ai_idea_assessment` / `ai_submission_evaluation` use the same gateway and produce provisional (`ai_suggested`) suggestions only.

---

## 15. Email (SMTP) and push notifications

**Email:**

```env
SMTP_HOST=smtp.example.edu.ng
SMTP_PORT=587
SMTP_USERNAME=...
SMTP_PASSWORD=...
SMTP_FROM=AUST Innovation <no-reply@aust.edu.ng>
SMTP_USE_TLS=true
```

- Without `SMTP_HOST`, the API still records `email_outbox` rows for events requesting email, and the `send_email` job marks them `skipped` (no delivery). Password-reset emails are therefore not delivered until SMTP is configured.
- `notifications.email_enabled` (default true) controls whether notifications queue email; per-user notification preferences (`in_app_enabled`, `email_enabled`, `push_enabled`, `muted_types`) are honoured when sending.
- With `EAGER_JOBS=true`, email sending happens inline in the request's background task; with `EAGER_JOBS=false`, the worker delivers it. Failed deliveries are retried up to the job's `max_attempts`.

**Push (mobile):**

- Set `PUSH_PROVIDER=expo` (and optionally `EXPO_PUSH_URL`). Clients register device tokens via `POST /api/v1/devices`; `send_push` jobs post to Expo's push endpoint for active tokens (`send_push` is skipped when provider is `none`).
- Neither SMTP delivery nor Expo push was verified with live services here.

---

## 16. Backups and restore

Scripts (standard library only; run with the repo's Python 3.12):

```powershell
python scripts/backup.py --help
python scripts/backup.py                                   # backs up DB + local storage to ./backups
python scripts/backup.py --backup-dir D:\backups\aust
python scripts/backup.py --skip-storage --backup-dir /srv/backups/aust
python scripts/restore.py --help
python scripts/restore.py --backup-dir D:\backups\aust --dry-run
python scripts/restore.py --backup-dir D:\backups\aust --yes
```

How it works:

| Target | `backup.py` output | `restore.py` behaviour |
| --- | --- | --- |
| SQLite (`DATABASE_URL=sqlite:///...`) | `db_<UTC timestamp>.sqlite3.gz` — consistent snapshot via the SQLite online backup API, `PRAGMA quick_check` verified, gzipped | Picks `db_*.sqlite3.gz` (newest by mtime), integrity-checks it, copies the existing DB to `<name>.pre-restore-<ts>.bak`, then atomically replaces the DB. |
| PostgreSQL (`postgresql+psycopg://...`) | `db_<UTC timestamp>.dump` — custom-format `pg_dump --format=custom --no-owner --no-privileges` (requires `pg_dump` on PATH; password passed via `PGPASSWORD`, never logged) | Picks `db_*.dump`, runs `pg_restore --clean --if-exists --no-owner --no-privileges` (requires `pg_restore`; the target database and role must exist and be able to drop/recreate objects). |
| Local storage (`STORAGE_BACKEND=local`) | `storage_<UTC timestamp>.tar.gz` of `STORAGE_DIR` | Extracts safely (`filter="data"`) to the storage directory; existing directory is moved to `<dir>.pre-restore-<ts>`. |
| S3 / MinIO (`STORAGE_BACKEND=s3`) | Skipped with a note (exit 0) | Refuses to unpack into `STORAGE_DIR` unless `--storage-dir` is given (then extracts to that local folder). Back up/restore S3 separately. |
| Manifest | `manifest_<UTC timestamp>.json` with locations, archive names, sizes, errors | — |

- Path resolution: relative SQLite paths and `STORAGE_DIR` are resolved against `apps/api` (the API's working directory). `--backup-dir` defaults to `$BACKUP_DIR` or `./backups` relative to the current directory.
- Settings come from the process environment, then the repo-root `.env` (override with `--env-file`), or `--database-url` / `--storage-dir`.
- Exit codes: `0` on success, `1` on failure (`backup.py` writes the manifest even on partial failure and reports errors; `restore.py` aborts on any error). `restore.py` asks for confirmation unless `--yes`; `--dry-run` prints the plan only.
- Tested here: SQLite + local storage backup/restore round-trip (including dry-run, safety copies, `.env` parsing and failure paths). Not executed here: PostgreSQL restore/backup and S3 operations.

Operational procedure:

1. Stop the API and worker (or put them in maintenance) before restoring so SQLite files/DB sessions are not in use.
2. Run `python scripts/restore.py --backup-dir <dir> --dry-run` and verify the chosen archives and targets.
3. Run with `--yes` (or confirm interactively). Keep the generated `.pre-restore-*` safety copies until verified.
4. Start the API/worker and check `/health/ready`, login, and a sample project/document.
5. For S3/MinIO: mirror the bucket to a backup location (e.g. `mc mirror local/aust-uploads /backups/minio/aust-uploads`) and restore with `mc mirror`; schedule snapshots of the MinIO volume as a secondary copy.

Recommended schedule: nightly database + storage backup, retained off-host with encryption, plus pre-migration backups. Test restores periodically.

---

## 17. Health checks, monitoring and logs

| Endpoint | Purpose | Behaviour |
| --- | --- | --- |
| `GET /health` (and `/api/v1/health`) | Liveness / basic info | 200 with `{status:"ok", app, version:"1.0.0", environment, time}`. Does not touch dependencies. Used by the Dockerfile/Compose healthcheck. |
| `GET /health/ready` (and `/api/v1/health/ready`) | Readiness | Executes `SELECT 1` and initialises storage. **200** only if database and storage are OK; otherwise **503**. Also reports `ai.default_provider`, and `configured` flags for `redis`, `email`, `push`, `qdrant`, `sis` (presence of config, not a live connectivity test). |
| `GET /api/v1/admin/overview` | Shared command centre (`admin:dashboard`; `super_admin` and `idea_chancellor`) | Live KPI counters, oversight queues (up to 6 items each), current term, capability flags and recent audit activity (only with `audit:view`). |
| `GET /api/v1/admin/health` | Admin diagnostics (`admin:health`) | DB dialect/counts, job counts + recent failures, storage backend, rate-limit/Redis config, default AI provider status and budget, integration configured flags, 30-day AI usage summary, environment and time. |
| `GET /api/v1/admin/jobs` | Job queue inspection (`admin:health`) | Paginated jobs, optional `status` filter. |
| `GET /api/v1/admin/ai-usage/summary?days=N` | AI usage (`admin:health` or `ai:configure`) | Token usage summary for the last 1–365 days. |
| `GET /api/v1/public/config` | Public config | Public feature flags/default provider/version info. |

Logging: the API logs through Python's standard `logging` to stdout/stderr (Uvicorn access logs, app startup/shutdown, unhandled exceptions via `logger.exception`). In Compose: `docker compose logs -f api worker`. Ship container/process logs to your central log platform; do not log secrets or request bodies containing credentials. Business audit events live in the `audit_logs` table, not in log files.

Suggested probes: liveness → `/health`; readiness → `/health/ready`; alert on readiness failures, `admin/jobs` failures, and `admin/health` AI budget exhaustion.

---

## 18. Scaling and performance notes

- **API:** stateless (except `STORAGE_BACKEND=local` files); can run multiple replicas behind the proxy once `REDIS_URL` is configured for shared rate limiting. Without Redis, each replica enforces its own rate limits.
- **Worker:** run a single worker process unless job-claim locking is added (current selection is non-locking, so multiple workers could double-process a job).
- **Database:** PostgreSQL 16; use managed backups/HA for production. SQLite is intended for local development and tests (single-host, file-based).
- **Storage:** S3/MinIO allows multiple API/worker replicas and worker access to files; local storage requires a shared persistent volume or a single API host.
- **Qdrant:** optional; library search degrades to DB lexical search if unavailable.
- **Uploads/timeouts:** long AI or file requests may take seconds; tune proxy `proxy_read_timeout`. Remote AI calls fall back locally on failure.

---

## 19. Upgrade & rollback

1. Read release notes and check new env vars (compare `.env.example`).
2. Back up database and storage (`scripts/backup.py`; S3 separately).
3. Apply migrations (`alembic upgrade head`) and seed any new core reference data (`python -m app.seed --core` is idempotent).
4. Deploy new API/worker/web images; verify `/health/ready` and smoke-test login.
5. Rollback: deploy the previous image tag; if the migration is backward-compatible roll back schema with `alembic downgrade <rev>`; otherwise restore the pre-upgrade backup using `scripts/restore.py` / `pg_restore`. Keep `SECRET_KEY`/`ENCRYPTION_KEY` consistent across the rollback or encrypted fields become unreadable.

---

## 20. Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| Compose `api` exits with an Alembic error | Check `docker compose logs api`; verify the image includes `alembic.ini`/`alembic/` (the Dockerfile copies the full `apps/api` context) and that the Postgres service is healthy. Run `alembic upgrade head` manually with the same `DATABASE_URL` to inspect the error. |
| API starts in PostgreSQL mode but all DB calls return "relation does not exist" | Schema not migrated; run `alembic upgrade head` against the configured `DATABASE_URL`. |
| API container starts with SQLite instead of Postgres | You are not using the provided Compose env pinning (or overrode it). Ensure `DATABASE_URL=postgresql+psycopg://aust:aust@postgres:5432/aust_ecosystem`. |
| `/health/ready` → 503 with `checks.database.ok=false` | Database unreachable/credentials wrong (`DATABASE_URL`), or Postgres not healthy yet. |
| `/health/ready` → 503 with `checks.storage.ok=false` | Storage backend misconfigured (S3 bucket/credentials/endpoint reachable from the API container) or `STORAGE_DIR` not writable. |
| Password-reset email never arrives | `SMTP_HOST` unset → `email_outbox` row is `skipped`; or SMTP settings/job failure. Check `email_outbox` and worker logs. |
| Queued jobs stay `queued` | `EAGER_JOBS=false` but worker is not running, or worker restarted/DB unreachable. Start `python -m app.worker` (Compose `worker`). |
| Jobs remain `failed` | Inspect `GET /api/v1/admin/jobs?status=failed` / `jobs.error` in DB; fix upstream config (SMTP/Expo/AI) then re-enqueue or retry. |
| Remote AI never used | Default provider is `local`, provider missing API key/inactive, or monthly/daily budget reached. Check Admin → AI Providers and `/api/v1/admin/health` (`integrations.ai`). |
| Too many `429 rate_limited` | In-app limits per IP (25/min auth, 40/min AI POST, 120/min other writes, 240/min general). Check proxy isn't mis-setting `X-Forwarded-For`; adjust `RATE_LIMIT_*` / enable Redis. |
| Everyone gets rate-limited from one IP | Reverse proxy is not setting `X-Forwarded-For`, so all traffic shares the proxy IP. Configure `proxy_set_header X-Forwarded-For $remote_addr`. |
| CORS errors in browser | Add the exact web origin (scheme+host+port) to `CORS_ORIGINS` and restart the API (env is read at startup). |
| Login redirects/loops after enabling privileged MFA | User must complete `/auth/mfa/setup` + `/auth/mfa/enable` using the restricted `mfa_enrollment` token before accessing other endpoints. |
| `seed --demo` refuses to run | `APP_ENV` is production (or not development/dev/local/test). Demo data is intentionally blocked. |
| `alembic`/`pg_dump`/`pg_restore` not found in container | Client tools are not installed in the API image; use a host/CI job with PostgreSQL 16 client tools, or a dedicated backup container. |
| Uploads fail with 413/422 | File exceeds `MAX_UPLOAD_MB` (or proxy body limit) or extension is not allowlisted. |
| Qdrant errors in logs | Qdrant unavailable; search falls back to DB lexical search. Fix `QDRANT_URL`/network or unset it. |
| Docker build of `web` fails | `apps/web/Dockerfile` expects `package-lock.json` and builds `next build` with `output: "standalone"`; check that the build arg `NEXT_PUBLIC_API_URL` is valid and that `npm run build` passes locally. The runner copies `.next/standalone`, `.next/static` and `public/`. |
| Web UI talks to the wrong API URL | `NEXT_PUBLIC_API_URL` is inlined at **build time** for both local builds and Docker (`--build-arg`). Rebuild after changing it. |

---

## 21. Production readiness checklist

- [ ] `APP_ENV=production`, `DEBUG=false`, unique strong `SECRET_KEY` and `ENCRYPTION_KEY` stored in a secret manager.
- [ ] PostgreSQL 16 provisioned with backups/PITR; `DATABASE_URL` uses `postgresql+psycopg://` and TLS; least-privilege DB role.
- [ ] `alembic upgrade head` verified against the production PostgreSQL version and run before app start; `seed --core --admin` executed once with a strong `FIRST_ADMIN_PASSWORD`; no demo data.
- [ ] `EAGER_JOBS=false`; worker running as a separate service (single replica unless job locking is added); email SMTP or documented fallback; push configured only if needed.
- [ ] `STORAGE_BACKEND=s3` (private bucket, TLS endpoint, scoped credentials) or encrypted persistent volume; S3 bucket backup configured separately.
- [ ] Redis configured for shared rate limiting if running multiple API replicas (with auth/TLS as needed); Qdrant optional.
- [ ] Remote AI provider (if any) configured via admin with encrypted key, model, and budgets; data-handling review completed; otherwise stay on `local`.
- [ ] `REQUIRE_MFA_FOR_PRIVILEGED=true`; admin accounts enrolled in MFA; `CORS_ORIGINS`/`WEB_URL` set to production HTTPS origins.
- [ ] Reverse proxy with TLS/HSTS, body-size limit, **overwrites `X-Forwarded-For`**, hides internal service ports (Postgres/Redis/MinIO/Qdrant/API/Web direct).
- [ ] `/health/ready` wired to load balancer; logs shipped; alerts on readiness failures, failed jobs, disk/storage capacity and AI budget.
- [ ] Automated backups (`scripts/backup.py` + S3 mirroring) with off-host copies and a tested restore runbook; upgrade/rollback runbook reviewed.
- [ ] Upload scanning/MIME validation considered for your threat model (not built in).
