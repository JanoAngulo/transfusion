// One import with all its frames: finds the frames to update, and places the new ones.
import { buildLayers } from "./build.ts";
import { findFrames, fingerprint, importedFrames, isChanged, isFrom, readOrigin, writeOrigin, type Outer } from "./origin.ts";
import { Board, pushDown, type Box } from "./places.ts";
import type { Layers } from "./types.ts";

// `title` is the <title> in the file of the page.
export type Job = { page: string; width: number; title: string };
// Why the owner must agree before a frame is replaced.
export type Question = { page: string; width: number; why: "changed" | "title" | "component" | "copies" };

const boxOf = (node: SceneNode): Box => {
  const { x, y, width, height } = node.absoluteBoundingBox ?? node;
  return { x, y, width, height };
};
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
  #copies: "none" | "asked" | "all" = "none";
  #touched: Outer[] = [];
  #selection: string;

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

  check(): { existing: number; questions: Question[] } {
    const questions = this.#jobs.flatMap(({ page, width }) => {
      const why = this.#targets.get(keyOf({ page, width }))?.why;
      return why ? [{ page, width, why }] : [];
    });
    return { existing: this.#targets.size, questions };
  }

  // Old frames stay as they are and get a new one beside them: the "asked" ones, or "all".
  start(copies: "none" | "asked" | "all") {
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
    });
    const { frame } = built, updated = frame === target?.frame, ending = `, ${job.width}`;
    if (isOwnName) frame.name = oldName;
    else if (this.#manyWidths || oldName.endsWith(ending)) frame.name += ending;
    if (!updated) {
      if (frame.parent !== this.#page) this.#page.appendChild(frame);
      Object.assign(frame, this.#board.place(job.page, frame.width, frame.height, siblings));
    }
    writeOrigin(frame, { folder: this.#folder, page: job.page, width: job.width }, job.title, isOwnName ? "" : frame.name);
    this.#touched.push(frame);
    return { ...built, updated, isLate };
  }

  end() {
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
