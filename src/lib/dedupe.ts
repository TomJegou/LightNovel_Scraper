import "server-only";

import crypto from "node:crypto";

import { getBookTextPages } from "@/lib/book-text";
import { query, withTransaction } from "@/lib/db";
import { cleanPageText } from "@/lib/fliphtml5/text";

/**
 * Below this many normalised characters a book has too little text to tell
 * it apart (image-only books, a single credits page…): no fingerprint.
 */
const MIN_FINGERPRINT_CHARS = 2000;

/**
 * Fingerprint of a book's text: SHA-256 of every page's paragraphs, with
 * watermarks and page numbers dropped (cleanPageText), lower-cased and
 * reduced to letters and digits. The same volume re-uploaded at another
 * FlipHTML5 address, with other watermarks or spacing, gets the same value.
 */
export function fingerprintFromPages(pages: string[]): string | null {
  const normalised = pages
    .map((raw) =>
      cleanPageText(raw)
        .join(" ")
        .normalize("NFKD")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ""),
    )
    .filter((p) => p.length > 0);
  const length = normalised.reduce((n, p) => n + p.length, 0);
  if (length < MIN_FINGERPRINT_CHARS) return null;
  return `${FINGERPRINT_VERSION}:${crypto.createHash("sha256").update(normalised.join("\n")).digest("hex")}`;
}

/**
 * Stored fingerprints carry the version of the text cleaning that produced
 * them. Bump it whenever cleanPageText changes what it keeps: older values
 * are recomputed (backfill) instead of silently never matching new books.
 *   v1 (no prefix): footers without "https://" were kept.
 *   v2: page footers stripped (stripPageFooter).
 */
const FINGERPRINT_VERSION = "v2";
/** Stored when the book has too little text: computed, nothing to compare. */
const NO_FINGERPRINT = `${FINGERPRINT_VERSION}:none`;

const isCurrent = (stored: string | null): stored is string =>
  stored !== null && stored.startsWith(`${FINGERPRINT_VERSION}:`);

/**
 * Compute and store the fingerprint of a book whose text is already stored
 * (text_status 'ok'). Returns the fingerprint, or null if there is none.
 * A book with too little text stores NO_FINGERPRINT so it is not computed again.
 */
async function ensureFingerprint(bookId: number): Promise<string | null> {
  const [row] = await query<{ fingerprint: string | null; text_status: string | null }>(
    // EPUB books never take part: merging deletes the newer book's disk
    // folder, which for an EPUB holds the only copy of the uploaded file.
    `SELECT fingerprint, text_status FROM books WHERE id = $1 AND source = 'fliphtml5'`,
    [bookId],
  );
  if (!row) return null;
  if (isCurrent(row.fingerprint)) {
    return row.fingerprint === NO_FINGERPRINT ? null : row.fingerprint;
  }
  if (row.text_status !== "ok") return null;
  const fingerprint = fingerprintFromPages(await getBookTextPages(bookId));
  await query(`UPDATE books SET fingerprint = $2 WHERE id = $1`, [
    bookId,
    fingerprint ?? NO_FINGERPRINT,
  ]);
  return fingerprint;
}

/**
 * Fingerprint the books that have text but no current fingerprint (scanned
 * before duplicate detection, or fingerprinted by an older cleaning).
 * Cheap: the text is in the DB.
 */
export async function backfillFingerprints(limit = 50): Promise<number> {
  const rows = await query<{ id: number }>(
    `SELECT id FROM books
     WHERE text_status = 'ok' AND source = 'fliphtml5'
       AND (fingerprint IS NULL OR fingerprint NOT LIKE $2)
     ORDER BY id LIMIT $1`,
    [limit, `${FINGERPRINT_VERSION}:%`],
  );
  for (const r of rows) await ensureFingerprint(r.id);
  return rows.length;
}

/** Oldest other book with the same fingerprint, if any. */
export async function findDuplicateOf(bookId: number): Promise<number | null> {
  const fingerprint = await ensureFingerprint(bookId);
  if (!fingerprint) return null;
  // Books still carrying an older fingerprint version would never match.
  await backfillFingerprints();
  const rows = await query<{ id: number }>(
    `SELECT id FROM books
     WHERE fingerprint = $1 AND id <> $2 AND source = 'fliphtml5'
     ORDER BY id LIMIT 1`,
    [fingerprint, bookId],
  );
  return rows[0]?.id ?? null;
}

/**
 * Fold book `dupId` into `keepId`: each user's layer on the duplicate
 * (folder, custom title, hidden flag) moves to the kept book unless they
 * already had one there, reading progress keeps the most recent position,
 * then the duplicate row is deleted (its text goes with it, by cascade).
 * The caller removes the duplicate's disk cache.
 */
export async function mergeBookInto(dupId: number, keepId: number): Promise<void> {
  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO user_books (user_id, book_id, custom_title, folder_id, hidden)
       SELECT user_id, $2, custom_title, folder_id, hidden
       FROM user_books WHERE book_id = $1
       ON CONFLICT (user_id, book_id) DO NOTHING`,
      [dupId, keepId],
    );
    await client.query(
      `INSERT INTO reading_progress (user_id, book_id, last_page, updated_at)
       SELECT user_id, $2, last_page, updated_at
       FROM reading_progress WHERE book_id = $1
       ON CONFLICT (user_id, book_id) DO UPDATE SET
         last_page  = CASE WHEN excluded.updated_at > reading_progress.updated_at
                           THEN excluded.last_page ELSE reading_progress.last_page END,
         updated_at = GREATEST(excluded.updated_at, reading_progress.updated_at)`,
      [dupId, keepId],
    );
    await client.query(`DELETE FROM books WHERE id = $1`, [dupId]);
  });
}
