"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { ActionMenu } from "@/components/ActionMenu";
import { AppHeader } from "@/components/AppHeader";
import { BookCover } from "@/components/BookCover";
import { Dialog } from "@/components/Dialog";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  FolderIcon,
  FolderPlusIcon,
  MoveIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  SortIcon,
  TrashIcon,
} from "@/components/icons";
import { button, cn, input } from "@/components/ui";

type LibraryEntry = {
  id: number;
  baseUrl: string;
  bookId: string;
  /** Custom title if the user renamed it, else the original. */
  title: string | null;
  originalTitle: string | null;
  slug: string;
  totalPages: number;
  folderId: number | null;
  hasCover: boolean;
  firstSeenAt: number;
  lastReadAt: number;
  lastPage: number | null;
};

type Folder = { id: number; name: string; parentId: number | null };

type ResolveResponse = { id: number; slug: string; lastPage: number | null };

type DialogState =
  | { kind: "rename-book"; entry: LibraryEntry }
  | { kind: "move-book"; entry: LibraryEntry }
  | { kind: "remove-book"; entry: LibraryEntry }
  | { kind: "new-folder" }
  | { kind: "rename-folder"; folder: Folder }
  | { kind: "move-folder"; folder: Folder }
  | { kind: "delete-folder"; folder: Folder };

function formatRelative(ms: number): string {
  const diff = Date.now() - ms;
  const mins = Math.round(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} d ago`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months} mo ago`;
  return `${Math.round(months / 12)} y ago`;
}

function errorMessageFromCode(code: string | null): string | null {
  if (code === "not-found") return "That book is no longer in your library.";
  if (code === "invalid-id") return "Invalid book reference.";
  return null;
}

const titleOf = (e: LibraryEntry) => e.title ?? e.bookId;
const isRenamed = (e: LibraryEntry) => e.title !== e.originalTitle;

// "Vol. 2" before "Vol. 10".
const byTitle = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

const SORT_KEY = "ln.librarySort";
const SORTS = {
  read: { label: "Last read", compare: (a: LibraryEntry, b: LibraryEntry) => b.lastReadAt - a.lastReadAt },
  added: { label: "Recently added", compare: (a: LibraryEntry, b: LibraryEntry) => b.firstSeenAt - a.firstSeenAt },
  oldest: { label: "Oldest added", compare: (a: LibraryEntry, b: LibraryEntry) => a.firstSeenAt - b.firstSeenAt },
  az: { label: "Title A–Z", compare: (a: LibraryEntry, b: LibraryEntry) => byTitle.compare(titleOf(a), titleOf(b)) },
  za: { label: "Title Z–A", compare: (a: LibraryEntry, b: LibraryEntry) => byTitle.compare(titleOf(b), titleOf(a)) },
} as const;
type SortKey = keyof typeof SORTS;
const readHref = (e: LibraryEntry) =>
  `/read/${e.id}/${encodeURIComponent(e.slug)}?p=${e.lastPage ?? 1}`;
const percent = (e: LibraryEntry) =>
  e.lastPage && e.totalPages > 0
    ? Math.min(100, Math.round((e.lastPage / e.totalPages) * 100))
    : 0;

/** Drag payload between cards and drop targets. */
const DRAG_TYPE = "application/x-lightnovel";
type DragItem = { type: "book" | "folder"; id: number };

function readDrag(e: React.DragEvent): DragItem | null {
  try {
    const raw = e.dataTransfer.getData(DRAG_TYPE);
    return raw ? (JSON.parse(raw) as DragItem) : null;
  } catch {
    return null;
  }
}

function folderUrl(id: number | null): string {
  const url = new URL(window.location.href);
  url.searchParams.delete("error");
  if (id === null) url.searchParams.delete("folder");
  else url.searchParams.set("folder", String(id));
  return url.pathname + url.search;
}

function folderFromUrl(): number | null {
  const raw = new URL(window.location.href).searchParams.get("folder");
  const n = Number(raw);
  return raw && Number.isInteger(n) && n > 0 ? n : null;
}

