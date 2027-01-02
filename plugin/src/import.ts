import wasm from "../converter.wasm";
import { collectPage, type Chosen } from "./collect.ts";
import { convert } from "./convert.ts";
import { linkPages } from "./links.ts";
import { measurePage } from "./measure.ts";
import measuring from "./measuring.js";
import prelude from "./prelude.js";
import type { Layers } from "./types.ts";

// Turns a page into layers: its files become one text (step 1), a sandbox measures it (step 2), and
// Blood converts it (step 3). The size of the frame is the size of the browser window for the page.
export async function importPage(files: Chosen[], page: string, frame: HTMLIFrameElement, step: (step: number) => void, stop: AbortSignal, hover = false): Promise<Layers> {
  const { html, warnings, folder } = await collectPage(files, page, prelude, hover ? `window.__w2fHover = true;\n${measuring}` : measuring);
  stop.throwIfAborted();
  step(2);
  const capture = await measurePage(html, frame, stop);
  step(3);
  const layers = await convert(capture, wasm);
  const left = linkPages(layers.root, page, folder, files.map((f) => f.path));
  return { ...layers, warnings: [...warnings, ...layers.warnings, ...left] };
}
