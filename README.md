# Nexora Intelligence — WhatsApp AI Business Assistant

A multi-tenant SaaS application that gives businesses an AI assistant on WhatsApp. Phase 1 delivers the foundation: authentication, business onboarding, tenant isolation, and the dashboard application shell.

## Tech Stack

| Layer | Technology |
|---|---|
| Framework | Next.js 16 (App Router, Turbopack) + React 19 |
| Language | TypeScript (strict mode) |
| Styling | Tailwind CSS v4 + shadcn/ui (base-nova style, `@base-ui/react`) |
| Backend | Supabase — Auth, PostgreSQL, Row Level Security |
| Forms/Validation | react-hook-form + zod |
| Testing | pgTAP (database), puppeteer-core (browser e2e) |
| Local dev | Supabase CLI + Docker Desktop |

## Architecture

```
Browser ──► Next.js 16 (App Router)
              │
              ├─ src/proxy.ts          session refresh on every request (getClaims)
              ├─ (auth)/login|signup   public auth pages
              ├─ auth/callback        PKCE email-confirmation handler
              ├─ (dashboard)/*        protected app shell (auth + business context)
              └─ (onboarding)/*       business creation (auth, no shell)
                    │
                    ▼
              Supabase (local: 127.0.0.1:54321)
              ├─ Auth (GoTrue)  — email/password, PKCE, Mailpit for email
              ├─ PostgREST      — RLS-enforced table access
              └─ PostgreSQL     — businesses, business_members, business_settings
```

**Key security model:** the browser never supplies a user ID or role. Identity comes from `supabase.auth.getClaims()` on the server. Business creation goes through the `public.create_business()` PostgreSQL function, which atomically creates the business, the owner's membership (`role = 'owner'`), and default settings. The active business is stored as an HttpOnly cookie **preference** that is re-validated against live RLS memberships on every request.

## Folder Structure

```
src/
  proxy.ts                     Next.js 16 proxy (session refresh)
  app/
    layout.tsx                 root layout
    page.tsx                   landing page
    (auth)/login|signup/       public auth pages
    auth/callback/route.ts     email confirmation (PKCE code exchange)
    (dashboard)/               protected app shell
      layout.tsx               auth guard + DashboardShell
      dashboard/               overview page
      conversations|customers|leads|products|faqs|
      appointments|integrations|settings/   placeholder modules
    (onboarding)/onboarding/   business creation (no shell)
  components/
    ui/                        button, card, input, label
    auth/                      login/signup forms
    business/                  create-business form
    dashboard/                 shell, sidebar, header, switcher, user menu
  lib/
    env.ts                     zod-validated public env vars (lazy)
    auth/                      schemas, redirect guard, actions, requireAuth
    business/                  schemas, actions, context resolver
    supabase/                  browser, server, proxy clients
supabase/
  config.jsonc                 Supabase CLI config (local stack)
  migrations/                  SQL migrations (foundation schema + RLS)
  tests/database/              pgTAP tests
```

## Prerequisites

- Node.js 20+ (developed on Node 26)
- Docker Desktop running (for the local Supabase stack)
- npm

## Installation

```bash
npm install
cp .env.example .env.local   # then fill in values (see below)
```

## Environment Configuration

`.env.local` (git-ignored) needs two **public** variables:

```
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<publishable key>
```

Get the values from the local stack:

```bash
npx supabase start
npx supabase status -o env   # prints API_URL and PUBLISHABLE_KEY
```

For a **hosted** Supabase project, use your project's URL and publishable key from Dashboard → Project Settings → API. Never put a `service_role`/secret key in `NEXT_PUBLIC_` variables or in this file.

## Running the App

```bash
# 1. Start local Supabase (Postgres, Auth, Studio, Mailpit)
npx supabase start

# 2. Start Next.js
npm run dev                  # http://localhost:3000
```

Useful URLs once the stack is up:

| Service | URL |
|---|---|
| Next.js app | http://localhost:3000 |
| Supabase API | http://127.0.0.1:54321 |
| Supabase Studio | http://127.0.0.1:54323 |
| Mailpit (emails) | http://127.0.0.1:54324 |

> **Port note:** if port 3000 is busy, run `npx next dev -p 3100` (3100 is already in the local auth redirect allow-list in `supabase/config.jsonc`).

## Database

```bash
# Apply migrations (runs automatically on `supabase start`)
npx supabase migration list

# Run pgTAP database tests
npx supabase test db supabase/tests/database/foundation_test.sql
```

The foundation migration creates `businesses`, `business_members`, `business_settings`, RLS policies, and the `create_business()` function. Do not edit applied migrations — add a new timestamped file instead.

## Authentication Flow

1. **Signup** (`/signup`) — email + password, Zod-validated. Calls `supabase.auth.signUp()` with `emailRedirectTo` pointing at `/auth/callback`.
2. **Email confirmation** — local Supabase has confirmations **enabled**; the email lands in Mailpit. The link hits `/auth/v1/verify`, which redirects to `/auth/callback?code=…`.
3. **Callback** (`/auth/callback`) — exchanges the PKCE code via `exchangeCodeForSession()` and redirects to a validated local path (open-redirect safe).
4. **Login** (`/login`) — `signInWithPassword()`, then redirects to `?next=` (validated) or `/dashboard`.
5. **Session** — `src/proxy.ts` refreshes the session on every request using `getClaims()` (never `getSession()`).
6. **Logout** — server action `logout()` clears cookies via Supabase and redirects to `/login`.

## Business Onboarding & Tenant Security

- New users have no business → `/dashboard` redirects to `/onboarding`.
- `/onboarding` creates a business through the `create_business` RPC — the DB function sets the caller as `owner` and creates settings atomically.
- Users can create additional businesses later.
- **Business switcher** (header) lists only the user's memberships. The selection is stored in an HttpOnly cookie and re-verified against live memberships on every request — a forged or revoked ID is rejected/falls back.

## Dashboard Modules

Phase 1 ships the shell plus **placeholder** pages for Conversations, Customers, Leads, Products, FAQs, Appointments, Integrations and Settings. No module functionality exists yet — do not assume it does.

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Next.js dev server |
| `npm run build` | Production build |
| `npm run start` | Serve production build |
| `npm run lint` | ESLint 9 flat config |
| `npm run typecheck` | `tsc --noEmit` (strict) |
| `npx supabase start/stop` | Local Supabase stack |
| `npx supabase test db <file>` | pgTAP tests |

## Known Limitations (Phase 1)

- No WhatsApp/AI/calendar/billing features yet — placeholders only.
- Email confirmations are ON locally (Mailpit); flip `auth.email.enable_confirmations` to `false` in `supabase/config.jsonc` + restart for password-only dev.
- `supabase_vector` container may restart-loop (IPv6 docker-socket quirk) — harmless, log shipping only.
- ESLint is pinned to v9 — ESLint 10 is incompatible with the current `eslint-config-next` plugin set.
- No Git repository initialized yet.
