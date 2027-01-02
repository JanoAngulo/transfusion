// A small stand-in for Figma, for the tests. It refuses the same mistakes that Figma refuses.
import type { Node, TextSpan } from "./types.ts";

export function node(part: Partial<Node>): Node {
  return {
    kind: "frame", name: "", x: 0, y: 0, w: 10, h: 10, fills: [], stroke: [], radius: [], shadows: [], clip: false, opacity: 1,
    layout: [], size_x: "fixed", size_y: "fixed", absolute: false, text: [], text_align: "left", image_fit: "fill", svg: "", link: "", children: [], hover: [], source: "", ...part,
  };
}

export function span(text: string, part: Partial<TextSpan> = {}): TextSpan {
  return { text, family: "Inter", size: 16, weight: 400, italic: false, line_height: 0, letter_spacing: 0, color: { r: 0, g: 0, b: 0, a: 1 }, decoration: "none", gradient: [], link: "", ...part };
}

let nodes = 0;
const instances = new WeakMap<FakeNode, FakeNode[]>(); // The instances of each component.
class FakeNode {
  id = `node-${++nodes}`;
  children: FakeNode[] = [];
  parent: FakeNode | null = null;
  removed = false;
  x = 0;
  y = 0;
  width = 100;
  height = 100;
  layoutMode = "NONE";
  ranges: Record<string, unknown>[] = [];
  private sizing: Record<string, string> = {};
  private text = "";
  type: string;
  loaded: Set<string>;
  [key: string]: unknown;

  constructor(type: string, loaded: Set<string>) { this.type = type; this.loaded = loaded; }
  private data = new Map<string, string>();
  setPluginData(key: string, value: string) { this.data.set(key, value); }
  getPluginData(key: string) { return this.data.get(key) ?? ""; }
  appendChild(child: FakeNode) { this.insertChild(this.children.length, child); }
  insertChild(index: number, child: FakeNode) { 
    if (this.type === "INSTANCE" && this.overrides) throw new Error("an instance cannot get new layers");
    child.leave(); child.parent = this; this.children.splice(index, 0, child);
    this.renew();
  }
  private leave() {
    const { parent } = this;
    if (parent) parent.children = parent.children.filter((c) => c !== this);
    this.parent = null;
    parent?.renew();
  }
  // Like Figma: other layers in a component replace the ones in its instances, with their words.
  private renew(which = instances.get(this) ?? []) {
    for (const made of which) {
      made.children = this.children.map((c) => c.clone());
      for (const child of made.children) child.parent = made;
    }
  }
  createInstance(): FakeNode {
    const made = new FakeNode("INSTANCE", this.loaded);
    made.layoutMode = this.layoutMode;
    Object.assign(made, { width: this.width, height: this.height, name: this.name, fills: this.fills, reactions: this.reactions, overrides: [] });
    instances.set(this, [...(instances.get(this) ?? []), made]);
    this.renew([made]);
    let top: FakeNode = this;
    while (top.parent) top = top.parent;
    top.appendChild(made);
    return made;
  }
  async getInstancesAsync() {
    const isThere = (n: FakeNode | null): boolean => n !== null && !n.removed && (n.type === "PAGE" || isThere(n.parent));
    return (instances.get(this) ?? []).filter(isThere);
  }
  resizeWithoutConstraints(w: number, h: number) { this.resize(w, h); }
  remove() { this.leave(); this.removed = true; }
  clone(): FakeNode {
    const copy = new FakeNode(this.type, this.loaded);
    const { id, parent, children, data, ...look } = this;
    Object.assign(copy, structuredClone({ ...look, loaded: null }), { loaded: this.loaded, data: new Map(data) });
    for (const child of this.children) copy.appendChild(child.clone());
    return copy;
  }
  reactions: unknown[] = [];
  async setReactionsAsync(value: { actions: { destinationId: string; navigation?: string }[] }[]) {
    let top: FakeNode = this;
    while (top.parent) top = top.parent;
    for (const { actions: [{ destinationId, navigation }] } of value) {
      const inside = (n: FakeNode): FakeNode[] => [n, ...n.children.flatMap(inside)];
      const target = navigation === "CHANGE_TO" ? inside(top).find((c) => c.id === destinationId && c.parent?.type === "COMPONENT_SET") : top.children.find((c) => c.id === destinationId);
      if (!target) throw new Error("the destination must be a frame on the same page, or a variant");
    }
    this.reactions = value;
  }
  getStyledTextSegments() { return this.ranges; }
  findAllWithCriteria({ types, pluginData }: { types: string[]; pluginData: { keys: string[] } }): FakeNode[] {
    return this.children.flatMap((c) => [
      ...(types.includes(c.type) && pluginData.keys.some((k) => c.getPluginData(k)) ? [c] : []), ...c.findAllWithCriteria({ types, pluginData }),
    ]);
  }
  get absoluteBoundingBox(): { x: number; y: number; width: number; height: number } {
    const outer = this.parent && this.parent.type !== "PAGE" ? this.parent.absoluteBoundingBox : { x: 0, y: 0 };
    return { x: outer.x + this.x, y: outer.y + this.y, width: this.width, height: this.height };
  }
  resize(w: number, h: number) {
    if (w < 0.01 || h < 0.01) throw new Error("size must be at least 0.01");
    this.width = w; this.height = h;
  }
  private setSizing(axis: string, value: string) {
    const inLayout = this.parent !== null && this.parent.layoutMode !== "NONE";
    if (value === "FILL" && !inLayout) throw new Error("FILL needs an auto layout parent");
    if (value === "HUG" && this.layoutMode === "NONE" && this.type !== "TEXT") throw new Error("HUG needs auto layout or text");
    this.sizing[axis] = value;
  }
  get layoutSizingHorizontal() { return this.sizing.x; }
  set layoutSizingHorizontal(value: string) { this.setSizing("x", value); }
  get layoutSizingVertical() { return this.sizing.y; }
  set layoutSizingVertical(value: string) { this.setSizing("y", value); }
  get layoutPositioning() { return this.sizing.position; }
  set layoutPositioning(value: string) {
    if (this.parent === null || this.parent.layoutMode === "NONE") throw new Error("ABSOLUTE needs an auto layout parent");
    this.sizing.position = value;
  }
  get characters() { return this.text; }
  set characters(value: string) {
    if (!this.loaded.has("Inter Regular")) throw new Error("load the font first");
    this.text = value;
  }
  private range(start: number, end: number, key: string, value: unknown) {
    if (end > this.text.length || start >= end) throw new Error("range is outside the text");
    let found = this.ranges.find((r) => r.start === start && r.end === end);
    if (!found) this.ranges.push((found = { start, end }));
    found[key] = value;
  }
  setRangeFontName(s: number, e: number, v: { family: string; style: string }) {
    if (!this.loaded.has(`${v.family} ${v.style}`)) throw new Error("load the font first");
    this.range(s, e, "fontName", v);
  }
  async setRangeTextStyleIdAsync(s: number, e: number, v: string) { this.range(s, e, "textStyleId", v); }
  setRangeFontSize(s: number, e: number, v: unknown) { this.range(s, e, "fontSize", v); }
  setRangeFills(s: number, e: number, v: unknown) { this.range(s, e, "fills", v); }
  setRangeLineHeight(s: number, e: number, v: unknown) { this.range(s, e, "lineHeight", v); }
  setRangeLetterSpacing(s: number, e: number, v: unknown) { this.range(s, e, "letterSpacing", v); }
  setRangeTextDecoration(s: number, e: number, v: unknown) { this.range(s, e, "textDecoration", v); }
}

