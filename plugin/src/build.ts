// Creates Figma layers from the layer format. It makes no decisions about the layout: Blood did that.
import type { Components, Draw } from "./components.ts";
import type { Outer } from "./origin.ts";
import type { Copies, Look, Styles } from "./styles.ts";
import type { Color, Fill, Layers, Layout, Node, Stroke, TextSpan } from "./types.ts";

type Built = Outer | InstanceNode | TextNode | RectangleNode;
type Place = { x: number; y: number };
type Measure = (made: SceneNode) => Rect | null;
type Context = { api: PluginAPI; images: Map<string, string>; fonts: Fonts; warnings: string[]; count: number; placed: { made: Built; wanted: Place }[]; links: Link[]; styles: Styles | null; components: Components | null; looks: { text: TextNode; start: number; end: number; style: string }[] };
// A layer that leads to another page of the folder.
export type Link = { layer: SceneNode & ReactionMixin; page: string };

// `into` gives an old frame that gets the new content and stays where it is. It is asked at the last
// moment, when nothing can fail or change any more. `measure` tells where a layer is on the page. Only
// the tests use another one. `styles` is `null` if the owner does not want variables and text styles,
// and `components` if they do not want hover states. `job` is the page and its width.
export async function buildLayers(layers: Layers, api: PluginAPI, measure: Measure = (made) => made.absoluteBoundingBox, into: () => Outer | null = () => null, styles: Styles | null = null, copies: Copies = "none", components: Components | null = null, job = "") {
  const warnings: string[] = [];
  const fonts = await loadFonts(layers.root, api, warnings);
  const images = new Map<string, string>();
  for (const image of layers.images) {
    try {
      images.set(image.id, api.createImage(api.base64Decode(image.base64)).hash);
    } catch (error) {
      warnings.push(`Figma refused a picture: ${error instanceof Error ? error.message : error}`);
    }
  }
  const context: Context = { api, images, fonts, warnings, count: 0, placed: [], links: [], styles, components, looks: [] };
  styles?.begin(layers.colors, copies, warnings);
  await components?.prepare(layers.root, job, copies, { draw: drawer(context), imageKey: (id) => images.get(id) ?? "", styled: styles !== null, warnings });
  const fresh = api.createFrame();
  let frame: Outer = fresh;
  try {
    fillFrame(fresh, layers.root, context, { x: 0, y: 0 });
    setSizes(fresh, layers.root, false);
    await setLooks(context);
    const old = into();
    if (old) {
      moveInto(old, fresh, layers.root, context);
      fresh.remove();
      frame = old;
    }
  } catch (error) {
    fresh.remove();
    throw error;
  }
  return { frame, count: context.count, warnings, links: context.links, shift: largestShift(frame, context, measure) };
}

// Draws a variant of a component with the fonts, pictures and styles of this page.
const drawer = (page: Context): Draw => async (into, node) => {
  const context: Context = { ...page, count: 0, placed: [], links: [], looks: [], components: null };
  const fresh = page.api.createFrame();
  try {
    fillFrame(fresh, node, context, { x: 0, y: 0 });
    setSizes(fresh, node, false);
    moveInto(into, fresh, node, context);
  } finally {
    fresh.remove();
  }
  await setLooks(context);
};

// Figma sets text styles only with a pause. The layers have the same look already, so nothing moves.
async function setLooks({ looks, warnings }: Context) {
  for (const { text, start, end, style } of looks) {
    try {
      await text.setRangeTextStyleIdAsync(start, end, style);
    } catch (error) {
      warnings.push(`Figma refused a text style: ${error instanceof Error ? error.message : error}`);
      return;
    }
  }
}

// Gives an old frame the look and the layers of the new one. The old frame itself stays, because
// prototype links and comments belong to it.
function moveInto(old: Outer, fresh: FrameNode, root: Node, context: Context) {
  const before = [...old.children], made = [...fresh.children] as Built[];
  if (old.layoutMode === "HORIZONTAL") old.layoutWrap = "NO_WRAP";
  if (old.layoutMode !== "NONE") for (const limit of ["minWidth", "maxWidth", "minHeight", "maxHeight"] as const) if (old[limit]) old[limit] = null;
  old.layoutMode = "NONE";
  old.strokes = [];
  old.effects = [];
  old.rotation = 0;
  old.blendMode = "PASS_THROUGH";
  old.topLeftRadius = old.topRightRadius = old.bottomRightRadius = old.bottomLeftRadius = 0;
  context.count -= 1; // The outer frame is counted already.
  fillFrame(old, { ...root, children: [] }, context, { x: 0, y: 0 });
  for (const child of before) child.remove();
  made.forEach((layer, i) => {
    old.appendChild(layer);
    settle(layer, root.children[i], old); // A layer forgets its place in the layout when it moves.
  });
  setSizes(old, root, false);
}

