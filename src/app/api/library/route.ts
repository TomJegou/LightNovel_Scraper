import { NextRequest } from "next/server";
import { backfillFingerprints } from "@/lib/dedupe";
import { listFolders } from "@/lib/folders";
import { listBooks } from "@/lib/library";
import { authorize, jsonError } from "@/lib/http";
import { sanitizeError } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await authorize(req, "library-list", 120);
  if (user instanceof Response) return user;

  // ?includeHidden=1 also lists the books this user hid (to un-hide them).
  const includeHidden = req.nextUrl.searchParams.get("includeHidden") === "1";

  try {
    // Books scanned before duplicate detection get their fingerprint here
    // (text is already in the DB). Failure must not break the listing.
    await backfillFingerprints().catch((err) => console.warn("fingerprint backfill failed:", err));
    const [entries, folders] = await Promise.all([listBooks(user.id, { includeHidden }), listFolders(user.id)]);
    return Response.json({ entries, folders });
  } catch (e) {
    return jsonError(sanitizeError(e, "Failed to read library"), 500);
  }
}
