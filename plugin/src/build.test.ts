import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLayers } from "./build.ts";
import { fakeFigma, node, span } from "./fake.ts";

const layers = (root: ReturnType<typeof node>, images: { id: string; mime: string; base64: string }[] = []) =>
  ({ version: 1, root, images, colors: [], warnings: [] });
const row = { direction: "row" as const, gap: 16, padding: [1, 2, 3, 4], justify: "between" as const, align: "center" as const };

test("a frame gets its size, place, colour and auto layout", async () => {
  const api = fakeFigma();
  const red = { r: 1, g: 0, b: 0, a: 0.5 };
  const { frame, count } = await buildLayers(layers(node({
    name: "Page", w: 300, h: 100, layout: [row], fills: [{ stops: [{ at: 0, color: red }], angle: 0, image: "" }],
    children: [node({ name: "a", w: 10, h: 10 }), node({ name: "b", w: 10, h: 10 })],
  })), api);
  assert.equal(frame.name, "Page");
  assert.equal(count, 3);
  assert.equal(frame.layoutMode, "HORIZONTAL");
  assert.equal(frame.itemSpacing, 16);
  assert.deepEqual([frame.paddingTop, frame.paddingRight, frame.paddingBottom, frame.paddingLeft], [1, 2, 3, 4]);
  assert.equal(frame.primaryAxisAlignItems, "SPACE_BETWEEN");
  assert.equal(frame.counterAxisAlignItems, "CENTER");
  assert.deepEqual(frame.fills, [{ type: "SOLID", color: { r: 1, g: 0, b: 0 }, opacity: 0.5 }]);
});

test("fonts load before text changes, and a missing font becomes Inter with a warning", async () => {
  const api = fakeFigma(["Arial Regular", "Arial Bold", "Inter Regular", "Inter Semi Bold", "Inter Bold"]);
  const { frame, warnings } = await buildLayers(layers(node({
    children: [
      node({ kind: "text", text: [span("One", { family: "Arial", weight: 700 })] }),
      node({ kind: "text", text: [span("Two", { family: "Brandon", weight: 600 })] }),
    ],
  })), api);
  const [one, two] = frame.children as any[];
  assert.deepEqual(one.ranges[0].fontName, { family: "Arial", style: "Bold" });
  assert.deepEqual(two.ranges[0].fontName, { family: "Inter", style: "Semi Bold" });
  assert.deepEqual(warnings, ["font Brandon is not installed, Inter is used"]);
});

test("style ranges count UTF-16 units, as Figma does", async () => {
  const api = fakeFigma();
  const { frame } = await buildLayers(layers(node({ children: [node({ kind: "text", text: [span("👋 "), span("Hi", { weight: 700 })] })] })), api);
  const text = frame.children[0] as any;
  assert.equal(text.characters, "👋 Hi");
  assert.deepEqual(text.ranges.map((r: any) => [r.start, r.end]), [[0, 3], [3, 5]]);
});

test("fill and hug are set after the child is in its parent", async () => {
  const api = fakeFigma(); // The fake refuses fill for a node without an auto layout parent, like Figma.
  const { frame } = await buildLayers(layers(node({ layout: [row], children: [node({ size_x: "fill", layout: [row], size_y: "hug" })] })), api);
  const child = frame.children[0] as any;
  assert.equal(child.layoutSizingHorizontal, "FILL");
  assert.equal(child.layoutSizingVertical, "HUG");
});

test("an absolute child keeps its place", async () => {
  const api = fakeFigma();
  const { frame } = await buildLayers(layers(node({ layout: [row], children: [node({ absolute: true, x: 180, y: -8 })] })), api);
  const child = frame.children[0] as any;
  assert.equal(child.layoutPositioning, "ABSOLUTE");
  assert.deepEqual([child.x, child.y], [180, -8]);
});

test("a wrapped text keeps its width and grows down", async () => {
  const api = fakeFigma();
  const { frame } = await buildLayers(layers(node({
    children: [node({ kind: "text", w: 300, size_x: "fixed", size_y: "hug", text: [span("Long text")] }), node({ kind: "text", size_x: "hug", size_y: "hug", text: [span("Short")] })],
  })), api);
  const [long, short] = frame.children as any[];
  assert.equal(long.textAutoResize, "HEIGHT");
  assert.equal(long.width, 300);
  assert.equal(short.textAutoResize, "WIDTH_AND_HEIGHT");
});

test("pictures, drawings, borders, corners and shadows arrive", async () => {
  const api = fakeFigma();
  const black = { r: 0, g: 0, b: 0, a: 1 };
  const { frame } = await buildLayers(layers(node({
    children: [
      node({ kind: "image", fills: [{ stops: [], angle: 0, image: "image-1" }], image_fit: "fit", w: 20, h: 10 }),
      node({ kind: "vector", name: "arrow", svg: "<svg/>", w: 16, h: 16 }),
      node({ stroke: [{ color: black, widths: [0, 0, 2, 0] }], radius: [8, 8, 0, 0], shadows: [{ x: 0, y: 1, blur: 3, spread: 0, inset: false, color: black }], clip: true }),
    ],
  }), [{ id: "image-1", mime: "image/png", base64: "AQID" }]), api);
  const [picture, drawing, box] = frame.children as any[];
  assert.deepEqual(picture.fills, [{ type: "IMAGE", scaleMode: "FIT", imageHash: "hash-3" }]);
  assert.equal(drawing.name, "arrow");
  assert.deepEqual([box.strokeTopWeight, box.strokeBottomWeight, box.strokeAlign], [0, 2, "INSIDE"]);
  assert.deepEqual([box.topLeftRadius, box.bottomRightRadius], [8, 0]);
  assert.equal(box.effects[0].type, "DROP_SHADOW");
  assert.equal(box.clipsContent, true);
});

