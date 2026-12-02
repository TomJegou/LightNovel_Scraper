import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { BookUrlError } from "@/lib/fliphtml5";
import { parseId, readBookUrl, readJsonObject, upstreamErrorResponse } from "@/lib/http";
import { UpstreamHttpError } from "@/lib/security";

describe("parseId", () => {
  test("accepts positive INTEGER ids", () => {
    assert.equal(parseId("1"), 1);
    assert.equal(parseId("999999999"), 999999999);
  });

  test("rejects zero, signs, junk and values past INTEGER", () => {
    for (const raw of [null, undefined, "", "0", "-1", "1.5", "abc", "1e3", "9999999999"]) {
      assert.equal(parseId(raw), null, String(raw));
    }
  });
});

describe("readJsonObject", () => {
  const req = (body: string) => new Request("http://x/", { method: "POST", body });

  test("returns the parsed object", async () => {
    assert.deepEqual(await readJsonObject(req('{"a":1}')), { a: 1 });
  });

  test("answers 400 for invalid JSON and non-object bodies", async () => {
    for (const body of ["{", "null", "5", '"x"', "[1]"]) {
      const res = await readJsonObject(req(body));
      assert.ok(res instanceof Response, body);
      assert.equal(res.status, 400, body);
    }
  });
});

describe("readBookUrl", () => {
  test("keeps a non-empty string of at most 1024 characters", () => {
    assert.equal(readBookUrl({ url: "https://online.fliphtml5.com/a/b/" }), "https://online.fliphtml5.com/a/b/");
    assert.equal(readBookUrl({ url: "" }), null);
    assert.equal(readBookUrl({ url: 5 }), null);
    assert.equal(readBookUrl({ url: "x".repeat(1025) }), null);
    assert.equal(readBookUrl({}), null);
  });
});

describe("upstreamErrorResponse", () => {
  test("maps FlipHTML5 failures to 400 / 404 / 502", async () => {
    const bad = upstreamErrorResponse(new BookUrlError("Not a book"), "x");
    assert.equal(bad.status, 400);
    assert.deepEqual(await bad.json(), { error: "Not a book" });
    assert.equal(upstreamErrorResponse(new UpstreamHttpError(404), "x").status, 404);
    assert.equal(upstreamErrorResponse(new UpstreamHttpError(503), "x").status, 502);
    assert.equal(upstreamErrorResponse(new Error("boom"), "x").status, 502);
  });
});
