import assert from "node:assert/strict";
import { test } from "node:test";
import { isInside, usableWidths } from "./messages.ts";

// The outermost window is its own parent, as in the browser.
const windowIn = (parent?: object) => { const w: any = {}; w.parent = parent ?? w; return w; };

test("messages from the imported page are recognised, also from frames inside it", () => {
  const top = windowIn(), between = windowIn(top), plugin = windowIn(between);
  const page = windowIn(plugin), advert = windowIn(page);
  for (const inside of [page, advert]) assert.equal(isInside(inside, plugin), true);
  // Figma answers from a window further out, not from the direct parent.
  for (const outside of [top, between, plugin, windowIn(top), null]) assert.equal(isInside(outside, plugin), false);
});

test("only usable widths come back from the storage", () => {
  assert.deepEqual(usableWidths([1440, 390, "768", 50, 9000, 767.5, null]), [1440, 390]);
  for (const broken of [undefined, null, "390", {}]) assert.deepEqual(usableWidths(broken), []);
});
