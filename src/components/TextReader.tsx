"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { continuesParagraph } from "@/lib/fliphtml5/text";

import { button } from "./ui";

type TextPage = { page: number; paragraphs: string[] };
type TextPayload = { status: "ok" | "none"; pages: TextPage[] };

type Segment = { page: number; text: string; startsPage: boolean };
type Block =
  | { kind: "p"; segments: Segment[] }
  | { kind: "img"; page: number };

const SIZE_KEY = "ln.textSize";
const SIZES = [15, 16, 17, 18, 20, 22, 24, 26];
/** A page counts as "current" once its start passes this line (px from top). */
const READ_LINE = 140;

function buildBlocks(pages: TextPage[], pageCount: number): Block[] {
  const blocks: Block[] = [];
  for (let page = 1; page <= pageCount; page++) {
    const paragraphs = pages[page - 1]?.paragraphs ?? [];
    if (paragraphs.length === 0) {
      blocks.push({ kind: "img", page });
      continue;
    }
    paragraphs.forEach((text, i) => {
      const prev = blocks[blocks.length - 1];
      if (
        i === 0 &&
        prev?.kind === "p" &&
        continuesParagraph(prev.segments[prev.segments.length - 1].text, text)
      ) {
        prev.segments.push({ page, text, startsPage: true });
      } else {
        blocks.push({ kind: "p", segments: [{ page, text, startsPage: i === 0 }] });
      }
    });
  }
  return blocks;
}

function readSize(): number {
  try {
    const n = Number(localStorage.getItem(SIZE_KEY));
    return SIZES.includes(n) ? n : 18;
  } catch {
    return 18;
  }
}

export function TextReader({
  bookId,
  pageCount,
  currentIndex,
  onPageChange,
  imageFor,
  onShowImages,
}: {
  bookId: number;
  pageCount: number;
  currentIndex: number;
  onPageChange: (index: number) => void;
  imageFor: (index: number) => string;
  onShowImages: () => void;
}) {
  const [data, setData] = useState<TextPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [size, setSize] = useState(18);
  const containerRef = useRef<HTMLDivElement>(null);
  /** Page index we reported ourselves (scroll) — don't scroll back to it. */
  const emittedRef = useRef<number | null>(null);
  const didInitialScroll = useRef(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sync from localStorage once
    setSize(readSize());
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/library/${bookId}/text`, { cache: "no-store" })
      .then(async (r) => {
        const body = (await r.json()) as TextPayload | { error: string };
        if (!r.ok) throw new Error("error" in body ? body.error : `HTTP ${r.status}`);
        if (!cancelled) setData(body as TextPayload);
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [bookId]);

  const blocks = useMemo(
    () => (data?.status === "ok" ? buildBlocks(data.pages, pageCount) : []),
    [data, pageCount],
  );

  // Scroll to the current page: on first render, and when the page is
  // changed from outside (slider, keyboard), not by our own scrolling.
  useEffect(() => {
    if (blocks.length === 0) return;
    if (didInitialScroll.current && emittedRef.current === currentIndex) return;
    const el = containerRef.current?.querySelector<HTMLElement>(
      `[data-page="${currentIndex + 1}"]`,
    );
    if (!el) return;
    didInitialScroll.current = true;
    emittedRef.current = currentIndex;
    const y = el.getBoundingClientRect().top + window.scrollY - READ_LINE + 20;
    window.scrollTo({ top: Math.max(0, y) });
  }, [blocks, currentIndex]);

  // Track which page is being read while scrolling.
  useEffect(() => {
    if (blocks.length === 0) return;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const anchors = containerRef.current?.querySelectorAll<HTMLElement>("[data-page]");
        if (!anchors?.length) return;
        let page = Number(anchors[0].dataset.page);
        for (const a of anchors) {
          if (a.getBoundingClientRect().top > READ_LINE) break;
          page = Number(a.dataset.page);
        }
        const index = page - 1;
        if (index !== emittedRef.current) {
          emittedRef.current = index;
          onPageChange(index);
        }
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
    };
  }, [blocks, onPageChange]);

  const changeSize = (delta: number) => {
    const next = SIZES[Math.min(SIZES.length - 1, Math.max(0, SIZES.indexOf(size) + delta))];
    setSize(next);
    try {
      localStorage.setItem(SIZE_KEY, String(next));
    } catch {
      // ignore
    }
  };

  if (error) {
    return <p className="py-20 text-center text-sm text-danger">{error}</p>;
  }
  if (!data) {
    return (
      <div className="flex flex-col items-center gap-3 py-24 text-sm text-muted">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-border-strong border-t-accent" />
        <span>Loading text…</span>
      </div>
    );
  }
  if (data.status === "none") {
    return (
      <div className="mx-auto flex max-w-sm flex-col items-center gap-4 py-24 text-center">
        <p className="font-medium">No text available for this book</p>
        <p className="text-sm text-muted">
          FlipHTML5 doesn’t provide a text layer for it. It can only be read as images.
        </p>
        <button type="button" onClick={onShowImages} className={button("secondary", "md")}>
          Show images
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[40rem] px-5 pb-24 pt-4">
      <div className="mb-6 flex justify-end gap-1">
        <button
          type="button"
          onClick={() => changeSize(-1)}
          disabled={size === SIZES[0]}
          className={button("ghost", "sm")}
          aria-label="Smaller text"
        >
          A−
        </button>
        <button
          type="button"
          onClick={() => changeSize(1)}
          disabled={size === SIZES[SIZES.length - 1]}
          className={button("ghost", "sm")}
          aria-label="Larger text"
        >
          A+
        </button>
      </div>
      <article
        ref={containerRef}
        className="font-reading leading-[1.75] text-fg"
        style={{ fontSize: `${size}px` }}
      >
        {blocks.map((b, i) =>
          b.kind === "img" ? (
            <figure key={`img-${b.page}`} data-page={b.page} className="my-8 flex justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={imageFor(b.page - 1)}
                alt={`Page ${b.page}`}
                loading="lazy"
                className="max-h-[80dvh] w-auto max-w-full rounded-md bg-white shadow-card"
              />
            </figure>
          ) : (
            <p key={`p-${i}`} className="mb-[0.9em]">
              {b.segments.map((s, j) => (
                <span key={j}>
                  {s.startsPage && <span data-page={s.page} aria-hidden />}
                  {j > 0 ? " " : ""}
                  {s.text}
                </span>
              ))}
            </p>
          ),
        )}
      </article>
    </div>
  );
}
