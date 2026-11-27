import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";
import { modify, type Edit } from "jsonc-parser";

export interface TextEdit {
  from: number;
  to: number;
  insert: string;
}

/** One editable color of a layer: where it sits in `paint`, and what to call it when a layer has several. */
export interface Swatch {
  path: (string | number)[];
  label: string;
  /** `#rrggbb`, which `<input type="color">` takes. */
  hex: string;
  alpha: number;
}

export interface LayerRow {
  index: number;
  id: string;
  visible: boolean;
  /** The layer's literal colors: one for a plain color, one per output of a `match` or `case` expression. */
  swatches: Swatch[];
  /** A raster layer's `raster-saturation` (-1 grey, 0 as the image is, 1 vivid; missing is 0); undefined for other layers. */
  saturation?: number;
}

const COLOR_PROPERTY: Record<string, string> = {
  background: "background-color",
  fill: "fill-color",
  line: "line-color",
  "fill-extrusion": "fill-extrusion-color",
  symbol: "text-color",
};

const toHex = (n: number) => Math.round(n).toString(16).padStart(2, "0");

/** Reads `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb(r, g, b)` and `rgba(r, g, b, a)`; null for anything else. */
export function parseColor(value: unknown): { hex: string; alpha: number } | null {
  if (typeof value !== "string") return null;
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value);
  if (hex) {
    const digits = (hex[1].length <= 4 ? [...hex[1]].map((c) => c + c).join("") : hex[1]).toLowerCase();
    return { hex: `#${digits.slice(0, 6)}`, alpha: digits.length === 8 ? Math.round((parseInt(digits.slice(6), 16) / 255) * 100) / 100 : 1 };
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(value);
  if (!rgb) return null;
  return { hex: `#${toHex(+rgb[1])}${toHex(+rgb[2])}${toHex(+rgb[3])}`, alpha: rgb[4] === undefined ? 1 : Number(rgb[4]) };
}

/** `#rrggbb` when opaque, else `rgba(r, g, b, a)`. */
export function formatColor(hex: string, alpha: number): string {
  if (alpha >= 1) return hex;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${Number(alpha.toFixed(2))})`;
}

const OPERATORS = new Set(["==", "!=", "in", "all", "any", "get", "literal", "has", "!", "kind", "<", ">", "<=", ">="]);

/** The names a `case` condition tests for, e.g. "park,cemetery" for `["in", ["get", "kind"], ["literal", ["park", "cemetery"]]]`. */
function conditionLabel(condition: unknown): string {
  const words = [condition].flat(Infinity).filter((x): x is string | number => (typeof x === "string" || typeof x === "number") && !OPERATORS.has(String(x)));
  const text = words.join(",");
  return text.length > 24 ? text.slice(0, 23) + "…" : text;
}

function swatch(path: (string | number)[], label: string, value: unknown): Swatch[] {
  const color = parseColor(value);
  return color ? [{ path, label, ...color }] : [];
}

/** The literal colors in a paint value: itself, or the outputs of a `match` or `case` (other expressions have none). */
function swatchesOf(property: string, value: unknown): Swatch[] {
  if (!Array.isArray(value)) return swatch([property], "color", value);
  const [operator] = value;
  if (operator !== "match" && operator !== "case") return [];
  // ["match", input, key, output, key, output, …, fallback] or ["case", condition, output, …, fallback]
  const first = operator === "match" ? 2 : 1;
  const last = value.length - 1;
  const found: Swatch[] = [];
  for (let at = first; at < last; at += 2) {
    const label = operator === "match" ? String([value[at]].flat()) : conditionLabel(value[at]);
    found.push(...swatch([property, at + 1], label, value[at + 1]));
  }
  return [...found, ...swatch([property, last], "other", value[last])];
}

export function listLayers(style: StyleSpecification): LayerRow[] {
  return style.layers.map((layer, index) => {
    const property = COLOR_PROPERTY[layer.type];
    const paint = (layer as { paint?: Record<string, unknown> }).paint;
    return {
      index,
      id: layer.id,
      visible: layer.layout?.visibility !== "none",
      swatches: property ? swatchesOf(property, paint?.[property]) : [],
      ...(layer.type === "raster" ? { saturation: typeof paint?.["raster-saturation"] === "number" ? (paint["raster-saturation"] as number) : 0 } : {}),
    };
  });
}

function toTextEdits(edits: Edit[]): TextEdit[] {
  return edits.map((e) => ({ from: e.offset, to: e.offset + e.length, insert: e.content }));
}

const FORMAT = { formattingOptions: { insertSpaces: true, tabSize: 2 } };

export function setVisibility(text: string, index: number, visible: boolean): TextEdit[] {
  return toTextEdits(modify(text, ["layers", index, "layout", "visibility"], visible ? "visible" : "none", FORMAT));
}

export function setColor(text: string, index: number, path: (string | number)[], color: string): TextEdit[] {
  return toTextEdits(modify(text, ["layers", index, "paint", ...path], color, FORMAT));
}

export function setSaturation(text: string, index: number, saturation: number): TextEdit[] {
  return toTextEdits(modify(text, ["layers", index, "paint", "raster-saturation"], saturation, FORMAT));
}
