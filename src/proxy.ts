import { NextRequest, NextResponse } from "next/server";

import { SESSION_COOKIE } from "@/lib/session-cookie";

/**
 * Optimistic check only (cookie presence). The real session validation
 * happens in each route handler via requireUser().
 */
export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const hasSession = Boolean(req.cookies.get(SESSION_COOKIE)?.value);

  if (pathname === "/login" || pathname === "/api/auth/login") {
    return NextResponse.next();
  }
  if (hasSession) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const login = new URL("/login", req.nextUrl);
  if (pathname !== "/") login.searchParams.set("next", pathname + search);
  return NextResponse.redirect(login);
}

export const config = {
  // /api/upload is left out: through a proxy, Next.js buffers request
  // bodies and silently cuts them at 10 MB (proxyClientMaxBodySize), which
  // would corrupt EPUB uploads. The route checks the session itself.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/upload|.*\\.(?:png|svg|ico|webp)$).*)"],
};
