import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeFigma, node, span } from "./fake.ts";
import { Session } from "./session.ts";
import type { Copies } from "./styles.ts";

const rgb = (hex: string, a = 1) => ({ r: parseInt(hex.slice(0, 2), 16) / 255, g: parseInt(hex.slice(2, 4), 16) / 255, b: parseInt(hex.slice(4), 16) / 255, a });
const box = (hex: string, a = 1) => node({ name: hex, fills: [{ stops: [{ at: 0, color: rgb(hex, a) }], angle: 0, image: "" }] });
const ORANGE = "b45309", GREEN = "00aa00", BLUE = "0000ff";
type Page = { page?: string; css?: Record<string, string>; boxes?: string[]; sizes?: number[]; alpha?: number };

// Imports pages, and gives back what the owner was asked.
async function run(api: any, pages: Page[], copies: Copies = "none", folder = "site") {
  const jobs = pages.map(({ page = "a" }) => ({ page, width: 1440, title: "" }));
  const session = new Session(api, folder, jobs);
  await session.useStyles();
  const asked = { frames: session.check().questions.map((q) => q.page), styles: session.changedStyles() };
  session.start(copies);
  const warnings: string[] = [];
  for (const [i, { css = {}, boxes = [], sizes = [], alpha }] of pages.entries()) {
    const children = [...boxes.map((b) => box(b, alpha)), ...sizes.map((size) => node({ kind: "text", name: `${size}`, text: [span("Hi", { size, weight: 700 })] }))];
    const colors = Object.entries(css).map(([name, hex]) => ({ name, color: rgb(hex) }));
    warnings.push(...(await session.build(jobs[i], { version: 1, images: [], warnings: [], colors, root: node({ name: jobs[i].page, w: 1440, h: 100, children }) })).warnings);
  }
  await session.end();
  assert.deepEqual(warnings, []);
  return asked;
}
const colors = (api: any) => api.allVariables.map((v: any) => [v.name, hex(v)]);
const hex = (v: any) => { const c: any = Object.values(v.valuesByMode)[0]; return [c.r, c.g, c.b].map((n) => Math.round(n * 255).toString(16).padStart(2, "0")).join(""); };
const used = (api: any, layer: any) => api.allVariables.find((v: any) => v.id === layer.fills[0].boundVariables?.color.id)?.name;
const paint = (api: any, name: string, value: string) => api.allVariables.find((v: any) => v.name === name).setValueForMode("mode", rgb(value));
const none = { frames: [], styles: [] };

test("colours get variables with the names of the CSS, and a second import makes nothing new", async () => {
  const api = fakeFigma(), page = { css: { "--brand": ORANGE, "--unused": BLUE }, boxes: [ORANGE, GREEN, ORANGE] };
  for (let round = 0; round < 2; round += 1) {
    assert.deepEqual(await run(api, [page]), none);
    assert.deepEqual(colors(api), [["brand", ORANGE], [GREEN, GREEN]]);
    assert.deepEqual(api.currentPage.children[0].children.map((l: any) => used(api, l)), ["brand", GREEN, "brand"]);
  }
});

test("a new colour in the CSS changes the variable, without a question later", async () => {
  const api = fakeFigma();
  await run(api, [{ css: { "--brand": ORANGE }, boxes: [ORANGE] }, { page: "b", css: { "--brand": ORANGE }, boxes: [ORANGE] }]);
  assert.deepEqual(await run(api, [{ css: { "--brand": GREEN }, boxes: [GREEN] }]), none);
  assert.deepEqual(colors(api), [["brand", GREEN]]);
  assert.deepEqual(await run(api, [{ page: "b", css: { "--brand": GREEN }, boxes: [GREEN] }]), none);
});

test("a variable that the owner changed brings one question, and the code wins after it", async () => {
  const api = fakeFigma(), page = { css: { "--brand": ORANGE }, boxes: [ORANGE] };
  await run(api, [page]);
  paint(api, "brand", GREEN);
  assert.deepEqual(await run(api, [page]), { frames: [], styles: ["brand"] });
  assert.deepEqual(colors(api), [["brand", ORANGE]]);
  assert.deepEqual(await run(api, [page]), none);
});

