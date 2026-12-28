# User Guide

This guide explains how to use the AUST Innovation & Startup Development Ecosystem by role: from signing in and registering an idea to progressing through the ten development stages, receiving AI mentorship, being assessed, entering incubation and building a verified Innovation Passport.

> **Clients:** The web client (`apps/web`) covers all roles and workflows, including administration, analytics, incubation, library and assessment management. The Expo mobile app (`apps/mobile`) covers sign-in/MFA, the dashboard, ideas, project workspace (roadmap, assignments, AI mentor), passport, grades, calendar, notifications and offline submissions; see [`MOBILE.md`](MOBILE.md) for its scope. The rules and API paths below apply to both clients because they share the same backend. Screen names may differ slightly between web and mobile.

---

## 1. Getting started

### Signing in

1. Open the web app (`WEB_URL`, default `http://localhost:3000`) or the mobile app.
2. Sign in with your institutional email and password (`POST /api/v1/auth/login`).
3. The session uses a short-lived access token (default 30 minutes) and a rotating refresh token (default 14 days). Clients refresh automatically; you are signed out if a refresh token is reused or revoked.

If your account has **multi-factor authentication (MFA)** enabled, login asks for your 6-digit authenticator code before issuing a session (`POST /api/v1/auth/mfa/verify`).

### Creating a student account (self-registration)

Student self-registration is available only when the administrator leaves `auth.allow_student_self_registration` enabled (default `true`). Choose **Register**, then provide:

- Full name, institutional email, phone (optional)
- Matriculation number, academic programme, level (`undergraduate`, `postgraduate`, `research`) and admission year
- A password of at least 8 characters containing both a letter and a digit (weak/common passwords are rejected)

Your student role, student profile and Innovation Passport are created automatically. If registration is disabled or your programme is missing, contact the administrator to create your account by CSV import or manually.

### Changing or resetting your password

- **Change password:** account settings → current password + new password (`POST /api/v1/auth/change-password`). Existing refresh sessions are revoked.
- **Forgot password:** use the sign-in page link (`POST /api/v1/auth/forgot-password`). If email (SMTP) is configured you receive a single-use link valid for 30 minutes (`{WEB_URL}/reset-password?token=...`). If email delivery is not configured, no message is sent — ask an administrator to reset your password from the admin console.
- Passwords are stored hashed; nobody can view your password.

### Setting up MFA

1. Open account security → **Set up MFA** (`POST /api/v1/auth/mfa/setup`). Scan the provisioning URI/QR code with an authenticator app (TOTP, 30-second codes).
2. Enter the 6-digit code to confirm (`POST /api/v1/auth/mfa/enable`). Keep your authenticator safe.
3. On later logins you will be asked for the current code after entering your password.
4. To disable MFA (`POST /api/v1/auth/mfa/disable`) you need both your password and a valid code. Disabling is blocked if your role is required to use MFA.

**Privileged roles** (`super_admin`, `university_management`, `idea_chancellor`, `faculty_admin`) may be required by policy to enrol in MFA. Until they do, their session is restricted to viewing their profile, setting up/enabling MFA, logging out and refreshing; any other action returns `mfa_enrollment_required`.

### Profile, notifications and devices

- Your profile shows your roles and effective permissions (`GET /api/v1/auth/me`). If you hold several roles, your permissions are combined.
- **Notifications** (`/notifications`): view in-app notifications, mark one/all as read, and filter by type. Open **Notification preferences** to turn in-app/email/push delivery on or off and mute specific notification types.
- **Devices:** register a mobile device token for push notifications (`POST /api/v1/devices`) and unregister it when you sign out or change phones. Push delivery also depends on the institution configuring a push provider; email delivery depends on SMTP being configured.
- **Calendar** (`GET /api/v1/me/calendar`): aggregated view of milestones, assessments, mentorship sessions and other dated items relevant to you.

---

## 2. Roles at a glance

