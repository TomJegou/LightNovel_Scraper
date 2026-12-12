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

-- Per-user layer on the shared catalogue (see v5 below). Originally the
-- per-user library; now only custom title, folder and hidden flag.
CREATE TABLE IF NOT EXISTS user_books (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_id  INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  -- Unused since v5 (books.first_seen_at is the "date added"); kept so the
  -- data survives if the library goes per-user again.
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

-- v4: duplicate detection. SHA-256 of the normalised text of every page
-- (NULL when the book has no or too little text). Not unique: duplicates
-- found at scan time are merged in code.
ALTER TABLE books ADD COLUMN IF NOT EXISTS fingerprint TEXT;
CREATE INDEX IF NOT EXISTS idx_books_fingerprint ON books(fingerprint);

-- v4: per-user folders (tree) and per-user book title.
CREATE TABLE IF NOT EXISTS folders (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id  INTEGER REFERENCES folders(id) ON DELETE CASCADE,
  name       TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_folders_user ON folders(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_folders_name
  ON folders(user_id, COALESCE(parent_id, 0), lower(name));

ALTER TABLE user_books ADD COLUMN IF NOT EXISTS custom_title TEXT;
ALTER TABLE user_books ADD COLUMN IF NOT EXISTS folder_id INTEGER
  REFERENCES folders(id) ON DELETE SET NULL;

-- v5: shared library. Every book in `books` is visible to every user;
-- `user_books` is now an optional per-user layer (custom title, folder,
-- hidden). Hiding a book only removes it from that user's view.
ALTER TABLE user_books ADD COLUMN IF NOT EXISTS hidden BOOLEAN NOT NULL DEFAULT false;

-- v6: books uploaded as EPUB files. `source` says where a book comes from;
-- an EPUB's `base_url` is "epub:sha256:<hash of the file>" (unique, so the
-- same file uploaded twice is the same book). `toc` holds its table of
-- contents: [{ "title": "…", "page": 12 }] (1-based virtual pages).
ALTER TABLE books ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'fliphtml5';
ALTER TABLE books ADD COLUMN IF NOT EXISTS toc JSONB;
