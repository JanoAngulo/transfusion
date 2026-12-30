import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeFigma, node, span } from "./fake.ts";
import { Session } from "./session.ts";

const layers = (name: string, w: number, h: number, words = "Hi") =>
  ({ version: 1, images: [], warnings: [], root: node({ name, w, h, children: [node({ kind: "text", name: "t", text: [span(words)] })] }) });
const job = (page: string, width: number, title = "") => ({ page, width, title });
const check = (api: any, ...jobs: any[]) => new Session(api, "site", jobs).check();
const boxes = (api: any) => api.currentPage.children.map((f: any) => [f.name, f.x, f.y, f.width, f.height]);

async function run(api: any, jobs: [string, number, number][], copies = false, words = "Hi") {
  const session = new Session(api, "site", jobs.map(([page, width]) => job(page, width)));
  session.start(copies ? "asked" : "none");
  const updated = [];
  for (const [page, width, height] of jobs) updated.push((await session.build(job(page, width), layers(page, width, height, words))).updated);
  session.end();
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
  session.end();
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
  session.end();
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
  session.end();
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