| Role | What you mainly do |
| --- | --- |
| **Student** | Create and submit ideas; work on project stages, milestones, tasks and submissions; upload documents; use AI mentors; message teammates, mentors and supervisors; view published grades and appeal; apply for incubation and funding; maintain your Innovation Passport. |
| **Departmental Supervisor** | Review ideas; supervise assigned projects; approve or return milestones/stages; customise stages and assignments; grade submissions as supervisor; approve assessments; request revisions; recommend incubation; schedule mentorship sessions; view departmental analytics. |
| **External Mentor** | Guide assigned projects via discussions, messages, mentorship sessions and shared library resources. |
| **Assessment Panel** | Access projects from Stage 8 onward (or completed/incubating), submit panel assessments, view assessments/grades and approve assessments (not publish or moderate). |
| **Faculty Admin** | Faculty-wide oversight: review ideas, view faculty projects, recommend incubation, approve/moderate/publish assessments, export faculty/department analytics, review incubation applications and manage library resources. |
| **Idea Chancellor** | Institution-wide operations: manage supervisor/mentor assignments, override milestone approval with a recorded reason, reopen stages, customise stages, archive projects, manage rubrics and appeals, approve/moderate/publish assessments, manage funding opportunities, decide incubation and funding applications, verify startups, issue/verify passport entries and manage the library. |
| **University Management** | Read-only strategic view of projects, analytics, assessments and passports; participate in incubation/funding decisions; manage funding opportunities. Project visibility can be switched off by the `privacy.management_can_view_projects` setting. |
| **Super Administrator** | Everything above plus user/role management, university structure, system settings, AI configuration, audit logs, health and job monitoring. See [ADMIN_GUIDE.md](ADMIN_GUIDE.md). |

**Access rule of thumb:** if you cannot view a project or idea you are not part of, the platform returns "not found" instead of revealing that it exists. If you can view something but not perform an action, you receive `403 forbidden` naming the missing permission.

---

## 3. The student innovation journey

### 3.1 From idea to project

1. **Draft an idea** (`POST /api/v1/ideas`): choose a title, an active category (e.g. Technology & Software, Healthcare Innovation, Agricultural Innovation) and describe the problem, solution, target audience, expected impact, alternatives, differentiation, required resources, technical requirements and timeline. Set visibility (`private`, `team`, `supervisors`, `university`, `public`) and confidentiality (`standard`, `confidential`, `highly_confidential`). Attach supporting documents already uploaded to your document library.
2. **Complete mandatory fields before submitting:** problem statement, proposed solution, target audience, expected impact and differentiation must each be at least 20 characters, and the originality/IP declaration must be confirmed.
3. **Submit the idea** (`POST /api/v1/ideas/{id}/submit`). Submission:
   - creates your **project workspace** at Stage 1 with a generated project code and a full 10-stage roadmap;
   - assigns a departmental supervisor automatically (when `projects.auto_assign_supervisor` is enabled);
   - queues a **provisional AI idea analysis** for information only;
   - notifies supervisors. Only students (accounts with a student profile) can create ideas.
4. **Review outcome:** a reviewer records `approved` or `changes_requested` with notes. If changes are requested, edit the idea and resubmit. You track your ideas under **My Ideas**, where each shows its linked project.

> Ideas remain private to you unless you change their visibility. Confidential ideas are never shown in public endpoints.

### 3.2 Team, ownership and supervision

- **Team invitations:** invite teammates by email from the project team area (`POST /api/v1/projects/{id}/members/invitations`). Invitees accept or decline from **My Invitations** (`/invitations/mine`); invitations expire after 7 days. Project members can work on stage submissions, tasks, documents and discussions.
- **Ownership agreement:** record the ownership model (`student`, `joint`, `university`), student/university share percentages (0–100), notes and optionally attach a signed agreement document. A default ownership model is configured institution-wide.
- **Supervisors & mentors:** supervisors and mentors are assigned to your project (departmental supervisors are auto-assigned if enabled; the Idea Chancellor can also assign instructors/mentors). You can see them on the project overview; they see your project as long as they remain assigned.
- **Sources & feedback:** add references/evidence with verification status (`student_provided` until staff verify them). Supervisors, mentors and reviewers can leave feedback (comment, correction, approval, revision request, recommendation). The **Timeline** tab aggregates project activity.

