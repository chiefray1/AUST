# AUST Innovation & Startup Development Ecosystem — Architecture

**Institution:** African University of Science and Technology (AUST)
**Status:** Implemented baseline (living document; see `DEVELOPMENT_STATUS.md` for verified delivery state)

## 1. Purpose

A single institutional platform that takes a student from idea conception through ten
validated development stages to launch and growth, while embedding continuous academic
supervision and assessment. It is not a student portal or a prototype: one backend, one
database, three clients (web, Android, iOS).

## 2. Architectural principles

1. **Modular monolith first.** One deployable FastAPI application organised by business
   domain, plus a separate worker process that is independently scalable. No premature
   microservices.
2. **One source of truth.** All clients call the same versioned REST API (`/api/v1`) and
   share authentication, permissions, records, notifications and AI capabilities. Web and
   mobile never keep separate databases.
3. **Database-driven configuration.** Faculties, departments, programmes, sessions,
   semesters, development-stage templates, rubrics, grade scales, AI agents and AI
   providers are data, not code.
4. **Enforce authorization on the server.** Every project-scoped record is checked against
   the caller's role, permissions and relationship to the project. UI hiding is never the
   control.
5. **Humans own academic decisions.** AI produces provisional suggestions only. Grades are
   computed from human-approved assessments and must be explicitly approved and published.
6. **Honest integrations.** External systems (SIS, SMTP, push, AI, Qdrant, S3) are
   configurable adapters. When credentials are absent the platform degrades to a labelled
   local mode and records that delivery was skipped — it never pretends to have sent,
   synced or published anything.
7. **Progressive portability.** Production targets PostgreSQL, Redis, Qdrant and
   S3-compatible storage. The same code runs in development and CI with SQLite, local
   filesystem and in-process jobs so every feature can be tested without external services.
8. **Auditability.** Significant actions (submissions, reviews, approvals, grade changes,
   assignments, AI configuration, exports) write to an append-only audit log.

## 3. System context

```
                    ┌──────────────────────────────┐
                    │   AUST Web (Next.js, TS)     │
                    │  students · supervisors ·    │
                    │  chancellor · management ·   │
                    │  admin · panel · mentors     │
                    └──────────────┬───────────────┘
                                   │ HTTPS / REST (JSON, JWT)
┌──────────────────────────────┐   │   ┌───────────────────────────────────┐
│  AUST Mobile (Expo RN, TS)   │───┼──▶│  FastAPI Backend  (/api/v1)       │
│  Android + iOS, offline      │   │   │  ┌─────────────────────────────┐  │
│  drafts + queued submissions │   │   │  │ Auth · RBAC · University    │  │
└──────────────────────────────┘   │   │  │ Ideas/Projects · Stages     │  │
                                   │   │  │ AI Mentor · Assessment      │  │
                                   │   │  │ Teams · Library · Incubation│  │
                                   │   │  │ Passport · Comms · Analytics│  │
                                   │   │  └─────────────────────────────┘  │
                                   │   └───┬──────────┬─────────┬──────────┘
                                   │       │          │         │
                                   ▼       ▼          ▼         ▼
              ┌──────────────┐  ┌────────────┐ ┌──────────┐ ┌──────────────┐
              │  PostgreSQL  │  │  Worker    │ │  Redis   │ │ S3 / MinIO   │
              │  (system of  │  │ (jobs: AI, │ │ (cache,  │ │ (documents,  │
              │   record)    │  │  email,    │ │  queues, │ │  exports,    │
              └──────────────┘  │  push,     │ │  limits) │ │  templates)  │
                                │  indexing) │ └──────────┘ └──────────────┘
                                └─────┬──────┘
                                      │
                          ┌───────────┴────────────┐
                          ▼                        ▼
                 ┌──────────────────┐     ┌──────────────────┐
                 │ OpenRouter-      │     │ Qdrant (optional │
                 │ compatible AI    │     │ vector store;    │
                 │ gateway          │     │ DB fallback)     │
                 └──────────────────┘     └──────────────────┘
```

## 4. Repository layout

