# Mobile Application Guide

The AUST Innovation mobile app (`apps/mobile`) is an Expo SDK 52 / React Native 0.76 client built with expo-router. It shares the same FastAPI backend and authorization model as the web client, so a user's roles, permissions and data are identical across both clients.

> **Verification note:** TypeScript checking (`tsc --noEmit`), the offline-queue unit tests (`npm test`) and dependency installation were run in the authoring environment (Windows, Node 24). The app was **not** launched on an Android/iOS device or emulator there, so native rendering, push delivery, document picker and file sharing should be smoke-tested on real targets before launch.

---

## 1. Running the app

Prerequisites: Node.js 22+, npm, the Expo Go app (or Android Studio / Xcode simulator) and a running API (`apps/api`).

```powershell
cd apps/mobile
Copy-Item .env.example .env
npm.cmd install
npm.cmd start
```

Then scan the QR code with Expo Go or press `a`, `i` or `w` for Android, iOS (macOS) or web.

### API URL configuration

Set `EXPO_PUBLIC_API_URL` in `apps/mobile/.env`:

| Target | URL |
| --- | --- |
| Web, iOS simulator | `http://localhost:8000/api/v1` |
| Android emulator (AVD) | `http://10.0.2.2:8000/api/v1` |
| Physical phone on the same Wi-Fi | `http://<computer-LAN-IP>:8000/api/v1` |
| Production | `https://api.your-university.example/api/v1` |

If testing on a physical device, start the API with `--host 0.0.0.0` (and ensure the firewall allows the port). The default `CORS_ORIGINS` in `.env.example` includes `http://localhost:8081` and `http://localhost:19006` for the Expo web target; add your origin if it differs. Cleartext HTTP is enabled for local Android development (`usesCleartextTraffic`); use HTTPS in production.

### Scripts

```powershell
npm.cmd run typecheck   # tsc --noEmit
npm.cmd test           # offline queue unit tests (tsx --test)
npm.cmd run web        # run in a browser
npm.cmd run android    # launch on Android emulator/device
npm.cmd run ios        # launch on iOS simulator (macOS)
```

---

## 2. Architecture

```
app/                         expo-router file-based routes
  _layout.tsx                Root layout: AppProviders, auth guard, MFA enrolment guard, push-tap navigation
  index.tsx                  Boot splash; redirects to /login or /(tabs)
  login.tsx                  Password sign-in + TOTP MFA challenge
  (tabs)/
    _layout.tsx              Bottom tabs: Home, Ideas, Projects, Passport, More
    index.tsx                Dashboard
    ideas.tsx                My ideas + reviewer queue
    projects.tsx             Project list with search/filters
    passport.tsx             Own passport or staff issuance mode
    more.tsx                 Account hub and links
  idea/new.tsx, idea/[id].tsx
  project/[id].tsx           Project workspace with Overview/Roadmap/Assignments/AI tabs
  notifications.tsx          Inbox, preferences, push devices
  offline.tsx                Queue/draft manager
  profile.tsx                Profile, password, MFA, records, sign-out
  calendar.tsx               Aggregated deadlines
  grades.tsx                 Published official grades and project progress
src/
  api/                       client.ts (fetch, auth refresh, upload, errors), session.ts, types.ts
  providers/                 AppProviders, AuthProvider, ToastProvider, OfflineProvider
  components/ui.tsx          Shared design-system primitives
  components/project/        Overview, Roadmap, Assignments, AI Mentor tabs
  components/idea-form.tsx   Shared idea form fields and validation
  components/list-cards.tsx  Idea and project cards
  lib/                       format.ts, status.ts, misc.ts, offlineQueue.ts, offlineQueue.test.ts
  hooks/use-action.ts        Busy-state + toast wrapper for async actions
  theme.ts                   Colours, spacing, typography, tones
```

### Authentication and sessions

- `POST /auth/login` returns either an `AuthTokensResponse` or `{ mfa_required: true, mfa_token }`. The login screen then asks for the 6-digit TOTP code and calls `POST /auth/mfa/verify`.
- Tokens and the cached user are stored in AsyncStorage via `src/api/session.ts`. Requests attach `Authorization: Bearer <access_token>`.
- On `401`, the client attempts a single refresh (`POST /auth/refresh`) with the stored refresh token, persists the rotated pair and retries the request. Refresh-token reuse/revocation clears the session and returns the user to `/login`.
- **Forced MFA enrolment:** if a privileged user has no MFA enabled and the server requires it (`REQUIRE_MFA_FOR_PRIVILEGED=true` or `security.require_mfa_for_privileged`), login returns `mfa_enrollment_required: true`. The root layout restricts navigation to `/profile?enroll=1` until the user sets up TOTP; enabling MFA calls `completeMfaEnrollment()` to clear the restricted flag.
- Roles, permissions and profile data come from `/auth/me`; permission checks in the UI use `hasPermission(user, "...")` from `src/lib/status.ts`. The server enforces all authorization; the mobile UI merely reflects it.

