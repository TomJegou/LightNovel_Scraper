# LightNovel Scraper

A small Next.js 16 application that extracts light novels published on
[FlipHTML5](https://online.fliphtml5.com/) and turns them into a mobile-friendly
reader, with optional bulk download as a ZIP archive. Books can also be
uploaded as EPUB files.

The reader viewport on fliphtml5.com is not practical on phones, so this app
server-side scrapes each book, serves the pages through an image proxy, and
renders them in a clean, keyboard-navigable viewer.

> For personal and educational use only. Respect the copyright and the terms
> of service of the content you scrape.

## Features

- Paste a FlipHTML5 book URL and list every page (high-resolution `.webp`).
- Built-in image proxy to bypass hotlink protection and CORS.
- Dedicated reader route (`/read/[id]/[slug]?p=N`) with full-screen viewer,
  keyboard shortcuts (`←` previous page, `→` / `Space` next page, `Esc`
  back to the library; in text mode only `Esc`), thumbnail grid and
  native browser history (back button closes the reader).
- One-click download of the whole book as a `<slug>.zip` with pages
  numbered `0001.webp`, `0002.webp`, ...
- **Accounts**: username/password login (no self sign-up — accounts are
  created with the admin CLI). Sessions are server-side in Postgres.
- **Shared library & resume**: scanned books are stored in **PostgreSQL**
  in one library shared by every account (a book scanned by anyone is
  available to all). The reading position is saved **per user on the
  server**, so you resume on any device (phone, PC…). Each user can hide
  books from their own view ("Show hidden" brings them back).
- **Folders & renaming**: organise your library in folders and subfolders
  (drag & drop or "Move to…"), and give any book your own title. Both are
  per user. The Rename dialog suggests a title in the format the other
  books of the folder use (e.g. "Classroom of the Elite: Year 2 Vol. 7"),
  so the A–Z sort keeps volumes in order (`src/lib/suggest-title.ts`): it
  takes the volume number from the book's original title, the most common
  "<prefix>Vol. N" of the folder, and suggests nothing when that prefix
  names another series.
- **EPUB upload**: drop `.epub` files on the home page (or pick them, on a
  phone). They are read in the text mode, with their illustrations and a
  chapter menu, and the original file can be downloaded back (see
  _EPUB books_).
- **Duplicate detection**: a book whose text matches one already stored
  (same volume uploaded at another FlipHTML5 address) is merged into it
  instead of being downloaded again (see _Duplicates_).
- **On-disk mirror**: after each successful full scrape, **large and thumb**
  `.webp` files are copied to `BOOK_CACHE_DIR` (same Docker volume as the
  DB by default). The reader serves them locally when complete, so you can
  keep reading if FlipHTML5 changes or the CDN becomes unreachable.
- Shareable deep links: `/read/1/the-eminence-in-shadow-vol-4?p=42`
  resolves the book from the DB, auto-corrects the slug if it drifted,
  and opens directly on the requested page.
- Fully server-side scraping, including WebAssembly-based config
  decryption (FlipHTML5 obfuscates image lists in `config.js`).
- Hardened for self-hosting: SSRF allowlist, request size/time limits,
  per-IP rate limiting, production-safe error messages.

## How it works

FlipHTML5 books expose a `javascript/config.js` file that contains two
Emscripten-obfuscated payloads:

- `bookConfig` — book metadata, used for the total page count.
- `fliphtml5_pages` — the ordered list of image hashes.

Both are decrypted on the server by running the original `deString.js`
WebAssembly module in an isolated Node `vm` context
(`src/lib/fliphtml5/decoder.ts`). Image URLs are then resolved against the
book's base URL and exposed through a typed API (`buildPages`).

Resolution is tolerant per page, without ever renumbering pages (the
reader, progress and text mode rely on index = page − 1): double-escaped
paths (`.\/files\/thumb\/…`) are unescaped, a missing or unusable large
image falls back to the thumbnail and vice versa, and an SVG overlay that
cannot be used is dropped. Only a page with no usable image fails the
book. Assets outside the host allowlist are never fetched. Fixups are
logged (`fliphtml5 <owner>/<book>: N page asset(s) fixed up`).
`test/fixtures/` holds real decrypted samples of each layout met so far.

```
Home scan   ──► /api/resolve  ──► fetch <title> HTML ─► upsert book ─► id + slug
                (response includes the user's lastPage)
                /read/[id]/[slug]?p=N
Reader mount ──► /api/library/:id ──► baseUrl + metadata
             ──► /api/pages        ──► fetch config.js ─► WASM decrypt ─► pages[]
                               └──► mirror large+thumb .webp (+ .svg overlays) ─► BOOK_CACHE_DIR
             ──► PUT /api/progress/:id ──► debounced save of current page
Images       ──► /api/library-cache  (if mirror complete) or /api/image (proxy)
ZIP          ──► /api/download     ──► parallel downloads ─► ZIP (built, then streamed)
```

`/api/resolve` is intentionally lightweight: it only fetches the book's
HTML page to extract the title, so the home → reader redirect is fast
even on cold books. The full scrape (config.js + WASM decrypt) happens
once the reader route mounts, which keeps the home page responsive.

## Requirements

- Node.js **22.18+** (tested with Node 24): `npm test` relies on native
  TypeScript type stripping and `module.registerHooks`, and `npm run admin`
  on `--env-file-if-exists`.
- A FlipHTML5 book URL. Every form below is rewritten to
  `https://online.fliphtml5.com/<owner>/<book>/` (the pasted host itself is
  never fetched):
  - `https://online.fliphtml5.com/<owner>/<book>/`, with or without
    `#p=12`, `?123`, `index.html`, or a link to one of its files;
  - `http://…`, or no scheme at all (`online.fliphtml5.com/<owner>/<book>`);
  - the book page `https://fliphtml5.com/<owner>/<book>/` (with or without
    its title slug, `www.` included).

  Bookcases (`fliphtml5.com/bookcase/…`) and other site pages are refused
  with an explicit message: they list books, they are not one.

## Local development

```bash
npm install
cp .env.example .env          # set POSTGRES_PASSWORD / DATABASE_URL
docker compose up -d db       # Postgres on 127.0.0.1:5433
npm run admin -- migrate
npm run admin -- user:create <username>   # prompts for the password
npm run dev
```

Then open [http://localhost:3000](http://localhost:3000) and sign in.

### Configuration

| Variable | Used by | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | app, admin CLI | **Required.** PostgreSQL connection string |
| `BOOK_CACHE_DIR` | app | Page mirror folder. Default `./data/book-cache` under the working directory; `/data/book-cache` in the Compose setup |
| `PORT`, `HOSTNAME` | app | Listening port and address (`3000`, `0.0.0.0` in the image) |
| `NODE_ENV` | app | `production` makes API errors generic (details only in the server log) |
| `POSTGRES_PASSWORD` | `docker-compose.yml` | Password of the `db` service, also put in the `web` service's `DATABASE_URL` |

`npm run dev` reads `.env` / `.env.local` (Next.js); `npm run admin` reads
`.env` if present.

### Useful scripts

| Command          | Description                                      |
| ---------------- | ------------------------------------------------ |
| `npm run dev`    | Start the Next.js dev server                     |
| `npm run build`  | Production build with webpack (emits a `standalone` bundle) |
| `npm run start`  | Run the production build locally                 |
| `npm run lint`   | Lint with ESLint                                  |
| `npm test`       | Unit tests (`node:test`, no network, no database) |
| `npm run admin -- <cmd>` | Admin CLI (see _Accounts_)               |

## Accounts

There is no sign-up page and no account in environment variables. Users
are managed with `bin/admin.mjs` (needs `DATABASE_URL`):

| Command | Effect |
| --- | --- |
| `migrate` | Create/upgrade the schema (`db/schema.sql`, idempotent) |
| `user:create <name>` | Create a user (password prompted, min 8 chars) |
| `user:passwd <name>` | Change password and revoke all its sessions |
| `user:delete <name>` | Delete a user with their sessions, folders, custom titles, hidden flags and reading progress. Books stay in the shared library |
| `user:list` | List users |

Usernames are 3–64 characters among letters, digits, `_`, `.`, `-` and `@`
(e.g. `tom.jegou@homelab.lan`), stored lower-case; the password is read
from the terminal, or from stdin when it is not a terminal.

In Docker:

```bash
docker compose exec -it web node bin/admin.mjs user:create <username>
```

The container runs `migrate` automatically on start. Passwords are hashed
with scrypt; the session cookie (`ln_session`, httpOnly, 90 days) holds
a random token whose SHA-256 is stored in `sessions`. All API routes
check the session; `src/proxy.ts` redirects anonymous visitors to
`/login`. The library (`books`) is shared by every user; `user_books`
holds each user's own layer on it (custom title, folder, hidden flag), and
reading progress is per user.

## Docker

The project ships with a multi-stage `Dockerfile` based on
`node:24-trixie-slim` (Debian trixie + Node 24; override with
`--build-arg NODE_IMAGE=...`) that leverages Next.js
**standalone** output to produce a minimal runtime image.

### Build & run with Docker

```bash
docker build -t lightnovel-scraper:latest .
docker run -d --name lightnovel-scraper -p 46460:3000 \
  -e DATABASE_URL=postgres://lightnovel:<password>@<db-host>:5432/lightnovel \
  -v lightnovel-data:/data lightnovel-scraper:latest
```

The container needs a reachable PostgreSQL (`DATABASE_URL`): it applies
the schema on start and exits if the database is unavailable. Compose
(below) runs both.

### Build & run with Docker Compose

```bash
docker compose up --build -d
docker compose logs -f web
docker compose down
```

Once running, the app is available at
[http://localhost:46460](http://localhost:46460).

The compose file applies sensible hardening defaults: read-only root
filesystem (with a `/tmp` tmpfs), `no-new-privileges`, dropped capabilities,
and an HTTP healthcheck. The container runs as the non-root `nextjs` user
(uid/gid `999`).

> The app listens on port **3000 inside the container** (the `PORT`
> environment variable). Only the host publication port (`46460`) is
> exposed on the host. If you change the container's internal port, keep
> the healthcheck URL in `docker-compose.yml` in sync.

### Data persistence

- **PostgreSQL** (`db` service, volume `lightnovel-pg`): users, sessions,
  books, reading progress. Set `POSTGRES_PASSWORD` in `.env` before the
  first `docker compose up`; it is inserted as is in `DATABASE_URL`, so
  avoid `@ : / ? #` in it (or percent-encode them).
- **Page cache** (`BOOK_CACHE_DIR`, volume `lightnovel-data` at
  `/data/book-cache/<bookId>/{large,thumb,overlay}/`): after a full scrape,
  every asset is mirrored to disk and a `.complete` marker is written.
  The reader then serves images from `/api/library-cache`, so books stay
  readable if FlipHTML5 changes or goes away.
  For an uploaded EPUB the same folder holds **`book.epub`, the only copy of
  the uploaded file** (plus its illustrations and cover): back this volume up
  as well as the database.
- **Backup**:
  ```bash
  docker compose exec db pg_dump -U lightnovel lightnovel > backup.sql
  ```

Put the app behind HTTPS (reverse proxy) if you expose it outside your
LAN: the session cookie is only marked `Secure` when the request arrives
over HTTPS (`X-Forwarded-Proto` is honoured).

## API

All API routes run on the Node.js runtime and require a valid session
(`401` otherwise), except `POST /api/auth/login`. Errors are JSON
`{ "error": "…" }`, except for the image routes and `429 Too many
requests` (plain text).

### `POST /api/auth/login`

```json
{ "username": "tom.jegou@homelab.lan", "password": "…" }
```

Returns `200 { "username": "…" }` and sets the `ln_session` cookie
(httpOnly, `SameSite=Lax`, 90 days, `Secure` over HTTPS; see _Accounts_).
The username is matched case-insensitively. Wrong credentials, a missing
field, a username over 64 characters or a password over 256 all give the
same `401 { "error": "Invalid credentials" }`, and an unknown user takes as
long as a wrong password, so nothing tells whether an account exists.
Each login also deletes expired sessions.

Rate limit: **10 req/min/IP**.

### `POST /api/auth/logout`

Deletes the session server-side and clears the cookie. Returns `204`.
Needs the `ln_session` cookie to be present (`src/proxy.ts` answers `401`
without it), but not valid: an expired session still logs out cleanly.

### `GET /api/auth/me`

`200 { "username": "…" }` for the signed-in user, `401` otherwise. Used by
the header (initials and sign-out button).

### `GET /api/cover/:id`

The book's cover (first page thumbnail), for the library grid. The book
must exist in the shared library (`404` otherwise, `400` if the id
is malformed). Served from the disk cache (`<id>/thumb/0001.webp`) when
present, else fetched from FlipHTML5 through the allowlist (10 MiB cap);
an EPUB's cover only comes from the disk. The `Content-Type` is taken
from the file's first bytes (JPEG, PNG, GIF or WebP; anything else is not
served). `404` when the book has no cover or the upstream fails; the client
then shows a coloured placeholder with the title. Sent with
`Cache-Control: private, max-age=86400` and `nosniff`.

Rate limit: **600 req/min/IP**.

### `POST /api/upload`

Adds an EPUB to the shared library. The body is the **raw file** (not
multipart), e.g. `Content-Type: application/epub+zip`; the file name may be
sent URL-encoded in `X-File-Name` (used as the title when the EPUB has
none). Up to 100 MiB: past that, `413` as soon as the limit is crossed,
whatever `Content-Length` says.

```json
{ "id": 7, "slug": "book-title", "title": "Book Title", "totalPages": 279, "lastPage": null, "created": true }
```

`201` for a new book; `200` with `"created": false` when the same file
(same SHA-256) is already in the library, which only shows it again to the
caller if they had hidden it. `400` with a message when the file cannot be
read as an EPUB (not a ZIP, no package, too large once unpacked, nothing to
read…). The route is left out of `src/proxy.ts`, which would otherwise cut
the body at 10 MB (see _EPUB books_), and checks the session itself.

Rate limit: **10 req/min/IP**.

### `POST /api/resolve`

Lightweight resolver used by the home page. Validates the URL, fetches
only the book's HTML page to extract the title, and upserts a minimal
library entry (with `total_pages = 0` placeholder on first insert).
Nothing is added when that page cannot be fetched: `400` for a link that
is not a FlipHTML5 book, `404` when FlipHTML5 does not know the book,
`502` when FlipHTML5 cannot be reached.

Request:

```json
{ "url": "https://online.fliphtml5.com/<owner>/<book>/" }
```

Response:

```json
{
  "id": 1,
  "baseUrl": "https://online.fliphtml5.com/<owner>/<book>/",
  "bookId": "<owner>/<book>",
  "title": "Book Title",
  "slug": "book-title",
  "totalPages": 0,
  "lastPage": null
}
```

The home page uses `{ id, slug }` to redirect to `/read/[id]/[slug]?p=N`,
where `N` is the user's saved `lastPage` (defaults to `1`
if the user never opened the book). On an existing book, `total_pages`
and `first_seen_at` are kept, and so are the title and slug when the page
has no `<title>`. Adding a book you hid shows it again.

Rate limit: **30 req/min/IP**.

### `POST /api/pages`

Request (`libraryId` optional: the reader sends it so the disk mirror can
serve the book if FlipHTML5 fails, see below):

```json
{ "url": "https://online.fliphtml5.com/<owner>/<book>/", "libraryId": 1 }
```

Response:

```json
{
  "baseUrl": "https://online.fliphtml5.com/<owner>/<book>/",
  "bookId": "<owner>/<book>",
  "title": "Book Title",
  "slug": "book-title",
  "totalPageCount": 261,
  "pages": [
    {
      "index": 0,
      "pageNumber": "0001",
      "largeUrl": "https://online.fliphtml5.com/.../large/<hash>.webp",
      "thumbUrl": "https://online.fliphtml5.com/.../thumb/<hash>.webp"
    }
  ],
  "libraryId": 1,
  "pagesCached": true
}
```

Pages that have an SVG text layer also carry `overlayUrl`. When the book
turns out to be a copy of an older one, the answer is
`{ "duplicateOf": { … } }` instead (see _Duplicates_).

The call also upserts the book into the server-side library so it shows
up on the home page. `libraryId` is returned so the reader can key its
reading progress against a stable id.
`pagesCached` is `true` when **all** large and thumb images (and SVG
overlays, where pages have one) were written under `BOOK_CACHE_DIR` (otherwise `false` and the reader
falls back to the live image proxy).

The first successful scrape for a book can take a long time (download cap
matches the ZIP pipeline). The route allows up to **600 s** server time
(`maxDuration`). Errors: `400` / `404` / `502` as for `/api/resolve`;
when FlipHTML5 fails but the book is fully mirrored on disk (and the
request carries its `libraryId`), the book is served from the mirror.

Rate limit: **20 req/min/IP**.

### `GET /api/image?u=<encoded-url>`

Proxies a FlipHTML5 CDN image. The `u` parameter must point to a host in
the allowlist (`online.fliphtml5.com`, `static.fliphtml5.com`) over HTTPS.
Returns the binary with a safe, whitelisted `Content-Type` and
`X-Content-Type-Options: nosniff` and `Cache-Control: private,
max-age=3600`. A missing `u` or a host outside the allowlist gives `400`.
Redirects are followed only to allowlisted hosts; an upstream error gives
`502`.

Rate limit: **600 req/min/IP**.

### `GET /api/library-cache?id=<n>&page=<label>&kind=<large|thumb|overlay>`

Serves a previously mirrored `.webp` (or `.svg` overlay, sanitised and
sent with a restrictive CSP) from `BOOK_CACHE_DIR` (no upstream fetch).
For an EPUB, `large` is the illustration of an image page, in its own
format: the `Content-Type` is taken from the file's first bytes, and a
file that is not a JPEG, PNG, GIF or WebP gives `404`.
Query parameters:

- `id` — library row id (positive integer).
- `page` — same label as in the scrape payload (e.g. `0001`), max 6 digits.
- `kind` — `large` (default), `thumb` or `overlay`.

The handler checks the book exists in the database and that `page` is in range
when `totalPages` is known. Returns `404` if the file is missing (e.g.
cache incomplete or cleared).

Rate limit: **600 req/min/IP**.

### `POST /api/download`

Same body as `/api/pages`. Returns a ZIP archive named `<slug>.zip` with
the numbered pages (`0001.webp`, `0002.webp`, ...), their `.svg`
overlays if any, and `_errors.txt` listing pages that failed. The pages
are always downloaded from FlipHTML5 (6 at a time), never read from the
disk mirror: a book that FlipHTML5 no longer serves can still be read but
not downloaded. The archive is uncompressed (`STORE`; the `.webp` files
are already compressed), built in memory, then streamed.

Errors: `400` / `404` / `502` as for `/api/resolve` when the book itself
cannot be read; `413` when the pages add up to more than 3 GiB. The route
allows up to **600 s** (`maxDuration`).

Rate limit: **4 req/min/IP**.

### `GET /api/library`

Returns the shared library as seen by the signed-in user (most recent
access first), without the books they hid
(`?includeHidden=1` lists them too, with `"hidden": true`), and their
folders.

```json
{
  "entries": [
    {
      "id": 1,
      "baseUrl": "https://online.fliphtml5.com/<owner>/<book>/",
      "source": "fliphtml5",
      "bookId": "<owner>/<book>",
      "title": "My title",
      "originalTitle": "Book Title",
      "slug": "book-title",
      "totalPages": 261,
      "folderId": 3,
      "hasCover": true,
      "firstSeenAt": 1734000000000,
      "lastReadAt": 1734100000000,
      "lastPage": 12,
      "hidden": false
    }
  ],
  "folders": [{ "id": 3, "name": "Light novels", "parentId": null }]
}
```

`source` is `"fliphtml5"` or `"epub"`; an EPUB's `baseUrl` is
`epub:sha256:<hash of the file>` and its `bookId` `epub/<first 12 hex>`.
`title` is the user's custom title when they renamed the book, else
`originalTitle`. `folderId` is `null` at the library root. Each entry also
carries the signed-in user's `lastPage` (`null` if never opened; see
_Reading progress_ below). `firstSeenAt` is when the book first entered
the shared library, whoever added it (the home page's "Recently added" /
"Oldest added" sorts use it). `lastReadAt` is the user's last progress
save, or `firstSeenAt` if they never opened it; the list is ordered by it,
most recent first.

