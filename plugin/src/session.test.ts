import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeFigma, node, span } from "./fake.ts";
import { Session } from "./session.ts";

const layers = (name: string, w: number, h: number, words = "Hi") =>
  ({ version: 1, images: [], warnings: [], colors: [], root: node({ name, w, h, children: [node({ kind: "text", name: "t", text: [span(words)] })] }) });
const job = (page: string, width: number, title = "") => ({ page, width, title });
const check = (api: any, ...jobs: any[]) => new Session(api, "site", jobs).check();
const boxes = (api: any) => api.currentPage.children.map((f: any) => [f.name, f.x, f.y, f.width, f.height]);

async function run(api: any, jobs: [string, number, number][], copies = false, words = "Hi") {
  const session = new Session(api, "site", jobs.map(([page, width]) => job(page, width)));
  session.start(copies ? "asked" : "none");
  const updated = [];
  for (const [page, width, height] of jobs) updated.push((await session.build(job(page, width), layers(page, width, height, words))).updated);
  await session.end();
  return updated;
}

const all: [string, number, number][] = [["a", 1440, 1000], ["a", 390, 2000], ["b", 1440, 500], ["b", 390, 600]];

test("two pages with two widths make a table, and the next import updates it", async () => {
  const api = fakeFigma();
  assert.deepEqual(await run(api, all), [false, false, false, false]);
  const first = boxes(api);
  assert.deepEqual(first, [["a, 1440", 0, 0, 1440, 1000], ["a, 390", 1540, 0, 390, 2000], ["b, 1440", 0, 2100, 1440, 500], ["b, 390", 1540, 2100, 390, 600]]);
  assert.deepEqual(check(api, ...all.map(([p, w]) => job(p, w))), { existing: 4, questions: [] });
  assert.deepEqual(await run(api, all, false, "Bye"), [true, true, true, true]);
  assert.deepEqual(boxes(api), first);
  assert.equal(api.currentPage.children[0].children[0].characters, "Bye");
  assert.equal(api.currentPage.selection.length, 4);
});

test("a page that became longer pushes the next page down", async () => {
  const api = fakeFigma();
  await run(api, all);
  await run(api, [["a", 390, 2300]]);
  assert.deepEqual(boxes(api).map((b: any) => b[2]), [0, 0, 2400, 2400]);
});

test("a changed frame is reported, and a copy leaves it alone", async () => {
  const api = fakeFigma();
  await run(api, [["a", 1440, 1000]]);
  const [mine] = api.currentPage.children;
  mine.children[0].name = "Mine";
  assert.deepEqual(check(api, job("a", 1440), job("b", 1440)), { existing: 1, questions: [{ page: "a", width: 1440, why: "changed" }] });
  assert.deepEqual(await run(api, [["a", 1440, 1000]], true), [false]);
  assert.equal(mine.children[0].name, "Mine");
  assert.deepEqual(boxes(api).map((b: any) => b[1]), [0, 1540]);
  // The next import uses the copy, which nobody changed.
  assert.deepEqual(check(api, job("a", 1440)), { existing: 1, questions: [] });
});

test("a name that the owner gave stays, and one width needs no number", async () => {
  const api = fakeFigma();
  await run(api, [["a", 1440, 100]]);
  assert.equal(api.currentPage.children[0].name, "a");
  api.currentPage.children[0].name = "Home page";
  await run(api, [["a", 1440, 100]]);
  assert.equal(api.currentPage.children[0].name, "Home page");
});

test("a frame that was deleted during the import is made again", async () => {
  const api = fakeFigma();
  await run(api, [["a", 1440, 100]]);
  const session = new Session(api, "site", [job("a", 1440)]);
  session.start("none");
  api.currentPage.children[0].remove();
  assert.equal((await session.build(job("a", 1440), layers("a", 1440, 100))).updated, false);
  await session.end();
  assert.equal(api.currentPage.children.length, 1);
});

test("new widths and new pages join the frames that the folder already has", async () => {
  const api = fakeFigma(), note = api.createFrame();
  Object.assign(note, { name: "note", x: -500, y: 0, width: 300, height: 5000 });
  await run(api, [["a", 1440, 1000]]);
  assert.deepEqual(boxes(api)[1].slice(1, 3), [-100, 0]);
  await run(api, [["a", 1440, 1000], ["a", 390, 2000], ["b", 1440, 500], ["b", 390, 600]]);
  const [, ...frames] = boxes(api);
  // The new phone page is longer than the old row, so the next page moves down.
  assert.deepEqual(frames.map((b: any) => b.slice(1, 3)), [[-100, 0], [1440, 0], [-100, 2100], [1440, 2100]]);
});

