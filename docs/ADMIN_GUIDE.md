# Administration Guide

This guide is for AUST platform administrators (`super_admin`), the **Idea Chancellor** (`idea_chancellor`) and staff with delegated administrative permissions. It explains how to use the shared command centre, configure the institution, onboard users, manage the academic framework, operate the AI and notification settings, and monitor the platform.

Every action described here is enforced by the backend API with permission checks (`require_perms(...)`). The web console hides controls you cannot use, but hiding a control is never the security boundary.

---

## 1. Accessing the admin console and command centre

Sign in at `/login` (web) and open **Administration → Admin Console** (`/app/admin`). The page opens on the **Overview** command centre for accounts with `admin:dashboard` (`super_admin` and `idea_chancellor`); other administrators land on the first tab their permissions allow. The console is split into permission-aware tabs and pages:

| Tab / page | Route in web app | Required permission(s) |
| --- | --- | --- |
| Overview (command centre) | `/app/admin` → Overview | `admin:dashboard` (`super_admin` via `*`; `idea_chancellor`) |
| Health & integrations | `/app/admin` → Health & integrations | `admin:health` |
| System settings | `/app/admin` → System settings | `settings:manage` |
| AI agents | `/app/admin` → AI agents | `ai:configure` |
| AI providers | `/app/admin` → AI providers | `ai:configure` |
| Stage templates | `/app/admin` → Stage templates | `settings:manage` |
| Audit log | `/app/admin` → Audit log | `audit:view` |
| Jobs | `/app/admin` → Jobs | `admin:health` |
| AI usage | `/app/admin` → AI usage | `admin:health` or `ai:configure` |
| Users & roles | `/app/admin/users` | `users:manage` (role changes also require `roles:manage`) |
| University structure | `/app/admin/university` | `org:manage` |
| Curriculum (rubrics & grade scale) | `/app/admin/curriculum` | `assessments:manage_rubrics` / `assessments:approve` for grade scale |

Each tab supports `?tab=<value>` deep links (for example `/app/admin?tab=settings`); target modules also accept `?tab=` (for example `/app/grades?tab=appeals`, `/app/incubation?tab=funding`, `/app/admin/university?tab=sessions`).

### Shared command centre (super admin + Idea Chancellor)

`GET /api/v1/admin/overview` (permission `admin:dashboard`) powers the Overview tab. It is the only administration endpoint shared by the two roles; every tab in the table above other than Overview keeps its admin-only permission and returns `403` for the Idea Chancellor.

- **Header & current term** — your role badge, the active academic session/semester and its lock state, plus the generation time and a Refresh button (the page also refreshes every 60 seconds).
- **KPI cards** — active/total users (students/staff split), live projects (incubating and at-risk), pending approvals (stages, assessments, draft grades, approved grades awaiting publication) and open oversight items (appeals, incubation, funding, startup verification).
- **Oversight queues** — nine live, oldest-first queues, each showing the total count and up to six items with a deep link to the exact working screen: ideas awaiting review, stages awaiting approval, assessments awaiting approval, draft/approved grades, open grade appeals, incubation applications (including those recommended and awaiting a final decision), funding applications, startup registrations awaiting verification and at-risk active projects (overdue stages or milestones). Every queue is computed from the database at request time and disappears from the queue as soon as it is actioned.
- **Manage the system** — quick links, gated by your role's capability flags, to Users & roles, University setup, Rubrics & grading scale, Ideas review, Projects & stages, Grades & moderation, Grade appeals, Incubation pipeline, Funding & opportunities, Startup verification, Knowledge library, Innovation passports and Analytics & exports.
- **Platform administration** — super-admin-only shortcuts to the admin tabs (settings, AI agents, AI providers, stage templates, audit log, jobs, AI usage, health). The Idea Chancellor does not see this section and receives `403` from those endpoints.
- **Recent activity** — the latest audit-log entries, returned only when the caller holds `audit:view` (super admin). For the Idea Chancellor the response contains `recent_activity: []` and the panel is hidden.