Rate limit: **120 req/min/IP**.

### `GET /api/library/:id`

Returns a single library entry by id. Used by the reader when it mounts
from a deep link and needs to resolve the book's `baseUrl` without
rescanning. Returns `200` + the entry, `404` if the id is unknown,
`400` if the id is malformed.

Rate limit: **120 req/min/IP**.

### `PATCH /api/library/:id`

Per-user changes: `{ "title": "My title" }` renames (`null` or blank
restores the original), `{ "folderId": 3 }` moves (`null` = root),
`{ "hidden": false }` shows a hidden book again. Fields can be combined.
Returns the updated entry; `404` if the book does not exist or the folder
is not the user's. Rate limit: **120 req/min/IP**.

### Folders

| Route | Body | Effect |
| --- | --- | --- |
| `POST /api/folders` | `{ "name", "parentId" }` | Create (`parentId` `null` = root), `201` |
| `PATCH /api/folders/:id` | `{ "name"?, "parentId"? }` | Rename and/or move |
| `DELETE /api/folders/:id` | | Delete, `204`; its books and subfolders move up one level |

Folders are listed by `GET /api/library`. Names are 1–100 characters and
unique (case-insensitive) within a parent (`409` otherwise). Folders nest 8 levels deep at most and cannot be moved
into themselves. Rate limit: **120 req/min/IP**.

