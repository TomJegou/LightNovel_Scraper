import { NextRequest } from "next/server";

import { requireUser } from "@/lib/auth";
import { saveProgress } from "@/lib/library";
import { rateLimit, sanitizeError, tooManyRequests } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PUT(req: NextRequest, { params }: Params) {
  const rl = rateLimit(req, "progress", 120, 60_000);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const user = await requireUser(req);
  if (user instanceof Response) return user;

  const { id: rawId } = await params;
  const id = /^\d{1,9}$/.test(rawId) ? Number(rawId) : 0;
  if (id <= 0) return Response.json({ error: "Invalid id" }, { status: 400 });

  let page: unknown;
  try {
    page = ((await req.json()) as { page?: unknown }).page;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (typeof page !== "number" || !Number.isInteger(page) || page < 1 || page > 100_000) {
    return Response.json({ error: "Invalid page" }, { status: 400 });
  }

  try {
    const ok = await saveProgress(user.id, id, page);
    if (!ok) return Response.json({ error: "Not found" }, { status: 404 });
    return new Response(null, { status: 204 });
  } catch (e) {
    return Response.json(
      { error: sanitizeError(e, "Failed to save progress") },
      { status: 500 },
    );
  }
}
