// Imports the test pages in Edge, in a window without an origin like the one in Figma.
// Run it with `npm run test:window`. A name after it runs one page: `npm run test:window -- landing`.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { windowHtml } from "../build.mjs";

const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const PAGES = "../testdata/pages";
const names = process.argv.slice(2).length ? process.argv.slice(2) : ["landing", "form", "cards", "modern", "local", "tricky", "links", "hover"];

async function filesOf(name) {
  const all = await readdir(`${PAGES}/${name}`, { recursive: true, withFileTypes: true });
  return Promise.all(all.filter((f) => f.isFile()).map(async (f) => {
    const full = join(f.parentPath, f.name);
    return { path: full.replaceAll("\\", "/").split(`/pages/${name}/`)[1], base64: (await readFile(full)).toString("base64") };
  }));
}

// The plugin window is dark, but the pages in it must still see a light system.
const top = `<!doctype html><style>:root { color-scheme: dark }</style><iframe id="f" sandbox="allow-scripts allow-forms" style="width:360px;height:420px"></iframe><script>
  const f = document.getElementById("f"), tell = (path, body) => fetch(path, { method: "POST", body: JSON.stringify(body) });
  onmessage = async ({ data }) => {
    if (!data.ready) await tell("/result", data);
    const { files, hover } = await (await fetch("/next")).json();
    if (files) f.contentWindow.postMessage({ hover, files: files.map((x) => ({ path: x.path, bytes: Uint8Array.from(atob(x.base64), (c) => c.charCodeAt(0)).buffer })) }, "*");
  };
  f.src = "/window";
</script>`;

const page = await windowHtml("test/entry.ts"), results = new Map(), queue = [...names];
let finish;
const finished = new Promise((done) => { finish = done; });
const server = http.createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  if (request.url === "/result") {
    console.log(`${names[results.size]} answered after ${Math.round(performance.now() / 100) / 10} s`);
    results.set(names[results.size], JSON.parse(Buffer.concat(chunks)));
  }
  if (request.url === "/next") {
    const name = queue.shift();
    response.end(JSON.stringify({ files: name ? await filesOf(name) : null, hover: name === "hover" }));
    if (!name) finish();
    return;
  }
  response.setHeader("content-type", "text/html; charset=utf-8");
  response.end(request.url === "/window" ? page : request.url === "/" ? top : "");
}).listen(0, "127.0.0.1");
await new Promise((done) => server.once("listening", done));

// The same profile every time: Edge needs much longer to start with a new one.
const profile = join(tmpdir(), "web-to-figma-test-edge");
spawn(EDGE, ["--headless=new", "--remote-debugging-port=0", "--no-first-run", "--disable-extensions", "--disable-sync",
  `--user-data-dir=${profile}`, "--window-size=1600,1000", `http://127.0.0.1:${server.address().port}/`], { stdio: "ignore" });
await Promise.race([finished, new Promise((done) => setTimeout(done, 40000))]);
// Edge can continue under another process number, so the profile finds it.
spawnSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"name='msedge.exe'\" | ? { $_.CommandLine -like '*web-to-figma-test-edge*' } | % { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"]);
server.close();
server.closeAllConnections();

const texts = (node) => [...node.text.map((t) => t.text), ...node.children.flatMap(texts)];
let failed = 0;
for (const name of names) {
  try {
    const { layers, error } = results.get(name) ?? { error: "no answer" };
    if (name === "away") {
      assert.match(error, /did not answer in 20 seconds/);
      console.log("ok   away");
      continue;
    }
    assert.equal(error, undefined);
    if (name === "local") {
      assert.deepEqual(texts(layers.root), ["Local files", "Theme: 9"]);
      assert.equal(layers.images.length, 1);
      assert.deepEqual(layers.warnings, ["missing file: img/none.png"]);
    } else if (name === "tricky") {
      assert.deepEqual(texts(layers.root), ["light", "library", "a=1; b=2"]);
      const [color] = layers.root.fills.map((f) => f.stops[0].color);
      assert.deepEqual([color.r, color.g, color.b].map((c) => Math.round(c * 255)), [1, 2, 3]);
      assert.match(JSON.stringify(layers.root), /<image[^>]*data:image/);
      assert.deepEqual(layers.warnings, ["a script of the page stopped: Uncaught ReferenceError: missingFunction is not defined"]);
    } else if (name === "links") {
      const linked = (node) => [...(node.link ? [[node.kind, node.name, node.link]] : []), ...node.children.flatMap(linked)];
      assert.deepEqual(linked(layers.root), [["text", "Menu", "menu.html"], ["frame", "card", "shop/index.html"], ["text", "About us", "about.html"]]);
      assert.deepEqual(layers.colors.map(({ name, color }) => [name, Math.round(color.r * 255)]).sort(), [["--card", 238], ["--ink", 17]]);
      assert.deepEqual(layers.warnings, ["link in a sentence: “the menu” to menu.html"]);
    } else if (name === "hover") {
      const all = [], visit = (n) => { all.push(n); n.children.forEach(visit); };
      visit(layers.root);
      const find = (words) => all.findLast((n) => n.kind === "frame" && texts(n).join("").startsWith(words));
      const fill = (n) => { const c = n?.fills[0]?.stops[0].color; return c && [c.r, c.g, c.b].map((p) => Math.round(p * 255)); };
      for (const words of ["Buy", "Add to cart", "Menu"]) assert.deepEqual([fill(find(words)), fill(find(words).hover[0])], [[0, 170, 85], [0, 136, 51]], words);
      assert.equal(find("Menu").link, "menu.html");
      assert.equal(find("Buy").source, "button btn");
      assert.deepEqual(find("Buy").hover[0].children[0].text[0].color, { r: 1, g: 1, b: 0, a: 1 });
      assert.deepEqual(fill(find("Tail").hover[0]), [204, 0, 0]);
      assert.deepEqual([find("Grow").w, find("Grow").h], [find("Grow").hover[0].w, find("Grow").hover[0].h]);
      // What `::before` and `::after` show follows the mouse too, and the default look stays.
      const colors = (n) => n.children.flatMap((c) => c.text.map(({ text, color }) => [text, Math.round(color.r * 255)]));
      assert.deepEqual([colors(find("Next")), colors(find("Next").hover[0])], [[["Next>", 17]], [["Next>", 255]]]);
      const bar = (n) => { const b = n.children.find((c) => c.name === "before"); return [Math.round(b.w / n.w * 100), fill(b)]; };
      assert.deepEqual([bar(find("Line")), bar(find("Line").hover[0])], [[50, [0, 170, 85]], [100, [204, 0, 0]]]);
      for (const words of ["Lift", "Still", "Bread"]) assert.deepEqual(find(words).hover, [], words);
      assert.ok(all.filter((n) => n.kind === "text" && n.name === "Text link").every((n) => !n.hover.length));
      assert.deepEqual(layers.warnings.map((w) => w.replace(/matrix.*/, "")), ["grow: left out transform: ", "lift: left out transform: "]);
    } else if (name === "tailwind") {
      assert.match(JSON.stringify(layers.root), /Poppins/);
      assert.ok(layers.root.children[0].shadows.length + layers.root.children[0].children.length);
      console.log(JSON.stringify(layers.warnings), layers.root.children.map((c) => [c.name, c.radius, c.layout[0]?.direction]));
    } else assert.deepEqual({ ...layers, images: [] }, JSON.parse(await readFile(`../testdata/layers/${name}.json`, "utf8")));
    console.log(`ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL ${name}: ${error.message.slice(0, 1500)}`);
  }
}
process.exit(failed ? 1 : 0);
