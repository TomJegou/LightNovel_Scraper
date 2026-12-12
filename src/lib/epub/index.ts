import path from "node:path";

import { parseDocument } from "htmlparser2";
import JSZip from "jszip";

import { sniffImageType, type ImageType } from "@/lib/image-type";

/**
 * EPUB → the app's page model. An EPUB has no pages, so the text is cut
 * into "virtual pages" of about PAGE_TARGET_CHARS characters, always
 * between paragraphs; each illustration is a page of its own. Reading
 * progress, the reader's page counter and the text mode then work as for
 * a FlipHTML5 book.
 *
 * The file is untrusted: sizes are counted while decompressing (never
 * taken from the ZIP headers), paths are resolved inside the archive only,
 * nothing referenced with a scheme (http:, data:, …) is followed, and the
 * markup is reduced to plain text: no HTML from the book is ever served.
 */

export const EPUB_LIMITS = {
  /** Size of the uploaded .epub file. */
  maxFileBytes: 100 * 1024 * 1024,
  maxEntries: 5000,
  /** Decompressed size of one entry. */
  maxEntryBytes: 50 * 1024 * 1024,
  /** Decompressed size of everything read from the archive. */
  maxTotalBytes: 400 * 1024 * 1024,
  maxImageBytes: 20 * 1024 * 1024,
  maxPages: 2000,
};
export type EpubLimits = typeof EPUB_LIMITS;

/** Target size of a text page, in characters. */
export const PAGE_TARGET_CHARS = 2000;

/** A problem with the file itself: shown to the user (400). */
export class EpubError extends Error {}

export type EpubImage = { data: Uint8Array; type: ImageType };

export type EpubPage =
  | { kind: "text"; paragraphs: string[]; /** Indexes of headings in `paragraphs`. */ headings: number[] }
  | ({ kind: "image" } & EpubImage);

export type TocEntry = { title: string; /** 1-based virtual page. */ page: number };

export type EpubBook = {
  title: string | null;
  author: string | null;
  pages: EpubPage[];
  toc: TocEntry[];
  cover: EpubImage | null;
};

// ---------------------------------------------------------------- DOM

/** The few node shapes htmlparser2 produces that we use. */
type DomNode = {
  type: string;
  name?: string;
  data?: string;
  attribs?: Record<string, string>;
  children?: DomNode[];
};

const localName = (n: DomNode) => (n.name ?? "").toLowerCase().replace(/^.*:/, "");

function textOf(n: DomNode): string {
  if (n.type === "text" || n.type === "cdata") return n.data ?? "";
  return (n.children ?? []).map(textOf).join("");
}

function findAll(n: DomNode, pred: (n: DomNode) => boolean, out: DomNode[] = []): DomNode[] {
  for (const c of n.children ?? []) {
    if (c.type === "tag" || c.type === "script" || c.type === "style") {
      if (pred(c)) out.push(c);
      findAll(c, pred, out);
    }
  }
  return out;
}

const byName = (name: string) => (n: DomNode) => localName(n) === name;

function parseXml(src: string): DomNode {
  return parseDocument(src, { xmlMode: true }) as unknown as DomNode;
}

function parseXhtml(src: string): DomNode {
  // Not xmlMode: real-world chapters are often not well-formed XML. But
  // XHTML self-closing tags (<p/>, <div/>) must close, or they swallow
  // their siblings.
  return parseDocument(src, { recognizeSelfClosing: true, lowerCaseTags: true }) as unknown as DomNode;
}

const clean = (s: string) => s.replace(/[\s ]+/g, " ").trim();

// ---------------------------------------------------------------- archive

class Archive {
  private readonly byName = new Map<string, JSZip.JSZipObject>();
  private readonly byLower = new Map<string, JSZip.JSZipObject>();
  private readonly limits: EpubLimits;
  private totalBytes = 0;

  // No parameter properties: tests run this file with Node's type stripping.
  constructor(zip: JSZip, limits: EpubLimits) {
    this.limits = limits;
    for (const [name, entry] of Object.entries(zip.files)) {
      if (entry.dir) continue;
      const key = name.replace(/^\/+/, "");
      this.byName.set(key, entry);
      this.byLower.set(key.toLowerCase(), entry);
    }
  }

  has(p: string): boolean {
    return this.entry(p) !== undefined;
  }

  private entry(p: string) {
    return this.byName.get(p) ?? this.byLower.get(p.toLowerCase());
  }

