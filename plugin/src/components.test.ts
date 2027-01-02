import assert from "node:assert/strict";
import { test } from "node:test";
import { Components } from "./components.ts";
import { fakeFigma, node, span } from "./fake.ts";
import { HOVER } from "./origin.ts";
import type { Copies } from "./styles.ts";
import type { Node } from "./types.ts";

const fill = (hex: string) => [{ stops: [{ at: 0, color: { r: parseInt(hex.slice(0, 2), 16) / 255, g: parseInt(hex.slice(2, 4), 16) / 255, b: parseInt(hex.slice(4), 16) / 255, a: 1 } }], angle: 0, image: "" }];
const RED = "ff0000", GREEN = "00ff00", BLUE = "0000ff";
const row = { direction: "row" as const, gap: 0, padding: [8, 16, 8, 16], justify: "center" as const, align: "center" as const };

function button(words: string, colour = RED, part: Partial<Node> = {}): Node {
  const look = (hex: string) => node({
    name: "btn", w: words.length * 10, h: 40, size_x: "hug", fills: fill(hex), layout: [row],
    children: words ? [node({ kind: "text", name: words, w: words.length * 8, size_x: "hug", x: words.length, text: [span(words)] })] : [],
  });
  return { ...look(colour), source: "button btn", hover: [look(BLUE)], ...part };
}

// Draws only what these tests look at.
const draw = (api: any) => async (into: any, from: Node) => {
  for (const child of [...into.children]) child.remove();
  into.fills = from.fills;
  into.resize(from.w, from.h);
  for (const child of from.children) {
    const text = api.createText();
    text.characters = child.text.map((t) => t.text).join("");
    into.appendChild(text);
  }
};

type Job = { job?: string; buttons: Node[] };
async function run(api: any, jobs: Job[], copies: Copies = "none", folder = "site") {
  await api.loadFontAsync({ family: "Inter", style: "Regular" });
  const components = await Components.load(api, folder, api.currentPage), asked = components.changed(), warnings: string[] = [], made: any[] = [];
  for (const { job = "1440 a", buttons } of jobs) {
    await components.prepare(node({ children: buttons }), job, copies, { draw: draw(api), imageKey: (id) => id, styled: false, warnings });
    made.push(...buttons.map((b) => components.instance(b)));
  }
  await components.end(copies, { x: 0, y: 0, width: 1440, height: 900 });
  return { asked, warnings, made };
}
const frame = (api: any) => api.currentPage.children.find((n: any) => n.name === "Components");
const sets = (api: any): any[] => frame(api)?.children ?? [];
const words = (made: any) => made.children.map((c: any) => c.characters).join();
const colour = (layer: any) => { const c = layer.fills[0].stops[0].color; return [c.r, c.g, c.b].map((p) => Math.round(p * 255).toString(16).padStart(2, "0")).join(""); };

test("equal buttons share one set, and each instance has its own words", async () => {
  const api = fakeFigma(), { made, warnings } = await run(api, [{ buttons: [button("Buy"), button("Add to cart")] }]);
  assert.deepEqual(warnings, []);
  const [set] = sets(api);
  assert.equal(sets(api).length, 1);
  assert.deepEqual([set.name, ...set.children.map((c: any) => c.name)], ["btn", "State=Default", "State=Hover"]);
  assert.deepEqual(set.children.map(colour), [RED, BLUE]);
  assert.deepEqual(set.children.map((c: any) => c.children[0].name), ["Label", "Label"]);
  assert.deepEqual(made.map(words), ["Buy", "Add to cart"]);
  assert.deepEqual(made.map((m) => [m.type, m.getPluginData(HOVER)]), [["INSTANCE", set.children[1].id], ["INSTANCE", set.children[1].id]]);
  assert.deepEqual(made[0].reactions.map((r: any) => [r.trigger.type, r.actions[0].destinationId]), [["ON_HOVER", set.children[1].id]]);
  const f = frame(api);
  assert.ok(f.x + f.width <= -100, "it lies left of the pages");
});

test("another look gets its own set, and the name stays free", async () => {
  const api = fakeFigma();
  await run(api, [{ buttons: [button("Buy"), button("Buy", RED, { layout: [{ ...row, gap: 9 }] })] }]);
  assert.deepEqual(sets(api).map((s) => s.name), ["btn", "btn 2"]);
});

