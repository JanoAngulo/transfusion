import assert from "node:assert/strict";
import { test } from "node:test";
import { Files, inlineCss, needsLocalModules, resolvePath } from "./collect.ts";

test("addresses are found from the page or from the chosen folder", () => {
  assert.equal(resolvePath("", "img/a.png"), "img/a.png");
  assert.equal(resolvePath("shop/css", "../img/a.png?v=2#x"), "shop/img/a.png");
  assert.equal(resolvePath("shop", "/img/my%20photo.png"), "img/my photo.png");
  assert.equal(resolvePath("shop", "./100%.png"), "shop/100%.png");
});

test("other addresses are not local files", () => {
  for (const address of ["https://a.com/x.png", "//a.com/x.png", "data:image/png;base64,AA", "#icon", "", "mailto:a@b.c"]) {
    assert.equal(resolvePath("", address), null, address);
  }
});

const files = (all: Record<string, string>) => new Files(Object.entries(all).map(([path, text]) => ({ path, file: new Blob([text]) })));

test("a file is found with other capitals, and a missing one is named once", async () => {
  const f = files({ "IMG/A.PNG": "x" });
  assert.equal(await f.dataUrl("img/a.png"), "data:image/png;base64,eA==");
  assert.equal(await f.dataUrl("img/b.png"), null);
  assert.equal(await f.dataUrl("img/b.png"), null);
  assert.deepEqual(f.missing, ["img/b.png"]);
});

test("styles bring their pictures and other styles with them", async () => {
  const f = files({ "css/base.css": "b{background:url('../img/a.svg')}", "img/a.svg": "<svg/>" });
  const css = await inlineCss('@import "base.css" screen;\na{background:url(../img/a.svg)} c{background:url(https://a.com/x.png)}', "css", f);
  const picture = 'url("data:image/svg+xml;base64,PHN2Zy8+")';
  assert.equal(css, `@media screen{b{background:${picture}}}\na{background:${picture}} c{background:url(https://a.com/x.png)}`);
  assert.deepEqual(f.missing, []);
});

test("styles that import each other do not run forever", async () => {
  const f = files({ "a.css": '@import url("b.css");a{}', "b.css": '@import "a.css";b{}' });
  assert.match(await inlineCss('@import "a.css";', "", f), /b\{\}a\{\}/);
});

test("modules with local imports are recognised", () => {
  assert.equal(needsLocalModules('import { a } from "./a.js"'), true);
  assert.equal(needsLocalModules('import"/x.js"'), true);
  assert.equal(needsLocalModules('import a from "https://esm.sh/a"; const x = "important"'), false);
});

test("styles of other websites stay first, or the browser ignores them", async () => {
  const f = files({ "a.css": "a{}" });
  assert.equal(await inlineCss('@import "a.css";@import url(https://x.com/css2?family=A:wght@400;700);b{}', "", f), "@import url(https://x.com/css2?family=A:wght@400;700);a{}b{}");
});

test("layers, conditions and names with spaces work in imports", async () => {
  const f = files({ "my file.css": "a{}" });
  assert.equal(await inlineCss('@import url("my file.css") layer(base) supports(display: grid) print;', "", f), "@media print{@supports (display: grid){@layer base{a{}}}}");
  assert.equal(await inlineCss("@import 'my file.css' layer;", "", f), "@layer{a{}}");
  assert.deepEqual(f.missing, []);
});
