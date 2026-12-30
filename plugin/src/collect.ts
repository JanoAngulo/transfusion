// Puts a page and its local files into one HTML text. The page runs in a sandbox that cannot read files.

const TYPES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif",
  svg: "image/svg+xml", ico: "image/x-icon", woff2: "font/woff2", woff: "font/woff", ttf: "font/ttf", otf: "font/otf",
};

// Stands for a file that is not there. The measuring script knows it and does not warn again.
const NOTHING = "data:,";

export type Chosen = { path: string; file: Blob };

const folderOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf("/"), 0));

// The path of a local file, seen from the chosen folder. `null` means that it is not a local file.
export function resolvePath(folder: string, address: string): string | null {
  const plain = address.trim();
  if (!plain || /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(plain)) return null;
  let path = plain.replace(/[?#].*$/, "");
  try { path = decodeURIComponent(path); } catch { /* A name such as "100%.png" is not encoded. */ }
  const parts = path.startsWith("/") ? [] : folder.split("/").filter(Boolean);
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

export class Files {
  missing: string[] = [];
  #files = new Map<string, Blob>();
  #urls = new Map<string, Promise<string>>();

  constructor(chosen: Chosen[]) {
    // Windows does not care about capitals in file names, so pages often mix them.
    for (const { path, file } of chosen) this.#files.set(path.toLowerCase(), file);
  }

  #find(path: string): Blob | null {
    const file = this.#files.get(path.toLowerCase()) ?? null;
    if (!file && !this.missing.includes(path)) this.missing.push(path);
    return file;
  }

  async text(path: string): Promise<string | null> {
    return (await this.#find(path)?.text()) ?? null;
  }

  async dataUrl(path: string): Promise<string | null> {
    const file = this.#find(path);
    if (!file) return null;
    const key = path.toLowerCase();
    if (!this.#urls.has(key)) this.#urls.set(key, toDataUrl(file, TYPES[key.split(".").pop()!] ?? "application/octet-stream"));
    return this.#urls.get(key)!;
  }
}

async function toDataUrl(file: Blob, type: string): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return `data:${type};base64,${btoa(text)}`;
}

async function replaceAsync(text: string, pattern: RegExp, change: (match: RegExpExecArray) => Promise<string>): Promise<string> {
  let result = "", end = 0;
  for (const match of text.matchAll(pattern)) {
    result += text.slice(end, match.index) + (await change(match));
    end = match.index + match[0].length;
  }
  return result + text.slice(end);
}

// The address is in one of the first five groups, and its conditions are in the sixth.
const IMPORT = /@import\s+(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]+))\s*\)|"([^"]*)"|'([^']*)')\s*([^;]*);/g;
const URL_VALUE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]*))\s*\)/g;

export async function inlineCss(css: string, folder: string, files: Files, open: string[] = [], remote?: string[]): Promise<string> {
  const first = remote ?? []; // Imports from other websites. CSS allows them only at the start.
  const own = await replaceAsync(css, new RegExp(`${IMPORT.source}|${URL_VALUE.source}`, "g"), async (match) => {
    const address = match.slice(1, 6).find((part) => part !== undefined);
    if (address !== undefined) {
      const path = resolvePath(folder, address);
      if (path === null) {
        first.push(match[0]);
        return "";
      }
      const text = open.includes(path) ? "" : await files.text(path);
      return text ? withConditions(await inlineCss(text, folderOf(path), files, [...open, path], first), match[6]) : "";
    }
    const path = resolvePath(folder, match[7] ?? match[8] ?? match[9] ?? "");
    return path === null ? match[0] : `url("${(await files.dataUrl(path)) ?? NOTHING}")`;
  });
  return remote ? own : first.join("") + own;
}

// `@import "a.css" layer(x) supports(y) z` becomes the blocks with the same meaning.
function withConditions(css: string, conditions: string): string {
  const [, layer, layerName, supports, media] = /^(layer(?:\(([^)]*)\))?(?=\s|$))?\s*(?:supports\(((?:[^()]|\([^()]*\))*)\))?\s*([\s\S]*)$/.exec(conditions.trim())!;
  let result = css;
  if (layer) result = `@layer${layerName ? ` ${layerName}` : ""}{${result}}`;
  if (supports) result = `@supports (${supports}){${result}}`;
  return media ? `@media ${media}{${result}}` : result;
}

