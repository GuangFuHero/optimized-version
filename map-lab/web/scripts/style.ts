import { layers, namedFlavor, type Flavor } from "@protomaps/basemaps";

const REMOVED_LAYERS = new Set(["pois", "roads_shields"]);

const EXTRUSION_MINZOOM = 15;
// Below this zoom the terrain preset draws no road casings.
const TERRAIN_CASING_MINZOOM = 15;
const PLACE_LABEL = "#6195a0";
const HIGHWAY_LABEL = "#4e4e4e";

type Preset = {
  flavor: Flavor;
  highwayLabel: string;
  buildingColor: string;
  /** Draw the hillshade over the park and forest fills instead of letting it show through them. */
  hillshadeAboveForest?: boolean;
  /** Draw road casings (the outline under each road line) only from this zoom on; the map draws each of them as a separate pass, which is what makes terrain slow. */
  casingMinzoom?: number;
};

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
export type PresetName = keyof typeof PRESETS;

const isCasing = (layer: { id: string; type: string }) => layer.type === "line" && layer.id.includes("casing");

export function buildStyle(name: PresetName = "light") {
  const { flavor, highwayLabel, buildingColor, hillshadeAboveForest, casingMinzoom } = PRESETS[name] as Preset;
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
      // The extrusions below replace the flat footprints from this zoom on.
      if (layer.id === "buildings") return { ...layer, maxzoom: EXTRUSION_MINZOOM };
      return layer;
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
  // Right above the land, so parks, water and roads draw over the shading; or above the park and forest fills.
  const below = hillshadeAboveForest ? "landuse_urban_green" : "earth";
  styleLayers.splice(styleLayers.findIndex((layer) => layer.id === below) + 1, 0, hillshade as never);
  // Above the roads, below every label.
  styleLayers.splice(
    styleLayers.findIndex((layer) => layer.type === "symbol"),
    0,
    extrusions as never,
  );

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
