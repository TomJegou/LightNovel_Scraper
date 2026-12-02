import { NextRequest } from "next/server";
import { cleanFolderName, createFolder, FolderError, parseFolderRef } from "@/lib/folders";
import { authorize, jsonError, readJsonObject } from "@/lib/http";
import { sanitizeError } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Folders are listed by GET /api/library. Body: { name: string, parentId?: number | null }. */
export async function POST(req: NextRequest) {
  const user = await authorize(req, "folders-write", 120);
  if (user instanceof Response) return user;

  const body = await readJsonObject(req);
  if (body instanceof Response) return body;
  const parentId = parseFolderRef(body.parentId);
  if (parentId === "invalid") return jsonError("Invalid 'parentId'", 400);

  try {
    const folder = await createFolder(user.id, cleanFolderName(body.name), parentId);
    return Response.json(folder, { status: 201 });
  } catch (e) {
    if (e instanceof FolderError) return jsonError(e.message, e.status);
    return jsonError(sanitizeError(e, "Failed to create folder"), 500);
  }
}
