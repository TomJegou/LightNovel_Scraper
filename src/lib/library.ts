import "server-only";

import { query } from "@/lib/db";

/** Where a book comes from: scanned on FlipHTML5, or uploaded as a file. */
export type BookSource = "fliphtml5" | "epub";

export type LibraryEntry = {
  id: number;
  /** FlipHTML5 address, or "epub:sha256:<hash>" for an uploaded EPUB. */
  baseUrl: string;
  source: BookSource;
  bookId: string;
  /** Title shown to the current user: their custom title, else the book's. */
  title: string | null;
  /** Title scraped from FlipHTML5 (shared by every user). */
  originalTitle: string | null;
  slug: string;
  totalPages: number;
  /** Current user's folder, null = library root. */
  folderId: number | null;
  /** Has a cover (first page thumbnail), served by /api/cover/:id. */
  hasCover: boolean;
  /** When the book was added to the shared library. */
  firstSeenAt: number;
  /** Hidden by the current user (only listed with includeHidden). */
  hidden: boolean;
  /** Last time the current user read it (falls back to when it was added). */
  lastReadAt: number;
  /** Current user's saved page, or null if never opened. */
  lastPage: number | null;
};

type BookRow = {
  id: number;
  base_url: string;
  source: string;
  book_id: string;
  title: string | null;
  slug: string;
  total_pages: number;
  cover_url: string | null;
  custom_title: string | null;
  folder_id: number | null;
  hidden: boolean | null;
  first_seen_at: Date;
  last_page: number | null;
  progress_updated_at: Date | null;
};

function rowToEntry(row: BookRow): LibraryEntry {
  return {
    id: row.id,
    baseUrl: row.base_url,
    source: row.source === "epub" ? "epub" : "fliphtml5",
    bookId: row.book_id,
    title: row.custom_title ?? row.title,
    originalTitle: row.title,
    slug: row.slug,
    totalPages: row.total_pages,
    folderId: row.folder_id,
    // An EPUB's cover only exists on disk (thumbnail of page 1); a missing
    // one gives a 404 and the client's placeholder.
    hasCover: row.cover_url !== null || row.source === "epub",
    firstSeenAt: row.first_seen_at.getTime(),
    hidden: row.hidden === true,
    lastReadAt: (row.progress_updated_at ?? row.first_seen_at).getTime(),
    lastPage: row.last_page ?? null,
  };
}

/**
 * Shared catalogue: every book, with the current user's ($1) optional layer
 * (custom title, folder, hidden) and reading progress.
 */
const SELECT_BOOKS = `
  SELECT b.id, b.base_url, b.source, b.book_id, b.title, b.slug, b.total_pages, b.cover_url,
         b.first_seen_at, ub.custom_title, ub.folder_id, ub.hidden,
         p.last_page, p.updated_at AS progress_updated_at
  FROM books b
  LEFT JOIN user_books ub ON ub.book_id = b.id AND ub.user_id = $1
  LEFT JOIN reading_progress p ON p.book_id = b.id AND p.user_id = $1
`;

export type UpsertInput = {
  baseUrl: string;
  bookId: string;
  title: string | null;
  slug: string;
  totalPages: number;
  coverUrl: string | null;
};

export type UpsertMinimalInput = Omit<UpsertInput, "totalPages" | "coverUrl">;

/** Adding a book (again) makes it visible to this user if they had hidden it. */
async function unhideBook(userId: number, bookId: number): Promise<void> {
  await query(
    `UPDATE user_books SET hidden = false
     WHERE user_id = $1 AND book_id = $2 AND hidden`,
    [userId, bookId],
  );
}

/**
 * Upsert when only the identity is known (no scrape yet). The book joins
 * the shared library. `total_pages` stays 0 on insert, preserved on conflict.
 * A missing title (page without <title>) never replaces a stored one.
 */
export async function upsertMinimal(
  input: UpsertMinimalInput,
  userId: number,
): Promise<LibraryEntry> {
  const [row] = await query<{ id: number }>(
    `INSERT INTO books (base_url, book_id, title, slug)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (base_url) DO UPDATE SET
       book_id = excluded.book_id,
       title   = COALESCE(excluded.title, books.title),
       slug    = CASE WHEN excluded.title IS NULL THEN books.slug ELSE excluded.slug END
     RETURNING id`,
    [input.baseUrl, input.bookId, input.title, input.slug],
  );
  await unhideBook(userId, row.id);
  return (await getBook(row.id, userId))!;
}