  /** Entry bytes, counted while inflating against the per-entry and total caps. */
  async read(p: string, maxBytes = this.limits.maxEntryBytes): Promise<Uint8Array | null> {
    const entry = this.entry(p);
    if (!entry) return null;
    const limits = this.limits;
    return new Promise<Uint8Array>((resolve, reject) => {
      const chunks: Uint8Array[] = [];
      let size = 0;
      let failed = false;
      // Inflated chunk by chunk, so the caps hold whatever the headers claim.
      const stream = entry.nodeStream("nodebuffer");
      stream
        .on("data", (chunk: Uint8Array) => {
          if (failed) return;
          size += chunk.byteLength;
          this.totalBytes += chunk.byteLength;
          if (size > maxBytes || this.totalBytes > limits.maxTotalBytes) {
            failed = true;
            stream.pause();
            reject(new EpubError("The EPUB contains a file that is too large once unpacked"));
            return;
          }
          chunks.push(chunk);
        })
        .on("error", (e: Error) => {
          if (!failed) reject(new EpubError(`Corrupt EPUB: ${e.message}`));
          failed = true;
        })
        .on("end", () => {
          if (failed) return;
          const out = new Uint8Array(size);
          let offset = 0;
          for (const c of chunks) {
            out.set(c, offset);
            offset += c.byteLength;
          }
          resolve(out);
        });
    });
  }

  async readText(p: string): Promise<string | null> {
    const bytes = await this.read(p);
    return bytes ? new TextDecoder("utf-8").decode(bytes).replace(/^﻿/, "") : null;
  }
}

/**
 * Archive path of `href`, relative to the file at `from` (an archive path).
 * Null for anything with a scheme (http:, data:, javascript:…), an absolute
 * path, or a path leaving the archive.
 */
