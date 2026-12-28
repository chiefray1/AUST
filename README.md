# AUST Innovation & Startup Development Ecosystem

An integrated platform that takes students from first idea to investable startup through a guided **10-stage innovation journey** — with AI mentorship, academic supervision, structured assessment and moderation, incubation support, funding opportunities, and a verifiable **Innovation Passport**.

Built around the African University of Science and Technology (AUST) context: faculties, departments, programmes, academic sessions, semesters and role-based university governance. One FastAPI backend serves three clients: the Next.js web app, the Expo mobile app (Android/iOS/web) and the API itself.

---

## Status & verification (read first)

| Area | State |
| --- | --- |
| Backend API (`apps/api`) | **Implemented.** FastAPI app, 8 roles, 46 permissions, full 10-stage engine, AI mentorship gateway with local deterministic fallback, assessments/grades/publication, collaboration, library/RAG, incubation/funding/startups, Innovation Passport, notifications, analytics/exports, admin (including the shared admin/Idea Chancellor command-centre API), audit, jobs. |
| Backend tests | **66 tests collected and passing** (15 mandatory end-to-end acceptance scenarios + 51 focused tests) against isolated seeded SQLite copies. See `DEVELOPMENT_STATUS.md` for the final run record. |
| Database migrations | **Present and verified locally:** `apps/api/alembic.ini`, `apps/api/alembic/` and initial revision `652c86b1df2c` (67 tables). Fresh SQLite upgrade/drift check/downgrade passed; offline PostgreSQL SQL generated (68 `CREATE TABLE`, 36 `JSONB` columns). **Not applied to a live PostgreSQL server here.** |
| Web client (`apps/web`) | **Implemented** (Next.js 15.5 App Router, 28 application routes + 404): public/auth pages, role-aware dashboard, ideas, 11-tab project workspace, grades/assessment, incubation, library, passport, messages, calendar, notifications, profile, analytics, shared admin/Idea Chancellor command centre + admin console (users/CSV, university, curriculum). `tsc --noEmit` and `next build` pass. |
| Mobile client (`apps/mobile`) | **Implemented** (Expo SDK 52 / React Native 0.76 / expo-router): auth + MFA, dashboard, ideas, project workspace (roadmap, assignments with offline drafts/queue, AI mentor), passport, grades, calendar, notifications/preferences/devices, profile/security. `tsc --noEmit` passes; 17 offline-queue unit tests pass. Not launched on a physical device/emulator in the authoring environment. |
| Container stack (`docker-compose.yml`, `apps/api/Dockerfile`, `apps/web/Dockerfile`) | **Provided, NOT built or run** — Docker is not installed in the authoring environment. `apps/web/Dockerfile` builds Next.js standalone output; `apps/api/Dockerfile` includes Alembic. Validate with `docker compose config` and build in your environment. |
| CI (`.github/workflows/ci.yml`) | Workflow YAML provided for backend (with Postgres connectivity check + fresh SQLite migration check + pytest), web (typecheck/build) and mobile (typecheck/tests). **Not yet executed on GitHub Actions.** |
| Backup / restore (`scripts/backup.py`, `scripts/restore.py`) | SQLite + local-storage backup/restore round-trip exercised with temporary test data. PostgreSQL (`pg_dump`/`pg_restore`) and S3 handling are implemented but **not verified** here. |
| External services | PostgreSQL 16, Redis, Qdrant, MinIO/S3, SMTP email, Expo push and OpenRouter/OpenAI-compatible AI providers are implemented with graceful fallbacks but **were not verified against live services** here. Default local mode uses SQLite, local disk storage, a deterministic in-process AI mentor and eager jobs. |