test("copies leave every variable as it is", async () => {
  for (const copies of ["asked", "all"] as const) {
    const api = fakeFigma(), page = { css: { "--brand": ORANGE }, boxes: [ORANGE] };
    await run(api, [page]);
    paint(api, "brand", GREEN);
    await run(api, [page], copies);
    assert.deepEqual(colors(api), [["brand", GREEN], ["brand 2", ORANGE]]);
    // Also when only the code changed: old frames must keep their look.
    await run(api, [{ css: { "--brand": BLUE }, boxes: [BLUE] }], copies);
    assert.deepEqual(colors(api), [["brand", GREEN], ["brand 2", ORANGE], ["brand 3", BLUE]]);
  }
});

test("the owner's own variable is used, and never changed", async () => {
  const api = fakeFigma(), own = api.variables.createVariable("Primary", api.variables.createVariableCollection("Brand"), "COLOR");
  own.setValueForMode("mode", rgb(ORANGE));
  await run(api, [{ css: { "--brand": ORANGE }, boxes: [ORANGE] }]);
  assert.deepEqual(colors(api), [["Primary", ORANGE]]);
  assert.deepEqual(await run(api, [{ css: { "--brand": GREEN }, boxes: [GREEN] }]), none);
  assert.deepEqual(colors(api), [["Primary", ORANGE], ["brand", GREEN]]);
});

test("another folder has its own variables", async () => {
  const api = fakeFigma();
  await run(api, [{ boxes: [ORANGE] }]);
  await run(api, [{ boxes: [ORANGE] }], "none", "other");
  assert.equal(new Set(api.allVariables.map((v: any) => v.variableCollectionId)).size, 2);
});

test("two pages with one name for two colours do not change each other", async () => {
  const api = fakeFigma(), pages = [{ css: { "--brand": ORANGE }, boxes: [ORANGE] }, { page: "b", css: { "--brand": GREEN }, boxes: [GREEN] }];
  for (let round = 0; round < 2; round += 1) {
    assert.deepEqual(await run(api, pages), none);
    assert.deepEqual(colors(api), [["brand", ORANGE], [GREEN, GREEN]]);
  }
});

test("a name does not borrow a value that changes in the same import", async () => {
  const api = fakeFigma();
  await run(api, [{ css: { "--brand": ORANGE }, boxes: [ORANGE] }]);
  await run(api, [{ css: { "--link": ORANGE, "--brand": GREEN }, boxes: [ORANGE] }, { page: "b", css: { "--link": ORANGE, "--brand": GREEN }, boxes: [GREEN] }]);
  assert.deepEqual(colors(api), [["brand", GREEN], ["link", ORANGE]]);
});

test("the layer keeps the opacity, and an invisible colour gets no variable", async () => {
  const api = fakeFigma();
  await run(api, [{ boxes: [ORANGE], alpha: 0.5 }]);
  assert.equal(api.currentPage.children[0].children[0].fills[0].opacity, 0.5);
  assert.deepEqual(colors(api), [[ORANGE, ORANGE]]);
  const other = fakeFigma();
  await run(other, [{ boxes: [ORANGE], alpha: 0 }]);
  assert.deepEqual(colors(other), []);
});

test("equal texts share one text style, and a style that the owner changed is asked about", async () => {
  const api = fakeFigma(), page = { sizes: [16, 24, 16] };
  assert.deepEqual(await run(api, [page]), none);
  assert.deepEqual(api.allTextStyles.map((s: any) => s.name), ["site/Inter 16 Bold", "site/Inter 24 Bold"]);
  const ids = api.currentPage.children[0].children.map((t: any) => t.ranges[0].textStyleId);
  assert.deepEqual(ids, [0, 1, 0].map((i) => api.allTextStyles[i].id));
  assert.deepEqual(await run(api, [page]), none);
  api.allTextStyles[0].fontSize = 18;
  assert.deepEqual(await run(api, [page]), { frames: [], styles: ["site/Inter 16 Bold"] });
  assert.deepEqual(api.allTextStyles.map((s: any) => s.fontSize), [16, 24]);
});

test("a deleted variable comes back", async () => {
  const api = fakeFigma();
  await run(api, [{ boxes: [ORANGE] }]);
  api.allVariables.length = 0;
  assert.deepEqual(await run(api, [{ boxes: [ORANGE] }]), none);
  assert.deepEqual(colors(api), [[ORANGE, ORANGE]]);
});

test("without the choice, the file gets no variables and no styles", async () => {
  const api = fakeFigma(), session = new Session(api, "site", [{ page: "a", width: 1440, title: "" }]);
  await session.build({ page: "a", width: 1440, title: "" }, { version: 1, images: [], warnings: [], colors: [], root: node({ children: [box(ORANGE)] }) });
  await session.end();
  assert.deepEqual([api.allVariables, api.allTextStyles], [[], []]);
});