/** Folder ids from the root down to `id` (inclusive). */
function pathTo(id: number | null, byId: Map<number, Folder>): Folder[] {
  const out: Folder[] = [];
  const seen = new Set<number>();
  let cur = id === null ? undefined : byId.get(id);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    out.unshift(cur);
    cur = cur.parentId === null ? undefined : byId.get(cur.parentId);
  }
  return out;
}

/** `id` and every folder below it. */
function subtreeIds(id: number, folders: Folder[]): Set<number> {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders) {
      if (f.parentId !== null && out.has(f.parentId) && !out.has(f.id)) {
        out.add(f.id);
        grew = true;
      }
    }
  }
  return out;
}

/** Folders as an indented list (depth-first, natural name order). */
function flattenTree(folders: Folder[]): { folder: Folder; depth: number }[] {
  const children = new Map<number | null, Folder[]>();
  for (const f of folders) {
    const list = children.get(f.parentId) ?? [];
    list.push(f);
    children.set(f.parentId, list);
  }
  const out: { folder: Folder; depth: number }[] = [];
  const walk = (parent: number | null, depth: number) => {
    const list = (children.get(parent) ?? []).sort((a, b) => byTitle.compare(a.name, b.name));
    for (const f of list) {
      out.push({ folder: f, depth });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

function ProgressBar({ value, className }: { value: number; className?: string }) {
  return (
    <div className={cn("h-1 w-full overflow-hidden rounded-full bg-border", className)}>
      <div className="h-full rounded-full bg-accent" style={{ width: `${value}%` }} />
    </div>
  );
}

function ContinueCard({ entry }: { entry: LibraryEntry }) {
  const pct = percent(entry);
  return (
    <Link
      href={readHref(entry)}
      className="group flex gap-4 rounded-2xl border border-border bg-surface p-3 shadow-card transition-colors hover:border-border-strong sm:p-4"
    >
      <BookCover
        id={entry.id}
        title={titleOf(entry)}
        hasCover={entry.hasCover}
        className="w-20 shrink-0 rounded-lg sm:w-24"
      />
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-accent">
          Continue reading
        </p>
        <h2 className="line-clamp-2 text-base font-semibold leading-snug sm:text-lg">
          {titleOf(entry)}
        </h2>
        <ProgressBar value={pct} className="max-w-xs" />
        <p className="text-xs text-muted">
          Page {entry.lastPage} of {entry.totalPages || "?"} · {pct}% ·{" "}
          {formatRelative(entry.lastReadAt)}
        </p>
      </div>
    </Link>
  );
}

/** Highlight while something is dragged over a drop target. */
function useDropTarget(onDrop: (item: DragItem) => void) {
  const [over, setOver] = useState(false);
  return {
    over,
    props: {
      onDragOver: (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: React.DragEvent) => {
        setOver(false);
        const item = readDrag(e);
        if (!item) return;
        e.preventDefault();
        onDrop(item);
      },
    },
  };
}

function BookCard({
  entry,
  folderPath,
  onAction,
}: {
  entry: LibraryEntry;
  /** Shown under the title in search results. */
  folderPath?: string | null;
  onAction: (d: DialogState) => void;
}) {
  const pct = percent(entry);
  return (
    <div
      className="group relative"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ type: "book", id: entry.id }));
        e.dataTransfer.effectAllowed = "move";
      }}
    >
      <Link
        href={readHref(entry)}
        className="block rounded-xl"
        aria-label={`Open ${titleOf(entry)}`}
        draggable={false}
      >
        <div className="relative overflow-hidden rounded-xl border border-border shadow-card transition group-hover:-translate-y-0.5 group-hover:border-border-strong">
          <BookCover id={entry.id} title={titleOf(entry)} hasCover={entry.hasCover} />
          {pct > 0 && (
            <div className="absolute inset-x-0 bottom-0 h-1 bg-black/30">
              <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
            </div>
          )}
        </div>
        <h3 className="mt-2 line-clamp-2 text-sm font-medium leading-snug" title={
          isRenamed(entry) ? `Original title: ${entry.originalTitle ?? entry.bookId}` : undefined
        }>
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
            icon: <MoveIcon size={14} />,
            onSelect: () => onAction({ kind: "move-book", entry }),
          },
          {
            label: "Remove",
            icon: <TrashIcon size={14} />,
            danger: true,
            onSelect: () => onAction({ kind: "remove-book", entry }),
          },
        ]}
      />
    </div>
  );
}