### Navigation model

- Root guard: unauthenticated users → `/login`; authenticated users on `/login` or `/` → `/(tabs)`.
- Tabs: Home, Ideas, Projects, Passport, More.
- Detail screens are stack routes with `PageHeader` back buttons (`router.back()`).
- Deep links from notifications are mapped by `mapNotificationLink()` (`src/lib/status.ts`): web-style links such as `/app/projects/{id}` become `/project/{id}` (preserving tabs/idea/grade links where supported).
- Push notification taps (native) open the matching route via a notification response listener in `app/_layout.tsx`.

---

## 3. Screen-by-screen features

### Home (`app/(tabs)/index.tsx`)

Greeting, quick stats/actions for roles, unread notifications, calendar items and active projects. Student summary uses `GET /analytics/my-summary` when the user has `analytics:view_own`.

### Ideas (`app/(tabs)/ideas.tsx`, `app/idea/new.tsx`, `app/idea/[id].tsx`)

- **My ideas**: `GET /ideas/mine`; draft, submitted, under review, approved, changes requested states with status badges.
- **Review queue** (requires `projects:review`, linked from Home/More/ideas): `GET /ideas?status=...` with pagination.
- **New idea** (students): `GET /university/categories`; validates required core fields; saves as draft (`POST /ideas`) or saves and submits (`POST /ideas/{id}/submit`). Visibility options: `private`, `team`, `supervisors`, `university`, `public`; confidentiality: `standard`, `confidential`, `highly_confidential`. The form blocks `public` visibility when confidentiality is not `standard`, and confidential ideas are never exposed publicly.
- **Idea detail**: owner can edit while `draft` or `changes_requested` (`PATCH /ideas/{id}`) and submit; reviewers with `projects:review` record `approved` or `changes_requested` with notes (`POST /ideas/{id}/review`; notes are required for changes requested by the client and server). Approved ideas link to the created project (`/project/{id}`).

### Projects (`app/(tabs)/projects.tsx`, `app/project/[id].tsx`)

- List: `GET /projects` with search, status (`active`/`completed`) and incubation filter; paginated. When offline, the last cached page remains visible and a banner links to the offline queue.
- Project workspace tabs:
  - **Overview**: project code/status/stage, summary, team members, supervisors, mentors, ownership, academic integrity notice; shortcuts to Roadmap/Assignments/AI Mentor.
  - **Roadmap** (`src/components/project/roadmap-tab.tsx`): `GET /projects/{id}/stages`; stage pills; milestones, assignments and requirements. Actions:
    - Stage: submit (`POST /projects/{id}/stages/{n}/submit`), approve (`.../approve`, optional force override for `projects:override_milestone` with reason), request revision (`.../request-revision`, notes min 3), reopen (`.../reopen`).
    - Milestone: submit (`POST /milestones/{id}/submit`), approve (`.../approve`), request revision (`.../request-revision`, notes min 3).
  - **Assignments** (`src/components/project/assignments-tab.tsx`): assignments + submissions. Submission composer (`POST /assignments/{id}/submissions` with `{content, repo_url, demo_url, document_ids}`) with local draft autosave, offline queueing on network failure/offline, and document attachment via `expo-document-picker` + multipart `POST /documents` (`file,title,category=general,visibility=supervisors,project_id,stage_number`). Reviewers with `project.viewer.can_review` can approve/request revision/reject (`POST /submissions/{id}/review`; notes required unless approved). Advisory AI evaluation (`POST /submissions/{id}/ai-evaluate`) shows a clearly labelled provisional result modal.
  - **AI Mentor** (`src/components/project/ai-tab.tsx`): active agents (`GET /ai/agents`), conversations (`GET/POST /ai/conversations?project_id=...`), messages (`GET/POST /ai/conversations/{id}/messages` with a 120 s timeout), citations and an advisory disclaimer; `POST /ai/projects/{id}/analyze` runs project analysis. If the backend is unavailable or a remote AI fails, the app shows a non-blocking notice (the backend falls back to its local deterministic mentor).

### Innovation Passport (`app/(tabs)/passport.tsx`)

