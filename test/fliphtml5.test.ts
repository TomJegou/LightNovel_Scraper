import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  BookUrlError,
  buildPages,
  normalizeBookUrl,
  type BookConfig,
  type RawPage,
} from "@/lib/fliphtml5";

type Fixture = { source: string; bookConfig: BookConfig; rawPages: RawPage[] };
const fixture = (name: string): Fixture =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")) as Fixture;

const BASE = "https://online.fliphtml5.com/eogmc/laiw/";

describe("normalizeBookUrl", () => {
  const accepted: Array<[string, string]> = [
    ["https://online.fliphtml5.com/eogmc/laiw/", BASE],
    ["https://online.fliphtml5.com/eogmc/laiw", BASE],
    ["https://online.fliphtml5.com/eogmc/laiw/#p=197", BASE],
    ["https://online.fliphtml5.com/eogmc/laiw/?1776439280#p=1", BASE],
    ["https://online.fliphtml5.com/eogmc/laiw/index.html", BASE],
    ["https://online.fliphtml5.com/eogmc/laiw/files/large/abc.webp", BASE],
    ["http://online.fliphtml5.com/eogmc/laiw/", BASE],
    ["online.fliphtml5.com/eogmc/laiw/", BASE],
    ["  https://online.fliphtml5.com/eogmc/laiw/  ", BASE],
    ["https://fliphtml5.com/eogmc/laiw/", BASE],
    ["https://fliphtml5.com/eogmc/laiw/The-Eminence-in-Shadow-Vol-4/", BASE],
    ["https://www.fliphtml5.com/eogmc/laiw/", BASE],
    ["fliphtml5.com/eogmc/laiw", BASE],
    ["HTTPS://ONLINE.FLIPHTML5.COM/eogmc/laiw/", BASE],
    ["https://static.fliphtml5.com/eogmc/laiw/", BASE],
  ];
  for (const [input, expected] of accepted) {
    it(`accepts ${input.trim()}`, () => {
      const { baseUrl, bookId } = normalizeBookUrl(input);
      assert.equal(baseUrl, expected);
      assert.equal(bookId, "eogmc/laiw");
    });
  }

  const refused: Array<[string, RegExp]> = [
    ["https://example.com/eogmc/laiw/", /Not a FlipHTML5 link/],
    ["https://fliphtml5.com.evil.test/eogmc/laiw/", /Not a FlipHTML5 link/],
    ["ftp://online.fliphtml5.com/eogmc/laiw/", /Not a FlipHTML5 link/],
    ["https://online.fliphtml5.com/eogmc/", /does not look like a FlipHTML5 book/],
    ["https://fliphtml5.com/bookcase/abcde/", /bookcase/],
    ["https://fliphtml5.com/explore/manga/", /bookcase/],
    ["https://online.fliphtml5.com/eog mc/laiw/", /unexpected characters/],
    ["not a url at all", /not a valid URL|Not a FlipHTML5 link/],
  ];
  for (const [input, error] of refused) {
    it(`refuses ${input}`, () => {
      // BookUrlError: the API answers 400 with this message.
      assert.throws(
        () => normalizeBookUrl(input),
        (e: unknown) => e instanceof BookUrlError && error.test(e.message),
      );
    });
  }
});

describe("buildPages on real books", () => {
  it("Vol. 4: full ./files/… paths", () => {
    const f = fixture("eminence-vol4.json");
    const { pages, warnings } = buildPages(f.rawPages, f.bookConfig, f.source);
    assert.deepEqual(warnings, []);
    assert.equal(pages[0].pageNumber, "0001");
    assert.equal(pages[0].index, 0);
    assert.match(pages[0].largeUrl, /^https:\/\/online\.fliphtml5\.com\/eogmc\/laiw\/files\/large\/[0-9a-f]{32}\.webp$/);
    assert.match(pages[0].thumbUrl, /^https:\/\/online\.fliphtml5\.com\/eogmc\/laiw\/files\/thumb\/[0-9a-f]{32}\.webp$/);
  });

  it("Vol. 5: bare large names and double-escaped thumbnail paths", () => {
    const f = fixture("eminence-vol5-escaped.json");
    const { pages, warnings } = buildPages(f.rawPages, f.bookConfig, f.source);
    assert.deepEqual(warnings, []);
    for (const p of pages) {
      assert.doesNotMatch(p.thumbUrl, /\/\/files|files\/\/|\\/, p.thumbUrl);
      assert.match(p.thumbUrl, /^https:\/\/online\.fliphtml5\.com\/eogmc\/szvx\/files\/thumb\/[0-9a-f]{32}\.webp$/);
      assert.match(p.largeUrl, /^https:\/\/online\.fliphtml5\.com\/eogmc\/szvx\/files\/large\/[0-9a-f]{32}\.webp$/);
    }
  });
});

