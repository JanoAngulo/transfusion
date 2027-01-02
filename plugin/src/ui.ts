// Connects the window in `window.html` to the import. The window knows nothing about files or Figma.
import { collectPage, type Chosen } from "./collect.ts";
import { importPage } from "./import.ts";
import prelude from "./prelude.js";
import { groupNotes, placement, shorten, type Note } from "./notes.ts";
import { isInside, type Built, type Checked, type Ended, type Found, type ToMain, type ToWindow } from "./messages.ts";
import { runQueue } from "./queue.ts";
import type { Job, Question } from "./session.ts";
import type { Node } from "./types.ts";

type Box = { x: number; y: number; w: number; h: number; kind: string; fill: boolean };
type State = "empty" | "ready" | "working" | "done" | "list" | "error";
type Frame = { page: string; width: number; node: string; text: string; bad: boolean; notes: Note[] };
type Choice = { pages: string[]; widths: number[]; asNew: boolean; styles: boolean; hover: boolean };
type Data = {
  folder?: string; pages?: string[]; step?: number; title?: string; count?: number; placement?: string; hint?: string; whole?: boolean;
  notes?: Note[]; boxes?: Box[]; pageHeight?: number; error?: string; width?: number; head?: string; more?: boolean; updated?: boolean; frames?: Frame[];
};
declare const ui: {
  show: (state: State, data?: Data) => void;
  preview: (html: string, missing?: string[]) => void;
  on: (calls: {
    folder: () => void; file: () => void; drop: (files: File[]) => void; page: (page: string) => void; select: (node: string) => void; choice: (choice: Choice) => void;
    import: (choice: Choice) => void; again: () => void; back: () => void; up: (from: State) => void;
  }) => void;
  ask: (questions: string[], frames: number) => Promise<string>;
  found: (existing: number) => void;
  setLast: (widths: number[], styles: boolean, hover: boolean) => void;
  frame: HTMLIFrameElement;
  idle: () => void;
};

let files: Chosen[] = [], folder = "", pages: string[] = [];
let whole = true; // A folder, and not single files.
let last: Choice = { pages: [], widths: [], asNew: false, styles: false, hover: false };
let running = new AbortController();
let imports = 0;
const building = new Set<string>(); // The frames that Figma is still creating.
const waiting = new Map<string, (message: any) => void>();

const send = (message: ToMain) => parent.postMessage({ pluginMessage: message }, "*");
const keyOf = (id: number, job?: { page: string; width: number }) => (job ? `${id} ${job.width} ${job.page}` : `${id}`);

// Waits for the answer of Figma, but not longer than the person wants.
function answer<T extends ToWindow>(key: string, stop: AbortSignal): Promise<T> {
  return new Promise<T>((done, fail) => {
    waiting.set(key, done);
    stop.addEventListener("abort", () => fail(stop.reason), { once: true });
    if (stop.aborted) fail(stop.reason);
  }).finally(() => waiting.delete(key));
}

const picker = (kind: "folder" | "file") => {
  const input = document.createElement("input");
  input.type = "file";
  if (kind === "folder") input.webkitdirectory = true;
  else input.accept = ".html,.htm";
  input.onchange = () => {
    take([...(input.files ?? [])]);
    input.value = ""; // The same folder can be chosen again after a change.
  };
  document.body.append(input);
  // The folder field also catches dropped folders. See `window.html`.
  input.hidden = kind === "file";
  input.tabIndex = -1;
  input.setAttribute("aria-hidden", "true");
  input.id = `${kind}-input`;
  return input;
};
const folderPicker = picker("folder"), filePicker = picker("file");

function take(chosen: File[]) {
  if (!chosen.length) return;
  const parts = (file: File) => (file.webkitRelativePath || `/${file.name}`).split("/");
  whole = chosen[0].webkitRelativePath !== "";
  choose(parts(chosen[0])[0] || chosen[0].name, chosen.map((file) => ({ path: parts(file).slice(1).join("/"), file })));
}

