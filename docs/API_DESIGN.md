# API Design

- Base path: `/api/v1` — OpenAPI 3.1 is served at `/docs` (Swagger UI), `/redoc`, and
  `/api/v1/openapi.json`; a snapshot is committed to [`docs/openapi.json`](openapi.json)
  (last regenerated for this delivery, including `PATCH /auth/me`).
- Auth: `Authorization: Bearer <access_token>`. Access tokens are short-lived JWTs;
  refresh tokens rotate on every `POST /auth/refresh` and are stored hashed.
- Errors: consistent envelope `{ "detail": { "code": "...", "message": "...", "fields"?: [...] } }`
  (FastAPI validation errors keep their standard `detail` list).
- Pagination: `?page=1&page_size=20` returns `{ items, total, page, page_size, pages }`.
- All timestamps ISO-8601 UTC. All IDs UUID strings unless noted.

## Authentication (`/auth`)
| Method | Path | Notes |
|---|---|---|
| POST | `/auth/register` | Student self-registration (toggle `auth.allow_student_self_registration`); requires active programme |
| POST | `/auth/login` | Returns tokens or `{mfa_required, mfa_token}` |
| POST | `/auth/mfa/verify` | Exchange pending MFA token + TOTP code for tokens |
| POST | `/auth/refresh` | Rotate refresh token |
| POST | `/auth/logout` | Revoke refresh token |
| GET | `/auth/me` | User, roles, permissions, student/staff profile |
| PATCH | `/auth/me` | Update own `full_name` and/or `phone` (trimmed; empty phone clears; audited) |
| POST | `/auth/change-password` | Verify current password, enforce strength policy, revoke all refresh tokens, audit |
| POST | `/auth/mfa/setup` → `/auth/mfa/enable` → `/auth/mfa/disable` | TOTP enrolment for the signed-in user (`disable` requires password + code and is refused for MFA-required roles) |
| POST | `/auth/forgot-password`, `/auth/reset-password` | Hashed single-use tokens; email via configured provider |

## Users & administration (`/users`, `/roles`, `/admin`)
- `GET/POST /users`, `GET/PATCH/DELETE /users/{id}`, `POST /users/{id}/roles`,
  `POST /users/{id}/reset-password` — `users:manage`.
- `GET /users/import/template`, `POST /users/import` — CSV import of students or staff
  into any department/programme (`users:manage`).
- `GET /roles`, `GET /permissions` — `users:manage` or authenticated for role list.
- `GET /directory/users?role=&q=&limit=` — staff-only lightweight directory for assignment
  and passport pickers (`users:manage`, `projects:review`, `projects:manage_assignments`,
  `passport:issue`, `incubation:review`).
- `GET /admin/overview` — shared command centre for `super_admin` and `idea_chancellor`
  (`admin:dashboard`): live KPI counters, nine oversight queues (ideas, stages,
  assessments, grades, appeals, incubation, funding, startups, at-risk projects) with up
  to six items each, current term/lock state, capability flags and recent audit activity
  (only when the caller holds `audit:view`, otherwise `[]`).
- `GET/PUT /admin/settings` — platform settings (`settings:manage`); public subset via
  `GET /public/config`.
- `GET/PUT /admin/ai-providers`, `GET/POST/PATCH /admin/ai-agents` — AI configuration;
  provider API keys are encrypted at rest and never returned.
- `GET /admin/audit-logs` — filtered append-only audit trail (`audit:view`).
- `GET /admin/health`, `GET /admin/ai-usage/summary` — system health and AI cost metering.

## University structure (`/university`)
- CRUD `/faculties`, `/departments`, `/programmes`, `/sessions`, `/semesters`
  (`org:manage`; read access for authenticated staff).
- `POST /university/sessions/{id}/activate` — set current session.
- `POST /university/semesters/{id}/lock` and `/unlock` — academic locking.
- `GET /university/tree` — nested faculties → departments → programmes.

