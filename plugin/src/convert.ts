// Runs the converter, which is written in Blood and compiled to WebAssembly.
import type { Layers } from "./types.ts";

type Converter = {
  memory: WebAssembly.Memory;
  __wasm_call_ctors?: () => void;
  blood_alloc: (size: number, align: number) => number;
  w2f_convert: (input: number, inputLength: number, out: number, outLength: number) => number;
};

const ERRORS: Record<number, string> = {
  [-1]: "the measurements of the page could not be read",
  [-2]: "the page is empty",
  [-3]: "the page is too large",
};

// The JSON reader of Blood stops at 128 levels, and every element needs two.
const MOST_LEVELS = 60;

type Element = { children?: Element[] };
const levels = (element: Element): number => 1 + Math.max(0, ...(element.children ?? []).map(levels));

export async function convert(capture: string, wasm: Uint8Array): Promise<Layers> {
  // The converter only copies the pictures. Without them it needs much less memory.
  const page = JSON.parse(capture);
  const images = page.images ?? [];
  if (page.root && levels(page.root) > MOST_LEVELS) throw new Error(`the page has more than ${MOST_LEVELS} elements inside each other`);
  const input = new TextEncoder().encode(JSON.stringify({ ...page, images: page.images && [] }));

  // Every page gets a new converter, so its memory is free again afterwards.
  const { instance } = await WebAssembly.instantiate(wasm as Uint8Array<ArrayBuffer>, {});
  const blood = instance.exports as unknown as Converter;
  blood.__wasm_call_ctors?.();
  const room = input.length * 4 + 1_000_000;
  // `>>> 0`: an address above 2 GB would be negative in JavaScript.
  const from = blood.blood_alloc(input.length, 16) >>> 0;
  const to = blood.blood_alloc(room, 16) >>> 0;
  new Uint8Array(blood.memory.buffer, from, input.length).set(input);
  const length = blood.w2f_convert(from, input.length, to, room);
  if (length < 0) throw new Error(ERRORS[length] ?? "the page could not be converted");
  const layers = JSON.parse(new TextDecoder().decode(new Uint8Array(blood.memory.buffer, to, length)));
  return { ...layers, images };
}