export function fakeFigma(fonts = ["Inter Regular", "Inter Bold"]): any {
  const loaded = new Set<string>(), created: FakeNode[] = [];
  const currentPage = new FakeNode("PAGE", loaded);
  currentPage.selection = [];
  // Like Figma: a new layer lies on the page until it gets another parent.
  const make = (type: string) => { const n = new FakeNode(type, loaded); created.push(n); currentPage.appendChild(n); return n; };
  const variables: any[] = [], collections: any[] = [], texts: any[] = [];
  const item = (list: any[], prefix: string, more: object) => {
    const data = new Map<string, string>(), made = { id: `${prefix}:${++nodes}`, getPluginData: (k: string) => data.get(k) ?? "", setPluginData: (k: string, v: string) => { data.set(k, v); }, ...more };
    list.push(made);
    return made;
  };
  return {
    created, currentPage, root: new FakeNode("DOCUMENT", loaded),
    variables: {
      getLocalVariablesAsync: async () => [...variables],
      getLocalVariableCollectionsAsync: async () => [...collections],
      createVariableCollection: (name: string) => item(collections, "Collection", { name, defaultModeId: "mode" }),
      createVariable: (name: string, collection: any) => {
        if (/[.{}]/.test(name)) throw new Error("invalid variable name");
        if (variables.some((v) => v.name === name && v.variableCollectionId === collection.id)) throw new Error("duplicate variable name");
        const valuesByMode: Record<string, unknown> = {};
        return item(variables, "Variable", { name, variableCollectionId: collection.id, valuesByMode, setValueForMode: (mode: string, value: unknown) => { valuesByMode[mode] = value; } });
      },
      setBoundVariableForPaint: (paint: object, field: string, variable: any) => ({ ...paint, boundVariables: { [field]: { type: "VARIABLE_ALIAS", id: variable.id } } }),
    },
    allVariables: variables, allTextStyles: texts,
    getLocalTextStylesAsync: async () => [...texts],
    createTextStyle: () => item(texts, "Style", { name: "", paragraphSpacing: 0, paragraphIndent: 0, textCase: "ORIGINAL" }),
    createFrame: () => make("FRAME"),
    createPage: () => new FakeNode("PAGE", loaded),
    createComponent: () => make("COMPONENT"),
    combineAsVariants: (parts: FakeNode[], parent: FakeNode) => {
      if (parts.some((p) => p.type !== "COMPONENT")) throw new Error("only components can be variants");
      const top = (n: FakeNode): FakeNode => (n.parent ? top(n.parent) : n);
      if (parts.some((p) => top(p) !== top(parent))) throw new Error("Grouped nodes must be in the same page as the parent");
      const set = make("COMPONENT_SET");
      parent.appendChild(set);
      for (const part of parts) set.appendChild(part);
      return set;
    },
    getNodeByIdAsync: async (id: string) => created.find((n) => n.id === id && !n.removed) ?? null,
    createText: () => make("TEXT"),
    createRectangle: () => make("RECTANGLE"),
    createNodeFromSvg: (svg: string) => { if (svg === "broken") throw new Error("bad svg"); return make("FRAME"); },
    viewport: { scrollAndZoomIntoView: () => {} },
    createImage: (bytes: Uint8Array) => ({ hash: `hash-${bytes.length}` }),
    base64Decode: (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0)),
    listAvailableFontsAsync: async () => fonts.map((f) => { const i = f.indexOf(" "); return { fontName: { family: f.slice(0, i), style: f.slice(i + 1) } }; }),
    loadFontAsync: async (f: { family: string; style: string }) => { loaded.add(`${f.family} ${f.style}`); },
  };
}