test("a second import makes nothing new", async () => {
  const api = fakeFigma(), page = { buttons: [button("Buy"), button("Sell")] };
  await run(api, [page]);
  const ids = sets(api).map((s) => s.id);
  assert.deepEqual((await run(api, [page])).asked, []);
  assert.deepEqual(sets(api).map((s) => s.id), ids);
});

test("a new colour in the CSS changes the component in place, and other pages keep their words", async () => {
  const api = fakeFigma();
  const { made: [, other] } = await run(api, [{ buttons: [button("Buy")] }, { job: "1440 b", buttons: [button("Sell")] }]);
  const before = sets(api).flatMap((s) => [s.id, ...s.children.map((c: any) => c.id)]);
  await run(api, [{ buttons: [button("Buy", GREEN)] }]);
  assert.deepEqual(sets(api).flatMap((s) => [s.id, ...s.children.map((c: any) => c.id)]), before);
  assert.equal(colour(sets(api)[0].children[0]), GREEN);
  assert.equal(words(other), "Sell");
});

test("one class list with two looks gives two sets, in every order of pages", async () => {
  const api = fakeFigma(), a = { job: "1440 a", buttons: [button("Buy")] }, b = { job: "390 a", buttons: [button("Buy", GREEN)] };
  await run(api, [a]);
  await run(api, [b]); // A new width must not change the look of the old one.
  assert.deepEqual(sets(api).map((s) => colour(s.children[0])), [RED, GREEN]);
  await run(api, [b, a]);
  assert.deepEqual(sets(api).map((s) => colour(s.children[0])), [RED, GREEN]);
});

test("a component that the owner changed is asked about", async () => {
  for (const copies of ["none", "asked", "all"] as const) {
    const api = fakeFigma(), page = { buttons: [button("Buy")] };
    await run(api, [page]);
    const [set] = sets(api);
    set.children[1].fills = fill(GREEN);
    assert.deepEqual((await run(api, [page], copies)).asked, ["btn"]);
    assert.equal(colour(set.children[1]), copies === "none" ? BLUE : GREEN);
    assert.equal(sets(api).length, copies === "none" ? 1 : 2);
    assert.deepEqual((await run(api, [page])).asked, []);
  }
});

test("a component stays if an instance has changes that an update would lose", async () => {
  const api = fakeFigma(), { made: [mine] } = await run(api, [{ buttons: [button("Buy")] }]);
  mine.overrides = [{ id: mine.children[0].id, overriddenFields: ["characters", "fills"] }];
  await run(api, [{ buttons: [button("Buy", GREEN)] }]);
  assert.deepEqual(sets(api).map((s) => colour(s.children[0])), [RED, GREEN]);
});

test("a deleted variant gives a new set", async () => {
  const api = fakeFigma(), page = { buttons: [button("Buy")] };
  await run(api, [page]);
  sets(api)[0].children[1].remove();
  const { asked, warnings, made } = await run(api, [page]);
  assert.deepEqual([asked, warnings, made[0].type], [[], [], "INSTANCE"]);
  assert.equal(sets(api).at(-1).children.length, 2);
});

test("the frame stays where the owner put it", async () => {
  const api = fakeFigma(), page = { buttons: [button("Buy")] };
  await run(api, [page]);
  const mine = frame(api);
  Object.assign(mine, { x: 5000, y: 70 });
  await run(api, [page, { job: "1440 b", buttons: [button("Buy", GREEN)] }]);
  assert.deepEqual([mine.x, mine.y, mine.children.length], [5000, 70, 2]);
  assert.equal(api.currentPage.children.filter((n: any) => n.name === "Components").length, 1);
});

test("a set without instances goes away, but not one that the owner changed", async () => {
  for (const change of [() => {}, (set: any) => { set.name = "Mine"; }, (set: any) => { set.children[0].fills = fill(GREEN); }]) {
    const api = fakeFigma(), { made } = await run(api, [{ buttons: [button("Buy")] }]);
    change(sets(api)[0]);
    for (const m of made) m.remove();
    await run(api, [{ buttons: [] }]);
    assert.equal(sets(api).length, change.length);
  }
});

test("copies remove nothing that was there before", async () => {
  const api = fakeFigma(), { made } = await run(api, [{ buttons: [button("Buy")] }]);
  for (const m of made) m.remove();
  await run(api, [{ buttons: [] }], "all");
  assert.equal(sets(api).length, 1);
});

