import { NextRequest } from "next/server";

import { readCachedPage } from "@/lib/book-cache";
import { authorize, parseId } from "@/lib/http";
import { sniffImageType } from "@/lib/image-type";
import { getCover } from "@/lib/library";
import { fetchUpstream, pickSafeImageType } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** First-page thumbnail: local cache first, FlipHTML5 proxy otherwise. */
export async function GET(req: NextRequest, { params }: Params) {
  const user = await authorize(req, "cover", 600);
  if (user instanceof Response) return user;

  const id = parseId((await params).id);
  if (id === null) return new Response("Invalid id", { status: 400 });

  const cover = await getCover(id);
  if (!cover) return new Response("Not found", { status: 404 });

  const headers = {
    "x-content-type-options": "nosniff",
    "cache-control": "private, max-age=86400",
  };

  const cached = readCachedPage(id, "0001", "thumb");
  // An EPUB cover is stored with its own format (JPEG, PNG…).
  const cachedType = cached ? sniffImageType(cached) : null;
  if (cached && cachedType) {
    return new Response(new Uint8Array(cached), {
      headers: { ...headers, "content-type": cachedType },
    });
  }

  // EPUB books have no remote cover: never go upstream for them.
  if (cover.source !== "fliphtml5" || !cover.coverUrl) {
    return new Response("No cover", { status: 404 });
  }
  try {
    const { body, contentType } = await fetchUpstream(cover.coverUrl, { referer: true });
    return new Response(new Uint8Array(body), {
      headers: { ...headers, "content-type": pickSafeImageType(contentType) },
    });
  } catch {
    return new Response("No cover", { status: 404 });
  }
}
