import { NextRequest } from "next/server";
import {
  cleanFolderName,
  deleteFolder,
  FolderError,
  parseFolderRef,
  updateFolder,
} from "@/lib/folders";
import { authorize, jsonError, parseId, readJsonObject } from "@/lib/http";
import { sanitizeError } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** Body: { name?: string, parentId?: number | null } — rename and/or move. */
export async function PATCH(req: NextRequest, { params }: Params) {
  const user = await authorize(req, "folders-write", 120);
  if (user instanceof Response) return user;

  const id = parseId((await params).id);
  if (id === null) return jsonError("Invalid id", 400);

  const body = await readJsonObject(req);
  if (body instanceof Response) return body;

  try {
    const changes: { name?: string; parentId?: number | null } = {};
    if ("name" in body) changes.name = cleanFolderName(body.name);
    if ("parentId" in body) {
      const parentId = parseFolderRef(body.parentId);
      if (parentId === "invalid") {
        return jsonError("Invalid 'parentId'", 400);
      }
      changes.parentId = parentId;
    }
    return Response.json(await updateFolder(user.id, id, changes));
  } catch (e) {
    if (e instanceof FolderError) return jsonError(e.message, e.status);
    return jsonError(sanitizeError(e, "Failed to update folder"), 500);
  }
}

/** Deletes the folder; its books and subfolders move up to its parent. */
export async function DELETE(req: NextRequest, { params }: Params) {
  const user = await authorize(req, "folders-write", 120);
  if (user instanceof Response) return user;

  const id = parseId((await params).id);
  if (id === null) return jsonError("Invalid id", 400);

  try {
    const removed = await deleteFolder(user.id, id);
    if (!removed) return jsonError("Not found", 404);
    return new Response(null, { status: 204 });
  } catch (e) {
    return jsonError(sanitizeError(e, "Failed to delete folder"), 500);
  }
}
