import { _TerrainExtension as TerrainExtension } from "@deck.gl/extensions";
import { BasemapLayer } from "@tangram.gl/basemap-layers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMapLayers } from "./mapLayers.ts";
import { createSampleLayer, SAMPLE_AREAS, SAMPLE_CREDIT } from "./sampleAreas.ts";
import { TerrainBasemapLayer } from "./terrainLayers.ts";
import { insertBeforeLabels, UnderLabelsBasemapLayer } from "./underLabels.ts";

describe("the sample fixture", () => {
  it("is a GeoJSON collection of polygons", () => {
    expect(SAMPLE_AREAS.type).toBe("FeatureCollection");
    expect(SAMPLE_AREAS.features.length).toBeGreaterThanOrEqual(3);
    for (const feature of SAMPLE_AREAS.features) {
      expect(feature.geometry.type).toBe("Polygon");
      const [ring] = (feature.geometry as GeoJSON.Polygon).coordinates;
      expect(ring.length).toBeGreaterThanOrEqual(4);
      expect(ring[0]).toEqual(ring.at(-1));
      for (const [longitude, latitude] of ring) {
        expect(longitude).toBeGreaterThan(121);
        expect(longitude).toBeLessThan(122);
        expect(latitude).toBeGreaterThan(23);
        expect(latitude).toBeLessThan(25);
      }
    }
  });

  it("labels every feature as made-up sample data", () => {
    for (const feature of SAMPLE_AREAS.features) {
      expect(feature.properties?.sample).toBe(true);
      expect(feature.properties?.name).toMatch(/made-up/);
      expect(feature.properties?.note).toMatch(/made-up sample area/);
    }
    expect(SAMPLE_CREDIT).toMatch(/made-up/);
  });
});

class MVTLabelLayer {
  static layerName = "MVTLabelLayer";
  props: { id: string; extensions?: unknown[] };
  constructor(props: { id: string; extensions?: unknown[] }) {
    this.props = props;
  }
  clone(props: object) {
    return new MVTLabelLayer({ ...this.props, ...props });
  }
}
class FillLayer extends MVTLabelLayer {
  static layerName = "StyledMVTLayer";
}

describe("insertBeforeLabels", () => {
  it("puts the extra layers before the first label layer", () => {
    const fill = new FillLayer({ id: "fill" });
    const labels = new MVTLabelLayer({ id: "labels" });
    expect(insertBeforeLabels([fill, labels, new FillLayer({ id: "late" })], ["sample"])).toEqual([
      fill,
      "sample",
      labels,
      expect.anything(),
    ]);
  });
  it("puts them last when there are no labels", () => {
    expect(insertBeforeLabels(["a", "b"].map((id) => new FillLayer({ id })), ["x"]).at(-1)).toBe("x");
  });
});

describe("sample layer in the basemap", () => {
  afterEach(() => vi.restoreAllMocks());

  function drawnLayers(layerClass: { prototype: object }) {
    const fill = new FillLayer({ id: "fill" });
    const labels = new MVTLabelLayer({ id: "labels" });
    vi.spyOn(BasemapLayer.prototype, "renderLayers").mockReturnValue([fill, labels] as never);
    const basemap = Object.create(layerClass.prototype);
    basemap.props = { underLabels: [createSampleLayer()], zRange: [0, 100] };
    return basemap.renderLayers() as { props: { id: string; extensions?: unknown[] } }[];
  }

  it("lies between the shapes and the labels, with no terrain extension while terrain is off", () => {
    const layers = drawnLayers(UnderLabelsBasemapLayer);
    expect(layers.map((layer) => layer.props.id)).toEqual(["fill", "sample-areas", "labels"]);
    expect(layers[1].props.extensions ?? []).toEqual([]);
  });

  it("gets the terrain extension, like the rest of the basemap, while terrain is on", () => {
    const layers = drawnLayers(TerrainBasemapLayer);
    expect(layers.map((layer) => layer.props.id)).toEqual(["fill", "sample-areas", "labels"]);
    for (const layer of layers) expect(layer.props.extensions?.at(-1)).toBeInstanceOf(TerrainExtension);
  });
});

describe("createMapLayers", () => {
  const basemap = { id: "basemap", style: { version: 8, sources: {}, layers: [] }, loadOptions: {} } as never;

  it("is the basemap alone without terrain, holding the sample layer only when asked", () => {
    const [layer, ...rest] = createMapLayers(basemap, { on: false, exaggeration: 1 }, true) as unknown as { props: { underLabels: unknown[] } }[];
    expect(rest).toEqual([]);
    expect(layer.props.underLabels).toHaveLength(1);
    const [without] = createMapLayers(basemap, { on: false, exaggeration: 1 }, false) as unknown as { props: { underLabels: unknown[] } }[];
    expect(without.props.underLabels).toEqual([]);
  });

  it("adds the terrain mesh under the draped basemap when terrain is on", () => {
    const layers = createMapLayers(basemap, { on: true, exaggeration: 2 }, true) as unknown as { id: string }[];
    expect(layers.map((layer) => layer.id)).toEqual(["terrain", "basemap-terrain"]);
  });

  it("draws dashed lines solid only while terrain is on", () => {
    const dashed = {
      version: 8,
      sources: {},
      layers: [{ id: "rail", type: "line", source: "s", paint: { "line-dasharray": [2, 2] } }],
    } as never;
    const styleOf = (layers: unknown[]) => (layers.at(-1) as { props: { style: { layers: { paint: object }[] } } }).props.style;
    const flat = createMapLayers({ ...(basemap as object), style: dashed } as never, { on: false, exaggeration: 1 }, false);
    const draped = createMapLayers({ ...(basemap as object), style: dashed } as never, { on: true, exaggeration: 1 }, false);
    expect(styleOf(flat).layers[0].paint).toHaveProperty("line-dasharray");
    expect(styleOf(draped).layers[0].paint).not.toHaveProperty("line-dasharray");
  });

  it("leaves out the contour layers when the contour switch is off, and the same style when on", () => {
    const withContours = {
      version: 8,
      sources: {},
      layers: [
        { id: "land", type: "fill", source: "p" },
        { id: "contours", type: "line", source: "contours" },
        { id: "contours_labels", type: "symbol", source: "contours" },
      ],
    } as never;
    const styleOf = (layers: unknown[]) => (layers.at(-1) as { props: { style: { layers: { id: string }[] } } }).props.style;
    const on = createMapLayers({ ...(basemap as object), style: withContours } as never, { on: false, exaggeration: 1 }, false, true);
    const off = createMapLayers({ ...(basemap as object), style: withContours } as never, { on: false, exaggeration: 1 }, false, false);
    expect(styleOf(on).layers.map((l) => l.id)).toEqual(["land", "contours", "contours_labels"]);
    expect(styleOf(off).layers.map((l) => l.id)).toEqual(["land"]);
  });
});
