import { parseColor } from "../src/layers.ts";
import { COLOR_BLINDNESS, contrast, deltaE, hexToOklab, simulate } from "./color.ts";
import { buildStyle, type PresetName } from "./style.ts";

type Layer = { id: string; paint?: Record<string, any> };

/** `color` (a `#rrggbb`, `rgb()` or `rgba()` string) laid over the opaque `ground`, as `#rrggbb`. */
export function over(color: string, ground: string): string {
  const { hex, alpha } = parseColor(color)!;
  const mix = [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * alpha + parseInt(ground.slice(i, i + 2), 16) * (1 - alpha)));
  return `#${mix.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

const paintOf = (layers: Layer[], id: string, key: string) => layers.find((l) => l.id === id)!.paint![key];
const solid = (color: string, ground: string) => over(color, ground);

/** The main label layers, with the colors of their text and halo, and the ground they sit on. */
export function labelPairs(name: PresetName) {
  const layers = buildStyle(name).layers as Layer[];
  const ground = solid(paintOf(layers, "earth", "fill-color"), "#000000");
  const text = (id: string) => {
    const color = layers.find((l) => l.id === id)!.paint!["text-color"];
    return Array.isArray(color) ? color.at(-1) : color;
  };
  return ["places_locality", "roads_labels_major", "water_label_lakes", "pois", "contours_labels"].map((id) => {
    const halo = layers.find((l) => l.id === id)!.paint!["text-halo-color"] as string | undefined;
    const fg = solid(text(id), ground);
    return { id, vsGround: contrast(fg, ground), vsHalo: halo ? contrast(fg, solid(halo, ground)) : null };
  });
}

/** The pairs a map reader has to tell apart, as `#rrggbb` after laying translucent colors over the ground. */
export function keyPairs(name: PresetName): { pair: string; a: string; b: string }[] {
  const layers = buildStyle(name).layers as Layer[];
  const earth = solid(paintOf(layers, "earth", "fill-color"), "#000000");
  const park = paintOf(layers, "landuse_park", "fill-color");
  const parkColor = solid(park[2], earth);
  const index = paintOf(layers, "contours", "line-color").at(-1);
  return [
    { pair: "water / land", a: solid(paintOf(layers, "water", "fill-color"), earth), b: earth },
    { pair: "park / ground", a: parkColor, b: earth },
    { pair: "highway / other roads", a: solid(paintOf(layers, "roads_highway", "line-color"), earth), b: solid(paintOf(layers, "roads_major", "line-color"), earth) },
    { pair: "contours / ground", a: solid(index, earth), b: earth },
  ];
}

export const BLINDNESS = Object.keys(COLOR_BLINDNESS) as (keyof typeof COLOR_BLINDNESS)[];

/** OKLab distance of each key pair as seen normally and with protan, deutan and tritan vision. */
export function distances(name: PresetName) {
  return keyPairs(name).map(({ pair, a, b }) => ({
    pair,
    normal: deltaE(hexToOklab(a), hexToOklab(b)),
    ...Object.fromEntries(BLINDNESS.map((kind) => [kind, deltaE(hexToOklab(simulate(a, kind)), hexToOklab(simulate(b, kind)))])),
  })) as ({ pair: string; normal: number } & Record<(typeof BLINDNESS)[number], number>)[];
}

if (process.argv[1]?.endsWith("colorReport.ts")) {
  for (const name of ["light", "dark"] as PresetName[]) {
    console.log(`\n${name}: label contrast (WCAG)`);
    for (const row of labelPairs(name)) console.log(`  ${row.id}: ${row.vsGround.toFixed(2)} vs ground, ${row.vsHalo?.toFixed(2) ?? "-"} vs halo`);
    console.log(`${name}: OKLab distance, normal / protan / deutan / tritan`);
    for (const row of distances(name)) console.log(`  ${row.pair}: ${[row.normal, row.protan, row.deutan, row.tritan].map((d) => d.toFixed(3)).join(" / ")}`);
  }
}
