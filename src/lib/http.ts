import "server-only";

import type { NextRequest } from "next/server";

import { requireUser, type User } from "@/lib/auth";
import { BookUrlError } from "@/lib/fliphtml5";
import { rateLimit, sanitizeError, tooManyRequests, UpstreamHttpError } from "@/lib/security";

/** Shared helpers for the API route handlers. */

export function jsonError(message: string, status: number): Response {
  return Response.json({ error: message }, { status });
}

/**
 * Rate limit (per minute) then require a signed-in user. Returns the user,
 * or the 429 / 401 Response to send back as is.
 */
export async function authorize(
  req: NextRequest,
  route: string,
  limitPerMinute: number,
): Promise<User | Response> {
  const rl = rateLimit(req, route, limitPerMinute, 60_000);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  return requireUser(req);
}

/** Positive database id (PostgreSQL INTEGER range) from a URL segment or query param. */
export function parseId(raw: string | null | undefined): number | null {
  if (!raw || !/^\d{1,9}$/.test(raw)) return null;
  const n = Number(raw);
  return n > 0 ? n : null;
}

/** JSON object body, or a 400 Response for invalid JSON or a non-object body. */
export async function readJsonObject(
  req: Request,
): Promise<Record<string, unknown> | Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError("Invalid JSON body", 400);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return jsonError("JSON body must be an object", 400);
  }
  return body as Record<string, unknown>;
}

/**
 * Response for a failed FlipHTML5 lookup: 400 for a link that is not a
 * book, 404 when FlipHTML5 does not know the book, 502 otherwise.
 */
export function upstreamErrorResponse(e: unknown, fallback: string): Response {
  if (e instanceof BookUrlError) return jsonError(e.message, 400);
  if (e instanceof UpstreamHttpError && (e.status === 404 || e.status === 410)) {
    return jsonError("Book not found on FlipHTML5", 404);
  }
  return jsonError(sanitizeError(e, fallback), 502);
}

/** The FlipHTML5 `url` field of a scan request, or null when missing or invalid. */
export function readBookUrl(body: Record<string, unknown>): string | null {
  const { url } = body;
  return typeof url === "string" && url.length > 0 && url.length <= 1024 ? url : null;
}
