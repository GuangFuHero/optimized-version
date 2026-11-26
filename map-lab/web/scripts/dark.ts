import { formatColor, parseColor } from "../src/layers.ts";
import { hexToOklab, oklabToHex, type Oklab } from "./color.ts";

// Lightness runs from 1 (white) to 0 (black) in light. Dark flips it into [DARKEST, LIGHTEST]: white ground becomes the darkest, black text the lightest.
// Light's ground, roads and buildings are all within a few percent of white, so the flip is stretched by a power below 1 to keep them apart.
const DARKEST = 0.18;
const LIGHTEST = 0.95;
const STRETCH = 0.6;
// The most chroma a dark color keeps (OKLCH); more would be loud on a dark ground.
const MAX_CHROMA = 0.09;

/** The dark twin of a `#rrggbb` color: hue kept, lightness flipped and stretched into [DARKEST, LIGHTEST], chroma capped. */
export function darkHex(hex: string): string {
  const [L, a, b]: Oklab = hexToOklab(hex);
  const chroma = Math.hypot(a, b);
  const scale = chroma > MAX_CHROMA ? MAX_CHROMA / chroma : 1;
  return oklabToHex([DARKEST + Math.max(0, 1 - L) ** STRETCH * (LIGHTEST - DARKEST), a * scale, b * scale]);
}

/** The dark twin of any color string `parseColor` reads, keeping its alpha; other strings come back as they are. */
export function darkColor(color: string): string {
  const parsed = parseColor(color);
  return parsed ? formatColor(darkHex(parsed.hex), parsed.alpha) : color;
}

const mapColors = (value: unknown): unknown =>
  typeof value === "string" ? darkColor(value) : Array.isArray(value) ? value.map(mapColors) : value;

/** Paint values dark takes by hand instead of by the rule, by layer id: where flipping lightness gives the wrong picture. */
const OVERRIDES: Record<string, Record<string, unknown>> = {
  // Flipping would make the shaded side light and the lit side dark; here the shade is black and the lit side a soft grey.
  hillshade: { "hillshade-shadow-color": "#050709", "hillshade-highlight-color": "#6b7478", "hillshade-accent-color": "#101518" },
  // The flipped tan of the contour lines is brighter than the slopes under it; these are fainter, with the three weights kept by the style's widths.
  contours: { "line-color": ["match", ["get", "rank"], 0, "rgba(190, 170, 140, 0.12)", "rgba(200, 180, 150, 0.3)"] },
  contours_labels: { "text-color": "rgba(205, 185, 155, 0.75)" },
  // Buildings stay a step below the labels and roads, so a dense town does not glare.
  buildings: { "fill-color": "#3a3835" },
  "buildings-3d": { "fill-extrusion-color": "#3f3d39" },
};

/** `style` (light) with every paint color mapped by the rule and the overrides applied, drawn with the dark sprite. */
export function toDark<T extends { name?: string; sprite?: string; layers: any[] }>(style: T): T {
  return {
    ...style,
    name: "map-lab dark",
    sprite: "/assets/sprites/v4/dark",
    layers: style.layers.map((layer) => {
      if (!layer.paint) return layer;
      const paint = Object.fromEntries(Object.entries(layer.paint).map(([key, value]) => [key, key.endsWith("-color") ? mapColors(value) : value]));
      return { ...layer, paint: { ...paint, ...OVERRIDES[layer.id] } };
    }),
  };
}
