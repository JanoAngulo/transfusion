// Buttons with a hover look become components with a Default and a Hover variant. Equal buttons share one.
import { CHANGE_TO, fingerprint, hashOf, hasOwnLook, HOVER } from "./origin.ts";
import type { Box } from "./places.ts";
import type { Copies } from "./styles.ts";
import type { Node } from "./types.ts";

// Gives a component the look and the layers of the node. The component itself stays.
export type Draw = (into: ComponentNode, node: Node) => Promise<void>;
export type Tools = { draw: Draw; imageKey: (id: string) => string; styled: boolean; warnings: string[] };

// `prints` tell later if the owner changed a variant. `jobs` are the widths and pages that use the set.
type Entry = { id: string; normal: string; hover: string; name: string; source: string; look: string; prints: [string, string]; jobs: string[] };
type Saved = { frame: string; sets: Entry[] };
type Item = { entry: Entry; set: ComponentSetNode; normal: ComponentNode; hover: ComponentNode; asked: string | null; isNew: boolean };

const GAP = 24, AWAY = 100;
const WORDS = "Button"; // Stands in the component, so that every instance has its own words.

// ---- Looks ---------------------------------------------------------------------------------

const textsOf = (node: Node): Node[] => (node.kind === "text" ? [node] : node.children.flatMap(textsOf));
const wordsOf = (node: Node) => textsOf(node).map((text) => text.text.map((span) => span.text).join(""));

// An instance can only change the words of a text with one style. Both variants must have the same ones.
const canShareWords = (node: Node) =>
  [node, node.hover[0]].every((look) => textsOf(look).every((text) => text.text.length === 1)) && wordsOf(node).join("\n") === wordsOf(node.hover[0]).join("\n");

// A box around one text, without free space, looks the same with every alignment. As centred ones,
// `<a>` and `<button>` with the same class share a component.
function centred(look: Node): Node {
  const [text] = look.children;
  if (look.size_x !== "hug" || look.size_y !== "hug" || look.children.length !== 1 || text.kind !== "text" || text.size_x !== "hug") return look;
  return {
    ...look, layout: look.layout.map((layout) => ({ ...layout, justify: "center", align: "center" })),
    children: [{ ...text, text_align: "center" }],
  };
}

// The same for all buttons that can share a component: everything but the words, the names and the
// sizes that follow from the words.
export function lookOf(node: Node, imageKey: (id: string) => string, styled: boolean): string {
  const keepsWords = !canShareWords(node);
  const plain = (n: Node, isOuter: boolean, isPlaced: boolean): unknown => {
    const { name, link, source, hover, x, y, w, size_x, size_y, absolute, children, text, fills, ...rest } = n;
    return {
      ...rest,
      ...(isOuter ? {} : { size_x, size_y, absolute }),
      ...(isOuter || size_x !== "fixed" ? {} : { w }),
      ...(isPlaced ? {} : { x, y }),
      fills: fills.map((fill) => ({ ...fill, image: fill.image && imageKey(fill.image) })),
      text: text.map(({ link: _, text: words, ...look }) => (keepsWords ? { ...look, words } : look)),
      children: children.map((child) => plain(child, false, n.layout.length > 0 && !child.absolute)),
    };
  };
  const [hover] = node.hover;
  const wider = Math.round(hover.w - node.w);
  const round = (_: string, value: unknown) => (typeof value === "number" ? Math.round(value * 10) / 10 : value);
  return hashOf(JSON.stringify([styled, wider, plain(centred(node), true, true), plain(centred(hover), true, true)], round));
}

// One variant as it is drawn. Links belong to the instances.
function variantOf(look: Node, name: string, sharesWords: boolean): Node {
  const clean = (n: Node): Node => ({
    ...n, link: "", hover: [], children: n.children.map(clean),
    text: n.text.map((span) => ({ ...span, link: "", text: sharesWords ? WORDS : span.text })),
  });
  return { ...clean(centred(look)), name, x: 0, y: 0, absolute: false };
}

