import "server-only";

import { getPool, query } from "@/lib/db";

export type LibraryEntry = {
  id: number;
  baseUrl: string;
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
  /** When the current user added it to their library. */
  firstSeenAt: number;
  /** Last time the current user read it (falls back to when it was added). */
  lastReadAt: number;
  /** Current user's saved page, or null if never opened. */
  lastPage: number | null;
};

type BookRow = {
  id: number;
  base_url: string;
  book_id: string;
  title: string | null;
  slug: string;
  total_pages: number;
  cover_url: string | null;
  custom_title: string | null;
  folder_id: number | null;
  added_at: Date;
  last_page: number | null;
  progress_updated_at: Date | null;
};

function rowToEntry(row: BookRow): LibraryEntry {
  return {
    id: row.id,
    baseUrl: row.base_url,
    bookId: row.book_id,
    title: row.custom_title ?? row.title,
    originalTitle: row.title,
    slug: row.slug,
    totalPages: row.total_pages,
    folderId: row.folder_id,
    hasCover: row.cover_url !== null,
    firstSeenAt: row.added_at.getTime(),
    lastReadAt: (row.progress_updated_at ?? row.added_at).getTime(),
    lastPage: row.last_page ?? null,
  };
}

/** Books in the user's library ($1 = user id), with their progress. */
const SELECT_USER_BOOKS = `
  SELECT b.id, b.base_url, b.book_id, b.title, b.slug, b.total_pages, b.cover_url,
         ub.custom_title, ub.folder_id, ub.added_at, p.last_page, p.updated_at AS progress_updated_at
  FROM user_books ub
  JOIN books b ON b.id = ub.book_id
  LEFT JOIN reading_progress p ON p.book_id = b.id AND p.user_id = ub.user_id
  WHERE ub.user_id = $1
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

async function linkBook(userId: number, bookId: number): Promise<void> {
  await query(
    `INSERT INTO user_books (user_id, book_id) VALUES ($1, $2)
     ON CONFLICT DO NOTHING`,
    [userId, bookId],
  );
}

/**
 * Upsert when only the identity is known (no scrape yet) and add the book
 * to the user's library. `total_pages` stays 0 on insert, preserved on conflict.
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
       title   = excluded.title,
       slug    = excluded.slug
     RETURNING id`,
    [input.baseUrl, input.bookId, input.title, input.slug],
  );
  await linkBook(userId, row.id);
  return (await getBook(row.id, userId))!;
}

/** Upsert after a full scrape (refreshes page count) and link to the user. */
export async function upsertBook(input: UpsertInput, userId: number): Promise<number> {
  const [row] = await query<{ id: number }>(
    `INSERT INTO books (base_url, book_id, title, slug, total_pages, cover_url)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (base_url) DO UPDATE SET
       book_id         = excluded.book_id,
       title           = excluded.title,
       slug            = excluded.slug,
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
  await linkBook(userId, row.id);
  return row.id;
}

export async function listBooks(userId: number, limit = 1000): Promise<LibraryEntry[]> {
  const rows = await query<BookRow>(
    `${SELECT_USER_BOOKS}
     ORDER BY COALESCE(p.updated_at, ub.added_at) DESC
     LIMIT $2`,
    [userId, limit],
  );
  return rows.map(rowToEntry);
}

/** Null if the book is not in this user's library. */
export async function getBook(id: number, userId: number): Promise<LibraryEntry | null> {
  const rows = await query<BookRow>(`${SELECT_USER_BOOKS} AND b.id = $2`, [userId, id]);
  return rows[0] ? rowToEntry(rows[0]) : null;
}

/**
 * Remove a book from the user's library (and their progress on it).
 * If no other user still has it, the shared `books` row is deleted too and
 * `orphaned` is true so the caller can drop the disk cache.
 */
export async function removeFromLibrary(
  userId: number,
  bookId: number,
): Promise<{ removed: boolean; orphaned: boolean }> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const del = await client.query(
      `DELETE FROM user_books WHERE user_id = $1 AND book_id = $2`,
      [userId, bookId],
    );
    if (!del.rowCount) {
      await client.query("ROLLBACK");
      return { removed: false, orphaned: false };
    }
    await client.query(
      `DELETE FROM reading_progress WHERE user_id = $1 AND book_id = $2`,
      [userId, bookId],
    );
    const orphan = await client.query(
      `DELETE FROM books
       WHERE id = $1
         AND NOT EXISTS (SELECT 1 FROM user_books WHERE book_id = $1)`,
      [bookId],
    );
    await client.query("COMMIT");
    return { removed: true, orphaned: (orphan.rowCount ?? 0) > 0 };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export const MAX_TITLE_LENGTH = 200;

export type UpdateResult = "ok" | "not-found" | "bad-folder";

/**
 * Per-user changes to a book of their library. `title: null` (or blank)
 * restores the original title; `folderId: null` moves it to the root.
 */
export async function updateUserBook(
  userId: number,
  bookId: number,
  changes: { title?: string | null; folderId?: number | null },
): Promise<UpdateResult> {
  if (typeof changes.folderId === "number") {
    const owned = await query(`SELECT 1 FROM folders WHERE id = $1 AND user_id = $2`, [
      changes.folderId,
      userId,
    ]);
    if (owned.length === 0) return "bad-folder";
  }
  const sets: string[] = [];
  const params: unknown[] = [userId, bookId];
  if (changes.title !== undefined) {
    params.push(changes.title?.replace(/\s+/g, " ").trim() || null);
    sets.push(`custom_title = $${params.length}`);
  }
  if (changes.folderId !== undefined) {
    params.push(changes.folderId);
    sets.push(`folder_id = $${params.length}`);
  }
  if (sets.length === 0) {
    return (await getBook(bookId, userId)) ? "ok" : "not-found";
  }
  const rows = await query(
    `UPDATE user_books SET ${sets.join(", ")}
     WHERE user_id = $1 AND book_id = $2
     RETURNING book_id`,
    params,
  );
  return rows.length > 0 ? "ok" : "not-found";
}

/** Returns false if the book is not in the user's library. */
export async function saveProgress(
  userId: number,
  bookId: number,
  page: number,
): Promise<boolean> {
  const rows = await query<{ book_id: number }>(
    `INSERT INTO reading_progress (user_id, book_id, last_page)
     SELECT user_id, book_id, $3 FROM user_books
     WHERE user_id = $1 AND book_id = $2
     ON CONFLICT (user_id, book_id) DO UPDATE SET
       last_page  = excluded.last_page,
       updated_at = now()
     RETURNING book_id`,
    [userId, bookId, page],
  );
  return rows.length > 0;
}

/** Cover source for a book in the user's library (null if not theirs). */
export async function getCover(
  id: number,
  userId: number,
): Promise<{ coverUrl: string | null } | null> {
  const rows = await query<{ cover_url: string | null }>(
    `SELECT b.cover_url FROM user_books ub JOIN books b ON b.id = ub.book_id
     WHERE ub.user_id = $1 AND b.id = $2`,
    [userId, id],
  );
  return rows[0] ? { coverUrl: rows[0].cover_url } : null;
}