function FolderCard({
  folder,
  books,
  subfolders,
  onOpen,
  onDropItem,
  onAction,
}: {
  folder: Folder;
  books: number;
  subfolders: number;
  onOpen: (id: number) => void;
  onDropItem: (item: DragItem, folderId: number) => void;
  onAction: (d: DialogState) => void;
}) {
  const drop = useDropTarget((item) => onDropItem(item, folder.id));
  const counts = [
    books > 0 ? `${books} book${books > 1 ? "s" : ""}` : null,
    subfolders > 0 ? `${subfolders} folder${subfolders > 1 ? "s" : ""}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div
      className="group relative"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ type: "folder", id: folder.id }));
        e.dataTransfer.effectAllowed = "move";
      }}
      {...drop.props}
    >
      <button
        type="button"
        onClick={() => onOpen(folder.id)}
        className={cn(
          "flex w-full items-center gap-3 rounded-xl border bg-surface px-3 py-3 pr-11 text-left shadow-card transition-colors",
          drop.over
            ? "border-accent bg-accent-soft"
            : "border-border hover:border-border-strong",
        )}
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
          <FolderIcon size={18} />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{folder.name}</span>
          <span className="block text-xs text-subtle">{counts || "Empty"}</span>
        </span>
      </button>
      <ActionMenu
        label={`Actions for folder ${folder.name}`}
        className="absolute right-1.5 top-1/2 -translate-y-1/2 transition-opacity focus-within:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
        items={[
          {
            label: "Rename",
            icon: <PencilIcon size={14} />,
            onSelect: () => onAction({ kind: "rename-folder", folder }),
          },
          {
            label: "Move to…",
            icon: <MoveIcon size={14} />,
            onSelect: () => onAction({ kind: "move-folder", folder }),
          },
          {
            label: "Delete",
            icon: <TrashIcon size={14} />,
            danger: true,
            onSelect: () => onAction({ kind: "delete-folder", folder }),
          },
        ]}
      />
    </div>
  );
}

function Crumb({
  label,
  onClick,
  onDropItem,
  current,
}: {
  label: string;
  onClick: () => void;
  onDropItem: (item: DragItem) => void;
  current?: boolean;
}) {
  const drop = useDropTarget(onDropItem);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={current ? "page" : undefined}
      className={cn(
        "max-w-48 truncate rounded-md px-1.5 py-0.5 transition-colors",
        current ? "font-semibold text-fg" : "text-muted hover:bg-surface-2 hover:text-fg",
        drop.over && "bg-accent-soft text-accent",
      )}
      {...drop.props}
    >
      {label}
    </button>
  );
}

function SkeletonGrid() {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="animate-pulse">
          <div className="aspect-2/3 rounded-xl bg-surface-2" />
          <div className="mt-2 h-3.5 w-4/5 rounded bg-surface-2" />
          <div className="mt-1.5 h-3 w-1/2 rounded bg-surface-2" />
        </div>
      ))}
    </div>
  );
}

/** Radio list of destinations: the root, then every folder, indented. */
function FolderPicker({
  folders,
  value,
  onChange,
  exclude,
}: {
  folders: Folder[];
  value: number | null;
  onChange: (id: number | null) => void;
  exclude?: Set<number>;
}) {
  const rows = flattenTree(folders);
  const option = (id: number | null, label: string, depth: number, disabled: boolean) => (
    <label
      key={id ?? "root"}
      className={cn(
        "flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm",
        value === id ? "bg-accent-soft text-fg" : "hover:bg-surface-2",
        disabled && "pointer-events-none opacity-40",
      )}
      style={{ paddingLeft: `${0.5 + depth * 1.1}rem` }}
    >
      <input
        type="radio"
        name="destination"
        className="accent-accent"
        checked={value === id}
        disabled={disabled}
        onChange={() => onChange(id)}
      />
      <FolderIcon size={14} className="shrink-0 text-subtle" />
      <span className="truncate">{label}</span>
    </label>
  );
  return (
    <div className="max-h-72 space-y-0.5 overflow-y-auto rounded-xl border border-border p-1">
      {option(null, "Library (root)", 0, false)}
      {rows.map(({ folder, depth }) =>
        option(folder.id, folder.name, depth + 1, exclude?.has(folder.id) ?? false),
      )}
    </div>
  );
}

async function api(path: string, method: string, body?: unknown): Promise<void> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) {
    window.location.replace("/login");
    throw new Error("Signed out");
  }
  if (!res.ok) {
    const payload = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(payload.error ?? `HTTP ${res.status}`);
  }
}

function ActionDialog({
  state,
  folders,
  currentFolder,
  onDone,
  onClose,
}: {
  state: DialogState;
  folders: Folder[];
  currentFolder: number | null;
  onDone: () => void;
  onClose: () => void;
}) {
  const initialText =
    state.kind === "rename-book"
      ? titleOf(state.entry)
      : state.kind === "rename-folder"
        ? state.folder.name
        : "";
  const initialTarget =
    state.kind === "move-book"
      ? state.entry.folderId
      : state.kind === "move-folder"
        ? state.folder.parentId
        : null;
  const [text, setText] = useState(initialText);
  const [target, setTarget] = useState<number | null>(initialTarget);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const common = { busy, error, onClose };

  switch (state.kind) {
    case "rename-book": {
      const { entry } = state;
      const original = entry.originalTitle ?? entry.bookId;
      return (
        <Dialog
          {...common}
          title="Rename book"
          submitLabel="Save"
          onSubmit={() =>
            run(() =>
              api(`/api/library/${entry.id}`, "PATCH", {
                // Same as the original (or blank) = no custom title.
                title: text.trim() === original ? null : text,
              }),
            )
          }
        >
          <input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={200}
            className={input}
            aria-label="Title"
          />
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-subtle">
            <span className="truncate">Original: {original}</span>
            {text !== original && (
              <button
                type="button"
                onClick={() => setText(original)}
                className="font-medium text-accent hover:underline"
              >
                Restore
              </button>
            )}
          </p>
        </Dialog>
      );
    }
    case "remove-book":
      return (
        <Dialog
          {...common}
          title="Remove from library?"
          submitLabel="Remove"
          danger
          onSubmit={() => run(() => api(`/api/library/${state.entry.id}`, "DELETE"))}
        >
          <p className="text-sm text-muted">
            “{titleOf(state.entry)}” and your reading position will be removed.
          </p>
        </Dialog>
      );
    case "move-book":
      return (
        <Dialog
          {...common}
          title={`Move “${titleOf(state.entry)}”`}
          submitLabel="Move"
          onSubmit={() =>
            run(() => api(`/api/library/${state.entry.id}`, "PATCH", { folderId: target }))
          }
        >
          <FolderPicker folders={folders} value={target} onChange={setTarget} />
        </Dialog>
      );
    case "new-folder":
      return (
        <Dialog
          {...common}
          title="New folder"
          submitLabel="Create"
          onSubmit={() =>
            run(() => api("/api/folders", "POST", { name: text, parentId: currentFolder }))
          }
        >
          <input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={100}
            placeholder="Folder name"
            className={input}
            aria-label="Folder name"
          />
        </Dialog>
      );
    case "rename-folder":
      return (
        <Dialog
          {...common}
          title="Rename folder"
          submitLabel="Save"
          onSubmit={() => run(() => api(`/api/folders/${state.folder.id}`, "PATCH", { name: text }))}
        >
          <input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={100}
            className={input}
            aria-label="Folder name"
          />
        </Dialog>
      );
    case "move-folder":
      return (
        <Dialog
          {...common}
          title={`Move folder “${state.folder.name}”`}
          submitLabel="Move"
          onSubmit={() =>
            run(() => api(`/api/folders/${state.folder.id}`, "PATCH", { parentId: target }))
          }
        >
          <FolderPicker
            folders={folders}
            value={target}
            onChange={setTarget}
            exclude={subtreeIds(state.folder.id, folders)}
          />
        </Dialog>
      );
    case "delete-folder":
      return (
        <Dialog
          {...common}
          title="Delete folder?"
          submitLabel="Delete"
          danger
          onSubmit={() => run(() => api(`/api/folders/${state.folder.id}`, "DELETE"))}
        >
          <p className="text-sm text-muted">
            “{state.folder.name}” will be deleted. Its books and subfolders are kept: they
            move up one level.
          </p>
        </Dialog>
      );
  }
}

export default function Home() {
  const router = useRouter();

  const [url, setUrl] = useState("");
  const [resolving, setResolving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [library, setLibrary] = useState<LibraryEntry[] | null>(null);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [currentFolder, setCurrentFolder] = useState<number | null>(null);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<SortKey>("read");

  useEffect(() => {
    try {
      const saved = localStorage.getItem(SORT_KEY) as SortKey | null;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restore preference once
      if (saved && saved in SORTS) setSort(saved);
    } catch {
      // ignore
    }
  }, []);

  const changeSort = (next: SortKey) => {
    setSort(next);
    try {
      localStorage.setItem(SORT_KEY, next);
    } catch {
      // ignore
    }
  };

  // `?error=<code>` set by the reader on redirect; `?folder=<id>` = open folder.
  useEffect(() => {
    const msg = errorMessageFromCode(
      new URL(window.location.href).searchParams.get("error"),
    );
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-off read of the URL on mount
    if (msg) setError(msg);
    setCurrentFolder(folderFromUrl());
    const onPop = () => setCurrentFolder(folderFromUrl());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const openFolder = useCallback((id: number | null) => {
    setCurrentFolder(id);
    setFilter("");
    window.history.pushState(null, "", folderUrl(id));
  }, []);

  const refreshLibrary = useCallback(async () => {
    try {
      const res = await fetch("/api/library", { cache: "no-store" });
      if (res.status === 401) {
        window.location.replace("/login");
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { entries: LibraryEntry[]; folders: Folder[] };
      setLibrary(data.entries);
      setFolders(data.folders ?? []);
    } catch {
      setLibrary((prev) => prev ?? []);
    }
  }, []);

  // Initial load + refresh on focus (progress made on another device).
  useEffect(() => {
    const load = () => void refreshLibrary();
    load();
    window.addEventListener("focus", load);
    window.addEventListener("pageshow", load);
    return () => {
      window.removeEventListener("focus", load);
      window.removeEventListener("pageshow", load);
    };
  }, [refreshLibrary]);

  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);

  // Folder deleted (here or on another device): fall back to the root.
  useEffect(() => {
    if (library && currentFolder !== null && !folderById.has(currentFolder)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reconcile with server data
      setCurrentFolder(null);
      window.history.replaceState(null, "", folderUrl(null));
    }
  }, [library, currentFolder, folderById]);

  const handleAdd = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const effective = url.trim();
      if (!effective) return;
      setResolving(true);
      setError(null);
      try {
        const res = await fetch("/api/resolve", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url: effective }),
        });
        const payload = (await res.json()) as ResolveResponse | { error: string };
        if (!res.ok) {
          throw new Error("error" in payload ? payload.error : `HTTP ${res.status}`);
        }
        const data = payload as ResolveResponse;
        // A book added from inside a folder goes into that folder.
        if (currentFolder !== null) {
          await api(`/api/library/${data.id}`, "PATCH", { folderId: currentFolder }).catch(
            () => {},
          );
        }
        router.push(
          `/read/${data.id}/${encodeURIComponent(data.slug)}?p=${data.lastPage ?? 1}`,
        );
        // Keep the button disabled during the route transition.
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setResolving(false);
      }
    },
    [url, router, currentFolder],
  );

  /** Drag & drop: book or folder dropped on a folder (null = root). */
  const handleDrop = useCallback(
    async (item: DragItem, folderId: number | null) => {
      if (item.type === "folder") {
        if (item.id === folderId) return;
        if (folderId !== null && subtreeIds(item.id, folders).has(folderId)) return;
        if (folderById.get(item.id)?.parentId === folderId) return;
      } else if (library?.find((b) => b.id === item.id)?.folderId === folderId) {
        return;
      }
      setError(null);
      try {
        if (item.type === "book") {
          await api(`/api/library/${item.id}`, "PATCH", { folderId });
        } else {
          await api(`/api/folders/${item.id}`, "PATCH", { parentId: folderId });
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
      void refreshLibrary();
    },
    [folders, folderById, library, refreshLibrary],
  );

  const continueEntry = useMemo(
    () => library?.find((e) => e.lastPage && e.lastPage > 1) ?? null,
    [library],
  );

  const searching = filter.trim().length > 0;

  // Search covers the whole library; otherwise only the open folder.
  const visibleBooks = useMemo(() => {
    if (!library) return library;
    const q = filter.trim().toLowerCase();
    const matches = q
      ? library.filter(
          (e) =>
            titleOf(e).toLowerCase().includes(q) ||
            (e.originalTitle ?? "").toLowerCase().includes(q),
        )
      : library.filter((e) => e.folderId === currentFolder);
    return [...matches].sort(SORTS[sort].compare);
  }, [library, filter, sort, currentFolder]);

  const visibleFolders = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const list = q
      ? folders.filter((f) => f.name.toLowerCase().includes(q))
      : folders.filter((f) => f.parentId === currentFolder);
    return [...list].sort((a, b) => byTitle.compare(a.name, b.name));
  }, [folders, filter, currentFolder]);

  const counts = useMemo(() => {
    const books = new Map<number, number>();
    const subs = new Map<number, number>();
    for (const b of library ?? []) {
      if (b.folderId !== null) books.set(b.folderId, (books.get(b.folderId) ?? 0) + 1);
    }
    for (const f of folders) {
      if (f.parentId !== null) subs.set(f.parentId, (subs.get(f.parentId) ?? 0) + 1);
    }
    return { books, subs };
  }, [library, folders]);

  const crumbs = useMemo(() => pathTo(currentFolder, folderById), [currentFolder, folderById]);
  const pathLabel = useCallback(
    (folderId: number | null) =>
      folderId === null ? null : pathTo(folderId, folderById).map((f) => f.name).join(" / "),
    [folderById],
  );

  const inFolder = currentFolder !== null;
  const nothingHere =
    !searching && visibleFolders.length === 0 && (visibleBooks?.length ?? 0) === 0;

  return (
    <div className="min-h-dvh">
      <AppHeader />

      <main className="mx-auto max-w-6xl space-y-8 px-4 py-6 sm:py-8">
        <form onSubmit={handleAdd} className="space-y-2">
          <label htmlFor="book-url" className="text-sm font-medium text-muted">
            {inFolder ? `Add a book to “${crumbs.at(-1)?.name}”` : "Add a book"}
          </label>
          <div className="flex gap-2">
            <input
              id="book-url"
              // Not type="url": it would refuse links pasted without "https://",
              // which the server accepts.
              type="text"
              inputMode="url"
              autoCapitalize="off"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://online.fliphtml5.com/…"
              className={input}
              spellCheck={false}
              autoComplete="off"
            />
            <button
              type="submit"
              disabled={resolving || !url.trim()}
              className={button("primary", "md")}
            >
              <PlusIcon size={16} />
              <span className="hidden sm:inline">{resolving ? "Adding…" : "Add"}</span>
            </button>
          </div>
          {error && (
            <p
              role="alert"
              className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger"
            >
              {error}
            </p>
          )}
        </form>

        {continueEntry && !searching && !inFolder && <ContinueCard entry={continueEntry} />}

        <section className="space-y-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
            {inFolder ? (
              <nav aria-label="Folder path" className="flex min-w-0 flex-wrap items-center gap-0.5 text-xl tracking-tight">
                <Crumb
                  label="Library"
                  onClick={() => openFolder(null)}
                  onDropItem={(item) => void handleDrop(item, null)}
                />
                {crumbs.map((f, i) => (
                  <span key={f.id} className="flex min-w-0 items-center gap-0.5">
                    <ChevronRightIcon size={16} className="shrink-0 text-subtle" />
                    <Crumb
                      label={f.name}
                      current={i === crumbs.length - 1}
                      onClick={() => openFolder(f.id)}
                      onDropItem={(item) => void handleDrop(item, f.id)}
                    />
                  </span>
                ))}
              </nav>
            ) : (
              <h1 className="text-xl font-semibold tracking-tight">Library</h1>
            )}
            {library && (
              <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-medium text-muted">
                {searching || !inFolder ? library.length : (visibleBooks?.length ?? 0)}
              </span>
            )}
            <div className="flex-1" />
            {library && (
              <button
                type="button"
                onClick={() => setDialog({ kind: "new-folder" })}
                className={button("secondary", "sm")}
                title={inFolder ? "New subfolder here" : "New folder"}
              >
                <FolderPlusIcon size={15} />
                <span className="hidden sm:inline">New folder</span>
              </button>
            )}
            {library && library.length > 1 && (
              <label className="relative flex items-center">
                <span className="sr-only">Sort by</span>
                <SortIcon
                  size={15}
                  className="pointer-events-none absolute left-2.5 text-subtle"
                />
                <select
                  value={sort}
                  onChange={(e) => changeSort(e.target.value as SortKey)}
                  className={cn(input, "h-9 w-auto cursor-pointer appearance-none pl-8 pr-8")}
                >
                  {(Object.keys(SORTS) as SortKey[]).map((k) => (
                    <option key={k} value={k}>
                      {SORTS[k].label}
                    </option>
                  ))}
                </select>
                <ChevronDownIcon
                  size={15}
                  className="pointer-events-none absolute right-2.5 text-subtle"
                />
              </label>
            )}
            {library && library.length > 4 && (
              <div className="relative w-full sm:w-56">
                <SearchIcon
                  size={15}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-subtle"
                />
                <input
                  type="search"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Search all books"
                  aria-label="Search library"
                  className={cn(input, "h-9 pl-8")}
                />
              </div>
            )}
          </div>

          {library === null ? (
            <SkeletonGrid />
          ) : library.length === 0 && folders.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border-strong px-6 py-14 text-center">
              <p className="font-medium">Your library is empty</p>
              <p className="mt-1 text-sm text-muted">
                Paste a FlipHTML5 book link above to add your first book.
              </p>
            </div>
          ) : (
            <>
              {visibleFolders.length > 0 && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                  {visibleFolders.map((f) => (
                    <FolderCard
                      key={f.id}
                      folder={f}
                      books={counts.books.get(f.id) ?? 0}
                      subfolders={counts.subs.get(f.id) ?? 0}
                      onOpen={openFolder}
                      onDropItem={(item, id) => void handleDrop(item, id)}
                      onAction={setDialog}
                    />
                  ))}
                </div>
              )}

              {searching && visibleBooks?.length === 0 && visibleFolders.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted">
                  Nothing matches “{filter}”.
                </p>
              ) : nothingHere ? (
                <div className="rounded-2xl border border-dashed border-border-strong px-6 py-12 text-center">
                  <p className="font-medium">This folder is empty</p>
                  <p className="mt-1 text-sm text-muted">
                    Drag books here, use “Move to…” in a book’s menu, or add a link above.
                  </p>
                </div>
              ) : (
                visibleBooks &&
                visibleBooks.length > 0 && (
                  <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                    {visibleBooks.map((entry) => (
                      <BookCard
                        key={entry.id}
                        entry={entry}
                        folderPath={searching ? pathLabel(entry.folderId) : null}
                        onAction={setDialog}
                      />
                    ))}
                  </div>
                )
              )}
            </>
          )}
        </section>
      </main>

      {dialog && (
        <ActionDialog
          state={dialog}
          folders={folders}
          currentFolder={currentFolder}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            void refreshLibrary();
          }}
        />
      )}
    </div>
  );
}
