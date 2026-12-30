// Imported frames remember which page they come from, so that a later import can update them.
export type Source = { folder: string; page: string; width: number };
// `name` is the name that the plugin gave, and is empty if the owner gave another one. `print` tells
// later if the owner changed something in the frame.
// `title` is the <title> of the page, because two folders can have the same name.
export type Origin = Source & { title: string; name: string; print: string };
export type Outer = FrameNode | ComponentNode;

const KEY = "origin"; // Figma shows this data only to this plugin.
const LINK = "link"; // The frame that a layer leads to, if the plugin made the link.

export function writeOrigin(frame: Outer, { folder, page, width }: Source, title: string, name = frame.name) {
  const origin: Origin = { folder, page, width, title, name, print: fingerprint(frame) };
  frame.setPluginData(KEY, JSON.stringify(origin));
}

export function readOrigin(frame: Outer): Origin | null {
  try {
    const origin = JSON.parse(frame.getPluginData(KEY));
    return typeof origin?.page === "string" ? origin : null;
  } catch {
    return null;
  }
}

// Everything that a person can change on a layer. A property that is not in this list can be lost in an
// update without a question, so the list is long on purpose.
const LAYER = [
  "type", "name", "visible", "locked", "x", "y", "constraints", "reactions", "exportSettings", "layoutPositioning", "layoutAlign", "layoutGrow",
  "layoutSizingHorizontal", "layoutSizingVertical", "componentPropertyReferences", "layoutGrids", "gridStyleId", "overflowDirection",
];
const CONTENT = [
  "width", "height", "rotation", "opacity", "blendMode", "isMask", "effects", "effectStyleId", "fills", "fillStyleId", "strokes", "strokeStyleId",
  "strokeWeight", "strokeTopWeight", "strokeRightWeight", "strokeBottomWeight", "strokeLeftWeight", "strokeAlign", "strokeCap", "strokeJoin", "dashPattern",
  "topLeftRadius", "topRightRadius", "bottomRightRadius", "bottomLeftRadius", "cornerSmoothing", "clipsContent", "layoutMode", "layoutWrap",
  "primaryAxisAlignItems", "counterAxisAlignItems", "counterAxisAlignContent", "itemSpacing", "counterAxisSpacing", "itemReverseZIndex", "strokesIncludedInLayout",
  "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "minWidth", "maxWidth", "minHeight", "maxHeight", "boundVariables", "vectorPaths",
  "characters", "textStyleId", "textAlignHorizontal", "textAlignVertical", "textAutoResize", "textTruncation", "maxLines", "paragraphIndent", "paragraphSpacing",
];
const WORDS = [
  "fontName", "fontSize", "fills", "fillStyleId", "textStyleId", "lineHeight", "letterSpacing", "textDecoration", "textCase", "hyperlink",
  "listOptions", "indentation", "openTypeFeatures", "boundVariables",
] as const;
const PIXELS = new Set(["x", "y", "width", "height"]);

// The browser types have a `Navigation` too, and TypeScript takes that one.
const NAVIGATE = "NAVIGATE" as unknown as Navigation;

export async function setLink(layer: SceneNode & ReactionMixin, target: Outer) {
  await layer.setReactionsAsync([{ trigger: { type: "ON_CLICK" }, actions: [{ type: "NODE", destinationId: target.id, navigation: NAVIGATE, transition: null }] }]);
  layer.setPluginData(LINK, target.id);
}

// The links of a layer without the one of the plugin, which comes back with every update. If the owner
// removed or changed that one, it counts.
function ownLinks(node: SceneNode, links: readonly Reaction[]): unknown {
  const target = node.getPluginData(LINK);
  if (!target) return links;
  if (links.length !== 1) return ["changed", ...links];
  const [{ trigger, actions }] = links, action = actions?.length === 1 ? actions[0] : null;
  const isSame = trigger?.type === "ON_CLICK" && action?.type === "NODE" && action.navigation === NAVIGATE && !action.transition
    && (action.destinationId === target || action.destinationId === null); // `null` if the target was deleted.
  return isSame ? [] : links;
}

// A short number for everything that a person would see as a change. For the outer frame, `LAYER` does
// not count: an update keeps its place, its links and its name.
export function fingerprint(frame: Outer): string {
  let hash = 5381;
  const add = (value: unknown) => {
    // Figma gives a symbol for "mixed", and numbers with small errors.
    // A colour with a variable counts by its variable. The value belongs to the variable, see `styles.ts`.
    const simple = (_: string, v: any) => (typeof v === "number" ? Math.round(v * 100) / 100 : v?.boundVariables?.color ? { ...v, color: undefined } : v);
    const text = typeof value === "symbol" ? "mixed" : JSON.stringify(value, simple) ?? "";
    for (let i = 0; i < text.length; i += 1) hash = (Math.imul(hash, 33) ^ text.charCodeAt(i)) >>> 0;
    hash = Math.imul(hash, 33) >>> 0; // Keeps "1", "2" and "12", "" apart.
  };
  const visit = (node: SceneNode, isOuter: boolean) => {
    for (const key of isOuter ? CONTENT : [...LAYER, ...CONTENT]) {
      let value: unknown;
      try { value = (node as unknown as Record<string, unknown>)[key]; } catch { /* Not every layer has every property. */ }
      if (key === "reactions" && Array.isArray(value)) value = ownLinks(node, value);
      add(PIXELS.has(key) ? Math.round(value as number) : value);
    }
    if (node.type === "TEXT") add(node.getStyledTextSegments([...WORDS]));
    if ("children" in node) {
      add(node.children.length);
      for (const child of node.children) visit(child, false);
    }
  };
  visit(frame, true);
  return hash.toString(36);
}

export const isChanged = (frame: Outer): boolean => readOrigin(frame)?.print !== fingerprint(frame);

export function importedFrames(page: PageNode): Outer[] {
  const found = page.findAllWithCriteria({ types: ["FRAME", "COMPONENT"], pluginData: { keys: [KEY] } });
  return found.filter((frame) => {
    // Figma does not let a plugin change the inside of an instance.
    for (let up = frame.parent; up; up = up.parent) if (up.type === "INSTANCE") return false;
    return readOrigin(frame) !== null;
  });
}

export function isFrom(frame: Outer, source: Partial<Source>): boolean {
  const origin = readOrigin(frame);
  return origin !== null && (Object.keys(source) as (keyof Source)[]).every((key) => origin[key] === source[key]);
}

// The frame to update, and how many others would fit equally well. A frame that the owner renamed,
// such as "v1 approved", is the last choice.
export function findFrames(page: PageNode, source: Source): { best: Outer | null; equal: number } {
  const place = (frame: Outer) => frame.absoluteBoundingBox ?? { x: frame.x, y: frame.y };
  const found = importedFrames(page)
    .filter((frame) => isFrom(frame, source))
    .map((frame) => ({ frame, rank: (readOrigin(frame)!.name === frame.name ? 0 : 2) + Number(isChanged(frame)), ...place(frame) }))
    .sort((a, b) => a.rank - b.rank || a.y - b.y || a.x - b.x);
  return { best: found[0]?.frame ?? null, equal: found.filter((f) => f.rank === found[0].rank).length };
}