test("a longer new width moves the old pages below it, and other things of the owner stay free", async () => {
  const api = fakeFigma();
  await run(api, [["a", 1440, 1000], ["b", 1440, 500]]);
  await run(api, [["b", 390, 600]]);
  await run(api, [["a", 390, 3000]]);
  assert.deepEqual(boxes(api).map((b: any) => b.slice(1, 3)), [[0, 0], [0, 3100], [1540, 3100], [1540, 0]]);
});

test("a change during the import, or during the question, is never replaced", async () => {
  const api = fakeFigma();
  await run(api, [["a", 1440, 100]]);
  const [mine] = api.currentPage.children, session = new Session(api, "site", [job("a", 1440)]);
  assert.deepEqual(session.check().questions, []);
  session.start("none");
  mine.children[0].name = "MY WORK";
  const built = await session.build(job("a", 1440), layers("a", 1440, 100));
  assert.deepEqual([built.updated, built.isLate], [false, true]);
  assert.equal(mine.children[0].name, "MY WORK");
  assert.equal(api.currentPage.children.length, 2);
});

test("a change that the owner agreed to replace is replaced", async () => {
  const api = fakeFigma();
  await run(api, [["a", 1440, 100]]);
  api.currentPage.children[0].children[0].name = "Mine";
  assert.deepEqual(await run(api, [["a", 1440, 100]]), [true]);
  assert.equal(api.currentPage.children[0].children[0].name, "t");
});

test("another title, a component and equal copies bring a question", async () => {
  const api = fakeFigma();
  const make = async (title: string) => { const s = new Session(api, "site", [job("a", 1440, title)]); s.start("none"); await s.build(job("a", 1440, title), layers("a", 1440, 100)); s.end(); };
  await make("Site A");
  const why = (title: string) => check(api, job("a", 1440, title)).questions.map((q) => q.why);
  assert.deepEqual(why("Site A"), []);
  assert.deepEqual(why("Site B"), ["title"]);
  const [frame] = api.currentPage.children;
  frame.type = "COMPONENT";
  assert.deepEqual(why("Site A"), ["component"]);
  frame.type = "FRAME";
  const copy = frame.clone();
  api.currentPage.appendChild(copy);
  assert.deepEqual(why("Site A"), ["copies"]);
});

test("the import stays on the page of the file where it was checked", async () => {
  const api = fakeFigma();
  await run(api, [["a", 1440, 100]]);
  const first = api.currentPage, session = new Session(api, "site", [job("a", 1440)]);
  session.check();
  api.currentPage = fakeFigma().currentPage;
  session.start("none");
  assert.equal((await session.build(job("a", 1440), layers("a", 1440, 100))).updated, true);
  await session.end();
  assert.equal(first.children.length, 1);
  assert.equal(api.currentPage.children.length, 0);
});

test("the owner's new selection stays", async () => {
  const api = fakeFigma(), note = api.createFrame();
  api.currentPage.selection = [];
  const session = new Session(api, "site", [job("a", 1440)]);
  session.start("none");
  await session.build(job("a", 1440), layers("a", 1440, 100));
  api.currentPage.selection = [note];
  await session.end();
  assert.deepEqual(api.currentPage.selection, [note]);
});

test("an import as new touches no old frame", async () => {
  const api = fakeFigma();
  await run(api, [["a", 1440, 100]]);
  const [old] = api.currentPage.children, session = new Session(api, "site", [job("a", 1440)]);
  session.start("all");
  const { frame, updated, isLate } = await session.build(job("a", 1440), layers("a", 1440, 100));
  assert.deepEqual([frame === old, updated, isLate], [false, false, false]);
});

// Every page has one button to each of the other pages.
async function runLinked(api: any, jobs: [string, number][], to: Record<string, string[]>, copies: "none" | "all" = "none") {
  const session = new Session(api, "site", jobs.map(([page, width]) => job(page, width)));
  session.start(copies);
  for (const [page, width] of jobs) {
    const root = node({ name: page, w: width, h: 100, children: (to[page] ?? []).map((link) => node({ name: `to ${link}`, link })) });
    await session.build(job(page, width), { version: 1, images: [], warnings: [], colors: [], root });
  }
  return session.end();
}
const goal = (api: any, layer: any) => { const to = layer.reactions[0]?.actions[0].destinationId; return api.currentPage.children.find((f: any) => f.id === to)?.name; };

