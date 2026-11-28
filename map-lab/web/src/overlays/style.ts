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

/** A copy of `style` with the value at a dotted path (`pin.size`) replaced. */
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

/** `hex` mixed toward white by `amount` (0 is the colour itself, 1 white): the light end of a cluster's gradient, from the same token as the pin. */
export function tint(hex: string, amount: number): string {
  const [r, g, b] = rgba(hex);
  const mix = (v: number) => Math.round(v + (255 - v) * amount).toString(16).padStart(2, "0");
  return `#${mix(r)}${mix(g)}${mix(b)}`.toUpperCase();
}

/** `hex` mixed toward black by `amount` (0 is the colour itself, 1 black): a darker edge of the same colour. */
export function shade(hex: string, amount: number): string {
  const [r, g, b] = rgba(hex);
  const mix = (v: number) => Math.round(v * (1 - amount)).toString(16).padStart(2, "0");
  return `#${mix(r)}${mix(g)}${mix(b)}`.toUpperCase();
}