test("an error of Figma is a note, and the button is a normal layer", async () => {
  const api = fakeFigma();
  api.combineAsVariants = () => { throw new Error("no"); };
  const { made, warnings } = await run(api, [{ buttons: [button("Buy"), button("Sell")] }]);
  assert.deepEqual(made, [null, null]);
  assert.deepEqual(warnings, ["Figma refused a component: no"]);
  assert.deepEqual(api.currentPage.children, []);
});

test("words of two styles stay as they are", async () => {
  const api = fakeFigma(), two = (words: string) => {
    const made = button("x");
    for (const look of [made, made.hover[0]]) look.children[0].text = [span(words), span("!", { weight: 700 })];
    return made;
  };
  const { made } = await run(api, [{ buttons: [two("Buy"), two("Sell")] }]);
  assert.deepEqual(made.map(words), ["Buy!", "Sell!"]);
  assert.equal(sets(api).length, 2);
});

test("a link and a button that only differ in where the text would go share one set", async () => {
  const api = fakeFigma(), hugs = { size_y: "hug" as const }, left = { ...button("Menu", RED, hugs), source: "a btn" };
  for (const look of [left, left.hover[0]]) { look.size_y = "hug"; look.layout = [{ ...row, justify: "start" }]; }
  const centred = button("Buy", RED, hugs);
  centred.hover[0].size_y = "hug";
  await run(api, [{ buttons: [centred, left] }]);
  assert.equal(sets(api).length, 1);
  // A wide one shows the difference.
  await run(api, [{ buttons: [centred, { ...left, size_x: "fill" }] }]);
  assert.equal(sets(api).length, 2);
});

test("an update takes no words from other pages, also if the button gets another kind of text", async () => {
  const api = fakeFigma(), mixed = button("Buy");
  for (const look of [mixed, mixed.hover[0]]) look.children[0].text = [span("Buy "), span("now", { weight: 700 })];
  const { made: [, other] } = await run(api, [{ buttons: [button("Buy")] }, { job: "1440 b", buttons: [button("Sell")] }]);
  const { made: [mine] } = await run(api, [{ buttons: [mixed] }]);
  assert.deepEqual([words(mine), words(other), sets(api).length], ["Buy now", "Sell", 2]);
});

test("the owner's prototype settings and names of a variant bring the question", async () => {
  const changes: ((set: any) => void)[] = [
    (set) => { const [r] = structuredClone(set.children[0].reactions); r.actions[0].transition = { type: "SMART_ANIMATE" }; set.children[0].reactions = [r]; },
    (set) => { set.children[1].reactions = [{ trigger: { type: "ON_PRESS" }, actions: [] }]; },
    (set) => { set.children[0].name = "State=Default, Size=L"; },
  ];
  for (const change of changes) {
    const api = fakeFigma();
    await run(api, [{ buttons: [button("Buy")] }]);
    change(sets(api)[0]);
    assert.deepEqual((await run(api, [{ buttons: [button("Buy", GREEN)] }], "asked")).asked, ["btn"], String(change));
  }
});

test("an error during an update leaves the words of other pages", async () => {
  const api = fakeFigma(), { made: [, other] } = await run(api, [{ buttons: [button("Buy")] }, { job: "1440 b", buttons: [button("Sell")] }]);
  sets(api)[0].resizeWithoutConstraints = () => { throw new Error("no"); };
  const { warnings } = await run(api, [{ buttons: [button("Buy", GREEN)] }]);
  assert.deepEqual([warnings, words(other)], [["Figma refused a component: no"], "Sell"]);
});

test("a component stays if the owner styled some of the words of an instance", async () => {
  const api = fakeFigma(), { made: [mine] } = await run(api, [{ buttons: [button("Buy")] }]);
  const [text] = mine.children;
  text.ranges = [{ start: 0, end: 1, fontSize: 30 }, { start: 1, end: 3, fontSize: 16 }];
  mine.overrides = [{ id: text.id, overriddenFields: ["characters", "styledTextSegments"] }];
  await run(api, [{ buttons: [button("Buy", GREEN)] }]);
  assert.equal(sets(api).length, 2);
});

test("new components join a frame that the owner moved to another page", async () => {
  const api = fakeFigma();
  await run(api, [{ buttons: [button("Buy")] }]);
  const mine = frame(api);
  api.createPage().appendChild(mine);
  const { warnings } = await run(api, [{ job: "1440 b", buttons: [button("Buy", GREEN)] }]);
  assert.deepEqual([warnings, mine.children.length, frame(api)], [[], 2, undefined]);
});