function choose(name: string, chosen: Chosen[]) {
  running.abort();
  running = new AbortController(); // The old import must not show its results any more.
  files = chosen.filter(({ path }) => !/(^|\/)(node_modules|\.git)\//.test(path));
  folder = name;
  titles.clear();
  // The page of the folder itself comes first, and in every folder `index.html`.
  const depth = (path: string) => path.split("/").length * 2 - (/(^|\/)index\.html?$/i.test(path) ? 1 : 0);
  pages = files.map((f) => f.path).filter((path) => /\.html?$/i.test(path)).sort((a, b) => depth(a) - depth(b) || a.localeCompare(b));
  if (pages.length) ready();
  else ui.show("error", { folder, pages, error: "There is no HTML file here. Choose the folder of your page." });
}

let previews = 0;

// Shows the page before the import. A newer choice wins if an older page is still being read.
async function preview(page: string) {
  const mine = ++previews;
  ui.preview("");
  try {
    const { html, missing } = await collectPage(files, page, prelude, "");
    if (mine === previews) ui.preview(html, missing);
  } catch { /* The import shows what is wrong with the file. */ }
}

function stopPreview() {
  previews += 1;
  ui.preview("");
}

function ready() {
  ui.show("ready", { folder, pages, whole, hint: building.size ? "Figma still creates the last page." : "" });
  const chosen = document.querySelector<HTMLInputElement>("#pageList input:checked");
  void preview(chosen?.value ?? pages[0]);
}

function boxesOf(root: Node): Box[] {
  const boxes: Box[] = [];
  const visit = (node: Node, left: number, top: number) => {
    for (const child of node.children) {
      const x = left + child.x, y = top + child.y;
      boxes.push({ x, y, w: child.w, h: child.h, kind: child.kind, fill: child.fills.length + child.stroke.length > 0 });
      visit(child, x, y);
    }
  };
  visit(root, 0, 0);
  return boxes;
}

// The <title> as it is in the file. It tells two folders with the same name apart.
const titles = new Map<string, string>();
async function jobsOf({ pages: chosen, widths }: Choice): Promise<Job[]> {
  const jobs: Job[] = [];
  for (const page of chosen.filter((p) => pages.includes(p))) {
    if (!titles.has(page)) {
      const text = await files.find((f) => f.path === page)!.file.text().catch(() => "");
      titles.set(page, /<title[^>]*>([^<]*)/i.exec(text)?.[1].trim() ?? "");
    }
    for (const width of widths) jobs.push({ page, width, title: titles.get(page)! });
  }
  return jobs;
}

const WHY: Record<Question["why"], string> = {
  changed: "you changed it in Figma",
  title: "it has another title now",
  component: "it is a component, and its instances can lose their changes",
  copies: "there is more than one, and the top left one is replaced",
};

let looks = 0;
async function look(choice: Choice) {
  const mine = ++looks, jobs = await jobsOf(choice);
  if (mine === looks) send({ type: "look", id: mine, folder, jobs });
}

type Done = { built: Built; data: Data };

async function start(choice: Choice) {
  last = choice;
  running.abort();
  const mine = (running = new AbortController()), { signal } = mine, id = ++imports;
  const jobs = await jobsOf(choice);
  if (!jobs.length) return folderPicker.click();
  const many = jobs.length > 1, label = (job: { page: string; width: number }) => `${shorten(job.page, 24)}, ${job.width} px`;

  send({ type: "remember", widths: choice.widths, styles: choice.styles, hover: choice.hover });
  let copies: "none" | "asked" | "all" = choice.asNew ? "all" : "none";
  send({ type: "check", id, folder, jobs, styles: choice.styles, hover: choice.hover });
  try {
    const { questions, styles, error } = await answer<Checked>(keyOf(id), signal);
    if (error) throw new Error(error);
    if (questions.length + styles.length && !choice.asNew) {
      const said = await ui.ask([...questions.map((q) => `${label(q)}: ${WHY[q.why]}`), ...styles.map((name) => `${name}: ${WHY.changed}`)], questions.length);
      if (!said || mine !== running) return send({ type: "end", id });
      copies = said === "copies" ? "asked" : "none";
    }
  } catch (error) {
    send({ type: "end", id });
    if (mine === running && !signal.aborted) ui.show("error", { error: reasonOf(error) });
    return;
  }

  stopPreview(); // The page must not run twice while it is measured.
  send({ type: "begin", id, copies });
  let step = 1;
  const results = await runQueue(jobs, async (job, at): Promise<Done> => {
    const more = at < jobs.length - 1;
    const next = (now: number, boxes?: Box[]) =>
      ui.show("working", { step: (step = now), width: job.width, more, boxes, ...(many ? { head: `${at + 1} of ${jobs.length}: ${label(job)}` } : {}) });
    next(1);
    const layers = await importPage(files, job.page, ui.frame, next, signal, choice.hover);
    signal.throwIfAborted();
    const data: Data = { width: job.width, title: layers.root.name || job.page, boxes: boxesOf(layers.root), pageHeight: layers.root.h };
    next(4, data.boxes);
    const key = keyOf(id, job);
    building.add(key);
    send({ type: "build", id, job, layers });
    const built = await answer<Built>(key, signal);
    if (built.error) throw new Error(built.error);
    built.warnings.unshift(...layers.warnings); // Figma knows only its own ones.
    return { built, data };
  }, signal);
  send({ type: "end", id });
  // After a stop, Figma can still be busy with a frame, so the window does not wait for the links.
  const { left } = await answer<Ended>(keyOf(id), signal).catch(() => ({ left: [] }) as Pick<Ended, "left">);
  for (const result of results) {
    if (result.state !== "done") continue;
    const { built } = result.value;
    built.warnings.push(...left.filter((l) => l.page === built.job.page && l.width === built.job.width).flatMap((l) => l.warnings));
  }
  if (mine !== running) return; // Another folder or import is on the screen now.

  const finished = results.filter((result) => result.state === "done").length;
  if (signal.aborted && !finished) return ready();
  const [first] = results;
  if (!many && first.state === "failed") return ui.show("error", { step, error: reasonOf(first.error) });
  if (!many && first.state === "done") {
    const { built, data } = first.value;
    return ui.show("done", { ...data, count: built.count, updated: built.updated, placement: placement(built.shift.pixels, built.shift.layer), notes: groupNotes(built.warnings) });
  }
  ui.show("list", {
    title: `${finished} of ${jobs.length} frames from ${shorten(folder, 24)}`,
    frames: results.map((result, i): Frame => {
      if (result.state === "done") {
        const { node, updated, isLate, shift, warnings } = result.value.built;
        const kind = isLate ? "New copy, because you changed the frame during the import" : updated ? "Updated" : "New";
        return { ...jobs[i], node, bad: false, text: `${kind}. ${placement(shift.pixels, shift.layer)}`, notes: groupNotes(warnings) };
      }
      const late = building.has(keyOf(id, jobs[i]));
      const text = result.state === "failed" ? `Not imported. ${reasonOf(result.error)}` : late ? "Stopped, but Figma still creates it." : "Not imported, because you stopped.";
      return { ...jobs[i], node: "", bad: true, text, notes: [] };
    }),
  });
}

function reasonOf(error: unknown): string {
  // The browser refuses a file that changed after it was chosen.
  if (error instanceof DOMException && /^Not(Readable|Found)Error$/.test(error.name)) return "A file has changed. Choose the folder again.";
  return sentence(error instanceof Error ? error.message : String(error));
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1).replace(/\.?$/, ".");

ui.on({
  folder: () => folderPicker.click(),
  file: () => filePicker.click(),
  drop: take,
  page: preview,
  choice: look,
  select: (node) => send({ type: "select", node }),
  import: start,
  again: () => start(last),
  back: () => {
    if (pages.length > 1) return ready();
    ui.show("empty"); // A folder with one page has no other page to choose.
  },
  up: (from) => {
    running.abort();
    if (from === "working") return; // The import shows what is finished, or the page again.
    if (from !== "ready" && pages.length) return ready();
    stopPreview();
    ui.show("empty");
  },
});

window.addEventListener("message", (event: MessageEvent<{ pluginMessage?: ToWindow }>) => {
  const message = isInside(event.source, window) ? undefined : event.data?.pluginMessage;
  if (message?.type === "found" && message.id === looks) ui.found((message satisfies Found).existing);
  if (message?.type === "remembered" && message.widths.length && !pages.length) ui.setLast(message.widths, message.styles, message.hover);
  if (message?.type !== "built" && message?.type !== "checked" && message?.type !== "ended") return;
  const key = keyOf(message.id, message.type === "built" ? message.job : undefined);
  building.delete(key);
  if (!building.size) ui.idle();
  waiting.get(key)?.(message);
});

ui.show("empty");
send({ type: "hello" });