export function resolveHref(from: string, href: string): string | null {
  const raw = href.trim().replace(/[?#].*$/, "");
  if (!raw || /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("/")) return null;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // keep as is (a literal "%" in a file name)
  }
  const joined = path.posix.normalize(path.posix.join(path.posix.dirname(from), decoded));
  if (joined === ".." || joined.startsWith("../") || joined.startsWith("/")) return null;
  return joined;
}

// ---------------------------------------------------------------- package

type ManifestItem = { id: string; href: string; path: string; type: string; properties: string };

type Package = {
  title: string | null;
  author: string | null;
  manifest: Map<string, ManifestItem>;
  spine: ManifestItem[];
  coverPath: string | null;
  navPath: string | null;
  ncxPath: string | null;
};

async function readPackage(archive: Archive): Promise<{ opfPath: string; pkg: Package }> {
  const container = await archive.readText("META-INF/container.xml");
  if (container === null) throw new EpubError("Not an EPUB (META-INF/container.xml is missing)");
  const rootfile = findAll(parseXml(container), byName("rootfile"))[0];
  const opfPath = rootfile?.attribs?.["full-path"]?.replace(/^\/+/, "");
  if (!opfPath) throw new EpubError("Not an EPUB (no package file)");
  const opfSrc = await archive.readText(opfPath);
  if (opfSrc === null) throw new EpubError("Not an EPUB (package file missing)");
  const opf = parseXml(opfSrc);

  const first = (name: string) => {
    const n = findAll(opf, byName(name))[0];
    const t = n ? clean(textOf(n)) : "";
    return t || null;
  };

  const manifest = new Map<string, ManifestItem>();
  for (const item of findAll(opf, byName("item"))) {
    const a = item.attribs ?? {};
    if (!a.id || !a.href) continue;
    const p = resolveHref(opfPath, a.href);
    if (!p) continue;
    manifest.set(a.id, {
      id: a.id,
      href: a.href,
      path: p,
      type: (a["media-type"] ?? "").toLowerCase(),
      properties: a.properties ?? "",
    });
  }

  const spineEl = findAll(opf, byName("spine"))[0];
  const spine: ManifestItem[] = [];
  for (const ref of findAll(spineEl ?? opf, byName("itemref"))) {
    const a = ref.attribs ?? {};
    if ((a.linear ?? "").toLowerCase() === "no") continue;
    const item = a.idref ? manifest.get(a.idref) : undefined;
    if (item) spine.push(item);
  }
  if (spine.length === 0) throw new EpubError("The EPUB has no readable content (empty spine)");

  const items = [...manifest.values()];
  // EPUB 3: properties="cover-image"; EPUB 2: <meta name="cover" content="<id>">.
  let cover = items.find((i) => i.properties.split(/\s+/).includes("cover-image")) ?? null;
  if (!cover) {
    const meta = findAll(opf, byName("meta")).find((m) => m.attribs?.name === "cover");
    const id = meta?.attribs?.content;
    cover = (id && manifest.get(id)) || null;
  }

  const nav = items.find((i) => i.properties.split(/\s+/).includes("nav")) ?? null;
  const ncxId = spineEl?.attribs?.toc;
  const ncx =
    (ncxId && manifest.get(ncxId)) ||
    items.find((i) => i.type === "application/x-dtbncx+xml") ||
    null;

  return {
    opfPath,
    pkg: {
      title: first("title"),
      author: first("creator"),
      manifest,
      spine,
      coverPath: cover?.path ?? null,
      navPath: nav?.path ?? null,
      ncxPath: ncx?.path ?? null,
    },
  };
}

async function readToc(archive: Archive, pkg: Package): Promise<Array<{ title: string; path: string }>> {
  const out: Array<{ title: string; path: string }> = [];
  if (pkg.navPath) {
    const src = await archive.readText(pkg.navPath);
    if (src) {
      const doc = parseXhtml(src);
      const navs = findAll(doc, byName("nav"));
      const toc =
        navs.find((n) => /\btoc\b/.test(n.attribs?.["epub:type"] ?? n.attribs?.role ?? "")) ?? navs[0];
      for (const a of toc ? findAll(toc, byName("a")) : []) {
        const p = a.attribs?.href ? resolveHref(pkg.navPath, a.attribs.href) : null;
        const title = clean(textOf(a));
        if (p && title) out.push({ title, path: p });
      }
    }
  }
  if (out.length === 0 && pkg.ncxPath) {
    const src = await archive.readText(pkg.ncxPath);
    if (src) {
      for (const point of findAll(parseXml(src), byName("navpoint"))) {
        const label = (point.children ?? []).find((c) => localName(c) === "navlabel");
        const content = (point.children ?? []).find((c) => localName(c) === "content");
        const p = content?.attribs?.src ? resolveHref(pkg.ncxPath, content.attribs.src) : null;
        const title = label ? clean(textOf(label)) : "";
        if (p && title) out.push({ title, path: p });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- chapters

type Block =
  | { kind: "p"; text: string; heading: boolean }
  | ({ kind: "img" } & EpubImage);

const SKIP = new Set(["script", "style", "head", "title", "noscript", "template", "iframe", "object", "embed", "audio", "video", "math"]);
const BLOCK = new Set([
  "p", "div", "section", "article", "aside", "header", "footer", "main", "nav",
  "blockquote", "pre", "li", "ul", "ol", "dl", "dt", "dd", "figure", "figcaption",
  "table", "tr", "hr", "body", "center",
  "h1", "h2", "h3", "h4", "h5", "h6",
]);
const HEADING = /^h[1-6]$/;

/** Paragraphs and images of one chapter, in reading order. */
async function readChapter(archive: Archive, chapterPath: string, limits: EpubLimits): Promise<Block[]> {
  const src = await archive.readText(chapterPath);
  if (src === null) return [];
  const blocks: Block[] = [];
  let buf = "";
  let heading = false;

  const flush = () => {
    // Two <br> in a row separate paragraphs in books made without <p>.
    for (const part of buf.split(/\n\s*\n/)) {
      const text = clean(part);
      if (text) blocks.push({ kind: "p", text, heading });
    }
    buf = "";
  };

  const image = async (href: string | undefined) => {
    const p = href ? resolveHref(chapterPath, href) : null;
    if (!p || !archive.has(p)) return;
    const data = await archive.read(p, limits.maxImageBytes);
    const type = data ? sniffImageType(data) : null;
    // SVG and unknown formats are skipped: only raster images are served.
    if (data && type) {
      flush();
      blocks.push({ kind: "img", data, type });
    }
  };

  const walk = async (n: DomNode): Promise<void> => {
    if (n.type === "text" || n.type === "cdata") {
      buf += n.data ?? "";
      return;
    }
    if (n.type !== "tag" && n.type !== "root") return;
    const name = localName(n);
    if (SKIP.has(name)) return;
    if (name === "br") {
      buf += "\n";
      return;
    }
    if (name === "img") return image(n.attribs?.src);
    if (name === "image") return image(n.attribs?.["xlink:href"] ?? n.attribs?.href);

    const isBlock = BLOCK.has(name);
    const isHeading = HEADING.test(name);
    if (isBlock) flush();
    const outer = heading;
    if (isHeading) heading = true;
    for (const c of n.children ?? []) await walk(c);
    if (isBlock) flush();
    heading = outer;
  };

  await walk(parseXhtml(src));
  flush();
  return blocks;
}

// ---------------------------------------------------------------- pages

type TextPageDraft = { kind: "text"; paragraphs: string[]; headings: number[]; chars: number };

/**
 * Cut chapters into pages: a new page at each chapter, a text page closed
 * once it holds `target` characters, never a heading alone at the end of a
 * page, one page per image. Returns the pages and each chapter's first page
 * index (that of the next chapter when it produced nothing).
 */
export function paginate(chapters: Block[][], target: number): { pages: EpubPage[]; chapterStart: number[] } {
  const pages: EpubPage[] = [];
  const chapterStart: number[] = [];
  let cur: TextPageDraft | null = null;

  const close = () => {
    if (cur && cur.paragraphs.length > 0) {
      pages.push({ kind: "text", paragraphs: cur.paragraphs, headings: cur.headings });
    }
    cur = null;
  };

  for (const blocks of chapters) {
    close();
    chapterStart.push(pages.length);
    for (const b of blocks) {
      if (b.kind === "img") {
        close();
        pages.push({ kind: "image", data: b.data, type: b.type });
        continue;
      }
      let carry: string | null = null;
      if (cur && cur.chars >= target) {
        // Keep a trailing heading with the text it introduces.
        const page: TextPageDraft = cur;
        const lastIndex = page.paragraphs.length - 1;
        if (!b.heading && page.headings.includes(lastIndex) && page.paragraphs.length > 1) {
          carry = page.paragraphs.pop()!;
          page.headings = page.headings.filter((h) => h !== lastIndex);
        }
        close();
      }
      if (!cur) cur = { kind: "text", paragraphs: [], headings: [], chars: 0 };
      const page: TextPageDraft = cur;
      if (carry !== null) {
        page.headings.push(page.paragraphs.length);
        page.paragraphs.push(carry);
        page.chars += carry.length;
      }
      if (b.heading) page.headings.push(page.paragraphs.length);
      page.paragraphs.push(b.text);
      page.chars += b.text.length;
    }
  }
  close();
  return { pages, chapterStart };
}

// ---------------------------------------------------------------- entry point

export async function parseEpub(data: Uint8Array, limits: EpubLimits = EPUB_LIMITS): Promise<EpubBook> {
  if (data.byteLength > limits.maxFileBytes) throw new EpubError("The EPUB file is too large");
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch {
    throw new EpubError("Not an EPUB (the file is not a valid ZIP archive)");
  }
  if (Object.keys(zip.files).length > limits.maxEntries) {
    throw new EpubError("The EPUB contains too many files");
  }
  const archive = new Archive(zip, limits);
  const { pkg } = await readPackage(archive);

  const chapters: Block[][] = [];
  for (const item of pkg.spine) {
    // Spine items are XHTML; an image straight in the spine also happens.
    if (item.type.startsWith("image/")) {
      const bytes = await archive.read(item.path, limits.maxImageBytes);
      const type = bytes ? sniffImageType(bytes) : null;
      chapters.push(bytes && type ? [{ kind: "img", data: bytes, type }] : []);
    } else {
      chapters.push(await readChapter(archive, item.path, limits));
    }
  }

  const totalChars = chapters.flat().reduce((n, b) => n + (b.kind === "p" ? b.text.length : 0), 0);
  // Very long books get bigger pages rather than going over the page cap.
  const target = Math.max(PAGE_TARGET_CHARS, Math.ceil(totalChars / (limits.maxPages * 0.8)));
  const { pages, chapterStart } = paginate(chapters, target);
  if (pages.length === 0) throw new EpubError("The EPUB has no text or images to read");
  if (pages.length > limits.maxPages) throw new EpubError("The EPUB has too many pages");

  // Table of contents: chapter files → their first virtual page.
  const startByPath = new Map<string, number>();
  pkg.spine.forEach((item, i) => {
    const key = item.path.toLowerCase();
    if (!startByPath.has(key)) startByPath.set(key, Math.min(chapterStart[i], pages.length - 1));
  });
  const toc: TocEntry[] = [];
  for (const entry of await readToc(archive, pkg)) {
    const start = startByPath.get(entry.path.toLowerCase());
    if (start !== undefined) toc.push({ title: entry.title.slice(0, 200), page: start + 1 });
  }

  let cover: EpubImage | null = null;
  if (pkg.coverPath) {
    const bytes = await archive.read(pkg.coverPath, limits.maxImageBytes);
    const type = bytes ? sniffImageType(bytes) : null;
    if (bytes && type) cover = { data: bytes, type };
  }
  if (!cover) {
    const firstImage = pages.find((p) => p.kind === "image");
    if (firstImage && firstImage.kind === "image") cover = { data: firstImage.data, type: firstImage.type };
  }

  return {
    title: pkg.title?.slice(0, 200) ?? null,
    author: pkg.author?.slice(0, 200) ?? null,
    pages,
    toc,
    cover,
  };
}