### `DELETE /api/library/:id`

**Hides** the book for the current user only: the library is shared, so the
book stays for everyone else, and your reading position is kept. Undo with
`PATCH /api/library/:id { "hidden": false }` or by adding the book again;
`GET /api/library?includeHidden=1` lists hidden books too (`hidden: true`).
Books are never deleted from the shared library through the API. Returns
`204`, `404` if the book does not exist. Rate limit: **60 req/min/IP**.

### `GET /api/library/:id/text`

Book text, one entry per page, split into paragraphs:

```json
{
  "status": "ok",
  "source": "epub",
  "merge": false,
  "pages": [{ "page": 2, "paragraphs": ["Chapter 1", "…"], "headings": [0] }],
  "toc": [{ "title": "Chapter 1", "page": 2 }]
}
```

`status` is `"none"` (and `pages` empty) when the book has no text layer.
A page with no paragraph is an image page. `merge: true` (FlipHTML5) lets
the client join a paragraph cut by a page break; EPUB pages always end
between paragraphs. `headings` (indexes into `paragraphs`) and `toc`
(chapters with their first page) are only filled for EPUB books.
The text is fetched from FlipHTML5 on the first request if the scan did
not store it yet; if that fetch fails the answer is `502` and nothing is
recorded, so the next request tries again. `404` if the book does not
exist, `400` for a malformed id.

