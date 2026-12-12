import { NextRequest } from "next/server";

import { EPUB_LIMITS, EpubError } from "@/lib/epub";
import { importEpub } from "@/lib/epub-import";
import { authorize, jsonError } from "@/lib/http";
import { sanitizeError } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Upload an EPUB. The body is the raw file (not multipart); its name, for a
 * fallback title, may come URL-encoded in `X-File-Name`.
 *
 * This route is excluded from src/proxy.ts: with a proxy, Next.js buffers
 * request bodies and silently cuts them at 10 MB. It authenticates itself
 * (authorize), like every route.
 */
export async function POST(req: NextRequest) {
  const user = await authorize(req, "upload", 10);
  if (user instanceof Response) return user;

  const max = EPUB_LIMITS.maxFileBytes;
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > max) return tooLarge(max);

  let data: Uint8Array;
  try {
    const read = await readBody(req, max);
    if (read === "too-large") return tooLarge(max);
    data = read;
  } catch {
    return jsonError("Upload interrupted", 400);
  }
  if (data.byteLength === 0) return jsonError("Empty file", 400);

  let fileName: string | null = null;
  try {
    fileName = decodeURIComponent(req.headers.get("x-file-name") ?? "") || null;
  } catch {
    // ignore a malformed header: the EPUB's own title is used first anyway
  }

  try {
    const { entry, created } = await importEpub(data, fileName, user.id);
    return Response.json(
      {
        id: entry.id,
        slug: entry.slug,
        title: entry.title,
        totalPages: entry.totalPages,
        lastPage: entry.lastPage,
        created,
      },
      { status: created ? 201 : 200 },
    );
  } catch (e) {
    if (e instanceof EpubError) return jsonError(e.message, 400);
    return jsonError(sanitizeError(e, "Failed to import the EPUB"), 500);
  }
}

function tooLarge(max: number): Response {
  return jsonError(`The file is larger than ${Math.round(max / 1024 / 1024)} MB`, 413);
}

/** The whole body, or "too-large" as soon as it passes `max` bytes. */
async function readBody(req: Request, max: number): Promise<Uint8Array | "too-large"> {
  if (!req.body) return new Uint8Array();
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return "too-large";
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}
