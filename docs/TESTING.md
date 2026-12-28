# Testing Guide

This document describes how the AUST Innovation & Startup Development Ecosystem is verified: what the automated suites cover, how to run them, what CI does, and what still requires manual or environment-specific testing.

---

## 1. Quick commands

Run from the repository root unless noted.

```powershell
# Backend (from apps/api). ~9 minutes on the authoring Windows machine.
cd apps/api
python -X utf8 -m pytest tests -q --tb=short

# Web (from apps/web)
cd apps/web
npm.cmd run typecheck
npm.cmd run build

# Mobile (from apps/mobile)
cd apps/mobile
npx.cmd tsc --noEmit
npm.cmd test
```

### Last verified results (authoring environment)

| Check | Result |
| --- | --- |
| Backend pytest | **66 passed** (15 acceptance scenarios + 51 focused tests), see `DEVELOPMENT_STATUS.md` for timestamp/details |
| Web TypeScript | `tsc --noEmit` — passed |
| Web production build | `next build` — passed (Next.js 15.5.31, all routes compiled) |
| Mobile TypeScript | `tsc --noEmit` — passed |
| Mobile unit tests | `tsx --test` — **17 passed** (offline submission queue/drafts) |
| Alembic | Fresh SQLite `upgrade head` + `alembic check` clean; offline PostgreSQL SQL generated (68 tables) — no live PostgreSQL run here |
| Backup/restore scripts | SQLite + local storage round-trip exercised; PostgreSQL/S3 paths not executed |

> The authoring environment had no Docker, PostgreSQL, Redis, Qdrant, S3/MinIO, SMTP, push provider or remote AI credentials. Those integrations are implemented with fallbacks and covered by unit/service tests with fakes where applicable, but not against live services. See §6.

---

## 2. Backend test suite (`apps/api/tests`)

The suite uses pytest and FastAPI's `TestClient` against a **fully seeded, isolated SQLite copy per test**.

How isolation works (`tests/conftest.py`):

- Environment overrides are applied before importing app settings: `APP_ENV=test`, `BCRYPT_ROUNDS=4` (fast hashing), `RATE_LIMIT_ENABLED=false`, `EAGER_JOBS=true`, `AI_DEFAULT_PROVIDER=local`, empty SMTP/Redis/Qdrant/OpenRouter, `PUSH_PROVIDER=none`, deterministic `SECRET_KEY`, test admin credentials.
- A session fixture builds `var/test_template.db` once using the real ORM metadata and real `seed_core`, `seed_admin`, `seed_demo`.
- Every test receives its own copy (`var/test_work_<id>.db`), rebuilds the SQLAlchemy engine/settings caches and deletes the copy afterwards. Tests do not touch the developer's `var/aust_dev.db`.
- The `api` fixture signs in all demo roles (`student`, `student2`, `supervisor`, `mentor`, `panel`, `faculty`, `chancellor`, `management`) plus the test admin, returning an `Api` helper with per-role tokens.
- No live network or external service is required. Bcrypt is real (at low rounds); TOTP uses the real implementation with a helper that computes the current code.

### Test files and counts (66 tests)