Rate limit: **60 req/min/IP**.

### `GET /api/library/:id/file`

The original file of an uploaded EPUB, as `<slug>.epub`
(`Content-Disposition: attachment`). `404` for a FlipHTML5 book or an
unknown id. Rate limit: **30 req/min/IP**.

## Text mode

FlipHTML5 ships a search index with the **text of every page**
(`files/search/search_config.js`, path from `bookConfig.searchTextJS`):
`var textForPages = ["…", …]`. It comes from the source PDF, so no OCR is
needed.

- Fetched once per book (on first scrape or first text request) and stored
  raw in `book_pages_text`; `books.text_status` is `ok` / `none`.
- Cleaned on read (`src/lib/fliphtml5/text.ts`): paragraph rebuilding for
  both known layouts (space-separated / CRLF lines), watermark and page
  number removal, paragraphs split across pages are merged.
- The uploader's page footer at the end of each page
  (`Page 8  Goldenagato | mp4directs.com`, `7 Goldenagato | …`,
  `Page|11  Goldenagato| https://…`) is stripped before anything else
  (`stripPageFooter`). Illustration pages whose only text is `Page 231`
  count as image pages. Checked on 5,359 real pages: no footer left.
- The reader's **Text** toggle shows the book as one scrollable article
  (Literata, adjustable size). Pages without text (illustrations) are shown
  as images inline. The page being read is tracked while scrolling, so
  progress stays in sync with the image mode.

