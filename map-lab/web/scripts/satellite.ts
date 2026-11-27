// Everything the photo already shows: ground, land use, water, hillshade, flat buildings, minor ways, rail and tunnels, and every road casing.
const DROPPED = /^(background|earth|landcover|landuse_.*|hillshade|water|water_stream|water_river|buildings|roads_(runway|taxiway|pier|other|minor_service|rail)|roads_tunnels_.*|roads_bridges_other|.*_casing(_.*)?)$/;
const MAJOR_ROADS = /^roads_(highway|major|link|bridges_(highway|major|link))$/;
const SEA = "#1b3a4b";
const WHITE = "#ffffff";
const HALO = "#14181c";

const PHOTO_SOURCE = {
  type: "raster",
  tiles: ["/tiles/photo/{z}/{x}/{y}"],
  tileSize: 256,
  minzoom: 0,
  maxzoom: 20,
  attribution: "© 內政部國土測繪中心",
};

/** `style` (light) on the NLSC photo: the photo at the bottom, roads as thin translucent white lines, white labels with a dark halo, and light county, country and contour lines. */
export function toSatellite<T extends { name?: string; sprite?: string; sources: Record<string, unknown>; layers: any[] }>(style: T): T {
  const layers = style.layers
    .filter((layer) => !DROPPED.test(layer.id))
    .map((layer) => {
      const paint = layer.paint ?? {};
      if (layer.id === "contours_labels") return { ...layer, paint: { ...paint, "text-color": "rgba(255, 255, 255, 0.8)", "text-halo-color": HALO, "text-halo-width": 1.5 } };
      if (layer.type === "symbol") return { ...layer, paint: { ...paint, "text-color": WHITE, "text-halo-color": HALO, "text-halo-width": 1.5 } };
      if (layer.id === "contours") return { ...layer, paint: { ...paint, "line-color": ["match", ["get", "rank"], 0, "rgba(255, 255, 255, 0.15)", "rgba(255, 255, 255, 0.35)"] } };
      if (layer.id === "boundaries_county" || layer.id === "boundaries_country") return { ...layer, paint: { ...paint, "line-color": "rgba(255, 255, 255, 0.9)" } };
      if (layer.id === "buildings-3d") return { ...layer, paint: { ...paint, "fill-extrusion-color": "#ffffff", "fill-extrusion-opacity": 0.35 } };
      if (MAJOR_ROADS.test(layer.id)) return { ...layer, paint: { ...paint, "line-color": "rgba(255, 255, 255, 0.4)" } };
      if (layer.type === "line" && layer.id.startsWith("roads_")) return { ...layer, paint: { ...paint, "line-color": "rgba(255, 255, 255, 0.2)" } };
      return layer;
    });
  return {
    ...style,
    name: "map-lab satellite",
    sprite: "/assets/sprites/v4/dark",
    sources: { ...style.sources, photo: PHOTO_SOURCE },
    layers: [{ id: "background", type: "background", paint: { "background-color": SEA } }, { id: "photo", type: "raster", source: "photo", paint: { "raster-saturation": -0.4 } }, ...layers],
  };
}