const textLayers = (node: SceneNode): TextNode[] =>
  (node.type === "TEXT" ? [node] : "children" in node ? node.children.flatMap(textLayers) : []);

// ---- Components ----------------------------------------------------------------------------

// An update resets the name and the prototype settings of a variant too, so they count here.
const printOf = (variant: ComponentNode) => `${fingerprint(variant)} ${hashOf(JSON.stringify([variant.name, variant.reactions]))}`;
const printsOf = ({ normal, hover }: Pick<Item, "normal" | "hover">): [string, string] => [printOf(normal), printOf(hover)];

export class Components {
  #api: PluginAPI;
  #folder: string;
  #page: PageNode;
  #frame: FrameNode | null = null;
  #oldWidth = 0;
  #items: Item[] = [];
  #ready = new Map<string, Item>(); // The looks of this import.
  #looks = new Map<Node, string>();
  // Runs around the change of a component that has instances already.
  around: () => () => void = () => () => {};

  static async load(api: PluginAPI, folder: string, page: PageNode): Promise<Components> {
    const made = new Components(api, folder, page);
    await made.#load();
    return made;
  }

  private constructor(api: PluginAPI, folder: string, page: PageNode) {
    this.#api = api;
    this.#folder = folder;
    this.#page = page;
  }

  async #load() {
    let saved: Saved = { frame: "", sets: [] };
    try { saved = { ...saved, ...JSON.parse(this.#api.root.getPluginData(`components ${this.#folder}`)) }; } catch { /* The first import of this folder. */ }
    // The owner can move them to another page of the file, so they are found by their number.
    const find = async (id: string) => {
      const node = id ? await this.#api.getNodeByIdAsync(id) : null;
      return node && !node.removed ? node : null;
    };
    const frame = await find(saved.frame);
    if (frame?.type === "FRAME") {
      this.#frame = frame;
      this.#oldWidth = frame.width;
    }
    for (const entry of saved.sets) {
      const [set, normal, hover] = await Promise.all([find(entry.id), find(entry.normal), find(entry.hover)]);
      if (set?.type !== "COMPONENT_SET" || normal?.type !== "COMPONENT" || hover?.type !== "COMPONENT" || normal.parent?.id !== set.id || hover.parent?.id !== set.id) continue;
      this.#items.push({ entry, set, normal, hover, asked: null, isNew: false });
    }
  }

  #isChanged(item: Item) {
    return printsOf(item).join() !== item.entry.prints.join();
  }

  // The names of those that the owner changed by hand. The owner is asked about them.
  changed(): string[] {
    return this.#items.flatMap((item) => {
      if (!this.#isChanged(item)) return [];
      item.asked = printsOf(item).join();
      return [item.set.name];
    });
  }