- **Student mode**: `GET /passport/me` displays passport number, headline/bio/visibility, entries, published grades and projects. Students can edit profile (`PUT /passport/me`), add self-reported entries (`POST /passport/me/entries`; types competition, publication, award, certification, course, event, project, other), toggle entry visibility (`POST /passport/me/entries/{id}/visibility`), delete unverified self entries (confirmed alert), share the public URL using the native share sheet, and download/share the PDF (`GET /passport/me/pdf`; web uses a blob download, native downloads with expo-file-system and opens the share sheet).
- **Staff issuance mode** (requires `passport:issue`): search students via `GET /directory/users?role=student&q=...`, then `POST /passport/students/{student_id}/entries` with staff-verifiable types (award, certificate, completion, leadership, competition, publication, recognition, other). These entries are marked verified.
- Other staff roles see an explanatory empty state; they can still use the web passport screen.

### Grades (`app/grades.tsx`)

Requires `analytics:view_own`. Shows `/analytics/my-summary`: published grade count, average percentage, per-grade score/letter/grade point/status, and project progress (stages approved, pending assignments/milestones). A prominent notice states that only official grades published by authorised humans appear and that AI feedback never counts as a grade. Users without the permission get an explanatory empty state.

### Calendar (`app/calendar.tsx`)

`GET /me/calendar?include_funding=true` returns aggregated items (assignments, milestones, stage deadlines, tasks, mentorship sessions, funding deadlines). Items are grouped by day, filterable by kind, show overdue/status badges and link to the project workspace where applicable.

### Notifications (`app/notifications.tsx`)

Three tabs:

- **Inbox**: paginated list (`GET /notifications?page=&page_size=20&unread_only=&type=`), unread-only toggle, type filter, mark one/all read (`POST /notifications/{id}/read`, `POST /notifications/read-all`), and tap-to-navigate through mapped links. Offline banner explains cached viewing.
- **Preferences**: `GET/PUT /notifications/preferences` toggles in-app/email/push and mutes notification types. Server-provided `notes` explain that email/push delivery depends on institution configuration; muted types still appear in the inbox.
- **Devices**: normalizes `GET /devices` as `{ devices, push_configured }`. Shows whether push delivery is configured; registers the device using an Expo push token (`POST /devices` `{token, platform, device_name}`), lists active/inactive devices and removes them (`DELETE /devices/{encoded token}`). Push registration requires a native build and an EAS project ID (see §5).

### Profile & security (`app/profile.tsx`)

- Edit display name and phone (`PATCH /auth/me`, fields trimmed; phone can be cleared).
- Change password (`POST /auth/change-password` `{current_password, new_password}`; backend requires ≥8 chars with letter+digit; the screen enforces ≥10 chars and confirmation, then signs out because all refresh tokens are revoked).
- MFA: setup (`POST /auth/mfa/setup` returns secret + `otpauth://` URI; shown for manual entry into an authenticator app), enable (`POST /auth/mfa/enable` with 6-digit code), disable (`POST /auth/mfa/disable` with password + code). Privileged roles required to use MFA cannot disable it; the server returns 409 and the UI displays the error.
- Shows student/staff academic record, roles, verified/MFA status, links to notifications/offline tools and sign-out confirmation.

### More (`app/(tabs)/more.tsx`)

Account card, menu links to Notifications (with unread count), Calendar, Grades, Offline queue/drafts, profile/security, app version, API endpoint, and sign out. A short integrity note states that AI is advisory and confidential ideas are not public.

### Offline queue & drafts (`app/offline.tsx`)

See §4. Also reachable from More and from the project assignment tab.

---

## 4. Offline drafts and submission queue

`src/lib/offlineQueue.ts` is a pure TypeScript module with no React Native imports, making it unit-testable with Node's test runner (`src/lib/offlineQueue.test.ts`, executed through `tsx --test`).

- **Storage:** `OfflineProvider` uses AsyncStorage keys scoped per user id: `aust.mobile.submissionQueue.v1.<uid>` and `aust.mobile.submissionDrafts.v1.<uid>`. Signing out clears in-memory state; data is never shared between accounts on the same device.
- **Drafts:** the assignment composer saves `{assignmentId, content, repoUrl, demoUrl, updatedAt}` locally as the user types. Drafts can be discarded from the offline screen.
- **Queue:** when submitting while offline (or when the request fails with a network error), the provider enqueues `{assignmentId, projectId, assignmentTitle, stageNumber, payload}`. Submitting again for the same assignment while an unsynced item exists replaces it instead of duplicating; synced history is retained separately.
- **Sync engine:** `syncQueue` processes pending items in FIFO order. Retryable failures (network, 408, 429, 5xx) halt the queue and keep ordering for the next attempt; non-retryable failures (validation/authorization) mark the item `failed` and continue. Items interrupted while `syncing` are recovered to `pending` on reload.
- **Auto-sync:** the provider listens for connectivity changes (expo-network) and app foregrounding, and exposes `syncNow`, `retryItem`, `removeItem`, `clearSynced`, `summary`, `lastSyncAt` and `lastSyncResult`.
- **UI:** `app/offline.tsx` shows online/offline status, pending/failed/drafts/synced counts, last sync result, each queued submission with status, attempts, error/detail and open-project/discard/retry actions, and local drafts with preview and modify/clear links. Files (documents) cannot be uploaded while offline; the composer warns the user.

