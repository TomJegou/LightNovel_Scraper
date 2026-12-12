import fs from "node:fs";
import { Readable } from "node:stream";

import { NextRequest } from "next/server";

import { epubFilePath } from "@/lib/book-cache";
import { authorize, jsonError, parseId } from "@/lib/http";
import { getBook } from "@/lib/library";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** The original file of an uploaded EPUB, as `<slug>.epub`. */
export async function GET(req: NextRequest, { params }: Params) {
  const user = await authorize(req, "book-file", 30);
  if (user instanceof Response) return user;

  const id = parseId((await params).id);
  if (id === null) return jsonError("Invalid id", 400);

  const entry = await getBook(id, user.id);
  if (!entry || entry.source !== "epub") return jsonError("Not found", 404);

  const file = epubFilePath(id);
  let size: number;
  try {
    size = fs.statSync(file).size;
  } catch {
    return jsonError("File missing", 404);
  }

  const stream = Readable.toWeb(fs.createReadStream(file)) as ReadableStream<Uint8Array>;
  return new Response(stream, {
    headers: {
      "content-type": "application/epub+zip",
      "content-length": String(size),
      // The slug is ASCII ([a-z0-9-] or the book id), safe in the header.
      "content-disposition": `attachment; filename="${entry.slug}.epub"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
