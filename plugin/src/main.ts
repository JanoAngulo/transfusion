import { usableWidths, type ToMain, type ToWindow } from "./messages.ts";
import { countExisting, Session, type Left } from "./session.ts";

const send = (message: ToWindow) => figma.ui.postMessage(message);
const sessions = new Map<number, Session>();

figma.showUI(__html__, { width: 380, height: 560, title: "Transfusion" });

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const WIDTHS = "widths", STYLES = "styles", HOVER = "hover";
const stored = (key: string) => figma.clientStorage.getAsync(key).catch(() => undefined);
const store = (key: string, value: unknown) => figma.clientStorage.setAsync(key, value).catch(() => {});

async function handle(message: ToMain) {
  // Without the storage, only the last choice is lost. The import must still work.
  if (message.type === "hello") send({ type: "remembered", widths: usableWidths(await stored(WIDTHS)), styles: (await stored(STYLES)) === true, hover: (await stored(HOVER)) === true });
  if (message.type === "remember") await Promise.all([store(WIDTHS, message.widths), store(STYLES, message.styles), store(HOVER, message.hover)]);
  if (message.type === "look") send({ type: "found", id: message.id, existing: countExisting(figma, message.folder, message.jobs) });
  if (message.type === "check") {
    try {
      const session = new Session(figma, message.folder, message.jobs);
      sessions.set(message.id, session);
      if (message.styles) await session.useStyles();
      if (message.hover) await session.useComponents();
      send({ type: "checked", id: message.id, questions: session.check().questions, styles: session.changedStyles(), error: "" });
    } catch (error) {
      send({ type: "checked", id: message.id, questions: [], styles: [], error: `Figma could not look for earlier imports: ${reasonOf(error)}` });
    }
  }
  if (message.type === "begin") sessions.get(message.id)?.start(message.copies);
  if (message.type === "build") {
    const { id, job } = message;
    try {
      const session = sessions.get(id);
      if (!session) throw new Error("the import has ended");
      const { frame, count, warnings, shift, updated, isLate } = await session.build(job, message.layers);
      send({ type: "built", id, job, node: frame.id, name: frame.name, count, updated, isLate, error: "", warnings, shift });
    } catch (error) {
      send({ type: "built", id, job, node: "", name: "", count: 0, updated: false, isLate: false, error: `Figma could not create the layers: ${reasonOf(error)}`, warnings: [], shift: { pixels: 0, layer: "" } });
    }
  }
  if (message.type === "end") {
    let left: Left[] = [];
    try {
      left = (await sessions.get(message.id)?.end()) ?? [];
    } finally {
      sessions.delete(message.id);
      figma.commitUndo(); // Only here, so that Ctrl+Z takes back the whole import.
      send({ type: "ended", id: message.id, left }); // Also after an error, because the window waits for it.
    }
  }
  if (message.type === "select") {
    const node = await figma.getNodeByIdAsync(message.node);
    if (!node || node.removed || (node.type !== "FRAME" && node.type !== "COMPONENT")) {
      figma.notify("This frame is no longer in the file.");
      return;
    }
    let page: BaseNode | null = node;
    while (page && page.type !== "PAGE") page = page.parent;
    if (page) await figma.setCurrentPageAsync(page as PageNode);
    figma.currentPage.selection = [node];
    figma.viewport.scrollAndZoomIntoView([node]);
  }
}

// One after the other: a message can arrive while Figma still loads fonts for the last one.
let queue = Promise.resolve();
figma.ui.onmessage = (message: ToMain) => {
  queue = queue.then(() => handle(message)).catch((error) => { figma.notify(`Transfusion: ${reasonOf(error)}`, { error: true }); });
};
