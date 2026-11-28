import { NextRequest } from "next/server";

import { requireUser } from "@/lib/auth";
import { ensureBookText, getBookTextPages } from "@/lib/book-text";
import { cleanPageText } from "@/lib/fliphtml5/text";
import { getBook } from "@/lib/library";
import { rateLimit, sanitizeError, tooManyRequests } from "@/lib/security";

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
  const rl = rateLimit(req, "book-text", 60, 60_000);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const user = await requireUser(req);
  if (user instanceof Response) return user;

  const { id: rawId } = await params;
  const id = /^\d{1,9}$/.test(rawId) ? Number(rawId) : 0;
  if (id <= 0) return Response.json({ error: "Invalid id" }, { status: 400 });

  try {
    const entry = await getBook(id, user.id);
    if (!entry) return Response.json({ error: "Not found" }, { status: 404 });

    const status = await ensureBookText(id, entry.baseUrl);
    if (status === "none") return Response.json({ status, pages: [] });

    const raw = await getBookTextPages(id);
    return Response.json({
      status,
      pages: raw.map((t, i) => ({ page: i + 1, paragraphs: cleanPageText(t) })),
    });
  } catch (e) {
    return Response.json(
      { error: sanitizeError(e, "Failed to load book text") },
      { status: 502 },
    );
  }
}
