# Nexora Intelligence — WhatsApp AI Business Assistant

A multi-tenant SaaS application that gives businesses an AI assistant on WhatsApp. Phase 1 delivered the foundation (auth, onboarding, tenant isolation, dashboard shell); Phase B delivered the WhatsApp connection backend — Meta token verification, WABA subscription, and the signed webhook pipeline. AI replies, outbound messaging, and module UIs are not implemented yet.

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
              ├─ (onboarding)/*       business creation (auth, no shell)
              └─ api/webhooks/whatsapp  Meta webhook endpoint (HMAC-verified)
                    │
                    ▼
              Supabase (local: 127.0.0.1:54321)
              ├─ Auth (GoTrue)  — email/password, PKCE, Mailpit for email
              ├─ PostgREST      — RLS-enforced table access
              └─ PostgreSQL     — businesses, members, settings + WhatsApp
                                 connections/contacts/conversations/messages,
                                 Vault-backed access tokens, SECURITY DEFINER RPCs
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
    whatsapp/                  meta.ts (Graph API verify/subscribe),
                               connect.ts + lifecycle.ts (DI-testable cores),
                               actions.ts (server actions), webhook.ts,
                               schemas.ts
    supabase/                  browser, server, proxy, admin (service-role) clients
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

### Server-only variables (WhatsApp / webhooks)

These are validated lazily by `src/lib/env.server.ts` — only needed for the WhatsApp connect action and webhook endpoint:

```
SUPABASE_SERVICE_ROLE_KEY=     # server-only; webhook ingestion + connection RPCs
META_APP_ID=                   # our Meta app id (debug_token ownership + subscribed_apps match)
META_APP_SECRET=               # webhook HMAC-SHA256 verification + debug_token app auth
META_WEBHOOK_VERIFY_TOKEN=     # GET verification handshake secret
META_GRAPH_API_VERSION=v26.0   # pinned Graph API version
```

For **local route testing without real Meta credentials**, start the dev server with a dummy app id (the route only needs env validation to pass; signatures are computed with your local `META_APP_SECRET`):

```bash
META_APP_ID=local-test npx next dev -p 3100
```

## Running the App

```bash
# 1. Start local Supabase (Postgres, Auth, Studio, Mailpit)
npx supabase start

# 2. Start Next.js
npm run dev                  # http://localhost:3000
npx next dev -p 3100         # or port 3100 (used for WhatsApp webhook testing)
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

## WhatsApp Integration (Phase B — backend only)

**Connect flow** (`connectWhatsApp` server action): claims → owner/admin role → zod → `debug_token` (token valid + issued for *our* `META_APP_ID` + `whatsapp_business_management` scope + Meta-authoritative expiry) → WABA phone-number verification → `create_whatsapp_connection` RPC (pending row + Vault token, atomic) → `POST /{waba}/subscribed_apps`.

- **Pending → active:** there is no dedicated Meta "subscribed" event. The first HMAC-verified webhook carrying the connection's `phone_number_id` proves delivery is live and activates the row (`activate_whatsapp_connection`, row-locked, idempotent, never revives `disconnected`/`error`).
- **Subscription reliability:** POST retries only on confirmed rate-limits (≤2 retries); ambiguous outcomes (timeout/5xx/malformed) are resolved via `GET subscribed_apps` reconciliation with exact app-ID matching — never blind-retried.
- **Duplicates:** same-business `pending` → safe "already pending" rejection; cross-tenant/non-pending → rejected. Definitive subscribe failure cleans up only via `delete_pending_whatsapp_connection` (pending-only, `FOR UPDATE`, race-safe vs activation).
- **Lifecycle actions:** `disconnectWhatsApp` (→ `disconnected`, keeps row+secret) and `removeWhatsAppConnectionAction` (deletes row+Vault secret atomically). **Neither unsubscribes the Meta app from the WABA** — deferred; events for removed numbers become safe no-ops.
- **Inbound pipeline:** webhook verifies `X-Hub-Signature-256` HMAC-SHA256 over the **exact raw bytes** (1 MiB body cap, 413 on oversize), Zod-validates, resolves tenant exclusively via registered `phone_number_id`, ingests messages idempotently on `wamid`, and returns 500 on any RPC failure so Meta retries.
- **Status ordering:** `received < sent < delivered < read`, strictly advancing; `failed` is terminal (only replaces `received`/`sent`, never overwritten). `failed` events store a bounded (500-char) validated `status_error`; NULL/blank retries preserve the existing detail.

**Not yet verified with live Meta credentials** — all Meta calls are mocked in tests. Token refresh, WABA unsubscribe on removal, outbound messaging, AI replies, and all module UIs are deferred.

## Testing

```bash
# Database (pgTAP) — requires local Supabase running
npx supabase test db supabase/tests/database/foundation_test.sql
npx supabase test db supabase/tests/database/whatsapp_test.sql
npx supabase test db supabase/tests/database/whatsapp_hardening_test.sql
npx supabase test db supabase/tests/database/pending_delete_test.sql
npx supabase test db supabase/tests/database/status_ordering_test.sql

# Node unit/integration tests (no server needed)
node test-stepB.mjs            # Meta verify/debug/subscribe/reconcile + connect orchestration
node test-step13.mjs           # WABA phone-number verification
node test-step14.mjs           # webhook processing + activation + failure details
node test-lifecycle.mjs        # disconnect/remove action cores
node test-webhook-body.mjs     # 1 MiB bounded reader + byte-exact HMAC

# Route-level HTTP tests — REQUIRE a running dev server
# (META_APP_ID must be non-empty; dummy value OK for local testing)
META_APP_ID=local-test npx next dev -p 3100   # in one terminal
node test-webhook-route.mjs                    # in another
```

| Suite | Covers |
|---|---|
| `foundation_test.sql` | Phase 1 schema, RLS, `create_business` |
| `whatsapp_test.sql` | WhatsApp tables, RLS, Vault token storage, ingest idempotency |
| `whatsapp_hardening_test.sql` | 7-arg create RPC, activation, grants |
| `pending_delete_test.sql` | pending-only delete, activation race, privileges |
| `status_ordering_test.sql` | status transition matrix, `status_error` preserve/refresh |
| `test-stepB/13/14` | Meta API clients + connect orchestration + webhook processing (mocked) |
| `test-lifecycle` | disconnect/remove RPC wiring + error mapping |
| `test-webhook-body` | bounded stream reader + signature over raw bytes |
| `test-webhook-route` | live HTTP: 413/401/400/200/500 on the real endpoint |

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
| `node test-*.mjs` | Node unit/integration tests (see Testing) |

## Known Limitations

- WhatsApp is **backend-complete but not live-verified** — real Meta credentials, webhook delivery, and token refresh are untested end-to-end.
- Connect/disconnect/remove have **no UI yet** (Integrations page is a placeholder); actions are callable server-side only.
- Removing a connection does not unsubscribe the Meta app from the WABA (deferred).
- Dashboard module pages (Conversations, Customers, etc.) are placeholders — no functionality.
- Email confirmations are ON locally (Mailpit); flip `auth.email.enable_confirmations` to `false` in `supabase/config.jsonc` + restart for password-only dev.
- `supabase_vector` container may restart-loop (IPv6 docker-socket quirk) — harmless, log shipping only.
- ESLint is pinned to v9 — ESLint 10 is incompatible with the current `eslint-config-next` plugin set.
