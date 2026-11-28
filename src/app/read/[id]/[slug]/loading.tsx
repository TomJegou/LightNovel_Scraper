export default function Loading() {
  return (
    <div className="flex min-h-dvh flex-col">
      <div className="sticky top-0 z-40 flex h-14 items-center gap-3 border-b border-border bg-bg/90 px-4">
        <div className="h-8 w-8 animate-pulse rounded-lg bg-surface-2" />
        <div className="flex-1 space-y-1.5">
          <div className="h-3.5 w-1/2 animate-pulse rounded bg-surface-2" />
          <div className="h-2.5 w-16 animate-pulse rounded bg-surface-2" />
        </div>
      </div>
      <div className="flex flex-1 items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-sm text-muted">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-border-strong border-t-accent" />
          <span>Loading book…</span>
        </div>
      </div>
    </div>
  );
}
