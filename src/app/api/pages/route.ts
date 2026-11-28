import { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { ensureBookText } from "@/lib/book-text";
import {
  ensureBookPagesOnDisk,
  removeBookCache,
  tryFlipBookFromDiskCache,
} from "@/lib/book-cache";
import { findDuplicateOf, mergeBookInto } from "@/lib/dedupe";
import { fetchBookPages, normalizeBookUrl } from "@/lib/fliphtml5";
import { getBook, upsertBook } from "@/lib/library";
import { rateLimit, sanitizeError, tooManyRequests } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** First full scrape also mirrors all large + thumb images to disk. */
export const maxDuration = 600;

export async function POST(req: NextRequest) {
  const rl = rateLimit(req, "pages", 20, 60_000);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const user = await requireUser(req);
  if (user instanceof Response) return user;

  let body: { url?: string; libraryId?: number };
  try {
    body = (await req.json()) as { url?: string; libraryId?: number };
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const url = body?.url;
  if (!url || typeof url !== "string" || url.length > 1024) {
    return Response.json({ error: "Missing or invalid 'url' field" }, { status: 400 });
  }

  try {
    const book = await fetchBookPages(url);

    // Persist metadata so the home page can show a library of previous scans.
    // Failures here must not break the scan: we catch and continue.
    let libraryId: number | null = null;
    try {
      libraryId = await upsertBook({
        baseUrl: book.baseUrl,
        bookId: book.bookId,
        title: book.title,
        slug: book.slug,
        totalPages: book.totalPageCount,
        coverUrl: book.pages[0]?.thumbUrl ?? null,
      }, user.id);
    } catch (err) {
      console.error("library upsert failed:", err);
    }

    // Page text (search index) for the text reader; cheap, single file.
    // Fetched before the images: it gives the fingerprint used to spot a
    // book already stored under another FlipHTML5 address.
    if (libraryId !== null) {
      try {
        await ensureBookText(libraryId, book.baseUrl, book.searchTextUrl);
      } catch (err) {
        console.warn("book-text failed:", err);
      }
      try {
        const otherId = await findDuplicateOf(libraryId);
        if (otherId !== null) {
          // The oldest copy wins: its id, cover and disk cache are kept.
          const keepId = Math.min(otherId, libraryId);
          const dupId = Math.max(otherId, libraryId);
          await mergeBookInto(dupId, keepId);
          removeBookCache(dupId);
          console.info(`duplicate: book ${dupId} merged into ${keepId} (${book.baseUrl})`);
          if (dupId === libraryId) {
            const kept = await getBook(keepId, user.id);
            if (kept) {
              return Response.json({
                duplicateOf: {
                  id: kept.id,
                  slug: kept.slug,
                  title: kept.title,
                  lastPage: kept.lastPage,
                },
              });
            }
          }
        }
      } catch (err) {
        console.error("duplicate check failed:", err);
      }
    }

    let pagesCached = false;
    if (libraryId !== null && book.pages.length > 0) {
      const expectedAssets =
        book.pages.length * 2 +
        book.pages.filter((p) => p.overlayUrl).length;
      try {
        const { complete, saved, errors } = await ensureBookPagesOnDisk(
          libraryId,
          book.pages,
        );
        pagesCached = complete;
        if (!complete) {
          console.warn(
            `book-cache incomplete for libraryId=${libraryId}: saved=${saved}/${expectedAssets} errors=${errors.length}`,
          );
          for (const e of errors.slice(0, 5)) console.warn("  ", e);
        }
      } catch (err) {
        console.error("book-cache failed:", err);
      }
    }

    const { searchTextUrl: _omit, ...publicBook } = book;
    void _omit;
    return Response.json({ ...publicBook, libraryId, pagesCached });
  } catch (e) {
    const requestedId =
      typeof body.libraryId === "number" &&
      Number.isInteger(body.libraryId) &&
      body.libraryId > 0
        ? body.libraryId
        : null;
    if (requestedId !== null) {
      try {
        const entry = await getBook(requestedId, user.id);
        if (entry) {
          const { baseUrl: normalized } = normalizeBookUrl(url);
          if (entry.baseUrl === normalized) {
            const fromDisk = tryFlipBookFromDiskCache(requestedId, {
              baseUrl: entry.baseUrl,
              bookId: entry.bookId,
              title: entry.title,
              slug: entry.slug,
            });
            if (fromDisk) {
              return Response.json({
                ...fromDisk,
                libraryId: requestedId,
                pagesCached: true,
              });
            }
          }
        }
      } catch {
        // Invalid URL shape or other fallback guard failures — surface original error.
      }
    }
    return Response.json(
      { error: sanitizeError(e, "Failed to fetch book metadata") },
      { status: 400 },
    );
  }
}
