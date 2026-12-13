/**
 * Title suggestion for the Rename dialog: a book's volume number put into
 * the title format its folder already uses, so the A–Z sort keeps volumes
 * in order. E.g. a new "Classroom of the Elite Year 2 Volume 7 (z-lib.org)"
 * in a folder of "Classroom of the Elite: Year 2 Vol. N" becomes
 * "Classroom of the Elite: Year 2 Vol. 7". Pure: no DOM, no fetch.
 */

/** "Vol. 7", "Vol 7", "Volume 7", "Vol.11.5" → the number as written. */
const VOLUME = /\b(?:vol(?:ume)?)\b\.?\s*(\d+(?:\.\d+)?)/i;

/** Volume number found in a title, e.g. "4.5", or null. */
export function volumeOf(title: string): string | null {
  return VOLUME.exec(title)?.[1] ?? null;
}

/** What comes before the volume, e.g. "Classroom of the Elite: Year 2 ". */
function prefixOf(title: string): string | null {
  const m = VOLUME.exec(title);
  if (!m) return null;
  const prefix = title.slice(0, m.index);
  return prefix.trim().length > 0 ? prefix : null;
}

/** Words that name the series (not "year", "vol", numbers or tiny words). */
function seriesWords(text: string): string[] {
  return (text.toLowerCase().normalize("NFKD").match(/\p{L}{3,}/gu) ?? []).filter(
    (w) => w !== "year" && w !== "vol" && w !== "volume" && w !== "the" && w !== "light" && w !== "novel",
  );
}

/**
 * Suggested title for `book`, from the titles of the other books of its
 * folder (as the user sees them). Null when there is nothing to suggest:
 * no volume number, no sibling in a "<prefix>Vol. N" format, a sibling
 * format that names another series, or the book already has that title.
 */
export function suggestTitle(
  book: { title: string; originalTitle: string | null },
  siblings: string[],
): string | null {
  const volume = volumeOf(book.originalTitle ?? "") ?? volumeOf(book.title);
  if (volume === null) return null;

  // Most common prefix among the siblings (first seen wins a tie).
  const counts = new Map<string, number>();
  for (const s of siblings) {
    const p = prefixOf(s);
    if (p !== null) counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  let prefix: string | null = null;
  let best = 0;
  for (const [p, n] of counts) {
    if (n > best) {
      prefix = p;
      best = n;
    }
  }
  if (prefix === null) return null;

  // Same series: most of the prefix's words appear in the book's titles.
  const words = seriesWords(prefix);
  const own = new Set(seriesWords(`${book.originalTitle ?? ""} ${book.title}`));
  if (words.length === 0 || words.filter((w) => own.has(w)).length / words.length < 0.6) {
    return null;
  }

  const suggestion = `${prefix}Vol. ${volume}`.replace(/\s+/g, " ").trim();
  return suggestion === book.title.trim() ? null : suggestion;
}
