import type { Metadata } from "next";

import { cookies } from "next/headers";

import { getUserFromToken } from "@/lib/auth";
import { getBook } from "@/lib/library";
import { SESSION_COOKIE } from "@/lib/session-cookie";

type RouteParams = Promise<{ id: string; slug: string }>;

export async function generateMetadata({
  params,
}: {
  params: RouteParams;
}): Promise<Metadata> {
  const { id } = await params;
  const libraryId = Number(id);
  if (!Number.isFinite(libraryId) || libraryId <= 0 || String(libraryId) !== id) {
    return { title: "Reader" };
  }
  const user = await getUserFromToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!user) {
    return { title: "Reader" };
  }
  const entry = await getBook(libraryId, user.id);
  if (!entry) {
    return { title: "Reader" };
  }
  const label = entry.title?.trim() || entry.bookId;
  return { title: label };
}

export default function ReadBookLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
