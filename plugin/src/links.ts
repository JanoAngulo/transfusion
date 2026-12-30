// Turns the addresses of links into pages of the chosen folder.
import { resolvePath } from "./collect.ts";
import type { Node } from "./types.ts";

// The page that a link leads to. `null` means that it does not lead to another page of the folder. A
// page that is not in the folder keeps its path, so that a note can name it.
export function pageOf(address: string, page: string, folder: string, paths: string[]): string | null {
  if (address.trim().startsWith("?")) return null; // The same page with other data.
  const path = resolvePath(folder, address);
  if (path === null) return null;
  const inside = path ? `${path}/` : "";
  const wanted = [path, `${path}.html`, `${path}.htm`, `${inside}index.html`, `${inside}index.htm`].filter((p) => /\.html?$/i.test(p));
  for (const name of wanted) {
    const found = paths.find((p) => p.toLowerCase() === name.toLowerCase());
    if (found) return found === page ? null : found;
  }
  if (/\.[a-z0-9]+$/i.test(path) && !/\.html?$/i.test(path)) return null; // A picture or a document.
  return path || "index.html";
}

// Changes the address in every layer into a page, or removes it. Returns a warning for each link that
// covers only a part of a text. `folder` is `null` if the links lead to another website.
export function linkPages(root: Node, page: string, folder: string | null, paths: string[]): string[] {
  const warnings = new Set<string>();
  const find = (address: string) => (address && folder !== null ? pageOf(address, page, folder, paths) ?? "" : "");
  const visit = (node: Node) => {
    if (!node.link) {
      for (const span of node.text) {
        const target = find(span.link);
        if (target) warnings.add(`link in a sentence: “${span.text.trim()}” to ${target}`);
      }
    }
    node.link = find(node.link);
    node.children.forEach(visit);
  };
  visit(root);
  return [...warnings];
}