| File | Tests | Focus |
| --- | ---: | --- |
| `test_acceptance_scenarios.py` | 15 | End-to-end business acceptance scenarios (see §3) |
| `test_auth_rbac.py` | 15 | Health/config, auth/token lifecycle, refresh rotation/reuse, password change, profile update + audit, MFA setup/enable/verify, RBAC denials, role/permission catalogue, admin audit, university structure and user imports |
| `test_ideas_projects.py` | 8 | Idea lifecycle, review decisions, project creation/workspace, members/invitations, ownership, supervisors/mentors, feedback, sources, timeline, archive |
| `test_development_engine.py` | 6 | 10-stage instantiation, stage submit/approve/revision, supervisor override, milestone/task lifecycle, submissions/versioning/review, stage customization |
| `test_ai_mentorship.py` | 4 | Local deterministic mentor, agent routing, project-aware context, conversations, advisory-only analysis, usage/budget metering and provider fallback |
| `test_assessments_grades.py` | 4 | Rubrics/grade scale, assessments, grade computation from approved assessments, approval/moderation/publication, appeals, semester locking, AI never publishes grades |
| `test_collaboration_library.py` | 4 | Discussions, direct message threads, mentorship sessions, contributions, library resources/search/visibility/download/RAG fallback |
| `test_incubation_passport.py` | 4 | Incubation readiness/recommendation/decision, funding opportunities/applications, startup verification and showcase honesty, passport entries/share/verify/PDF |
| `test_notifications_analytics_admin.py` | 3 | Notifications/preferences/devices/calendar, role-scoped analytics with CSV/XLSX/PDF exports, admin settings/health/jobs/templates/audit |
| `test_admin_dashboard.py` | 3 | Shared admin/Idea Chancellor command centre (`GET /admin/overview`): access and capability scoping, KPI/queue transitions across the full workflow (ideas, stages, assessments, grades, appeals, incubation, funding, startups, at-risk projects), audit visibility, admin-only endpoint denials, and the super-admin anti-escalation guard |

### The 15 mandatory acceptance scenarios

`tests/test_acceptance_scenarios.py` contains one end-to-end test per scenario:

1. **Account security, RBAC and sessions** — registration/login, token refresh rotation and reuse detection, MFA setup/challenge/verify, forbidden access to privileged endpoints.
2. **Idea registration creates project workspace** — draft, submit, approved review, project code/ownership/stages, AI assessment job, audit trail; public/visibility confidentiality rules.
3. **AI mentor is project-aware and advisory only** — conversation context, specialist agent routing, citations, usage accounting, advisory disclaimer, no official grade creation.
4. **Supervision scope and revision cycle** — supervisors see assigned projects only; unrelated staff get 404; feedback and revision requests/approval.
5. **Stage gates, revision and full ten-stage journey** — full 1→10 progression with required milestone/assignment gates, requests for revision, approve/override with audit; project completion and passport entry.
6. **Academic assessment integrity and grade publication** — rubrics, supervisor and panel assessments, AI suggestion is not official, grade computed from approved assessments only, human approval/publication, student sees only published grades.
7. **Moderation, appeals and semester lock** — moderation adjusts with reason/history, appeals workflow and resolution, semester locking blocks mutations, grade visibility rules.
8. **Team collaboration, mentorship and research** — invitations/acceptance, discussions, secure messaging, mentorship sessions, contributions, research sources.
9. **Research library visibility, search and download** — role/stage-restricted library resources, hybrid/lexical search, permission-aware download, publication management.
10. **Incubation readiness, recommendation and approval** — readiness assessment, supervisor recommendation, reviewer/chancellor/management decisions, audit trail, status transitions.
11. **Funding and startup verification honesty** — funding opportunities/applications/decisions; startup profile and business registration are **not** shown as verified until a staff member verifies evidence; public showcase only opt-in profiles.
12. **Innovation Passport public share, verification and PDF** — entries (self and staff-issued), visibility controls, share-link page, credential verification code, PDF export with auth/public rules.
13. **Notifications, preferences, devices and calendar** — event notifications, read/read-all, per-type preferences, push device register/list/delete, aggregated calendar.
14. **Role-scoped analytics and report exports** — student/department/faculty/university scope enforcement, overview/department analytics, CSV/XLSX/PDF export bytes, forbidden for unauthorised roles.
15. **Admin configuration and audit trail** — users/roles, university structure, settings, stage templates, AI config (secrets never returned), audit log coverage, health/jobs.

---

## 3. Web verification (`apps/web`)

