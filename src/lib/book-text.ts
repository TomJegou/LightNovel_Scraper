import "server-only";

import { getPool, query } from "@/lib/db";
import { fetchSearchText, searchTextUrlFor } from "@/lib/fliphtml5";

export type TextStatus = "ok" | "none";

/**
 * Make sure the page text of a book is stored. Fetches FlipHTML5's search
 * index once; afterwards the book is marked 'ok' or 'none'.
 */
export async function ensureBookText(
  bookId: number,
  baseUrl: string,
  searchTextUrl?: string | null,
): Promise<TextStatus> {
  const [row] = await query<{ text_status: string | null }>(
    `SELECT text_status FROM books WHERE id = $1`,
    [bookId],
  );
  if (!row) throw new Error("Book not found");
  if (row.text_status === "ok" || row.text_status === "none") return row.text_status;

  const url = searchTextUrl ?? searchTextUrlFor(baseUrl);
  const pages = url ? await fetchSearchText(url) : null;

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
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
    await client.query("COMMIT");
    return status;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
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
