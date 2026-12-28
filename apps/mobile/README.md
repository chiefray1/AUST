# AUST Innovation — Mobile App

Expo SDK 52 / React Native 0.76 / expo-router mobile client for the AUST Innovation & Startup Development Ecosystem. It shares the FastAPI backend (`apps/api`) with the web client. Students, supervisors, mentors, panels and administrators use the same account and permissions as on the web.

## Quick start

Prerequisites: Node.js 22+, npm, the Expo Go app (or an Android/iOS simulator) and a running API.

```powershell
cd apps/mobile
Copy-Item .env.example .env    # set EXPO_PUBLIC_API_URL (see below)
npm.cmd install
npm.cmd start
```

Then scan the QR code with Expo Go or press `a` / `i` / `w` for Android, iOS (macOS only) or web.

### Choosing `EXPO_PUBLIC_API_URL`

| Target | Value |
| --- | --- |
| Web, iOS simulator | `http://localhost:8000/api/v1` |
| Android emulator (AVD) | `http://10.0.2.2:8000/api/v1` |
| Physical phone (Expo Go) | `http://<your-computer-LAN-IP>:8000/api/v1` (phone and computer on the same network) |
| Production | `https://api.your-university.example/api/v1` |

The API must be reachable from the device; if the API is bound to `127.0.0.1` only, a physical phone cannot connect. Start Uvicorn with `--host 0.0.0.0` for device testing, and add your Expo/device origin to `CORS_ORIGINS` when using the web target.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm.cmd start` | Start the Expo dev server |
| `npm.cmd run android` / `ios` / `web` | Start on a specific target |
| `npm.cmd run typecheck` | Strict TypeScript check (`tsc --noEmit`) |
| `npm.cmd test` | Unit tests for the offline submission queue (`tsx --test`) |

## What is implemented

- **Authentication** — email/password sign-in, TOTP MFA challenge, forced MFA enrolment for privileged roles (when `REQUIRE_MFA_FOR_PRIVILEGED=true`), session persistence in AsyncStorage, refresh-token rotation and automatic sign-out on expiry.
- **Home dashboard** — greeting, unread notifications, role-aware shortcuts, student summary stats and active projects.
- **Ideas** — student idea creation/submission (`/idea/new`), own ideas, reviewer queue, detail/review screen (`/idea/[id]`) with owner editing and reviewer decisions.
- **Projects** — role-scoped project list with filters and search (works offline against the last cached page), plus `/project/[id]` with tabs: Overview, Roadmap, Assignments and AI Mentor.
  - Roadmap: stage timeline, milestones, requirements, submit/approve/request revision/reopen actions.
  - Assignments: submission composer with local drafts, offline queue, document upload, reviewer decisions and advisory AI evaluation.
  - AI Mentor: agent list, conversations, messages and project analysis. AI output is advisory only; AI never publishes official grades.
- **Innovation Passport** — own passport (profile, entries, visibility, share link, PDF download/share), published grades and projects. Staff with `passport:issue` can search students and issue entries.
- **Grades** (`/grades`) — official published grades and project progress from `/analytics/my-summary`, with a clear advisory-only AI notice.
- **Calendar** (`/calendar`) — aggregated deadlines, milestones, mentorship sessions and funding opportunities from `/me/calendar`.
- **Notifications** (`/notifications`) — inbox with read receipts, per-type preferences with honest channel availability notes, and push device registration (Expo push token) with device list/removal.
- **Profile & security** (`/profile`) — edit name/phone, change password, set up/enable/disable TOTP MFA, view roles/records and sign out.
- **More** — account hub linking notifications, calendar, grades, offline queue and profile.
- **Offline queue & drafts** (`/offline`) — queued assignment submissions with status/retry/discard and locally saved drafts.

The full-screen list is in `app/`; shared UI primitives are in `src/components/ui.tsx`.

## Offline queue & drafts

`src/lib/offlineQueue.ts` is a pure TypeScript module (unit-tested, no React/Expo imports) that manages a per-user queue and drafts in AsyncStorage. When the device is offline or a submission request fails with a network error, the assignment submission is stored locally and retried automatically when connectivity returns or the app comes to the foreground. Server-rejected items (validation/authorization errors) are marked `failed` and need attention; retryable/network failures keep the queue order intact. Files cannot be uploaded offline.

Run the queue tests with `npm.cmd test`.

## Push notifications

Push delivery is optional and controlled by the backend:

1. Set `PUSH_PROVIDER=expo` on the API (and keep valid Expo push tokens registered through More → Notifications → Devices).
2. Set an EAS project ID in `app.json` under `expo.extra.eas.projectId` (normally via `eas init`) so `Notifications.getExpoPushTokenAsync` can obtain a token. The app deliberately shows an actionable error if no project ID is configured.
3. Build a development/production build for native push. Expo Go on Android SDK 52 supports local notifications but remote push requires a development build; the in-app inbox always works.

If `PUSH_PROVIDER=none`, the Devices tab explains that devices can be registered but delivery is inactive. The API endpoint `GET /devices` returns `{ devices, push_configured }`.

## Known limitations

- The app was typechecked and its pure offline-queue logic was unit-tested in the authoring environment; it was **not** run on a physical Android/iOS device or emulator there. Native UI and push behaviour should be smoke-tested on target devices.
- The mobile client covers the student journey, supervision reviews, AI mentorship, passport and account tools. Full administration, analytics exports, incubation management, library management, rubrics and grade approval workflows are only in the web client.
- The web target is convenient for development; secure token storage on native uses AsyncStorage (not a hardware-backed keystore). Do not store production secrets on devices.
- The app needs a reachable API URL; see the table above.

## Related docs

- [Mobile guide](../../docs/MOBILE.md)
- [Root README](../../README.md)
- [API design](../../docs/API_DESIGN.md)
- [Deployment](../../docs/DEPLOYMENT.md)
