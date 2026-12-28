# AUST Innovation — Web Client

Next.js 15 (App Router) / React 19 / TanStack Query / Tailwind CSS 4 client for the AUST Innovation & Startup Development Ecosystem. It talks to the FastAPI backend in `apps/api` over `/api/v1` and uses the same API as the Expo mobile app.

## Quick start

Prerequisites: Node.js 22+ and a running API (see the root `README.md`).

```powershell
cd apps/web
Copy-Item .env.example .env.local   # NEXT_PUBLIC_API_URL=http://localhost:8000/api/v1
npm.cmd install
npm.cmd run dev
```

Open <http://localhost:3000>. The API's default `CORS_ORIGINS` allows this origin.

If port 3000 is already used by another app, run on another port with `npm.cmd run dev -- -p 3100` (or `npm.cmd run start -- -p 3100` for the production build), set `NEXT_PUBLIC_API_URL` in `.env.local` to wherever the API is reachable (for example `http://localhost:8110/api/v1`), and add `http://localhost:3100` to the API's `CORS_ORIGINS`. The same overrides are supported by Docker Compose through `WEB_PORT`, `API_PORT` and `NEXT_PUBLIC_API_URL` in the repo-root `.env`.

## Environment

| Variable | Default | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000/api/v1` | Base URL including the `/api/v1` prefix. In Next.js, `NEXT_PUBLIC_*` values are inlined into the browser bundle at **build time**. |

## Scripts

| Command | Purpose |
| --- | --- |
| `npm.cmd run dev` | Development server with hot reload |
| `npm.cmd run typecheck` | Strict TypeScript check (`tsc --noEmit`) |
| `npm.cmd run build` | Production build (`output: "standalone"` in `next.config.ts`) |
| `npm.cmd run start` | Serve the production build |

## Routes

Public pages: `/` (landing), `/showcase`, `/verify`, `/verify/[code]`, `/p/[token]` (public Innovation Passport), `/login`, `/register`, `/forgot-password`, `/reset-password`.

Authenticated workspace under `/app`:

- `/app` — role-aware home dashboard
- `/app/ideas`, `/app/ideas/new`, `/app/ideas/[id]` — idea registration, submission and review
- `/app/projects`, `/app/projects/[id]` — project workspace with 11 permission-aware tabs: Overview, Roadmap, Assignments, Tasks, Mentorship, Discussion, Documents, Research, AI Mentor, Venture & Incubation, Assessment & Grades
- `/app/grades` — published official grades, assessment workflow and appeals by role
- `/app/incubation` — incubation applications, funding opportunities and startup profiles
- `/app/library` — Research & Knowledge Centre
- `/app/passport` — student Innovation Passport, staff-issued entries and public sharing
- `/app/messages`, `/app/calendar`, `/app/notifications`
- `/app/profile` — profile, password and MFA management
- `/app/analytics` — role-scoped analytics with CSV/XLSX/PDF export
- `/app/admin`, `/app/admin/users`, `/app/admin/university`, `/app/admin/curriculum` — shared admin/Idea Chancellor command centre (Overview KPIs, oversight queues, module quick links) plus permission-gated admin console tabs (health, settings, AI agents/providers, stage templates, audit, jobs, AI usage) and management pages. Tabs and module pages accept `?tab=` deep links.

Navigation and actions are permission-aware, but **the API enforces every authorization rule**; hiding a control is only a convenience.

## Project layout

```
src/
  app/                 Next.js App Router routes
    app/               Authenticated workspace
    p/[token]/         Public passport page
    verify/            Public credential verification
  components/
    project/           Project workspace tab components
    ui.tsx             Shared UI primitives
  lib/                 API client, auth store, formatting, types, hooks
```

## Docker

The included `Dockerfile` builds a multi-stage, non-root standalone image listening on port 3000:

```powershell
docker build -t aust-web ./apps/web
docker build -t aust-web --build-arg NEXT_PUBLIC_API_URL=http://localhost:8000/api/v1 ./apps/web
docker run --rm -p 3000:3000 aust-web
```

`docker-compose.yml` at the repository root builds this image as the `web` service.

> **Verification note:** `npm run typecheck` and `npm run build` were run successfully in the authoring environment (Windows, Node 24). The Docker image and Compose stack were **not built** there because Docker is unavailable; see `docs/DEPLOYMENT.md`.

## Related docs

- [Root README](../../README.md)
- [API design](../../docs/API_DESIGN.md) · [OpenAPI snapshot](../../docs/openapi.json)
- [User guide](../../docs/USER_GUIDE.md) · [Admin guide](../../docs/ADMIN_GUIDE.md)
- [Deployment](../../docs/DEPLOYMENT.md)
