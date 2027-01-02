// The layer format from Blood. `format/layers.blood` is the source: change both files together.
export type Color = { r: number; g: number; b: number; a: number };
export type Stop = { at: number; color: Color };
export type Fill = { stops: Stop[]; angle: number; image: string };
export type Stroke = { color: Color; widths: number[] };
export type Shadow = { x: number; y: number; blur: number; spread: number; inset: boolean; color: Color };
export type Size = "hug" | "fill" | "fixed";

export type Layout = {
  direction: "row" | "column";
  gap: number;
  padding: number[];
  justify: "start" | "center" | "end" | "between";
  align: "start" | "center" | "end" | "baseline";
};

export type TextSpan = {
  text: string;
  family: string;
  size: number;
  weight: number;
  italic: boolean;
  line_height: number;
  letter_spacing: number;
  color: Color;
  decoration: "none" | "underline" | "strikethrough";
  gradient: Fill[];
  link: string;
};

export type Node = {
  kind: "frame" | "text" | "image" | "vector";
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fills: Fill[];
  stroke: Stroke[];
  radius: number[];
  shadows: Shadow[];
  clip: boolean;
  opacity: number;
  layout: Layout[];
  size_x: Size;
  size_y: Size;
  absolute: boolean;
  text: TextSpan[];
  text_align: "left" | "center" | "right" | "justified";
  image_fit: "fill" | "fit" | "stretch";
  svg: string;
  link: string;
  children: Node[];
  hover: Node[];
  source: string;
};

export type ImageData = { id: string; mime: string; base64: string };
export type NamedColor = { name: string; color: Color };
export type Layers = { version: number; root: Node; images: ImageData[]; colors: NamedColor[]; warnings: string[] };
