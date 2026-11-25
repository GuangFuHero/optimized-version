import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";

/** The attributions of the sources that at least one visible layer, or the app itself (`alsoUsed`), draws from. */
export function attributions(style: StyleSpecification | null, alsoUsed: string[] = []): string[] {
  if (!style) return [];
  const used = new Set([
    ...alsoUsed,
    ...style.layers.flatMap((layer) =>
      "source" in layer && layer.source && layer.layout?.visibility !== "none" ? [layer.source] : [],
    ),
  ]);
  const all = Object.entries(style.sources).flatMap(([id, source]) => {
    const attribution = (source as { attribution?: string }).attribution;
    return used.has(id) && attribution ? [attribution] : [];
  });
  return [...new Set(all)];
}