Relevant API paths are under `/api/v1/admin/*`, `/api/v1/users*`, `/api/v1/university/*`, `/api/v1/rubrics*` and `/api/v1/grade-scale`. The full machine-readable contract is in [`docs/openapi.json`](openapi.json).

### First-time bootstrap

1. Set `FIRST_ADMIN_EMAIL`, `FIRST_ADMIN_PASSWORD` (strong, unique) and optionally `FIRST_ADMIN_NAME` in the root `.env`.
2. Run `python -m app.seed --core --admin` from `apps/api` (or inside the `api` container).
3. Sign in and enroll MFA immediately (**Profile & security → Set up authenticator**).
4. Create faculties → departments → programmes → academic session → semester, then activate the current session.
5. Onboard staff and students (manual or CSV import), then assign roles.

> The seeded demo accounts (`python -m app.seed --demo`) are for local development only. Demo seeding is refused when `APP_ENV=production`.

---

## 2. Users, roles and onboarding

### Roles

The core seed defines eight roles:

| Role | Typical use |
| --- | --- |
| `student` | Own ideas, projects, grades, passport and AI mentor |
| `departmental_supervisor` | Review ideas, supervise assigned projects, approve stages/milestones, supervisor assessment |
| `external_mentor` | Mentor assigned projects, schedule mentorship sessions |
| `assessment_panel` | Assess final-stage projects and approve assessments |
| `faculty_admin` | Faculty-wide oversight, assessment moderation/publication, analytics export, incubation review |
| `idea_chancellor` | Institution-wide supervision, shared command centre (`admin:dashboard`), assignment management, overrides, incubation/funding decisions, passport issuance |
| `university_management` | Read-only strategic overview plus incubation/funding decisions |
| `super_admin` | Full platform configuration and user management |

A user may hold several roles; permissions are combined. Only `super_admin` has the wildcard `*`.

### Create a user manually

In **Users & roles → Add user** (or `POST /api/v1/users`):

- **Student** requires a matric number and an active programme; the student profile, role and Innovation Passport are created automatically.
- **Staff** requires a staff number and department; assign one or more roles.
- Passwords must satisfy the backend password policy: at least 8 characters containing at least one letter and one digit, and not a common password (the web and mobile UIs recommend 10+ characters). When a password is omitted on creation, a temporary password is generated and returned; share it securely and ask the user to change it at first sign-in.

### CSV import

Use **Download template** (`GET /api/v1/users/import/template`) and **Import CSV** (`POST /api/v1/users/import?kind=student|staff`, multipart form with `kind` and `file`). The file must be UTF-8 and contain these columns:

`kind,email,full_name,matric_or_staff_number,programme_or_department_code,level,title,roles,phone`

- The form field `kind` (`student` or `staff`) applies to the whole import; the template's `kind` column is informational. Import students and staff separately.
- `programme_or_department_code` must match an existing active programme code (students) or department code (staff).
- Students always receive the `student` role; `roles` (comma- or semicolon-separated) is required for staff and must contain valid role names.
- Every row is validated independently. Each created account gets a generated temporary password returned once in the response (alongside `created_count`, `error_count`, `created`, `errors`). Deliver credentials securely and fix/re-import only failed rows.

### Updating and offboarding

- Edit profile details, active status and academic record from the user's page (`PATCH /api/v1/users/{id}`).
- Assign or revoke roles on the same page (`POST /api/v1/users/{id}/roles`). Revoking a role takes effect on the user's next permission check; existing access tokens carry role claims, so refresh or re-login may be needed. For immediate offboarding set `is_active=false` (blocked at authentication and on token use).
- **Reset password** (`POST /api/v1/users/{id}/reset-password`) returns/sets a temporary password; all existing refresh tokens for that user are revoked.
- Deactivation is preferred over deletion. Deleted users are soft-deleted (`deleted_at`) and hidden from normal lists.
- **Super-admin protection:** only a `super_admin` may assign the `super_admin` role, or update, reset the password of, change the roles of or deactivate a `super_admin` account. Any other account delegated `users:manage`/`roles:manage` receives `403 forbidden` for those attempts.

