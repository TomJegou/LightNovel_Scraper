import { NextRequest } from "next/server";

import { ensureBookText, getBookTextPages } from "@/lib/book-text";
import { cleanPageText } from "@/lib/fliphtml5/text";
import { getBook } from "@/lib/library";
import { authorize, jsonError, parseId } from "@/lib/http";
import { sanitizeError } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * Book text split into paragraphs per page:
 *   { status: "ok", pages: [{ page: 1, paragraphs: [...] }, ...] }
 *   { status: "none", pages: [] }   (no text layer: images only)
 * Cleaning runs on read so heuristics can improve without re-fetching.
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
    if (status === "none") return Response.json({ status, pages: [] });

    const raw = await getBookTextPages(id);
    return Response.json({
      status,
      pages: raw.map((t, i) => ({ page: i + 1, paragraphs: cleanPageText(t) })),
    });
  } catch (e) {
    return jsonError(sanitizeError(e, "Failed to load book text"), 502);
  }
}