// How far the layers are from their place in the browser. Auto layout in Figma can move them, because
// Figma and the browser do not measure text in exactly the same way.
function largestShift(frame: Outer, context: Context, measure: Measure) {
  const shift = { pixels: 0, layer: "" };
  const origin = measure(frame);
  if (!origin) return shift;
  for (const { made, wanted } of context.placed) {
    const place = measure(made);
    if (!place) continue;
    const pixels = Math.max(Math.abs(place.x - origin.x - wanted.x), Math.abs(place.y - origin.y - wanted.y));
    if (pixels > shift.pixels) Object.assign(shift, { pixels: Math.round(pixels * 10) / 10, layer: made.name });
  }
  return shift;
}

// ---- Layers --------------------------------------------------------------------------------

function buildChild(node: Node, parent: Outer, context: Context, parentPlace: Place) {
  const { api } = context;
  const instance = instanceOf(node, context);
  let made: Built;
  if (instance) made = instance;
  else if (node.kind === "text") made = api.createText();
  else if (node.kind === "image") made = api.createRectangle();
  else if (node.kind === "vector") made = drawing(node, context);
  else made = api.createFrame();
  // From here on, the page frame holds the layer. If an error happens, both go away together.
  parent.appendChild(made);
  const wanted = { x: parentPlace.x + node.x, y: parentPlace.y + node.y };
  context.placed.push({ made, wanted });
  if (node.link) context.links.push({ layer: made, page: node.link });

  if (instance) context.count += 1;
  else if (node.kind === "text") fillText(made as TextNode, node, context);
  else if (node.kind === "image") fillBox(made as RectangleNode, node, context);
  else if (node.kind === "frame") fillFrame(made as FrameNode, node, context, wanted);
  else {
    context.count += 1;
    made.name = node.name;
    made.opacity = node.opacity;
  }

  settle(made, node, parent);
}

function instanceOf(node: Node, { components, warnings }: Context): InstanceNode | null {
  if (!node.hover.length) return null;
  try {
    return components?.instance(node) ?? null;
  } catch (error) {
    warnings.push(`Figma refused a component: ${error instanceof Error ? error.message : error}`);
    return null;
  }
}

// The size and the place of a layer in its parent.
function settle(made: Built, node: Node, parent: Outer) {
  const inLayout = parent.layoutMode !== "NONE";
  if (inLayout && node.absolute) made.layoutPositioning = "ABSOLUTE";
  setSizes(made, node, inLayout && !node.absolute);
  if (!inLayout || node.absolute) {
    made.x = node.x;
    made.y = node.y;
  }
}

function drawing(node: Node, { api, warnings }: Context): FrameNode {
  try {
    return api.createNodeFromSvg(node.svg);
  } catch {
    warnings.push(`${node.name}: Figma could not read the drawing`);
    return api.createFrame();
  }
}

function fillFrame(frame: Outer, node: Node, context: Context, place: Place) {
  fillBox(frame, node, context);
  frame.clipsContent = node.clip;
  // The layout comes before the children: a child can only fill a parent that has one.
  if (node.layout.length) setLayout(frame, node.layout[0]);
  for (const child of node.children) buildChild(child, frame, context, place);
}

function setLayout(frame: Outer, layout: Layout) {
  const justify = { start: "MIN", center: "CENTER", end: "MAX", between: "SPACE_BETWEEN" } as const;
  const align = { start: "MIN", center: "CENTER", end: "MAX", baseline: "BASELINE" } as const;
  frame.layoutMode = layout.direction === "row" ? "HORIZONTAL" : "VERTICAL";
  frame.itemSpacing = layout.gap;
  [frame.paddingTop, frame.paddingRight, frame.paddingBottom, frame.paddingLeft] = layout.padding;
  frame.primaryAxisAlignItems = justify[layout.justify];
  frame.counterAxisAlignItems = align[layout.align];
}