```
AUST/
├── apps/
│   ├── api/          FastAPI modular monolith, Alembic migrations, seed, tests
│   ├── web/          Next.js (App Router) + TypeScript + Tailwind + shadcn-style UI
│   └── mobile/       Expo / React Native + TypeScript (Android + iOS)
├── infra/
│   ├── docker/       Dockerfiles, nginx config
│   ├── docker-compose.yml        local full stack (Postgres, Redis, Qdrant, MinIO, api, worker, web)
│   ├── docker-compose.prod.yml   production template
│   ├── backup.py / restore notes
│   └── init-db.sql
├── docs/             architecture, database, API design, security, deployment, guides
├── .github/workflows CI pipeline
├── DEVELOPMENT_STATUS.md
└── .env.example
```

## 5. Backend domains (`apps/api/app`)

| Layer | Responsibility |
|---|---|
| `core/` | settings, database session, JWT/password/MFA/encryption, RBAC dependencies, rate limiting, storage adapters, job dispatch, audit helper, error envelope |
| `models/` | SQLAlchemy 2.0 ORM, grouped by domain |
| `schemas/` | Pydantic v2 request/response contracts |
| `api/` | Versioned routers, one per domain; thin — they validate, authorize, delegate |
| `services/` | Project lifecycle, stage engine, AI gateway/agents/RAG, assessment engine, passport, notifications, analytics, exports, incubation |
| `worker.py` | Long-running job consumer (DB-backed queue, optional Redis wake-ups) |
| `seed.py` | Idempotent reference data + optional development dataset |

### Domain modules

- **auth / users / university** — accounts, JWT access + rotating refresh tokens, TOTP MFA,
  roles→permissions, faculties → departments → programmes → sessions → semesters,
  student/staff profiles, CSV import.
- **projects** — ideas, project workspaces, categories, members, ownership/IP records,
  supervisor and mentor assignments, visibility and confidentiality.
- **development** — ten-stage engine, configurable stage templates, assignments,
  milestones, tasks, submissions (versioned), feedback, research sources, timeline.
- **ai** — provider gateway (OpenRouter-compatible + local deterministic mentor), ten
  specialist agents + orchestrator, project memory, RAG over project knowledge and the
  library, usage metering and budgets, evaluation logging.
- **assessment** — rubrics, AI-assisted suggestions, supervisor/panel assessments, grade
  computation, moderation, appeals, publication, grade scale, session locking.
- **collaboration** — team invitations, project discussions, direct message threads,
  mentorship sessions, contribution records.
- **library** — research/knowledge centre with role/stage visibility and semantic search.
- **incubation** — applications, readiness scoring, recommendations, funding
  opportunities and applications, startup profiles (verification-gated claims), investor
  interests.
- **passport** — student-controlled innovation passport, verified entries, share tokens,
  public verification codes, PDF export.
- **notifications / comms** — in-app notifications, preferences, email outbox, push
  tokens, job queue.
- **analytics** — university, faculty/department, session and supervisor metrics; CSV,
  XLSX and PDF exports.

## 6. Ten-stage innovation development framework

Stages are seeded templates (configurable, per-project customizable) stored in the
database:

1. Idea Conception & Registration
2. Idea Validation
3. Research & Market Analysis
4. Business Model Development (or impact & sustainability model)
5. Product Design & Technical Planning
6. Prototype & MVP Development
7. Testing & Evaluation
8. Startup Formation & Business Readiness
9. Market Entry & Launch
10. Growth & Investment Readiness

Each `ProjectStage` carries learning objectives, completion criteria, custom requirements
and status (`locked → active → submitted → revision_requested → approved`). Unlocking a
stage instantiates its assignments (with criterion keys, required documents, due dates)
and milestones from the template. Progression is **never** automatic: a student/team
submits the stage only when every required assignment has an active submission and every
milestone has been submitted; a supervisor or the Idea Chancellor approves (optionally
overriding pending milestones with the explicit elevated permission, reason and audit
entry). Approval unlocks the next stage; stage 10 approval completes the project.

## 7. AI mentorship architecture

```
Student message ─▶ Orchestrator ─▶ agent routing (intent + stage + keyword scoring)
                       │
                       ├─▶ Context builder (project, stage, feedback, submissions,
                       │      milestones, tasks, memory, RAG knowledge + library hits)
                       ├─▶ Usage/budget guard (per-user daily + per-provider budget)
                       ├─▶ Provider gateway  ──▶ OpenRouter-compatible endpoint
                       │                      └─▶ local deterministic mentor (always available)
                       ├─▶ Persist message pair + usage record + citations
                       └─▶ Integrity flags ─▶ notify supervisor for human review only
```

