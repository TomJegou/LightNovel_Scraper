import JSZip from "jszip";
import { NextRequest } from "next/server";
import { runWithConcurrency } from "@/lib/book-cache";
import { fetchBookPages } from "@/lib/fliphtml5";
import {
  authorize,
  jsonError,
  readBookUrl,
  readJsonObject,
  upstreamErrorResponse,
} from "@/lib/http";
import { fetchUpstream, LIMITS, sanitizeError } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 600;

async function downloadAsset(assetUrl: string): Promise<Uint8Array> {
  return (await fetchUpstream(assetUrl, { referer: true })).body;
}

export async function POST(req: NextRequest) {
  const user = await authorize(req, "download", 4);
  if (user instanceof Response) return user;

  const body = await readJsonObject(req);
  if (body instanceof Response) return body;
  const bookUrl = readBookUrl(body);
  if (!bookUrl) return jsonError("Missing or invalid 'url' field", 400);

  let book;
  try {
    book = await fetchBookPages(bookUrl);
  } catch (e) {
    return upstreamErrorResponse(e, "Failed to fetch book metadata");
  }

  const zip = new JSZip();
  const failures: string[] = [];
  let totalBytes = 0;
  let aborted = false;

  await runWithConcurrency(book.pages, LIMITS.downloadConcurrency, async (page) => {
    if (aborted) return;
    try {
      const buf = await downloadAsset(page.largeUrl);
      totalBytes += buf.byteLength;
      if (totalBytes > LIMITS.totalDownloadMaxBytes) {
        aborted = true;
        throw new Error("Total download size limit reached");
      }
      zip.file(`${page.pageNumber}.webp`, buf);

      if (page.overlayUrl) {
        const svg = await downloadAsset(page.overlayUrl);
        totalBytes += svg.byteLength;
        if (totalBytes > LIMITS.totalDownloadMaxBytes) {
          aborted = true;
          throw new Error("Total download size limit reached");
        }
        zip.file(`${page.pageNumber}.svg`, svg);
      }
    } catch (e) {
      failures.push(`${page.pageNumber}: ${sanitizeError(e, "download failed")}`);
    }
  });

  if (aborted) {
    return jsonError("Aggregate download exceeded the size limit", 413);
  }

  if (failures.length) {
    zip.file("_errors.txt", failures.join("\n"));
  }

  const internal = zip.generateInternalStream({
    type: "uint8array",
    streamFiles: true,
    compression: "STORE",
  });

  const webStream = new ReadableStream<Uint8Array>({
    start(controller) {
      internal
        .on("data", (chunk: Uint8Array) => controller.enqueue(chunk))
        .on("error", (err: Error) => controller.error(err))
        .on("end", () => controller.close());
      internal.resume();
    },
    cancel() {
      internal.pause();
    },
  });

  const safeName = book.slug;
  return new Response(webStream, {
    status: 200,
    headers: {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="${safeName}.zip"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