/** Upsert after a full scrape (refreshes page count). */
export async function upsertBook(input: UpsertInput, userId: number): Promise<number> {
  const [row] = await query<{ id: number }>(
    `INSERT INTO books (base_url, book_id, title, slug, total_pages, cover_url)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (base_url) DO UPDATE SET
       book_id         = excluded.book_id,
       title           = COALESCE(excluded.title, books.title),
       slug            = CASE WHEN excluded.title IS NULL THEN books.slug ELSE excluded.slug END,
       total_pages     = excluded.total_pages,
       cover_url       = excluded.cover_url,
       last_scanned_at = now()
     RETURNING id`,
    [
      input.baseUrl,
      input.bookId,
      input.title,
      input.slug,
      input.totalPages,
      input.coverUrl,
    ],
  );
  await unhideBook(userId, row.id);
  return row.id;
}

/** The whole shared library as seen by `userId` (hidden books only on request). */
export async function listBooks(
  userId: number,
  { includeHidden = false }: { includeHidden?: boolean } = {},
): Promise<LibraryEntry[]> {
  const rows = await query<BookRow>(
    `${SELECT_BOOKS}
     WHERE $2 OR NOT COALESCE(ub.hidden, false)
     ORDER BY COALESCE(p.updated_at, b.first_seen_at) DESC`,
    [userId, includeHidden],
  );
  return rows.map(rowToEntry);
}

/** Null if the book does not exist. Hidden books are returned too. */
export async function getBook(id: number, userId: number): Promise<LibraryEntry | null> {
  const rows = await query<BookRow>(`${SELECT_BOOKS} WHERE b.id = $2`, [userId, id]);
  return rows[0] ? rowToEntry(rows[0]) : null;
}

/**
 * Hide a book from this user's view. The book stays in the shared library
 * for everyone else, and the user's progress is kept for when they un-hide it.
 * Returns false if the book does not exist.
 */
export async function hideBook(userId: number, bookId: number): Promise<boolean> {
  return (await updateUserBook(userId, bookId, { hidden: true })) === "ok";
}

export const MAX_TITLE_LENGTH = 200;

export type UpdateResult = "ok" | "not-found" | "bad-folder";

/**
 * Per-user changes to a book of the shared library. `title: null` (or
 * blank) restores the original title; `folderId: null` moves it to the root.
 */
export async function updateUserBook(
  userId: number,
  bookId: number,
  changes: { title?: string | null; folderId?: number | null; hidden?: boolean },
): Promise<UpdateResult> {
  if (typeof changes.folderId === "number") {
    const owned = await query(`SELECT 1 FROM folders WHERE id = $1 AND user_id = $2`, [
      changes.folderId,
      userId,
    ]);
    if (owned.length === 0) return "bad-folder";
  }
  const cols: string[] = [];
  const params: unknown[] = [userId, bookId];
  if (changes.title !== undefined) {
    params.push(changes.title?.replace(/\s+/g, " ").trim() || null);
    cols.push("custom_title");
  }
  if (changes.folderId !== undefined) {
    params.push(changes.folderId);
    cols.push("folder_id");
  }
  if (changes.hidden !== undefined) {
    params.push(changes.hidden);
    cols.push("hidden");
  }
  if (cols.length === 0) {
    return (await getBook(bookId, userId)) ? "ok" : "not-found";
  }
  // The user's row may not exist yet (book scanned by someone else).
  const rows = await query(
    `INSERT INTO user_books (user_id, book_id, ${cols.join(", ")})
     SELECT $1, id, ${cols.map((_, i) => `$${i + 3}`).join(", ")} FROM books WHERE id = $2
     ON CONFLICT (user_id, book_id) DO UPDATE SET
       ${cols.map((c) => `${c} = excluded.${c}`).join(",\n       ")}
     RETURNING book_id`,
    params,
  );
  return rows.length > 0 ? "ok" : "not-found";
}

/** Returns false if the book does not exist. */
export async function saveProgress(
  userId: number,
  bookId: number,
  page: number,
): Promise<boolean> {
  const rows = await query<{ book_id: number }>(
    `INSERT INTO reading_progress (user_id, book_id, last_page)
     SELECT $1, id, $3 FROM books WHERE id = $2
     ON CONFLICT (user_id, book_id) DO UPDATE SET
       last_page  = excluded.last_page,
       updated_at = now()
     RETURNING book_id`,
    [userId, bookId, page],
  );
  return rows.length > 0;
}

/** Cover source for a book (null if the book does not exist). */
export async function getCover(
  id: number,
): Promise<{ coverUrl: string | null; source: BookSource } | null> {
  const rows = await query<{ cover_url: string | null; source: string }>(
    `SELECT cover_url, source FROM books WHERE id = $1`,
    [id],
  );
  if (!rows[0]) return null;
  return { coverUrl: rows[0].cover_url, source: rows[0].source === "epub" ? "epub" : "fliphtml5" };
}

/** Table of contents of an EPUB book ([] for other books). */
export async function getToc(id: number): Promise<Array<{ title: string; page: number }>> {
  const rows = await query<{ toc: Array<{ title: string; page: number }> | null }>(
    `SELECT toc FROM books WHERE id = $1`,
    [id],
  );
  return rows[0]?.toc ?? [];
}
