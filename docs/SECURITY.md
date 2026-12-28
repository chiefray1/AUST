# Security Guide

This document describes the security controls actually implemented in the AUST Innovation & Startup Development Ecosystem, the deployment responsibilities that remain with operators, and known gaps. It reflects the code in `apps/api` as inspected while writing these docs; external services and container configurations were **not** exercised against live infrastructure.

---

## 1. Reporting a vulnerability

Report suspected vulnerabilities privately to the university's IT/security team or the platform maintainers. Do not open a public issue or share exploit details, student data, or credentials publicly. Include the affected endpoint or component, reproduction steps, and potential impact. Rotate any credential that may have been exposed.

---

## 2. Authentication

### Registration and passwords

- Student self-registration (`POST /api/v1/auth/register`) creates a student account plus Innovation Passport. It can be disabled at runtime with the setting `auth.allow_student_self_registration=false`.
- Password policy (`validate_password_strength`): at least 8 characters (request schemas allow up to 128), must contain at least one letter and one digit, and a small built-in list of common passwords (`password`, `12345678`, `password1`, `qwerty123`) is rejected.
- Password storage: passwords are pre-hashed with SHA-256 (base64-encoded, removing bcrypt's 72-byte input limit) and then hashed with **bcrypt** at cost `BCRYPT_ROUNDS` (default 12; tests use 4). Comparison uses constant-time bcrypt verification.
- Admin-created accounts and CSV-imported accounts receive randomly generated temporary passwords returned once in the creation response; users should change them via `POST /api/v1/auth/change-password`.
- Changing a password revokes refresh sessions (see `auth.py`), and the new password takes effect on next login.

### Access tokens (JWT)

- Signed with **HS256** using `SECRET_KEY` from the environment. Claims include `sub` (user ID), `type` (`access`), `iat`, `exp`, and `jti`.
- Lifetime: `ACCESS_TOKEN_EXPIRE_MINUTES` (default **30 minutes**).
- Every authenticated request re-loads the user and checks `is_active` and `deleted_at`; tokens for deactivated or deleted accounts are rejected.
- Send as `Authorization: Bearer <access_token>`.

### Refresh tokens and rotation

- Opaque token format: `<jti>.<random secret>`. Only the SHA-256 hash of the secret is stored (`refresh_tokens.token_hash`), alongside IP address, user-agent, expiry (`REFRESH_TOKEN_EXPIRE_DAYS`, default **14 days**) and revocation timestamp.
- `POST /api/v1/auth/refresh` rotates the token: the presented refresh token is revoked and a new access/refresh pair is issued.
- **Reuse detection:** presenting an already-revoked refresh token revokes *all* active refresh tokens for that user, records an `auth.refresh_reuse_detected` audit event, and returns `401 refresh_token_reused`. The user must sign in again.
- `POST /api/v1/auth/logout` revokes the presented refresh token.

### MFA (TOTP)

- TOTP is implemented per RFC 6238: 30-second period, 6 digits, HMAC-SHA1, with a ±1 time-step verification window. `POST /api/v1/auth/mfa/setup` returns a provisioning URI/QR payload, `mfa/enable` confirms a code, `mfa/disable` requires both the account password and a valid code.
- The TOTP secret is encrypted at rest with Fernet (`encrypt_secret`).
- When MFA is enabled, `POST /api/v1/auth/login` returns `{mfa_required: true, mfa_token}` instead of tokens. The short-lived (5-minute) MFA token is only accepted by `POST /api/v1/auth/mfa/verify` together with a valid code.
- **Privileged MFA enforcement:** the setting `security.require_mfa_for_privileged=true` (or env `REQUIRE_MFA_FOR_PRIVILEGED`) applies to `super_admin`, `university_management`, `idea_chancellor` and `faculty_admin`. If such a user has not enabled MFA, login issues an access token restricted to `scope=mfa_enrollment`. That token is accepted only by `/auth/me`, `/auth/mfa/setup`, `/auth/mfa/enable`, `/auth/logout` and `/auth/refresh`; all other endpoints return `403 mfa_enrollment_required`.
- Disabling MFA is blocked when the user's role requires MFA.

### Password reset

- `POST /api/v1/auth/forgot-password` creates a single-use, 30-minute reset token (only a hash is stored) and queues an email containing `{WEB_URL}/reset-password?token=<token>` to the account address. The response does not enumerate accounts.
- `POST /api/v1/auth/reset-password` validates the token and new password strength and revokes existing refresh tokens.
- **Operational note:** if `SMTP_HOST` is not configured, the email outbox entry is marked `skipped` and no email is delivered. Configure SMTP for self-service reset, or use the admin reset-password endpoint (`POST /api/v1/users/{id}/reset-password`).

---

## 3. Authorization model

### Roles and permissions

Authorization is permission-based, not role-name-based. Eight roles and 46 permissions exist, each role mapped to a set of permission strings (catalogue in `app/core/permissions.py`, seeded into `roles`, `permissions`, `role_permissions`):

| Role | Scope summary |
| --- | --- |
| `super_admin` | Wildcard `*` (all permissions, including `admin:dashboard`, `users:manage`, `roles:manage`, `org:manage`, `settings:manage`, `audit:view`, `admin:health`, `ai:configure`). |
| `university_management` | Institution-wide read access to projects, analytics, assessments, passports and library; reviews/decides incubation applications and manages funding opportunities/decisions. |
| `idea_chancellor` | Institution-wide operational oversight: shared command centre (`admin:dashboard`: live KPIs, oversight queues, capability flags); project review/assignment/milestone override/stage customization/archive; assessment manage rubrics, approve, moderate, publish, manage appeals; incubation review/decide/manage/funding; startup verification; passport issue/verify; library management. |
| `faculty_admin` | Faculty-scoped project visibility; review ideas; recommend incubation; approve/moderate/publish assessments; export analytics; review incubation; manage library resources. |
| `departmental_supervisor` | Assigned-project and department scope: review ideas, approve milestones/stages, customize stages, grade as supervisor, recommend incubation, schedule supervision, view department analytics and AI conversations. |
| `external_mentor` | Assigned projects only: supervision scheduling, library access. |
| `assessment_panel` | Projects at stage ≥ 8 or completed/incubating: view projects, review, grade as panel, view all assessments. |
| `student` | Own projects/analytics/grades and library view. |

Enforcement points:

- API endpoints use `require_perms(...)` (or `has_perm(...)` checks inside handlers). Missing permissions return `403 forbidden` with the missing permission names.
- Users can hold multiple roles; effective permissions are the union, `*` expands to all permissions.
- Role assignment (`POST /api/v1/users/{id}/roles`) requires `roles:manage` (only `super_admin` by default).
- Account administration, settings, audit, AI configuration and health endpoints are restricted to the relevant permissions above.
- **Shared command centre, strict administration:** `GET /api/v1/admin/overview` requires `admin:dashboard`, granted only to `idea_chancellor` (plus `super_admin` via `*`). Every other `/api/v1/admin/*` route keeps its stricter permission (`settings:manage`, `admin:health`, `audit:view`, `ai:configure`) and returns `403` for the Idea Chancellor; the overview itself omits recent audit activity unless the caller holds `audit:view`.
- **Anti-escalation guard:** only a `super_admin` may assign the `super_admin` role or update, reset the password of, change roles on, or deactivate a `super_admin` account. Delegated `users:manage`/`roles:manage` holders cannot escalate privileges or modify super-admin accounts (`403 forbidden`).

### Project-level scoping

Permission checks are combined with relationship checks (`app/services/access.py`). `can_view_project` allows access only when one of these holds:

- The user holds `*` or `projects:view_all` (with a privacy toggle: if `privacy.management_can_view_projects=false`, `university_management` users are excluded from project visibility).
- `projects:view_faculty` and the user's staff profile belongs to the project's faculty.
- `projects:view_panel` and the project is at stage ≥ 8 or has status `completed` / `incubating`.
- `projects:view_assigned` / `projects:view_own` and the user is an active supervisor, mentor or project member of that project.

Inaccessible projects return `404 project_not_found` rather than revealing existence. Department analytics and grade listings are similarly restricted to the caller's accessible project/department scope. Document access (`can_view_document`) additionally respects document visibility (`private`, `team`, `supervisors`, `university`) and ownership/uploader status. Assessment grading endpoints use relationship checks (assigned supervisor, panel access, active membership) rather than only static permissions; mentors do not get assessment access.

### Academic workflow controls

- **AI suggestions can never become official:** AI-created assessments use `assessor_type="ai"` and `status="ai_suggested"`. Approval, editing and grading computation paths reject AI suggestions (`409 ai_suggestion_cannot_be_approved`, `ai_suggestion_not_editable`); a human assessor must submit their own assessment.
- **Separation of duties:** creating/submitting an assessment, approving it, publishing grades and moderating grades are separate permissions/flows (`assessments:approve`, `assessments:publish`, `assessments:moderate`, `assessments:manage_appeals`).
- **Moderation trail:** every moderation and appeal-driven score change writes a `GradeModeration` row (previous/new percentage and letter, reason, moderator) and an audit log entry.
- **Semester lock:** when the current semester is locked (`/university/semesters/{id}/lock`), grade and assessment mutations are rejected with `409 semester_locked`.

---

## 4. Secrets and cryptography

| Secret | Use | Notes |
| --- | --- | --- |
| `SECRET_KEY` | JWT signing (HS256), MFA/reset tokens, default key derivation for Fernet | Must be a high-entropy random value in production (≥ 48 random characters). Changing it invalidates all sessions and any data encrypted with a key derived from it. |
| `ENCRYPTION_KEY` | Optional Fernet key (url-safe base64 32 bytes) for encrypting AI provider API keys and MFA secrets at rest | If unset, a Fernet key is derived from `SECRET_KEY`. Changing `SECRET_KEY`/`ENCRYPTION_KEY` makes previously stored provider keys/MFA secrets undecryptable. Back up the key separately from the database. |
| `OPENROUTER_API_KEY` | Optional env seed for the OpenRouter provider | Preferred path is configuring the provider in the admin console, which encrypts the key at rest. |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | Object storage credentials | In Compose, defaults are development MinIO credentials (`minioadmin`). |
| SMTP / SIS / DB credentials | Integration and database access | Environment only; never commit a real `.env`. |

Practices in the codebase:

- AI provider API keys are stored encrypted (`api_key_encrypted`) and **never returned** by admin endpoints — only masked hints via `provider_public`/`mask_secret`. `clear_api_key` removes a stored key.
- `.env` is git-ignored (`.gitignore`), excluded from the API Docker build context (`.dockerignore`), and never baked into the image.
- Default credentials in `.env.example`, `docker-compose.yml` and CI workflows are development/CI-only. Compose defaults (`aust`/`aust`, `minioadmin`/`minioadmin`, dev `SECRET_KEY`) must be replaced for any shared deployment.
- Errors returned to clients are sanitised (`internal_error` with a generic message); detailed exceptions are logged server-side.

---

## 5. Transport, headers and CORS

- TLS is expected to terminate at a reverse proxy or load balancer. The application itself serves plain HTTP on port 8000; enable HSTS at the proxy.
- The rate-limit/security-header middleware adds on normal API responses (`API_V1_PREFIX` paths): `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`. (These headers are not added to the early `429` response.)
- CORS is restricted to `CORS_ORIGINS` (comma-separated origins; default local web/mobile dev origins) with credentials enabled. Set it to your real web origin(s) in production.
- Swagger UI (`/docs`, `/redoc`) and the OpenAPI schema are exposed by the app. Restrict or disable them at the reverse proxy/network layer in production if desired.

---

## 6. Rate limiting

`RateLimitMiddleware` applies to paths under `API_V1_PREFIX` when `RATE_LIMIT_ENABLED=true` (default; non-`OPTIONS` requests):

| Bucket | Limit |
| --- | --- |
| Login / registration / MFA / verify endpoints | 25 requests/minute per IP |
| `POST` requests containing `/ai/` | 40 requests/minute per IP |
| Other write methods (`POST`, `PUT`, `PATCH`, `DELETE`) | 120 requests/minute per IP |
| Other requests | `max(RATE_LIMIT_PER_MINUTE, 60)` per minute per IP (default 240) |

- Redis is used when `REDIS_URL` is set and reachable (fixed one-minute buckets). If Redis is unreachable or unset, the limiter falls back to an in-process sliding window — limits then apply **per API worker process**, not globally.
- Exceeding a limit returns `429` with `Retry-After` and `{"detail": {"code": "rate_limited", ...}}`.
- **Client IP trust:** the limiter and audit logs take the first hop of `X-Forwarded-For` when present. A reverse proxy must overwrite (not append to) client-supplied `X-Forwarded-For` so clients cannot spoof their IP. This is a critical deployment requirement.

---

## 7. File uploads and documents

- **Allowed extensions** are allowlisted (`ALLOWED_EXTENSIONS` in `app/core/storage.py`): documents (pdf, doc/docx, ppt/pptx, xls/xlsx, csv, txt, md, rtf), images (png, jpg/jpeg, gif, webp, bmp, tif/tiff), video (mp4, mov, webm, avi), audio (mp3, wav, m4a), archives (zip, tar, gz, 7z), and technical formats (json, ipynb, py, js, ts, tsx, html, css, sql, fig, drawio, stl, step/stp, obj, glb, gltf, dwg, dxf).
- **Size limit:** `MAX_UPLOAD_MB` (default 25 MB) enforced while reading the upload; CSV user imports are additionally capped at 5 MB. Empty files and disallowed extensions are rejected (`validate_upload`).
- **Storage keys:** saved files are stored under generated keys with sanitised filenames (`sanitize_filename`); overwriting/guessing another user's path is not viable. Local storage resolves paths under `STORAGE_DIR` and rejects traversal outside it. S3 storage uses a private bucket (Compose pre-creates `aust-uploads`; object-level public access is not configured).
- **Download control:** files are served through authenticated API endpoints that apply `can_view_document` / library visibility checks, not direct static-file URLs. Checksums are recorded for stored documents.
- **Gap (honest):** validation is **extension-based only** — there is no MIME/content sniffing, archive inspection, antivirus scanning, or image re-encoding. Do not expose raw uploaded files without access control, and consider adding malware scanning at upload or gateway level for public/high-assurance deployments.

---

## 8. Audit logging

Security-relevant actions are recorded via `record_audit(...)` into `audit_logs` (actor, acting role, action, entity type/id, metadata, IP, user agent, timestamp). Examples: login success/failure, MFA success/failure, registration, refresh-token reuse, admin user creation, CSV import, role assignment, settings updates, AI provider configuration (keys never logged), rubric/grade-scale changes, assessment submitted/approved/rejected, grade computed/approved/published/moderated, appeal submitted/resolved, project archive, milestone override, incubation decisions, startup verification, passport issuance, document operations.

- Audit logs are readable via `GET /api/v1/admin/audit-logs` (permission `audit:view`, super admin by default) with filters `action`, `actor_id`, `entity_type`, `entity_id`.
- Audit writes generally occur in the same database transaction as the action.

---

## 9. AI safety and academic integrity

- **Advisory by design:** AI agents provide formative guidance; AI project analyses and AI submission evaluations are stored as provisional `Assessment` records with `assessor_type="ai"` and `status="ai_suggested"`. They cannot be approved, edited as official assessments, or used as approved assessment scores for grade computation. Notifications label them as suggestions for human review.
- **Human oversight:** official grades require human-submitted and approved assessments, an explicit grade approval step, and an explicit publication step. Integrity flags raised during AI submission evaluation notify supervisors and are written to the audit log; they trigger **no automatic penalty or grade change**.
- **Default provider is local:** `local_deterministic` runs in-process with no external calls or API key. Use `OPENROUTER_API_KEY` or the admin AI-provider configuration to opt into an external model.
- **External provider safeguards:** API keys encrypted at rest and masked in responses; per-provider monthly token budget and institution-wide monthly budget (`ai.monthly_token_budget`), per-user daily token limit (`ai.daily_token_limit_per_user`, default 60,000), usage metering (`AIUsageRecord`), and graceful fallback to the local mentor when a remote provider is unconfigured, over budget, or errors.
- **Context limits:** chat sends a bounded context (project context limited to ~7,000 characters, user messages up to 6,000 characters, recent history controlled by `ai.max_context_messages`, default 12) to limit accidental data oversharing. The application itself does not train models on student data.
- **Privacy caveat:** if you enable an external provider, the prompt context (which may include project information) is transmitted to that provider and is subject to its data-handling terms. Confirm your institution's data policy before enabling external providers for confidential projects.
- **Access control:** AI conversations are visible to their owner/team members and to staff with `ai:view_conversations` who can view the project. Library RAG only searches resources visible to the requesting user, and project conversations are scoped to projects the user can access.

---

## 10. Data privacy and confidentiality

- **Public endpoints expose only opt-in data** (`public.py`):
  - `/api/v1/startups` returns only startup profiles with `is_public=true`. Registration verified status is shown as verified only when staff have verified evidence (`registration_verified=true`); otherwise labelled unverified.
  - `/api/v1/public/showcase` returns public startup profiles plus completed/incubated projects only where `visibility=public` and `confidentiality_level=standard`. Confidential projects, internal ideas, documents, submissions, grades and personal data are never returned.
  - Confidential ideas are not exposed by any public endpoint.
- **Innovation Passport:** the owner controls entry visibility; public share endpoints (`/api/v1/passport/public/{share_token}`, PDF) use unguessable share tokens. Verification codes (`/api/v1/verify/{code}`) confirm a credential without exposing private data.
- **Least privilege in exports:** analytics exports require `analytics:export` and are scoped to the caller's permitted data (university or department/faculty scope). Audit logs and admin data require dedicated permissions.
- **PII:** user records, student/staff profiles, phone numbers, push tokens and notification data are not publicly listed. Admin user listing requires `users:manage`.
- **Deletion/deactivation:** deactivated users cannot obtain new tokens; refresh tokens are invalidated on logout/deactivation checks. Admin user deletion is implemented as soft deletion (`deleted_at`) and users cannot deactivate themselves.

---

## 11. Production hardening checklist

Configuration and deployment:

- [ ] Set `APP_ENV=production`, `DEBUG=false`.
- [ ] Generate a strong unique `SECRET_KEY` (≥ 48 random characters) and a dedicated Fernet `ENCRYPTION_KEY`; store them in a secrets manager, back them up separately, and restrict access.
- [ ] Replace every default credential: PostgreSQL, MinIO/S3, Redis (enable auth/TLS if reachable beyond localhost), SMTP, AI provider keys.
- [ ] Set `DATABASE_URL=postgresql+psycopg://...` with TLS (`sslmode=require` or stricter) where supported, and a least-privilege database role.
- [ ] Create and apply Alembic migrations; run `alembic upgrade head` as a controlled deployment step. Set `EAGER_JOBS=false` and run the worker as a separate service.
- [ ] Configure `STORAGE_BACKEND=s3` with a private bucket (policy denies public access); if using local storage, use a persistent encrypted volume and backups.
- [ ] Enable `REQUIRE_MFA_FOR_PRIVILEGED=true` (via env or admin setting `security.require_mfa_for_privileged`).
- [ ] Configure SMTP (TLS, credentials) and verify password-reset delivery; configure push provider only if the mobile app is used.
- [ ] Set `CORS_ORIGINS` and `WEB_URL` to production HTTPS origins only.
- [ ] Consider disabling student self-registration (`auth.allow_student_self_registration=false`) if admissions should provision accounts administratively.
- [ ] Review `privacy.management_can_view_projects` against institutional policy.

Network and infrastructure:

- [ ] Terminate TLS at a reverse proxy/load balancer; enforce HTTPS/HSTS; do not publish PostgreSQL/Redis/MinIO/Qdrant ports publicly.
- [ ] Ensure the proxy **overwrites `X-Forwarded-For`** and sets `X-Forwarded-Proto`.
- [ ] Restrict `/docs`, `/redoc` and `/api/v1/openapi.json` at the proxy/monitoring layer if not wanted publicly.
- [ ] Keep Redis reachable only from the API (distributed rate limiting); without Redis, rate limits are per-process only.
- [ ] Set a request body limit at the proxy at least `MAX_UPLOAD_MB` (plus form overhead) and consider adding MIME/AV scanning.
- [ ] Run the API and worker as non-root (the provided Dockerfile uses UID 10001; `USER aust`).
- [ ] Configure centralised log collection and alerting; monitor `/health/ready`, `jobs` failure counts and AI usage.
- [ ] Schedule automated `scripts/backup.py` runs plus off-host copies, and test `scripts/restore.py` in a non-production environment regularly. Back up S3/MinIO separately.
- [ ] Perform a security review/penetration test before handling real student records at scale; review session/token lifetimes and retention policies.

---

## 12. Known limitations and unverified areas

- Docker images, Compose stack, CI workflow and backup/restore PostgreSQL/S3 paths were not verified in the authoring environment.
- PostgreSQL, Redis, Qdrant, MinIO, SMTP, Expo push and external AI providers were not exercised against live services; failure fallbacks exist in code.
- The Alembic initial migration exists (`apps/api/alembic/versions/652c86b1df2c_initial_schema.py`) and was verified on SQLite plus offline PostgreSQL SQL, but has not been applied to a live PostgreSQL server here.
- Upload validation checks extensions/size only (no content sniffing or malware scanning).
- Security headers are not added to `429` responses returned early by the rate limiter; configure headers at the reverse proxy as defence in depth.
- In-memory rate limiting is per-process; distributed limiting requires `REDIS_URL` reachable.
- The DB-backed job queue is not designed for multiple concurrent worker processes without additional locking (run one worker by default).
- MFA is TOTP-only (no WebAuthn/passkeys); there is no account lockout beyond rate limiting, and no admin session impersonation feature.
- No configurable password/refresh-token history policies or email verification flow beyond `is_verified` flags.
