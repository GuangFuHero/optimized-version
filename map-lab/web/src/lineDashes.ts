import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";

const withoutDashesCache = new WeakMap<StyleSpecification, StyleSpecification>();

/**
 * `style` with every `line-dasharray` removed, so dashed lines draw solid. deck.gl's PathLayer keeps
 * dashed lines' dash offsets in step with the camera, and while terrain is on the screen pass and the
 * terrain texture pass use different cameras: each pass undoes the other's update and asks for a redraw,
 * so the whole draped basemap is drawn again every frame, even with the view at rest.
 * The same object comes back for the same style, so deck.gl does not see a new style on every call.
 */
export function withoutDashes(style: StyleSpecification): StyleSpecification {
  let stripped = withoutDashesCache.get(style);
  if (!stripped) {
    stripped = {
      ...style,
      layers: style.layers.map((layer) => {
        const paint = (layer as { paint?: Record<string, unknown> }).paint;
        if (!paint || !("line-dasharray" in paint)) return layer;
        const { "line-dasharray": _dashes, ...rest } = paint;
        return { ...layer, paint: rest } as typeof layer;
      }),
    };
    withoutDashesCache.set(style, stripped);
  }
  return stripped;
}
