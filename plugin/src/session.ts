// One import with all its frames: finds the frames to update, and places the new ones.
import { buildLayers, type Link } from "./build.ts";
import { Components } from "./components.ts";
import { findFrames, fingerprint, importedFrames, isChanged, isFrom, keepUnchanged, readOrigin, setLink, writeOrigin, type Outer } from "./origin.ts";
import { Board, pushDown, type Box } from "./places.ts";
import { Styles, type Copies } from "./styles.ts";
import type { Layers } from "./types.ts";

// `title` is the <title> in the file of the page.
export type Job = { page: string; width: number; title: string };
// Why the owner must agree before a frame is replaced.
export type Question = { page: string; width: number; why: "changed" | "title" | "component" | "copies" };

// The links of one frame that could not be made: the pages without a frame.
export type Left = { page: string; width: number; warnings: string[] };

const boxOf = (node: SceneNode): Box => {
  const { x, y, width, height } = node.absoluteBoundingBox ?? node;
  return { x, y, width, height };
};
// The space that all these boxes use.
function around(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  return { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) - x, height: Math.max(...boxes.map((b) => b.y + b.height)) - y };
}
const keyOf = (job: { page: string; width: number }) => `${job.width} ${job.page}`;

export class Session {
  #api: PluginAPI;
  #page: PageNode;
  #folder: string;
  #manyWidths: boolean;
  #board: Board;
  #before = new Map<Outer, Box>(); // The folder's frames, and where they were before this import.
  // The frame to update for each job, with its look at the moment when the owner was asked.
  #targets = new Map<string, { frame: Outer; print: string; why: Question["why"] | null }>();
  #jobs: Job[];
  #copies: Copies = "none";
  #styles: Styles | null = null;
  #components: Components | null = null;
  #touched: Outer[] = [];
  #selection: string;
  #links: { job: Job; frame: Outer; links: Link[] }[] = [];

