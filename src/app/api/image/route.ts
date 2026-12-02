import { NextRequest } from "next/server";
import { authorize } from "@/lib/http";
import {
  fetchUpstream,
  isAllowedUpstream,
  pickSafeImageType,
  sanitizeError,
  UpstreamHttpError,
} from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Proxies a FlipHTML5 page image (used before the book is mirrored on disk). */
export async function GET(req: NextRequest) {
  const user = await authorize(req, "image", 600);
  if (user instanceof Response) return user;

  const target = req.nextUrl.searchParams.get("u");
  if (!target) {
    return new Response("Missing 'u' parameter", { status: 400 });
  }

  const url = isAllowedUpstream(target);
  if (!url) {
    return new Response("Host not allowed", { status: 400 });
  }

  try {
    const { body, contentType } = await fetchUpstream(url.toString(), { referer: true });
    return new Response(new Uint8Array(body), {
      headers: {
        "content-type": pickSafeImageType(contentType),
        "content-disposition": "inline",
        "x-content-type-options": "nosniff",
        // private: the response sits behind authentication.
        "cache-control": "private, max-age=3600",
      },
    });
  } catch (e) {
    const message =
      e instanceof UpstreamHttpError ? `Upstream error ${e.status}` : sanitizeError(e, "Upstream fetch failed");
    return new Response(message, { status: 502 });
  }
}