test("pages lead to each other at the same width, and an update brings no question", async () => {
  const api = fakeFigma(), jobs: [string, number][] = [["a", 1440], ["a", 390], ["b", 1440], ["b", 390]], to = { a: ["b"], b: ["a"] };
  for (let round = 0; round < 2; round += 1) {
    assert.deepEqual(await runLinked(api, jobs, to), []);
    assert.deepEqual(api.currentPage.children.map((f: any) => goal(api, f.children[0])), ["b, 1440", "b, 390", "a, 1440", "a, 390"]);
    assert.deepEqual(check(api, ...jobs.map(([p, w]) => job(p, w))), { existing: 4, questions: [] });
  }
});

test("a link uses the nearest width and earlier imports, and says which page is missing", async () => {
  const api = fakeFigma();
  await runLinked(api, [["b", 1440], ["b", 390]], {});
  assert.deepEqual(await runLinked(api, [["a", 768]], { a: ["b", "c", "c"] }), [{ page: "a", width: 768, warnings: ["link without a frame: c"] }]);
  const a = api.currentPage.children.find((f: any) => f.name === "a");
  assert.equal(goal(api, a.children[0]), "b, 390");
  assert.deepEqual(a.children[1].reactions, []);
});

test("copies lead to copies", async () => {
  const api = fakeFigma(), jobs: [string, number][] = [["a", 1440], ["b", 1440]];
  await runLinked(api, jobs, { a: ["b"] });
  await runLinked(api, jobs, { a: ["b"] }, "all");
  const [, oldB, newA, newB] = api.currentPage.children;
  assert.equal(newA.children[0].reactions[0].actions[0].destinationId, newB.id);
  assert.notEqual(newB, oldB);
});

test("a link that the owner changes, adds or removes brings the question, and a deleted target does not", async () => {
  const mine = (api: any, change: (layer: any, reaction: any) => void) => { const [layer] = api.currentPage.children[0].children; change(layer, structuredClone(layer.reactions[0])); return check(api, job("a", 1440)).questions.map((q) => q.why); };
  const cases: [string[], (layer: any, reaction: any) => void][] = [
    [["changed"], (l) => { l.reactions = []; }],
    [["changed"], (l, r) => { l.reactions = [r, r]; }],
    [["changed"], (l, r) => { r.actions[0].destinationId = "other"; l.reactions = [r]; }],
    [["changed"], (l, r) => { r.actions[0].transition = { type: "DISSOLVE" }; l.reactions = [r]; }],
    [[], (l, r) => { r.actions[0].destinationId = null; l.reactions = [r]; }],
  ];
  for (const [why, change] of cases) {
    const api = fakeFigma();
    await runLinked(api, [["a", 1440], ["b", 1440]], { a: ["b"] });
    assert.deepEqual(mine(api, change), why, String(change));
  }
});

test("a change during the import still brings the question after the links are there", async () => {
  const api = fakeFigma(), session = new Session(api, "site", [job("a", 1440), job("b", 1440)]);
  await session.build(job("a", 1440), { version: 1, images: [], warnings: [], colors: [], root: node({ name: "a", children: [node({ link: "b" })] }) });
  api.currentPage.children[0].children[0].name = "Mine";
  await session.build(job("b", 1440), layers("b", 1440, 100));
  await session.end();
  assert.deepEqual(check(api, job("a", 1440)).questions.map((q) => q.why), ["changed"]);
});

// ---- Hover states ---------------------------------------------------------------------------

const color = (r: number, g: number) => [{ stops: [{ at: 0, color: { r, g, b: 0, a: 1 } }], angle: 0, image: "" }];
const line = { direction: "row" as const, gap: 0, padding: [8, 16, 8, 16], justify: "center" as const, align: "center" as const };
function button(words: string, part: object = {}, g = 0) {
  const look = (r: number) => node({ name: "btn", x: 20, y: 30, w: 90, h: 40, size_x: "hug", size_y: "hug", layout: [line], fills: color(r, g), children: [node({ kind: "text", size_x: "hug", text_align: "center", text: [span(words)] })] });
  return { ...look(1), source: "button btn", hover: [{ ...look(0.5), x: 0, y: 0 }], ...part };
}
async function runButtons(api: any, pages: Record<string, any[]>, copies: "none" | "all" = "none", layout: any[] = []) {
  const jobs = Object.keys(pages).map((page) => job(page, 1440)), session = new Session(api, "site", jobs);
  await session.useComponents();
  const asked = { frames: session.check().questions.map((q) => q.page), names: session.changedStyles() };
  session.start(copies);
  const built = [];
  for (const j of jobs) built.push(await session.build(j, { version: 1, images: [], warnings: [], colors: [], root: node({ name: j.page, w: 1440, h: 100, layout, children: pages[j.page] }) }));
  const left = await session.end();
  assert.deepEqual([...built.flatMap((b) => b.warnings), ...left], []);
  return { asked, built };
}
const none = { frames: [], names: [] };
const frameOf = (api: any, name: string) => api.currentPage.children.find((f: any) => f.name === name);

