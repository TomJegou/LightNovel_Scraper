/**
 * Page text from FlipHTML5's search index (`files/search/search_config.js`,
 * path given by bookConfig.searchTextJS). It declares
 *   var textForPages = ["", "page 2 text", ...];
 * with one entry per page — the text layer of the source PDF, so no OCR.
 *
 * Two layouts seen in the wild:
 *   - wrapped lines joined by 2 spaces, paragraphs separated by 4+ spaces;
 *   - wrapped lines separated by CRLF.
 */

/** Extract the `textForPages` array without evaluating remote code. */
export function parseSearchText(src: string): string[] | null {
  const marker = src.indexOf("textForPages");
  if (marker === -1) return null;
  const start = src.indexOf("[", marker);
  if (start === -1) return null;

  // Find the matching `]`, skipping string contents.
  let depth = 0;
  let inString = false;
  let end = -1;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "[") depth++;
    else if (c === "]" && --depth === 0) {
      end = i;
      break;
    }
  }
  if (end === -1) return null;

  try {
    const arr = JSON.parse(src.slice(start, end + 1)) as unknown;
    if (!Array.isArray(arr)) return null;
    return arr.map((v) => (typeof v === "string" ? v : ""));
  } catch {
    return null;
  }
}

/**
 * Page footer added by the uploader, always at the very end of a page's
 * text, in several forms seen in the wild:
 *   "Page 8  Goldenagato | mp4directs.com"
 *   "7 Goldenagato | mp4directs.com"
 *   "Page 9 Goldenagato | https://mp4directs.com"
 *   "Page|11  Goldenagato| https://mp4directs.com"
 *   "Page 108Goldenagato | mp4directs.com"
 * The uploader is a single token: a wider match could start at an earlier
 * number of the real text ("…100 points. Page 8 …") and eat it.
 */
const PAGE_FOOTER =
  /(?:^|\s)(?:page\s*\|?\s*)?\d{1,4}\s*[^\s|\d][^\s|]{1,39}\s*\|\s*(?:https?:\/\/)?[\w-]+(?:\.[\w-]+)+\S*\s*$/i;

/** Remove the uploader's page footer, if any (only the matched span). */
export function stripPageFooter(raw: string): string {
  return PAGE_FOOTER.test(raw) ? raw.replace(PAGE_FOOTER, "").trimEnd() : raw;
}

/** Uploader watermarks / page furniture to drop, e.g. "Page 110 Foo | https://…". */
const NOISE_LINE = [
  /^page\s+\d+\b.*\|\s*https?:\/\/\S+$/i,
  /^https?:\/\/\S+$/i,
  // A line that is only "<uploader> | <domain>" (a footer cut from its number).
  /^[^\s|]{2,40}\s*\|\s*(?:https?:\/\/)?[\w-]+(?:\.[\w-]+)+\S*$/i,
  /^\d{1,4}$/, // bare page numbers
  /^page\s*\|?\s*\d{1,4}$/i, // "Page 231": illustration pages only carry their number
];

function isNoise(line: string): boolean {
  return NOISE_LINE.some((re) => re.test(line));
}

const tidy = (s: string) => s.replace(/[ \t ]+/g, " ").trim();

function paragraphsFromSpaces(raw: string): string[] {
  return raw
    .split(/ {4,}/)
    .map(tidy)
    .filter((p) => p.length > 0 && !isNoise(p));
}

function paragraphsFromLines(raw: string): string[] {
  const lines = raw
    .split(/\r?\n/)
    .map(tidy)
    .filter((l) => l.length > 0 && !isNoise(l));
  if (lines.length === 0) return [];

  // A wrapped line fills the column; a noticeably shorter line ends its
  // paragraph. Reference width = a high percentile of line lengths.
  const sorted = lines.map((l) => l.length).sort((a, b) => a - b);
  const width = sorted[Math.floor(sorted.length * 0.9)] ?? sorted[sorted.length - 1];
  // No full-width line (table of contents, credits…): keep lines as they are.
  if (width < 60) return lines;

  const out: string[] = [];
  let current = "";
  for (const line of lines) {
    // Dialogue opening after a finished sentence starts a new paragraph.
    if (current && /^[“"‘]/.test(line) && /[.!?…”"’]$/.test(current)) {
      out.push(current);
      current = "";
    }
    current = current ? `${current} ${line}` : line;
    const short = line.length < width * 0.8;
    const endsSentence = /[.!?…”"’)\]]$/.test(line);
    // Very short line without final punctuation: a heading ("Chapter 1: …").
    const heading = line.length < width * 0.6 && !endsSentence;
    if ((short && endsSentence) || heading) {
      out.push(current);
      current = "";
    }
  }
  if (current) out.push(current);
  return out;
}

/** Turn one page's raw text into paragraphs. */
export function cleanPageText(raw: string): string[] {
  if (!raw || !raw.trim()) return [];
  // Footer first, on the raw text: in the space layout its inner spaces
  // would otherwise split it into "Page 8" + "Goldenagato | …" paragraphs,
  // and in the CRLF layout it would be glued into a paragraph that
  // continues on the next page.
  const text = stripPageFooter(raw.replace(/^﻿/, ""));
  const paragraphs = /\r?\n/.test(text) ? paragraphsFromLines(text) : paragraphsFromSpaces(text);
  // A page that is only noise (e.g. a watermark) counts as empty.
  return paragraphs;
}

/**
 * True when `next` (first paragraph of a page) continues `prev` (last
 * paragraph of the previous page), i.e. the page break split a paragraph.
 */
export function continuesParagraph(prev: string, next: string): boolean {
  if (!prev || !next) return false;
  if (/[.!?…”"’)\]]$/.test(prev)) {
    // Sentence ended; still a continuation if next starts lowercase.
    return /^[a-z]/.test(next);
  }
  return !/^[“"‘'—-]/.test(next);
}
