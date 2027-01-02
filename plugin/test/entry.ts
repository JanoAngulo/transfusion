// Stands in for the plugin window: it gets files by message and gives the layers back.
import { importPage } from "../src/import.ts";
addEventListener("message", async ({ source, data }) => {
  if (source !== parent || !data.files) return;
  const steps = [1];
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts allow-forms");
  frame.style.cssText = "position:fixed;left:0;top:0;border:0;width:1440px;height:900px;transform:scale(.25);transform-origin:0 0";
  document.body.append(frame);
  try {
    const files = data.files.map(({ path, bytes }: { path: string; bytes: ArrayBuffer }) => ({ path, file: new Blob([bytes]) }));
    parent.postMessage({ layers: await importPage(files, "index.html", frame, (s) => steps.push(s), new AbortController().signal, data.hover) }, "*");
  } catch (error) { parent.postMessage({ error: `${steps.at(-1)} ${error}` }, "*"); }
  frame.remove();
});
parent.postMessage({ ready: true }, "*");