test("a button with a hover look becomes an instance at its place", async () => {
  const api = fakeFigma(), { built } = await runButtons(api, { a: [button("Buy")] });
  const [layer] = frameOf(api, "a").children;
  assert.deepEqual([layer.type, layer.name, layer.x, layer.y, layer.layoutSizingHorizontal, layer.children[0].characters], ["INSTANCE", "btn", 20, 30, "HUG", "Buy"]);
  assert.equal(built[0].count, 2);
  await runButtons(api, { b: [button("Buy", { size_x: "fill" })] }, "none", [line]);
  assert.equal(frameOf(api, "b").children[0].layoutSizingHorizontal, "FILL");
  assert.equal(frameOf(api, "Components").children.length, 1);
});

test("without the choice, a button stays a normal layer", async () => {
  const api = fakeFigma(), session = new Session(api, "site", [job("a", 1440)]);
  await session.build(job("a", 1440), { version: 1, images: [], warnings: [], colors: [], root: node({ name: "a", children: [button("Buy")] }) });
  await session.end();
  assert.deepEqual([frameOf(api, "a").children[0].type, api.currentPage.children.length], ["FRAME", 1]);
});

test("a linked button keeps its hover effect, and an update brings no question", async () => {
  const api = fakeFigma(), pages = { a: [button("Go", { link: "b" })], b: [button("Back", { link: "a" })] };
  for (let round = 0; round < 2; round += 1) {
    assert.deepEqual((await runButtons(api, pages)).asked, none);
    const [layer] = frameOf(api, "a").children, [set] = frameOf(api, "Components").children;
    assert.deepEqual(layer.reactions.map((r: any) => [r.trigger.type, r.actions[0].destinationId]), [["ON_HOVER", set.children[1].id], ["ON_CLICK", frameOf(api, "b").id]]);
  }
  assert.deepEqual((await runButtons(api, pages)).asked, none);
});

test("what the owner changes on an instance brings the question", async () => {
  const changes: ((l: any) => void)[] = [
    (l) => { l.reactions = l.reactions.slice(1); }, (l) => { l.reactions = l.reactions.slice(0, 1); }, (l) => { l.children[0].characters = "Mine"; },
    (l) => { l.fills = []; l.overrides = [{ id: l.id, overriddenFields: ["fills"] }]; }, (l) => { l.x = 300; }, (l) => { l.opacity = 0.5; l.overrides = [{ id: l.id, overriddenFields: ["opacity"] }]; },
    (l) => { const [r, ...rest] = structuredClone(l.reactions); r.actions[0].transition = { type: "SMART_ANIMATE" }; l.reactions = [r, ...rest]; l.overrides = [{ id: l.id, overriddenFields: ["reactions"] }]; },
    (l) => { const [t] = l.children; t.ranges = [{ start: 0, end: 1, fontSize: 30 }, { start: 1, end: 2, fontSize: 16 }]; l.overrides = [{ id: t.id, overriddenFields: ["characters", "styledTextSegments"] }]; },
  ];
  for (const change of changes) {
    const api = fakeFigma(), pages = { a: [button("Go", { link: "b" })], b: [] };
    await runButtons(api, pages);
    change(frameOf(api, "a").children[0]);
    assert.deepEqual(check(api, job("a", 1440)).questions.map((q) => q.why), ["changed"], String(change));
  }
});

test("another look of a shared button brings no question and no copies, also if its neighbours move", async () => {
  const api = fakeFigma();
  await runButtons(api, { a: [button("Go"), node({ name: "next" })], b: [button("Go"), node({ name: "next" })] });
  const [normal] = frameOf(api, "Components").children[0].children, resize = normal.resize.bind(normal);
  normal.resize = (w: number, h: number) => { resize(w, h); for (const name of ["a", "b"]) frameOf(api, name).children[1].x = 77; };
  const { asked, built } = await runButtons(api, { a: [button("Go", {}, 1), node({ name: "next" })] });
  assert.deepEqual([asked, built[0].updated, built[0].isLate], [none, true, false]);
  assert.equal(frameOf(api, "b").children[1].x, 77);
  assert.deepEqual(check(api, job("b", 1440)).questions, []);
});

test("the Components frame is no page, and pages keep their places", async () => {
  const api = fakeFigma(), pages = { a: [button("Go")], b: [button("Go")] };
  await runButtons(api, pages);
  const first = boxes(api);
  await runButtons(api, pages);
  assert.deepEqual(boxes(api), first);
  assert.deepEqual(first.filter((b: any) => b[0] !== "Components").map((b: any) => b.slice(1, 3)), [[0, 0], [0, 200]]);
});
