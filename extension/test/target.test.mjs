// Run with: node --test extension/test/*.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

// target.js is a plain browser script, so load it the way a page would.
const source = readFileSync(new URL("../target.js", import.meta.url), "utf8");
const tipUrl = runInNewContext(`${source}; tipUrl`, { URLSearchParams });

test("pull requests and issues link to the tip page", () => {
  const pull = "https://app.test/tip?owner=octo-org&repo=hello.js&type=pull&number=12";
  assert.equal(tipUrl("https://app.test", "/octo-org/hello.js/pull/12"), pull);
  assert.equal(tipUrl("https://app.test", "/octo-org/hello.js/pull/12/files"), pull);
  assert.equal(
    tipUrl("https://app.test", "/octo-org/hello.js/issues/7"),
    "https://app.test/tip?owner=octo-org&repo=hello.js&type=issue&number=7",
  );
});

test("other pages have no tip link", () => {
  for (const path of [
    "/", "/octo-org/hello", "/octo-org/hello/pulls", "/octo-org/hello/issues",
    "/octo-org/hello/issues/new", "/octo-org/hello/pull/12abc", "/octo-org/hello/tree/main/pull/12",
  ]) {
    assert.equal(tipUrl("https://app.test", path), null, path);
  }
});
