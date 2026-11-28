import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { fingerprintFromPages } from "@/lib/dedupe";
import { cleanPageText, parseSearchText } from "@/lib/fliphtml5/text";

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

  it("is stable across spacing, case and watermark differences", () => {
    const reupload = pages.map(
      (p, i) => `${p.toUpperCase().replace(/ /g, "  ")}    Page ${i} Other uploader | https://other.test/`,
    );
    assert.equal(fingerprintFromPages(reupload), fingerprintFromPages(pages));
  });

  it("differs for a different book", () => {
    const other = pages.map((p) => p.replace("novel", "manga"));
    assert.notEqual(fingerprintFromPages(other), fingerprintFromPages(pages));
  });

  it("gives none for books with too little text", () => {
    assert.equal(fingerprintFromPages(["", "Credits", ""]), null);
  });
});