- **Typecheck:** `npm.cmd run typecheck` (strict TypeScript, `tsc --noEmit`).
- **Production build:** `npm.cmd run build` compiles all App Router pages and validates server/client boundaries (Next.js rejects invalid page exports, e.g. a component exported from `page.tsx`).
- There is no browser E2E framework (Playwright/Cypress) configured. UI flows are verified by typecheck/build and the documented manual smoke checklist (§5).

The web app depends on the same API tests for business logic; it does not mock API data in production. Client-side permission checks only control what is shown.

---

## 4. Mobile verification (`apps/mobile`)

- **Typecheck:** `npx.cmd tsc --noEmit` (strict TypeScript).
- **Unit tests:** `npm.cmd test` → `tsx --test src/lib/offlineQueue.test.ts` — 17 tests covering queue creation/dedup, FIFO sync, retryable vs non-retryable failures, thrown network errors, mixed runs, progress callbacks, queue mutations/clear, summary/next item, corrupt-state recovery, payload normalization/validation, drafts persistence/conversion.
- **Not automated here:** native UI rendering, navigation, document picker, file sharing/download, push token registration, network-state transitions. These require an emulator or device and are listed in the smoke checklist and `docs/MOBILE.md`.

---

## 5. CI (`.github/workflows/ci.yml`)

Three jobs run on push to `main`/`master`/`develop`, pull requests and manual dispatch:

1. **Backend (Python 3.12):** installs `apps/api/requirements.txt`, verifies connectivity to a PostgreSQL 16 service container (proves the driver/network setup), runs `alembic upgrade head` and `alembic check` against a fresh SQLite file, then runs `python -m pytest tests -q`. The test suite itself still uses isolated SQLite copies (per `conftest.py`); PostgreSQL-backed test coverage is not yet wired in.
2. **Web (Node 22):** `npm ci`, `npm run typecheck`, `npm run build`.
3. **Mobile (Node 22):** `npm ci`, `npx tsc --noEmit`, `npm test`.

CI YAML is committed but **was not executed on GitHub Actions from the authoring environment** (no remote push had been performed while developing). The workflow triggers on push, so it will run once the repository is pushed; review the first run in the Actions tab.

---

## 6. Migrations, seed and acceptance checks

### Alembic

From `apps/api`:

```powershell
# Fresh SQLite migration + drift check
$env:DATABASE_URL = "sqlite:///./var/verify_migration.db"
alembic upgrade head
alembic check
alembic downgrade base

# Offline PostgreSQL SQL (no database server needed; env.py reads DATABASE_URL)
$env:DATABASE_URL = "postgresql+psycopg://u:p@localhost/db"
python -X utf8 -c "from alembic.config import Config; from alembic import command; command.upgrade(Config('alembic.ini'),'head',sql=True)""
```

Verified in the authoring environment:

- `alembic upgrade head` on a fresh SQLite file creates all 67 tables; `alembic check` reports no new upgrade operations; `alembic downgrade base` drops them.
- Offline PostgreSQL SQL for the initial revision `652c86b1df2c` emits 68 `CREATE TABLE` statements (including `alembic_version`) and 36 `JSONB` columns.
- A live PostgreSQL upgrade/downgrade has **not** been executed; run it in staging/CI before production.

### Backup/restore scripts

SQLite + local-storage backup/restore round-trip (including dry-run, pre-restore safety copies, `.env` parsing and failure paths) was exercised with temporary data. PostgreSQL (`pg_dump`/`pg_restore`) and S3 handling were not executed. See `docs/DEPLOYMENT.md` §16.

---

## 7. Manual smoke checklist

Run after deployment or significant changes (use demo data locally; never in production):