describe("buildPages edge cases", () => {
  const config: BookConfig = {
    largePath: "files/large/",
    normalPath: ["files/large/", "files/large/"],
    thumbPath: "files/thumb/",
  };

  it("keeps an SVG text overlay (n[1])", () => {
    const { pages } = buildPages([{ n: ["a.webp", "a.svg"], t: "ta.webp" }], config, BASE);
    assert.equal(pages[0].overlayUrl, `${BASE}files/large/a.svg`);
  });

  it("pads labels to the page count", () => {
    const raw = Array.from({ length: 12345 }, (_, i) => ({ n: [`p${i}.webp`] }));
    const { pages } = buildPages(raw, config, BASE);
    assert.equal(pages[0].pageNumber, "00001");
    assert.equal(pages.at(-1)!.pageNumber, "12345");
  });

  it("uses the large image as thumbnail when there is none", () => {
    const { pages, warnings } = buildPages([{ n: ["a.webp"] }], config, BASE);
    assert.equal(pages[0].thumbUrl, `${BASE}files/large/a.webp`);
    assert.deepEqual(warnings, []);
  });

  it("uses the thumbnail when the large image is missing, without renumbering", () => {
    const { pages, warnings } = buildPages(
      [{ n: ["a.webp"] }, { n: [], t: "tb.webp" }, { n: ["c.webp"] }],
      config,
      BASE,
    );
    assert.equal(pages.length, 3);
    assert.equal(pages[1].pageNumber, "0002");
    assert.equal(pages[1].largeUrl, `${BASE}files/thumb/tb.webp`);
    assert.equal(pages[2].pageNumber, "0003");
    assert.equal(warnings.length, 1);
  });

  it("drops an overlay on a foreign host but keeps the page", () => {
    const { pages, warnings } = buildPages(
      [{ n: ["a.webp", "https://evil.test/x.svg"] }],
      config,
      BASE,
    );
    assert.equal(pages[0].overlayUrl, undefined);
    assert.equal(pages[0].largeUrl, `${BASE}files/large/a.webp`);
    assert.equal(warnings.length, 1);
  });

  it("falls back to the large image when the thumbnail is on a foreign host", () => {
    const { pages } = buildPages([{ n: ["a.webp"], t: "https://evil.test/t.webp" }], config, BASE);
    assert.equal(pages[0].thumbUrl, `${BASE}files/large/a.webp`);
  });

  it("never resolves outside the allowlist (SSRF)", () => {
    assert.throws(
      () => buildPages([{ n: ["https://169.254.169.254/latest.webp"] }], config, BASE),
      /no usable image/,
    );
  });

  it("fails only when a page has no usable image at all", () => {
    assert.throws(() => buildPages([{ n: ["a.webp"] }, { n: [] }], config, BASE), /Page 2 has no usable image/);
  });

  it("reads legacy string paths (no normalPath, thumbPath as an array)", () => {
    const { pages } = buildPages(
      [{ n: ["a.webp"], t: "ta.webp" }],
      { largePath: "files/large", thumbPath: ["files/thumb/"] },
      BASE,
    );
    assert.equal(pages[0].largeUrl, `${BASE}files/large/a.webp`);
    assert.equal(pages[0].thumbUrl, `${BASE}files/thumb/ta.webp`);
  });

  it("treats a null page entry as a page without image", () => {
    assert.throws(
      () => buildPages([{ n: ["a.webp"] }, null as unknown as RawPage], config, BASE),
      /Page 2 has no usable image/,
    );
  });
});
