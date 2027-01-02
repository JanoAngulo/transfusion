// Plays Figma for the window: the real import code, with the stand-in for the canvas.
import { fakeFigma } from "../src/fake.ts";
import { usableWidths, type ToMain } from "../src/messages.ts";
import { countExisting, Session } from "../src/session.ts";

const api = fakeFigma(["Inter Regular", "Inter Bold", "Segoe UI Regular", "Segoe UI Bold", "Segoe UI Semibold"]);
const sessions = new Map<number, Session>();
const test = Object.assign(window, { figma: api, selected: [] as string[], ends: 0, answerDelay: 20 }) as any;
let queue = Promise.resolve();
const reply = (message: unknown) => window.postMessage({ pluginMessage: message }, "*");

async function handle(message: ToMain) {
  if (message.type === "hello") reply({ type: "remembered", widths: usableWidths(JSON.parse(sessionStorage.getItem("widths") ?? "[]")), styles: sessionStorage.getItem("styles") === "true", hover: sessionStorage.getItem("hover") === "true" });
  if (message.type === "remember") { sessionStorage.setItem("widths", JSON.stringify(message.widths)); sessionStorage.setItem("styles", String(message.styles)); sessionStorage.setItem("hover", String(message.hover)); }
  if (message.type === "look") reply({ type: "found", id: message.id, existing: countExisting(api, message.folder, message.jobs) });
  if (message.type === "check") {
    const session = new Session(api, message.folder, message.jobs);
    sessions.set(message.id, session);
    if (message.styles) await session.useStyles();
    if (message.hover) await session.useComponents();
    reply({ type: "checked", id: message.id, questions: session.check().questions, styles: session.changedStyles(), error: "" });
  }
  if (message.type === "begin") sessions.get(message.id)!.start(message.copies);
  if (message.type === "build") {
    await new Promise((done) => setTimeout(done, test.answerDelay));
    const { frame, count, warnings, updated, isLate } = await sessions.get(message.id)!.build(message.job, message.layers);
    reply({ type: "built", id: message.id, job: message.job, node: frame.id, name: frame.name, count, updated, isLate, error: "", warnings, shift: { pixels: 2, layer: "nav" } });
  }
  if (message.type === "end") { const left = (await sessions.get(message.id)?.end()) ?? []; test.ends += 1; reply({ type: "ended", id: message.id, left }); }
  if (message.type === "select") test.selected.push(message.node);
}
window.addEventListener("message", ({ data }) => { if (data.pluginMessage && !["built", "checked", "ended", "found", "remembered"].includes(data.pluginMessage.type)) queue = queue.then(() => handle(data.pluginMessage)); });
