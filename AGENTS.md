<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nexora-project-rules -->

# Nexora Intelligence — Agent Rules

Multi-tenant WhatsApp AI Business Assistant SaaS. Phase 1 (auth/onboarding/shell) and Phase B (WhatsApp connection backend) are complete. AI replies, outbound messaging, module UIs, and billing are NOT implemented.

## Architecture

- Next.js 16 App Router. Route groups: `(auth)` public, `(dashboard)` protected shell, `(onboarding)` auth-only without shell. `src/proxy.ts` is the Next 16 proxy (was middleware) — it refreshes sessions; it is NOT authorization.
- `src/lib/supabase/` — `client.ts` (browser), `server.ts` (server components/actions/route handlers, cookie-aware), `proxy.ts` (proxy client). Reuse these; never create duplicate clients.
- `src/lib/auth/guards.ts` → `requireAuth()`: `getClaims()` check + redirect to `/login`. Use in layouts/actions needing auth.
- `src/lib/business/context.ts` → `getBusinessContext()`: RLS-verified memberships + settings, resolves active business (React `cache`d).
- `src/lib/auth/redirect.ts` → `getSafeRedirectPath()`: WHATWG-URL-based same-origin validation. Use for ALL redirect params (`next`, callback `next`).
- `src/lib/whatsapp/` — `meta.ts` (Graph API verify/debug/subscribe/reconcile, dependency-free), `connect.ts` + `lifecycle.ts` (DI-injected orchestration cores, plain-Node testable), `actions.ts` (`"use server"` wrappers), `webhook.ts` (HMAC + bounded reader + payload processing), `schemas.ts`.
- `src/lib/supabase/admin.ts` → `createAdminClient()`: service-role client for webhook ingestion + connection-create RPC ONLY. Never import into client components; tenant scoping is enforced inside SECURITY DEFINER RPCs.
- Webhook route `src/app/api/webhooks/whatsapp/route.ts`: 1 MiB bounded body read → 413, byte-exact `X-Hub-Signature-256` HMAC → 401, JSON+Zod → 400, RPC failure → 500 (Meta retries; ingestion is idempotent).

## WhatsApp rules

- Connect flow order is fixed: claims → `getBusinessContext` → zod → owner/admin role gate → `debug_token` (our `META_APP_ID` + scope) → WABA phone verify → `create_whatsapp_connection` (pending, Vault) → `subscribed_apps`. Never reorder; row must exist before subscribing.
- Pending→active happens ONLY via `activate_whatsapp_connection` on first signed webhook with the registered `phone_number_id` — there is no dedicated Meta subscription event.
- `disconnectWhatsApp`/`removeWhatsAppConnectionAction` use the USER-scoped client (RPCs need `auth.uid()`); `delete_pending_whatsapp_connection` likewise — NEVER call these via service-role. Disconnect preserves row+Vault secret (status→`disconnected`); remove deletes row+secret atomically; neither unsubscribes the WABA (deferred).
- Subscribe POST retries ONLY on rate-limit; ambiguous outcomes reconcile via `GET subscribed_apps` (exact app-ID match). Never blind-retry.
- Status updates: `received<sent<delivered<read` strict advance; `failed` terminal; transition guard is atomic in SQL — do not reimplement in app code.
- Access tokens live ONLY in Supabase Vault (via RPC); never log, return, or compare them in app code.

## Hard rules

- TypeScript strict — no `any`, no `@ts-ignore`.
- Server-side identity ALWAYS via `supabase.auth.getClaims()` (or `requireAuth`). NEVER `getSession()` for authz, NEVER trust browser-supplied user_id/role/business_id.
- Business creation ONLY via `rpc("create_business")` server action (`src/lib/business/actions.ts`). Never insert into `businesses`/`business_members`/`business_settings` directly.
- Active-business cookie (`nexora_active_business`) is a PREFERENCE only — `setActiveBusiness` verifies membership; `getBusinessContext` re-verifies live membership every request.
- Every Server Action must call `requireAuth()`/`getClaims()` + validate input with zod before touching data.
- Env: `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` are browser-safe. Server-only (`src/lib/env.server.ts`): `SUPABASE_SERVICE_ROLE_KEY`, `META_APP_ID`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, `META_GRAPH_API_VERSION`. NEVER commit secrets; NEVER use service_role in client code.
- Supabase local: `npx supabase start`; tests `npx supabase test db <file>`. Migrations are append-only (new timestamped file).
- UI: Tailwind v4 + shadcn/ui components in `src/components/ui` + `components.json` (base-nova style). Reuse before creating.

## Testing

- `npm run lint`, `npm run typecheck`, `npm run build` must pass before reporting done.
- DB: `npx supabase test db supabase/tests/database/<file>.sql` (pgTAP) — 5 suites: foundation, whatsapp, whatsapp_hardening, pending_delete, status_ordering.
- Node tests (no server): `node test-stepB.mjs`, `test-step13.mjs`, `test-step14.mjs`, `test-lifecycle.mjs`, `test-webhook-body.mjs`.
- Route test: `test-webhook-route.mjs` needs `next dev` running with non-empty `META_APP_ID` (dummy OK locally).
- Browser e2e: `puppeteer-core` devDependency + system Chrome (`C:\Program Files\Google\Chrome\Application\chrome.exe`). Write throwaway `.mjs` scripts, DELETE them after (never commit credentials in scripts).
- ESLint is pinned v9 — do not upgrade to v10 (incompatible with eslint-config-next).

## Scope

Phase 1 and Phase B are complete and approved. Do NOT implement AI/OpenAI replies, outbound WhatsApp messaging, customers/leads/products/appointments features, calendar, billing, Meta signup UX, WABA unsubscribe-on-remove, token refresh, or background workers without explicit user approval. No new tables/migrations without approval.

<!-- END:nexora-project-rules -->
