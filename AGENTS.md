<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nexora-project-rules -->

# Nexora Intelligence — Agent Rules

Multi-tenant WhatsApp AI Business Assistant SaaS. Phase 1 = auth + business onboarding + dashboard shell only.

## Architecture

- Next.js 16 App Router. Route groups: `(auth)` public, `(dashboard)` protected shell, `(onboarding)` auth-only without shell. `src/proxy.ts` is the Next 16 proxy (was middleware) — it refreshes sessions; it is NOT authorization.
- `src/lib/supabase/` — `client.ts` (browser), `server.ts` (server components/actions/route handlers, cookie-aware), `proxy.ts` (proxy client). Reuse these; never create duplicate clients.
- `src/lib/auth/guards.ts` → `requireAuth()`: `getClaims()` check + redirect to `/login`. Use in layouts/actions needing auth.
- `src/lib/business/context.ts` → `getBusinessContext()`: RLS-verified memberships + settings, resolves active business (React `cache`d).
- `src/lib/auth/redirect.ts` → `getSafeRedirectPath()`: WHATWG-URL-based same-origin validation. Use for ALL redirect params (`next`, callback `next`).

## Hard rules

- TypeScript strict — no `any`, no `@ts-ignore`.
- Server-side identity ALWAYS via `supabase.auth.getClaims()` (or `requireAuth`). NEVER `getSession()` for authz, NEVER trust browser-supplied user_id/role/business_id.
- Business creation ONLY via `rpc("create_business")` server action (`src/lib/business/actions.ts`). Never insert into `businesses`/`business_members`/`business_settings` directly.
- Active-business cookie (`nexora_active_business`) is a PREFERENCE only — `setActiveBusiness` verifies membership; `getBusinessContext` re-verifies live membership every request.
- Every Server Action must call `requireAuth()`/`getClaims()` + validate input with zod before touching data.
- Env: only `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in `.env.local`. NEVER commit secrets; NEVER use service_role in app code.
- Supabase local: `npx supabase start`; tests `npx supabase test db <file>`. Migrations are append-only (new timestamped file).
- UI: Tailwind v4 + shadcn/ui components in `src/components/ui` + `components.json` (base-nova style). Reuse before creating.

## Testing

- `npm run lint`, `npm run typecheck`, `npm run build` must pass before reporting done.
- DB: `npx supabase test db supabase/tests/database/foundation_test.sql` (pgTAP).
- Browser e2e: `puppeteer-core` devDependency + system Chrome (`C:\Program Files\Google\Chrome\Application\chrome.exe`). Write throwaway `.mjs` scripts, DELETE them after (never commit credentials in scripts).
- ESLint is pinned v9 — do not upgrade to v10 (incompatible with eslint-config-next).

## Scope

Phase 1 is complete and approved. Do NOT implement WhatsApp, OpenAI/AI, customers, leads, products, FAQs, appointments, calendar, billing, Meta signup, or background workers without explicit user approval. No new tables/migrations without approval.

<!-- END:nexora-project-rules -->
