import { NextRequest } from "next/server";
import { parseFolderRef } from "@/lib/folders";
import { getBook, hideBook, MAX_TITLE_LENGTH, updateUserBook } from "@/lib/library";
import { authorize, jsonError, parseId, readJsonObject } from "@/lib/http";
import { sanitizeError } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const user = await authorize(req, "library-get", 120);
  if (user instanceof Response) return user;

  const { id: rawId } = await params;
  const id = parseId(rawId);
  if (id === null) {
    return jsonError("Invalid id", 400);
  }

  try {
    const entry = await getBook(id, user.id);
    if (!entry) {
      return jsonError("Not found", 404);
    }
    return Response.json(entry);
  } catch (e) {
    return jsonError(sanitizeError(e, "Failed to read entry"), 500);
  }
}

/**
 * Body: { title?: string | null, folderId?: number | null, hidden?: boolean }.
 * `title` null or blank restores the original title; `folderId` null = root.
 * Only affects the current user's view of the shared library.
 */
export async function PATCH(req: NextRequest, { params }: Params) {
  const user = await authorize(req, "library-patch", 120);
  if (user instanceof Response) return user;

  const { id: rawId } = await params;
  const id = parseId(rawId);
  if (id === null) {
    return jsonError("Invalid id", 400);
  }

  const body = await readJsonObject(req);
  if (body instanceof Response) return body;

  const changes: { title?: string | null; folderId?: number | null; hidden?: boolean } = {};
  if ("hidden" in body) {
    if (typeof body.hidden !== "boolean") {
      return jsonError("Invalid 'hidden'", 400);
    }
    changes.hidden = body.hidden;
  }
  if ("title" in body) {
    if (body.title !== null && typeof body.title !== "string") {
      return jsonError("Invalid 'title'", 400);
    }
    if (typeof body.title === "string" && body.title.length > MAX_TITLE_LENGTH) {
      return jsonError(`Title is longer than ${MAX_TITLE_LENGTH} characters`, 400);
    }
    changes.title = body.title;
  }
  if ("folderId" in body) {
    const folderId = parseFolderRef(body.folderId);
    if (folderId === "invalid") {
      return jsonError("Invalid 'folderId'", 400);
    }
    changes.folderId = folderId;
  }

  try {
    const result = await updateUserBook(user.id, id, changes);
    if (result === "not-found") return jsonError("Not found", 404);
    if (result === "bad-folder") {
      return jsonError("Folder not found", 404);
    }
    return Response.json(await getBook(id, user.id));
  } catch (e) {
    return jsonError(sanitizeError(e, "Failed to update entry"), 500);
  }
}

/**
 * Hide the book for the current user only. The library is shared: the book
 * stays for everyone else, and this user's progress is kept. Undo with
 * PATCH { hidden: false } or by adding the book again.
 */
export async function DELETE(req: NextRequest, { params }: Params) {
  const user = await authorize(req, "library-delete", 60);
  if (user instanceof Response) return user;

  const { id: rawId } = await params;
  const id = parseId(rawId);
  if (id === null) {
    return jsonError("Invalid id", 400);
  }

  try {
    if (!(await hideBook(user.id, id))) {
      return jsonError("Not found", 404);
    }
    return new Response(null, { status: 204 });
  } catch (e) {
    return jsonError(sanitizeError(e, "Failed to hide entry"), 500);
  }
}