## Ideas & projects (`/ideas`, `/projects`)
- `POST /ideas` (draft), `GET /ideas/mine`, `GET/PATCH /ideas/{id}`,
  `POST /ideas/{id}/submit` (creates project workspace, code, stages, ownership,
  supervisor auto-assignment, AI evaluation job), `POST /ideas/{id}/review`.
- `GET /projects` — role-scoped list with filters (`status`, `department_id`,
  `stage`, `incubation_status`, `q`).
- `GET /projects/{id}` — access-checked workspace summary.
- `PATCH /projects/{id}`, `POST /projects/{id}/archive`.
- Supervisors: `GET/POST /projects/{id}/supervisors`, `DELETE /projects/{id}/supervisors/{assignment_id}`.
- Mentors: `GET/POST /projects/{id}/mentors`, `DELETE /projects/{id}/mentors/{assignment_id}`.
- Members: `GET /projects/{id}/members`, `POST /projects/{id}/members/invitations`,
  `GET /invitations/mine`, `POST /invitations/{token}/accept`, `POST /invitations/{token}/decline`,
  `DELETE /projects/{id}/members/{user_id}`.
- Ownership/IP: `GET/PUT /projects/{id}/ownership`.
- Timeline: `GET /projects/{id}/timeline`.
- Feedback: `GET/POST /projects/{id}/feedback`.
- Research sources: `GET/POST /projects/{id}/sources`, `PATCH/DELETE /sources/{id}`.

## Development engine (`/projects/{id}/...`)
- `GET /projects/{id}/stages`, `POST /projects/{id}/stages/{stage}/submit`,
  `POST /projects/{id}/stages/{stage}/approve` (optional `force` + reason with
  `projects:override_milestone`), `POST /projects/{id}/stages/{stage}/request-revision`,
  `POST /projects/{id}/stages/{stage}/customize`.
- `GET/POST /projects/{id}/milestones`, `PATCH/DELETE /milestones/{id}`,
  `POST /milestones/{id}/submit`, `POST /milestones/{id}/approve`,
  `POST /milestones/{id}/request-revision`.
- `GET/POST /projects/{id}/tasks`, `PATCH/DELETE /tasks/{id}`.
- `GET/POST /projects/{id}/assignments`, `GET /assignments/{id}`.
- `GET/POST /assignments/{id}/submissions`, `GET /submissions/{id}`,
  `POST /submissions/{id}/review` (`approved|revision_requested|rejected` + notes).
- `POST /documents` (multipart; project_id, category, visibility, stage_number),
  `GET /documents?project_id=`, `GET /documents/{id}/download`, `DELETE /documents/{id}`.

## AI mentorship (`/ai`)
- `GET /ai/agents` — active specialist agents.
- `GET/POST /ai/conversations` — list/create (project-scoped, access-checked).
- `GET /ai/conversations/{id}/messages`, `POST /ai/conversations/{id}/messages`
  (returns assistant message, routing metadata, usage, citations).
- `POST /ai/projects/{id}/analyze` — run idea analysis (job also runs on idea submission).
- `POST /ai/projects/{id}/agents/{agent_key}` — one-off specialist consultation.
- `POST /ai/library/search` — semantic + lexical RAG search over authorized library content.
- `GET /ai/usage` — own usage; `GET /admin/ai-usage/summary` — institutional usage.

## Assessment & grades
- `GET/POST/PATCH /rubrics`, `POST /rubrics/{id}/activate`.
- `POST /submissions/{id}/ai-evaluate` — provisional AI suggestion (not official).
- `POST /submissions/{id}/assessments` — supervisor/panel grading against rubric criteria.
- `GET /assessments/{id}`, `GET /projects/{id}/assessments`, `PATCH /assessments/{id}`
  (provisional edits by assessor), `POST /assessments/{id}/approve`,
  `POST /assessments/{id}/reject`.
- `POST /projects/{id}/grades/compute` — build/refresh draft grades per active member.
- `GET /projects/{id}/grades`, `GET /grades/mine`, `GET /grades` (scoped).
- `POST /grades/{id}/approve`, `POST /grades/{id}/publish`, `POST /grades/{id}/moderate`,
  `POST /grades/{id}/appeals`, `GET /appeals`, `POST /appeals/{id}/resolve`.
