// Finds a place on the canvas for each new frame: pages are rows, and widths are columns.
export type Box = { x: number; y: number; width: number; height: number };

const GAP = 100;
const right = (box: Box) => box.x + box.width;
const bottom = (box: Box) => box.y + box.height;
const touch = (a: Box, b: Box) => a.x < right(b) && b.x < right(a) && a.y < b.y + b.height && b.y < a.y + a.height;

export class Board {
  #taken: Box[];
  #columns = new Map<number, number>();
  #row = { page: "", y: 0, height: 0 };
  #beside = new Map<string, Box[]>(); // New frames in the row of a page that was there before.

  #own: Box[];

  // `own` are the frames of this folder that are there already: new pages continue below them.
  constructor(others: Box[], widths: number[], own: Box[] = []) {
    this.#taken = [...others];
    this.#own = own;
    let x = own.length ? Math.min(...own.map((o) => o.x)) : others.length ? Math.max(...others.map(right)) + GAP : 0;
    for (const width of [...widths].sort((a, b) => b - a)) {
      this.#columns.set(width, x);
      x += width + GAP;
    }
    this.#row.y = own.length ? Math.max(...own.map(bottom)) + GAP : others.length ? Math.min(...others.map((o) => o.y)) : 0;
  }

  #avoid(box: Box, more: Box[] = []) {
    for (let hit; (hit = [...this.#taken, ...more].find((other) => touch(box, other)));) box.x = right(hit) + GAP;
  }

  // `siblings` are the frames that this page already has in Figma.
  place(page: string, width: number, height: number, siblings: Box[]): { x: number; y: number } {
    const box: Box = { x: 0, y: 0, width, height };
    if (siblings.length) {
      const row = [...siblings, ...(this.#beside.get(page) ?? [])];
      box.x = Math.max(...row.map(right)) + GAP;
      box.y = Math.min(...siblings.map((s) => s.y));
      // The folder's rows below are no obstacle: they move down at the end. See `pushDown`.
      const end = Math.max(...siblings.map(bottom));
      this.#avoid(box, this.#own.filter((o) => o.y < end));
      this.#beside.set(page, [...(this.#beside.get(page) ?? []), box]);
    } else {
      if (this.#row.page && this.#row.page !== page) {
        this.#row.y += this.#row.height + GAP;
        this.#row.height = 0;
      }
      this.#row.page = page;
      this.#row.height = Math.max(this.#row.height, height);
      box.x = this.#columns.get(width) ?? 0;
      box.y = this.#row.y;
      this.#avoid(box);
    }
    if (!siblings.length) this.#taken.push(box);
    return { x: box.x, y: box.y };
  }
}

// The frames of one page. `before` are their places before the import, and `now` after it.
export type Row = { before: Box[]; now: Box[] };

// How far each row must move down, so that a page that became longer does not cover the next one.
// A row moves only if it would be covered now, was free before, and does not cover `others` then.
export function pushDown(rows: Row[], others: Box[]): number[] {
  const moves = rows.map(() => 0), now = rows.map((row) => row.now);
  const top = (boxes: Box[]) => Math.min(...boxes.map((b) => b.y));
  const covers = (a: Box[], b: Box[]) => a.some((x) => b.some((y) => touch(x, y)));
  const order = rows.map((_, i) => i).sort((a, b) => top(rows[a].now) - top(rows[b].now));
  order.forEach((i, at) => {
    for (const j of order.slice(0, at)) {
      if (!covers(now[j], now[i]) || covers(rows[j].before, rows[i].before)) continue;
      const move = Math.max(...now[j].map(bottom)) + GAP - top(now[i]);
      const moved = now[i].map((b) => ({ ...b, y: b.y + move }));
      if (covers(others, moved)) continue;
      now[i] = moved;
      moves[i] += move;
    }
  });
  return moves;
}
