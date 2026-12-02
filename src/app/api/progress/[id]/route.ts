import { NextRequest } from "next/server";

import { saveProgress } from "@/lib/library";
import { authorize, jsonError, parseId, readJsonObject } from "@/lib/http";
import { sanitizeError } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PUT(req: NextRequest, { params }: Params) {
  const user = await authorize(req, "progress", 120);
  if (user instanceof Response) return user;

  const id = parseId((await params).id);
  if (id === null) return jsonError("Invalid id", 400);

  const body = await readJsonObject(req);
  if (body instanceof Response) return body;
  const { page } = body;
  if (typeof page !== "number" || !Number.isInteger(page) || page < 1 || page > 100_000) {
    return jsonError("Invalid page", 400);
  }

  try {
    const ok = await saveProgress(user.id, id, page);
    if (!ok) return jsonError("Not found", 404);
    return new Response(null, { status: 204 });
  } catch (e) {
    return jsonError(sanitizeError(e, "Failed to save progress"), 500);
  }
}
