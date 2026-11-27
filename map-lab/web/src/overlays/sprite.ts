import { GLYPHS } from "./glyphs.ts";

/** An icon image deck.gl's IconLayer can draw, from SVG made by the functions in this folder. */
export interface Sprite {
  url: string;
  /** Pixels of the image, `RASTER` times its size on screen so it stays sharp on a dense display. */
  width: number;
  height: number;
  anchorX: number;
  anchorY: number;
  /** Size on screen in pixels (the IconLayer's `getSize`). */
  size: number;
}

const RASTER = 2;
/** Room around a drawing for its shadow and outline. */
const PAD = 10;
const cache = new Map<string, Sprite>();

export const escapeXml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The width text takes, roughly: a Chinese character is as wide as it is tall, a Latin one about 0.6 of it. */
export function textWidth(text: string, size: number, weight = 400) {
  let width = 0;
  for (const char of text) width += /[⺀-鿿＀-￯]/.test(char) ? size : size * (weight >= 700 ? 0.64 : 0.58);
  return Math.ceil(width);
}

/** `text` cut to fit `max` pixels, ending in an ellipsis (the app's labels do the same with CSS). */
export function ellipsize(text: string, max: number, size: number, weight = 400) {
  if (textWidth(text, size, weight) <= max) return text;
  let cut = text;
  while (cut.length > 1 && textWidth(`${cut}…`, size, weight) > max) cut = cut.slice(0, -1);
  return `${cut}…`;
}

/**
 * Wraps drawing `content` (in a `width` × `height` box, origin top left) as an icon whose anchor is the box point (`ax`, `ay`).
 * `shadow` adds the app's soft drop shadow under everything drawn.
 */
export function sprite(content: string, width: number, height: number, ax: number, ay: number, shadow?: { color: string; alpha: number; blur: number; dy: number }): Sprite {
  const w = width + 2 * PAD;
  const h = height + 2 * PAD;
  const filter = shadow
    ? `<filter id="s" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="0" dy="${shadow.dy}" stdDeviation="${shadow.blur / 2}" flood-color="${shadow.color}" flood-opacity="${shadow.alpha}"/></filter>`
    : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w * RASTER}" height="${h * RASTER}" viewBox="${-PAD} ${-PAD} ${w} ${h}">${filter}<g${shadow ? ' filter="url(#s)"' : ""}>${content}</g></svg>`;
  const hit = cache.get(svg);
  if (hit) return hit;
  const made: Sprite = {
    url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    width: w * RASTER,
    height: h * RASTER,
    anchorX: (ax + PAD) * RASTER,
    anchorY: (ay + PAD) * RASTER,
    size: h,
  };
  cache.set(svg, made);
  return made;
}

/** A Lucide glyph (24×24 shapes) as a `size`-pixel `<svg>` at (x, y) in the drawing around it, stroked in `color`. */
export function glyph(name: string, x: number, y: number, size: number, color: string) {
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${GLYPHS[name] ?? ""}</svg>`;
}