## EPUB books

The home page has a drop zone for `.epub` files, with a "Choose files"
button (the only way on a phone). Files are sent one at a time to
`POST /api/upload`, with a progress bar each; a book uploaded from inside
a folder goes into that folder. Uploaded books join the shared library
like scanned ones.

- **Virtual pages.** An EPUB has no pages, while the whole app counts in
  pages (`?p=`, reading progress, the text mode). The text is therefore cut
  into pages of about 2,000 characters, always between paragraphs, with a
  new page at each chapter and never a heading alone at the end of a page;
  each illustration is a page of its own. Very long books get bigger pages
  so as to stay under 2,000 pages (`src/lib/epub/`).
- **Reading.** EPUB books open in the text mode only (the image mode and
  the ZIP download are hidden; the user's preferred mode for FlipHTML5
  books is left as it is). Headings are shown as headings, and a chapter
  menu built from the EPUB's table of contents (EPUB 3 nav or EPUB 2 NCX)
  jumps to a chapter. The download button returns the original `.epub`.
- **Storage.** `books.source = 'epub'`, `books.toc` holds the table of
  contents, and each page's text is stored as JSON in `book_pages_text`
  (`{"p": [paragraphs], "h": [heading indexes]}`, `""` for an image page):
  it is already clean and never goes through the FlipHTML5 cleanup. On
  disk, under the book's cache folder: `book.epub` (the original),
  `large/<page>.webp` for illustrations and `thumb/0001.webp` for the
  cover — the names are the cache's, the bytes keep their own format
  (JPEG, PNG…), and the type is sniffed when served.
