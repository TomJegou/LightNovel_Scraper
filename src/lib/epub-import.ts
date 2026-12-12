import "server-only";

import crypto from "node:crypto";
import fs from "node:fs";

import { epubFilePath, removeBookCache, writeEpubFiles } from "@/lib/book-cache";
import { encodeEpubPage } from "@/lib/book-text";
import { query, withTransaction } from "@/lib/db";
import { parseEpub } from "@/lib/epub";
import { slugify } from "@/lib/fliphtml5";
import { pageLabel } from "@/lib/format";
import { getBook, updateUserBook, type LibraryEntry } from "@/lib/library";

/**
 * Add an uploaded EPUB to the shared library: book row, page text and
 * table of contents in the database, original file + images on disk.
 * The same file uploaded again (same SHA-256) is the same book: it is only
 * shown again to the uploader if they had hidden it.
 * Throws EpubError for a file that cannot be read (→ 400).
 */
export async function importEpub(
  data: Uint8Array,
  fileName: string | null,
  userId: number,
): Promise<{ entry: LibraryEntry; created: boolean }> {
  const sha = crypto.createHash("sha256").update(data).digest("hex");
  const baseUrl = `epub:sha256:${sha}`;

  const existing = await findEpub(baseUrl);
  if (existing !== null) {
    if (fs.existsSync(epubFilePath(existing))) {
      await updateUserBook(userId, existing, { hidden: false });
      return { entry: (await getBook(existing, userId))!, created: false };
    }
    // Left over by an import that failed half way: start again.
    await query(`DELETE FROM books WHERE id = $1`, [existing]);
    removeBookCache(existing);
  }

  const book = await parseEpub(data);
  const fallbackTitle = fileName?.replace(/\.epub$/i, "").replace(/\s+/g, " ").trim().slice(0, 200) || null;
  const title = book.title ?? fallbackTitle;
  const bookId = `epub/${sha.slice(0, 12)}`;
  const count = book.pages.length;

  const id = await withTransaction(async (client) => {
    // text_status 'ok' even for an image-only EPUB (manga, scans): EPUBs
    // are read in the text mode only, which shows a page without paragraphs
    // as its image. 'none' would leave nothing to read.
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO books (base_url, book_id, title, slug, total_pages, source, toc, text_status, last_scanned_at)
       VALUES ($1, $2, $3, $4, $5, 'epub', $6, 'ok', now())
       ON CONFLICT (base_url) DO NOTHING
       RETURNING id`,
      [baseUrl, bookId, title, slugify(title, bookId), count, JSON.stringify(book.toc)],
    );
    if (!rows[0]) return null; // uploaded at the same moment by someone else
    await client.query(
      `INSERT INTO book_pages_text (book_id, page, raw)
       SELECT $1, ord, txt FROM unnest($2::text[]) WITH ORDINALITY AS t(txt, ord)`,
      [rows[0].id, book.pages.map((p) => (p.kind === "text" ? encodeEpubPage(p) : ""))],
    );
    return rows[0].id;
  });
  if (id === null) {
    // Same file imported at the same moment by another request: use that
    // book (its files may still be being written, so no check here).
    const other = await findEpub(baseUrl);
    if (other === null) throw new Error("EPUB import conflict");
    await updateUserBook(userId, other, { hidden: false });
    return { entry: (await getBook(other, userId))!, created: false };
  }

  try {
    // A new id gets a clean folder: leftovers under the same id (a database
    // restored or reset while the cache volume was kept) must not mix in.
    removeBookCache(id);
    await writeEpubFiles(id, {
      original: data,
      images: book.pages.flatMap((p, i) =>
        p.kind === "image" ? [{ label: pageLabel(i, count), data: p.data }] : [],
      ),
      cover: book.cover?.data ?? null,
    });
  } catch (e) {
    await query(`DELETE FROM books WHERE id = $1`, [id]).catch(() => {});
    removeBookCache(id);
    throw e;
  }

  await updateUserBook(userId, id, { hidden: false });
  return { entry: (await getBook(id, userId))!, created: true };
}

async function findEpub(baseUrl: string): Promise<number | null> {
  const rows = await query<{ id: number }>(`SELECT id FROM books WHERE base_url = $1`, [baseUrl]);
  return rows[0]?.id ?? null;
}
