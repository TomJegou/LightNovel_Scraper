"use client";

import Link from "next/link";

import { EyeIcon, EyeOffIcon, FolderIcon, FolderInputIcon, PencilIcon } from "lucide-react";

import { ActionMenu } from "@/components/ActionMenu";
import { BookCover } from "@/components/BookCover";
import { ProgressBar } from "@/components/ProgressBar";
import { Skeleton } from "@/components/ui/skeleton";
import { readerHref } from "@/lib/api-client";
import { cn } from "@/lib/utils";

import { dragSource } from "./drag";
import { isRenamed, percent, titleOf, type DialogState, type LibraryEntry } from "./model";

/** Same grid for the books and their loading placeholders. */
export const BOOK_GRID = "grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5";

export function BookCard({
  entry,
  folderPath,
  onAction,
  onUnhide,
}: {
  entry: LibraryEntry;
  /** Shown under the title in search results. */
  folderPath?: string | null;
  onAction: (d: DialogState) => void;
  onUnhide: (entry: LibraryEntry) => void;
}) {
  const pct = percent(entry);
  return (
    <div className="group relative" {...dragSource({ type: "book", id: entry.id })}>
      <Link
        href={readerHref(entry.id, entry.slug, entry.lastPage)}
        className="block rounded-xl"
        aria-label={`Open ${titleOf(entry)}`}
        draggable={false}
      >
        <div
          className={cn(
            "relative overflow-hidden rounded-xl border border-border shadow-card transition group-hover:-translate-y-0.5 group-hover:border-border-strong",
            entry.hidden && "opacity-40",
          )}
        >
          <BookCover id={entry.id} title={titleOf(entry)} hasCover={entry.hasCover} />
          {entry.hidden && (
            <span className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] font-medium text-white">
              <EyeOffIcon size={11} /> Hidden
            </span>
          )}
          {pct > 0 && (
            <ProgressBar value={pct} className="absolute inset-x-0 bottom-0 bg-black/30" />
          )}
        </div>
        <h3
          className="mt-2 line-clamp-2 text-sm font-medium leading-snug"
          title={isRenamed(entry) ? `Original title: ${entry.originalTitle ?? entry.bookId}` : undefined}
        >
          {titleOf(entry)}
        </h3>
        <p className="mt-0.5 text-xs text-subtle">
          {entry.lastPage
            ? `p. ${entry.lastPage} / ${entry.totalPages || "?"}`
            : entry.totalPages
              ? `${entry.totalPages} pages · not started`
              : "Not started"}
        </p>
        {folderPath && (
          <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-subtle">
            <FolderIcon size={11} className="shrink-0" />
            {folderPath}
          </p>
        )}
      </Link>
      <ActionMenu
        label={`Actions for ${titleOf(entry)}`}
        className="absolute right-1.5 top-1.5 transition-opacity focus-within:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
        items={[
          {
            label: "Rename",
            icon: <PencilIcon size={14} />,
            onSelect: () => onAction({ kind: "rename-book", entry }),
          },
          {
            label: "Move to…",
            icon: <FolderInputIcon size={14} />,
            onSelect: () => onAction({ kind: "move-book", entry }),
          },
          entry.hidden
            ? { label: "Unhide", icon: <EyeIcon size={14} />, onSelect: () => onUnhide(entry) }
            : {
                label: "Hide",
                icon: <EyeOffIcon size={14} />,
                onSelect: () => onAction({ kind: "hide-book", entry }),
              },
        ]}
      />
    </div>
  );
}

export function BookGridSkeleton() {
  return (
    <div className={BOOK_GRID}>
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i}>
          <Skeleton className="aspect-2/3 rounded-xl" />
          <Skeleton className="mt-2 h-3.5 w-4/5" />
          <Skeleton className="mt-1.5 h-3 w-1/2" />
        </div>
      ))}
    </div>
  );
}