- **Same file again.** The file's SHA-256 is part of its `baseUrl`, so
  uploading it again returns the existing book. EPUB books never take part
  in fingerprint-based duplicate merging: a merge deletes the newer book's
  disk folder, which for an EPUB holds the only copy of the uploaded file.
- **Untrusted file.** The upload is capped at 100 MiB; the ZIP at 5,000
  entries, 50 MiB per unpacked entry and 400 MiB in all, counted while
  inflating (never taken from the ZIP headers); images at 20 MiB. Paths are
  resolved inside the archive only (`../`, absolute paths and anything with
  a scheme such as `http:` or `data:` are ignored: nothing is fetched). The
  markup is reduced to plain paragraphs, headings and images — no HTML,
  CSS or script from the book is ever served — and only raster images
  (JPEG, PNG, GIF, WebP, checked by their first bytes) are kept.
- **Proxy.** With a Next.js proxy (`src/proxy.ts`), request bodies are
  buffered and silently cut at 10 MB (`proxyClientMaxBodySize`). The upload
  route is therefore left out of the proxy matcher and reads the body as a
  stream itself, with its own cap.

## Duplicates

The same volume is often uploaded at several FlipHTML5 addresses. Each
FlipHTML5 book (EPUB books are left out, see _EPUB books_) gets a
**fingerprint**: the SHA-256 of its page text, cleaned like the
text mode (watermarks and page numbers dropped), lower-cased and reduced
to letters and digits (`src/lib/dedupe.ts`). Books with under 2000 such
characters (image-only) get none (stored as `v2:none`, so they are not
computed again).

