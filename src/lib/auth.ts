import "server-only";

import crypto from "node:crypto";
import { promisify } from "node:util";

import { NextRequest, NextResponse } from "next/server";

import { query } from "@/lib/db";
import { SESSION_COOKIE, SESSION_TTL_MS } from "@/lib/session-cookie";

const scrypt = promisify(crypto.scrypt) as (
  password: string,
  salt: Buffer,
  keyLen: number,
  opts: crypto.ScryptOptions,
) => Promise<Buffer>;

export type User = { id: number; username: string };

/** Format written by bin/admin.mjs: scrypt$N$r$p$saltB64$hashB64 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, "base64");
  const actual = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

// Used when the username is unknown, so response time doesn't reveal it.
const DUMMY_HASH =
  "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$" + Buffer.alloc(64).toString("base64");

export async function checkCredentials(
  username: string,
  password: string,
): Promise<User | null> {
  const rows = await query<{ id: number; username: string; password_hash: string }>(
    `SELECT id, username, password_hash FROM users WHERE username = $1`,
    [username.toLowerCase()],
  );
  const row = rows[0];
  const ok = await verifyPassword(password, row?.password_hash ?? DUMMY_HASH);
  return row && ok ? { id: row.id, username: row.username } : null;
}

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function isSecureRequest(req: NextRequest): boolean {
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  return (proto ?? req.nextUrl.protocol.replace(":", "")) === "https";
}

export async function startSession(
  req: NextRequest,
  res: NextResponse,
  userId: number,
): Promise<void> {
  const token = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_TTL_MS);
  await query(`INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, $3)`, [
    hashToken(token),
    userId,
    expires,
  ]);
  // Opportunistic cleanup of expired sessions.
  await query(`DELETE FROM sessions WHERE expires_at < now()`);
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(req),
    path: "/",
    expires,
  });
}

export async function endSession(req: NextRequest, res: NextResponse): Promise<void> {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (token) {
    await query(`DELETE FROM sessions WHERE id = $1`, [hashToken(token)]);
  }
  res.cookies.delete(SESSION_COOKIE);
}

export async function getUser(req: NextRequest): Promise<User | null> {
  return getUserFromToken(req.cookies.get(SESSION_COOKIE)?.value);
}

export async function getUserFromToken(token: string | undefined): Promise<User | null> {
  if (!token || token.length > 128) return null;
  const rows = await query<User>(
    `SELECT u.id, u.username
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = $1 AND s.expires_at > now()`,
    [hashToken(token)],
  );
  return rows[0] ?? null;
}

/**
 * Data-access guard for route handlers. Returns the user, or a 401
 * response to return as-is.
 */
export async function requireUser(req: NextRequest): Promise<User | Response> {
  const user = await getUser(req);
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  return user;
}
