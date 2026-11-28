-- LightNovel Scraper schema. Idempotent: safe to run on every start
-- (`node bin/admin.mjs migrate`).

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- `id` is the SHA-256 (hex) of the opaque token stored in the cookie, so a
-- leaked DB dump cannot be replayed as a live session.
CREATE TABLE IF NOT EXISTS sessions (
  id          TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

-- Shared catalogue of scanned books (the on-disk page cache is keyed on id).
CREATE TABLE IF NOT EXISTS books (
  id              SERIAL PRIMARY KEY,
  base_url        TEXT NOT NULL UNIQUE,
  book_id         TEXT NOT NULL,
  title           TEXT,
  slug            TEXT NOT NULL,
  total_pages     INTEGER NOT NULL DEFAULT 0,
  first_seen_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_scanned_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Per-user library: which books each user has added. The `books` row and
-- its disk cache are shared; they are dropped when the last link goes.
CREATE TABLE IF NOT EXISTS user_books (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_id  INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, book_id)
);
CREATE INDEX IF NOT EXISTS idx_user_books_book ON user_books(book_id);

-- Per-user reading position, synced across devices.
CREATE TABLE IF NOT EXISTS reading_progress (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_id    INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  last_page  INTEGER NOT NULL CHECK (last_page >= 1),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, book_id)
);
CREATE INDEX IF NOT EXISTS idx_progress_user_updated
  ON reading_progress(user_id, updated_at DESC);

-- v2: cover thumbnail (first page) for the library grid.
ALTER TABLE books ADD COLUMN IF NOT EXISTS cover_url TEXT;

-- v3: page text from FlipHTML5's search index.
-- text_status: NULL = not fetched yet, 'ok' = rows in book_pages_text, 'none' = no text available.
ALTER TABLE books ADD COLUMN IF NOT EXISTS text_status TEXT;
CREATE TABLE IF NOT EXISTS book_pages_text (
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  page    INTEGER NOT NULL CHECK (page >= 1),
  raw     TEXT NOT NULL,
  PRIMARY KEY (book_id, page)
);
