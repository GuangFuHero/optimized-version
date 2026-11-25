import { layers, namedFlavor, type Flavor } from "@protomaps/basemaps";

const REMOVED_LAYERS = new Set(["pois", "roads_shields"]);

const LAND = "#ffffff";
const WATER = "#eaf6f8";
const PARK = "#e6f3d6";
const HIGHWAY = "#f4d2c5";
const ARTERIAL = "#f4f4f4";
const ROAD_LABEL_HIGHWAY = "#4e4e4e";
const ROAD_LABEL_ARTERIAL = "#787878";
const PLACE_LABEL = "#6195a0";

function targetFlavor(): Flavor {
  return {
    ...namedFlavor("light"),
    background: "#f2f2f2",
    earth: LAND,
    water: WATER,
    park_a: PARK,
    park_b: PARK,
    wood_a: PARK,
    wood_b: PARK,
    highway: HIGHWAY,
    highway_casing_early: HIGHWAY,
    highway_casing_late: HIGHWAY,
    tunnel_highway: HIGHWAY,
    tunnel_highway_casing: HIGHWAY,
    bridges_highway: HIGHWAY,
    bridges_highway_casing: HIGHWAY,
    major: ARTERIAL,
    roads_label_major: ROAD_LABEL_ARTERIAL,
    roads_label_minor: ROAD_LABEL_ARTERIAL,
    city_label: PLACE_LABEL,
    subplace_label: PLACE_LABEL,
    state_label: PLACE_LABEL,
    country_label: PLACE_LABEL,
  };
}

export function buildStyle() {
  const styleLayers = layers("protomaps", targetFlavor(), { lang: "zh-Hant" })
    .filter((layer) => !REMOVED_LAYERS.has(layer.id))
    .map((layer) =>
      layer.id === "roads_labels_major"
        ? {
            ...layer,
            paint: {
              ...layer.paint,
              "text-color": ["match", ["get", "kind"], "highway", ROAD_LABEL_HIGHWAY, ROAD_LABEL_ARTERIAL],
            },
          }
        : layer,
    );

  return {
    version: 8,
    name: "map-lab light",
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