function setSizes(made: Built, node: Node, canFill: boolean) {
  const width = Math.max(node.w, 0.01), height = Math.max(node.h, 0.01);
  const sizeX = node.size_x === "fill" && !canFill ? "fixed" : node.size_x;
  const sizeY = node.size_y === "fill" && !canFill ? "fixed" : node.size_y;
  if (node.kind === "text") {
    const text = made as TextNode;
    if (sizeX === "hug") text.textAutoResize = "WIDTH_AND_HEIGHT";
    else {
      text.resize(width, height);
      text.textAutoResize = "HEIGHT";
      if (sizeX === "fill") text.layoutSizingHorizontal = "FILL";
    }
    return;
  }
  const box = made as FrameNode;
  const hugs = node.kind === "frame" && node.layout.length > 0;
  if (hugs) {
    // A new auto layout hugs its content. It must be fixed first, or it ignores the size.
    box.layoutSizingHorizontal = "FIXED";
    box.layoutSizingVertical = "FIXED";
  }
  box.resize(width, height);
  if (sizeX === "fill") box.layoutSizingHorizontal = "FILL";
  else if (sizeX === "hug" && hugs) box.layoutSizingHorizontal = "HUG";
  if (sizeY === "fill") box.layoutSizingVertical = "FILL";
  else if (sizeY === "hug" && hugs) box.layoutSizingVertical = "HUG";
}

// ---- Boxes ---------------------------------------------------------------------------------

function fillBox(box: Outer | RectangleNode, node: Node, context: Context) {
  context.count += 1;
  box.name = node.name;
  box.opacity = node.opacity;
  box.fills = node.fills.map((fill) => (fill.image ? picturePaint(fill.image, node, context) : paintOf(fill, node.w, node.h, context)));
  if (node.stroke.length) setStroke(box, node.stroke[0], context);
  if (node.radius.length) [box.topLeftRadius, box.topRightRadius, box.bottomRightRadius, box.bottomLeftRadius] = node.radius;
  if (node.shadows.length) {
    box.effects = node.shadows.map((s) => ({
      type: s.inset ? "INNER_SHADOW" : "DROP_SHADOW", color: s.color, offset: { x: s.x, y: s.y },
      radius: s.blur, spread: s.spread, visible: true, blendMode: "NORMAL",
    }));
  }
}

function picturePaint(id: string, node: Node, { images }: Context): Paint {
  const imageHash = images.get(id);
  // Grey shows where a picture belongs that Figma refused.
  if (!imageHash) return solid({ r: 0.85, g: 0.85, b: 0.85, a: 1 });
  return { type: "IMAGE", scaleMode: node.image_fit === "fit" ? "FIT" : "FILL", imageHash };
}

function setStroke(box: Outer | RectangleNode, stroke: Stroke, context: Context) {
  box.strokes = [shared(stroke.color, context)];
  box.strokeAlign = "INSIDE";
  [box.strokeTopWeight, box.strokeRightWeight, box.strokeBottomWeight, box.strokeLeftWeight] = stroke.widths;
}

const solid = ({ r, g, b, a }: Color): SolidPaint => ({ type: "SOLID", color: { r, g, b }, opacity: a });

// The same, with its variable if the owner wants them.
const shared = (color: Color, { styles }: Context): SolidPaint => styles?.paint(solid(color)) ?? solid(color);

function paintOf(fill: Fill, w: number, h: number, context: Context): Paint {
  if (fill.stops.length === 1) return shared(fill.stops[0].color, context);
  const gradientStops = fill.stops.map((s) => ({ position: Math.min(Math.max(s.at, 0), 1), color: s.color }));
  return { type: "GRADIENT_LINEAR", gradientStops, gradientTransform: gradientMatrix(fill.angle, w, h) };
}

// The first row turns a point of the box (0 to 1) into its place on the gradient line. CSS makes that
// line so long that the first and the last colour touch the corners.
function gradientMatrix(degrees: number, w: number, h: number): Transform {
  const angle = (degrees * Math.PI) / 180;
  const dx = Math.sin(angle), dy = -Math.cos(angle);
  const length = Math.abs(w * dx) + Math.abs(h * dy) || 1;
  const a = (w * dx) / length, b = (h * dy) / length;
  return [[a, b, 0.5 - (a + b) / 2], [-b, a, 0.5 - (a - b) / 2]];
}

