import { layers, namedFlavor, type Flavor } from "@protomaps/basemaps";
import { formatColor, parseColor } from "../src/layers.ts";
import { toDark } from "./dark.ts";
import { toSatellite } from "./satellite.ts";

const REMOVED_LAYERS = new Set(["roads_shields", "roads_labels_minor", "boundaries"]);

// Landmarks the pois layer labels: the kinds people navigate by, each from the zoom the data gives it (stations 13, schools 13-15, hospitals 14, police 14-16, ...).
const LANDMARK_KINDS = ["station", "bus_station", "ferry_terminal", "aerodrome", "university", "school", "hospital", "townhall", "police", "fire_station", "courthouse"];

const EXTRUSION_MINZOOM = 15;
// The county lines are drawn up to zoom 15 (maxzoom is exclusive), from the zoom-12 tiles.
const COUNTY_MAXZOOM = 16;
// Below this zoom the terrain preset draws no road casings.
const TERRAIN_CASING_MINZOOM = 15;
const PLACE_LABEL = "#6195a0";
const HIGHWAY_LABEL = "#4e4e4e";

type Preset = {
  flavor: Flavor;
  highwayLabel: string;
  buildingColor: string;
  /** Contour line colors: the thin lines, and the lines from 100 m up (the ones that get labels). */
  contourColor: string;
  contourIndexColor: string;
  /** Draw the hillshade over the park and forest fills instead of letting it show through them. */
  hillshadeAboveForest?: boolean;
  /** Draw road casings (the outline under each road line) only from this zoom on; the map draws each of them as a separate pass, which is what makes terrain slow. */
  casingMinzoom?: number;
  /** Alpha of the landuse fills with one literal color (zoo, school, hospital, ...). */
  landuseAlpha?: number;
  /** Alpha of single colors inside the park fill's `case`, by the flavor's color. */
  landuseParkAlpha?: Record<string, number>;
  /** `layout.visibility` set on a layer: the layer toggles of the sidebar leave "visible" entries behind, and "none" hides the layer. */
  visibility?: Record<string, "visible" | "none">;
};

const withAlpha = (color: string, alpha: number) => {
  const parsed = parseColor(color);
  return parsed ? formatColor(parsed.hex, alpha) : color;
};

const mapStrings = (value: unknown, fn: (text: string) => string): unknown =>
  typeof value === "string" ? fn(value) : Array.isArray(value) ? value.map((x) => mapStrings(x, fn)) : value;

function withHighways(flavor: Flavor, highway: string): Flavor {
  return {
    ...flavor,
    highway,
    highway_casing_early: highway,
    highway_casing_late: highway,
    tunnel_highway: highway,
    tunnel_highway_casing: highway,
    bridges_highway: highway,
    bridges_highway_casing: highway,
  };
}

function withPlaceLabels(flavor: Flavor, color: string): Flavor {
  return {
    ...flavor,
    city_label: color,
    subplace_label: color,
    state_label: color,
    country_label: color,
  };
}

const light: Preset = {
  // HC's edits of light.json in the editor: fainter landuse fills, two translucent park colors, and the layers the sidebar toggled.
  landuseAlpha: 0.25,
  landuseParkAlpha: { "#99d2bb": 0.35, "#c6dcdc": 0.45 },
  visibility: {
    roads_runway: "visible",
    roads_taxiway: "none",
    landuse_park: "visible",
    landuse_urban_green: "visible",
    landuse_hospital: "visible",
    landuse_industrial: "visible",
    landuse_school: "visible",
    landuse_zoo: "visible",
    landuse_aerodrome: "visible",
    landuse_runway: "visible",
    pois: "visible",
    places_subplace: "visible",
    places_region: "visible",
    places_locality: "visible",
    places_country: "none",
  },
  contourColor: "rgba(168, 145, 111, 0.35)",
  contourIndexColor: "rgba(168, 145, 111, 0.65)",
  highwayLabel: HIGHWAY_LABEL,
  buildingColor: "#d6d0c4",
  flavor: withPlaceLabels(
    withHighways(
      {
        ...namedFlavor("light"),
        background: "#f2f2f2",
        earth: "#ffffff",
        water: "#eaf6f8",
        park_a: "#e6f3d6",
        park_b: "#e6f3d6",
        wood_a: "#e6f3d6",
        wood_b: "#e6f3d6",
        major: "#f4f4f4",
        roads_label_major: "#787878",
        roads_label_minor: "#787878",
      },
      "#f4d2c5",
    ),
    PLACE_LABEL,
  ),
};

