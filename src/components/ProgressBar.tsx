import { cn } from "@/lib/utils";

/** Thin reading-progress bar; `value` in percent. Size and track colour via `className`. */
export function ProgressBar({ value, className }: { value: number; className?: string }) {
  return (
    <div aria-hidden className={cn("h-1 w-full overflow-hidden bg-border", className)}>
      <div
        className="h-full bg-primary transition-[width] duration-200"
        style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
      />
    </div>
  );
}
