import assert from "node:assert/strict";
import { test } from "node:test";
import { groupNotes, placement, shorten } from "./notes.ts";

test("notes of the same kind become one, and the important ones come first", () => {
  const notes = groupNotes([
    "grid: CSS grid uses exact positions", "missing file: img/a.png", "card: left out filter: blur(4px)", "missing file: img/b.png",
    "hero: uses exact positions, because auto layout would move its content", "font Foo is not installed, Inter is used",
    "a script of the page stopped: Uncaught Error: x", "image could not be read: https://a.com/x.png", "size: the arrow of the select box is left out",
  ]);
  assert.deepEqual(notes.map((n) => n.title), [
    "2 files not found", "1 picture could not be loaded", "1 script on your page stopped", "1 font replaced with Inter", "2 parts keep fixed positions", "2 details left out",
  ]);
  assert.deepEqual(notes[0].items, ["img/a.png", "img/b.png"]);
  assert.deepEqual(notes[4].items, ["grid", "hero"]);
  assert.deepEqual(notes[5].items, ["card: left out filter: blur(4px)", "size: the arrow of the select box is left out"]);
  assert.deepEqual(groupNotes([]), []);
});

test("the placement is said in plain words", () => {
  assert.equal(placement(0, ""), "Matches your page.");
  assert.equal(placement(2.4, "nav"), "Matches your page within 3 px.");
  assert.equal(placement(12, "nav"), "“nav” is 12 px from its place.");
});

test("long names lose their middle, not their end", () => {
  assert.equal(shorten("index.html", 20), "index.html");
  assert.equal(shorten("a-very-long-folder/landing-final.html", 24), "a-very-l…ding-final.html");
  assert.ok(shorten("a-very-long-folder/landing-final.html", 24).length <= 24);
});