// The same layers in greys, for a basemap that stays out of the way of an alert layer.
const muted: Preset = {
  contourColor: "rgba(128, 128, 128, 0.3)",
  contourIndexColor: "rgba(128, 128, 128, 0.6)",
  highwayLabel: "#6e6e6e",
  buildingColor: "#d4d4d4",
  flavor: withPlaceLabels(
    withHighways(
      {
        ...namedFlavor("grayscale"),
        background: "#ececec",
        earth: "#f6f6f6",
        water: "#e3e6e8",
        park_a: "#eeeeea",
        park_b: "#eeeeea",
        wood_a: "#eeeeea",
        wood_b: "#eeeeea",
        major: "#fafafa",
        roads_label_major: "#9a9a9a",
        roads_label_minor: "#9a9a9a",
        // The grayscale flavor has no landmark colors, and without them no pois layer.
        pois: { blue: "#7d8589", green: "#7d8589", lapis: "#7d8589", pink: "#7d8589", red: "#7d8589", slategray: "#7d8589", tangerine: "#7d8589", turquoise: "#7d8589" },
        landcover: {
          barren: "#f0f0f0",
          farmland: "#f1f1ee",
          forest: "#eeeeea",
          glacier: "#ffffff",
          grassland: "#f0f0ec",
          scrub: "#efefeb",
          urban_area: "#eaeaea",
        },
      },
      "#e4e1df",
    ),
    "#8d9599",
  ),
};

export const PRESETS = {
  light,
  muted,
  "light-hillshade-top": { ...light, hillshadeAboveForest: true },
  "light-terrain": { ...light, casingMinzoom: TERRAIN_CASING_MINZOOM },
};
/** dark and satellite are derived from light, so later light edits carry over. */
export const PRESET_NAMES: string[] = [...Object.keys(PRESETS), "dark", "satellite"];
export type PresetName = keyof typeof PRESETS | "dark" | "satellite";

const isCasing = (layer: { id: string; type: string }) => layer.type === "line" && layer.id.includes("casing");

export function buildStyle(name: PresetName = "light"): ReturnType<typeof buildLight> {
  if (name === "dark") return toDark(buildLight("light"));
  if (name === "satellite") return toSatellite(buildLight("light"));
  return buildLight(name);
}

