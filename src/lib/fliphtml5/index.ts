import {
  ALLOWED_UPSTREAM_HOSTS,
  fetchUpstream,
  isAllowedUpstream,
  LIMITS,
  UpstreamHttpError,
} from "@/lib/security";
import { deString } from "./decoder";
import { parseSearchText } from "./text";

export type FlipPage = {
  index: number;
  pageNumber: string;
  largeUrl: string;
  thumbUrl: string;
  /**
   * Optional SVG overlay rendered on top of `largeUrl` by the FlipHTML5
   * player (typically the text layer for text-heavy books whose webp
   * contains only the illustration). We cache it alongside the webp and
   * let the browser stack them in the reader so the embedded `@font-face`
   * rules in the SVG are honored.
   */
  overlayUrl?: string;
};

export type FlipBook = {
  baseUrl: string;
  bookId: string;
  title: string | null;
  slug: string;
  totalPageCount: number;
  pages: FlipPage[];
  /** Absolute URL of the search-text index (page text), if declared. */
  /** Search index (page text); null when the book has none we may fetch. */
  searchTextUrl?: string | null;
};

/**
 * Convert a human title into a filesystem-safe kebab-case slug.
 * Falls back to the provided fallback (bookId) if the title yields nothing.
 */
export function slugify(title: string | null | undefined, fallback: string): string {
  const source = (title ?? "").normalize("NFKD");
  const cleaned = source
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  if (cleaned.length > 0) return cleaned;
  return fallback.replace(/[^a-z0-9_-]/gi, "_");
}

const TITLE_RE = /<title[^>]*>([\s\S]*?)<\/title>/i;

function decodeHtmlEntities(s: string): string {
  // `&amp;` goes last so "&amp;lt;" stays "&lt;" (no double decoding).
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, "&");
}

/**
 * Title from the book's HTML page; null when the page has none.
 * Throws when the page cannot be fetched (e.g. the book does not exist).
 */
export async function fetchBookTitle(baseUrl: string): Promise<string | null> {
  const { body } = await fetchUpstream(baseUrl, { maxBytes: LIMITS.configMaxBytes });
  const m = new TextDecoder("utf-8").decode(body).match(TITLE_RE);
  if (!m) return null;
  const raw = decodeHtmlEntities(m[1]).replace(/\s+/g, " ").trim();
  return raw.length > 0 ? raw.slice(0, 200) : null;
}

export type RawPage = {
  n?: string[];
  t?: string;
};

type HtmlConfig = {
  bookConfig?: string;
  fliphtml5_pages?: string | RawPage[];
  [key: string]: unknown;
};

export type BookConfig = {
  totalPageCount?: number | string;
  largePath?: string | string[];
  normalPath?: string | string[];
  thumbPath?: string | string[];
  searchTextJS?: string;
  [key: string]: unknown;
};

/**
 * Pick the directory that matches the layout of `n`:
 * - `n` with one entry  → the first (and only) dir applies.
 * - `n` with several entries ([webp, svg, …]) → the i-th dir.
 * Falls back to the generic "large" dir if `normalPath` is missing/misshapen.
 */
function pickPathFor(
  index: number,
  normalPath: string | string[] | undefined,
  largePath: string | string[] | undefined,
): string | null {
  if (Array.isArray(normalPath)) {
    const candidate = normalPath[index] ?? normalPath[0];
    if (typeof candidate === "string" && candidate.length > 0) return candidate;
  } else if (typeof normalPath === "string" && normalPath.length > 0) {
    return normalPath;
  }
  if (Array.isArray(largePath)) {
    const candidate = largePath[0];
    if (typeof candidate === "string" && candidate.length > 0) return candidate;
  } else if (typeof largePath === "string" && largePath.length > 0) {
    return largePath;
  }
  return null;
}

function pickThumbPath(thumbPath: string | string[] | undefined): string | null {
  if (typeof thumbPath === "string" && thumbPath.length > 0) return thumbPath;
  if (Array.isArray(thumbPath)) {
    const candidate = thumbPath[0];
    if (typeof candidate === "string" && candidate.length > 0) return candidate;
  }
  return null;
}

/** Host serving the book player and its files. */
const READER_HOST = "online.fliphtml5.com";

/**
 * Hosts whose /<owner>/<book>/ links are only rewritten to READER_HOST,
 * never fetched (fliphtml5.com answers bots with 403 anyway).
 */
