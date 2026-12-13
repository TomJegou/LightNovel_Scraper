"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  ArrowDownWideNarrowIcon,
  ChevronRightIcon,
  EyeIcon,
  EyeOffIcon,
  FolderPlusIcon,
  PlusIcon,
  SearchIcon,
} from "lucide-react";

import { AppHeader } from "@/components/AppHeader";
import { ActionDialog } from "@/components/library/ActionDialog";
import { BOOK_GRID, BookCard, BookGridSkeleton } from "@/components/library/BookCard";
import { ContinueCard } from "@/components/library/ContinueCard";
import type { DragItem } from "@/components/library/drag";
import { Crumb, FolderCard } from "@/components/library/FolderCard";
import { UploadZone } from "@/components/library/UploadZone";
import {
  SORTS,
  titleOf,
  type DialogState,
  type Folder,
  type LibraryEntry,
  type SortKey,
} from "@/components/library/model";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { apiFetch, errorText, readerHref } from "@/lib/api-client";
import { byTitle, pathTo, subtreeIds } from "@/lib/folder-tree";

type ResolveResponse = { id: number; slug: string; lastPage: number | null };

const SORT_KEY = "ln.librarySort";

/** `?error=<code>` set by the reader when it redirects here. */
function errorMessageFromCode(code: string | null): string | null {
  if (code === "not-found") return "That book no longer exists.";
  if (code === "invalid-id") return "Invalid book reference.";
  return null;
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
  const [showHidden, setShowHidden] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(SORT_KEY) as SortKey | null;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restore preference once
      if (saved && Object.hasOwn(SORTS, saved)) setSort(saved);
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

  // Only the latest request may update the state (toggling "Show hidden"
  // while a refresh is in flight must not be undone by the older answer).
  const lastRequest = useRef(0);
  const loadedOnce = useRef(false);
  const refreshLibrary = useCallback(async () => {
    const request = ++lastRequest.current;
    try {
      const data = await apiFetch<{ entries: LibraryEntry[]; folders: Folder[] }>(
        showHidden ? "/api/library?includeHidden=1" : "/api/library",
      );
      if (request !== lastRequest.current) return;
      loadedOnce.current = true;
      setLibrary(data.entries);
      setFolders(data.folders);
    } catch {
      if (request !== lastRequest.current) return;
      if (!loadedOnce.current) setError("Could not load your library. Reload the page to retry.");
      setLibrary((prev) => prev ?? []);
    }
  }, [showHidden]);

  /** Run a library change, report its error, then reload the library. */
  const mutate = useCallback(
    async (method: string, path: string, body: unknown) => {
      setError(null);
      try {
        await apiFetch(path, { method, body });
      } catch (e) {
        setError(errorText(e));
      }
      void refreshLibrary();
    },
    [refreshLibrary],
  );

  const handleUnhide = useCallback(
    (entry: LibraryEntry) => void mutate("PATCH", `/api/library/${entry.id}`, { hidden: false }),
    [mutate],
  );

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
        const book = await apiFetch<ResolveResponse>("/api/resolve", {
          method: "POST",
          body: { url: effective },
        });
        // A book added from inside a folder goes into that folder.
        if (currentFolder !== null) {
          await apiFetch(`/api/library/${book.id}`, {
            method: "PATCH",
            body: { folderId: currentFolder },
          });
        }
        router.push(readerHref(book.id, book.slug, book.lastPage));
        // Keep the button disabled during the route transition.
      } catch (err) {
        setError(errorText(err));
        setResolving(false);
      }
    },
    [url, router, currentFolder],
  );

  /** Drag & drop: book or folder dropped on a folder (null = root). */
  const handleDrop = useCallback(
    (item: DragItem, folderId: number | null) => {
      if (item.type === "folder") {
        if (item.id === folderId) return;
        if (folderId !== null && subtreeIds(item.id, folders).has(folderId)) return;
        if (folderById.get(item.id)?.parentId === folderId) return;
        void mutate("PATCH", `/api/folders/${item.id}`, { parentId: folderId });
      } else if (library?.find((b) => b.id === item.id)?.folderId !== folderId) {
        void mutate("PATCH", `/api/library/${item.id}`, { folderId });
      }
    },
    [folders, folderById, library, mutate],
  );

  const continueEntry = useMemo(
    () => library?.find((e) => !e.hidden && e.lastPage && e.lastPage > 1) ?? null,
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
      if (b.folderId !== null && !b.hidden) {
        books.set(b.folderId, (books.get(b.folderId) ?? 0) + 1);
      }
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
          <Label htmlFor="book-url" className="text-muted-foreground">
            {inFolder ? `Add a book to “${crumbs.at(-1)?.name}”` : "Add a book"}
          </Label>
          <div className="flex gap-2">
            <Input
              id="book-url"
              // Not type="url": it would refuse links pasted without "https://",
              // which the server accepts.
              type="text"
              inputMode="url"
              autoCapitalize="off"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://online.fliphtml5.com/…"
              spellCheck={false}
              autoComplete="off"
            />
            <Button
              type="submit"
              size="lg"
              disabled={resolving || !url.trim()}
              aria-label={resolving ? "Adding…" : "Add"}
            >
              <PlusIcon />
              <span className="hidden sm:inline">{resolving ? "Adding…" : "Add"}</span>
            </Button>
          </div>
          {error && <Alert variant="destructive">{error}</Alert>}
        </form>

        <UploadZone folderId={currentFolder} onUploaded={() => void refreshLibrary()} />

        {continueEntry && !searching && !inFolder && <ContinueCard entry={continueEntry} />}

        <section className="space-y-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
            {inFolder ? (
              <nav aria-label="Folder path" className="flex min-w-0 flex-wrap items-center gap-0.5 text-xl tracking-tight">
                <Crumb
                  label="Library"
                  onClick={() => openFolder(null)}
                  onDropItem={(item) => handleDrop(item, null)}
                />
                {crumbs.map((f, i) => (
                  <span key={f.id} className="flex min-w-0 items-center gap-0.5">
                    <ChevronRightIcon size={16} className="shrink-0 text-subtle" />
                    <Crumb
                      label={f.name}
                      current={i === crumbs.length - 1}
                      onClick={() => openFolder(f.id)}
                      onDropItem={(item) => handleDrop(item, f.id)}
                    />
                  </span>
                ))}
              </nav>
            ) : (
              <h1 className="text-xl font-semibold tracking-tight">Library</h1>
            )}
            {library && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                {searching || !inFolder ? library.length : (visibleBooks?.length ?? 0)}
              </span>
            )}
            <div className="flex-1" />
            {library && (
              <Button
                variant="outline"
                size="lg"
                onClick={() => setDialog({ kind: "new-folder" })}
                title={inFolder ? "New subfolder here" : "New folder"}
              >
                <FolderPlusIcon />
                <span className="hidden sm:inline">New folder</span>
              </Button>
            )}
            {library && (
              <Button
                variant={showHidden ? "secondary" : "outline"}
                size="lg"
                onClick={() => setShowHidden((v) => !v)}
                aria-pressed={showHidden}
                title="Show hidden books"
                aria-label="Show hidden books"
              >
                {showHidden ? <EyeIcon /> : <EyeOffIcon />}
                <span className="hidden sm:inline">Show hidden</span>
              </Button>
            )}
            {library && library.length > 1 && (
              <Select value={sort} onValueChange={(v) => changeSort(v as SortKey)}>
                <SelectTrigger aria-label="Sort by" className="h-9 bg-card">
                  <ArrowDownWideNarrowIcon className="text-subtle" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end">
                  {(Object.keys(SORTS) as SortKey[]).map((k) => (
                    <SelectItem key={k} value={k}>
                      {SORTS[k].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {library && library.length > 4 && (
              <div className="relative w-full sm:w-56">
                <SearchIcon
                  size={15}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-subtle"
                />
                <Input
                  type="search"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Search all books"
                  aria-label="Search library"
                  className="pl-8"
                />
              </div>
            )}
          </div>

          {library === null ? (
            <BookGridSkeleton />
          ) : library.length === 0 && folders.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border-strong px-6 py-14 text-center">
              <p className="font-medium">Your library is empty</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Paste a FlipHTML5 book link above to add a book. Books you hid are
                listed with “Show hidden”.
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
                      onDropItem={handleDrop}
                      onAction={setDialog}
                    />
                  ))}
                </div>
              )}

              {searching && visibleBooks?.length === 0 && visibleFolders.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  Nothing matches “{filter}”.
                </p>
              ) : nothingHere ? (
                <div className="rounded-2xl border border-dashed border-border-strong px-6 py-12 text-center">
                  <p className="font-medium">This folder is empty</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Drag books here, use “Move to…” in a book’s menu, or add a link or an EPUB above.
                  </p>
                </div>
              ) : (
                visibleBooks &&
                visibleBooks.length > 0 && (
                  <div className={BOOK_GRID}>
                    {visibleBooks.map((entry) => (
                      <BookCard
                        key={entry.id}
                        entry={entry}
                        folderPath={searching ? pathLabel(entry.folderId) : null}
                        onAction={setDialog}
                        onUnhide={handleUnhide}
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
          library={library ?? []}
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
