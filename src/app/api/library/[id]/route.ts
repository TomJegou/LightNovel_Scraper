import { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { removeBookCache } from "@/lib/book-cache";
import { parseFolderRef } from "@/lib/folders";
import {
  getBook,
  MAX_TITLE_LENGTH,
  removeFromLibrary,
  updateUserBook,
} from "@/lib/library";
import { rateLimit, sanitizeError, tooManyRequests } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0 || n > Number.MAX_SAFE_INTEGER) return null;
  return n;
}

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const rl = rateLimit(req, "library-get", 120, 60_000);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const user = await requireUser(req);
  if (user instanceof Response) return user;

  const { id: rawId } = await params;
  const id = parseId(rawId);
  if (id === null) {
    return Response.json({ error: "Invalid id" }, { status: 400 });
  }

  try {
    const entry = await getBook(id, user.id);
    if (!entry) {
      return Response.json({ error: "Not found" }, { status: 404 });
    }
    return Response.json(entry);
  } catch (e) {
    return Response.json(
      { error: sanitizeError(e, "Failed to read entry") },
      { status: 500 },
    );
  }
}

/**
 * Body: { title?: string | null, folderId?: number | null }.
 * `title` null or blank restores the original title; `folderId` null = root.
 * Only affects the current user's library.
 */
export async function PATCH(req: NextRequest, { params }: Params) {
  const rl = rateLimit(req, "library-patch", 120, 60_000);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const user = await requireUser(req);
  if (user instanceof Response) return user;

  const { id: rawId } = await params;
  const id = parseId(rawId);
  if (id === null) {
    return Response.json({ error: "Invalid id" }, { status: 400 });
  }

  let body: { title?: unknown; folderId?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const changes: { title?: string | null; folderId?: number | null } = {};
  if ("title" in body) {
    if (body.title !== null && typeof body.title !== "string") {
      return Response.json({ error: "Invalid 'title'" }, { status: 400 });
    }
    if (typeof body.title === "string" && body.title.length > MAX_TITLE_LENGTH) {
      return Response.json(
        { error: `Title is longer than ${MAX_TITLE_LENGTH} characters` },
        { status: 400 },
      );
    }
    changes.title = body.title;
  }
  if ("folderId" in body) {
    const folderId = parseFolderRef(body.folderId);
    if (folderId === "invalid") {
      return Response.json({ error: "Invalid 'folderId'" }, { status: 400 });
    }
    changes.folderId = folderId;
  }

  try {
    const result = await updateUserBook(user.id, id, changes);
    if (result === "not-found") return Response.json({ error: "Not found" }, { status: 404 });
    if (result === "bad-folder") {
      return Response.json({ error: "Folder not found" }, { status: 404 });
    }
    return Response.json(await getBook(id, user.id));
  } catch (e) {
    return Response.json(
      { error: sanitizeError(e, "Failed to update entry") },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const rl = rateLimit(req, "library-delete", 60, 60_000);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const user = await requireUser(req);
  if (user instanceof Response) return user;

  const { id: rawId } = await params;
  const id = parseId(rawId);
  if (id === null) {
    return Response.json({ error: "Invalid id" }, { status: 400 });
  }

  try {
    const { removed, orphaned } = await removeFromLibrary(user.id, id);
    if (!removed) {
      return Response.json({ error: "Not found" }, { status: 404 });
    }
    // Last user to drop it: free the shared disk cache too.
    if (orphaned) removeBookCache(id);
    return new Response(null, { status: 204 });
  } catch (e) {
    return Response.json(
      { error: sanitizeError(e, "Failed to delete entry") },
      { status: 500 },
    );
  }
}
