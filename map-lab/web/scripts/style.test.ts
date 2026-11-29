import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { attributions } from "../src/attribution.ts";
import { listLayers, parseColor } from "../src/layers.ts";
import { darkColor } from "./dark.ts";
import { evaluate } from "../src/problems.ts";
import { createExpression, featureFilter } from "@maplibre/maplibre-gl-style-spec";
import { buildStyle, placeTierExpression, PRESET_NAMES, type PresetName } from "./style.ts";

const style = buildStyle();
const layer = (id: string) => style.layers.find((l) => l.id === id) as any;

describe("generated light style", () => {
  it("reads tiles from the local tile server", () => {
    expect(style.sources.protomaps.tiles).toEqual(["/tiles/protomaps/{z}/{x}/{y}"]);
    expect(style.sources.protomaps.maxzoom).toBe(15);
    expect(style.sources.protomaps.attribution).toContain("Protomaps");
  });

  it("reads Overture buildings from the tile server", () => {
    expect(style.sources.buildings.tiles).toEqual(["/tiles/overture-buildings/{z}/{x}/{y}"]);
    expect(style.sources.buildings.maxzoom).toBe(14);
    expect(style.sources.buildings.attribution).toContain("Overture");
  });

  it("credits every Overture buildings contributor", () => {
    for (const credit of ["Overture Maps Foundation", "OpenStreetMap", "Esri Community Maps", "Microsoft", "Google Open Buildings", "Shi et al."]) {
      expect(style.sources.buildings.attribution).toContain(credit);
    }
  });

  it("offers GlobalBuildingAtlas tiles from the tile server, only at zoom 14", () => {
    expect(style.sources["gba-buildings"]).toMatchObject({
      type: "vector",
      tiles: ["/tiles/gba-buildings/{z}/{x}/{y}"],
      minzoom: 14,
      maxzoom: 14,
    });
    expect(style.sources["gba-buildings"].attribution).toBe("GlobalBuildingAtlas (Zhu et al., TUM), CC BY-NC 4.0");
  });

  it("draws the extrusions from the Overture source unless the editor switches it", () => {
    expect(layer("buildings-3d").source).toBe("buildings");
  });

  it.each(PRESET_NAMES)("%s has both building sources", (name) => {
    const sources = buildStyle(name as PresetName).sources;
    expect(Object.keys(sources)).toEqual(expect.arrayContaining(["buildings", "gba-buildings"]));
  });

  it("extrudes buildings from zoom 15, above the roads and below the labels", () => {
    const extrusion = layer("buildings-3d");
    expect(extrusion).toMatchObject({ type: "fill-extrusion", source: "buildings", "source-layer": "building", minzoom: 15 });
    expect(extrusion.filter).toEqual(["!=", ["get", "is_underground"], true]);
    expect(extrusion.paint["fill-extrusion-height"]).toEqual(["coalesce", ["get", "height"], ["*", ["get", "num_floors"], 3], 3]);
    expect(extrusion.paint["fill-extrusion-base"]).toEqual(["coalesce", ["get", "min_height"], 0]);
    expect(extrusion.paint["fill-extrusion-color"]).toBe("#d6d0c4");
    const ids = style.layers.map((l) => l.id);
    expect(ids.indexOf("buildings-3d")).toBeGreaterThan(ids.indexOf("roads_highway"));
    expect(ids.indexOf("buildings-3d")).toBeLessThan(ids.indexOf("roads_labels_major"));
    expect(ids.indexOf("buildings-3d")).toBeLessThan(ids.indexOf("places_locality"));
  });

  it("reads Terrarium elevation tiles from the tile server", () => {
    expect(style.sources.dem).toMatchObject({
      type: "raster-dem",
      encoding: "terrarium",
      tiles: ["/tiles/dem/{z}/{x}/{y}"],
      tileSize: 512,
      maxzoom: 12,
    });
    expect(style.sources.dem.attribution).toContain("Mapterhorn");
  });

  it("shades the terrain above the land fills, just before water and below roads, without a terrain property", () => {
    const ids = style.layers.map((l) => l.id);
    expect(ids.indexOf("hillshade")).toBeGreaterThan(ids.indexOf("landuse_park"));
    expect(ids.indexOf("hillshade")).toBe(ids.indexOf("water") - 4);
    expect(ids.indexOf("hillshade")).toBeLessThan(ids.indexOf("roads_highway"));
    expect(layer("hillshade")).toMatchObject({ type: "hillshade", source: "dem" });
    expect(layer("hillshade").paint).toEqual({
      "hillshade-exaggeration": 0.35,
      "hillshade-shadow-color": "#9aa5a8",
      "hillshade-highlight-color": "#ffffff",
      "hillshade-accent-color": "#c9d3d5",
    });
    expect(style).not.toHaveProperty("terrain");
  });

  it("lets the shading show through park and forest fills until zoom 14", () => {
    expect(layer("landuse_park").paint["fill-opacity"]).toEqual(["interpolate", ["linear"], ["zoom"], 6, 0, 11, 0.45, 14, 1]);
  });

  describe("light-hillshade-top", () => {
    const top = buildStyle("light-hillshade-top");
    const ids = top.layers.map((l) => l.id);
    const topLayer = (id: string) => top.layers.find((l) => l.id === id) as any;

    it("draws the hillshade above the park and forest fills, below water, roads, buildings and labels", () => {
      for (const fill of ["landcover", "landuse_park", "landuse_urban_green"]) {
        expect(ids.indexOf("hillshade")).toBeGreaterThan(ids.indexOf(fill));
      }
      for (const above of ["water", "roads_highway", "buildings", "buildings-3d", "places_locality"]) {
        expect(ids.indexOf("hillshade")).toBeLessThan(ids.indexOf(above));
      }
    });

    it("keeps the park fill opacity the Protomaps flavor gives it", () => {
      expect(topLayer("landuse_park").paint["fill-opacity"]).toEqual(["interpolate", ["linear"], ["zoom"], 6, 0, 11, 1]);
    });

    it("differs from light only in that layer order and opacity", () => {
      const strip = (s: ReturnType<typeof buildStyle>) =>
        s.layers.filter((l) => !["hillshade", "landuse_park", "contours", "contours_labels", "boundaries_county"].includes(l.id));
      expect(strip(top)).toEqual(strip(style));
      expect({ ...top, layers: [], name: "" }).toEqual({ ...style, layers: [], name: "" });
    });
  });

  it("stops the flat Protomaps buildings where the extrusions start", () => {
    expect(layer("buildings").maxzoom).toBe(15);
  });

  it("loads glyphs and sprites through the asset proxy", () => {
    expect(style.glyphs).toMatch(/^\/assets\/fonts\//);
    expect(style.sprite).toMatch(/^\/assets\/sprites\//);
  });

  it("has no road shields", () => {
    const ids = style.layers.map((l) => l.id);
    expect(ids).not.toContain("roads_shields");
  });

  it("applies the target colors to the layers they are meant for", () => {
    expect(layer("background").paint["background-color"]).toBe("#f2f2f2");
    expect(layer("earth").paint["fill-color"]).toBe("#ffffff");
    expect(layer("water").paint["fill-color"]).toBe("#eaf6f8");
    expect(layer("landuse_urban_green").paint["fill-color"]).toBe("rgba(230, 243, 214, 0.25)");
    expect(JSON.stringify(layer("landuse_park").paint["fill-color"])).toContain("#e6f3d6");
    expect(layer("roads_highway").paint["line-color"]).toBe("#f4d2c5");
    expect(layer("roads_major").paint["line-color"]).toBe("#f4f4f4");
  });

  it("colors highway labels darker than arterial labels", () => {
    expect(JSON.stringify(layer("roads_labels_major").paint["text-color"])).toBe(
      '["match",["get","kind"],"highway","#4e4e4e","#787878"]',
    );
  });

  it("labels places in Traditional Chinese", () => {
    expect(JSON.stringify(layer("places_locality").layout["text-field"])).toContain("name:zh-Hant");
  });

  it.each(PRESET_NAMES as PresetName[])("matches the committed styles/%s.json", (name) => {
    const committed = readFileSync(new URL(`../../styles/${name}.json`, import.meta.url), "utf8");
    expect(JSON.parse(committed)).toEqual(buildStyle(name));
  });


  describe("landmarks and road labels", () => {
    it.each(PRESET_NAMES as PresetName[])("%s labels only the landmark kinds, from the zoom their data gives them, in white halos", (name) => {
      const pois = buildStyle(name).layers.find((l) => l.id === "pois") as any;
      expect(pois.filter[0]).toBe("all");
      expect(pois.filter[1]).toEqual(["in", ["get", "kind"], ["literal", ["station", "bus_station", "ferry_terminal", "aerodrome", "university", "school", "hospital", "townhall", "police", "fire_station", "courthouse"]]]);
      expect(pois.filter[2]).toEqual([">=", ["zoom"], ["+", ["get", "min_zoom"], 0]]);
      expect(pois.paint["text-halo-color"]).toBe(name === "dark" ? darkColor("#ffffff") : name === "satellite" ? "#14181c" : "#ffffff");
    });

    it("hides the labels of minor roads, service roads and paths and keeps the major ones", () => {
      const ids = style.layers.map((l) => l.id);
      expect(ids).not.toContain("roads_labels_minor");
      expect(ids).toContain("roads_labels_major");
    });
  });

  describe("contour colors", () => {
    it.each(PRESET_NAMES as PresetName[])("%s draws thin lines fainter than the 100 m lines, both with alpha", (name) => {
      const built = buildStyle(name);
      const [, , , minor, index] = (built.layers.find((l) => l.id === "contours") as any).paint["line-color"];
      const alpha = (color: string) => Number(/^rgba\(.*, ([\d.]+)\)$/.exec(color)![1]);
      expect(alpha(minor)).toBeLessThan(alpha(index));
      expect(alpha(index)).toBeLessThan(1);
    });
  });

  describe("colors kept for overlays", () => {
    /** Hue in degrees, saturation and lightness of `#rrggbb`. */
    function hsl(hex: string) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const d = max - min;
      const l = (max + min) / 2;
      if (d === 0) return { h: 0, s: 0, l };
      const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      return { h: h * 60, s: d / (1 - Math.abs(2 * l - 1)), l };
    }
    /** Warm (red to yellow, 0-60° and 330-360°), saturated (HSL saturation 0.5 or more) and neither dark nor pale (lightness 0.25 to 0.8): the colors ticket overlays keep. */
    const reserved = (hex: string) => {
      const { h, s, l } = hsl(hex);
      return (h < 60 || h >= 330) && s >= 0.5 && l >= 0.25 && l <= 0.8;
    };
    const colorsIn = (value: unknown): string[] =>
      typeof value === "string" ? (parseColor(value) ? [value] : []) : Array.isArray(value) ? value.flatMap(colorsIn) : value && typeof value === "object" ? Object.values(value).flatMap(colorsIn) : [];

    it("catches saturated warm colors and lets pale tints, near-whites, greens and greys through", () => {
      for (const hex of ["#ff0000", "#cb6704", "#e8a317", "#d94f4f", "#ffb066"]) expect(reserved(hex)).toBe(true);
      for (const hex of ["#f4d2c5", "#ffffff", "#e6f3d6", "#20834d", "#a8916f", "#7d8589", "#ef56ba", "#fff3d7"]) expect(reserved(hex)).toBe(false);
    });

    it.each(PRESET_NAMES as PresetName[])("%s has no warm saturated color in any paint property", (name) => {
      // The photo is exempt: a raster layer has no colors of its own to check.
      const found = (buildStyle(name).layers as any[]).filter((l) => l.type !== "raster").flatMap((l) => colorsIn(l.paint).filter((c) => reserved(parseColor(c)!.hex)).map((c) => `${l.id}: ${c}`));
      expect(found).toEqual([]);
    });
  });

  describe("landmark text", () => {
    it.each(PRESET_NAMES as PresetName[])("%s gives every landmark kind a color of its own branch or the civic one, never white", (name) => {
      const color = (buildStyle(name).layers.find((l) => l.id === "pois") as any).paint["text-color"] as unknown[];
      const kinds = ["station", "bus_station", "ferry_terminal", "aerodrome", "university", "school", "hospital", "townhall", "police", "fire_station", "courthouse"];
      // A case expression: the color of a kind is that of the first branch listing it, else the fallback.
      const colorOf = (kind: string) => {
        for (let i = 1; i < color.length - 1; i += 2) if (JSON.stringify(color[i]).includes(`"${kind}"`)) return color[i + 1];
        return color.at(-1);
      };
      for (const kind of kinds) expect(colorOf(kind)).not.toBe("#ffffff");
      expect(color.at(-1)).toBe(colorOf("school"));
    });

    it.each(PRESET_NAMES as PresetName[])("%s draws landmarks as centred text, with no icon or offset", (name) => {
      const layout = (buildStyle(name).layers.find((l) => l.id === "pois") as any).layout;
      expect(layout).not.toHaveProperty("icon-image");
      expect(layout).not.toHaveProperty("text-offset");
      expect(layout).not.toHaveProperty("text-variable-anchor");
      expect(layout).toHaveProperty("text-field");
    });

    it.each(PRESET_NAMES as PresetName[])("%s has the contour colors in the form the sidebar controls write", (name) => {
      const built = buildStyle(name);
      const line = (built.layers.find((l) => l.id === "contours") as any).paint["line-color"];
      expect(line.slice(0, 3)).toEqual(["match", ["get", "rank"], 0]);
      expect(line).toHaveLength(5);
      expect((built.layers.find((l) => l.id === "contours_labels") as any).paint["text-color"]).toMatch(/^rgba\(/);
    });
  });

  describe("satellite", () => {
    const light = buildStyle("light");
    const satellite = buildStyle("satellite");
    const ids = satellite.layers.map((l: any) => l.id);

    it("has the NLSC photo as a raster source and the layer right above the sea-colored background", () => {
      expect((satellite.sources as any).photo).toMatchObject({ type: "raster", tiles: ["/tiles/photo/{z}/{x}/{y}"], tileSize: 256, maxzoom: 20, attribution: "© 內政部國土測繪中心" });
      expect(satellite.layers.slice(0, 2)).toMatchObject([{ id: "background", type: "background" }, { id: "photo", type: "raster", source: "photo" }]);
    });

    it("draws none of what the photo shows: ground, land use, water, hillshade, flat buildings, casings, rail, paths and tunnels", () => {
      for (const id of ["earth", "landcover", "landuse_park", "water", "water_river", "hillshade", "buildings", "roads_rail", "roads_minor_service", "roads_tunnels_major", "roads_major_casing_late"]) expect(ids).not.toContain(id);
      expect(satellite.layers.some((l: any) => l.type === "fill" || l.type === "hillshade")).toBe(false);
    });

    it("keeps light's label, county, country, contour and 3D building layers, and the major roads as translucent white lines", () => {
      const lightIds = light.layers.map((l: any) => l.id);
      for (const id of lightIds.filter((id: string) => /label|^pois$|^places_|^contours|^boundaries_|^buildings-3d$|^roads_(highway|major)$/.test(id))) expect(ids).toContain(id);
      expect((satellite.layers.find((l: any) => l.id === "roads_major") as any).paint["line-color"]).toBe("rgba(255, 255, 255, 0.4)");
      expect((satellite.layers.find((l: any) => l.id === "roads_minor") as any).paint["line-color"]).toBe("rgba(255, 255, 255, 0.2)");
    });

    it("shows the NLSC credit while the photo layer is on", () => {
      expect(attributions(satellite as never)).toContain("© 內政部國土測繪中心");
      expect(attributions(light as never)).not.toContain("© 內政部國土測繪中心");
    });

    it("has white text with a dark halo on every symbol layer (the places layer has its own tier colors)", () => {
      for (const layer of satellite.layers.filter((l: any) => l.type === "symbol" && l.id !== "places_locality") as any[]) {
        expect(layer.paint["text-halo-color"]).toBe("#14181c");
        expect(layer.paint["text-color"]).toMatch(/^(#ffffff|rgba\(255, 255, 255, [\d.]+\))$/);
      }
    });

    it("has light county and country lines, and contours the sidebar swatches can edit", () => {
      expect((satellite.layers.find((l: any) => l.id === "boundaries_county") as any).paint["line-color"]).toBe("rgba(255, 255, 255, 0.9)");
      expect((satellite.layers.find((l: any) => l.id === "contours") as any).paint["line-color"].slice(0, 3)).toEqual(["match", ["get", "rank"], 0]);
    });

    it("leaves every other layer of light unchanged in id order", () => {
      const kept = light.layers.map((l: any) => l.id).filter((id: string) => ids.includes(id) && id !== "background");
      expect(ids.filter((id: string) => id !== "photo" && id !== "background")).toEqual(kept);
    });
  });

  describe("county borders", () => {
    it.each(PRESET_NAMES as PresetName[])("%s draws the county lines from zoom 7 and leaves out the Protomaps ones, keeping the country line", (name) => {
      const built = buildStyle(name);
      const ids = built.layers.map((l) => l.id);
      expect(built.layers.find((l) => l.id === "boundaries_county")).toMatchObject({ type: "line", source: "counties", "source-layer": "county", minzoom: 7, maxzoom: 16 });
      expect(ids).not.toContain("boundaries");
      expect(ids).toContain("boundaries_country");
      expect(ids.indexOf("boundaries_county")).toBeLessThan(ids.indexOf("roads_highway"));
    });

    it("reads the county tiles, zoom 7 to 12, with Overture's credit, and leaves the country line as it was", () => {
      expect(style.sources.counties).toMatchObject({ tiles: ["/tiles/counties/{z}/{x}/{y}"], minzoom: 7, maxzoom: 12, attribution: "© OpenStreetMap contributors, Overture Maps Foundation" });
      expect(layer("boundaries_country")).toMatchObject({ filter: ["<=", "kind_detail", 2], paint: { "line-width": 0.7 } });
    });
  });

  describe("contours", () => {
    it.each((PRESET_NAMES as PresetName[]).filter((name) => name !== "satellite"))("%s draws them right above the hillshade, below the roads and water", (name) => {
      const built = buildStyle(name);
      const ids = built.layers.map((l) => l.id);
      expect(ids.slice(ids.indexOf("hillshade") + 1, ids.indexOf("hillshade") + 3)).toEqual(["contours", "contours_labels"]);
      for (const above of ["water", "roads_highway", "buildings-3d", "places_locality"]) {
        expect(ids.indexOf("contours")).toBeLessThan(ids.indexOf(above));
      }
    });

    it("reads the contour tiles, zoom 11 to 14, with the DEM's credit", () => {
      expect(style.sources.contours).toMatchObject({ tiles: ["/tiles/contours/{z}/{x}/{y}"], minzoom: 11, maxzoom: 14 });
      expect(style.sources.contours.attribution).toBe(style.sources.dem.attribution);
    });

    it("steps the line width and color up with the rank, and labels the 100 m lines and up from zoom 14", () => {
      const lines = layer("contours");
      expect(lines.paint["line-width"]).toEqual(["match", ["get", "rank"], 0, 0.4, 1, 0.7, 2, 1.1, 1.6]);
      expect(lines.paint["line-color"][0]).toBe("match");
      expect(lines.minzoom).toBeUndefined();
      const labels = layer("contours_labels");
      expect(labels).toMatchObject({ filter: [">=", ["get", "rank"], 1] });
      expect(labels.minzoom).toBeUndefined();
      expect(labels.layout["text-max-angle"]).toBe(90);
      expect(labels.layout["text-size"]).toBe(11);
      expect(labels.layout["text-field"]).toEqual(["concat", ["to-string", ["get", "ele"]], " m"]);
      expect(labels.layout["symbol-placement"]).toBe("line");
    });

    it("leaves the buildings above the roads and below the labels", () => {
      const ids = style.layers.map((l) => l.id);
      expect(ids.indexOf("buildings-3d")).toBeGreaterThan(ids.indexOf("roads_highway"));
      expect(ids.indexOf("buildings-3d")).toBeLessThan(ids.indexOf("address_label"));
    });
  });

  describe("light-terrain", () => {
    const terrain = buildStyle("light-terrain");
    const casings = (s: ReturnType<typeof buildStyle>) => s.layers.filter((l: any) => l.type === "line" && l.id.includes("casing")) as any[];

    it("draws road casings only from zoom 15, and drops those that end before", () => {
      expect(casings(style).length).toBe(17);
      expect(casings(terrain).length).toBe(15);
      for (const casing of casings(terrain)) expect(casing.minzoom).toBeGreaterThanOrEqual(15);
      const gone = style.layers.map((l) => l.id).filter((id) => !terrain.layers.some((l) => l.id === id));
      expect(gone).toEqual(["roads_major_casing_early", "roads_highway_casing_early"]);
    });

    it("is light in everything but the casings and its name", () => {
      const strip = (s: ReturnType<typeof buildStyle>) => s.layers.filter((l: any) => !l.id.includes("casing"));
      expect(strip(terrain)).toEqual(strip(style));
      expect({ ...terrain, layers: [], name: "" }).toEqual({ ...style, layers: [], name: "" });
      expect(terrain.name).toBe("map-lab light-terrain");
    });

    it.each(PRESET_NAMES)("%s passes the validator with no problems", (name) => {
      expect(evaluate(JSON.stringify(buildStyle(name as PresetName)), null).problems).toEqual([]);
    });
  });

  it("muted preset uses the same layers with greyer colors", () => {
    const muted = buildStyle("muted");
    expect(muted.layers.map((l) => l.id)).toEqual(style.layers.map((l) => l.id));
    expect((muted.layers.find((l) => l.id === "water") as any).paint["fill-color"]).toBe("#e3e6e8");
  });
});

describe("place label tiers", () => {
  const evaluateAt = (expression: unknown, zoom: number, properties: Record<string, unknown>) => {
    const compiled = createExpression(expression as never);
    if (compiled.result !== "success") throw new Error(JSON.stringify(compiled.value));
    return compiled.value.evaluate({ zoom }, { type: 1, properties } as never);
  };
  const tierOf = (kind: string, kind_detail: string, wikidata?: string) => evaluateAt(placeTierExpression, 0, { kind, kind_detail, ...(wikidata ? { wikidata } : {}) });

  it("puts each kind, kind_detail and wikidata combination in its tier", () => {
    expect(tierOf("locality", "city", "Q1867")).toBe("1");
    expect(tierOf("locality", "town", "Q708010")).toBe("2");
    expect(tierOf("neighbourhood", "suburb")).toBe("2");
    expect(tierOf("locality", "village")).toBe("3");
    expect(tierOf("macrohood", "quarter")).toBe("3");
    expect(tierOf("locality", "hamlet", "Q4918747")).toBe("3.5");
    expect(tierOf("locality", "locality", "Q1")).toBe("3.5");
    expect(tierOf("locality", "hamlet")).toBe("4");
    expect(tierOf("locality", "locality")).toBe("4");
    expect(tierOf("neighbourhood", "neighbourhood")).toBe("5");
    expect(tierOf("locality", "isolated_dwelling")).toBe("5");
    expect(tierOf("locality", "farm")).toBe("5");
    // A kind_detail the tiles do not carry today takes the tier of a small place (locality) or a minor one (neighbourhood).
    expect(tierOf("locality", "something_new")).toBe("4");
    expect(tierOf("neighbourhood", "something_new")).toBe("5");
  });

  it("shows a place only from its tier's zoom, and a lower tier is placed after a higher one", () => {
    const places = layer("places_locality");
    const shows = (zoom: number, properties: Record<string, unknown>) => featureFilter(places.filter).filter({ zoom }, { type: 1, properties } as never);
    expect(shows(3, { kind: "locality", kind_detail: "city" })).toBe(false);
    expect(shows(4, { kind: "locality", kind_detail: "city" })).toBe(true);
    expect(shows(9, { kind: "locality", kind_detail: "town" })).toBe(false);
    expect(shows(10, { kind: "locality", kind_detail: "town" })).toBe(true);
    expect(shows(11, { kind: "locality", kind_detail: "hamlet", wikidata: "Q1" })).toBe(false);
    expect(shows(12, { kind: "locality", kind_detail: "hamlet", wikidata: "Q1" })).toBe(true);
    expect(shows(12, { kind: "locality", kind_detail: "hamlet" })).toBe(false);
    expect(shows(13, { kind: "locality", kind_detail: "hamlet" })).toBe(true);
    expect(shows(13, { kind: "neighbourhood", kind_detail: "neighbourhood" })).toBe(false);
    expect(shows(14, { kind: "neighbourhood", kind_detail: "neighbourhood" })).toBe(true);
    expect(shows(14, { kind: "region", kind_detail: "state" })).toBe(false);
    const key = (properties: Record<string, unknown>) => evaluateAt(places.layout["symbol-sort-key"], 14, properties);
    // A district (tier 2) with a late sort_key still comes before a hamlet (tier 4) with an early one.
    expect(key({ kind: "neighbourhood", kind_detail: "suburb", sort_key: 1157000 })).toBeLessThan(key({ kind: "locality", kind_detail: "hamlet", sort_key: -1281469 }));
    expect(key({ kind: "locality", kind_detail: "hamlet", sort_key: 5 })).toBeLessThan(key({ kind: "locality", kind_detail: "hamlet", sort_key: 6 }));
  });

  it("sizes, colors and weights each tier from the table, in every style", () => {
    const places = layer("places_locality");
    const props = (kind: string, kind_detail: string) => ({ kind, kind_detail });
    expect(evaluateAt(places.layout["text-size"], 4, props("locality", "city"))).toBe(13);
    expect(evaluateAt(places.layout["text-size"], 16, props("locality", "city"))).toBe(20);
    expect(evaluateAt(places.layout["text-size"], 13, props("locality", "hamlet"))).toBe(10);
    expect(evaluateAt(places.layout["text-size"], 16, props("locality", "hamlet"))).toBe(12);
    expect(evaluateAt(places.layout["text-font"], 10, props("locality", "town"))).toEqual(["Noto Sans Medium"]);
    expect(evaluateAt(places.layout["text-font"], 13, props("locality", "hamlet"))).toEqual(["Noto Sans Regular"]);
    const color = (name: PresetName, zoom: number, p: Record<string, unknown>) => {
      const paint = (buildStyle(name).layers.find((l: any) => l.id === "places_locality") as any).paint;
      return [evaluateAt(paint["text-color"], zoom, p), evaluateAt(paint["text-halo-width"], zoom, p), paint["text-halo-color"], paint["text-opacity"] && evaluateAt(paint["text-opacity"], zoom, p)];
    };
    expect(color("light", 14, props("locality", "city"))).toEqual(["#3E5C66", 1.5, "#FFFFFF", undefined]);
    expect(color("light-terrain", 14, props("locality", "city"))).toEqual(["#3E5C66", 1.5, "#FFFFFF", undefined]);
    expect(color("muted", 14, props("locality", "city"))).toEqual(["#50585C", 1.5, "#FFFFFF", undefined]);
    const tierColors = { light: ["#3E5C66", "#8A9BA0"], muted: ["#50585C", "#A7ADB0"], dark: ["#D6E7EB", "#6B7A7E"], satellite: ["#FFFFFF", "#CBD5E1"] };
    for (const [name, [first, last]] of Object.entries(tierColors)) {
      expect(color(name as PresetName, 14, props("locality", "city"))[0]).toBe(first);
      expect(color(name as PresetName, 14, props("neighbourhood", "neighbourhood"))[0]).toBe(last);
    }
    expect(color("dark", 14, props("locality", "hamlet")).slice(1, 3)).toEqual([1, "#161616"]);
    expect(color("satellite", 14, props("locality", "hamlet"))[3]).toBe(0.88);
    expect(color("satellite", 14, { kind: "neighbourhood", kind_detail: "neighbourhood" })[3]).toBe(0.85);
  });

  it("gives the places layer's sidebar row one swatch per tier", () => {
    expect(listLayers(style as never).find((row) => row.id === "places_locality")!.swatches.map((swatch) => swatch.label)).toEqual(["1", "2", "3", "3.5", "4", "other"]);
  });

  it("is one layer for every tiered place, with the neighbourhood-only wrapping per kind", () => {
    expect(style.layers.map((l: any) => l.id)).not.toContain("places_subplace");
    const places = layer("places_locality");
    expect(evaluateAt(places.layout["text-letter-spacing"], 14, { kind: "macrohood" })).toBe(0.1);
    expect(evaluateAt(places.layout["text-letter-spacing"], 14, { kind: "locality" })).toBe(0);
    expect(evaluateAt(places.layout["text-max-width"], 14, { kind: "neighbourhood" })).toBe(7);
  });
});
