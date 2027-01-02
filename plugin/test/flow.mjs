// Uses the real plugin window like a person does: choose, import, update, stop.
// Run it with `npm run test:flow`. With a folder after it, it saves a picture of every screen there.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { windowHtml } from "../build.mjs";

const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const work = join(tmpdir(), "transfusion-flow"), profile = join(work, "edge"), site = join(work, "bakery-site"), pictures = process.argv[2];
await mkdir(work, { recursive: true });
await rm(site, { recursive: true, force: true });
await cp(resolve("../testdata/pages/landing"), site, { recursive: true });
await cp(resolve("../testdata/pages/form/index.html"), join(site, "account.html"));
await cp(resolve("../testdata/pages/away/index.html"), join(site, "away.html"));
await writeFile(join(work, "window.html"), (await readFile("dist/ui.html", "utf8")) + (await windowHtml("test/figma.ts")));
await rm(join(profile, "DevToolsActivePort"), { force: true });
if (pictures) await mkdir(pictures, { recursive: true });

spawn(EDGE, ["--headless=new", "--remote-debugging-port=0", "--no-first-run", "--disable-extensions", "--window-size=600,760",
  `--user-data-dir=${profile}`, pathToFileURL(join(work, "window.html")).href], { stdio: "ignore" });
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
let port;
for (let i = 0; i < 150 && !port; i += 1) {
  await wait(200);
  port = await readFile(join(profile, "DevToolsActivePort"), "utf8").then((t) => t.split("\n")[0], () => undefined);
}
await wait(700);
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const socket = new WebSocket(targets.find((t) => t.type === "page" && t.url.includes("window.html")).webSocketDebuggerUrl);
await new Promise((done) => { socket.onopen = done; });
let calls = 0;
const open = new Map(), errors = [];
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (message.method === "Runtime.exceptionThrown" && message.params.exceptionDetails.url?.includes("window.html")) errors.push(message.params.exceptionDetails.exception?.description);
  open.get(message.id)?.(message.result ?? message);
};
const call = (method, params = {}) => new Promise((done) => { open.set(++calls, done); socket.send(JSON.stringify({ id: calls, method, params })); });
async function run(expression) {
  const { result, exceptionDetails } = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
}
const click = (selector) => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
const text = (id) => run(`document.getElementById("${id}").textContent`);
const state = () => run("document.body.className");
async function until(pattern, ms = 24000) {
  for (let i = 0; i < ms / 50; i += 1) { if (pattern.test(await state())) return; await wait(50); }
  throw new Error(`still "${await state()}", expected ${pattern}`);
}
async function choose(folder) {
  const { root } = await call("DOM.getDocument");
  const { nodeId } = await call("DOM.querySelector", { nodeId: root.nodeId, selector: "#folder-input" });
  await call("DOM.setFileInputFiles", { nodeId, files: [folder] });
  await until(/ready|error/);
  await wait(200);
}
async function picture(name, ms = 900) {
  if (!pictures) return;
  await wait(ms);
  const { data } = await call("Page.captureScreenshot", { clip: { x: 0, y: 0, width: 380, height: 560, scale: 1 } });
  await writeFile(join(pictures, `${name}.png`), Buffer.from(data, "base64"));
}
const pick = (page) => click(`#pageList input[value="${page}"]`);
const frames = () => run("figma.currentPage.children.map((f) => [f.name, f.x, f.y, f.width])");
// Figma answers later than the window, so the test waits for what the window should say.
async function says(id, pattern) {
  for (let i = 0; i < 100 && !pattern.test(await text(id)); i += 1) await wait(50);
  assert.match(await text(id), pattern);
}
const chosenWidths = () => run(`[...document.querySelectorAll('[data-w][aria-pressed="true"]')].map((b) => b.dataset.w)`);
const hint = () => run('getComputedStyle(document.getElementById("hint")).opacity');
const rows = () => run(`[...document.querySelectorAll("#frames li")].map((li) => li.querySelector("b").firstChild.data + " " + li.querySelector("i").textContent + " " + li.querySelector("span").textContent)`);