### 3.3 The ten stages

Every project follows ten stages, each with default assignments, milestones, learning objectives and completion criteria:

| Stage | Name | Focus |
| --- | --- | --- |
| 1 | Idea Conception & Registration | Frame the problem, register the idea and project |
| 2 | Idea Validation | Validate the problem with real users/evidence |
| 3 | Research & Market Analysis | Research, market and competitor analysis |
| 4 | Business Model Development | Business Model Canvas / impact model and plan |
| 5 | Product Design & Technical Planning | PRD, technical architecture and prototype plan |
| 6 | Prototype & MVP Development | Build and demonstrate a working prototype/MVP |
| 7 | Testing & Evaluation | Test with users and evaluate feedback |
| 8 | Startup Formation & Business Readiness | Readiness, business/registration documents (final assessment begins; panel gains access) |
| 9 | Market Entry & Launch | Launch strategy and evidence |
| 10 | Growth & Investment Readiness | Pitch deck, growth plan and defence; completes the project |

**Stage flow for students:**

1. Open the current stage in **Roadmap**. Complete each **assignment** (submission with text, repo/demo links and uploaded documents) and each **milestone** ("Submit" with an optional note).
2. When every required assignment has a valid submission and every milestone is submitted, select **Submit stage**. The stage moves to `submitted` and supervisors are notified.
3. Your supervisor/approver can:
   - **Approve** the stage — requires every milestone to be approved (an authorised Idea Chancellor can override pending milestones with a recorded reason). Approving advances the project to the next stage and records a verified passport entry for every team member. Approving Stage 10 marks the project `completed`.
   - **Request revision** with notes — the stage moves to `revision_requested`; fix the work and resubmit.
4. A supervisor may **reopen** an approved stage when reassessment is needed; the project returns to that stage.

You receive notifications when feedback, revision requests, milestone decisions, stage approvals or requests for supervisor action occur. Only the current stage can be submitted.

**Assignments & submissions:** each submission records a version number, content, repo/demo URLs, attached documents and late flag. A submission that is awaiting review or approved cannot be resubmitted unless a revision is requested. Reviewers approve, request a revision or reject with notes; feedback types are recorded automatically.

**Documents:** upload files to a project (`POST /api/v1/documents`) with title, description and visibility (`private`, `team`, `supervisors`, `university`). Files are stored under sanitized/generated keys and downloaded only through access-controlled endpoints. Maximum size is set by the institution (default 25 MB) and extensions must be on the allowed list (documents, images, video, audio, archives and technical file formats).

**Tasks:** team members create and update tasks (status `todo`, `in_progress`, `completed`, `cancelled`; priority; optional stage, milestone, due date and assignee).

### 3.4 AI mentors

- **AI agents:** ten specialist agents are available — Idea Analyst, Research Assistant, Market Research Analyst, Business Strategy Advisor, Product Development Coach, Technical Mentor, Financial Planning Advisor, Marketing Strategist, Startup Development Advisor and Academic Learning Assistant. Each is active for specific stages (visible in the agent list).
- **Conversations:** start a project conversation with an agent, send messages (up to 6,000 characters) and read history. You can also consult an agent one-off from your current stage. Project context (up to ~7,000 characters) and recent messages are shared to ground answers.
- **Default AI is built-in and private:** the local deterministic mentor gives structured guidance without external calls. If the institution enables OpenRouter or another compatible provider, answers may come from that external model; when it is unavailable or over budget, the system falls back to the local mentor.
- **AI suggestions are advisory only:** project analyses, AI submission evaluations and feedback are clearly labelled provisional (`ai_suggested`). They can never be approved as official assessments or automatically alter grades. Supervisors receive an alert if a submission shows an AI **integrity flag**; a human decides what happens next.
- **Usage limits:** per-user daily token limits, per-provider budgets and an institutional monthly budget apply. When a limit is reached you receive `ai_usage_limit_exceeded` (HTTP 429) and can continue with the local mentor. View your usage under AI usage.
- **What staff can see:** project members can see conversations; supervisors/faculty/chancellor with `ai:view_conversations` can inspect conversations for projects they can access. Mentors do not automatically get access to AI conversations.