// ---- Text ----------------------------------------------------------------------------------

function fillText(text: TextNode, node: Node, context: Context) {
  context.count += 1;
  text.characters = node.text.map((s) => s.text).join("");
  let start = 0;
  for (const span of node.text) {
    const end = start + span.text.length; // JavaScript and Figma both count UTF-16 units.
    if (end === start) continue;
    const look: Look = {
      fontName: context.fonts.pick(span), fontSize: Math.max(span.size, 1),
      lineHeight: span.line_height > 0 ? { unit: "PIXELS", value: span.line_height } : { unit: "AUTO" },
      letterSpacing: { unit: "PIXELS", value: span.letter_spacing },
      textDecoration: ({ none: "NONE", underline: "UNDERLINE", strikethrough: "STRIKETHROUGH" } as const)[span.decoration],
    };
    text.setRangeFontName(start, end, look.fontName);
    text.setRangeFontSize(start, end, look.fontSize);
    text.setRangeFills(start, end, [span.gradient.length ? paintOf(span.gradient[0], node.w, node.h, context) : shared(span.color, context)]);
    text.setRangeLineHeight(start, end, look.lineHeight);
    text.setRangeLetterSpacing(start, end, look.letterSpacing);
    if (span.decoration !== "none") text.setRangeTextDecoration(start, end, look.textDecoration);
    const style = context.styles?.text(look);
    if (style) context.looks.push({ text, start, end, style });
    start = end;
  }
  text.textAlignHorizontal = ({ left: "LEFT", center: "CENTER", right: "RIGHT", justified: "JUSTIFIED" } as const)[node.text_align];
  // The name comes last, because Figma renames a text layer when its text changes.
  text.name = node.name || text.characters.slice(0, 40);
  text.opacity = node.opacity;
}

type Fonts = { pick: (span: TextSpan) => FontName };

const WEIGHTS: [RegExp, number][] = [
  [/thin|hairline/, 100], [/extralight|ultralight/, 200], [/semilight|light/, 300], [/medium/, 500],
  [/semibold|demibold|demi/, 600], [/extrabold|ultrabold/, 800], [/black|heavy/, 900], [/bold/, 700],
];

function weightOf(style: string): number {
  const plain = style.toLowerCase().replace(/[\s-]/g, "");
  return WEIGHTS.find(([name]) => name.test(plain))?.[1] ?? 400;
}

async function loadFonts(root: Node, api: PluginAPI, warnings: string[]): Promise<Fonts> {
  const families = new Map<string, FontName[]>();
  for (const { fontName } of await api.listAvailableFontsAsync()) {
    const key = fontName.family.toLowerCase();
    families.set(key, [...(families.get(key) ?? []), fontName]);
  }
  const pick = (span: TextSpan): FontName => {
    const styles = families.get(span.family.toLowerCase()) ?? families.get("inter") ?? [];
    const distance = (font: FontName) =>
      Math.abs(weightOf(font.style) - span.weight)
      + (/italic|oblique/i.test(font.style) === span.italic ? 0 : 1000)
      + (/condensed|narrow|compressed|expanded/i.test(font.style) ? 5000 : 0);
    return styles.reduce((best, font) => (distance(font) < distance(best) ? font : best), styles[0] ?? { family: "Inter", style: "Regular" });
  };
  // A new text layer uses Inter Regular, so Figma wants it even if the page does not use it.
  const needed = new Map([["Inter Regular", { family: "Inter", style: "Regular" }]]);
  const visit = (node: Node) => {
    node.hover.forEach(visit);
    for (const span of node.text) {
      if (!families.has(span.family.toLowerCase())) {
        const message = `font ${span.family} is not installed, Inter is used`;
        if (!warnings.includes(message)) warnings.push(message);
      }
      const font = pick(span);
      needed.set(`${font.family} ${font.style}`, font);
    }
    node.children.forEach(visit);
  };
  visit(root);
  await Promise.all([...needed.values()].map((font) => api.loadFontAsync(font)));
  return { pick };
}
