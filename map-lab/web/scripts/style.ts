import { layers, namedFlavor, type Flavor } from "@protomaps/basemaps";

const REMOVED_LAYERS = new Set(["pois", "roads_shields"]);

const PLACE_LABEL = "#6195a0";
const HIGHWAY_LABEL = "#4e4e4e";

type Preset = { flavor: Flavor; highwayLabel: string };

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

export const PRESETS = { light, muted };
export type PresetName = keyof typeof PRESETS;

export function buildStyle(name: PresetName = "light") {
  const { flavor, highwayLabel } = PRESETS[name];
  const styleLayers = layers("protomaps", flavor, { lang: "zh-Hant" })
    .filter((layer) => !REMOVED_LAYERS.has(layer.id))
    .map((layer) =>
      layer.id === "roads_labels_major"
        ? {
            ...layer,
            paint: {
              ...layer.paint,
              "text-color": ["match", ["get", "kind"], "highway", highwayLabel, flavor.roads_label_major],
            },
          }
        : layer,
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
    },
    layers: styleLayers,
  };
}
