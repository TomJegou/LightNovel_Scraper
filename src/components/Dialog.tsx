"use client";

import { useEffect, useRef, type ReactNode } from "react";

import { button, cn } from "./ui";

/**
 * Modal built on the native <dialog> (focus trap, Esc and backdrop for free).
 * The body is a form: Enter submits, `onSubmit` may return an error string.
 */
export function Dialog({
  title,
  submitLabel,
  danger,
  busy,
  error,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  submitLabel: string;
  danger?: boolean;
  busy?: boolean;
  error?: string | null;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  // No close() on cleanup: it would fire "close" → onClose (and, with the
  // dev double-run of effects, shut the dialog right after opening it).
  // Unmounting removes the element, which closes it silently.
  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => {
        // Click on the backdrop (outside the panel) closes.
        if (e.target === ref.current) onClose();
      }}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-2xl border border-border bg-surface p-0 text-fg shadow-card backdrop:bg-black/50 backdrop:backdrop-blur-sm"
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) onSubmit();
        }}
        className="space-y-4 p-5"
      >
        <h2 className="text-base font-semibold">{title}</h2>
        {children}
        {error && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className={button("secondary", "md")}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className={cn(
              button("primary", "md"),
              danger && "bg-danger hover:bg-danger/90",
            )}
          >
            {submitLabel}
          </button>
        </div>
      </form>
    </dialog>
  );
}
