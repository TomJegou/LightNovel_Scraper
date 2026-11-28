import { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import {
  cleanFolderName,
  createFolder,
  FolderError,
  listFolders,
  parseFolderRef,
} from "@/lib/folders";
import { rateLimit, sanitizeError, tooManyRequests } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const rl = rateLimit(req, "folders-list", 120, 60_000);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const user = await requireUser(req);
  if (user instanceof Response) return user;
  try {
    return Response.json({ folders: await listFolders(user.id) });
  } catch (e) {
    return Response.json({ error: sanitizeError(e, "Failed to read folders") }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const rl = rateLimit(req, "folders-write", 120, 60_000);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const user = await requireUser(req);
  if (user instanceof Response) return user;

  let body: { name?: unknown; parentId?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parentId = parseFolderRef(body.parentId);
  if (parentId === "invalid") {
    return Response.json({ error: "Invalid 'parentId'" }, { status: 400 });
  }

  try {
    const folder = await createFolder(user.id, cleanFolderName(body.name), parentId);
    return Response.json(folder, { status: 201 });
  } catch (e) {
    if (e instanceof FolderError) return Response.json({ error: e.message }, { status: e.status });
    return Response.json({ error: sanitizeError(e, "Failed to create folder") }, { status: 500 });
  }
}
