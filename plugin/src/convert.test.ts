import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { convert } from "./convert.ts";

const wasm = readFileSync("converter.wasm");
const saved = (path: string) => readFileSync(`../testdata/${path}.json`, "utf8");

for (const name of ["landing", "form", "cards", "modern"]) {
  test(`${name}: Blood in WebAssembly gives the saved layers`, async () => {
    const capture = saved(`captures/${name}`);
    const layers = await convert(capture, wasm);
    assert.deepEqual(layers.images, JSON.parse(capture).images);
    assert.deepEqual({ ...layers, images: [] }, JSON.parse(saved(`layers/${name}`)));
  });
}

test("a damaged capture is an error in plain words", async () => {
  await assert.rejects(convert('{"version": 1}', wasm), /could not be read/);
});

test("a page with too many nested elements says so", async () => {
  const page = JSON.parse(saved("captures/form"));
  let root = page.root;
  for (let i = 0; i < 70; i += 1) root = { ...page.root, children: [root] };
  await assert.rejects(convert(JSON.stringify({ ...page, root }), wasm), /inside each other/);
});
