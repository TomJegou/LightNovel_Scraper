import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { fingerprintFromPages } from "@/lib/dedupe";
import {
  cleanPageText,
  continuesParagraph,
  parseSearchText,
  stripPageFooter,
} from "@/lib/fliphtml5/text";

// Short snippets of real pages (prod books), footers as uploaded.
const LINE = "x".repeat(70); // a full-width wrapped line (CRLF layout)

describe("page footers", () => {
  const footers = [
    "Page 8  Goldenagato | mp4directs.com",
    "Page 7       Goldenagato | mp4directs.com",
    "7 Goldenagato | mp4directs.com",
    "Page 9 Goldenagato | https://mp4directs.com",
    "Page|11  Goldenagato| https://mp4directs.com",
    "Page 108Goldenagato | mp4directs.com",
  ];

  for (const footer of footers) {
    it(`removes "${footer}" (space layout)`, () => {
      const raw = `“I’m quite fine, thank you.”           She simply opened her bento.    ${footer}`;
      const out = cleanPageText(raw);
      assert.deepEqual(out, ["“I’m quite fine, thank you.”", "She simply opened her bento."]);
    });

    it(`removes "${footer}" (CRLF layout)`, () => {
      const raw = `${LINE}\r\nOther people are calling each other\r\n${footer.replace(/ {2,}/g, " ")}`;
      const out = cleanPageText(raw);
      assert.equal(out.join(" ").includes("Goldenagato"), false, out.join(" | "));
      assert.ok(out.join(" ").endsWith("calling each other"));
    });
  }

  it("keeps the real text a footer is glued to", () => {
    assert.equal(
      stripPageFooter("2nd Place: 5000 private points. 1 class point.    11 Goldenagato | mp4directs.com"),
      "2nd Place: 5000 private points. 1 class point.",
    );
    assert.equal(
      stripPageFooter("it would still just be another  5 wins to me.    Page 390  Goldenagato | mp4directs.com"),
      "it would still just be another  5 wins to me.",
    );
  });

  it("does not start at an earlier number of the text", () => {
    const raw = "a total of 100 points for the class. Page 8 Goldenagato | mp4directs.com";
    assert.equal(stripPageFooter(raw), "a total of 100 points for the class.");
  });

  it("keeps a credits line without the footer shape", () => {
    const credits = "Translated by botman https://thetlg.wordpress.com/ EPUB & PDF - GOLDENAGATO https://jnovels.com";
    assert.equal(stripPageFooter(credits), credits);
  });

  it("leaves pages without footer alone", () => {
    const raw = "ISBNs: 978-1-9753-5905-8 (hardcover)\r\n978-1-9753-5906-5 (ebook)\r\nE3-20200708-JV-NF-ORI";
    assert.equal(stripPageFooter(raw), raw);
  });

  it("drops a page that is only a cut footer", () => {
    assert.deepEqual(cleanPageText("gato | mp4directs.com"), []);
  });

  it("treats an illustration page carrying only its number as empty", () => {
    assert.deepEqual(cleanPageText("Page 231 "), []);
  });

  it("lets a paragraph continue on the next page (book 7, p. 21 → 22)", () => {
    const p21 = cleanPageText(
      `${LINE}\r\nWe’ve known each other for a while now. Other people are calling each other\r\nPage 9 Goldenagato | https://mp4directs.com`,
    );
    const p22 = cleanPageText(`by their first names. Isn’t it time we did, too?”\r\n“…”`);
    assert.ok(continuesParagraph(p21.at(-1)!, p22[0]));
  });
});

describe("parseSearchText", () => {
  it("extracts textForPages without evaluating code", () => {
    const src = 'var a=1;var textForPages = ["", "Hello \\"world\\"", "A [bracket] page"];alert(1)';
    assert.deepEqual(parseSearchText(src), ["", 'Hello "world"', "A [bracket] page"]);
  });

  it("returns null when there is no index", () => {
    assert.equal(parseSearchText("var other = [1,2];"), null);
  });
});

describe("cleanPageText", () => {
  it("splits the space-separated layout and drops watermarks / page numbers", () => {
    const raw =
      "First paragraph  wrapped line.    Second paragraph.    12    Page 110 Foo | https://example.test/x";
    assert.deepEqual(cleanPageText(raw), ["First paragraph wrapped line.", "Second paragraph."]);
  });

  it("rebuilds paragraphs from the CRLF layout", () => {
    const line = "x".repeat(70);
    const raw = `${line}\r\n${line}\r\nend of paragraph.\r\n${line}\r\nlast.`;
    const out = cleanPageText(raw);
    assert.equal(out.length, 2);
    assert.ok(out[0].endsWith("end of paragraph."));
  });
});

describe("fingerprintFromPages", () => {
  const pages = Array.from({ length: 30 }, (_, i) => `Chapter ${i}.    ${"Some text of the novel. ".repeat(10)}`);

  it("is stable across spacing, case and footer differences", () => {
    // Real footer shape (no scheme): the one the first cleaning missed.
    const upload1 = pages.map((p, i) => `${p}    Page ${i + 1}  Goldenagato | mp4directs.com`);
    const upload2 = pages.map(
      (p, i) => `${p.toUpperCase().replace(/ /g, "  ")}    ${i + 1} OtherUploader | https://other.test/`,
    );
    assert.equal(fingerprintFromPages(upload1), fingerprintFromPages(pages));
    assert.equal(fingerprintFromPages(upload2), fingerprintFromPages(pages));
  });

  it("is versioned", () => {
    assert.match(fingerprintFromPages(pages) ?? "", /^v2:[0-9a-f]{64}$/);
  });

  it("differs for a different book", () => {
    const other = pages.map((p) => p.replace("novel", "manga"));
    assert.notEqual(fingerprintFromPages(other), fingerprintFromPages(pages));
  });

  it("gives none for books with too little text", () => {
    assert.equal(fingerprintFromPages(["", "Credits", ""]), null);
  });
});
