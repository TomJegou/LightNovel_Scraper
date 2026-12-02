import { NextRequest, NextResponse } from "next/server";

import { checkCredentials, startSession } from "@/lib/auth";
import { jsonError, readJsonObject } from "@/lib/http";
import { rateLimit, sanitizeError, tooManyRequests } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const rl = rateLimit(req, "login", 10, 60_000);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);

  const body = await readJsonObject(req);
  if (body instanceof Response) return body;
  const { username, password } = body;
  if (
    typeof username !== "string" ||
    typeof password !== "string" ||
    username.length === 0 ||
    username.length > 64 ||
    password.length === 0 ||
    password.length > 256
  ) {
    return jsonError("Invalid credentials", 401);
  }

  try {
    const user = await checkCredentials(username, password);
    if (!user) {
      return jsonError("Invalid credentials", 401);
    }
    const res = NextResponse.json({ username: user.username });
    await startSession(req, res, user.id);
    return res;
  } catch (e) {
    return jsonError(sanitizeError(e, "Login failed"), 500);
  }
}
