import { NextRequest, NextResponse } from "next/server";

import { endSession } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const res = new NextResponse(null, { status: 204 });
  await endSession(req, res);
  return res;
}
