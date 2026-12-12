import assert from "node:assert/strict";
import { describe, it } from "node:test";

import JSZip from "jszip";

import { decodeEpubPage, encodeEpubPage } from "@/lib/book-text";
import {
  EPUB_LIMITS,
  EpubError,
  paginate,
  parseEpub,
  resolveHref,
  type EpubLimits,
} from "@/lib/epub";
import { sniffImageType } from "@/lib/image-type";

// Synthetic EPUBs only: no real book content in the repository.

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

const xhtml = (body: string) =>
  `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>t</title><style>p{}</style></head><body>${body}</body></html>`;

type Item = { id: string; href: string; type: string; properties?: string };

async function makeEpub({
  items,
  spine,
  files,
  meta = "",
  spineAttrs = "",
  title = "Synthetic Book",
}: {
  items: Item[];
  spine: Array<string | { idref: string; linear: "no" }>;
  files: Record<string, string | Uint8Array>;
  meta?: string;
  spineAttrs?: string;
  title?: string;
}): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip");
  zip.file(
    "META-INF/container.xml",
    `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
  );
  const manifest = items
    .map((i) => `<item id="${i.id}" href="${i.href}" media-type="${i.type}"${i.properties ? ` properties="${i.properties}"` : ""}/>`)
    .join("");
  const refs = spine
    .map((s) => (typeof s === "string" ? `<itemref idref="${s}"/>` : `<itemref idref="${s.idref}" linear="${s.linear}"/>`))
    .join("");
  zip.file(
    "OEBPS/content.opf",
    `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title><dc:creator>Some Author</dc:creator>${meta}</metadata><manifest>${manifest}</manifest><spine${spineAttrs}>${refs}</spine></package>`,
  );
  for (const [p, data] of Object.entries(files)) zip.file(p, data);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

const text = (page: { kind: string; paragraphs?: string[] }) => (page.kind === "text" ? page.paragraphs! : null);

describe("parseEpub — EPUB 3", () => {
  it("reads metadata, chapters, headings, images, nav table of contents and cover", async () => {
    const data = await makeEpub({
      items: [
        { id: "nav", href: "nav.xhtml", type: "application/xhtml+xml", properties: "nav" },
        { id: "c1", href: "Text/ch1.xhtml", type: "application/xhtml+xml" },
        { id: "c2", href: "Text/ch2.xhtml", type: "application/xhtml+xml" },
        { id: "cov", href: "Images/cover.jpg", type: "image/jpeg", properties: "cover-image" },
        { id: "fig", href: "Images/fig.png", type: "image/png" },
      ],
      spine: ["c1", "c2"],
      files: {
        "OEBPS/nav.xhtml": xhtml(
          `<nav epub:type="toc"><ol><li><a href="Text/ch1.xhtml">Prologue</a></li><li><a href="Text/ch2.xhtml#s1">Chapter 1</a></li></ol></nav>`,
        ),
        "OEBPS/Text/ch1.xhtml": xhtml(
          `<h1>Prologue</h1><p>First   paragraph,\n  with spaces.</p><script>evil()</script><p>Second <em>one</em>.</p>`,
        ),
        "OEBPS/Text/ch2.xhtml": xhtml(`<h2>Chapter 1</h2><p>Text before.</p><img src="../Images/fig.png" alt=""/><p>Text after.</p>`),
        "OEBPS/Images/cover.jpg": JPEG,
        "OEBPS/Images/fig.png": PNG,
      },
    });
    const book = await parseEpub(data);
    assert.equal(book.title, "Synthetic Book");
    assert.equal(book.author, "Some Author");
    assert.deepEqual(
      book.pages.map((p) => p.kind),
      ["text", "text", "image", "text"],
    );
    const p1 = book.pages[0];
    assert.ok(p1.kind === "text");
    assert.deepEqual(p1.paragraphs, ["Prologue", "First paragraph, with spaces.", "Second one."]);
    assert.deepEqual(p1.headings, [0]);
    assert.ok(!JSON.stringify(book.pages).includes("evil"));
    const img = book.pages[2];
    assert.ok(img.kind === "image" && img.type === "image/png");
    assert.deepEqual(book.toc, [
      { title: "Prologue", page: 1 },
      { title: "Chapter 1", page: 2 },
    ]);
    assert.equal(book.cover?.type, "image/jpeg");
  });
});

describe("parseEpub — EPUB 2 and real-world markup", () => {
  it("uses the NCX, meta cover, %-encoded hrefs, <svg><image>, <p/> and <br><br>", async () => {
    const data = await makeEpub({
      items: [
        { id: "ncx", href: "toc.ncx", type: "application/x-dtbncx+xml" },
        { id: "cover-page", href: "Text/Cover Page.xhtml", type: "application/xhtml+xml" },
        { id: "ch", href: "Text/Chapter%201.xhtml", type: "application/xhtml+xml" },
        { id: "notes", href: "Text/notes.xhtml", type: "application/xhtml+xml" },
        { id: "cover-img", href: "Images/c.png", type: "image/png" },
      ],
      spine: ["cover-page", "ch", { idref: "notes", linear: "no" }],
      spineAttrs: ' toc="ncx"',
      meta: '<meta name="cover" content="cover-img"/>',
      files: {
        "OEBPS/toc.ncx": `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap><navPoint id="n1"><navLabel><text>Chapter One</text></navLabel><content src="Text/Chapter%201.xhtml"/></navPoint></navMap></ncx>`,
        "OEBPS/Text/Cover Page.xhtml": xhtml(
          `<div><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="../Images/c.png"/></svg></div>`,
        ),
        "OEBPS/Text/Chapter 1.xhtml": xhtml(`<p/><p>Line one<br/>still one.<br/><br/>New paragraph.</p><div/>After an empty div.`),
        "OEBPS/Text/notes.xhtml": xhtml(`<p>Out of the reading order.</p>`),
        "OEBPS/Images/c.png": PNG,
      },
    });
    const book = await parseEpub(data);
    assert.deepEqual(book.pages.map((p) => p.kind), ["image", "text"]);
    assert.deepEqual(text(book.pages[1]), ["Line one still one.", "New paragraph.", "After an empty div."]);
    assert.ok(!JSON.stringify(book.pages).includes("Out of the reading order"));
    assert.deepEqual(book.toc, [{ title: "Chapter One", page: 2 }]);
    assert.equal(book.cover?.type, "image/png");
  });
});

describe("parseEpub — untrusted content", () => {
  it("never leaves the archive nor follows URLs, and skips SVG and unknown images", async () => {
    const data = await makeEpub({
      items: [{ id: "c", href: "Text/c.xhtml", type: "application/xhtml+xml" }],
      spine: ["c"],
      files: {
        "OEBPS/Text/c.xhtml": xhtml(
          `<p>Kept.</p><img src="../../../etc/passwd"/><img src="https://example.test/x.jpg"/><img src="data:image/png;base64,AAAA"/><img src="../Images/x.svg"/><img src="../Images/bad.jpg"/><p>Also kept.</p>`,
        ),
        "OEBPS/Images/x.svg": SVG,
        "OEBPS/Images/bad.jpg": new TextEncoder().encode("<html>not an image</html>"),
      },
    });
    const book = await parseEpub(data);
    assert.deepEqual(book.pages.map((p) => p.kind), ["text"]);
    assert.deepEqual(text(book.pages[0]), ["Kept.", "Also kept."]);
  });

  it("drops spine items whose href leaves the archive", async () => {
    const data = await makeEpub({
      items: [
        { id: "evil", href: "../../outside.xhtml", type: "application/xhtml+xml" },
        { id: "c", href: "c.xhtml", type: "application/xhtml+xml" },
      ],
      spine: ["evil", "c"],
      files: { "OEBPS/c.xhtml": xhtml("<p>Inside.</p>"), "outside.xhtml": xhtml("<p>Outside.</p>") },
    });
    const book = await parseEpub(data);
    assert.deepEqual(text(book.pages[0]), ["Inside."]);
    assert.equal(book.pages.length, 1);
  });

  it("caps the unpacked size while inflating, whatever the ZIP headers say", async () => {
    const data = await makeEpub({
      items: [{ id: "c", href: "c.xhtml", type: "application/xhtml+xml" }],
      spine: ["c"],
      files: { "OEBPS/c.xhtml": xhtml(`<p>${"a".repeat(200_000)}</p>`) },
    });
    // Compresses to a few hundred bytes: only counting while inflating catches it.
    assert.ok(data.byteLength < 5000);
    const limits: EpubLimits = { ...EPUB_LIMITS, maxEntryBytes: 50_000 };
    await assert.rejects(parseEpub(data, limits), EpubError);
    await assert.rejects(parseEpub(data, { ...EPUB_LIMITS, maxTotalBytes: 50_000 }), EpubError);
  });

  it("refuses too many entries, non-ZIP data and ZIPs that are not EPUBs", async () => {
    const data = await makeEpub({
      items: [{ id: "c", href: "c.xhtml", type: "application/xhtml+xml" }],
      spine: ["c"],
      files: { "OEBPS/c.xhtml": xhtml("<p>x</p>") },
    });
    await assert.rejects(parseEpub(data, { ...EPUB_LIMITS, maxEntries: 2 }), /too many files/);
    await assert.rejects(parseEpub(new TextEncoder().encode("hello")), /not a valid ZIP/);
    const zip = new JSZip();
    zip.file("readme.txt", "hi");
    await assert.rejects(parseEpub(await zip.generateAsync({ type: "uint8array" })), /container\.xml/);
    await assert.rejects(parseEpub(data, { ...EPUB_LIMITS, maxFileBytes: 10 }), /too large/);
  });

  it("refuses a book with nothing to read", async () => {
    const data = await makeEpub({
      items: [{ id: "c", href: "c.xhtml", type: "application/xhtml+xml" }],
      spine: ["c"],
      files: { "OEBPS/c.xhtml": xhtml("<p>   </p><div></div>") },
    });
    await assert.rejects(parseEpub(data), /no text or images/);
  });
});

describe("paginate", () => {
  const p = (t: string, heading = false) => ({ kind: "p" as const, text: t, heading });

  it("cuts text pages near the target, between paragraphs, and starts each chapter on a new page", () => {
    const ten = "x".repeat(10);
    const { pages, chapterStart } = paginate(
      [[p(ten), p(ten), p(ten), p(ten), p(ten)], [], [p("next chapter")]],
      25,
    );
    assert.deepEqual(pages.map(text), [[ten, ten, ten], [ten, ten], ["next chapter"]]);
    // The empty chapter points at the next produced page.
    assert.deepEqual(chapterStart, [0, 2, 2]);
  });

  it("never leaves a heading alone at the end of a page", () => {
    const { pages } = paginate([[p("x".repeat(20)), p("x".repeat(10)), p("Title", true), p("body")]], 25);
    assert.deepEqual(pages.map(text), [["x".repeat(20), "x".repeat(10)], ["Title", "body"]]);
    const second = pages[1];
    assert.ok(second.kind === "text");
    assert.deepEqual(second.headings, [0]);
  });

  it("puts each image on its own page and never makes empty pages", () => {
    const img = { kind: "img" as const, data: PNG, type: "image/png" as const };
    const { pages } = paginate([[img, p("a"), img, img]], 2000);
    assert.deepEqual(pages.map((x) => x.kind), ["image", "text", "image", "image"]);
    assert.ok(pages.every((x) => x.kind === "image" || x.paragraphs.length > 0));
  });
});

describe("helpers", () => {
  it("resolveHref stays inside the archive", () => {
    assert.equal(resolveHref("OEBPS/Text/a.xhtml", "../Images/b%20c.png#x"), "OEBPS/Images/b c.png");
    assert.equal(resolveHref("OEBPS/content.opf", "Text/a.xhtml"), "OEBPS/Text/a.xhtml");
    assert.equal(resolveHref("OEBPS/a.xhtml", "../../x"), null);
    assert.equal(resolveHref("OEBPS/a.xhtml", "/etc/passwd"), null);
    assert.equal(resolveHref("OEBPS/a.xhtml", "javascript:alert(1)"), null);
    assert.equal(resolveHref("OEBPS/a.xhtml", "HTTPS://example.test/a"), null);
  });

  it("sniffImageType recognises raster images only", () => {
    assert.equal(sniffImageType(PNG), "image/png");
    assert.equal(sniffImageType(JPEG), "image/jpeg");
    assert.equal(sniffImageType(new TextEncoder().encode("GIF89a....")), "image/gif");
    assert.equal(sniffImageType(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ")), "image/webp");
    assert.equal(sniffImageType(SVG), null);
    assert.equal(sniffImageType(new Uint8Array()), null);
  });

  it("stores EPUB pages as JSON and reads bad data as an empty page", () => {
    const page = { paragraphs: ["Title", "Body."], headings: [0] };
    assert.deepEqual(decodeEpubPage(encodeEpubPage(page)), page);
    assert.deepEqual(decodeEpubPage(""), { paragraphs: [], headings: [] });
    assert.deepEqual(decodeEpubPage("not json"), { paragraphs: [], headings: [] });
    assert.deepEqual(decodeEpubPage('{"p":["a",3],"h":[0,5,-1]}'), { paragraphs: ["a"], headings: [0] });
  });
});
