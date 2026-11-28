"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { AppHeader } from "@/components/AppHeader";
import { BookCover } from "@/components/BookCover";
import {
  ChevronDownIcon,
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
  title: string | null;
  slug: string;
  totalPages: number;
  hasCover: boolean;
  firstSeenAt: number;
  lastReadAt: number;
  lastPage: number | null;
};

type ResolveResponse = { id: number; slug: string; lastPage: number | null };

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

function BookCard({
  entry,
  onRemove,
}: {
  entry: LibraryEntry;
  onRemove: (e: LibraryEntry) => void;
}) {
  const pct = percent(entry);
  return (
    <div className="group relative">
      <Link href={readHref(entry)} className="block rounded-xl" aria-label={`Open ${titleOf(entry)}`}>
        <div className="relative overflow-hidden rounded-xl border border-border shadow-card transition group-hover:-translate-y-0.5 group-hover:border-border-strong">
          <BookCover id={entry.id} title={titleOf(entry)} hasCover={entry.hasCover} />
          {pct > 0 && (
            <div className="absolute inset-x-0 bottom-0 h-1 bg-black/30">
              <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
            </div>
          )}
        </div>
        <h3 className="mt-2 line-clamp-2 text-sm font-medium leading-snug">
          {titleOf(entry)}
        </h3>
        <p className="mt-0.5 text-xs text-subtle">
          {entry.lastPage
            ? `p. ${entry.lastPage} / ${entry.totalPages || "?"}`
            : entry.totalPages
              ? `${entry.totalPages} pages · not started`
              : "Not started"}
        </p>
      </Link>
      <button
        type="button"
        onClick={() => onRemove(entry)}
        className="absolute right-1.5 top-1.5 flex h-8 w-8 items-center justify-center rounded-lg bg-overlay text-white backdrop-blur transition-opacity hover:bg-danger focus-visible:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
        aria-label={`Remove ${titleOf(entry)} from library`}
        title="Remove from library"
      >
        <TrashIcon size={15} />
      </button>
    </div>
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

export default function Home() {
  const router = useRouter();

  const [url, setUrl] = useState("");
  const [resolving, setResolving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [library, setLibrary] = useState<LibraryEntry[] | null>(null);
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

  // `?error=<code>` set by the reader on redirect.
  useEffect(() => {
    const msg = errorMessageFromCode(
      new URL(window.location.href).searchParams.get("error"),
    );
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-off read of the URL on mount
    if (msg) setError(msg);
  }, []);

  const refreshLibrary = useCallback(async () => {
    try {
      const res = await fetch("/api/library", { cache: "no-store" });
      if (res.status === 401) {
        window.location.replace("/login");
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { entries: LibraryEntry[] };
      setLibrary(data.entries);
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
        router.push(
          `/read/${data.id}/${encodeURIComponent(data.slug)}?p=${data.lastPage ?? 1}`,
        );
        // Keep the button disabled during the route transition.
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setResolving(false);
      }
    },
    [url, router],
  );

  const handleRemove = useCallback(
    async (entry: LibraryEntry) => {
      if (!window.confirm(`Remove “${titleOf(entry)}” from your library?`)) return;
      setLibrary((prev) => prev?.filter((e) => e.id !== entry.id) ?? prev);
      try {
        const res = await fetch(`/api/library/${entry.id}`, { method: "DELETE" });
        if (!res.ok && res.status !== 404) void refreshLibrary();
      } catch {
        void refreshLibrary();
      }
    },
    [refreshLibrary],
  );

  const continueEntry = useMemo(
    () => library?.find((e) => e.lastPage && e.lastPage > 1) ?? null,
    [library],
  );

  const visible = useMemo(() => {
    if (!library) return library;
    const q = filter.trim().toLowerCase();
    const matches = q ? library.filter((e) => titleOf(e).toLowerCase().includes(q)) : library;
    return [...matches].sort(SORTS[sort].compare);
  }, [library, filter, sort]);

  return (
    <div className="min-h-dvh">
      <AppHeader />

      <main className="mx-auto max-w-6xl space-y-8 px-4 py-6 sm:py-8">
        <form onSubmit={handleAdd} className="space-y-2">
          <label htmlFor="book-url" className="text-sm font-medium text-muted">
            Add a book
          </label>
          <div className="flex gap-2">
            <input
              id="book-url"
              type="url"
              inputMode="url"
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

        {continueEntry && !filter && <ContinueCard entry={continueEntry} />}

        <section className="space-y-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
            <h1 className="text-xl font-semibold tracking-tight">Library</h1>
            {library && (
              <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-medium text-muted">
                {library.length}
              </span>
            )}
            <div className="flex-1" />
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
                  placeholder="Search"
                  aria-label="Search library"
                  className={cn(input, "h-9 pl-8")}
                />
              </div>
            )}
          </div>

          {library === null ? (
            <SkeletonGrid />
          ) : library.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border-strong px-6 py-14 text-center">
              <p className="font-medium">Your library is empty</p>
              <p className="mt-1 text-sm text-muted">
                Paste a FlipHTML5 book link above to add your first book.
              </p>
            </div>
          ) : visible && visible.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted">No book matches “{filter}”.</p>
          ) : (
            <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {visible?.map((entry) => (
                <BookCard key={entry.id} entry={entry} onRemove={handleRemove} />
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