export const needsLocalModules = (script: string) => /(?:\bfrom|\bimport)\s*\(?\s*["']\.{0,2}\//.test(script);

// The same JavaScript, in a form that cannot end the <script> element or hide its end.
const insideHtml = (script: string) => script.replace(/<(\/script|script|!--)/gi, "\\x3C$1");

// `folder` is where the links of the page start, or `null` if they lead to another website.
export async function collectPage(chosen: Chosen[], page: string, prelude: string, measuring: string): Promise<{ html: string; warnings: string[]; missing: string[]; folder: string | null }> {
  const files = new Files(chosen), warnings: string[] = [];
  let folder = folderOf(page);
  const text = await files.text(page);
  if (text === null) throw new Error(`${page} is not in the chosen folder`);
  const doc = new DOMParser().parseFromString(text, "text/html");
  // A security policy would block the measuring script, and a redirect would leave the page.
  for (const meta of doc.querySelectorAll("meta[http-equiv]")) {
    if (/^(content-security-policy|refresh)$/i.test(meta.getAttribute("http-equiv")!)) meta.remove();
  }
  const base = doc.querySelector("base[href]"), start = base?.getAttribute("href") ?? "";
  const isRemote = base !== null && resolvePath(folder, start || ".") === null;
  if (base && !isRemote) {
    folder = resolvePath(folder, start.replace(/[^/]*$/, "") || ".")!;
    base.removeAttribute("href");
  }
  const local = (address: string | null) => (isRemote ? null : resolvePath(folder, address ?? ""));

  for (const link of doc.querySelectorAll<HTMLLinkElement>("link[rel~=stylesheet][href]")) {
    const path = local(link.getAttribute("href"));
    if (path === null) continue;
    const style = doc.createElement("style");
    // `media="print" onload="this.media='all'"` is a way to load a style later, for all media.
    if (link.media && !link.hasAttribute("onload")) style.media = link.media;
    style.textContent = await inlineCss((await files.text(path)) ?? "", folderOf(path), files, [path]);
    link.replaceWith(style);
  }
  for (const style of doc.querySelectorAll("style")) style.textContent = await inlineCss(style.textContent, folder, files);
  for (const element of doc.querySelectorAll<HTMLElement>("[style*='url(' i]")) {
    element.setAttribute("style", await inlineCss(element.getAttribute("style")!, folder, files));
  }
  for (const element of doc.querySelectorAll("img[src], input[src]")) {
    const path = local(element.getAttribute("src"));
    if (path !== null) element.setAttribute("src", (await files.dataUrl(path)) ?? NOTHING);
  }
  for (const element of doc.querySelectorAll("svg image, svg use")) {
    for (const name of ["href", "xlink:href"]) {
      const path = local(element.getAttribute(name));
      if (path === null) continue;
      if (element.localName === "use") warnings.push(`a drawing from another file is left out: ${path}`);
      else element.setAttribute(name, (await files.dataUrl(path)) ?? NOTHING);
    }
  }
  for (const element of doc.querySelectorAll("[srcset]")) {
    const set = element.getAttribute("srcset")!;
    if (/data:/.test(set)) continue;
    const choices = await Promise.all(set.split(/,\s+|,(?=\S+\s)/).filter((c) => c.trim()).map(async (choice) => {
      const [address, ...size] = choice.trim().split(/\s+/), path = local(address);
      return [path === null ? address : (await files.dataUrl(path)) ?? NOTHING, ...size].join(" ");
    }));
    element.setAttribute("srcset", choices.join(", "));
  }
  for (const script of doc.querySelectorAll<HTMLScriptElement>("script")) {
    const module = script.type === "module", path = script.hasAttribute("src") ? local(script.getAttribute("src")) : null;
    if (path !== null) {
      const text = (await files.text(path)) ?? "";
      if (!module && script.defer) {
        // Text inside the page cannot wait, but a module does, in the right order. It starts the script.
        script.type = "module";
        script.textContent = `{const s=document.createElement("script");s.textContent=${insideHtml(JSON.stringify(text))};document.head.append(s)}`;
      } else {
        script.textContent = insideHtml(text);
        if (!module && script.async) doc.body.append(script);
      }
      for (const name of ["src", "defer", "async", "integrity", "crossorigin"]) script.removeAttribute(name);
    }
    if (module && needsLocalModules(script.textContent)) warnings.push("a script imports other local files, which is not supported: build the page first");
  }

  const first = doc.createElement("script"), measure = doc.createElement("script");
  first.textContent = prelude;
  doc.head.prepend(first);
  measure.textContent = measuring;
  doc.body.append(measure);
  const type = doc.doctype ? "<!doctype html>" : ""; // Without it, the browser uses the old layout rules.
  return { folder: isRemote ? null : folder, html: type + doc.documentElement.outerHTML, missing: files.missing, warnings: [...warnings, ...files.missing.map((path) => `missing file: ${path}`)] };
}