### 3.5 Research & Knowledge Centre (library)

The library contains curated resources (templates, guides, research papers, case studies, funding guides, …) filtered by category, stage, role and visibility. Search (`GET /api/v1/library/search` or AI library search) combines lexical database search with semantic embeddings when Qdrant is configured; you only ever see resources available to you. Project-linked references also feed project search.

### 3.6 Assessments, grades and appeals

- **Human assessments:** supervisors (`assessor_type=supervisor`) grade submissions against the active rubric (default criteria: originality 10, research 15, business model 10, product design 20, prototype 15, testing 10, progress 10, presentation 10). Each criterion is scored 0–100; a completeness figure shows how much of the rubric is covered.
- **Panel assessments:** a panel member (`assessor_type=panel`) can assess projects from Stage 8 onward or completed/incubating projects.
- **Workflow:** an assessment is `submitted` and can be approved or rejected by an approver; approved assessments feed grade computation.
- **Grades:** when a submission has approved assessments covering every rubric criterion, staff compute the grade (weighted percentage and completeness). The grade lifecycle is `draft` → `approved` → `published` → `locked`. Grade approval requires at least 99.99% completeness. Only **published** (and, when a semester is locked, **locked**) grades are visible to students under **My Grades**, unless the student has permission to view drafts.
- **Moderation:** an approved or published grade may be moderated with a new percentage, letter and reason; every change is stored in the moderation trail and audit log.
- **Publication:** approved grades are published by authorised staff. You receive a notification when your grade is published.
- **Appeals:** you can submit one open appeal at a time on a published or locked grade with a reason (at least 10 characters) and optional evidence. Authorised staff (Idea Chancellor) resolve appeals as `accepted` or `rejected` with a written resolution; an accepted appeal may include a new percentage, which is applied to the grade and recorded in the moderation history. Resolving an appeal with a new percentage is blocked while the grade or its semester is locked (`grade_locked` / `semester_locked`).
- **Semester lock:** when the semester is locked, grade and assessment changes are frozen (`semester_locked`); published grades become `locked`. Students can still submit appeals on locked grades, but score adjustments are blocked until the semester is unlocked.

### 3.7 Incubation and funding

- **Incubation application:** once your project reaches **Stage 8** (or is completed/incubated), create or update an incubation application (motivation, readiness summary, cohort, supporting documents) and **submit** it. Submission runs the deterministic **readiness assessment** (stage progression 30%, milestone completion 15%, assignment deliverables 20%, evidence/documentation 15%, startup profile completeness 10%, registration verification 10%) and stores the score and breakdown.
- **Recommendation & decision:** authorised staff review the application and recommend it only if the readiness score meets the configured minimum (default 60%). The Idea Chancellor or University Management then approves or rejects incubation, with notes. Approved projects move into incubation and receive notifications/audit entries.
- **Startup profile:** from the project's startup area, maintain company name, summary, sector, registration status/evidence, website, team and traction details. Staff with `startups:verify` (Idea Chancellor) verify the business registration; public/project views mark verification status honestly (`verified` only with staff verification).
- **Investor interests:** staff with incubation-management permission can record and update investor interest records (status, notes) against a startup profile; these are not public.
- **Funding opportunities:** browse open funding opportunities (`GET /api/v1/funding-opportunities`), open one and **apply** with a short proposal/notes and optional documents. Staff decide applications (`approved`/`rejected` / other configured decision) and notify you.

### 3.8 Innovation Passport

