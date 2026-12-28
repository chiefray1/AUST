# Development Status

**Product:** AUST Innovation & Startup Development Ecosystem
**Institution:** African University of Science and Technology (AUST)
**Current stage:** Stages 0–13 implemented (delivery-ready local baseline; see verification and unverified items below)
**Last updated:** 2026-12-28 (UTC)

This file is the single source of truth for what has been built, what has been verified, and what remains to be done or verified in a real environment. Claims here are limited to what was actually executed in the authoring environment (Windows, no Docker/PostgreSQL/Redis/Qdrant).

---

## Status at a glance

| Area | Status | Evidence |
| --- | --- | --- |
| Backend API (`apps/api`) | Complete | FastAPI app with 178 documented API paths / 97 schemas in `docs/openapi.json`; 8 roles, 46 permissions; all Stage 0–13 domain routers implemented, plus the shared admin/Idea Chancellor command-centre API. |
| Backend automated tests | Passing | **66 passed** (15 mandatory acceptance scenarios + 51 focused tests) against isolated, fully seeded SQLite copies. See [Test results](#test-results). |
| Database schema & migrations | Complete (SQLite-verified; PostgreSQL SQL generated) | 67 application tables; initial Alembic revision `652c86b1df2c`. Fresh SQLite `upgrade head` + `alembic check` + `downgrade base` passed; offline PostgreSQL SQL generated (68 `CREATE TABLE`, 36 `JSONB`). |
| Web client (`apps/web`) | Complete | Next.js 15.5.31 App Router, 28 application routes (+404). `tsc --noEmit` and `next build` pass. |
| Mobile client (`apps/mobile`) | Complete for mobile scope | Expo SDK 52 / React Native 0.76.9 / expo-router 4. Screens for auth+MFA, dashboard, ideas, project workspace (roadmap, assignments, AI mentor), passport, grades, calendar, notifications/preferences/devices, offline queue/drafts, profile/security. Strict `tsc --noEmit` passes; **17** offline-queue unit tests pass. Not launched on a device/emulator here. |
| Docker / Compose | Provided, **not executed** | `docker-compose.yml` and both `Dockerfile`s are present and YAML-parsed; Docker was unavailable in the authoring environment. |
| CI workflow | Provided, **not executed remotely** | `.github/workflows/ci.yml` (backend, web, mobile jobs; includes fresh-SQLite Alembic check); YAML parsed locally. |
| Backups | SQLite + local storage verified; PostgreSQL/S3 unverified | `scripts/backup.py` / `scripts/restore.py` round-trip (backup, dry-run, restore, pre-restore safety copy) exercised with temporary SQLite + local storage data. |
| External services | Implemented with fallbacks, **not verified live** | PostgreSQL 16, Redis, Qdrant, MinIO/S3, SMTP, Expo push, OpenRouter/OpenAI-compatible providers. |

---

## Completed stages

All roadmap stages (see `docs/ROADMAP.md`) have working implementation:

- **Stage 0 — Architecture & foundation:** docs (`ARCHITECTURE`, `DATABASE`, `API_DESIGN`, `SECURITY`, `DEPLOYMENT`, `TESTING`, `USER_GUIDE`, `ADMIN_GUIDE`, `MOBILE`, `ROADMAP`), repo layout, `.env.example`, `docs/openapi.json`, Docker/Compose files, CI workflow, backup/restore scripts.
- **Stage 1 — Auth & university administration:** JWT access tokens, rotating refresh tokens with reuse detection, TOTP MFA (setup/enable/verify/disable; forced enrolment for privileged roles when required), password reset, profile update (`PATCH /auth/me`), change password, 8 roles / 46 permissions enforced server-side, faculties → departments → programmes → sessions → semesters, semester lock/unlock, users, CSV import/template, directory, DB-backed settings, audit logs, health/jobs.
- **Stage 2 — Student portal & idea registration:** idea CRUD with visibility/confidentiality controls, review decisions, automatic project workspace creation (`AUST-YYYY-NNNN`), ownership record, auto-assignment of least-loaded departmental supervisor, document uploads, provisional AI analysis job.
- **Stage 3 — Innovation development engine:** 10-stage templates, instantiation per project, milestones, assignments, tasks, versioned submissions, supervisor review/revision, stage gates, forced override with reason + audit, per-project stage customisation.
- **Stage 4 — AI innovation mentor:** provider gateway (deterministic local mentor + OpenAI-compatible/OpenRouter provider), 10 specialist agents, orchestrator/routing, project-aware context, conversations, project analysis, submission evaluation suggestions, token metering, per-user daily and institution monthly budgets, provider fallback. AI output is advisory only and never publishes grades.
- **Stage 5 — Supervision & Idea Chancellor portal:** scoped project access (unrelated staff receive 404), supervisor/mentor assignment management, feedback, sources, timeline, archive, calendar aggregation.
- **Stage 6 — Academic assessment engine:** versioned rubrics, configurable grade scale, supervisor/panel assessments, approval workflow, weighted grade computation from approved assessments, moderation with history, human publication, appeals, semester locking. Students see only published grades.
- **Stage 7 — Teams & research centre:** team invitations/acceptance, project discussions, direct message threads, mentorship sessions, contribution records, research library with visibility/stage restrictions, lexical search + optional Qdrant vector mirror, download permissions.
- **Stage 8 — Startup incubation:** readiness assessment, applications, supervisor recommendation, review/decision workflow, funding opportunities/applications/decisions, startup profiles, staff-verified business registration (unverified is never labelled verified), investor interests, opt-in public showcase/directory.
- **Stage 9 — Innovation Passport & showcase:** passport profiles, self-reported and staff-issued entries (verified), visibility toggles, share links, public share page, credential verification codes, PDF export (own + public according to visibility), public showcase.
- **Stage 10 — Notifications & communication:** in-app notifications, per-type preferences, muted types, email outbox (`skipped` when SMTP unset), push device registration, `GET /devices` returning `{devices, push_configured}`, calendar, DB-backed job queue with eager inline execution (`EAGER_JOBS=true`) or worker loop (`python -m app.worker`).
- **Stage 11 — Analytics & reporting:** role-scoped student/department/faculty/university analytics, `/analytics/my-summary`, CSV/XLSX/PDF exports.
- **Stage 12 — Mobile application:** Expo app covering auth/MFA, dashboard, ideas, projects + workspace tabs (overview, roadmap, assignments, AI mentor), Innovation Passport (own + staff issuance), grades, calendar, notifications/preferences/devices, offline submission queue + drafts, profile/password/MFA. Push notification handler and tap-to-route wired.
- **Stage 13 — Security, integration & production:** rate-limiting middleware (in-memory, optional Redis), security headers, upload limits/allowlist, audit trail, secrets via environment, structured error handling, Dockerfiles + Compose, CI workflow, backup/restore scripts, documentation set.
- **Post-roadmap — shared admin command centre (super admin + Idea Chancellor):** `admin:dashboard` permission and `GET /api/v1/admin/overview` (live KPI counters, nine oldest-first oversight queues with up to six items each, current term/lock state, role capability flags, recent audit activity only with `audit:view`); Overview tab in `/app/admin` shared by both roles with oversight queue cards, module quick links, platform-administration shortcuts and deep links (`?tab=`, `?status=`); admin-only tabs and endpoints keep their stricter permissions; super-admin anti-escalation guard for delegated user/role managers.

---

## Completed features (detail)

### Backend (`apps/api`)
- Routers: `auth`, `users`, `university`, `admin`, `projects`, `development`, `ai`, `assessments`, `collaboration`, `library`, `incubation`, `passport`, `notifications`, `analytics`, `public`, plus serializers and shared services (`access`, AI/orchestrator, notifications, jobs, etc.).
- Security: bcrypt with SHA-256 pre-hash, JWT HS256, rotating refresh tokens stored hashed, TOTP MFA (pure-Python HMAC), Fernet-encrypted provider keys and MFA secrets, password policy, audit logging of significant actions.
- Robustness: consistent error envelope, request IDs, pydantic validation, SQLite foreign keys enabled (`PRAGMA foreign_keys=ON`), `JSONType` (JSON/JSONB), UTC datetimes, storage abstraction (local filesystem or S3/MinIO).
- Seed CLI: `python -m app.seed --core --admin --demo` (idempotent; `--demo` refused when `APP_ENV=production`).
- OpenAPI snapshot: `docs/openapi.json` (OpenAPI 3.1.0, 178 paths, 97 schemas).

### Web (`apps/web`) — 28 application routes
- Public: `/` (landing), `/showcase`, `/login`, `/register`, `/forgot-password`, `/reset-password`, `/p/[token]` (public passport), `/verify`, `/verify/[code]`.
- App: `/app` (dashboard), `/app/ideas`, `/app/ideas/new`, `/app/ideas/[id]`, `/app/projects`, `/app/projects/[id]` (11 tabs: Overview, Roadmap, Assignments, Tasks, Mentorship, Discussion, Documents, Research, AI Mentor, Venture & Incubation, Assessment & Grades — some hidden by permission), `/app/grades`, `/app/incubation`, `/app/library`, `/app/passport`, `/app/messages`, `/app/calendar`, `/app/notifications` (inbox, preferences, devices), `/app/profile` (profile, password, MFA), `/app/analytics`.
- Admin: `/app/admin` (shared Overview command centre for `super_admin` + `idea_chancellor`, then health, settings, AI agents/providers, stage templates, audit, jobs, AI usage as permitted), `/app/admin/users` (users, roles, CSV import), `/app/admin/university` (structure + sessions/semesters), `/app/admin/curriculum` (rubrics, grade scale). Module pages accept `?tab=` deep links used by the command centre.
- Shared UI kit (`src/components/ui.tsx`), TanStack Query data layer, middleware/auth guard, permission-aware navigation. `npm run typecheck` and `npm run build` pass (Next.js 15.5.31).

### Mobile (`apps/mobile`)
- Tabs: Home, Ideas, Projects, Passport, More. Stack screens: login, idea/new, idea/[id], project/[id], notifications, offline, profile, calendar, grades.
- Auth with refresh rotation, forced MFA enrolment guard, push notification handler + deep-link mapping.
- Offline queue: per-user AsyncStorage-scoped drafts and submission queue, FIFO sync, retryable vs non-retryable failure handling, auto-sync on connectivity/foreground, manual retry/discard, unit-tested.
- Passport PDF download/share (expo-file-system + expo-sharing), document picker uploads, Expo push token registration with honest `push_configured`/EAS project-ID checks.
- Not launched on a physical device or emulator in the authoring environment; see `docs/MOBILE.md` for device smoke steps.

### Docs & operations
- `README.md`, `DEVELOPMENT_STATUS.md`
- `docs/`: `ARCHITECTURE.md`, `API_DESIGN.md`, `openapi.json`, `DATABASE.md`, `ROADMAP.md`, `SECURITY.md`, `DEPLOYMENT.md`, `USER_GUIDE.md`, `ADMIN_GUIDE.md`, `MOBILE.md`, `TESTING.md`
- `apps/web/README.md`, `apps/mobile/README.md`
- `docker-compose.yml` (postgres, redis, qdrant, minio, minio-init, api, worker, web), `apps/api/Dockerfile`, `apps/web/Dockerfile`, `.github/workflows/ci.yml`, `scripts/backup.py`, `scripts/restore.py`, `.env.example`.

---

## Outstanding features

No unimplemented in-scope feature is known. Remaining work is verification and hardening in real environments (see below), plus optional enhancements:

- Browser E2E suite (Playwright/Cypress) and mobile E2E/device tests.
- PostgreSQL-backed pytest run in CI (currently tests run on SQLite; CI only checks Postgres connectivity).
- Background sync for the mobile offline queue; secure token storage (`expo-secure-store`).
- MIME/content sniffing and antivirus scanning for uploads.
- SIS integration (flagged off; reserved configuration only).
- Job-queue row locking for multiple worker replicas.

---

## Known bugs

- None known in the automated backend suite, web typecheck/build, or mobile typecheck/unit tests as of the last run.
- No claim is made about runtime behaviour on native devices, live external services or Docker, because those could not be executed in the authoring environment.

---

## Test results

Last verified: **2026-12-28** (authoring environment: Windows, Python 3.12.10, Node 24.19.0, no Docker/PostgreSQL/Redis/Qdrant).

| Check | Command | Result |
| --- | --- | --- |
| Backend test suite | `cd apps/api && python -X utf8 -m pytest tests -q --tb=short` | **66 passed** in **511.24 s (8 min 31 s)**; 1 non-failing deprecation warning from Starlette `TestClient` |
| Alembic — fresh SQLite | `alembic upgrade head` → `alembic check` → `alembic downgrade base` | Passed: 68 tables created (67 app + `alembic_version`), no new upgrade operations, downgrade back to empty schema (only `alembic_version` remains) |
| Alembic — PostgreSQL SQL (offline) | `DATABASE_URL=postgresql+psycopg://... alembic upgrade head --sql` | Passed: 68 `CREATE TABLE`, 36 `JSONB` columns, 103 indexes generated (not executed against a live server) |
| Web typecheck | `cd apps/web && npm.cmd run typecheck` | Passed |
| Web production build | `cd apps/web && npm.cmd run build` | Passed — Next.js 15.5.31, 28 application routes + 404 compiled |
| Mobile typecheck | `cd apps/mobile && npx.cmd tsc --noEmit` | Passed |
| Mobile unit tests | `cd apps/mobile && npm.cmd test` (tsx --test) | **17 passed**, 0 failed (offline queue + drafts) |
| Backup/restore round-trip | `scripts/backup.py` → `scripts/restore.py --dry-run` → `--yes` | Passed for SQLite + local storage with temporary data (DB row and storage files restored to backup state; pre-restore safety copy created) |
| YAML parse | `docker-compose.yml`, `.github/workflows/ci.yml` | Both parse; Compose services: postgres, redis, qdrant, minio, minio-init, api, worker, web; CI jobs: backend, web, mobile |

### Backend test breakdown (66 tests)

| File | Tests | Focus |
| --- | ---: | --- |
| `test_acceptance_scenarios.py` | 15 | The 15 mandatory end-to-end acceptance scenarios |
| `test_auth_rbac.py` | 15 | Auth, refresh rotation/reuse, password change, profile update + audit, MFA, RBAC, roles/permissions, audit, university structure, CSV import |
| `test_ideas_projects.py` | 8 | Idea lifecycle/review, project creation/workspace, members/invitations, ownership, supervision, feedback, sources, timeline, archive |
| `test_development_engine.py` | 6 | 10-stage instantiation, stage lifecycle/override, milestones/tasks, submissions/versioning, stage customisation |
| `test_ai_mentorship.py` | 4 | Local mentor, agent routing, project context, advisory-only analysis, budgets/fallback |
| `test_assessments_grades.py` | 4 | Rubrics/grade scale, assessments, grade computation, approval/moderation/publication, appeals, semester lock, AI never publishes grades |
| `test_collaboration_library.py` | 4 | Discussions, messages, mentorship sessions, contributions, library search/visibility/download/RAG fallback |
| `test_incubation_passport.py` | 4 | Incubation workflow, funding, startup verification honesty/showcase, passport entries/share/verify/PDF |
| `test_notifications_analytics_admin.py` | 3 | Notifications/preferences/devices/calendar, role-scoped analytics + exports, admin settings/health/jobs/templates/audit |
| `test_admin_dashboard.py` | 3 | Shared command centre access/capability scoping, live KPI/queue transitions across the whole workflow (idea, stage, assessment, grade, appeal, incubation, funding, startup verification, at-risk project), audit visibility, admin-only denials, super-admin anti-escalation guard |

The 15 mandatory acceptance scenarios (in `apps/api/tests/test_acceptance_scenarios.py`): account security/RBAC/sessions; idea → project workspace; project-aware advisory AI mentor; supervision scope & revision cycle; ten-stage gates with override; assessment integrity & grade publication; moderation/appeals/semester lock; team collaboration/mentorship/research; library visibility/search/download; incubation readiness/recommendation/approval; funding & startup verification honesty; passport public share/verification/PDF; notifications/preferences/devices/calendar; role-scoped analytics/exports; admin configuration & audit trail.

See `docs/TESTING.md` for test setup, manual smoke checklist, CI details and unverified areas.

---

## Deployment status

- **Local development (verified path):** SQLite + local storage + eager jobs. Runs with Python 3.12 and Uvicorn; web runs with Next.js dev/production build; mobile runs with Expo (typecheck/unit tests verified, device run pending).
- **Container stack (provided, unexecuted):** `docker-compose.yml` with PostgreSQL 16, Redis 7, Qdrant, MinIO, API (runs `alembic upgrade head` then Uvicorn), worker, and web (Next.js standalone). Not built or run in the authoring environment (Docker unavailable).
- **Production readiness:** see `docs/DEPLOYMENT.md` §21 and `docs/SECURITY.md` checklist. Required before production: replace secrets, set `APP_ENV=production`, `REQUIRE_MFA_FOR_PRIVILEGED=true`, run against PostgreSQL with migrations applied, configure SMTP/push/storage/AI as needed, TLS reverse proxy, backups, monitoring.
- **CI:** GitHub Actions workflow present (backend on Python 3.12 with Postgres 16 service connectivity check + SQLite Alembic check + pytest; web typecheck/build; mobile typecheck/test); not yet executed on GitHub.

---

## Unverified / environment-dependent (honest list)

1. **Docker images and Compose stack** — never built or run (Docker not installed). Validate with `docker compose config` and `docker compose up --build` in your environment.
2. **Live PostgreSQL** — no server available. Alembic SQLite path verified; PostgreSQL SQL generated offline. Run `alembic upgrade head` against PostgreSQL 16 in staging/Compose and confirm.
3. **CI on GitHub Actions** — workflow not executed yet; first push triggers it. Confirm `npm ci` from lockfiles and all jobs pass.
4. **Redis distributed rate limiting** — fallback (in-memory) used; no live Redis test.
5. **Qdrant vector search** — fallback (DB lexical search) used; no live Qdrant test.
6. **S3/MinIO storage** — local storage verified; S3 adapter not exercised live.
7. **SMTP email** — outbox marks `skipped` when unconfigured; no live SMTP delivery test.
8. **Expo push notifications** — device registration and `push_configured` flag implemented; no live Expo push delivery (requires `PUSH_PROVIDER=expo`, EAS project ID and native build).
9. **OpenRouter/OpenAI-compatible AI provider** — deterministic local mentor fully tested; remote provider path falls back if unconfigured/failing; no live remote-key test.
10. **Native mobile runtime** — typecheck and offline-queue unit tests only; no Android/iOS device or emulator run, no document picker/share/push smoke test.
11. **Browser UI** — typecheck + production build only; no Playwright/Cypress suite; manual smoke checklist in `docs/TESTING.md`.
12. **PostgreSQL/S3 backup-restore paths** — not executed (`pg_dump`/`pg_restore` require PostgreSQL client tools). SQLite/local storage round-trip verified.
13. **Upload content scanning** — extension allowlist + size limit only; no MIME sniffing/AV scanning.

---

## Next development tasks

1. Build and run the Compose stack on a machine with Docker; apply the Alembic migration to PostgreSQL 16 and run smoke tests.
2. Push to GitHub and confirm the CI workflow turns green (fix any Linux/lockfile/Alembic issues if reported).
3. Run the mobile app on Android/iOS (Expo dev build for push) through the smoke steps in `docs/MOBILE.md`; add E2E tests and secure token storage.
4. Add a PostgreSQL-backed test job (or matrix) to CI and a browser E2E suite for critical flows.
5. Harden production deployment: secrets management, TLS/reverse proxy, SMTP/Expo/Qdrant/S3 configuration, monitoring/alerting, off-host backups and restore drills.
6. Optional enhancements: background sync, upload malware scanning, job-queue locking, SIS integration, richer analytics.

---

## Change log

- **2026-12-28:** Completed documentation set (`ADMIN_GUIDE`, `MOBILE`, `TESTING`, refreshed `README` and status docs), mobile parity screens (notifications, profile/MFA, calendar, grades, offline manager), web notifications device handling fix, Alembic migration verification, backup/restore round-trip verification, CI Alembic step, final test runs.
- **2026-12-28 (later):** Documented host-port overrides (`API_PORT`, `WEB_PORT`, `REDIS_PORT`, `POSTGRES_PORT`, `QDRANT_HTTP_PORT`, `MINIO_API_PORT`, `MINIO_CONSOLE_PORT`) and the matching `NEXT_PUBLIC_API_URL` / `CORS_ORIGINS` / `WEB_URL` settings for machines where ports 3000, 8000 or 6379 are already occupied (root README, `docs/DEPLOYMENT.md` §6.2, `.env.example`, `apps/web/README.md`). No application code changed.
- **2026-12-28 (later):** Added the shared admin/Idea Chancellor command centre: `admin:dashboard` permission (46 total; `idea_chancellor` + `super_admin`), `GET /api/v1/admin/overview` (live KPIs, nine oversight queues, current term/lock state, capability flags, audit-gated recent activity), Overview tab in `/app/admin` with role-aware KPI cards, queue cards with deep links, module and platform-administration grids and recent activity; `?tab=` deep-link support on admin, grades, incubation, analytics, passport, university and curriculum pages; super-admin anti-escalation guard on user/role administration; 3 new tests (`test_admin_dashboard.py`, 66 total); docs and `docs/openapi.json` (178 paths) refreshed. Local headless-Chrome smoke check passed for both super admin and Idea Chancellor; web typecheck/build, mobile typecheck/17 tests passed.
