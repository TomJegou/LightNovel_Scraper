/**
 * Label of page `index` (0-based) in a book of `count` pages: "0001"…,
 * at least 4 digits, as FlipHTML5 pages are numbered. Disk cache file
 * names and /api/library-cache use it.
 */
export function pageLabel(index: number, count: number): string {
  return String(index + 1).padStart(Math.max(4, String(count).length), "0");
}

/** "3 h ago", "2 mo ago"… */
export function formatRelative(ms: number): string {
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
