import "server-only";

import { query, withTransaction } from "@/lib/db";
import { fetchSearchText, fetchSearchTextUrl } from "@/lib/fliphtml5";

export type TextStatus = "ok" | "none";

/** One virtual page of an EPUB, as stored in `book_pages_text.raw`. */
export type EpubPageText = { paragraphs: string[]; headings: number[] };

/**
 * EPUB pages are stored as JSON `{"p": [...], "h": [...]}` (paragraphs,
 * heading indexes): their text is already clean and must not go through
 * the FlipHTML5 cleanup (cleanPageText). Image pages are stored as "".
 */
export function encodeEpubPage(page: EpubPageText): string {
  return JSON.stringify({ p: page.paragraphs, h: page.headings });
}

export function decodeEpubPage(raw: string): EpubPageText {
  if (!raw) return { paragraphs: [], headings: [] };
  try {
    const v = JSON.parse(raw) as { p?: unknown; h?: unknown };
    const paragraphs = Array.isArray(v.p) ? v.p.filter((x): x is string => typeof x === "string") : [];
    const headings = Array.isArray(v.h)
      ? v.h.filter((x): x is number => Number.isInteger(x) && x >= 0 && x < paragraphs.length)
      : [];
    return { paragraphs, headings };
  } catch {
    return { paragraphs: [], headings: [] };
  }
}

/**
 * Make sure the page text of a book is stored. Fetches FlipHTML5's search
 * index once; afterwards the book is marked 'ok' or 'none'. A transient
 * fetch failure throws and leaves the status unset, so a later call retries.
 * `searchTextUrl`: the index URL from a scan (null = the book has none);
 * omitted, it is read from the book's config.
 */
export async function ensureBookText(
  bookId: number,
  baseUrl: string,
  searchTextUrl?: string | null,
): Promise<TextStatus> {
  const [row] = await query<{ text_status: string | null; source: string }>(
    `SELECT text_status, source FROM books WHERE id = $1`,
    [bookId],
  );
  if (!row) throw new Error("Book not found");
  if (row.text_status === "ok" || row.text_status === "none") return row.text_status;
  // An EPUB's text is stored at import: never fetch anything for it.
  if (row.source !== "fliphtml5") return "none";

  const url =
    searchTextUrl === undefined ? await fetchSearchTextUrl(baseUrl) : searchTextUrl;
  const pages = url ? await fetchSearchText(url) : null;

  return withTransaction(async (client) => {
    // Another request may have stored the text while we were fetching.
    const { rows } = await client.query<{ text_status: string | null }>(
      `SELECT text_status FROM books WHERE id = $1 FOR UPDATE`,
      [bookId],
    );
    if (!rows[0]) throw new Error("Book not found");
    const current = rows[0].text_status;
    if (current === "ok" || current === "none") return current;

    await client.query(`DELETE FROM book_pages_text WHERE book_id = $1`, [bookId]);
    if (pages) {
      await client.query(
        `INSERT INTO book_pages_text (book_id, page, raw)
         SELECT $1, ord, txt FROM unnest($2::text[]) WITH ORDINALITY AS t(txt, ord)`,
        [bookId, pages],
      );
    }
    const status: TextStatus = pages ? "ok" : "none";
    await client.query(`UPDATE books SET text_status = $2 WHERE id = $1`, [bookId, status]);
    return status;
  });
}

/** Raw text per page (index 0 = page 1). */
export async function getBookTextPages(bookId: number): Promise<string[]> {
  const rows = await query<{ page: number; raw: string }>(
    `SELECT page, raw FROM book_pages_text WHERE book_id = $1 ORDER BY page`,
    [bookId],
  );
  const out: string[] = [];
  for (const r of rows) out[r.page - 1] = r.raw;
  return Array.from(out, (t) => t ?? "");
}