- Every student has an **Innovation Passport** (`GET /api/v1/passport/me`) with headline, bio, education/startup context and a share token.
- **Entries** include:
  - Verified entries issued by the university (e.g. stage completions automatically added when a stage is approved, plus awards, certificates, leadership, competitions, publications, recognition added by staff).
  - Self-reported entries you add: competition, publication, award, certification, course, event, project or other. You can edit/delete self-reported entries; university-verified entries are read-only (you may still change their visibility).
- **Visibility:** passport-level `private`, `link` (anyone with the share link) or `public`; each entry has its own public/private flag. Public/link pages show only entries marked public.
- **Share & export:** your share URL is `{WEB_URL}/p/{share_token}`. You can view a public passport and download a **PDF** with QR verification links (`/passport/me/pdf`, `/passport/public/{share_token}/pdf`), and toggle entry visibility.
- **Public verification:** anyone with a verification code (or QR link `{WEB_URL}/verify/{code}`) can confirm a university-issued credential via the public verify endpoint; only code, entry type/title, issue date and verification status are returned.

---

## 4. Role guides

### 4.1 Departmental Supervisor

1. **Ideas:** review submitted ideas (`GET /api/v1/ideas?status=submitted`) and approve or request changes with notes.
2. **My projects:** see projects assigned to you. Open a project to view roadmap, submissions, documents, discussions, feedback, ownership, sources and timeline.
3. **Roadmap:**
   - Review submissions (`/assignments/{id}/submissions`, `/submissions/{id}/review`) — approve, request revision or reject with notes.
   - Submit milestones are approved or returned for revision from the milestone panel.
   - Approve a submitted stage (all milestones must be approved) or request a stage revision with notes; reopen approved stages when reassessment is required.
   - **Customise stage** (stage customisation permission): adjust learning objectives, completion criteria, custom requirements and add milestones; create/edit/delete unapproved milestones and manage assignments for the current or upcoming unlocked stages.
   - Leave project feedback, issue corrections and verify student-provided sources.
