// Colours become variables and text looks become text styles. An equal one of the file comes first.
import type { NamedColor } from "./types.ts";

export type Copies = "none" | "asked" | "all";
export type Look = { fontName: FontName; fontSize: number; lineHeight: LineHeight; letterSpacing: LetterSpacing; textDecoration: TextDecoration };
type Item = { id: string; name: string } & PluginDataMixin;
// `value` is what the plugin saw at the last import. Something else means that the owner changed it.
type Entry = { id: string; value: string };
type Saved = { colors: Record<string, Entry>; texts: Record<string, Entry> };
type Tools<T, V> = { keyOf: (item: T) => string | null; write: (item: T, value: V) => void; create: (name: string) => T };

const OWNER = "folder"; // Marks what the plugin made, with the folder that it was made for.

const hexOf = ({ r, g, b }: RGB) => `#${[r, g, b].map((part) => Math.round(part * 255).toString(16).padStart(2, "0")).join("")}`;
const round = (value: number) => Math.round(value * 100) / 100;
const lookKey = ({ fontName, fontSize, lineHeight, letterSpacing, textDecoration }: Look) =>
  [fontName.family, fontName.style, round(fontSize), lineHeight.unit === "AUTO" ? "AUTO" : `${round(lineHeight.value)} ${lineHeight.unit}`,
    round(letterSpacing.value) ? `${round(letterSpacing.value)} ${letterSpacing.unit}` : "0", textDecoration].join("|");

// All variables or all text styles, with the ones that belong to this folder. A `source` is the name of
// a colour in the CSS, or the value itself.
class Shelf<T extends Item, V> {
  #folder: string;
  #entries: Record<string, Entry>;
  #items: Map<string, T>;
  #tools: Tools<T, V>;
  #asked = new Set<string>();

  constructor(folder: string, entries: Record<string, Entry>, items: T[], tools: Tools<T, V>) {
    this.#folder = folder;
    this.#entries = entries;
    this.#items = new Map(items.map((item) => [item.id, item]));
    this.#tools = tools;
  }

