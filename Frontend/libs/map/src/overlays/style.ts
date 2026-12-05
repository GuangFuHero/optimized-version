// SPDX-License-Identifier: GPL-3.0-only
import bundled from './app.json' with { type: 'json' };

/** The overlay style (`app.json`): what every overlay component reads its look from. */
export type OverlayStyle = typeof bundled;

export const BUNDLED_STYLE: OverlayStyle = bundled;

/** `#RRGGBB` and an alpha between 0 and 1 as a deck.gl colour. */
export function rgba(hex: string, alpha = 1): [number, number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, Math.round(alpha * 255)];
}

/** `hex` mixed toward `toward` by `amount` (0 is the colour itself, 1 is `toward`): a lighter end of a gradient (toward white), a darker edge (toward black), from the same token. */
export function mix(hex: string, toward: string, amount: number): string {
  const [from, to] = [rgba(hex), rgba(toward)];
  return `#${[0, 1, 2]
    .map((i) =>
      Math.round(from[i] + (to[i] - from[i]) * amount)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`.toUpperCase();
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
function lay(base: unknown, over: unknown): unknown {
  if (!isObject(base) || !isObject(over)) return over;
  return Object.fromEntries(
    [...new Set([...Object.keys(base), ...Object.keys(over)])].map((k) => [
      k,
      k in over ? lay(base[k], over[k]) : base[k],
    ]),
  );
}

/** The three looks of the overlays: the style as it is on a light basemap, and the `dark` and `satellite` parts laid over it on those. */
export const BASEMAPS = ['light', 'dark', 'satellite'] as const;
export type Basemap = (typeof BASEMAPS)[number];

/**
 * Which basemap is showing, from the names given: a style's key ("dark", "satellite") and its own name ("map-lab dark"). Either one saying dark or satellite counts. Any other basemap is light.
 */
export function basemapOf(...names: (string | null | undefined)[]): Basemap {
  const all = names.join(' ');
  return /\bdark\b/i.test(all)
    ? 'dark'
    : /\bsatellite\b/i.test(all)
      ? 'satellite'
      : 'light';
}

/** The look on a basemap: the style with that basemap's part (only the settings that differ) laid over it. On a light basemap, or when the file has no such part, the style itself comes back, untouched. */
export const withBasemap = (
  style: OverlayStyle,
  basemap: Basemap,
): OverlayStyle =>
  basemap === 'light' || !style[basemap]
    ? style
    : (lay(style, style[basemap]) as OverlayStyle);