Tests cover FIFO order, replacement/deduplication, retryable halting, non-retryable continuation, thrown errors, sync only pending items, progress callbacks, retry/remove/clear helpers and corrupt-state recovery.

---

## 5. Push notifications and native notes

1. Backend: set `PUSH_PROVIDER=expo` and run the worker (`EAGER_JOBS=false` in production) so `send_push` jobs reach Expo's push API. `GET /devices` reports `push_configured` based on this setting.
2. App config: `app.json` includes the `expo-notifications` plugin. To obtain an Expo push token, configure an EAS project ID (`expo.extra.eas.projectId`, typically via `eas init` or `eas build`). The Devices tab shows an actionable error when it is missing.
3. Build: remote push requires a development/production build on Android (FCM) and iOS (APNs credentials). Expo Go cannot receive remote push for the app's own project; the in-app inbox and all other features work there.
4. Notification handler: foreground notifications are configured in `app/_layout.tsx` to show an alert without sound/badge; taps route through `mapNotificationLink`. If `PUSH_PROVIDER=none`, device registration can still succeed but is stored without delivery; the UI clearly says so.

Native dependencies used: `expo-notifications`, `expo-document-picker`, `expo-file-system`, `expo-sharing`, `expo-network`, `expo-web-browser`, AsyncStorage, gesture-handler, safe-area-context, react-native-screens and `@expo/vector-icons`.

---

## 6. Testing and verification

```powershell
cd apps/mobile
npm.cmd run typecheck
npm.cmd test
```

- `typecheck` runs strict TypeScript over the app and shared modules.
- `test` runs the offline-queue suite (see `src/lib/offlineQueue.test.ts`). Last verified result: **17 passing tests** (see `DEVELOPMENT_STATUS.md` for the final run date).

Optional native smoke checks (not run in the authoring environment):

1. `npx.cmd expo-doctor` for dependency/config diagnostics.
2. Launch on Android emulator and Expo Go with `EXPO_PUBLIC_API_URL=http://10.0.2.2:8000/api/v1` (or LAN IP for a device); sign in as the demo student and open Home → Ideas → Projects.
3. Create an idea draft, submit it, review it as supervisor on web or mobile.
4. Open a project → Roadmap, submit a milestone/assignment; toggle airplane mode, queue a submission, reconnect and verify sync in More → Offline queue.
5. Open AI Mentor and send a message; confirm citations/advisory label.
6. Enable MFA on Profile, sign out, sign back in with an authenticator code.
7. Download/share the Innovation Passport PDF.
8. Devices tab → register (if EAS project ID configured) and verify `GET /devices` shows the token; only after `PUSH_PROVIDER=expo` is configured should pushes arrive.

---

## 7. Scope and known limitations

- **Covered in mobile:** authentication/MFA, dashboard, ideas (create/review), projects + roadmap + assignments + AI mentor, Innovation Passport (own + staff issuance), grades summary, calendar, notifications/preferences/devices, offline queue/drafts, profile/password/MFA.
- **Web-only workflows:** full admin console (users/CSV import, university structure, curriculum/rubrics/grade scale, AI provider and agent configuration, audit/jobs/usage), analytics exports, incubation/funding management, startup verification, library management, grade compute/approve/publish/moderation/appeals, direct messages threads, and project setup (team invitations, ownership, supervisors/mentors, feedback/sources).
- **Not run on a device here:** native UI flows, document picker, file share/download, push notifications and offline connectivity detection were verified by typechecking and unit logic only. Treat device smoke testing as a required pre-release step.
- **Token storage:** native uses AsyncStorage, not Keychain/Keystore-backed secure storage. This is acceptable for a development/demo build; for high-assurance production consider expo-secure-store.
- **Web target:** supported for development convenience, but browser APIs (e.g. PDF blob download, share sheet availability) vary; native is the primary target.
- **No background sync:** queued submissions sync when the app is active and online (connectivity change/foreground/manual refresh). Background fetch/background tasks are not implemented.

For backend endpoint shapes, see [`API_DESIGN.md`](API_DESIGN.md) and [`openapi.json`](openapi.json). For setup/deployment of the API and web app, see the root [`README.md`](../README.md) and [`DEPLOYMENT.md`](DEPLOYMENT.md).
