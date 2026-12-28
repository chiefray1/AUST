# Implementation Roadmap (Stages 0–13)

Each stage produces working, tested software. Status is tracked in `DEVELOPMENT_STATUS.md`.

| Stage | Scope | Key deliverables | Acceptance |
|---|---|---|---|
| 0 | Architecture & foundation | docs, repo layout, env config, DB conventions, Docker/CI scaffolding | architecture, DB and API designs committed; tooling verified |
| 1 | Auth & university administration | JWT + refresh rotation, MFA, RBAC, faculties/departments/programmes/sessions/semesters, users, CSV import, settings, audit | admin can configure org and onboard students/staff; login/permission tests |
| 2 | Student portal & idea registration | ideas CRUD + submit, categories, project workspace creation, code generation, ownership, supervisor auto-assignment, document upload | student registers idea → project + workspace + documents exist |
| 3 | Innovation development engine | 10-stage templates, roadmap instantiation, assignments, milestones, tasks, submissions/versions, reviews, stage submit/approve/revision, customization | full stage lifecycle with supervisor approval gates |
| 4 | AI innovation mentor | provider gateway, 10 agents, orchestrator, context builder, project memory, RAG, usage metering, local deterministic mentor, idea analysis job, roadmap enrichment | AI evaluates idea, generates guidance/roadmap tasks, chat works with and without external key |
| 5 | Supervision & Idea Chancellor portal | role dashboards data, assignments (supervisors/mentors), intervention tools, calendar, feedback | chancellor overview + intervention actions audited; supervisors see only assigned projects |
| 6 | Academic assessment engine | rubrics, AI suggestion, supervisor/panel assessments, grade computation, moderation, appeals, publication, grade scale, semester locking | grades computed from approved assessments, approved and published only by authorized humans |
| 7 | Teams & research centre | invitations, team roles, discussion, contribution records, secure threads, mentorship sessions, library with RAG search | interdisciplinary team collaboration + searchable library |
| 8 | Startup incubation | applications, readiness, recommendation, decisions, funding opportunities/applications, startup profiles with verification, investor interests, public directory | project recommended → approved → incubating; unverified registration never claimed |
| 9 | Innovation Passport & showcase | passport, entries, verification codes, share links, visibility, PDF export, public showcase | verifiable passport + public share page + PDF |
| 10 | Notifications & communication | in-app, email outbox, push devices, preferences, job queue, event hooks | notifications emitted on every listed event |
| 11 | Analytics & reporting | university/department/session/supervisor analytics, CSV/XLSX/PDF exports | role-scoped dashboards and exports |
| 12 | Mobile applications | Expo app: auth, dashboard, ideas, workspace, AI mentor, submissions with offline drafts/queue, notifications, passport, supervisor review | typechecked mobile app sharing the same API; offline queue tested |
| 13 | Security, integration & production | security hardening, rate limits, backups, Docker, CI, docs, final verification | full test suite green, production deployment guide |

## Stage gates

A stage is complete only when: backend logic + DB migration + permission checks + tests
pass, relevant web UI exists, mobile parity is delivered where applicable, docs updated,
and no critical bug is open.
