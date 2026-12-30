// Says in plain words what the import changed or left out.
export type Note = { title: string; help: string; items: string[] };

type Kind = { match: RegExp; one: string; many: string; help: string };

// The order is the order on the screen: first what the person can repair.
const KINDS: Kind[] = [
  { match: /^missing file: (.*)$/s, one: "file not found", many: "files not found", help: "The page asks for them, but they are not in what you chose." },
  { match: /^image could not be read: (.*)$/s, one: "picture could not be loaded", many: "pictures could not be loaded", help: "Their website does not share them." },
  { match: /^a script of the page stopped: (.*)$/s, one: "script on your page stopped", many: "scripts on your page stopped", help: "Content that it adds can be missing." },
  { match: /^font (.*) is not installed, Inter is used$/s, one: "font replaced with Inter", many: "fonts replaced with Inter", help: "Install the font to use it in Figma." },
  { match: /^link without a frame: (.*)$/s, one: "link leads to a page that is not in Figma", many: "links lead to pages that are not in Figma", help: "Import these pages, and then update this one." },
  { match: /^link in a sentence: (.*)$/s, one: "link in a text left out", many: "links in a text left out", help: "Figma links a whole layer, not single words." },
  { match: /^(.*?): (?:uses exact positions, because .*|CSS grid uses exact positions)$/s, one: "part keeps fixed positions", many: "parts keep fixed positions", help: "Same look, but without auto layout." },
  { match: /^(.*)$/s, one: "detail left out", many: "details left out", help: "Figma shows these in another way, or not at all." },
];

export function groupNotes(warnings: string[]): Note[] {
  const found = KINDS.map(() => [] as string[]);
  for (const warning of warnings) {
    const kind = KINDS.findIndex(({ match }) => match.test(warning));
    found[kind].push(KINDS[kind].match.exec(warning)![1]);
  }
  return KINDS.flatMap(({ one, many, help }, i) => {
    const items = found[i];
    return items.length ? [{ title: `${items.length} ${items.length === 1 ? one : many}`, help, items }] : [];
  });
}

// The design accepts 8 px, because Figma and the browser do not measure text in the same way.
export function placement(pixels: number, layer: string): string {
  if (pixels <= 8) return pixels < 0.5 ? "Matches your page." : `Matches your page within ${Math.ceil(pixels)} px.`;
  return `“${shorten(layer, 24)}” is ${Math.round(pixels)} px from its place.`;
}

// The end of a path says most, so the middle goes away.
export function shorten(text: string, most: number): string {
  if (text.length <= most) return text;
  const start = Math.floor((most - 1) * 0.35);
  return `${text.slice(0, start)}…${text.slice(text.length - (most - 1 - start))}`;
}
