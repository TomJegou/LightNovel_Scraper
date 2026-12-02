import { NextRequest } from "next/server";
import { fetchBookTitle, normalizeBookUrl, slugify } from "@/lib/fliphtml5";
import { upsertMinimal } from "@/lib/library";
import {
  authorize,
  jsonError,
  readBookUrl,
  readJsonObject,
  upstreamErrorResponse,
} from "@/lib/http";
import { sanitizeError } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Lightweight book resolver used by the home page to get { id, slug }
 * before redirecting to /read/[id]/[slug]. Unlike /api/pages, this does
 * NOT fetch or decrypt config.js — it only fetches the book's HTML page
 * to extract the title, so we can stay cheap and responsive. That fetch also
 * checks the book exists: nothing is added to the shared library otherwise.
 */
export async function POST(req: NextRequest) {
  const user = await authorize(req, "resolve", 30);
  if (user instanceof Response) return user;

  const body = await readJsonObject(req);
  if (body instanceof Response) return body;
  const url = readBookUrl(body);
  if (!url) return jsonError("Missing or invalid 'url' field", 400);

  let book: { baseUrl: string; bookId: string; title: string | null; slug: string };
  try {
    const { baseUrl, bookId } = normalizeBookUrl(url);
    const title = await fetchBookTitle(baseUrl);
    book = { baseUrl, bookId, title, slug: slugify(title, bookId) };
  } catch (e) {
    return upstreamErrorResponse(e, "Failed to resolve book");
  }

  try {
    const entry = await upsertMinimal(book, user.id);

    return Response.json({
      id: entry.id,
      baseUrl: entry.baseUrl,
      bookId: entry.bookId,
      title: entry.title,
      slug: entry.slug,
      totalPages: entry.totalPages,
      lastPage: entry.lastPage,
    });
  } catch (e) {
    return jsonError(sanitizeError(e, "Failed to save book"), 500);
  }
}
