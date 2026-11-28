import bundled from "../../../overlays/app.json" with { type: "json" };

/** The saved overlay style (`map-lab/overlays/app.json`): what every overlay component reads its look from. */
export type OverlayStyle = typeof bundled;

/** The file as it was when this was built, for when the server cannot be reached (a static Storybook build). */
export const BUNDLED_STYLE: OverlayStyle = bundled;

/** The saved file; `strict` throws when it cannot be read instead of answering with the bundled copy (what a save must not build on). */
export async function loadOverlayStyle(strict = false): Promise<OverlayStyle> {
  try {
    // The file can change on disk at any time, so the browser must not answer from its cache.
    const response = await fetch("/overlays/app", { cache: "no-store" });
    if (response.ok) return await response.json();
    throw new Error(`reading the overlay style failed: ${response.status}`);
  } catch (error) {
    if (strict) throw error;
    // fall through to the bundled copy
  }
  return BUNDLED_STYLE;
}

export async function saveOverlayStyle(style: OverlayStyle): Promise<void> {
  const response = await fetch("/overlays/app", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(style) });
  if (!response.ok) throw new Error(`saving the overlay style failed: ${response.status}`);
}

/** Puts the file back to what it was before its last save (the server keeps the history). */
export async function undoOverlayStyle(): Promise<void> {
  const response = await fetch("/overlays/app/undo", { method: "POST" });
  if (!response.ok) throw new Error(response.status === 409 ? "nothing to undo" : `undoing the overlay style failed: ${response.status}`);
}

/** A copy of `style` with the value at a dotted path (`teardrop.drop.size`) replaced. */
export function setIn<T>(style: T, path: string, value: unknown): T {
  const [head, ...rest] = path.split(".");
  const current = style as Record<string, unknown>;
  return { ...current, [head]: rest.length ? setIn(current[head], rest.join("."), value) : value } as T;
}

export function getIn(style: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], style);
}

/** `#RRGGBB` and an alpha between 0 and 1 as a deck.gl colour. */
export function rgba(hex: string, alpha = 1): [number, number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, Math.round(alpha * 255)];
}

/** `hex` mixed toward `toward` by `amount` (0 is the colour itself, 1 is `toward`): a lighter end of a gradient (toward white), a darker edge (toward black), from the same token. */
export function mix(hex: string, toward: string, amount: number): string {
  const [from, to] = [rgba(hex), rgba(toward)];
  return `#${[0, 1, 2].map((i) => Math.round(from[i] + (to[i] - from[i]) * amount).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
function lay(base: unknown, over: unknown): unknown {
  if (!isObject(base) || !isObject(over)) return over;
  return Object.fromEntries([...new Set([...Object.keys(base), ...Object.keys(over)])].map((k) => [k, k in over ? lay(base[k], over[k]) : base[k]]));
}

/** The three looks of the overlays: the style as it is on a light basemap, and the `dark` and `satellite` parts laid over it on those. */
export const BASEMAPS = ["light", "dark", "satellite"] as const;
export type Basemap = (typeof BASEMAPS)[number];

/**
 * Which basemap is showing, from the names given: the selected style's key in the sidebar ("dark", "satellite") and the style's own name ("map-lab dark"). Either one saying dark or satellite
 * counts, so a style edited under another key, or drawn headlessly from a saved state, is still told right. Any other basemap is light.
 */
export function basemapOf(...names: (string | null | undefined)[]): Basemap {
  const all = names.join(" ");
  return /\bdark\b/i.test(all) ? "dark" : /\bsatellite\b/i.test(all) ? "satellite" : "light";
}

/** The look on a basemap: the style with that basemap's part (only the settings that differ) laid over it. On a light basemap, or when the file has no such part, the style itself comes back, untouched. */
export const withBasemap = (style: OverlayStyle, basemap: Basemap): OverlayStyle => (basemap === "light" || !style[basemap] ? style : (lay(style, style[basemap]) as OverlayStyle));