try {
  await call("Runtime.enable");
  await picture("start");
  await choose(site);
  assert.equal(await text("go"), "Import");
  assert.equal(await text("pageSum"), "index.html");
  await picture("ready");

  // One page with one width works as before.
  await click("#go"); await until(/done|error/);
  assert.match(await text("facts"), /^47 layers\. Matches your page within 2 px\.$/);
  await picture("done", 2500);
  await wait(1200);
  assert.equal(await hint(), "1");
  for (const [type, x] of [["mousePressed", 190], ["mouseMoved", 230], ["mouseReleased", 230]]) await call("Input.dispatchMouseEvent", { type, x, y: 170, button: "left", buttons: 1, clickCount: 1 });
  await wait(400);
  assert.equal(await hint(), "0"); assert.equal(await run("getSelection().type"), "None"); // A drag turns the view and selects nothing.
  await click("#again"); await until(/working/); await until(/done|error/);
  assert.match(await text("facts"), /^Updated\. 47 layers/);
  assert.equal((await frames()).length, 1);

  // Two pages with three widths.
  await click("#other"); await until(/ready/);
  await pick("account.html"); await click('[data-w="768"]'); await click('[data-w="390"]');
  assert.equal(await text("go"), "Import 6 frames");
  await says("old", /^Updates 1, adds 5/);
  await click("#pageBox summary"); await picture("pages"); await click("#pageBox summary");
  await picture("six");
  await click("#go"); await until(/working/); await picture("working", 250); await until(/list|error/);
  assert.equal(await text("listTitle"), "6 of 6 frames from bakery-site");
  assert.deepEqual((await rows()).map((r) => r.replace(/ Matches.*/, "")), ["index.html 1440 Updated.", "index.html 768 New.", "index.html 390 New.", "account.html 1440 New.", "account.html 768 New.", "account.html 390 New."]);
  const table = await frames();
  assert.deepEqual(table.map(([name]) => name), ["Panadería Luna, 1440", "Panadería Luna, 768", "Panadería Luna, 390", "Create your account, 1440", "Create your account, 768", "Create your account, 390"]);
  assert.deepEqual(table.map(([, x]) => x), [0, 1540, 2408, 0, 1540, 2408]);
  await picture("list");
  await click("#frames li:nth-child(2) button");
  await wait(100);
  assert.equal((await run("selected")).length, 1);

  // Everything is updated, and nothing is added.
  await click("#again"); await until(/working/); await until(/list|error/);
  assert.ok((await rows()).every((r) => r.includes("Updated.")));
  assert.deepEqual(await frames(), table);

  // The window says that it updates, and offers another way.
  await click("#other"); await until(/ready/); 
  await says("go", /^Update 6 frames$/);
  await picture("update");
  await click("#old button");
  assert.equal(await text("go"), "Import 6 frames");
  await click("#old button");
  await click("#go"); await until(/working/); await until(/list|error/);

  // A frame with a change by hand is not replaced without a question.
  await run('figma.currentPage.children[1].children[0].name = "Mine"');
  await click("#again"); await wait(300);
  assert.equal(await text("askTitle"), "Replace this frame?");
  assert.equal(await text("askList"), "index.html, 768 px: you changed it in Figma");
  await picture("question");
  await click('#ask button[value=""]'); await wait(200);
  assert.equal(await run("figma.currentPage.children[1].children[0].name"), "Mine");
  await click("#again"); await wait(300); await click('#ask button[value="copies"]'); await until(/working/); await until(/list|error/);
  assert.equal((await frames()).length, 7);
  assert.equal(await run("figma.currentPage.children[1].children[0].name"), "Mine");

  // A stop keeps what is finished.
  await run("answerDelay = 400");
  await click("#again"); await until(/working/); await wait(900); await click("#back"); await until(/list|ready/);
  const stopped = await rows();
  assert.match(stopped[0], /Updated\./);
  assert.match(stopped.at(-1), /because you stopped/);
  await picture("stopped");
  await run("answerDelay = 20");

  // A page that does not answer does not stop the others.
  await click("#other"); await until(/ready/);
  await click('[data-w="768"]'); await click('[data-w="1440"]');
  await pick("away.html"); await pick("index.html");
  assert.equal(await text("go"), "Import 2 frames"); // Figma can still be busy here.
  await click("#go"); await until(/working/); await until(/list|error/, 26000);
  assert.deepEqual((await rows()).map((r) => r.split(". ")[0]), ["account.html 390 Updated", "away.html 390 Not imported"]);
  await picture("one failed");

  // The choice is explained when it makes no frames.
  await click("#other"); await until(/ready/);
  await click("#noPages");
  assert.equal(await text("widthHint"), "Choose at least one page.");
  await click("#go"); await wait(100);
  assert.match(await state(), /ready/);
  await run('{ const w = document.getElementById("width"); w.value = 50; w.oninput(); }');
  assert.match(await text("widthHint"), /200 to 4000/);
  await picture("wrong");
  assert.equal(await run("ends"), 9);

  // The next start of the plugin chooses the widths of the last import.
  await call("Page.reload");
  await wait(1000);
  await until(/empty/);
  await choose(site);
  assert.deepEqual(await chosenWidths(), ["390"]);

  // Links between the pages become prototype links, and an update brings no question.
  await choose(resolve("../testdata/pages/links"));
  await click("#allPages");
  assert.equal(await text("go"), "Import 3 frames");
  const goals = () => run(`(() => { const all = figma.currentPage.children, visit = (n) => [...n.reactions.map((r) => n.name + " > " + all.find((f) => f.id === r.actions[0].destinationId).name), ...n.children.flatMap(visit)]; return all.flatMap(visit); })()`);
  for (const again of [false, true]) {
    await click(again ? "#again" : "#go"); await until(/working/); await until(/list|error/);
    assert.deepEqual(await goals(), ["Menu > Menu", "card > Shop", "Back to the start > Links", "Menu > Menu"]);
  }
  assert.deepEqual(await run(`[...document.querySelectorAll("#frames summary")].map((s) => s.textContent).filter((s) => s.includes("link"))`), ["1 link leads to a page that is not in Figma", "1 link in a text left out"]);
  assert.equal((await rows()).filter((r) => r.includes("Updated.")).length, 3);
  await picture("links");

  // Colours and text looks become variables and text styles. A change by hand brings one question.
  assert.equal(await run("figma.allVariables.length"), 0);
  await click("#other"); await until(/ready/);
  await click("#styles"); await picture("styles");
  await says("go", /^Update 3 frames$/);
  await click("#go"); await until(/working/); await until(/list|error/);
  const names = () => run("figma.allVariables.map((v) => v.name).sort()");
  const made = await names();
  assert.ok(made.includes("card") && made.includes("ink"), made.join());
  assert.ok(await run("figma.allTextStyles.length") > 1);
  await run('figma.allVariables.find((v) => v.name === "ink").setValueForMode("mode", { r: 1, g: 0, b: 0 })');
  await click("#again"); await wait(300);
  assert.equal(await text("askTitle"), "Replace your changes?");
  assert.equal(await text("askList"), "ink: you changed it in Figma");
  await picture("styles question");
  await click('#ask button[value="replace"]'); await until(/working/); await until(/list|error/);
  assert.deepEqual(await names(), made);
  assert.notEqual(await run('figma.allVariables.find((v) => v.name === "ink").valuesByMode.mode.r'), 1);
  await call("Page.reload");
  await wait(1000);
  await until(/empty/);
  assert.equal(await run('document.getElementById("styles").checked'), true);

  // Buttons with a hover look become instances of one component. A change by hand brings one question.
  await choose(resolve("../testdata/pages/hover"));
  assert.equal(await run('document.getElementById("hover").checked'), false);
  await click("#styles"); await click("#allPages");
  const kinds = (type) => run(`(() => { const visit = (n) => [...(n.type === "${type}" ? [n.name] : []), ...n.children.flatMap(visit)]; return figma.currentPage.children.flatMap(visit); })()`);
  await click("#go"); await until(/working/); await until(/done|list|error/);
  assert.deepEqual(await kinds("COMPONENT_SET"), []);
  await click("#other"); await until(/ready/);
  await click("#hover"); await picture("hover");
  await click("#go"); await until(/working/); await until(/done|list|error/);
  const groups = await kinds("COMPONENT_SET");
  assert.deepEqual(groups, ["btn", "hover:bg-red", "grow", "arrow", "badge"]);
  assert.deepEqual(await kinds("INSTANCE"), ["btn", "btn", "btn", "hover:bg-red", "grow", "arrow", "badge"]);
  await click("#again"); await until(/working/); await until(/done|list|error/); // No question.
  assert.deepEqual(await kinds("COMPONENT_SET"), groups);
  await run('figma.currentPage.children.find((n) => n.name === "Components").children[0].children[0].fills = []');
  await click("#again"); await wait(300);
  assert.equal(await text("askTitle"), "Replace your changes?");
  assert.equal(await text("askList"), "btn: you changed it in Figma");
  await click('#ask button[value="replace"]'); await until(/working/); await until(/done|list|error/);
  assert.equal(await run('figma.currentPage.children.find((n) => n.name === "Components").children[0].children[0].fills.length'), 1);
  await call("Page.reload");
  await wait(1000);
  await until(/empty/);
  assert.deepEqual(await run('["styles", "hover"].map((id) => document.getElementById(id).checked)'), [false, true]);
  assert.deepEqual(errors, []);
  console.log("ok   the whole flow");
} catch (error) {
  await picture("problem", 0);
  console.log(`FAIL ${error.message}\n${errors.join("\n")}`);
  process.exitCode = 1;
} finally {
  await Promise.race([call("Browser.close"), wait(500)]);
  process.exit();
}