### Directory endpoint

Staff with `users:manage`, `projects:review`, `projects:manage_assignments`, `passport:issue` or `incubation:review` can search lightweight user directory entries via `GET /api/v1/directory/users?role=&q=&limit=` (used by passport issuance and assignment pickers). It never returns password hashes or secrets.

---

## 3. University structure

Open **University structure** (`/app/admin/university`).

1. **Faculties** — create with name and unique code.
2. **Departments** — each belongs to a faculty.
3. **Programmes** — each belongs to a department (code, level, duration). Self-registration requires an active programme.
4. **Academic sessions & semesters** — create sessions with start/end dates; create semesters per session; set the current session/semester. Activating a session updates the academic current session used by registrations and assessments. Use **Lock** on a semester to freeze assessment/grade mutations for that period (unlock with care; actions are audited).
5. **Project categories** — used by ideas; each has a name, slug, description and active flag. Seeded defaults cover ten categories.

Deleting or deactivating a structure item that is referenced by existing students, projects, ideas or assessments is blocked/soft-handled; prefer deactivation. APIs: `GET/POST/PATCH` under `/api/v1/university/faculties|departments|programmes|sessions|semesters|categories`, `POST /university/sessions/{id}/activate`, `POST /university/semesters/{id}/lock|unlock`, `GET /university/tree`.

---

## 4. Academic framework

Open **Curriculum** (`/app/admin/curriculum`).

### Assessment rubrics

- A rubric has a name, description, total points, version, optional session and weighted criteria (`key`, `name`, `weight`, `max_score`, stage numbers, order).
- Edit or create a rubric, then **Activate** it. Activating a rubric deactivates the previous active one; existing assessments keep the rubric version they were created with.
- The seed installs the active "AUST Innovation Project Assessment Framework" with weighted criteria.
- Students never see draft rubrics; the active rubric is used for supervisor/panel assessments. AI suggestions reference criteria but are never official grades.

### Grade scale

- `GET/PUT /api/v1/grade-scale` manages bands (`name`, `min_percentage`, `max_percentage`, `letter`, `grade_point`, active).
- Bands are used when computing draft grades and letter/grade points. Keep bands contiguous and non-overlapping from 0–100.
- Changes apply to newly computed grades; published historical grades retain stored values until recomputed by authorised staff.

---

## 5. Ten-stage templates

**Admin → Stages** (`GET/PATCH /api/v1/admin/stage-templates/{stage_number}`) edits the default template for each of the 10 stages:

- name, description, learning objectives
- completion criteria
- default assignments (title, description, instructions, required documents, criterion keys, weight, required flag, etc.)
- default milestones
- active flag

When an idea is submitted, the project instantiates the active templates into `project_stages`, `assignments` and `milestones`. Changes to templates affect **newly created projects**, not ones already instantiated; supervisors can customise an individual project's stage via the project workspace (`POST /projects/{id}/stages/{stage}/customize`, permission `projects:customize_stage`).

Keep stage assignments aligned with rubric criterion keys; mismatched keys cause assessments to carry zero weight for those criteria. Test template edits on a staging project before changing production.

---

## 6. System settings

**Admin → Settings** (`GET/PUT /api/v1/admin/settings`) exposes only the allow-listed settings below. Values are validated by type and all changes are audited (`admin.settings_updated`).