> Full details, commands and known gaps: [`DEVELOPMENT_STATUS.md`](DEVELOPMENT_STATUS.md) · [`docs/TESTING.md`](docs/TESTING.md) · [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

---

## What the platform does

- **Ideas to projects** — students draft ideas (with visibility and confidentiality controls), submit them and receive a reviewer decision (`approved` or `changes_requested`). Approval creates a project workspace at Stage 1 with a unique code (`AUST-YYYY-NNNN`), team ownership, auto-assigned supervisor, ownership record, stage templates, milestones/assignments and a provisional AI analysis job.
- **10-stage development engine** — each project gets stage templates, milestones, assignments, starter tasks, versioned submissions, document uploads, supervisor review, revision cycles and approval gates. Authorised roles can override a gate with a recorded reason (audited).
- **AI mentorship** — 10 specialist AI agents, project-aware context, conversation history, project analysis, submission evaluation suggestions and a Research & Knowledge Centre with lexical search plus optional Qdrant vector mirror. AI output is **advisory only** and can never publish official grades.
- **Assessment & grades** — versioned rubrics, configurable grade scale, supervisor/panel assessments, approval workflow, weighted grade computation from approved assessments, moderation with history, publication by authorised humans, student appeals and semester locking.
- **Incubation, funding & startups** — readiness scoring, incubation applications and decisions, funding opportunities and applications, startup profiles, staff-verified business registration evidence (unverified registration is never labelled verified), investor-interest tracking and an opt-in public showcase.
- **Innovation Passport** — every student gets a passport of verified and self-reported achievements, visibility controls, shareable public profile links, PDF export and public credential verification codes.
- **Collaboration & communication** — project discussions, direct message threads, mentorship sessions, contribution records, notifications with per-type preferences, push device registration and an aggregated calendar.
- **Analytics & admin command centre** — role-scoped analytics with CSV, Excel (`.xlsx`) and PDF export; shared admin/idea-chancellor command centre with live KPIs, nine oversight queues (ideas, stages, assessments, grades, appeals, incubation, funding, startups, at-risk projects) and deep links into each workflow; user management with CSV import; university structure; settings; stage templates; AI provider/agent configuration; audit logs; jobs and health monitoring.
- **Mobile** — student and reviewer workflows on the go, including offline assignment drafts and a retryable submission queue, document attachments, AI mentor chat, MFA and Innovation Passport sharing/PDF.

### Who uses it

| Role | Primary responsibilities |
| --- | --- |
| **Student** | Create and submit ideas; work through project stages, milestones, tasks and submissions; use AI mentors; view published grades and appeal; track incubation/funding; maintain Innovation Passport. |
| **Departmental Supervisor** | Review ideas; supervise assigned projects; approve/reject milestones and stages or request revisions; customise stages; grade submissions as supervisor; recommend for incubation; schedule mentorship sessions; view department analytics. |
| **External Mentor** | Guide assigned projects, schedule mentorship sessions, collaborate on discussions and view shared resources. |
| **Assessment Panel** | Access projects from Stage 8 onward, submit panel assessments, view assessments and grades, approve assessments. |
| **Faculty Admin** | Oversee faculty projects, review ideas, recommend incubation, approve/moderate/publish assessments, export analytics, review incubation applications and manage library resources. |
| **Idea Chancellor** | Institution-wide oversight: shared command-centre dashboard with live KPIs and oversight queues, manage supervisor/mentor assignments, override milestone approvals with reason, archive projects, manage rubrics/appeals, decide incubation and funding applications, verify startups, issue/verify passport entries, manage library. |
| **University Management** | Read-only strategic overview across projects, analytics and assessments; participate in incubation and funding decisions. |
| **Super Admin** | Everything, plus the shared command centre, user management, role assignment, university structure, system settings, AI configuration, audit logs and health/job monitoring. |

See [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md) and [`docs/ADMIN_GUIDE.md`](docs/ADMIN_GUIDE.md) for task-by-task guidance.

---

## Architecture summary

```
+---------------------+        +---------------------+
|  apps/web (Next.js) |        | apps/mobile (Expo)  |
|  browser client     |        | Android / iOS / web |
+----------+----------+        +----------+----------+
           |  HTTPS / JSON (Authorization: Bearer <JWT>) + file uploads
           +--------------+---------------+
                          v
              +---------------------------+
              |   apps/api (FastAPI 0.115) |  /api/v1/*, /health, /health/ready, /docs
              |  JWT auth + TOTP MFA       |
              |  RBAC (8 roles, 46 perms)  |
              |  rate limiting middleware  |
              |  audit logging             |
              +------+-------+------+------+
                     |       |      |
     SQLAlchemy 2.0  |       |      |  boto3 S3 API            redis-py
     SQLite (dev) /  |       |      |  local dir or S3/MinIO   (optional)
     PostgreSQL 16   v       |      v
        +----------------+   |   +------------------+
        |  Database      |   |   | Storage          |
        |  (jobs queue,  |   |   | STORAGE_BACKEND  |
        |   outbox)      |   |   | local | s3       |
        +----------------+   |   +------------------+
                             |
      worker (`python -m app.worker`, polls DB job queue)
        - ai_idea_assessment, ai_submission_evaluation (provisional AI suggestions)
        - send_email (SMTP; marked "skipped" when SMTP_HOST is unset)
        - send_push (Expo push when PUSH_PROVIDER=expo)

  Optional: Redis (distributed rate-limit counters) · Qdrant (vector mirror for library search)
  Optional: OpenRouter / OpenAI-compatible provider (default is local deterministic AI provider)
```

Key behaviour:

- **One backend** — `uvicorn app.main:app` exposes `/api/v1/*`, `/health`, `/health/ready`, `/docs`, `/redoc` and `/api/v1/openapi.json`. All clients use the same contract (`docs/openapi.json`).
- **Server-side RBAC** — permissions are checked on the backend for every request; hiding UI controls is only a convenience. Unauthorised project access returns `404` to avoid leaking existence.
- **Jobs** — with `EAGER_JOBS=true` (local default) queued jobs run inline via FastAPI background tasks; with `EAGER_JOBS=false` they remain in the `jobs` table for `python -m app.worker`.
- **Graceful degradation** — Redis unavailable → in-memory rate limits; no SMTP → email outbox entries become `skipped`; no Qdrant → database lexical search; remote AI unconfigured/over budget/failing → local deterministic mentor.
- **Confidentiality & academic integrity** — confidential ideas are never exposed publicly; AI output is advisory and never publishes grades; official grades require human assessment approval and publication; audit logs record significant actions.

---

## Tech stack

| Layer | Technology |
| --- | --- |
| Backend | Python 3.12, FastAPI 0.115.6, Uvicorn 0.34.0, Pydantic 2.10 / pydantic-settings, SQLAlchemy 2.0.36, Alembic 1.14.0, psycopg 3.2.3, python-jose 3.3, bcrypt 4.2.1, cryptography 44, pure-Python TOTP (stdlib HMAC), reportlab 4.2.5, qrcode 8.0, pypdf, openpyxl, boto3, redis-py, httpx |
| Database | SQLite for zero-setup local development/tests; PostgreSQL 16 in Docker Compose and production; migrations managed by Alembic |
| Web | Next.js 15.5 (App Router), React 19, TanStack Query 5, Zustand 5, Tailwind CSS 4, TypeScript 5.7, lucide-react |
| Mobile | Expo ~52, React Native 0.76.9, expo-router ~4.0, AsyncStorage, TanStack Query 5, expo-notifications, expo-document-picker, expo-file-system, expo-sharing, TypeScript, tsx test runner |
| Optional infra | Redis 7, Qdrant, MinIO (S3-compatible) |
| Tests / CI | pytest 8.3.4; GitHub Actions (Python 3.12 + Postgres 16 service, Node 22 for web & mobile) |
| Ops scripts | `scripts/backup.py`, `scripts/restore.py` (Python standard library only; `pg_dump`/`pg_restore` needed for PostgreSQL) |

---

## Repository layout

```
AUST/
├── apps/
│   ├── api/
│   │   ├── app/
│   │   │   ├── api/          # FastAPI routers (auth, users, university, admin, projects,
│   │   │   │                 # development, ai, assessments, collaboration, library,
│   │   │   │                 # incubation, passport, notifications, analytics, public)
│   │   │   ├── core/         # settings, DB, security, permissions, rate limiting,
│   │   │   │                 # storage, jobs, audit, defaults (stages/AI/settings)
│   │   │   ├── models/       # SQLAlchemy ORM models
│   │   │   ├── services/     # access control, project/assessment/AI/notification services
│   │   │   ├── main.py       # FastAPI app factory, middleware, error handlers
│   │   │   ├── seed.py       # CLI seeding: --core, --admin, --demo
│   │   │   └── worker.py     # Background job worker loop
│   │   ├── alembic.ini       # Alembic config
│   │   ├── alembic/          # env.py + versions/652c86b1df2c_initial_schema.py
│   │   ├── tests/            # 66 pytest tests incl. 15 acceptance scenarios
│   │   ├── requirements.txt
│   │   ├── Dockerfile        # Python 3.12-slim, non-root runtime user, includes Alembic
│   │   └── .dockerignore
│   ├── web/                  # Next.js 15 web client (+ Dockerfile, README)
│   └── mobile/               # Expo / React Native client (+ README)
├── docs/
│   ├── ARCHITECTURE.md       # Architecture design
│   ├── API_DESIGN.md         # API overview + link to openapi.json
│   ├── openapi.json          # OpenAPI 3.1 snapshot (178 paths, 97 schemas)
│   ├── DATABASE.md           # Data model, conventions, migration/seed strategy
│   ├── ROADMAP.md            # Stages 0–13 scope and gates
│   ├── SECURITY.md           # Security model, hardening checklist, limitations
│   ├── DEPLOYMENT.md         # Infrastructure, Compose, migrations, backups, ops
│   ├── USER_GUIDE.md         # Role-based usage guide
│   ├── ADMIN_GUIDE.md        # Administration and configuration guide
│   ├── MOBILE.md             # Mobile app architecture, setup, offline/push, limitations
│   └── TESTING.md            # Test strategy, commands, CI, manual smoke checks
├── scripts/
│   ├── backup.py             # Database + local storage backup
│   └── restore.py            # Restore from backup archives
├── .github/workflows/ci.yml  # Backend, web and mobile CI jobs
├── docker-compose.yml        # postgres, redis, qdrant, minio (+ bucket init), api, worker, web
├── .env.example              # Environment template (copy to .env; never commit .env)
├── DEVELOPMENT_STATUS.md     # Verified delivery status, tests, limitations
└── README.md
```

---

## Quick start — local development (recommended)

Prerequisites: **Python 3.12**, **Node.js 22+** (Node 24 also used in the authoring environment) with npm. SQLite is used by default, so no database server is needed.

### 1. Environment file

From the repository root:

```powershell
Copy-Item .env.example .env
```

Edit `.env`: set a random `SECRET_KEY` (at least 48 characters) and `FIRST_ADMIN_PASSWORD` for the initial admin. Keep the default SQLite `DATABASE_URL=sqlite:///./var/aust_dev.db` and `STORAGE_BACKEND=local` for local development. Do not commit `.env`.

### 2. Backend API

```powershell
cd apps/api
python -m venv .venv
.venv\Scripts\activate            # PowerShell: .venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

Seed reference data, the first admin, and demo data (demo seeding is refused when `APP_ENV=production`):

```powershell
python -m app.seed --core --admin
python -m app.seed --demo
```

Start the API:

```powershell
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

- API base: `http://localhost:8000/api/v1`
- Interactive docs (Swagger UI): `http://localhost:8000/docs` · ReDoc: `/redoc`
- Health: `http://localhost:8000/health` · Readiness: `http://localhost:8000/health/ready`
- OpenAPI JSON: `http://localhost:8000/api/v1/openapi.json`
- Local uploads: `apps/api/var/storage/` · SQLite DB: `apps/api/var/aust_dev.db`

On first startup against a new SQLite database in non-production, the app creates tables automatically (`Base.metadata.create_all`). You can also apply the Alembic migration explicitly from `apps/api`: `alembic upgrade head`.

### Demo accounts

Seeded credentials are for **local development only**.

| Account | Email | Password | Role |
| --- | --- | --- | --- |
| Platform admin | `admin@aust.edu.ng` | `AustAdmin!2026` | `super_admin` |
| University management | `management@demo.aust.edu.ng` | `DemoPass!2026` | `university_management` |
| Idea Chancellor | `chancellor@demo.aust.edu.ng` | `DemoPass!2026` | `idea_chancellor` |
| Faculty Admin | `faculty@demo.aust.edu.ng` | `DemoPass!2026` | `faculty_admin` |
| Departmental Supervisor | `supervisor@demo.aust.edu.ng` | `DemoPass!2026` | `departmental_supervisor` |
| External Mentor | `mentor@demo.aust.edu.ng` | `DemoPass!2026` | `external_mentor` |
| Assessment Panel | `panel@demo.aust.edu.ng` | `DemoPass!2026` | `assessment_panel` |
| Student (team lead) | `student@demo.aust.edu.ng` | `DemoPass!2026` | `student` |
| Student 2 | `student2@demo.aust.edu.ng` | `DemoPass!2026` | `student` |

Notes:

- The admin password comes from `FIRST_ADMIN_PASSWORD` in `.env`; the table assumes the local demo value `AustAdmin!2026`. If it is blank, `--admin` skips admin creation.
- Demo accounts are created by `python -m app.seed --demo` with password `DemoPass!2026` (override with `DEMO_PASSWORD`). Demo data includes a demo faculty/department/programme structure, the "Smart Campus Energy Monitoring Platform" project, and an "AUST Student Innovation Seed Fund 2026" funding opportunity.

### 3. Web app

```powershell
cd apps/web
Copy-Item .env.example .env.local      # NEXT_PUBLIC_API_URL=http://localhost:8000/api/v1
npm.cmd install
npm.cmd run dev
```

Open `http://localhost:3000`. The API's default `CORS_ORIGINS` already allows `http://localhost:3000`, `http://localhost:8081` and `http://localhost:19006`. If port 3000 is already in use, run `npm.cmd run dev -- -p 3100` and configure the matching ports as described in [Port conflicts](#port-conflicts-when-3000-8000-or-6379-are-already-in-use). See [`apps/web/README.md`](apps/web/README.md) for routes, scripts and Docker usage.

### 4. Mobile app (Expo)

```powershell
cd apps/mobile
Copy-Item .env.example .env
npm.cmd install
npm.cmd start
```

Choose the target with Expo (`a` Android, `i` iOS on macOS, `w` web) or scan the QR code with Expo Go. Set `EXPO_PUBLIC_API_URL` appropriately: `http://localhost:8000/api/v1` for web/iOS simulator, `http://10.0.2.2:8000/api/v1` for the Android emulator, or `http://<your-LAN-IP>:8000/api/v1` for a physical phone (start Uvicorn with `--host 0.0.0.0`). See [`apps/mobile/README.md`](apps/mobile/README.md) and [`docs/MOBILE.md`](docs/MOBILE.md).

### 5. Docker Compose (provided, not verified here)

```powershell
Copy-Item .env.example .env
docker compose config
docker compose up --build -d
docker compose exec api python -m app.seed --core --admin
```

The stack defines `postgres:16`, `redis:7`, `qdrant`, `minio` + `minio-init` (creates the `aust-uploads` bucket), `api` (runs `alembic upgrade head` then Uvicorn on port 8000), `worker` (`python -m app.worker`, `EAGER_JOBS=false`) and `web` (Next.js standalone server on port 3000, built by `apps/web/Dockerfile`, build arg `NEXT_PUBLIC_API_URL` default `http://localhost:8000/api/v1`).

> **Caveat:** Docker was not available in the authoring environment, so the Compose stack and Dockerfiles have never been executed there. Use `docker compose config` and build first in your environment. Full deployment guidance, production alternatives and troubleshooting are in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

### Port conflicts (when 3000, 8000 or 6379 are already in use)

Every host port is configurable in the root `.env`. For example, to run the web app on `3100`, the API on `8110` and Redis on `6380`:

```dotenv
WEB_PORT=3100
API_PORT=8110
REDIS_PORT=6380
WEB_URL=http://localhost:3100
CORS_ORIGINS=http://localhost:3100,http://localhost:8081,http://localhost:19006
NEXT_PUBLIC_API_URL=http://localhost:8110/api/v1
```

- **Docker Compose:** these remap the host ports (`3100→3000`, `8110→8000`, `6380→6379`) and `NEXT_PUBLIC_API_URL` is passed as the `web` build arg. After changing it, rebuild the web image (`docker compose up --build -d web`). Inside the Compose network containers keep using the fixed service ports (`postgres:5432`, `redis:6379`, `minio:9000`, `api:8000`).
- **Local (no Docker):** start the API on the chosen port (`uvicorn app.main:app --host 127.0.0.1 --port 8110`), put `NEXT_PUBLIC_API_URL=http://localhost:8110/api/v1` in `apps/web/.env.local`, start web with `npm.cmd run dev -- -p 3100`, and make sure the new web origin is listed in the API's `CORS_ORIGINS`. For the mobile app, set `EXPO_PUBLIC_API_URL` to the same API base URL.

Other optional host mappings in Compose: `POSTGRES_PORT` (5432), `QDRANT_HTTP_PORT` (6333), `MINIO_API_PORT` (9000), `MINIO_CONSOLE_PORT` (9001).

---

## Database migrations (Alembic)

From `apps/api`:

```powershell
alembic upgrade head                      # apply migrations (Compose api runs this automatically)
alembic check                             # verify models and migrations are in sync
alembic current                           # applied revision
alembic revision --autogenerate -m "..."  # create a new revision after model changes
alembic downgrade -1                      # roll back one revision
```

The initial revision `652c86b1df2c` creates all 67 tables. It was verified locally on a fresh SQLite database (`upgrade head`, `alembic check`, `downgrade base`) and via offline PostgreSQL SQL generation. A live PostgreSQL migration is still an environment check — see [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md#7-database-migrations).

---

## Running tests

```powershell
# Backend (from apps/api) — ~9 minutes on the authoring machine
python -X utf8 -m pytest tests -q --tb=short

# Web (from apps/web)
npm.cmd run typecheck
npm.cmd run build

# Mobile (from apps/mobile)
npx.cmd tsc --noEmit
npm.cmd test
```

The backend suite runs against isolated copies of a seeded SQLite database and needs no external services. It includes the 15 mandatory acceptance scenarios in `apps/api/tests/test_acceptance_scenarios.py`. See [`docs/TESTING.md`](docs/TESTING.md) for coverage detail, CI jobs and manual smoke checks.

---

## Backups

```powershell
python scripts/backup.py --backup-dir D:\backups\aust
python scripts/restore.py --backup-dir D:\backups\aust --dry-run
python scripts/restore.py --backup-dir D:\backups\aust --yes
```

`backup.py` snapshots SQLite (online backup API + integrity check) or PostgreSQL (`pg_dump --format=custom`), archives local storage, and writes a manifest. `restore.py` restores with pre-restore safety copies. PostgreSQL client tools (`pg_dump`/`pg_restore`) must be on PATH; S3/MinIO storage must be backed up separately. SQLite + local storage were exercised with temporary data; PostgreSQL/S3 paths are unverified. See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md#16-backups-and-restore).

---

## Documentation index

| Document | What it covers |
| --- | --- |
| [`docs/SECURITY.md`](docs/SECURITY.md) | Authentication, MFA, tokens, RBAC, project scoping, uploads, rate limiting, secrets, audit, AI safety, privacy, hardening checklist, limitations. |
| [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) | Architecture, prerequisites, environment variables, Docker Compose (with Dockerfiles), Alembic migrations, seeding, worker, reverse proxy/TLS, storage/S3, Redis, Qdrant, OpenRouter, backups/restore, health, logs, scaling, troubleshooting. |
| [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md) | How each role uses the platform, from ideas and stages to grades, incubation and the Innovation Passport. |
| [`docs/ADMIN_GUIDE.md`](docs/ADMIN_GUIDE.md) | User management and CSV import, university structure, categories, stage templates, rubrics, grade scale, AI configuration, settings, audit, health/jobs, backups. |
| [`docs/MOBILE.md`](docs/MOBILE.md) | Mobile architecture, setup/API URL, screen features, offline queue, push notifications, testing and limitations. |
| [`docs/TESTING.md`](docs/TESTING.md) | Test setup, all 66 tests, the 15 acceptance scenarios, web/mobile checks, manual smoke checklist, CI, and unverified areas. |
| [`docs/API_DESIGN.md`](docs/API_DESIGN.md) + [`docs/openapi.json`](docs/openapi.json) | API conventions, endpoint groups and the generated OpenAPI 3.1 contract. |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/DATABASE.md`](docs/DATABASE.md), [`docs/ROADMAP.md`](docs/ROADMAP.md) | Longer design notes and the Stages 0–13 delivery roadmap. |
| [`apps/web/README.md`](apps/web/README.md), [`apps/mobile/README.md`](apps/mobile/README.md) | Client-specific setup, scripts, routes and Docker notes. |
| [`DEVELOPMENT_STATUS.md`](DEVELOPMENT_STATUS.md) | Honest current status, verification results, known bugs/limitations and next steps. |

---

## Known limitations & honest notes

- **Docker unverified:** `docker-compose.yml`, `apps/api/Dockerfile` and `apps/web/Dockerfile` were authored and statically reviewed but not built or run because Docker is not installed in the authoring environment.
- **Migrations:** the Alembic baseline is verified on SQLite and via offline PostgreSQL SQL generation, but has not been applied to a live PostgreSQL 16 server. Run `alembic upgrade head` in staging/Compose and review the logs.
- **External integrations unverified live:** PostgreSQL, Redis, Qdrant, MinIO/S3, SMTP, Expo push and OpenRouter/OpenAI-compatible providers are coded with fallbacks and unit-level coverage using fakes, but no live-service integration test has been performed here. Default local behaviour avoids these dependencies.
- **Mobile native runtime not exercised here:** the Expo app passed strict typecheck and offline-queue unit tests; native screens, push delivery, document picker and file sharing still require device/emulator smoke testing (`docs/MOBILE.md`).
- **Web UI** is verified by strict typecheck and production build; there is no browser E2E suite. Follow the manual smoke checklist in `docs/TESTING.md`.
- **CI** has not run on GitHub Actions yet; the first push will trigger it. The backend test suite uses SQLite (the Postgres service in CI currently only verifies connectivity).
- **Upload validation** is extension allowlist + size limits; MIME/content sniffing and antivirus scanning are not implemented (see `docs/SECURITY.md`).
- **Single worker by default:** the DB-backed job queue has no row-level claim lock; run one worker process unless you add locking/coordination.
- **Production hardening checklist:** enable `REQUIRE_MFA_FOR_PRIVILEGED=true`, replace all development secrets, set `APP_ENV=production`, disable demo seeding, use HTTPS/reverse proxy, and configure PostgreSQL/SMTP/backups. See `docs/DEPLOYMENT.md` §21.
