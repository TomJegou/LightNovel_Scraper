@AGENTS.md

# LightNovel Scraper

Next.js 16 (App Router) + PostgreSQL app that scrapes FlipHTML5 light
novels, or imports uploaded EPUB files, and serves a reader (images or
extracted text) on phone and PC.
README.md is the user-facing reference (API, Docker, security); keep it in
sync with any behaviour change.

## Commands

- `npm run dev` — dev server on http://localhost:3000 (needs Postgres, see below)
- `npm run build` — production build (`--webpack`, standalone output)
- `npm run lint` — ESLint (flat config; `src/lib/fliphtml5/deString.js` is vendored and ignored)
- `npx tsc --noEmit` — typecheck
- `npm test` — `node:test` over `test/*.test.ts`, no network, no database.
  Node runs the TypeScript natively (strip-only): no parameter properties,
  enums or namespaces in code reached by tests. `test/setup.mjs` resolves `@/`
  and stubs `server-only`.
- `npm run admin -- migrate | user:create <name> | user:passwd <name> | user:delete <name> | user:list`
- Local database: `docker compose up -d db` (Postgres on 127.0.0.1:5433), then `npm run admin -- migrate`.

Node 22.18+ is required (tests and `--env-file-if-exists`).

## Architecture

- `src/app/api/**/route.ts` — one handler per endpoint, Node runtime,
  `force-dynamic`. Every authenticated route starts with
  `authorize(req, bucket, limitPerMinute)` from `src/lib/http.ts` (rate
  limit + session); ids go through `parseId`, JSON bodies through
  `readJsonObject`. Errors are `{ error }` JSON via `jsonError` /
  `sanitizeError` (generic message in production); FlipHTML5 failures go
  through `upstreamErrorResponse` (400 bad link / 404 unknown book / 502).
  429 and the image routes answer plain text.
- `src/proxy.ts` — Next 16 proxy (ex-middleware): optimistic cookie check,
  redirects to `/login`. Real auth is `requireUser()` in each route.
  `/api/upload` is excluded from its matcher: with a proxy, Next.js
  buffers request bodies and silently cuts them at 10 MB.
- `src/lib/`
  - `security.ts` — host allowlist, `fetchUpstream` (the only way to reach
    FlipHTML5: size/time limits, redirects re-checked, `USER_AGENT`), rate limiter.
  - `fliphtml5/` — scraper: `config.js` decrypted by the vendored WASM
    (`decoder.ts` runs `deString.js` in a `vm`), page text from
    `files/search/search_config.js`, text cleanup in `text.ts`.
  - `library.ts`, `folders.ts`, `dedupe.ts`, `book-text.ts` — SQL access;
    `db.ts` has the pool and `withTransaction`.
  - `book-cache.ts` — disk mirror of page assets under `BOOK_CACHE_DIR`;
    for an EPUB also `book.epub`, the only copy of the uploaded file.
  - `epub/` — EPUB reader, no I/O (limits counted while inflating, paths
    kept inside the archive, markup reduced to paragraphs / headings /
    raster images, virtual pages); `epub-import.ts` stores the result.
- `src/components/` — app components (PascalCase files); `library/` holds
  the home page pieces, `ui/` is shadcn/ui (generated, owned by the project).
- Client code calls the API through `apiFetch` (`src/lib/api-client.ts`):
  JSON in/out, `ApiError` with the status, 401 → /login. Reader links come
  from `readerHref`.
- `db/schema.sql` — the whole schema, idempotent. `bin/admin.mjs` — CLI.

## Data model

- `books` is a **shared** catalogue: a book scanned by anyone is visible to
  every user. `user_books` is only a per-user layer (custom title, folder,
  `hidden`); the row is created on the fly. Reading progress is per user.
- `DELETE /api/library/:id` hides the book for the caller; books are never
  deleted through the API. Adding a hidden book again un-hides it.
- Duplicates (same text fingerprint at another FlipHTML5 address) are merged
  into the oldest book on full scan.
- `books.source` is `fliphtml5` or `epub`. Every consumer of `baseUrl` /
  `book_pages_text` branches on it: an EPUB has no remote pages (reader
  builds them locally, never `/api/pages`), its text is JSON
  (`encodeEpubPage`) that must not go through `cleanPageText`, and its
  pages are "virtual" (~2,000 characters, cut between paragraphs).
- EPUB books never take part in fingerprint merging: a merge deletes the
  newer book's disk folder, i.e. the uploaded file.

## Conventions

- Schema changes: append idempotent statements to `db/schema.sql`
  (`ADD COLUMN IF NOT EXISTS`, `DROP COLUMN IF EXISTS`, …). No migration
  framework; `migrate` runs it all on every container start.
- No accounts in environment variables: users are created with the admin CLI.
- Outbound HTTP only through `fetchUpstream`; never call `fetch` on a
  user-supplied URL.
- Client components import server types with `import("@/lib/…").Type` /
  `import type` only (those modules are `server-only`).
- Code, comments and README are in English; 2-space indent, double quotes.
  Git stores LF; the Windows working tree may be CRLF.
