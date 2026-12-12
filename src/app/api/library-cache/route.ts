import { NextRequest } from "next/server";
import { PAGE_LABEL_RE, readCachedPage, type CacheKind } from "@/lib/book-cache";
import { authorize, parseId } from "@/lib/http";
import { sniffImageType } from "@/lib/image-type";
import { getBook } from "@/lib/library";
import { sanitizeError } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseKind(raw: string | null): CacheKind | null {
  if (raw === "large" || raw === "thumb" || raw === "overlay") return raw;
  if (raw === null || raw === "") return "large";
  return null;
}

/**
 * Strip the obvious active-content footguns from an SVG before we serve it
 * as `image/svg+xml` from our own origin. FlipHTML5 overlays only contain
 * `<defs>`, `<text>`, `<tspan>`, `<g>`, `<path>`, `<clipPath>` + embedded
 * base64 font data. This is a best-effort denylist; the real protection is
 * the restrictive Content-Security-Policy sent with the overlay.
 */
function sanitizeSvg(svg: string): string {
  return svg
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<foreignObject\b[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, "")
    .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, "")
    .replace(/\shref\s*=\s*"javascript:[^"]*"/gi, "")
    .replace(/\sxlink:href\s*=\s*"javascript:[^"]*"/gi, "");
}

export async function GET(req: NextRequest) {
  const user = await authorize(req, "library-cache", 600);
  if (user instanceof Response) return user;

  const libraryId = parseId(req.nextUrl.searchParams.get("id"));
  const page = req.nextUrl.searchParams.get("page");
  const kind = parseKind(req.nextUrl.searchParams.get("kind"));

  if (libraryId === null) {
    return new Response("Invalid id", { status: 400 });
  }
  if (!page || !PAGE_LABEL_RE.test(page)) {
    return new Response("Invalid page", { status: 400 });
  }
  if (kind === null) {
    return new Response("Invalid kind (use large, thumb or overlay)", { status: 400 });
  }

  try {
    const entry = await getBook(libraryId, user.id);
    if (!entry) {
      return new Response("Not found", { status: 404 });
    }
    const n = Number(page);
    if (!Number.isFinite(n) || n < 1) {
      return new Response("Invalid page", { status: 400 });
    }
    if (entry.totalPages > 0 && n > entry.totalPages) {
      return new Response("Page out of range", { status: 400 });
    }

    const buf = readCachedPage(libraryId, page, kind);
    if (!buf) {
      return new Response("Not cached", { status: 404 });
    }

    if (kind === "overlay") {
      const sanitized = sanitizeSvg(buf.toString("utf8"));
      return new Response(sanitized, {
        status: 200,
        headers: {
          "content-type": "image/svg+xml; charset=utf-8",
          "content-disposition": "inline",
          "x-content-type-options": "nosniff",
          "cache-control": "private, max-age=86400, immutable",
          "content-security-policy":
            "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:",
        },
      });
    }

    // FlipHTML5 pages are WebP; an EPUB's images keep their own format
    // under the same file names. Anything else is not served.
    const type = sniffImageType(buf);
    if (!type) return new Response("Not an image", { status: 404 });
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        "content-type": type,
        "content-disposition": "inline",
        "x-content-type-options": "nosniff",
        // private: the response sits behind authentication.
        "cache-control": "private, max-age=86400, immutable",
      },
    });
  } catch (e) {
    return new Response(sanitizeError(e, "Failed to read cache"), {
      status: 500,
    });
  }
}