function buildLight(name: keyof typeof PRESETS) {
  const { flavor, highwayLabel, buildingColor, hillshadeAboveForest, casingMinzoom, contourColor, contourIndexColor, landuseAlpha, landuseParkAlpha, visibility } = PRESETS[name] as Preset;
  const styleLayers = layers("protomaps", flavor, { lang: "zh-Hant" })
    .filter((layer) => !REMOVED_LAYERS.has(layer.id))
    // A casing that ends below the new minzoom is never drawn, so it goes.
    .filter((layer) => !(casingMinzoom && isCasing(layer) && (layer.maxzoom ?? Infinity) <= casingMinzoom))
    .map((layer) => {
      if (casingMinzoom && isCasing(layer)) return { ...layer, minzoom: Math.max(layer.minzoom ?? 0, casingMinzoom) };
      if (layer.id === "roads_labels_major") {
        return {
          ...layer,
          paint: {
            ...layer.paint,
            "text-color": ["match", ["get", "kind"], "highway", highwayLabel, flavor.roads_label_major],
          },
        };
      }
      // Park and forest fills are nearly opaque from zoom 10, which would hide the hillshade under them.
      if (layer.id === "landuse_park" && !hillshadeAboveForest) {
        return {
          ...layer,
          paint: { ...layer.paint, "fill-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0, 11, 0.45, 14, 1] },
        };
      }
      // The flavor's own landmark layer, kept to the kinds above, as text without the flavor's icon and the offset that made room for it.
      if (layer.id === "pois") {
        const { "icon-image": _icon, "text-offset": _offset, "text-variable-anchor": _anchor, ...layout } = layer.layout as Record<string, unknown>;
        // The flavor's color list has no hospital, police, fire station, courthouse or bus station, and its fallback is white: those take the color of the other civic places
        // (schools, town halls). Branches for kinds we do not show (shops, food, parks) are dropped, so the style holds no orange, pink or green landmark colors.
        const colors = (layer.paint as { "text-color": unknown[] })["text-color"];
        const civic = colors[colors.findIndex((x) => JSON.stringify(x).includes('"school"')) + 1];
        const branches = colors.slice(1, -1).flatMap((x, i, all) => (i % 2 === 0 && LANDMARK_KINDS.some((kind) => JSON.stringify(x).includes(`"${kind}"`)) ? [x, all[i + 1]] : []));
        return {
          ...layer,
          layout,
          filter: ["all", ["in", ["get", "kind"], ["literal", LANDMARK_KINDS]], (layer as unknown as { filter: unknown[] }).filter.at(-1)],
          paint: { ...layer.paint, "text-color": [colors[0], ...branches, civic], "text-halo-color": "#ffffff" },
        };
      }
      // The extrusions below replace the flat footprints from this zoom on.
      if (layer.id === "buildings") return { ...layer, maxzoom: EXTRUSION_MINZOOM };
      return layer;
    })
    .map((layer) => {
      let edited = layer as Record<string, any>;
      const paint = edited.paint as Record<string, unknown> | undefined;
      if (landuseAlpha !== undefined && edited.id.startsWith("landuse_") && typeof paint?.["fill-color"] === "string") {
        edited = { ...edited, paint: { ...paint, "fill-color": withAlpha(paint["fill-color"], landuseAlpha) } };
      }
      if (landuseParkAlpha && edited.id === "landuse_park") {
        edited = { ...edited, paint: { ...paint, "fill-color": mapStrings(paint!["fill-color"], (c) => (c in landuseParkAlpha ? withAlpha(c, landuseParkAlpha[c]) : c)) } };
      }
      const hidden = visibility?.[edited.id];
      if (hidden) edited = { ...edited, layout: { ...edited.layout, visibility: hidden } };
      return edited as typeof layer;
    });

  const hillshade = {
    id: "hillshade",
    type: "hillshade",
    source: "dem",
    paint: {
      "hillshade-exaggeration": 0.35,
      "hillshade-shadow-color": "#9aa5a8",
      "hillshade-highlight-color": "#ffffff",
      "hillshade-accent-color": "#c9d3d5",
    },
  };

  const extrusions = {
    id: "buildings-3d",
    type: "fill-extrusion",
    source: "buildings",
    "source-layer": "building",
    minzoom: EXTRUSION_MINZOOM,
    filter: ["!=", ["get", "is_underground"], true],
    paint: {
      "fill-extrusion-color": buildingColor,
      "fill-extrusion-height": ["coalesce", ["get", "height"], ["*", ["get", "num_floors"], 3], 3],
      "fill-extrusion-base": ["coalesce", ["get", "min_height"], 0],
    },
  };
  // Just before water, so the shading covers the land fills and water and roads draw over it; or above the park and forest fills.
  const at = hillshadeAboveForest ? styleLayers.findIndex((layer) => layer.id === "landuse_urban_green") + 1 : styleLayers.findIndex((layer) => layer.id === "water");
  styleLayers.splice(at, 0, hillshade as never);
  // Above the roads, below every label.
  styleLayers.splice(
    styleLayers.findIndex((layer) => layer.type === "symbol"),
    0,
    extrusions as never,
  );

  // Right above the hillshade: over the land cover, under water, roads and buildings.
  const byRank = (...values: number[]) => ["match", ["get", "rank"], 0, values[0], 1, values[1], 2, values[2], values[3]];
  styleLayers.splice(styleLayers.findIndex((layer) => layer.id === "hillshade") + 1, 0, {
    id: "contours",
    type: "line",
    source: "contours",
    "source-layer": "contour",
    layout: { "line-join": "round" },
    paint: {
      "line-color": ["match", ["get", "rank"], 0, contourColor, contourIndexColor],
      "line-width": byRank(0.4, 0.7, 1.1, 1.6),
    },
  } as never, {
    id: "contours_labels",
    type: "symbol",
    source: "contours",
    "source-layer": "contour",
    filter: [">=", ["get", "rank"], 1],
    layout: {
      "symbol-placement": "line",
      "text-font": ["Noto Sans Regular"],
      "text-field": ["concat", ["to-string", ["get", "ele"]], " m"],
      "text-size": 11,
      "text-max-angle": 90,
    },
    paint: { "text-color": contourIndexColor, "text-halo-color": "#ffffff", "text-halo-width": 1.5 },
  } as never, {
    id: "boundaries_county",
    type: "line",
    source: "counties",
    "source-layer": "county",
    minzoom: 7,
    maxzoom: COUNTY_MAXZOOM,
    paint: { "line-color": flavor.boundaries, "line-width": 1.3, "line-dasharray": [4, 2] },
  } as never);

  return {
    version: 8,
    name: `map-lab ${name}`,
    glyphs: "/assets/fonts/{fontstack}/{range}.pbf",
    sprite: "/assets/sprites/v4/light",
    sources: {
      protomaps: {
        type: "vector",
        tiles: ["/tiles/protomaps/{z}/{x}/{y}"],
        maxzoom: 15,
        attribution: "© OpenStreetMap contributors, Protomaps",
      },
      dem: {
        type: "raster-dem",
        encoding: "terrarium",
        tiles: ["/tiles/dem/{z}/{x}/{y}"],
        tileSize: 512,
        maxzoom: 12,
        attribution: "© Mapterhorn: 內政部地政司 20 m DTM (2024), Copernicus GLO-30 (© DLR, Airbus; EU/ESA)",
      },
      buildings: {
        type: "vector",
        tiles: ["/tiles/overture-buildings/{z}/{x}/{y}"],
        maxzoom: 14,
        attribution:
          "© Overture Maps Foundation; © OpenStreetMap contributors (ODbL); Esri Community Maps contributors (CC BY 4.0); " +
          "Microsoft Global ML Building Footprints (ODbL); Google Open Buildings (CC BY 4.0); " +
          "Shi et al., East Asian buildings (CC BY 4.0)",
      },
      contours: {
        type: "vector",
        tiles: ["/tiles/contours/{z}/{x}/{y}"],
        minzoom: 11,
        maxzoom: 14,
        attribution: "© Mapterhorn: 內政部地政司 20 m DTM (2024), Copernicus GLO-30 (© DLR, Airbus; EU/ESA)",
      },
      counties: {
        type: "vector",
        tiles: ["/tiles/counties/{z}/{x}/{y}"],
        minzoom: 7,
        maxzoom: 12,
        attribution: "© OpenStreetMap contributors, Overture Maps Foundation",
      },
      "gba-buildings": {
        type: "vector",
        tiles: ["/tiles/gba-buildings/{z}/{x}/{y}"],
        minzoom: 14,
        maxzoom: 14,
        attribution: "GlobalBuildingAtlas (Zhu et al., TUM), CC BY-NC 4.0",
      },
    },
    layers: styleLayers,
  };
}
