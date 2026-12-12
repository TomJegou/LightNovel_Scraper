"use client";

import { BookUpIcon, CheckIcon, CircleAlertIcon } from "lucide-react";
import Link from "next/link";
import { useCallback, useRef, useState } from "react";

import { ProgressBar } from "@/components/ProgressBar";
import { Button } from "@/components/ui/button";
import { apiFetch, errorText, readerHref } from "@/lib/api-client";
import { cn } from "@/lib/utils";

/** Same cap as the server (EPUB_LIMITS.maxFileBytes): refused before sending. */
const MAX_BYTES = 100 * 1024 * 1024;

type UploadResult = { id: number; slug: string; title: string | null; created: boolean };

type Item = {
  key: number;
  name: string;
  /** 0–100 while sending. */
  progress: number;
  state: "queued" | "sending" | "importing" | "done" | "error";
  result?: UploadResult;
  error?: string;
};

/**
 * Send one file to POST /api/upload as the raw body (not multipart), with
 * progress. XMLHttpRequest because fetch() has no upload progress.
 */
function sendFile(file: File, onProgress: (pct: number) => void): Promise<UploadResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/upload");
    xhr.setRequestHeader("content-type", "application/epub+zip");
    xhr.setRequestHeader("x-file-name", encodeURIComponent(file.name));
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onerror = () => reject(new Error("Network error"));
    xhr.onload = () => {
      if (xhr.status === 401) {
        window.location.replace("/login");
        reject(new Error("Signed out"));
        return;
      }
      let body: unknown;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        body = undefined;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(body as UploadResult);
      } else {
        const message = (body as { error?: unknown } | undefined)?.error;
        reject(new Error(typeof message === "string" ? message : `HTTP ${xhr.status}`));
      }
    };
    xhr.send(file);
  });
}

/**
 * Drop zone + file picker for EPUB files (the picker is what works on a
 * phone). Files are sent one after the other; a book added from inside a
 * folder goes into that folder, as with a pasted link.
 */
export function UploadZone({
  folderId,
  onUploaded,
}: {
  folderId: number | null;
  onUploaded: () => void;
}) {
  const [items, setItems] = useState<Item[]>([]);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const nextKey = useRef(0);
  const queue = useRef<Promise<void>>(Promise.resolve());

  const update = (key: number, patch: Partial<Item>) =>
    setItems((list) => list.map((it) => (it.key === key ? { ...it, ...patch } : it)));

  const add = useCallback(
    (files: File[]) => {
      for (const file of files) {
        const key = nextKey.current++;
        const problem = !/\.epub$/i.test(file.name)
          ? "Not an .epub file"
          : file.size > MAX_BYTES
            ? `Larger than ${MAX_BYTES / 1024 / 1024} MB`
            : null;
        setItems((list) => [
          ...list,
          { key, name: file.name, progress: 0, state: problem ? "error" : "queued", error: problem ?? undefined },
        ]);
        if (problem) continue;
        // One upload at a time: they are large and imported in memory.
        queue.current = queue.current.then(async () => {
          update(key, { state: "sending" });
          try {
            const result = await sendFile(file, (progress) =>
              update(key, { progress, state: progress >= 100 ? "importing" : "sending" }),
            );
            if (folderId !== null) {
              await apiFetch(`/api/library/${result.id}`, { method: "PATCH", body: { folderId } }).catch(() => {});
            }
            update(key, { state: "done", progress: 100, result });
            onUploaded();
          } catch (e) {
            update(key, { state: "error", error: errorText(e) });
          }
        });
      }
    },
    [folderId, onUploaded],
  );

  const busy = items.some((i) => i.state === "queued" || i.state === "sending" || i.state === "importing");

  return (
    <div className="space-y-2">
      <div
        onDragOver={(e) => {
          // Only files: cards dragged within the library are not uploads.
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setOver(false);
          add([...e.dataTransfer.files]);
        }}
        className={cn(
          "flex flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-5 text-center transition-colors sm:flex-row sm:text-left",
          over ? "border-primary bg-accent" : "border-border-strong",
        )}
      >
        <BookUpIcon className="size-6 shrink-0 text-subtle" aria-hidden />
        <p className="flex-1 text-sm text-muted-foreground">
          {/* No drag & drop on phones: there only the button makes sense. */}
          <span className="hidden sm:inline">Drop EPUB files here</span>
          <span className="sm:hidden">Add EPUB files</span>
          <span className="block text-xs text-subtle">Up to {MAX_BYTES / 1024 / 1024} MB each</span>
        </p>
        <Button variant="outline" size="lg" onClick={() => input.current?.click()}>
          Choose files
        </Button>
        <input
          ref={input}
          type="file"
          accept=".epub,application/epub+zip"
          multiple
          hidden
          onChange={(e) => {
            add([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
      </div>

      {items.length > 0 && (
        <ul className="space-y-1.5" aria-live="polite">
          {items.map((it) => (
            <li key={it.key} className="flex items-center gap-3 rounded-lg bg-card px-3 py-2 text-sm shadow-card">
              {it.state === "done" ? (
                <CheckIcon className="size-4 shrink-0 text-primary" aria-hidden />
              ) : it.state === "error" ? (
                <CircleAlertIcon className="size-4 shrink-0 text-destructive" aria-hidden />
              ) : (
                <BookUpIcon className="size-4 shrink-0 text-subtle" aria-hidden />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate">
                  {it.state === "done" && it.result ? (
                    <Link href={readerHref(it.result.id, it.result.slug)} className="font-medium hover:underline">
                      {it.result.title ?? it.name}
                    </Link>
                  ) : (
                    it.name
                  )}
                </p>
                {it.state === "sending" || it.state === "queued" ? (
                  <ProgressBar value={it.progress} className="mt-1 max-w-xs" />
                ) : (
                  <p className={cn("text-xs", it.state === "error" ? "text-destructive" : "text-subtle")}>
                    {it.state === "importing"
                      ? "Importing…"
                      : it.state === "error"
                        ? it.error
                        : it.result?.created
                          ? "Added to the library"
                          : "Already in the library"}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {!busy && items.length > 0 && (
        <Button variant="ghost" size="sm" onClick={() => setItems([])}>
          Clear list
        </Button>
      )}
    </div>
  );
}