const BOOK_PAGE_HOSTS = new Set<string>(["fliphtml5.com", "www.fliphtml5.com"]);

/** fliphtml5.com sections whose first path segment is not a book owner. */
const RESERVED_FIRST_SEGMENTS = new Set<string>([
  "bookcase",
  "explore",
  "search",
  "category",
  "categories",
  "tags",
  "tag",
  "blog",
  "help",
  "pricing",
  "templates",
  "features",
  "login",
  "signup",
  "user",
  "homepage",
]);

/** The pasted link is not a FlipHTML5 book; the message is meant for the user. */
export class BookUrlError extends Error {}

/**
 * Normalize a FlipHTML5 book URL into the canonical base
 * https://online.fliphtml5.com/<owner>/<book>/. Accepts, among others:
 *   https://online.fliphtml5.com/eogmc/laiw/
 *   https://online.fliphtml5.com/eogmc/laiw/?1776439280#p=1
 *   https://online.fliphtml5.com/eogmc/laiw/index.html
 *   http://online.fliphtml5.com/eogmc/laiw
 *   online.fliphtml5.com/eogmc/laiw            (no scheme)
 *   https://fliphtml5.com/eogmc/laiw/           (book page)
 *   https://fliphtml5.com/eogmc/laiw/Some-Title/
 *   https://www.fliphtml5.com/eogmc/laiw/
 */
export function normalizeBookUrl(input: string): { baseUrl: string; bookId: string } {
  const trimmed = input.trim();
  // A pasted link without scheme ("online.fliphtml5.com/…", "fliphtml5.com/…").
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let u: URL;
  try {
    u = new URL(withScheme);
  } catch {
    throw new BookUrlError("This is not a valid URL.");
  }

  const host = u.hostname.toLowerCase();
  if (
    (u.protocol !== "https:" && u.protocol !== "http:") ||
    !(BOOK_PAGE_HOSTS.has(host) || ALLOWED_UPSTREAM_HOSTS.has(host))
  ) {
    throw new BookUrlError(`Not a FlipHTML5 link (host: ${u.hostname}).`);
  }

  const segments = u.pathname.split("/").filter(Boolean);
  if (segments.length < 2) {
    throw new BookUrlError(
      "URL does not look like a FlipHTML5 book (expected /<owner>/<book>/...).",
    );
  }
  const [owner, book] = segments;
  if (RESERVED_FIRST_SEGMENTS.has(owner.toLowerCase())) {
    throw new BookUrlError(
      "This is a FlipHTML5 bookcase or site page, not a book: open the book and copy its link.",
    );
  }
  if (!/^[a-z0-9_-]{1,64}$/i.test(owner) || !/^[a-z0-9_-]{1,64}$/i.test(book)) {
    throw new BookUrlError("URL contains unexpected characters in owner/book segments.");
  }
  // Whatever the pasted form (http, www., the fliphtml5.com book page with
  // its title slug, static.…), the reader lives on online.fliphtml5.com.
  // Nothing is fetched from the pasted host itself.
  const baseUrl = `https://${READER_HOST}/${owner}/${book}/`;
  return { baseUrl, bookId: `${owner}/${book}` };
}

/**
 * Resolves a FlipHTML5 asset path against a base URL.
 * - If `rel` already looks like a path (contains "/"), we resolve it directly
 *   against `baseUrl` (stripping an optional "./" prefix).
 * - Otherwise `rel` is a bare filename and we prepend `fallbackDir`
 *   (e.g. "files/large/") from bookConfig.
 */
function resolveAsset(
  rel: string,
  baseUrl: string,
  fallbackDir: string | null,
): string {
  // Some books double-escape their paths (".\/files\/thumb\/<hash>.webp").
  // The URL parser reads each "\" as "/", giving "files//thumb//…", which
  // the CDN answers with 404: drop the escaping backslashes first.
  const clean = rel.replace(/\\\//g, "/").replace(/^\.\//, "");
  const hasPath = clean.includes("/");
  const relative = hasPath
    ? clean
    : `${(fallbackDir ?? "").replace(/\\\//g, "/").replace(/^\.\//, "").replace(/\/?$/, "/")}${clean}`;
  const resolved = new URL(relative, baseUrl).toString();
  if (!isAllowedUpstream(resolved)) {
    throw new Error("Decrypted payload referenced a disallowed host");
  }
  return resolved;
}

function extractHtmlConfig(src: string): HtmlConfig {
  const start = src.indexOf("{");
  const end = src.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("config.js does not expose an htmlConfig object");
  }
  try {
    return JSON.parse(src.slice(start, end + 1)) as HtmlConfig;
  } catch (e) {
    throw new Error(`Failed to parse htmlConfig JSON: ${(e as Error).message}`);
  }
}