  // The owner can open another page of the file at any time. This import stays on this one.
  constructor(api: PluginAPI, folder: string, jobs: Job[]) {
    this.#api = api;
    this.#page = api.currentPage;
    this.#folder = folder;
    this.#jobs = jobs;
    this.#selection = this.#selected();
    const widths = [...new Set(jobs.map((job) => job.width))];
    this.#manyWidths = widths.length > 1;
    for (const frame of this.#own()) this.#before.set(frame, boxOf(frame));
    this.#board = new Board(this.#others().map(boxOf), widths, [...this.#before.values()]);
    for (const job of jobs) {
      const { best, equal } = findFrames(this.#page, { folder, page: job.page, width: job.width });
      if (!best) continue;
      const { title } = readOrigin(best)!;
      const why = isChanged(best) ? "changed" : best.type === "COMPONENT" ? "component" : title && job.title && title !== job.title ? "title" : equal > 1 ? "copies" : null;
      this.#targets.set(keyOf(job), { frame: best, print: fingerprint(best), why });
    }
  }

  // Only frames that lie on the page itself count for the places. In a section, the owner decides.
  #own(): Outer[] {
    return importedFrames(this.#page).filter((f) => f.parent === this.#page && isFrom(f, { folder: this.#folder }));
  }
  #others(): SceneNode[] {
    const own = new Set<SceneNode>(this.#own());
    return this.#page.children.filter((node) => !own.has(node));
  }
  #selected(): string {
    return this.#page.selection.map((node) => node.id).join();
  }

  // Colours become variables, and text gets text styles. Must come before `check`.
  async useStyles() {
    this.#styles = await Styles.load(this.#api, this.#folder);
  }

  // Buttons with a hover look become components. Must come before `check`.
  async useComponents() {
    this.#components = await Components.load(this.#api, this.#folder, this.#page);
    // A larger button moves its neighbours in every frame. That is no change by the owner.
    this.#components.around = () => {
      const targets = [...this.#targets.values()].filter(({ frame, print }) => !frame.removed && fingerprint(frame) === print);
      const done = keepUnchanged(importedFrames(this.#page).filter((f) => isFrom(f, { folder: this.#folder })));
      return () => {
        done();
        for (const target of targets) target.print = fingerprint(target.frame);
      };
    };
  }

  // The names of variables, text styles and components that the owner changed by hand.
  changedStyles(): string[] {
    return [...(this.#styles?.changed() ?? []), ...(this.#components?.changed() ?? [])];
  }

  check(): { existing: number; questions: Question[] } {
    const questions = this.#jobs.flatMap(({ page, width }) => {
      const why = this.#targets.get(keyOf({ page, width }))?.why;
      return why ? [{ page, width, why }] : [];
    });
    return { existing: this.#targets.size, questions };
  }

  // Old frames stay as they are and get a new one beside them: the "asked" ones, or "all".
  start(copies: Copies) {
    this.#copies = copies;
  }

  async build(job: Job, layers: Layers) {
    const target = this.#targets.get(keyOf(job));
    let isLate = false, oldName = "", isOwnName = false;
    const siblings = importedFrames(this.#page)
      .filter((f) => isFrom(f, { folder: this.#folder, page: job.page }) && (this.#before.has(f) || !this.#touched.includes(f)))
      .map(boxOf);
    const built = await buildLayers(layers, this.#api, undefined, () => {
      if (!target || target.frame.removed || this.#copies === "all" || (this.#copies === "asked" && target.why)) return null;
      // The owner agreed to replace what was there at the check. Anything newer is their work.
      isLate = fingerprint(target.frame) !== target.print;
      if (isLate) return null;
      oldName = target.frame.name;
      isOwnName = readOrigin(target.frame)?.name !== oldName;
      return target.frame;
    }, this.#styles, this.#copies, this.#components, keyOf(job));
    const { frame } = built, updated = frame === target?.frame, ending = `, ${job.width}`;
    if (isOwnName) frame.name = oldName;
    else if (this.#manyWidths || oldName.endsWith(ending)) frame.name += ending;
    if (!updated) {
      if (frame.parent !== this.#page) this.#page.appendChild(frame);
      Object.assign(frame, this.#board.place(job.page, frame.width, frame.height, siblings));
    }
    writeOrigin(frame, { folder: this.#folder, page: job.page, width: job.width }, job.title, isOwnName ? "" : frame.name);
    this.#touched.push(frame);
    this.#links.push({ job, frame, links: built.links });
    return { ...built, updated, isLate };
  }

  async end(): Promise<Left[]> {
    this.#styles?.end();
    try {
      // First, because a new frame for the components must not be in the way of the pages.
      await this.#components?.end(this.#copies, around(this.#own().map(boxOf)));
    } finally {
      this.#arrange();
    }
    return this.#connect();
  }

  // Adds the links between the pages. It comes last, because a page can lead to a later one.
  async #connect(): Promise<Left[]> {
    const work = this.#links.filter(({ frame, links }) => links.length && !frame.removed);
    if (!work.length) return [];
    // Figma can only open frames that lie on the page itself or in a section.
    const frames = importedFrames(this.#page)
      .filter((f) => (f.parent === this.#page || f.parent?.type === "SECTION") && isFrom(f, { folder: this.#folder }))
      .map((frame) => ({ frame, origin: readOrigin(frame)!, ...boxOf(frame) }));
    const left: Left[] = [];
    for (const { job, links } of work) {
      // The nearest width, then the frames of this import, then the ones that the owner did not rename.
      const rank = ({ frame, origin }: (typeof frames)[number]) =>
        [Math.abs(origin.width - job.width), Number(!this.#touched.includes(frame)), Number(origin.name !== frame.name)];
      const targets = new Map<string, Outer | undefined>(), warnings = new Set<string>();
      for (const { layer, page } of links) {
        if (!targets.has(page)) {
          const [best] = frames.filter((f) => f.origin.page === page).sort((a, b) => {
            const [x, y] = [rank(a), rank(b)];
            return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || a.y - b.y || a.x - b.x;
          });
          targets.set(page, best?.frame);
        }
        const target = targets.get(page);
        if (!target) warnings.add(`link without a frame: ${page}`);
        else {
          try {
            await setLink(layer, target);
          } catch (error) {
            warnings.add(`Figma refused the link to ${page}: ${error instanceof Error ? error.message : error}`);
          }
        }
      }
      if (warnings.size) left.push({ page: job.page, width: job.width, warnings: [...warnings] });
    }
    return left;
  }

  #arrange() {
    const frames = this.#touched.filter((f) => !f.removed);
    if (!frames.length) return;
    // A page that became longer pushes the pages below it down.
    const rows = new Map<string, Outer[]>();
    for (const frame of this.#own()) {
      const { page } = readOrigin(frame)!;
      rows.set(page, [...(rows.get(page) ?? []), frame]);
    }
    const all = [...rows.values()];
    const moves = pushDown(all.map((row) => ({ now: row.map(boxOf), before: row.flatMap((f) => this.#before.get(f) ?? []) })), this.#others().map(boxOf));
    all.forEach((row, i) => { for (const frame of row) if (moves[i]) frame.y += moves[i]; });
    // The owner may have moved on in the meantime. Then their view stays as it is.
    if (this.#api.currentPage !== this.#page || this.#selected() !== this.#selection) return;
    this.#page.selection = frames;
    this.#api.viewport.scrollAndZoomIntoView(frames);
  }
}

// How many of these jobs would update a frame. The window shows it before the import.
export function countExisting(api: PluginAPI, folder: string, jobs: Job[]): number {
  const known = new Set(importedFrames(api.currentPage).filter((f) => isFrom(f, { folder })).map((f) => keyOf(readOrigin(f)!)));
  return jobs.filter((job) => known.has(keyOf(job))).length;
}
