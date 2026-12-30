import assert from "node:assert/strict";
import { test } from "node:test";
import { Board, pushDown } from "./places.ts";

const at = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

test("pages are rows and widths are columns, to the right of everything else", () => {
  const board = new Board([at(0, 50, 300, 300)], [390, 1440, 768]);
  assert.deepEqual(board.place("a", 1440, 1000, []), { x: 400, y: 50 });
  assert.deepEqual(board.place("a", 768, 2000, []), { x: 1940, y: 50 });
  assert.deepEqual(board.place("a", 390, 3000, []), { x: 2808, y: 50 });
  assert.deepEqual(board.place("b", 1440, 500, []), { x: 400, y: 3150 });
  assert.deepEqual(board.place("c", 390, 500, []), { x: 2808, y: 3750 });
});

test("an empty canvas starts at zero", () => {
  assert.deepEqual(new Board([], [1440]).place("a", 1440, 100, []), { x: 0, y: 0 });
});

test("a new width goes beside the frames that the page has, if there is space", () => {
  const old = at(0, 0, 1440, 1000);
  assert.deepEqual(new Board([old], [390]).place("a", 390, 800, [old]), { x: 1540, y: 0 });
  const board = new Board([old, at(1600, 100, 200, 200)], [390]);
  assert.deepEqual(board.place("a", 390, 800, [old]), { x: 1900, y: 0 });
});

test("two new widths beside an old frame do not cover each other", () => {
  const old = at(0, 0, 1440, 1000), board = new Board([old], [768, 390]);
  assert.deepEqual(board.place("a", 768, 800, [old]), { x: 1540, y: 0 });
  assert.deepEqual(board.place("a", 390, 800, [old]), { x: 2408, y: 0 });
});

const row = (before: any[], now: any[] = before) => ({ before, now });

test("a page that grew pushes only what it would cover", () => {
  const a = row([at(0, 0, 100, 1000)], [at(0, 0, 100, 1300)]);
  assert.deepEqual(pushDown([a, row([at(0, 1100, 100, 500)]), row([at(0, 1700, 100, 200)])], []), [0, 300, 300]);
  // In another column, or far away, because the owner moved it.
  assert.deepEqual(pushDown([a, row([at(9000, 1100, 100, 500)]), row([at(0, 5000, 100, 100)])], []), [0, 0, 0]);
  // A shorter page moves nothing.
  assert.deepEqual(pushDown([row([at(0, 0, 100, 1000)], [at(0, 0, 100, 400)]), row([at(0, 1100, 100, 500)])], []), [0, 0]);
});

test("a row stays if it lay on the other one before, or if something else is in the way", () => {
  assert.deepEqual(pushDown([row([at(0, 0, 100, 1000)], [at(0, 0, 100, 1300)]), row([at(0, 900, 100, 500)])], []), [0, 0]);
  assert.deepEqual(pushDown([row([at(0, 0, 100, 1000)], [at(0, 0, 100, 1300)]), row([at(0, 1100, 100, 500)])], [at(0, 1700, 100, 100)]), [0, 0]);
});