1. **Health:** `GET /health` returns `{status:"ok"}`, `GET /health/ready` returns 200 with database/storage checks.
2. **Auth:** register a new student (if enabled) with a valid programme; verify weak/common passwords are rejected; sign in; refresh rotates tokens; reuse of old refresh token fails; logout revokes.
3. **MFA:** Profile → set up authenticator → enable with 6-digit code → sign out → sign in with password + code. With `REQUIRE_MFA_FOR_PRIVILEGED=true`, an unenrolled privileged account is forced through enrolment.
4. **RBAC:** sign in as student; confirm admin/others' project pages are unavailable (`404`/`403`); confirm student cannot open `/app/admin` tabs or call admin endpoints.
5. **Idea → project:** submit an idea; reviewer requests changes, student edits/resubmits, reviewer approves; project workspace opens with stages/milestones/assignments and project code.
6. **Development loop:** student submits milestone/assignment (with document); supervisor requests revision, student resubmits, supervisor approves; stage submit/approve; optional force override requires reason and is audited.
7. **AI:** open AI Mentor, send a message, confirm citations/advisory disclaimer and usage record; confirm no official grade/AI-published result appears anywhere.
8. **Assessment:** create/activate rubric; supervisor submits assessment; panel/second assessor as configured; approve assessment; compute grade; publish; student sees grade only after publication; appeal flow; moderation history; lock semester blocks changes.
9. **Team/collab:** invite second student to project, accept, post discussion, message thread, mentorship session visible on calendar.
10. **Library:** publish a resource for a role/stage, search as allowed vs restricted user, download.
11. **Incubation/funding:** submit incubation application, readiness, recommendation, decision; create funding opportunity/apply/decide; create startup profile, verify registration with evidence (unverified is never labelled verified); public showcase only opt-in.
12. **Passport:** add self entry, toggle visibility, open share link in incognito, verify credential code page, download PDF; staff-issued entry requires `passport:issue`; confidential projects do not leak into public passport/showcase.
13. **Notifications/calendar/devices:** trigger an event (idea review/grade publication); inbox unread/read/read-all; preferences and muted types; register/delete a device (push delivery only if `PUSH_PROVIDER=expo` and native build); calendar lists deadlines.
14. **Analytics/admin:** role-scoped analytics; export CSV/XLSX/PDF; shared command centre at `/app/admin` as super admin (KPIs, all queues, platform tabs, recent activity) and as Idea Chancellor (KPIs, oversight queues, module links; admin-only tabs show `403` via API and are hidden; no audit activity); open a queue item to confirm the module deep link; admin settings/audit/jobs/health; CSV user import; secret values (AI keys/password hashes) never appear in responses.
15. **Mobile:** run the smoke steps in `docs/MOBILE.md`: login, MFA, idea, project tabs, offline queue sync, passport PDF/share, notifications.
16. **Backup/restore:** run `scripts/backup.py` against a test SQLite DB/storage, then `scripts/restore.py --dry-run` and `--yes` against a scratch target; verify data.

---

## 8. What remains unverified / not covered by automated tests

- **Live PostgreSQL:** migrations only verified via offline SQL and SQLite; no PostgreSQL-backed pytest job in CI (the Postgres service is only connectivity-checked).
- **Docker / Compose:** `apps/api/Dockerfile`, `apps/web/Dockerfile`, and `docker-compose.yml` were reviewed but not built/run (Docker unavailable). Validate with `docker compose config` and build in your environment.
- **External services:** SMTP delivery, Expo push delivery, Redis distributed rate limiting, Qdrant vector search, S3/MinIO storage and OpenRouter/OpenAI-compatible calls were not exercised against live instances. In-process fakes/local fallbacks and graceful degradation paths are covered.
- **Browser/mobile E2E:** no Playwright/Cypress/Detox suite; UI is covered by typecheck/build and manual smoke checks.
- **Backup scripts:** PostgreSQL/S3 restore paths untested locally.
- **Security scanning:** no SAST/dependency-audit gate in CI; `npm audit` reports transitive vulnerabilities (notably in the Expo toolchain) that should be triaged before production. Upload MIME/malware scanning is not implemented.
- **CI:** workflow has not yet run remotely; confirm `npm ci` from lockfiles on Linux and the Alembic step pass on the first GitHub Actions run.
