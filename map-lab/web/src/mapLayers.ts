import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";
import type { TerrainState } from "./elevation.ts";
import { withoutDashes } from "./lineDashes.ts";
import { createSampleLayer } from "./sampleAreas.ts";
import { createTerrainLayers } from "./terrainLayers.ts";
import { UnderLabelsBasemapLayer } from "./underLabels.ts";

const withoutContoursCache = new WeakMap<StyleSpecification, StyleSpecification>();

/** `style` without its contour layers; the app's contour switch hides them all at once, which the layer list's visibility edits would not. */
export function withoutContours(style: StyleSpecification): StyleSpecification {
  let hidden = withoutContoursCache.get(style);
  if (!hidden) withoutContoursCache.set(style, (hidden = { ...style, layers: style.layers.filter((layer) => !("source" in layer && layer.source === "contours")) }));
  return hidden;
}

/** The layers deck.gl draws (with terrain on, dashed lines are drawn solid, see `withoutDashes`): the basemap, the sample areas under its labels when asked, and the terrain (with all of them draped on it) when on. */
export function createMapLayers(basemapProps: { id: string; style: StyleSpecification; loadOptions: object }, terrain: TerrainState, sampleAreas: boolean, contours = true) {
  const style = contours ? basemapProps.style : withoutContours(basemapProps.style);
  const props = {
    ...basemapProps,
    style: terrain.on ? withoutDashes(style) : style,
    underLabels: sampleAreas ? [createSampleLayer()] : [],
  };
  return terrain.on
    ? createTerrainLayers(props, terrain.exaggeration)
    : [new (UnderLabelsBasemapLayer as unknown as new (props: object) => never)(props)];
}
