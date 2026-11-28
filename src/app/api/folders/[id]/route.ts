import { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import {
  cleanFolderName,
  deleteFolder,
  FolderError,
  parseFolderRef,
  updateFolder,
} from "@/lib/folders";
import { rateLimit, sanitizeError, tooManyRequests } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

function parseId(raw: string): number | null {
  if (!/^\d{1,9}$/.test(raw)) return null;
  const n = Number(raw);
  return n > 0 ? n : null;
}

/** Body: { name?: string, parentId?: number | null } — rename and/or move. */
export async function PATCH(req: NextRequest, { params }: Params) {
  const rl = rateLimit(req, "folders-write", 120, 60_000);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const user = await requireUser(req);
  if (user instanceof Response) return user;

  const id = parseId((await params).id);
  if (id === null) return Response.json({ error: "Invalid id" }, { status: 400 });

  let body: { name?: unknown; parentId?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  try {
    const changes: { name?: string; parentId?: number | null } = {};
    if ("name" in body) changes.name = cleanFolderName(body.name);
    if ("parentId" in body) {
      const parentId = parseFolderRef(body.parentId);
      if (parentId === "invalid") {
        return Response.json({ error: "Invalid 'parentId'" }, { status: 400 });
      }
      changes.parentId = parentId;
    }
    return Response.json(await updateFolder(user.id, id, changes));
  } catch (e) {
    if (e instanceof FolderError) return Response.json({ error: e.message }, { status: e.status });
    return Response.json({ error: sanitizeError(e, "Failed to update folder") }, { status: 500 });
  }
}

/** Deletes the folder; its books and subfolders move up to its parent. */
export async function DELETE(req: NextRequest, { params }: Params) {
  const rl = rateLimit(req, "folders-write", 120, 60_000);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const user = await requireUser(req);
  if (user instanceof Response) return user;

  const id = parseId((await params).id);
  if (id === null) return Response.json({ error: "Invalid id" }, { status: 400 });

  try {
    const removed = await deleteFolder(user.id, id);
    if (!removed) return Response.json({ error: "Not found" }, { status: 404 });
    return new Response(null, { status: 204 });
  } catch (e) {
    return Response.json({ error: sanitizeError(e, "Failed to delete folder") }, { status: 500 });
  }
}
