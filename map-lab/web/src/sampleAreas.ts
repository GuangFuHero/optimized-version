import { GeoJsonLayer } from "@deck.gl/layers";
import areas from "./sample-areas.json" with { type: "json" };

/** Shown as an attribution while the layer is drawn. */
export const SAMPLE_CREDIT = "Sample areas: made-up test data";

export const SAMPLE_AREAS = areas as GeoJSON.FeatureCollection;

/** The polygons of the sample fixture, with a fill and an outline. */
export function createSampleLayer() {
  return new GeoJsonLayer({
    id: "sample-areas",
    data: SAMPLE_AREAS,
    filled: true,
    stroked: true,
    getFillColor: [230, 80, 40, 90],
    getLineColor: [190, 40, 10, 255],
    getLineWidth: 3,
    lineWidthUnits: "pixels",
  });
}