- `GET/PUT /grade-scale`.

## Collaboration
- `GET/POST /projects/{id}/discussions`.
- `GET/POST /threads`, `GET /threads/{id}/messages`, `POST /threads/{id}/messages`.
- `GET/POST /mentorship-sessions`, `PATCH /mentorship-sessions/{id}`.
- `GET/POST /projects/{id}/contributions`.

## Library (`/library`)
- `GET/POST /library/resources` (multipart upload or JSON link), `GET/PATCH/DELETE /library/resources/{id}`,
  `GET /library/resources/{id}/download`, `POST /library/resources/{id}/reindex`.
- `GET /library/search?q=...` — role-filtered hybrid search.
- `GET /library/categories`.

## Incubation (`/incubation`)
- `GET/POST /incubation/applications`, `GET/PATCH /incubation/applications/{id}`,
  `POST /incubation/applications/{id}/submit`, `POST /incubation/applications/{id}/readiness`,
  `POST /incubation/applications/{id}/recommend` (chancellor),
  `POST /incubation/applications/{id}/decision` (management/chancellor).
- `GET/POST /funding-opportunities`, `PATCH /funding-opportunities/{id}`,
  `POST /funding-opportunities/{id}/apply`, `GET /funding-applications`,
  `POST /funding-applications/{id}/decision`.
- `GET/PUT /projects/{id}/startup`, `POST /projects/{id}/startup/verify`,
  `GET /startups` (public directory of opt-in profiles only),
  `GET/POST /projects/{id}/investor-interests`, `PATCH /investor-interests/{id}`.

## Innovation Passport & public verification
- `GET/PUT /passport/me`, `POST /passport/me/entries`, `PATCH/DELETE /passport/entries/{id}`,
  `GET /passport/me/pdf`, `POST /passport/me/entries/{id}/visibility`.
- `GET /passport/student/{student_id}` (authorized staff), `GET /passport/public/{share_token}`
  and `/pdf` (no auth, respects student visibility), `GET /verify/{code}` (public credential
  verification), `POST /passport/students/{student_id}/entries` (staff with `passport:issue`
  issue verified entries).

## Notifications, devices & messaging
- `GET /notifications`, `POST /notifications/{id}/read`, `POST /notifications/read-all`.
- `GET/PUT /notifications/preferences`.
- `GET /devices` → `{ devices, push_configured }`; `POST /devices` (`token`, `platform`,
  `device_name`) → device plus `push_configured`; `DELETE /devices/{token}` (URL-encode the token).
- `GET /me/calendar?start=&end=&include_funding=` — aggregated assignment/milestone/stage
  deadlines, tasks, mentorship sessions and optionally funding deadlines (`CalendarResponse`).

## Analytics & reporting
- `GET /analytics/overview` — university-wide KPIs (`analytics:view_university`).
- `GET /analytics/departments`, `GET /analytics/departments/{id}` (`analytics:view_department`).
- `GET /analytics/sessions`, `GET /analytics/supervisors`.
- `GET /analytics/export?report=overview|departments|grades&format=csv|xlsx|pdf`.
- `GET /analytics/my-summary` — student's own performance snapshot.

## Public endpoints
`GET /health`, `GET /health/ready` (both also under `/api/v1`), `GET /public/config`,
`GET /public/programmes` (active programmes for registration), `GET /public/showcase`,
`GET /passport/public/{token}` (and `/pdf`), `GET /verify/{code}`, `GET /startups`.

## Integration readiness
Adapters exist behind settings and are **inactive until configured and tested**:
SIS sync (`SIS_PROVIDER`, webhook/pull contract documented in `docs/DEPLOYMENT.md`),
SMTP email, Expo push, OpenRouter-compatible AI, S3/MinIO, Qdrant, Redis, video-conference
links on mentorship sessions.
