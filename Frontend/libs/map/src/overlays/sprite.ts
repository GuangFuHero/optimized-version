// SPDX-License-Identifier: GPL-3.0-only
import { GLYPHS } from './glyphs.ts';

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
export const PAD = 16;
const cache = new Map<string, Sprite>();

export const escapeXml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The width a character takes, roughly: a Chinese character is as wide as it is tall, a Latin one about 0.6 of it. */
export const charWidth = (char: string, size: number, weight = 400) =>
  /[⺀-鿿＀-￯]/.test(char) ? size : size * (weight >= 700 ? 0.64 : 0.58);

/** The width `text` takes, in whole pixels. */
export function textWidth(text: string, size: number, weight = 400) {
  let width = 0;
  for (const char of text) width += charWidth(char, size, weight);
  return Math.ceil(width);
}

/**
 * Wraps drawing `content` (in a `width` × `height` box, origin top left) as an icon whose anchor is the box point (`ax`, `ay`).
 * `shadow` adds the app's soft drop shadow under everything drawn.
 */
export function sprite(
  content: string,
  width: number,
  height: number,
  ax: number,
  ay: number,
  shadow?: { color: string; alpha: number; blur: number; dy: number },
): Sprite {
  const w = width + 2 * PAD;
  const h = height + 2 * PAD;
  const filter = shadow
    ? `<filter id="s" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="0" dy="${shadow.dy}" stdDeviation="${shadow.blur / 2}" flood-color="${shadow.color}" flood-opacity="${shadow.alpha}"/></filter>`
    : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w * RASTER}" height="${h * RASTER}" viewBox="${-PAD} ${-PAD} ${w} ${h}">${filter}<g${shadow ? ' filter="url(#s)"' : ''}>${content}</g></svg>`;
  const key = `${svg}|${ax}|${ay}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const made: Sprite = {
    url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    width: w * RASTER,
    height: h * RASTER,
    anchorX: (ax + PAD) * RASTER,
    anchorY: (ay + PAD) * RASTER,
    size: h,
  };
  cache.set(key, made);
  return made;
}

/** A Lucide glyph (24×24 shapes) as a `size`-pixel `<svg>` at (x, y) in the drawing around it, stroked in `color` with a line `lineWidth` px wide as drawn (so 24 / size times that in the glyph's own units). */
export function glyph(
  name: string,
  x: number,
  y: number,
  size: number,
  color: string,
  lineWidth: number,
) {
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${(lineWidth * 24) / size}" stroke-linecap="round" stroke-linejoin="round">${GLYPHS[name] ?? ''}</svg>`;
}