function parseTrailingJson<T>(text: string, closer: "}" | "]"): T | null {
  const end = text.lastIndexOf(closer);
  if (end === -1) return null;
  try {
    return JSON.parse(text.slice(0, end + 1)) as T;
  } catch {
    return null;
  }
}

/** Resolve, or null (with a warning) if the path is unusable. */
function tryResolve(
  rel: string | null,
  baseUrl: string,
  dir: string | null,
  what: string,
  warnings: string[],
): string | null {
  if (!rel) return null;
  try {
    return resolveAsset(rel, baseUrl, dir);
  } catch (e) {
    warnings.push(`${what}: ${(e as Error).message} (${rel.slice(0, 80)})`);
    return null;
  }
}

/**
 * Turn the decrypted page list into absolute URLs. Tolerant per page so one
 * odd entry does not lose the whole book (page numbering must stay intact:
 * the reader, progress and text mode all count on index = page - 1):
 *   - large image missing or unusable → the thumbnail is used instead;
 *   - thumbnail missing or unusable → the large image is used;
 *   - SVG overlay unusable → dropped (the page still has its image).
 * Only a page with no usable image at all fails the book.
 */
export function buildPages(
  rawPages: RawPage[],
  bookConfig: BookConfig,
  baseUrl: string,
): { pages: FlipPage[]; warnings: string[] } {
  const warnings: string[] = [];
  const thumbDir = pickThumbPath(bookConfig.thumbPath);
  const largeDir = pickPathFor(0, bookConfig.normalPath, bookConfig.largePath);
  const overlayDir = pickPathFor(1, bookConfig.normalPath, bookConfig.largePath);
  const pad = Math.max(4, String(rawPages.length).length);

  const pages = rawPages.map((p, i): FlipPage => {
    const label = String(i + 1).padStart(pad, "0");
    // `n` can be a single-element array (legacy format) or a multi-element
    // array where each entry corresponds to a different asset kind:
    //   n[0] = webp (background illustration) — always renderable
    //   n[1] = svg (text layer) — optional overlay composed client-side by
    //          the official player, stacked on the webp by our reader.
    const nArr = Array.isArray(p?.n) ? p.n : [];
    const firstImage = typeof nArr[0] === "string" && nArr[0].length > 0 ? nArr[0] : null;
    const overlay =
      typeof nArr[1] === "string" && /\.svg(?:[?#]|$)/i.test(nArr[1]) ? nArr[1] : null;
    const t = typeof p?.t === "string" && p.t.length > 0 ? p.t : null;

    const large = tryResolve(firstImage, baseUrl, largeDir, `page ${label} large`, warnings);
    const thumb = tryResolve(t, baseUrl, thumbDir, `page ${label} thumb`, warnings);
    if (!firstImage) warnings.push(`page ${label}: no large image, using the thumbnail`);
    if (!large && !thumb) {
      throw new Error(`Page ${i + 1} has no usable image`);
    }
    const page: FlipPage = {
      index: i,
      pageNumber: label,
      largeUrl: (large ?? thumb)!,
      thumbUrl: (thumb ?? large)!,
    };
    const overlayUrl = tryResolve(overlay, baseUrl, overlayDir, `page ${label} overlay`, warnings);
    if (overlayUrl) page.overlayUrl = overlayUrl;
    return page;
  });
  return { pages, warnings };
}

/** `javascript/config.js` of a book, with its `bookConfig` decrypted. */
async function fetchConfig(
  baseUrl: string,
): Promise<{ htmlConfig: HtmlConfig; bookConfig: BookConfig }> {
  const configUrl = new URL("javascript/config.js", baseUrl).toString();
  let body: Uint8Array;
  try {
    ({ body } = await fetchUpstream(configUrl, { maxBytes: LIMITS.configMaxBytes }));
  } catch (e) {
    // Keep the HTTP status (404 = no such book) for the caller.
    if (e instanceof UpstreamHttpError) throw e;
    throw new Error(`Failed to fetch config.js: ${e instanceof Error ? e.message : e}`);
  }
  const htmlConfig = extractHtmlConfig(new TextDecoder("utf-8").decode(body));

  let bookConfig: BookConfig = {};
  if (typeof htmlConfig.bookConfig === "string" && htmlConfig.bookConfig.length > 0) {
    const decoded = await deString(htmlConfig.bookConfig);
    bookConfig = parseTrailingJson<BookConfig>(decoded, "}") ?? {};
  }
  return { htmlConfig, bookConfig };
}

/**
 * Search-index URL announced by the book's config (it is not always at the
 * default path). Null when the book has none we may fetch.
 */
export async function fetchSearchTextUrl(baseUrl: string): Promise<string | null> {
  const { bookConfig } = await fetchConfig(baseUrl);
  return searchTextUrlFor(baseUrl, bookConfig.searchTextJS);
}

/**
 * Fetches and decrypts the book metadata, returning the ordered list of pages.
 */
export async function fetchBookPages(inputUrl: string): Promise<FlipBook> {
  const { baseUrl, bookId } = normalizeBookUrl(inputUrl);

  const [{ htmlConfig, bookConfig }, title] = await Promise.all([
    fetchConfig(baseUrl),
    // The title is cosmetic: a scan still works without it.
    fetchBookTitle(baseUrl).catch(() => null),
  ]);

  let rawPages: RawPage[] | null = null;
  const fp = htmlConfig.fliphtml5_pages;
  if (typeof fp === "string" && fp.length > 0) {
    const decodedPages = await deString(fp);
    rawPages = parseTrailingJson<RawPage[]>(decodedPages, "]");
    if (!rawPages) {
      throw new Error("Decrypted pages payload is malformed");
    }
  } else if (Array.isArray(fp)) {
    rawPages = fp;
  } else {
    throw new Error("fliphtml5_pages not found in config.js");
  }

  if (rawPages.length === 0) {
    throw new Error("No pages found for this book");
  }
  if (rawPages.length > LIMITS.maxPages) {
    throw new Error(
      `Book has ${rawPages.length} pages, which exceeds the ${LIMITS.maxPages} page limit`,
    );
  }

  const totalPageCount =
    Number(bookConfig.totalPageCount ?? 0) || rawPages.length;
  const { pages, warnings } = buildPages(rawPages, bookConfig, baseUrl);
  if (warnings.length > 0) {
    console.warn(`fliphtml5 ${bookId}: ${warnings.length} page asset(s) fixed up`);
    for (const w of warnings.slice(0, 5)) console.warn("  ", w);
  }

  const slug = slugify(title, bookId);

  const searchTextUrl = searchTextUrlFor(baseUrl, bookConfig.searchTextJS);

  return { baseUrl, bookId, title, slug, totalPageCount, pages, searchTextUrl };
}

const DEFAULT_SEARCH_TEXT_JS = "files/search/search_config.js";

export function searchTextUrlFor(baseUrl: string, rel?: unknown): string | null {
  const path = typeof rel === "string" && rel.length > 0 ? rel : DEFAULT_SEARCH_TEXT_JS;
  try {
    const url = new URL(path.replace(/^\.\//, ""), baseUrl).toString();
    return isAllowedUpstream(url) ? url : null;
  } catch {
    return null;
  }
}

/**
 * Raw page text from the book's search index, one entry per page.
 * Returns null when the book has no (usable) search index; throws on
 * transient failures (network, 5xx) so the caller can retry later.
 */
export async function fetchSearchText(url: string): Promise<string[] | null> {
  if (!isAllowedUpstream(url)) return null;
  let body: Uint8Array;
  try {
    ({ body } = await fetchUpstream(url, { maxBytes: LIMITS.searchTextMaxBytes }));
  } catch (e) {
    if (e instanceof UpstreamHttpError && e.status >= 400 && e.status < 500) return null;
    throw e;
  }
  const pages = parseSearchText(new TextDecoder("utf-8").decode(body));
  if (!pages || pages.length === 0 || pages.length > LIMITS.maxPages) return null;
  return pages.some((p) => p.trim().length > 0) ? pages : null;
}
