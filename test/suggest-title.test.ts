import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { suggestTitle, volumeOf } from "@/lib/suggest-title";

const year2 = [
  "Classroom of the Elite: Year 2 Vol. 1",
  "Classroom of the Elite: Year 2 Vol. 2",
  "Classroom of the Elite: Year 2 Vol. 4.5",
];

describe("volumeOf", () => {
  for (const [title, vol] of [
    ["Classroom of the Elite Vol. 10", "10"],
    ["Classroom of the Elite Year 2 Volume 1", "1"],
    ["Classroom of the Elite Year 1, Vol.11.5", "11.5"],
    ["The Eminence in Shadow, Vol 3", "3"],
    ["Classroom of the Elite (Light Novel) Vol. 1 by Syougo Kinugasa [Kinugasa, Syougo] (z-lib.org)", "1"],
  ] as const) {
    it(`finds ${vol} in "${title}"`, () => assert.equal(volumeOf(title), vol));
  }
  it("returns null without a volume", () => {
    assert.equal(volumeOf("Volcano Diaries"), null);
    assert.equal(volumeOf("A Standalone Novel"), null);
  });
});

describe("suggestTitle", () => {
  it("puts the volume into the folder's format", () => {
    const book = { title: "Classroom of the Elite Year 2 Volume 7 (z-lib.org)", originalTitle: "Classroom of the Elite Year 2 Volume 7 (z-lib.org)" };
    assert.equal(suggestTitle(book, year2), "Classroom of the Elite: Year 2 Vol. 7");
  });

  it("keeps .5 volumes and other separators", () => {
    const book = { title: "The Eminence in Shadow Volume 6.5", originalTitle: "The Eminence in Shadow Volume 6.5" };
    const siblings = ["The Eminence in Shadow, Vol. 1", "The Eminence in Shadow, Vol. 2"];
    assert.equal(suggestTitle(book, siblings), "The Eminence in Shadow, Vol. 6.5");
  });

  it("reads the volume from the original title when the current one has none", () => {
    const book = { title: "My favourite", originalTitle: "Classroom of the Elite Year 2 Vol 8" };
    assert.equal(suggestTitle(book, year2), "Classroom of the Elite: Year 2 Vol. 8");
  });

  it("uses the most common format of the folder", () => {
    const siblings = [...year2, "Classroom of the Elite Year 2 Volume 3"];
    const book = { title: "CotE Y2 Vol 9", originalTitle: "Classroom of the Elite Year 2 Vol 9" };
    assert.equal(suggestTitle(book, siblings), "Classroom of the Elite: Year 2 Vol. 9");
  });

  it("suggests nothing for another series in the same folder", () => {
    const book = { title: "The Eminence in Shadow, Vol. 7", originalTitle: "The Eminence in Shadow, Vol. 7" };
    assert.equal(suggestTitle(book, year2), null);
  });

  it("suggests nothing without a volume, without usable siblings, or when already right", () => {
    assert.equal(suggestTitle({ title: "A Standalone Novel", originalTitle: "A Standalone Novel" }, year2), null);
    assert.equal(
      suggestTitle({ title: "Classroom of the Elite Year 2 Vol. 5", originalTitle: null }, ["Some book", "Another one"]),
      null,
    );
    assert.equal(
      suggestTitle({ title: "Classroom of the Elite: Year 2 Vol. 2", originalTitle: "Classroom of the Elite Year 2 Volume 2" }, year2),
      null,
    );
  });
});