test("a gradient turns with its CSS angle", async () => {
  const api = fakeFigma();
  const stops = [{ at: 0, color: { r: 0, g: 0, b: 0, a: 1 } }, { at: 1, color: { r: 1, g: 1, b: 1, a: 1 } }];
  const { frame } = await buildLayers(layers(node({ w: 100, h: 50, fills: [{ stops, angle: 180, image: "" }, { stops, angle: 90, image: "" }] })), api);
  const start = (paint: any) => {
    // Figma: position in the gradient = first row of the matrix * (x, y, 1), with x and y from 0 to 1.
    const [a, b, c] = paint.gradientTransform[0];
    return { top: b * 0 + a * 0.5 + c, bottom: a * 0.5 + b + c, left: b * 0.5 + c, right: a + b * 0.5 + c };
  };
  const [down, right] = (frame.fills as any[]).map(start);
  assert.ok(Math.abs(down.top) < 1e-9 && Math.abs(down.bottom - 1) < 1e-9);
  assert.ok(Math.abs(right.left) < 1e-9 && Math.abs(right.right - 1) < 1e-9);
});

test("an error removes the frame that was not finished", async () => {
  const api = fakeFigma();
  api.createText = () => { throw new Error("no memory"); };
  await assert.rejects(buildLayers(layers(node({ children: [node({}), node({ kind: "text" })] })), api));
  assert.equal(api.created.every((n: any) => n.removed || n.parent?.removed), true);
});

test("the largest move of a layer is measured", async () => {
  const api = fakeFigma();
  const { shift } = await buildLayers(layers(node({ children: [node({ name: "a", x: 10, y: 10 }), node({ name: "moved", x: 40, y: 10 })] })), api, (made: any) => {
    const x = made.name === "moved" ? 43.5 : made.x;
    return { x, y: made.y, width: made.width, height: made.height };
  });
  assert.deepEqual(shift, { pixels: 3.5, layer: "moved" });
});

test("a bad picture or drawing does not stop the import", async () => {
  const api = fakeFigma();
  api.createImage = () => { throw new Error("Image is too large"); };
  const { frame, warnings } = await buildLayers(layers(node({
    children: [node({ kind: "image", name: "photo", fills: [{ stops: [], angle: 0, image: "image-1" }] }), node({ kind: "vector", name: "icon", svg: "broken" })],
  }), [{ id: "image-1", mime: "image/png", base64: "AQID" }]), api);
  assert.equal(frame.children.length, 2);
  assert.equal((frame.children[0] as any).fills[0].type, "SOLID");
  assert.deepEqual(warnings, ["Figma refused a picture: Image is too large", "icon: Figma could not read the drawing"]);
});

test("text can have a gradient", async () => {
  const api = fakeFigma();
  const stops = [{ at: 0, color: { r: 1, g: 0, b: 0, a: 1 } }, { at: 1, color: { r: 0, g: 0, b: 1, a: 1 } }];
  const { frame } = await buildLayers(layers(node({ children: [node({ kind: "text", text: [span("fast", { gradient: [{ stops, angle: 90, image: "" }] })] })] })), api);
  assert.equal((frame.children[0] as any).ranges[0].fills[0].type, "GRADIENT_LINEAR");
});

test("an update keeps the outer frame and replaces everything in it", async () => {
  const api = fakeFigma();
  const { frame } = await buildLayers(layers(node({ name: "Old", w: 300, h: 100, radius: [4, 4, 4, 4], layout: [row], children: [node({ name: "a" }), node({ name: "b" })] })), api);
  Object.assign(frame, { x: 70, y: 80 });
  const badge = node({ name: "badge", absolute: true, x: 7, y: 8 }), wide = node({ name: "wide", size_x: "fill" });
  const updated = await buildLayers(layers(node({ name: "New", w: 200, h: 50, layout: [{ ...row, direction: "column" }], children: [wide, badge] })), api, undefined, () => frame);
  assert.equal(updated.frame, frame);
  assert.equal(updated.count, 3);
  assert.deepEqual([frame.x, frame.y, frame.width, frame.height, frame.layoutMode], [70, 80, 200, 50, "VERTICAL"]);
  const [first, second] = frame.children as any[];
  assert.deepEqual([first.name, first.layoutSizingHorizontal], ["wide", "FILL"]);
  assert.deepEqual([second.name, second.layoutPositioning, second.x, second.y], ["badge", "ABSOLUTE", 7, 8]);
  assert.equal(frame.children.length, 2);
  assert.equal((frame as any).topLeftRadius, 0);
  assert.deepEqual(api.currentPage.children, [frame]);
});

test("an update that fails does not touch the old frame", async () => {
  const api = fakeFigma();
  const { frame } = await buildLayers(layers(node({ name: "Old", children: [node({ name: "a" })] })), api);
  api.createText = () => { throw new Error("no text today"); };
  await assert.rejects(buildLayers(layers(node({ children: [node({ kind: "text", text: [span("x")] })] })), api, undefined, () => frame), /no text today/);
  assert.deepEqual(api.currentPage.children, [frame]);
  assert.deepEqual([frame.name, frame.children[0].name], ["Old", "a"]);
});

test("the frame to update is chosen after the fonts are loaded", async () => {
  const api = fakeFigma(), order: string[] = [], load = api.loadFontAsync;
  api.loadFontAsync = async (f: any) => { await load(f); order.push("font"); };
  await buildLayers(layers(node({})), api, undefined, () => { order.push("choose"); return null; });
  assert.equal(order.at(-1), "choose");
});
