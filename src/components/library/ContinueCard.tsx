import Link from "next/link";

import { BookCover } from "@/components/BookCover";
import { ProgressBar } from "@/components/ProgressBar";
import { readerHref } from "@/lib/api-client";
import { formatRelative } from "@/lib/format";

import { percent, titleOf, type LibraryEntry } from "./model";

/** "Continue reading" banner for the book read last. */
export function ContinueCard({ entry }: { entry: LibraryEntry }) {
  const pct = percent(entry);
  return (
    <Link
      href={readerHref(entry.id, entry.slug, entry.lastPage)}
      className="group flex gap-4 rounded-2xl border border-border bg-card p-3 shadow-card transition-colors hover:border-border-strong sm:p-4"
    >
      <BookCover
        id={entry.id}
        title={titleOf(entry)}
        hasCover={entry.hasCover}
        className="w-20 shrink-0 rounded-lg sm:w-24"
      />
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-primary">
          Continue reading
        </p>
        <h2 className="line-clamp-2 text-base font-semibold leading-snug sm:text-lg">
          {titleOf(entry)}
        </h2>
        <ProgressBar value={pct} className="max-w-xs rounded-full" />
        <p className="text-xs text-muted-foreground">
          Page {entry.lastPage} of {entry.totalPages || "?"} · {pct}% ·{" "}
          {formatRelative(entry.lastReadAt)}
        </p>
      </div>
    </Link>
  );
}
