import { NextRequest } from "next/server";

import { requireUser } from "@/lib/auth";
import { readCachedPage } from "@/lib/book-cache";
import { getCover } from "@/lib/library";
import {
  boundedFetch,
  isAllowedUpstream,
  LIMITS,
  pickSafeImageType,
  rateLimit,
  tooManyRequests,
} from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36";

type Params = { params: Promise<{ id: string }> };

/** First-page thumbnail: local cache first, FlipHTML5 proxy otherwise. */
export async function GET(req: NextRequest, { params }: Params) {
  const rl = rateLimit(req, "cover", 600, 60_000);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const user = await requireUser(req);
  if (user instanceof Response) return user;

  const { id: rawId } = await params;
  const id = /^\d{1,9}$/.test(rawId) ? Number(rawId) : 0;
  if (id <= 0) return new Response("Invalid id", { status: 400 });

  const cover = await getCover(id, user.id);
  if (!cover) return new Response("Not found", { status: 404 });

  const headers = {
    "x-content-type-options": "nosniff",
    "cache-control": "private, max-age=86400",
  };

  const cached = readCachedPage(id, "0001", "thumb");
  if (cached) {
    return new Response(new Uint8Array(cached), {
      headers: { ...headers, "content-type": "image/webp" },
    });
  }

  const url = cover.coverUrl ? isAllowedUpstream(cover.coverUrl) : null;
  if (!url) return new Response("No cover", { status: 404 });
  try {
    const { response, body } = await boundedFetch(url.toString(), {
      headers: { "user-agent": USER_AGENT, referer: `${url.protocol}//${url.host}/` },
      cache: "no-store",
      maxBytes: LIMITS.imageMaxBytes,
    });
    if (!response.ok) return new Response("No cover", { status: 404 });
    return new Response(new Uint8Array(body), {
      headers: {
        ...headers,
        "content-type": pickSafeImageType(response.headers.get("content-type")),
      },
    });
  } catch {
    return new Response("No cover", { status: 404 });
  }
}
