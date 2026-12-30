// Figma loads one script and one HTML file, so everything for the window goes inside the HTML.
import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const options = { bundle: true, write: false, logLevel: "warning" };
const EMPTY = '<!doctype html><meta charset="utf-8"><body><!-- PLUGIN --></body>';
const asText = {
  name: "scripts of the page as text",
  setup: (b) => b.onLoad({ filter: /(measuring|prelude)\.js$/ }, async ({ path }) => ({ contents: await readFile(path, "utf8"), loader: "text" })),
};

export async function windowHtml(entry, html = EMPTY) {
  const { outputFiles } = await build({ ...options, target: "es2022", entryPoints: [entry], loader: { ".wasm": "binary" }, plugins: [asText] });
  return html.replace("<!-- PLUGIN -->", () => `<script>${outputFiles[0].text.replaceAll("</script", "<\\/script")}</script>`);
}

if (process.argv[1]?.endsWith("build.mjs")) {
  const main = await build({ ...options, target: "es2017", entryPoints: ["src/main.ts"] });
  let html = await readFile("src/window.html", "utf8");
  for (const font of ["gabarito", "instrument-sans"]) html = html.replace(`{{${font}}}`, await readFile(`fonts/${font}.woff2`, "base64"));
  await mkdir("dist", { recursive: true });
  await writeFile("dist/main.js", main.outputFiles[0].text);
  await writeFile("dist/ui.html", await windowHtml("src/ui.ts", html));
}