4. **Assessments:** create a supervisor assessment on a submission using the active rubric — either manually or starting from an AI suggestion (AI suggestions cannot be submitted/approved directly; save your own assessment). Submit it for approval. Supervisors with `assessments:approve` can approve assessments; publishing and moderation are handled by faculty/chancellor roles.
5. **Readiness:** recommend a project for incubation when it is ready (after reviewing the project's progress).
6. **Mentorship:** schedule mentorship sessions with students/mentors (title, agenda, time, duration, link/location) and update their status/notes.
7. **Analytics:** view department analytics for departments in your scope. Your project access is limited to assigned projects; no access to grades for unassigned students.

### 4.2 External Mentor

- See **assigned projects** only. You can view the project overview, roadmap (read-only), documents shared with supervisors/team, discussions, sources and timeline.
- Participate in **project discussions**, direct **message threads** (with optional document attachments), and **mentorship sessions** (create/update sessions where you are the mentor or a participant).
- Use the **library** and AI library search within your role permissions. Mentors do not grade submissions and cannot access AI conversations or assessments unless given additional roles.

### 4.3 Assessment Panel

- Panel members gain access to projects once they reach **Stage 8**, or are **completed/incubating**.
- Review project work and submit **panel assessments** against the active rubric (`assessor_type=panel`). Panel members can view all assessments for accessible projects and, with `assessments:approve`, approve submitted assessments. Moderation, publication, grade computation and appeals resolution are reserved for faculty/chancellor/management roles (Idea Chancellor for appeals).
- View project grades and assessment details within your accessible scope.

### 4.4 Faculty Admin

- **Projects & ideas:** see projects and ideas in your faculty; review ideas and recommend projects for incubation.
- **Assessments & grades:** view all assessments/grades in scope; approve submitted assessments; moderate approved or published grades (with reason and new percentage); publish approved grades. You cannot compute grades for projects outside scope.
- **Incubation:** review incubation applications in scope and record recommendations (final approval/rejection is done by University Management / Idea Chancellor).
- **Analytics:** view faculty/department analytics and **export reports** as CSV, Excel (`.xlsx`) or PDF.
- **Library:** manage library resources (upload files or links, set category, tags, roles and stage numbers, visibility, reindex embeddings).

### 4.5 Idea Chancellor

The Idea Chancellor has institution-wide operational permissions in addition to the above:

- **Command centre:** open **Administration → Admin Console → Overview** (`/app/admin`) for the shared admin/Idea Chancellor dashboard: live KPI cards, oversight queues (ideas, stages, assessments, grades, appeals, incubation, funding, startup verification, at-risk projects) with links straight into each workflow, and quick links to every module your role can use. Platform configuration tabs and the audit log are not available to this role.
- **Project administration:** assign or remove **supervisors** and **mentors** on any project, customise stages, override pending milestones when approving a stage (a reason is mandatory and audited), reopen approved stages, archive projects with a reason, and view/download documents across projects (except other users' private documents).
- **Assessment leadership:** manage rubrics (create new versions, edit inactive drafts, activate a rubric), manage grade-scale information, approve/reject assessments, compute grades, approve, moderate and publish grades, and resolve student appeals (including adjusting grades, even on locked grades where policy allows, with moderation history).
- **Incubation & funding:** review and decide incubation applications, manage funding opportunities (create/update) and decide funding applications.
- **Startups & passport:** verify startup registration evidence, issue verified passport entries to students (award, certificate, completion, leadership, competition, publication, recognition, other), view passports and verify entries.
- **Library:** manage resources and categories.

### 4.6 University Management

- Read-only strategic access: projects (if `privacy.management_can_view_projects` is enabled), analytics at university/department level with CSV/Excel/PDF export, assessments and grades, and Innovation Passports.
- Participate in **incubation and funding decisions** (approve/reject incubation applications and funding applications, manage funding opportunities).
- You do not edit project work, stage decisions, rubrics, grades, users or settings.

---

## 5. Troubleshooting & FAQ

| Symptom / message | Meaning and what to do |
| --- | --- |
| `401 invalid_credentials` | Wrong email or password. Use password reset or ask an administrator. |
| `401 refresh_token_reused` | Your session token was already used to refresh (possible reuse). All sessions are revoked; sign in again. |
| `403 mfa_enrollment_required` | Your privileged role requires MFA. Complete MFA setup/enable in account security, then sign in again. |
| `403 registration_disabled` | Student self-registration is switched off; ask the administrator to create your account. |
| `403 forbidden` with missing permissions | Your roles do not include that action. Contact an administrator if you believe you need an additional role. |
| `404 project_not_found` | The project does not exist or is outside your permitted scope. |
| `409 changes_requested` / idea locked | Only draft or changes-requested ideas can be edited/resubmitted. |
| `409 stage_requirements_incomplete` | Submit all required assignments and every milestone before submitting the stage. |
| `409 milestones_not_approved` | Every milestone must be approved before stage approval (only an authorised Idea Chancellor can override with a reason). |
| `409 ai_suggestion_cannot_be_approved` | AI suggestions are advisory; create and submit your own human assessment. |
| `409 grade_locked` / `semester_locked` | The grade's semester is locked; assessment and grade changes (including score changes from appeals) are blocked until an administrator unlocks it. You can still submit an appeal on a published or locked grade. |
| `429 rate_limited` | Too many requests in a minute from your network. Slow down and retry after the `Retry-After` time. |
| `429 ai_usage_limit_exceeded` | You reached your daily AI token limit; continue with the local mentor or try again later. |
| Password reset email not received | Email delivery (`SMTP_HOST`) may not be configured; ask an administrator to reset your password. |
| Push notifications not arriving | Push requires a configured provider and an active registered device token; check notification preferences and device registration. |
| Grade/AI feedback not visible | AI feedback is provisional and only a guide; official grades appear after approval and publication. |

For administrator tasks (users, CSV import, structure, settings, AI configuration, audit, health), see [ADMIN_GUIDE.md](ADMIN_GUIDE.md).
