import { NextRequest } from "next/server";
import { requireUser } from "@/lib/auth";
import { backfillFingerprints } from "@/lib/dedupe";
import { listFolders } from "@/lib/folders";
import { listBooks } from "@/lib/library";
import { rateLimit, sanitizeError, tooManyRequests } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const rl = rateLimit(req, "library-list", 120, 60_000);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSeconds);
  const user = await requireUser(req);
  if (user instanceof Response) return user;

  try {
    // Books scanned before duplicate detection get their fingerprint here
    // (text is already in the DB). Failure must not break the listing.
    await backfillFingerprints().catch((err) => console.warn("fingerprint backfill failed:", err));
    const [entries, folders] = await Promise.all([listBooks(user.id), listFolders(user.id)]);
    return Response.json({ entries, folders });
  } catch (e) {
    return Response.json(
      { error: sanitizeError(e, "Failed to read library") },
      { status: 500 },
    );
  }
}
