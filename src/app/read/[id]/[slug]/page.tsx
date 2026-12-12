"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  ImageIcon,
  LayoutGridIcon,
  TypeIcon,
} from "lucide-react";

import { ProgressBar } from "@/components/ProgressBar";
import { Spinner } from "@/components/Spinner";
import { TextReader } from "@/components/TextReader";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Button } from "@/components/ui/button";
import { ApiError, apiFetch, errorText, readerHref } from "@/lib/api-client";
import type { FlipBook as ScannedBook } from "@/lib/fliphtml5";
import { pageLabel } from "@/lib/format";
import type { LibraryEntry } from "@/lib/library";
import { cn } from "@/lib/utils";

/** POST /api/pages answer (type-only imports: erased from the bundle). */
type FlipBook = Omit<ScannedBook, "searchTextUrl"> & {
  libraryId: number | null;
  /** True when every cached asset (large, thumb, overlay if any) is on disk. */
  pagesCached?: boolean;
};

/** /api/pages answer when the scanned book was a copy of one already stored. */
type DuplicateOf = { id: number; slug: string; title: string | null; lastPage: number | null };

const APP_NAME = "LightNovel Scraper";
/** Must match `title.template` in `src/app/layout.tsx` (segment is inserted for `%s`). */
const TITLE_SUFFIX = ` — ${APP_NAME}`;
const PROGRESS_DEBOUNCE_MS = 1500;
const MODE_KEY = "ln.readerMode";

type ImageKind = "large" | "thumb" | "overlay";

function imageSrc(
  book: FlipBook | null,
  pageNumber: string,
  remoteUrl: string,
  kind: ImageKind,
): string {
  if (book?.libraryId && book.pagesCached) {
    return `/api/library-cache?id=${book.libraryId}&page=${encodeURIComponent(pageNumber)}&kind=${kind}`;
  }
  return `/api/image?u=${encodeURIComponent(remoteUrl)}`;
}

/**
 * An uploaded EPUB has no remote pages: its virtual pages are all on disk
 * (illustrations under their label, text in the text mode), so the book is
 * built locally instead of asking /api/pages, which only knows FlipHTML5.
 */
function epubBook(entry: LibraryEntry): FlipBook {
  const count = entry.totalPages;
  return {
    baseUrl: entry.baseUrl,
    bookId: entry.bookId,
    title: entry.originalTitle,
    slug: entry.slug,
    totalPageCount: count,
    pages: Array.from({ length: count }, (_, i) => ({
      index: i,
      pageNumber: pageLabel(i, count),
      largeUrl: "",
      thumbUrl: "",
    })),
    libraryId: entry.id,
    pagesCached: true,
  };
}

function parsePageParam(raw: string | null): number {
  if (!raw) return 1;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.floor(n);
}

