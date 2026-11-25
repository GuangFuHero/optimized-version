import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";

export function attributions(style: StyleSpecification | null): string[] {
  const all = Object.values(style?.sources ?? {}).flatMap((source) => {
    const attribution = (source as { attribution?: string }).attribution;
    return attribution ? [attribution] : [];
  });
  return [...new Set(all)];
}
