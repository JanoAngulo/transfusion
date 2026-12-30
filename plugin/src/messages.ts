import type { Job, Question } from "./session.ts";
import type { Layers } from "./types.ts";

// The plugin has two parts: the window reads the pages, and the main code can change the file.
// `id` is the number of the import. "look" only counts. "check" starts an import, and every "check"
// gets its "end", also after a stop.
export type ToMain =
  | { type: "look"; id: number; folder: string; jobs: Job[] }
  | { type: "check"; id: number; folder: string; jobs: Job[] }
  | { type: "begin"; id: number; copies: "none" | "asked" | "all" }
  | { type: "build"; id: number; job: Job; layers: Layers }
  | { type: "end"; id: number }
  | { type: "select"; node: string };

export type Built = {
  type: "built"; id: number; job: Job; node: string; name: string; count: number; updated: boolean; isLate: boolean;
  error: string; warnings: string[]; shift: { pixels: number; layer: string };
};
export type Found = { type: "found"; id: number; existing: number };
export type Checked = { type: "checked"; id: number; questions: Question[]; error: string };
export type ToWindow = Built | Checked | Found;

// `true` if a message comes from a page inside this window. An imported page must not be able to
// speak for Figma. The answers of Figma come from a window outside, but not always the direct parent.
export function isInside(source: MessageEventSource | null, self: Window): boolean {
  let at = source as Window | null;
  while (at && at.parent && at.parent !== at) {
    if (at.parent === self) return true;
    at = at.parent;
  }
  return false;
}