Fingerprints are versioned (`v2:<sha256>`): when the text cleaning changes
what it keeps, bump `FINGERPRINT_VERSION` and the older values are
recomputed from the stored text on the next library load.

- `POST /api/pages` fetches the text **before** the images. If another
  book has the same fingerprint, the newer of the two is merged into the
  older: each user's folder, custom title and hidden flag move to the kept
  book (unless that user already set their own on it), the most recent
  reading position wins, then the newer row and its disk
  cache are deleted. When the book being opened is the newer one, the
  answer is `{ "duplicateOf": { id, slug, title, lastPage } }` and the
  reader opens the older copy with a notice.
- Books scanned before this existed are fingerprinted from the stored text
  on `GET /api/library` (50 per call).
- Only detected when the book is opened (full scan), not when the link is
  pasted: `/api/resolve` only reads the title.

## Reading progress

Stored per user in the `reading_progress` table. The reader saves the
current page (debounced ~1.5 s, flushed when leaving the reader) with
`PUT /api/progress/:id` (`{ "page": N }`, `204`; `404` if the book does
not exist; **120 req/min/IP**); `GET /api/library` and
`GET /api/library/:id` return `lastPage` for the signed-in user.

## Security

This app was designed with self-hosting in mind. A dedicated helper lives
at `src/lib/security.ts` and is reused by every route:

- **Strict host allowlist** for all outbound HTTPS traffic, redirect
  targets included (`fetchUpstream`) — blocks SSRF attempts like
  `http://127.0.0.1/`, `file://`, metadata endpoints, etc.
- **Bounded `fetch`** with a 20 s timeout, at most 5 redirects and
  per-call byte limits (2 MiB for `config.js` and the book page, 16 MiB
  for the text index, 10 MiB per image, 3 GiB aggregate for the ZIP).
  Books over 2000 pages are refused.
- **Content-Type sanitization** on the image proxy: unknown MIME types
  fall back to `image/webp` and `nosniff` is always set.
- **Fixed-window rate limiter** per client address + route (in-memory;
  swap for Redis/Upstash for multi-instance deployments). The address is
  read from `X-Forwarded-For` / `X-Real-IP`: only meaningful behind a
  reverse proxy that sets them, since a direct client can forge them.
- **Production-safe errors** via `sanitizeError()` that logs details
  server-side but only exposes a generic message to clients.

> The decoder runs the original FlipHTML5 WASM inside a `vm.createContext`
> sandbox that still exposes `process`/`require` to the guest code.
> The WASM bundle is benign today, but if you deploy publicly consider
> restricting egress network access at the infrastructure layer and/or
> moving the decoder into a dedicated worker thread.

## Project layout