  knows(source: string) {
    return Object.hasOwn(this.#entries, source) && this.#items.has(this.#entries[source].id);
  }

  // The names of those that the owner changed by hand. The owner is asked about them.
  changed(): string[] {
    return Object.entries(this.#entries).flatMap(([source, { id, value }]) => {
      const item = this.#items.get(id);
      if (!item || this.#tools.keyOf(item) === value) return [];
      this.#asked.add(source);
      return [item.name];
    });
  }

  use(source: string, key: string, value: V, name: string, copies: Copies): T {
    const entry = this.knows(source) ? this.#entries[source] : null;
    if (entry) {
      const item = this.#items.get(entry.id)!, now = this.#tools.keyOf(item);
      if (now === key) {
        entry.value = key;
        return item;
      }
      // The owner's own ones never change, and no other one does if the owner wants copies.
      const isAgreed = now === entry.value || this.#asked.has(source);
      if (copies === "none" && isAgreed && item.getPluginData(OWNER) === this.#folder) {
        this.#tools.write(item, value);
        entry.value = key;
        return item;
      }
      delete this.#entries[source];
    }
    const equal = [...this.#items.values()].find((item) => this.#fits(item, key));
    if (equal) {
      // One of the plugin has its own source already. It is only borrowed here.
      if (!equal.getPluginData(OWNER)) this.#entries[source] = { id: equal.id, value: key };
      return equal;
    }
    const made = this.#tools.create(this.#free(name));
    made.setPluginData(OWNER, this.#folder);
    this.#tools.write(made, value);
    this.#items.set(made.id, made);
    this.#entries[source] = { id: made.id, value: key };
    return made;
  }

  #fits(item: T, key: string): boolean {
    if (this.#tools.keyOf(item) !== key) return false;
    const owner = item.getPluginData(OWNER);
    // One of another folder can change with that folder. One that nobody follows any more can be old.
    return !owner || (owner === this.#folder && Object.values(this.#entries).some((e) => e.id === item.id && e.value === key));
  }

  #free(name: string): string {
    const taken = new Set([...this.#items.values()].map((item) => item.name));
    let free = name;
    for (let i = 2; taken.has(free); i += 1) free = `${name} ${i}`;
    return free;
  }
}

export class Styles {
  #api: PluginAPI;
  #folder: string;
  #saved: Saved;
  #colors: Shelf<Variable, RGB>;
  #texts: Shelf<TextStyle, Look>;
  #copies: Copies = "none";
  #claimed = new Map<string, string>(); // The value of each CSS name in this import.
  #names = new Map<string, string>(); // The CSS name of each value on the page that is built now.
  #warnings: string[] = [];

  static async load(api: PluginAPI, folder: string): Promise<Styles> {
    const [variables, collections, texts] = await Promise.all([
      api.variables.getLocalVariablesAsync("COLOR"), api.variables.getLocalVariableCollectionsAsync(), api.getLocalTextStylesAsync(),
    ]);
    return new Styles(api, folder, variables, collections, texts);
  }

  constructor(api: PluginAPI, folder: string, variables: Variable[], collections: VariableCollection[], texts: TextStyle[]) {
    this.#api = api;
    this.#folder = folder;
    this.#saved = { colors: {}, texts: {} };
    try { Object.assign(this.#saved, JSON.parse(api.root.getPluginData(`styles ${folder}`))); } catch { /* The first import of this folder. */ }
    const modes = new Map(collections.map((c) => [c.id, c.defaultModeId]));
    let collection = collections.find((c) => c.getPluginData(OWNER) === folder);
    this.#colors = new Shelf(folder, this.#saved.colors, variables, {
      keyOf: (variable) => {
        const value = variable.valuesByMode[modes.get(variable.variableCollectionId) ?? ""];
        // Another variable as the value, or a see-through colour, cannot be compared.
        return typeof value === "object" && "r" in value && (!("a" in value) || value.a === 1) ? hexOf(value) : null;
      },
      write: (variable, { r, g, b }) => variable.setValueForMode(modes.get(variable.variableCollectionId)!, { r, g, b }),
      create: (name) => {
        if (!collection) {
          collection = api.variables.createVariableCollection(folder);
          collection.setPluginData(OWNER, folder);
          modes.set(collection.id, collection.defaultModeId);
        }
        return api.variables.createVariable(name, collection, "COLOR");
      },
    });
    this.#texts = new Shelf(folder, this.#saved.texts, texts, {
      keyOf: (style) => (style.paragraphSpacing || style.paragraphIndent || (style.textCase ?? "ORIGINAL") !== "ORIGINAL" ? null : lookKey(style)),
      write: (style, look) => {
        style.fontName = look.fontName; // First, because this font is loaded.
        Object.assign(style, look, { paragraphSpacing: 0, paragraphIndent: 0, textCase: "ORIGINAL" });
      },
      create: (name) => Object.assign(api.createTextStyle(), { name }),
    });
  }

  changed(): string[] {
    return [...this.#colors.changed(), ...this.#texts.changed()];
  }

  // Must come before the layers of each page.
  begin(colors: NamedColor[], copies: Copies, warnings: string[]) {
    this.#copies = copies;
    this.#warnings = warnings;
    this.#names.clear();
    const known: NamedColor[] = [];
    for (const { name, color } of colors) {
      if (color.a < 1) continue;
      const hex = hexOf(color);
      // Two pages can give one name two values. The first page keeps the name.
      if ((this.#claimed.get(name) ?? hex) !== hex) continue;
      this.#claimed.set(name, hex);
      if (this.#colors.knows(name)) known.push({ name, color });
      if (!this.#names.has(hex) || (this.#colors.knows(name) && !this.#colors.knows(this.#names.get(hex)!))) this.#names.set(hex, name);
    }
    // All known names get their value first. Otherwise a new name could borrow a value that is about to change.
    if (copies === "none") for (const { name, color } of known) this.#try(() => this.#useColor(name, color));
  }

  end() {
    this.#api.root.setPluginData(`styles ${this.#folder}`, JSON.stringify(this.#saved));
  }

  paint(paint: SolidPaint): SolidPaint {
    if (paint.opacity === 0) return paint; // Nobody sees it.
    const hex = hexOf(paint.color);
    return this.#try(() => this.#api.variables.setBoundVariableForPaint(paint, "color", this.#useColor(this.#names.get(hex) ?? hex, paint.color))) ?? paint;
  }

  // The id of the text style, or `null` if Figma refuses it.
  text(look: Look): string | null {
    const { fontName: { family, style }, fontSize, lineHeight, textDecoration } = look, key = lookKey(look);
    const line = lineHeight.unit === "AUTO" ? "" : `, line ${round(lineHeight.value)}`;
    const drawn = { NONE: "", UNDERLINE: ", underlined", STRIKETHROUGH: ", crossed out" }[textDecoration];
    return this.#try(() => this.#texts.use(key, key, look, `${this.#folder}/${family} ${round(fontSize)} ${style}${line}${drawn}`, this.#copies).id);
  }

  #useColor(source: string, color: RGB): Variable {
    // Figma refuses dots and braces in names.
    const name = source.replace(/^(--|#)/, "").replace(/[.{}]/g, "-");
    return this.#colors.use(source, hexOf(color), color, name, this.#copies);
  }

  // The import must work without styles too, so an error is only a note.
  #try<R>(work: () => R): R | null {
    try {
      return work();
    } catch (error) {
      const warning = `Figma refused a colour variable or text style: ${error instanceof Error ? error.message : error}`;
      if (!this.#warnings.includes(warning)) this.#warnings.push(warning);
      return null;
    }
  }
}