- **Agents:** Idea Analyst, Research Assistant, Market Research, Business Strategy,
  Product Development, Technical Mentor, Financial Planning, Marketing Strategist,
  Startup Development, Academic Learning. Prompts and routing metadata live in the
  `ai_agents` table and are editable by administrators.
- **Orchestrator:** selects a specialist using stage affinity + keyword scoring (and
  optional model-based routing when a remote provider is active), builds a strictly
  project-scoped context, annotates guidance with facts vs assumptions, and never writes
  grades or overrides supervisors.
- **Local deterministic mentor:** guarantees the platform is usable without an API key. It
  produces structured, stage-aware guidance and clearly identifies itself as local
  (non-LLM) output.
- **Project memory:** `ProjectKnowledge` chunks (idea, submissions, feedback, documents,
  notes) embedded with a local hashing embedder or provider embeddings; stored in
  PostgreSQL/SQLite JSON and, when `QDRANT_URL` is configured, mirrored to Qdrant.
- **Usage control:** every call writes `AIUsageRecord`; limits from system settings and
  provider configuration are enforced before dispatch.
- **Confidentiality:** context assembly is scoped by project access; the library retrieval
  filters by role and stage; external providers receive only the minimum authorized text;
  no external model training is performed or configured.

## 8. Assessment model

- Rubric criteria are weighted percentages with stable keys (`originality`, `research`,
  `business_model`, `product_design`, `prototype`, `testing`, `progress`,
  `presentation`). Seed rubric: 10/15/10/20/15/10/10/10 = 100.
- Three layers: **AI suggestion** (`ai_suggested`, never official), **supervisor/panel
  assessment** (`submitted → approved | rejected`), **grade computation** per student.
- `Grade`: weighted score across each student's approved criterion assessments (progress
  can be auto-suggested from milestone/assignment completion). Lifecycle:
  `draft → approved → published → locked` with `appealed` as an overlay. Publication
  requires `assessments:publish`; AI cannot approve or publish. Moderation records prior
  score, new score and reason. Appeals and reassessment are persisted.
- Team projects produce individual `Grade` rows per active member; moderation per member
  supports individual contribution adjustments.
- Semesters can be locked by administrators, blocking further grade/assessment changes.

## 9. Security architecture

- Argon2-grade hashing via bcrypt (cost 12) with SHA-256 pre-hash for long passwords.
- Short-lived JWT access tokens (HS256, configurable secret) + opaque rotating refresh
  tokens stored hashed, revocable per session.
- TOTP MFA for privileged roles (setup/enable/verify/disable; configurable enforcement).
- Permission-based RBAC with project-scoped relationship checks
  (`owner/member/supervisor/mentor/panel/faculty/chancellor`).
- Rate limiting (in-process or Redis sliding window) especially on auth/AI/upload routes.
- Upload validation (extension allowlist, MIME check, size cap, randomised keys,
  checksum) and authorised download streaming (no public buckets).
- Fernet encryption for stored provider keys and MFA secrets derived from `SECRET_KEY`.
- Security headers, strict CORS configuration, password reset tokens hashed with expiry.
- Audit logging of privileged and academically significant actions.
- Data-protection posture aligned with the Nigeria Data Protection Act 2023 (lawful
  basis, minimisation, retention settings, consent/visibility controls, export &
  deletion workflows documented in `docs/SECURITY.md`).

## 10. Deployment topology

| Environment | Database | Cache/queue | Vectors | Files | Jobs |
|---|---|---|---|---|---|
| Local dev / CI | SQLite (default) or Postgres via Docker | optional Redis | DB JSON | local `./var/storage` | in-process/eager or `python -m app.worker` |
| Production | PostgreSQL 16 (managed) | Redis 7 | Qdrant | S3/MinIO | worker containers (N replicas) |

Containers: `api`, `worker`, `web`, plus `postgres`, `redis`, `qdrant`, `minio` (and
`nginx` TLS terminator). CI runs backend tests (SQLite + optional Postgres service),
web build/lint, and mobile typecheck.
