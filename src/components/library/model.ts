// Library data as the home page uses it. API shapes are shared with the
// server through type-only imports (erased from the client bundle).
export type { LibraryEntry } from "@/lib/library";
export type { Folder } from "@/lib/folders";

import type { Folder } from "@/lib/folders";
import type { LibraryEntry } from "@/lib/library";

import { byTitle } from "@/lib/folder-tree";

/** What the action dialog is open for. */
export type DialogState =
  | { kind: "rename-book"; entry: LibraryEntry }
  | { kind: "move-book"; entry: LibraryEntry }
  | { kind: "hide-book"; entry: LibraryEntry }
  | { kind: "new-folder" }
  | { kind: "rename-folder"; folder: Folder }
  | { kind: "move-folder"; folder: Folder }
  | { kind: "delete-folder"; folder: Folder };

export const titleOf = (e: LibraryEntry) => e.title ?? e.bookId;
export const isRenamed = (e: LibraryEntry) => e.title !== e.originalTitle;

/** Reading progress in percent (0 when never opened or page count unknown). */
export const percent = (e: LibraryEntry) =>
  e.lastPage && e.totalPages > 0 ? Math.min(100, Math.round((e.lastPage / e.totalPages) * 100)) : 0;

export const SORTS = {
  read: { label: "Last read", compare: (a: LibraryEntry, b: LibraryEntry) => b.lastReadAt - a.lastReadAt },
  added: { label: "Recently added", compare: (a: LibraryEntry, b: LibraryEntry) => b.firstSeenAt - a.firstSeenAt },
  oldest: { label: "Oldest added", compare: (a: LibraryEntry, b: LibraryEntry) => a.firstSeenAt - b.firstSeenAt },
  az: { label: "Title A–Z", compare: (a: LibraryEntry, b: LibraryEntry) => byTitle.compare(titleOf(a), titleOf(b)) },
  za: { label: "Title Z–A", compare: (a: LibraryEntry, b: LibraryEntry) => byTitle.compare(titleOf(b), titleOf(a)) },
} as const;
export type SortKey = keyof typeof SORTS;