| Setting key | Default | Effect |
| --- | --- | --- |
| `auth.allow_student_self_registration` | `true` | Exposes self-registration and allows `POST /auth/register` |
| `security.require_mfa_for_privileged` | `false` | Requires TOTP MFA for privileged roles (`super_admin`, `university_management`, `idea_chancellor`, `faculty_admin`); env `REQUIRE_MFA_FOR_PRIVILEGED=true` also enforces this |
| `privacy.management_can_view_projects` | `true` | Allows `university_management` read-only access to project records |
| `projects.auto_assign_supervisor` | `true` | Auto-assigns the least-loaded departmental supervisor on idea submission |
| `projects.default_ownership` | `student` | Default IP ownership model: `student`, `joint` or `university` |
| `projects.stage_duration_days` | `30` | Default duration for each stage when instantiated |
| `projects.ai_auto_evaluate_submissions` | `true` | Queues provisional AI advisory evaluation when a submission is received |
| `ai.default_provider` | `local` | Default AI provider name (seeded: `local`, `openrouter`) |
| `ai.daily_token_limit_per_user` | `60000` | Per-user daily AI token cap |
| `ai.monthly_token_budget` | `5000000` | Institution-wide monthly AI token budget |
| `ai.max_context_messages` | `12` | Recent messages included in mentor context |
| `incubation.min_readiness_score` | `60` | Minimum readiness score for an incubation recommendation/approval gate |
| `notifications.email_enabled` | `true` | Queue email notifications (delivery needs SMTP) |
| `notifications.push_enabled` | `true` | Attempt push notifications (delivery needs `PUSH_PROVIDER=expo`) |
| `academic.current_session_id` | `null` | Active academic session id (normally set through University structure) |
| `academic.current_semester_id` | `null` | Active semester id |
| `integration.sis_enabled` | `false` | SIS sync switch — keep off until SIS adapter is implemented and verified |

Environment variables (in `.env`) cover infrastructure and security settings (database, Redis, S3, SMTP, AI keys, `SECRET_KEY`); see `docs/DEPLOYMENT.md` §3. Environment values cannot be edited from the admin console.

---

## 7. AI providers and agents

**Admin → Providers** (`GET/PUT /api/v1/admin/ai-providers`):

- Seeded providers: `local` (deterministic in-process mentor, always available) and `openrouter` (active when `OPENROUTER_API_KEY` is set; OpenAI-compatible).
- For each provider set name, type, base URL, API key, default/fallback model, default/active flags, output token limit, temperature, monthly budget and cost rates.
- **API keys are write-only**: they are encrypted at rest and never returned by the API. Leaving the key blank on update preserves the stored key; use the clear key option to remove it.
- Exactly one active provider should be default. If the default fails, hits budget or is unconfigured, the gateway falls back to the deterministic local mentor.

**Admin → Agents** (`GET/POST/PATCH /api/v1/admin/ai-agents`):

- Ten specialist agents are seeded (e.g. innovation guide, market analyst, technical mentor, business model, ethics & IP, etc.) with key, name, description, system prompt, temperature, allowed stages, routing keywords, order and active flag.
- Edit system prompts to align with AUST policy. The system-level safety instructions (advisory-only, no grade publication, confidentiality, honesty) are enforced in the orchestration layer and should not be weakened by prompts.
- Disable an agent to remove it from routing and the agent picker without deleting history.

**AI usage** (`GET /api/v1/admin/ai-usage/summary`): budgets, monthly consumption, breakdowns by feature/provider and daily usage. Enforce limits via `AI_DAILY_TOKEN_LIMIT_PER_USER` / `AI_MONTHLY_TOKEN_BUDGET` and provider budgets. Remote provider usage is billed by your provider; this dashboard is an estimate.

> AI never publishes official grades. Provisional AI evaluations and mentor replies are advisory and must be reviewed by authorised humans.

---

## 8. Notifications, email and push

