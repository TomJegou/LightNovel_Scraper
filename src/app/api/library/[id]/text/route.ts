import { NextRequest } from "next/server";

import { decodeEpubPage, ensureBookText, getBookTextPages } from "@/lib/book-text";
import { cleanPageText } from "@/lib/fliphtml5/text";
import { getBook, getToc } from "@/lib/library";
import { authorize, jsonError, parseId } from "@/lib/http";
import { sanitizeError } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * Book text split into paragraphs per page:
 *   { status: "ok", source, merge, toc, pages: [{ page: 1, paragraphs: [...], headings: [] }, ...] }
 *   { status: "none", source, toc: [], pages: [] }   (no text layer: images only)
 * FlipHTML5 text is cleaned on read so heuristics can improve without
 * re-fetching; `merge: true` lets the client join a paragraph cut by a page
 * break. EPUB text is stored clean, with headings and a table of contents.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const user = await authorize(req, "book-text", 60);
  if (user instanceof Response) return user;

  const id = parseId((await params).id);
  if (id === null) return jsonError("Invalid id", 400);

  try {
    const entry = await getBook(id, user.id);
    if (!entry) return jsonError("Not found", 404);

    const status = await ensureBookText(id, entry.baseUrl);
    if (status === "none") {
      return Response.json({ status, source: entry.source, pages: [], toc: [] });
    }

    const raw = await getBookTextPages(id);
    if (entry.source === "epub") {
      // Stored clean at import: no FlipHTML5 cleanup, and pages always end
      // between paragraphs (merge: false).
      return Response.json({
        status,
        source: entry.source,
        merge: false,
        pages: raw.map((t, i) => ({ page: i + 1, ...decodeEpubPage(t) })),
        toc: await getToc(id),
      });
    }
    return Response.json({
      status,
      source: entry.source,
      merge: true,
      pages: raw.map((t, i) => ({ page: i + 1, paragraphs: cleanPageText(t), headings: [] })),
      toc: [],
    });
  } catch (e) {
    return jsonError(sanitizeError(e, "Failed to load book text"), 502);
  }
}
