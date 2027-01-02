import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeFigma } from "./fake.ts";
import { findFrames, fingerprint, isChanged, readOrigin, writeOrigin } from "./origin.ts";

const from = { folder: "site", page: "index.html", width: 390 };
const find = (api: any, source = from) => findFrames(api.currentPage, source).best;
function imported(api: any, x = 0, y = 0, origin = from) {
  const frame = api.createFrame(), text = api.createText();
  Object.assign(frame, { name: "Home", x, y, fills: [] });
  frame.appendChild(text);
  Object.assign(text, { name: "Title", x: 5, y: 5, fills: [], ranges: [{ start: 0, end: 5, fontSize: 16 }] });
  writeOrigin(frame, origin, "Bakery");
  return { frame, text };
}

test("a frame remembers where it comes from", () => {
  const { frame } = imported(fakeFigma());
  assert.deepEqual({ ...readOrigin(frame), print: "" }, { ...from, title: "Bakery", name: "Home", print: "" });
  assert.equal(readOrigin(fakeFigma().createFrame()), null);
  frame.setPluginData("origin", "{broken");
  assert.equal(readOrigin(frame), null);
});

test("a change by hand is noticed, but moving or renaming the whole frame is not a change", () => {
  const api = fakeFigma();
  const same = [(f: any) => { f.x = 900; }, (f: any) => { f.name = "My home"; }];
  const other = [
    (_: any, t: any) => { t.x = 9; }, (_: any, t: any) => { t.name = "Heading"; }, (_: any, t: any) => { t.width = 7; },
    (_: any, t: any) => { t.fills = [{ type: "SOLID" }]; }, (_: any, t: any) => { t.ranges[0].fontSize = 20; }, (_: any, t: any) => t.remove(),
    (f: any) => { f.fills = [{ type: "SOLID" }]; }, (f: any) => f.appendChild(api.createFrame()),
  ];
  for (const change of same) { const { frame } = imported(api); change(frame); assert.equal(isChanged(frame), false, String(change)); }
  for (const change of other) { const { frame, text } = imported(api); change(frame, text); assert.equal(isChanged(frame), true, String(change)); }
  assert.equal(typeof fingerprint(imported(api).frame), "string");
});

test("the frame of a page and a width is found, also inside a section", () => {
  const api = fakeFigma(), section = api.createFrame();
  section.type = "SECTION";
  const { frame } = imported(api);
  section.appendChild(frame);
  imported(api, 0, 0, { ...from, width: 1440 });
  imported(api, 0, 0, { ...from, folder: "other" });
  assert.equal(find(api), frame);
  assert.equal(find(api, { ...from, page: "menu.html" }), null);
});

test("of several copies, the unchanged one nearest to the top left is used, and never one inside an instance", () => {
  const api = fakeFigma();
  const { frame: changed, text } = imported(api, 0, 0);
  text.name = "Mine";
  imported(api, 500, 900);
  const { frame: best } = imported(api, 500, 100);
  const instance = api.createFrame();
  instance.type = "INSTANCE";
  instance.appendChild(imported(api, 0, -50).frame);
  assert.equal(find(api), best);
  best.remove();
  assert.notEqual(find(api), changed);
});

test("every kind of design work in a frame is noticed", () => {
  const api = fakeFigma();
  const inside: Record<string, unknown> = {
    opacity: 0.5, effects: [{ type: "DROP_SHADOW" }], strokes: [{ type: "SOLID" }], strokeWeight: 3, topLeftRadius: 8, rotation: 10, blendMode: "MULTIPLY",
    reactions: [{ trigger: null }], constraints: { horizontal: "MAX", vertical: "MIN" }, boundVariables: { opacity: { id: "1" } }, textAlignHorizontal: "RIGHT",
    locked: true, visible: false, fillStyleId: "S:1", textStyleId: "S:2", effectStyleId: "S:3", vectorPaths: [{ data: "M0 0" }], layoutSizingHorizontal: "HUG", maxWidth: 300, isMask: true,
  };
  const outside: Record<string, unknown> = {
    paddingLeft: 9, itemSpacing: 9, layoutMode: "VERTICAL", strokes: [{ type: "SOLID" }], effects: [{ type: "DROP_SHADOW" }], topLeftRadius: 8, opacity: 0.5, clipsContent: true, width: 500, fillStyleId: "S:1",
  };
  for (const [key, value] of Object.entries(inside)) { const { frame, text } = imported(api); text[key] = value; assert.equal(isChanged(frame), true, `inside: ${key}`); }
  for (const [key, value] of Object.entries(outside)) { const { frame } = imported(api); frame[key] = value; assert.equal(isChanged(frame), true, `outer: ${key}`); }
  // An update keeps these, so they need no question.
  for (const [key, value] of Object.entries({ reactions: [{}], locked: true, exportSettings: [{}] })) { const { frame } = imported(api); frame[key] = value; assert.equal(isChanged(frame), false, `outer: ${key}`); }
});

test("words with their own look are noticed", () => {
  const { frame, text } = imported(fakeFigma());
  text.ranges[0].textCase = "UPPER";
  assert.equal(isChanged(frame), true);
});

test("a frame with the name of the plugin is preferred to a renamed copy, and equal copies are counted", () => {
  const api = fakeFigma();
  const { frame: archive } = imported(api, 0, -500), { frame: live } = imported(api, 0, 0);
  archive.name = "v1 approved";
  assert.deepEqual({ ...findFrames(api.currentPage, from) }, { best: live, equal: 1 });
  imported(api, 0, 900);
  assert.equal(findFrames(api.currentPage, from).equal, 2);
});

test("the fingerprint of a frame without instances stays the same in new versions of the plugin", () => {
  const { frame, text } = imported(fakeFigma());
  text.reactions = [{ trigger: null }];
  assert.equal(fingerprint(frame), "1tmp329");
});
