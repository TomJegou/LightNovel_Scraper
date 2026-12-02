import { cn } from "@/lib/utils";

/** Loading indicator (decorative: pair it with visible text or a labelled control). */
export function Spinner({ size = "md", className }: { size?: "sm" | "md"; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block animate-spin rounded-full border-2 border-border-strong border-t-primary",
        size === "sm" ? "h-4 w-4" : "h-8 w-8",
        className,
      )}
    />
  );
}
