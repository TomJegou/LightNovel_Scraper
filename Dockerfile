# syntax=docker/dockerfile:1.7

# Base image: official Node 24 on Debian trixie by default. Override with
# --build-arg NODE_IMAGE=... (e.g. a local tomyj/my-env:node).
ARG NODE_IMAGE=node:24-trixie-slim

# ---------- deps ----------
# Install all deps (incl. dev) so Next can build.
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# ---------- build ----------
# Build the Next.js app in "standalone" mode.
FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 \
    NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# ---------- runtime ----------
# Minimal runtime image: only the standalone server, static assets,
# public/ and the WASM decoder (loaded at runtime via fs.readFileSync).
FROM ${NODE_IMAGE} AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

# Non-root system user (Debian-based base image uses shadow-utils).
# UID/GID 999 stays below SYS_UID_MAX to satisfy the Debian convention.
RUN groupadd --system --gid 999 nodejs \
 && useradd  --system --uid 999 --gid nodejs --home-dir /app --shell /usr/sbin/nologin nextjs

# Next's standalone output already traces runtime dependencies, including
# src/lib/fliphtml5/deString.js which is read via fs.readFileSync at runtime.
COPY --from=build --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=build --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=build --chown=nextjs:nodejs /app/public ./public
# Admin CLI (migrations + user management). Uses pg from the standalone
# node_modules (traced because the app imports it).
COPY --from=build --chown=nextjs:nodejs /app/bin ./bin
COPY --from=build --chown=nextjs:nodejs /app/db ./db

# Writable directory for the on-disk page cache. Library, users and
# reading progress live in Postgres (DATABASE_URL).
RUN mkdir -p /data /data/book-cache && chown -R nextjs:nodejs /data
ENV BOOK_CACHE_DIR=/data/book-cache

USER nextjs
EXPOSE 3000

# Apply the (idempotent) schema, then start the server.
CMD ["sh", "-c", "node bin/admin.mjs migrate && exec node server.js"]