```
src/
├── proxy.ts                           # Redirects anonymous users to /login
├── app/
│   ├── api/
│   │   ├── auth/{login,logout,me}/    # Session endpoints
│   │   ├── cover/[id]/route.ts        # Book cover (disk mirror or proxy)
│   │   ├── download/route.ts          # ZIP download
│   │   ├── folders/route.ts           # Create folder (POST)
│   │   ├── folders/[id]/route.ts      # Rename / move / delete folder
│   │   ├── image/route.ts             # Image proxy
│   │   ├── library-cache/route.ts     # Serve mirrored assets from disk
│   │   ├── library/route.ts           # Library listing (GET)
│   │   ├── library/[id]/route.ts      # Library entry (GET / PATCH / DELETE = hide)
│   │   ├── library/[id]/text/route.ts # Book text for the text mode
│   │   ├── library/[id]/file/route.ts # Original file of an uploaded EPUB
│   │   ├── pages/route.ts             # Full scrape + upsert + disk mirror
│   │   ├── progress/[id]/route.ts     # Save reading position
│   │   ├── resolve/route.ts           # Lightweight title resolver (+ minimal upsert)
│   │   └── upload/route.ts            # EPUB upload (outside the proxy)
│   ├── login/page.tsx                 # Sign-in form
│   ├── read/[id]/[slug]/
│   │   ├── layout.tsx                 # Reader metadata
│   │   ├── page.tsx                   # Full-screen reader + thumbnail grid
│   │   └── loading.tsx                # Skeleton shown during scrape
│   ├── layout.tsx                     # Root layout (fonts, ThemeProvider)
│   ├── page.tsx                       # Home: URL input + folders + library grid
│   ├── globals.css                    # Tailwind v4 + shadcn theme tokens
│   └── favicon.ico, icon.svg, apple-icon.png  # App icons (static, so the proxy lets them through)
├── components/
│   ├── ui/                            # shadcn/ui components (generated, owned)
│   ├── library/                       # Home page pieces: BookCard, FolderCard (+ Crumb),
│   │                                  #   ContinueCard, ActionDialog, UploadZone, drag & drop, model
│   ├── ActionMenu.tsx                 # "⋮" card menu (DropdownMenu)
│   ├── FormDialog.tsx                 # Form in a Dialog (rename, move, confirm)
│   ├── ThemeProvider.tsx, theme.ts    # next-themes wrapper, theme key and type
│   ├── ProgressBar.tsx, Spinner.tsx   # Small shared UI pieces
│   └── ThemeToggle.tsx, AppHeader.tsx, BookCover.tsx, TextReader.tsx
└── lib/
    ├── utils.ts                       # cn() (shadcn)
    ├── api-client.ts                  # Browser: apiFetch(), readerHref()
    ├── folder-tree.ts                 # Folder path / subtree / indented list
    ├── format.ts                      # Relative dates, page labels ("0001")
    ├── image-type.ts                  # Image type from the first bytes
    ├── auth.ts                        # Password check, sessions, requireUser()
    ├── book-cache.ts                  # Mirror page assets to disk; read helpers
    ├── book-text.ts                   # Store / read the page text
    ├── db.ts                          # Postgres pool (pg), withTransaction()
    ├── dedupe.ts                      # Text fingerprint, duplicate merge
    ├── epub-import.ts                 # Upload → database + disk
    ├── epub/index.ts                  # EPUB reader: limits, paths, chapters, virtual pages
    ├── folders.ts                     # Per-user folder tree
    ├── http.ts                        # Route helpers: authorize, parseId, JSON body, errors
    ├── library.ts                     # Shared books + per-user layer and progress
    ├── security.ts                    # Allowlist, fetchUpstream, rate limit
    ├── session-cookie.ts              # Session cookie name and lifetime
    ├── suggest-title.ts               # Title suggestion of the Rename dialog
    └── fliphtml5/
        ├── decoder.ts                 # WASM loader (vm sandbox)
        ├── deString.js                # Upstream Emscripten module (not modified)
        ├── text.ts                    # Search-index text cleanup
        └── index.ts                   # Scraping pipeline
bin/admin.mjs                          # Admin CLI (migrate, users)
db/schema.sql                          # Whole schema, idempotent, applied on every start
test/                                  # npm test (node:test) + real fixtures (FlipHTML5);
                                       #   EPUBs are built synthetically in the tests
```

## UI

Built with [shadcn/ui](https://ui.shadcn.com) (Radix base, `radix-nova`
style, see `components.json`), Tailwind CSS v4 and
[lucide-react](https://lucide.dev) icons.

- Add a component: `npx shadcn@latest add <name>` (it lands in
  `src/components/ui/`, which belongs to the project: edit freely, e.g.
  `input.tsx` is 36 px high on a card background to match the app).
- Theme tokens are the shadcn ones (`--background`, `--primary`, …) in
  `src/app/globals.css`, filled with the app's palette, plus a few extras
  (`--border-strong`, `--subtle`, `--destructive-soft`, `--overlay`,
  `--shadow`).
- Light / dark / system via [next-themes](https://github.com/pacocoursey/next-themes)
  (`.dark` class on `<html>`, saved under `ln.theme` in localStorage).

> On Windows, if `shadcn add` fails with
> `Cannot find module …\node_modules\npm\bin\npm-cli.js`, install the
> dependencies it prints with `npm install …` and run it again: it then
> only writes the files.

## License

Personal project, no license granted. Do not redistribute scraped content.