- **Email**: set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM`, `SMTP_USE_TLS`; set `EAGER_JOBS=false` in production and run the worker. If SMTP is unset, outbox rows are marked `skipped` and no email is delivered.
- **Push**: set `PUSH_PROVIDER=expo`. Users register a device via the mobile app (More → Notifications → Devices) or `POST /api/v1/devices`. `GET /devices` returns `{ devices, push_configured }` so clients can show accurate availability. The mobile app needs an EAS project ID in `app.json` to obtain an Expo push token.
- Users control channel preferences and muted types in Notifications → Preferences. Critical security emails (password reset) bypass user notification preferences.
- **In-app** notifications always work and are visible in the web and mobile inboxes.

---

## 9. Audit, health, jobs and usage

- **Audit log** (`GET /api/v1/admin/audit-logs`, permission `audit:view`): filter by action, entity type/id, actor, date range. Records actor, action, entity, metadata, IP and user agent for significant actions (logins, failed logins, role changes, idea reviews, stage approvals/overrides, grade changes/publication, passport issuance, settings and AI configuration, backups through scripts are external). Audit logs are append-only through the API.
- **Health** (`GET /api/v1/admin/health`): database, storage, AI, Redis, push/email configuration, job counts. Also public, non-sensitive `/health` and `/health/ready`.
- **Jobs** (`GET /api/v1/admin/jobs?status=`): inspect `queued|running|succeeded|failed|skipped` jobs, attempt counts and error messages. With `EAGER_JOBS=true` (development default) jobs run inline via background tasks; production should use `EAGER_JOBS=false` with `python -m app.worker`.
- **AI usage** tab: see budget and token consumption.

The web console also provides health refresh, job filtering and audit filters. For production monitoring, alert on `/health/ready`, failed jobs, storage availability and AI budget exhaustion.

---

## 10. Backups, security and operations

- **Backups**: `python scripts/backup.py` backs up the configured database and local storage. PostgreSQL uses `pg_dump`; S3/MinIO must be backed up separately (e.g. `mc mirror`). Restore with `python scripts/restore.py --dry-run` then `--yes`. See `docs/DEPLOYMENT.md` §16.
- **MFA enforcement**: enable `security.require_mfa_for_privileged=true` (or `REQUIRE_MFA_FOR_PRIVILEGED=true`) in production. Privileged users without MFA receive a restricted enrolment token and must set up TOTP before accessing other endpoints.
- **Secrets**: keep `SECRET_KEY`, `ENCRYPTION_KEY`, database/SMTP/AI credentials in environment variables or a secret manager — never commit `.env`. Changing `SECRET_KEY` (without an explicit stable `ENCRYPTION_KEY`) makes encrypted AI keys and MFA secrets unreadable.
- **Demo data**: never run `--demo` in production; set `APP_ENV=production` before deploying. Demo seeding is refused there.
- **Rate limits**: public/auth/AI/write limits are enforced by middleware. With multiple API replicas, configure `REDIS_URL` so limits are shared.

---

## 11. Admin troubleshooting

| Symptom | Check |
| --- | --- |
| Student cannot self-register | `auth.allow_student_self_registration` is true, a current academic session exists, and the chosen programme is active |
| CSV import rows fail | Column headers exactly match the template; codes exist; emails are unique; roles are valid role names |
| Stage actions fail for a new project | Stage template configuration; the project must be on the active stage and the actor needs the appropriate permission |
| AI replies come from local mentor only | `OPENROUTER_API_KEY` set, `openrouter` provider active/default, budget not exceeded; otherwise local fallback is expected |
| Emails not received | SMTP configured and reachable; worker running when `EAGER_JOBS=false`; check `email_outbox` status/error |
| Push not delivered | `PUSH_PROVIDER=expo`; device registered and active (`GET /devices` shows `push_configured: true`); mobile app has an EAS project ID and a native build |
| Grade cannot be published | Assessment must be approved, grade computed/approved, actor needs `assessments:publish`, semester must not be locked, and the grade must not be appealed/locked |
| `403 forbidden` | Actor lacks the required permission; inspect roles/permissions and re-login after role change |
| Login loops for privileged user after MFA setting enabled | Complete TOTP setup with the restricted session; privileged users must enable MFA before other endpoints are accessible |

For deployment, scaling, proxy/TLS and backup details, see [`DEPLOYMENT.md`](DEPLOYMENT.md). For the role-by-role functional walkthrough, see [`USER_GUIDE.md`](USER_GUIDE.md).