export default function ReaderPage() {
  const params = useParams<{ id: string; slug: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();

  const idParam = params?.id ?? "";
  const slugParam = params?.slug ?? "";
  const id = Number(idParam);
  const idIsValid = Number.isFinite(id) && id > 0 && String(id) === idParam;

  const pParam = searchParams.get("p");
  const requestedPage = useMemo(() => parsePageParam(pParam), [pParam]);

  const [entry, setEntry] = useState<LibraryEntry | null>(null);
  const [book, setBook] = useState<FlipBook | null>(null);
  const [currentIndex, setCurrentIndex] = useState<number>(
    Math.max(0, requestedPage - 1),
  );
  const [status, setStatus] = useState<"bootstrapping" | "scanning" | "ready" | "downloading">(
    "bootstrapping",
  );
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // "text" = reflowable text from FlipHTML5's search index; "image" = page scans.
  const [mode, setMode] = useState<"image" | "text">("image");

  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restore preference once
      if (localStorage.getItem(MODE_KEY) === "text") setMode("text");
    } catch {
      // ignore
    }
  }, []);

  const switchMode = useCallback((next: "image" | "text") => {
    setMode(next);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const lastSentPageRef = useRef<number | null>(null);
  const hasAppliedInitialPageRef = useRef(false);
  const lastFetchedLibraryIdRef = useRef<number | null>(null);

  // Bootstrap: fetch the library entry (cheap) then the full page list.
  useEffect(() => {
    if (!idIsValid) {
      router.replace("/?error=invalid-id");
      return;
    }

    let cancelled = false;
    const switchedBook = lastFetchedLibraryIdRef.current !== id;
    if (switchedBook) {
      lastFetchedLibraryIdRef.current = id;
      hasAppliedInitialPageRef.current = false;
      lastSentPageRef.current = null;
      setBook(null);
      setEntry(null);
    }

    (async () => {
      try {
        setStatus("bootstrapping");
        setError(null);

        let libEntry: LibraryEntry;
        try {
          libEntry = await apiFetch<LibraryEntry>(`/api/library/${id}`);
        } catch (e) {
          if (!cancelled && e instanceof ApiError && e.status === 404) {
            router.replace("/?error=not-found");
            return;
          }
          throw e;
        }
        if (cancelled) return;

        setEntry(libEntry);

        if (libEntry.slug && libEntry.slug !== slugParam) {
          const p =
            typeof window === "undefined"
              ? null
              : new URL(window.location.href).searchParams.get("p");
          router.replace(readerHref(libEntry.id, libEntry.slug, p ? parsePageParam(p) : null));
          return;
        }

        // No ?p= in the link: resume at the saved page (from any device).
        if (
          libEntry.lastPage &&
          libEntry.lastPage > 1 &&
          !new URL(window.location.href).searchParams.has("p")
        ) {
          router.replace(readerHref(libEntry.id, libEntry.slug, libEntry.lastPage));
        }

        if (libEntry.source === "epub") {
          setBook(epubBook(libEntry));
          setStatus("ready");
          return;
        }

        setStatus("scanning");
        const pagesPayload = await apiFetch<FlipBook | { duplicateOf: DuplicateOf }>(
          "/api/pages",
          { method: "POST", body: { url: libEntry.baseUrl, libraryId: libEntry.id } },
        );
        if (cancelled) return;
        // Same book (same text) already stored under another address: the
        // server merged this copy into it, open that one instead.
        if ("duplicateOf" in pagesPayload) {
          const d = pagesPayload.duplicateOf;
          router.replace(`${readerHref(d.id, d.slug, d.lastPage ?? 1)}&dup=1`);
          return;
        }
        const fb = pagesPayload;
        if (new URL(window.location.href).searchParams.has("dup")) {
          setNotice("This book was already in your library: opened the copy you have.");
        }
        setBook(fb);
        setStatus("ready");
      } catch (e) {
        if (cancelled) return;
        setError(errorText(e));
        setStatus("ready");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [id, idIsValid, router, slugParam]);

  // Keep currentIndex in sync with ?p= (initial load + browser back/forward).
  useEffect(() => {
    if (!book) return;
    const clamped = Math.min(
      Math.max(0, requestedPage - 1),
      book.pages.length - 1,
    );
    if (!hasAppliedInitialPageRef.current) {
      hasAppliedInitialPageRef.current = true;
      setCurrentIndex(clamped);
      return;
    }
    setCurrentIndex((cur) => (cur === clamped ? cur : clamped));
  }, [book, requestedPage]);

  // An EPUB is read as text only. Forced here, not saved: the user's
  // preferred mode for FlipHTML5 books stays as it is.
  const isEpub = entry?.source === "epub";
  const viewMode = isEpub ? "text" : mode;

  const currentPage = book ? book.pages[currentIndex] : null;
  const hasPrev = !!book && currentIndex > 0;
  const hasNext = !!book && currentIndex < book.pages.length - 1;

  const goPrev = useCallback(() => {
    setCurrentIndex((i) => (i <= 0 ? i : i - 1));
  }, []);
  const goNext = useCallback(() => {
    if (!book) return;
    const last = book.pages.length - 1;
    setCurrentIndex((i) => (i >= last ? i : i + 1));
  }, [book]);

  // Keyboard shortcuts (do not lock body scroll — users need to scroll to
  // the thumbnail grid on mobile, and overflow:hidden on body breaks that).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (viewMode === "text" && e.key !== "Escape") return;
      // Space on a focused control activates it; it must not turn the page.
      const target = e.target instanceof Element ? e.target : null;
      if (e.key === " " && target?.closest("button, a, input, textarea, select, [role=button]")) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrev();
      } else if (e.key === "ArrowRight" || e.key === " ") {
        e.preventDefault();
        goNext();
      } else if (e.key === "Escape") {
        e.preventDefault();
        router.push("/");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [goPrev, goNext, router, viewMode]);

  // Sync ?p=N to the URL whenever currentIndex changes (replace, not push,
  // so page flips don't pile up history entries). We read the current
  // `?p=` from window.location instead of depending on `searchParams`:
  // this effect is what *causes* searchParams to change, so depending on
  // it creates a redundant re-run (harmless thanks to the guard below,
  // but wasteful).
  useEffect(() => {
    if (!book || !entry) return;
    const page = Number(book.pages[currentIndex]?.pageNumber);
    if (!Number.isFinite(page) || page < 1) return;
    const currentParam =
      typeof window === "undefined"
        ? null
        : new URL(window.location.href).searchParams.get("p");
    if (currentParam === String(page)) return;
    router.replace(readerHref(entry.id, entry.slug, page), { scroll: false });
  }, [book, entry, currentIndex, router]);

  // Progress save to the server (per user, synced across devices): debounced,
  // and flushed when leaving the reader so the last page turn is not lost.
  const pendingProgressRef = useRef<{ libId: number; page: number } | null>(null);
  const flushProgress = useCallback(() => {
    const pending = pendingProgressRef.current;
    if (!pending) return;
    pendingProgressRef.current = null;
    void apiFetch(`/api/progress/${pending.libId}`, {
      method: "PUT",
      body: { page: pending.page },
      keepalive: true,
    })
      .then(() => {
        // Only a saved page is skipped next time; a failed save is retried.
        lastSentPageRef.current = pending.page;
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!book || !book.libraryId || !currentPage) return;
    const page = Number(currentPage.pageNumber);
    if (!Number.isFinite(page) || page < 1) return;
    if (lastSentPageRef.current === page) {
      pendingProgressRef.current = null;
      return;
    }
    pendingProgressRef.current = { libId: book.libraryId, page };
    const handle = window.setTimeout(flushProgress, PROGRESS_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [book, currentPage, flushProgress]);

  useEffect(() => {
    window.addEventListener("pagehide", flushProgress);
    return () => {
      window.removeEventListener("pagehide", flushProgress);
      flushProgress();
    };
  }, [flushProgress]);

  // Tab title: only update once we have a label (avoid clobbering SSR metadata).
  useLayoutEffect(() => {
    // The library entry carries the user's custom title, if any.
    const base = entry?.title ?? book?.title ?? entry?.bookId;
    if (!base?.trim()) return;

    if (book && currentPage) {
      document.title = `${base.trim()} · p. ${Number(currentPage.pageNumber)} / ${book.pages.length}${TITLE_SUFFIX}`;
    } else {
      document.title = `${base.trim()}${TITLE_SUFFIX}`;
    }
  }, [book, entry, currentPage]);

  useEffect(() => {
    return () => {
      document.title = APP_NAME;
    };
  }, []);

  const handleDownload = useCallback(async () => {
    if (!book) return;
    setStatus("downloading");
    setError(null);
    try {
      const res = await fetch("/api/download", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: book.baseUrl }),
      });
      if (!res.ok) {
        // Error answers are JSON; the success answer is the ZIP itself.
        const payload = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error ?? `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = href;
      a.download = `${book.slug}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(href);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setStatus("ready");
    }
  }, [book]);

  const closeReader = useCallback(() => {
    router.push("/");
  }, [router]);

  const displayTitle =
    entry?.title ?? book?.title ?? entry?.bookId ?? "Loading…";
  const totalPages = book?.pages.length ?? entry?.totalPages ?? 0;

  if (!idIsValid) {
    return null;
  }

  const pct = book && totalPages > 0 ? ((currentIndex + 1) / totalPages) * 100 : 0;
  const loading = status === "bootstrapping" || status === "scanning" || !currentPage;

  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip">
      <header className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-1 px-2 sm:gap-2 sm:px-4">
          <Button asChild variant="ghost" size="icon-lg">
            <Link href="/" aria-label="Back to library" title="Library (Esc)">
              <ChevronLeftIcon />
            </Link>
          </Button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm font-semibold">{displayTitle}</h1>
            <p className="font-mono text-[11px] text-subtle">
              {currentPage
                ? `${Number(currentPage.pageNumber)} / ${totalPages}`
                : totalPages
                  ? `— / ${totalPages}`
                  : "—"}
            </p>
          </div>
          {book && !isEpub && (
            <Button
              variant="ghost"
              size="icon-lg"
              onClick={() => switchMode(mode === "text" ? "image" : "text")}
              aria-label={mode === "text" ? "Show page images" : "Show text"}
              title={mode === "text" ? "Page images" : "Text"}
            >
              {mode === "text" ? <ImageIcon /> : <TypeIcon />}
            </Button>
          )}
          {book && viewMode === "image" && (
            <Button asChild variant="ghost" size="icon-lg">
              <a href="#pages" aria-label="All pages" title="All pages">
                <LayoutGridIcon />
              </a>
            </Button>
          )}
          {book && isEpub && (
            <Button asChild variant="ghost" size="icon-lg">
              <a href={`/api/library/${book.libraryId}/file`} download aria-label="Download EPUB" title="Download EPUB">
                <DownloadIcon />
              </a>
            </Button>
          )}
          {book && !isEpub && (
            <Button
              variant="ghost"
              size="icon-lg"
              onClick={handleDownload}
              disabled={status === "downloading"}
              aria-label="Download ZIP"
              title={status === "downloading" ? "Packaging…" : "Download ZIP"}
            >
              {status === "downloading" ? (
                <Spinner size="sm" />
              ) : (
                <DownloadIcon />
              )}
            </Button>
          )}
          <ThemeToggle />
        </div>
        <ProgressBar value={pct} className="h-0.5" />
        {error && book && (
          <div role="alert" className="border-t border-destructive/30 bg-destructive-soft px-4 py-2 text-xs text-destructive">
            {error}
          </div>
        )}
        {notice && (
          <div
            role="status"
            className="flex items-center gap-3 border-t border-primary/30 bg-accent px-4 py-2 text-xs text-foreground"
          >
            <span className="flex-1">{notice}</span>
            <Button variant="link" size="sm" className="h-auto px-0" onClick={() => setNotice(null)}>
              OK
            </Button>
          </div>
        )}
      </header>

      {/* Page: tap the left/right third to turn pages */}
      {/* An error with a loaded book (e.g. a failed ZIP) is shown in the header. */}
      {viewMode === "text" && book ? (
        <main className="flex-1">
          <TextReader
            bookId={book.libraryId ?? id}
            pageCount={book.pages.length}
            currentIndex={currentIndex}
            onPageChange={setCurrentIndex}
            imageFor={(i) => imageSrc(book, book.pages[i].pageNumber, book.pages[i].largeUrl, "large")}
            onShowImages={() => switchMode("image")}
          />
        </main>
      ) : (
      <main className="relative flex min-h-[60dvh] flex-1 items-center justify-center px-2 py-3 md:px-4">
        {error && !book ? (
          <div className="flex max-w-sm flex-col items-center gap-4 text-center">
            <p className="font-medium">This book could not be loaded.</p>
            <p className="text-sm text-muted-foreground">{error}</p>
            <Button asChild variant="outline" size="lg">
              <Link href="/">Back to library</Link>
            </Button>
          </div>
        ) : loading || !book ? (
          <div className="flex flex-col items-center gap-3 text-center text-sm text-muted-foreground">
            <Spinner />
            <span>
              {status === "bootstrapping"
                ? "Loading book…"
                : status === "scanning"
                  ? "Fetching pages… the first opening can take a while"
                  : "Preparing viewer…"}
            </span>
          </div>
        ) : (
          <>
            <div
              key={currentPage.index}
              className="relative inline-block max-h-[calc(100dvh-8.5rem)] max-w-full overflow-hidden rounded-md shadow-card"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={imageSrc(book, currentPage.pageNumber, currentPage.largeUrl, "large")}
                alt={`Page ${currentPage.pageNumber}`}
                className="block max-h-[calc(100dvh-8.5rem)] w-auto max-w-full select-none bg-white object-contain"
                draggable={false}
              />
              {currentPage.overlayUrl && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={imageSrc(book, currentPage.pageNumber, currentPage.overlayUrl, "overlay")}
                  alt=""
                  aria-hidden
                  className="pointer-events-none absolute inset-0 h-full w-full select-none"
                  draggable={false}
                />
              )}
            </div>
            {/* Tap zones for touch and mouse; keyboard and screen readers use the bottom bar. */}
            <button
              type="button"
              onClick={goPrev}
              disabled={!hasPrev}
              tabIndex={-1}
              aria-hidden
              className="group absolute inset-y-0 left-0 flex w-1/3 items-center justify-start pl-2 disabled:pointer-events-none md:pl-4"
            >
              <span className="hidden h-11 w-11 items-center justify-center rounded-full border border-border bg-card/90 text-foreground opacity-0 shadow-card transition-opacity group-hover:opacity-100 md:flex">
                <ChevronLeftIcon size={22} />
              </span>
            </button>
            <button
              type="button"
              onClick={goNext}
              disabled={!hasNext}
              tabIndex={-1}
              aria-hidden
              className="group absolute inset-y-0 right-0 flex w-1/3 items-center justify-end pr-2 disabled:pointer-events-none md:pr-4"
            >
              <span className="hidden h-11 w-11 items-center justify-center rounded-full border border-border bg-card/90 text-foreground opacity-0 shadow-card transition-opacity group-hover:opacity-100 md:flex">
                <ChevronRightIcon size={22} />
              </span>
            </button>
          </>
        )}
      </main>
      )}

      {/* Bottom bar: prev / slider / next */}
      {book && currentPage && (
        <nav
          aria-label="Page navigation"
          className="sticky bottom-0 z-30 border-t border-border bg-background/90 pb-[env(safe-area-inset-bottom)] backdrop-blur"
        >
          <div className="mx-auto flex h-14 max-w-3xl items-center gap-3 px-3">
            <Button variant="outline" size="icon-lg" onClick={goPrev} disabled={!hasPrev} aria-label="Previous page">
              <ChevronLeftIcon />
            </Button>
            <input
              type="range"
              min={1}
              max={book.pages.length}
              value={currentIndex + 1}
              onChange={(e) => setCurrentIndex(Number(e.target.value) - 1)}
              aria-label="Go to page"
              className="h-1.5 flex-1 cursor-pointer accent-primary"
            />
            <Button variant="outline" size="icon-lg" onClick={goNext} disabled={!hasNext} aria-label="Next page">
              <ChevronRightIcon />
            </Button>
          </div>
        </nav>
      )}

      {/* Thumbnail grid */}
      {book && viewMode === "image" && (
        <section id="pages" className="scroll-mt-16 border-t border-border bg-card">
          <div className="mx-auto max-w-6xl px-4 py-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-semibold">All pages</h2>
              <Button variant="ghost" onClick={closeReader}>
                Close (Esc)
              </Button>
            </div>
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8">
              {book.pages.map((p) => {
                const active = p.index === currentIndex;
                return (
                  <button
                    key={p.index}
                    type="button"
                    onClick={() => {
                      setCurrentIndex(p.index);
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    className={cn(
                      "group relative block aspect-2/3 overflow-hidden rounded-lg border bg-muted transition",
                      active ? "border-primary ring-2 ring-primary/40" : "border-border hover:border-border-strong",
                    )}
                    aria-label={`Go to page ${p.pageNumber}`}
                    aria-current={active ? "page" : undefined}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={imageSrc(book, p.pageNumber, p.thumbUrl, "thumb")}
                      alt=""
                      loading="lazy"
                      className="absolute inset-0 h-full w-full object-cover transition group-hover:opacity-85"
                    />
                    <span className="absolute bottom-1 left-1 rounded bg-overlay px-1.5 py-0.5 font-mono text-[10px] text-white">
                      {Number(p.pageNumber)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