  // Makes or updates the components of one page. Must come before its layers.
  async prepare(root: Node, job: string, copies: Copies, tools: Tools) {
    const wanted = new Map<string, Node>();
    const visit = (node: Node) => {
      if (node.hover.length) {
        const look = lookOf(node, tools.imageKey, tools.styled);
        this.#looks.set(node, look);
        if (!wanted.has(look)) wanted.set(look, node);
      }
      node.children.forEach(visit);
    };
    visit(root);
    const mine = this.#items.filter(({ entry }) => entry.jobs.includes(job));
    const claimed = new Set<Item>(this.#ready.values());
    const take = (look: string, item: Item) => { this.#ready.set(look, item); claimed.add(item); };
    // Equal ones come first. Otherwise a new look could take the component of another button.
    for (const look of wanted.keys()) {
      if (this.#ready.has(look)) continue;
      const equal = this.#items.find((item) => item.entry.look === look && !claimed.has(item) && !this.#isChanged(item));
      if (equal) take(look, equal);
    }
    for (const [look, node] of wanted) {
      if (this.#ready.has(look)) continue;
      try {
        const old = [...this.#items.filter(({ entry }) => entry.look === look), ...mine.filter(({ entry }) => entry.source === node.source)].filter((item) => !claimed.has(item));
        let item: Item | null = null;
        for (const candidate of copies === "none" ? old : []) if (await this.#mayReplace(candidate, node)) { item = candidate; break; }
        // One that the owner changed, and that stays, is not followed any more.
        for (const other of old) if (other !== item && this.#isChanged(other)) this.#items.splice(this.#items.indexOf(other), 1);
        take(look, await (item ? this.#update(item, node, tools) : this.#create(node, tools)));
        this.#ready.get(look)!.entry.look = look;
      } catch (error) {
        const warning = `Figma refused a component: ${error instanceof Error ? error.message : error}`;
        if (!tools.warnings.includes(warning)) tools.warnings.push(warning);
      }
    }
    for (const { entry } of mine) entry.jobs = entry.jobs.filter((other) => other !== job);
    for (const look of wanted.keys()) this.#ready.get(look)?.entry.jobs.push(job);
  }

  async #mayReplace(item: Item, node: Node): Promise<boolean> {
    if (this.#isChanged(item) && printsOf(item).join() !== item.asked) return false;
    // Figma forgets what the owner changed inside an instance when the layers of its component change.
    const safe = ["characters", "styledTextSegments", "width", "height"], words = wordsOf(node), isShared = canShareWords(node);
    return (await this.#instances(item)).every((made) => {
      const texts = textLayers(made);
      const fieldsOf = (layer: SceneNode): readonly string[] => made.overrides.find(({ id }) => id === layer.id)?.overriddenFields ?? [];
      return texts.length === words.length && texts.every((text, i) => (isShared || text.characters === words[i]) && !hasOwnLook(text, fieldsOf(text)))
        && made.overrides.every(({ id, overriddenFields }) => id === made.id || overriddenFields.every((field) => safe.includes(field)));
    });
  }

  async #instances({ normal, hover }: Item): Promise<InstanceNode[]> {
    return [...(await normal.getInstancesAsync()), ...(await hover.getInstancesAsync())];
  }

  async #update(item: Item, node: Node, tools: Tools): Promise<Item> {
    const before = (await this.#instances(item)).map((made) => ({ made, words: textLayers(made).map((text) => text.characters) }));
    const done = this.around();
    item.entry.look = ""; // After an error, no button may use it as it is.
    try {
      await this.#fill(item, node, tools);
    } finally {
      // The words of other pages. They need the new font, and it is loaded. See `#mayReplace` for the rest.
      if (canShareWords(node)) for (const { made, words } of before) textLayers(made).forEach((text, i) => { if (i < words.length) text.characters = words[i]; });
      item.entry.prints = printsOf(item);
      done();
    }
    return item;
  }

  async #create(node: Node, tools: Tools): Promise<Item> {
    const isFirst = !this.#frame || this.#frame.removed;
    const normal = this.#api.createComponent(), hover = this.#api.createComponent();
    let set: ComponentSetNode | null = null;
    try {
      const frame = isFirst ? this.#newFrame() : this.#frame!;
      // Figma combines only parts on the page of the frame, and the owner can have moved that one.
      for (const part of [normal, hover]) frame.appendChild(part);
      set = this.#api.combineAsVariants([normal, hover], frame);
      const taken = new Set(frame.children.filter((other) => other !== set).map((other) => other.name));
      set.name = node.name;
      for (let i = 2; taken.has(set.name); i += 1) set.name = `${node.name} ${i}`;
      const entry: Entry = { id: set.id, normal: normal.id, hover: hover.id, name: set.name, source: node.source, look: "", prints: ["", ""], jobs: [] };
      const item: Item = { entry, set, normal, hover, asked: null, isNew: true };
      await this.#fill(item, node, tools);
      this.#items.push(item);
      return item;
    } catch (error) {
      for (const part of [normal, hover, set]) if (part && !part.removed) part.remove();
      if (isFirst && this.#frame) {
        this.#frame.remove();
        this.#frame = null;
      }
      throw error;
    }
  }

  #newFrame(): FrameNode {
    const frame = this.#api.createFrame();
    this.#page.appendChild(frame);
    this.#frame = frame;
    this.#oldWidth = 0;
    frame.name = "Components";
    frame.fills = [{ type: "SOLID", color: { r: 1, g: 1, b: 1 } }];
    frame.layoutMode = "VERTICAL";
    frame.layoutSizingHorizontal = "HUG";
    frame.layoutSizingVertical = "HUG";
    frame.itemSpacing = frame.paddingTop = frame.paddingRight = frame.paddingBottom = frame.paddingLeft = 48;
    return frame;
  }

  async #fill(item: Item, node: Node, { draw }: Tools) {
    const { entry, set, normal, hover } = item, shares = canShareWords(node);
    for (const [variant, look, name] of [[normal, node, "State=Default"], [hover, node.hover[0], "State=Hover"]] as const) {
      await draw(variant, variantOf(look, name, shares));
      variant.name = name;
      // Figma finds the words of an instance in the other variant by the name of the layer.
      textLayers(variant).forEach((text, i) => { text.name = i ? `Label ${i + 1}` : "Label"; });
    }
    await hover.setReactionsAsync([]);
    normal.x = normal.y = hover.y = GAP;
    hover.x = GAP + normal.width + GAP;
    set.resizeWithoutConstraints(hover.x + hover.width + GAP, Math.max(normal.height, hover.height) + 2 * GAP);
    await normal.setReactionsAsync([{ trigger: { type: "ON_HOVER" }, actions: [{ type: "NODE", destinationId: hover.id, navigation: CHANGE_TO, transition: null }] }]);
    entry.source = node.source;
    entry.prints = printsOf(item);
  }

  // The instance for a button, or `null` if it must be built from normal layers.
  instance(node: Node): InstanceNode | null {
    const item = this.#ready.get(this.#looks.get(node) ?? "");
    if (!item) return null;
    const made = item.normal.createInstance();
    made.name = node.name;
    made.setPluginData(HOVER, item.hover.id);
    if (canShareWords(node)) {
      const words = wordsOf(node);
      textLayers(made).forEach((text, i) => { text.characters = words[i]; });
    }
    return made;
  }

  // Removes what nobody uses, and finds a place for a new frame. `pages` is the space of the folder's frames.
  async end(copies: Copies, pages: Box | null) {
    for (const item of [...this.#items]) {
      const isTouched = item.set.name !== item.entry.name || item.set.children.length > 2 || this.#isChanged(item);
      if (isTouched || (copies !== "none" && !item.isNew) || (await this.#instances(item)).length) continue;
      item.set.remove();
      this.#items.splice(this.#items.indexOf(item), 1);
    }
    const frame = this.#frame;
    if (frame && !frame.removed) {
      if (!this.#oldWidth && !frame.children.length) frame.remove();
      else if (!this.#oldWidth) this.#place(frame, pages);
      else if (frame.width > this.#oldWidth) frame.x -= frame.width - this.#oldWidth; // The pages are on its right.
    }
    const saved: Saved = { frame: frame && !frame.removed ? frame.id : "", sets: this.#items.map(({ entry }) => entry) };
    this.#api.root.setPluginData(`components ${this.#folder}`, JSON.stringify(saved));
  }

  #place(frame: FrameNode, pages: Box | null) {
    const others = this.#page.children.filter((node) => node !== frame).map((node) => node.absoluteBoundingBox ?? node);
    const top = pages?.y ?? 0;
    let x = (pages?.x ?? 0) - AWAY - frame.width;
    const covers = (o: Box) => x < o.x + o.width && o.x < x + frame.width && top < o.y + o.height && o.y < top + frame.height;
    for (let hit; (hit = others.find(covers)); ) x = hit.x - AWAY - frame.width;
    frame.x = x;
    frame.y = top;
  }
}
