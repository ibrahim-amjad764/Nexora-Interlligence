# syntax=docker/dockerfile:1
# Phase 8 M1 — production image: Next.js standalone app + bundled AI worker.

FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci

FROM node:24-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build
# Bundle the worker (strip-types is dev-only; esbuild resolves .ts imports).
RUN npx esbuild scripts/ai-worker.ts --bundle --platform=node --format=esm \
    --outfile=worker.mjs --external:@supabase/supabase-js

FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup -S nexora && adduser -S nexora -G nexora

# Next.js standalone server
COPY --from=builder --chown=nexora:nexora /app/.next/standalone ./
COPY --from=builder --chown=nexora:nexora /app/.next/static ./.next/static
COPY --from=builder --chown=nexora:nexora /app/public ./public
# Worker bundle + prod deps it needs (supabase-js)
COPY --from=builder --chown=nexora:nexora /app/worker.mjs ./worker.mjs
COPY --from=deps --chown=nexora:nexora /app/node_modules/@supabase ./node_modules/@supabase
COPY --from=deps --chown=nexora:nexora /app/node_modules/.package-lock.json ./node_modules/.package-lock.json 2>/dev/null || true

USER nexora
EXPOSE 3000
ENV PORT=3000 HOSTNAME=0.0.0.0
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null 2>&1 || exit 1
CMD ["node", "server.js"]
