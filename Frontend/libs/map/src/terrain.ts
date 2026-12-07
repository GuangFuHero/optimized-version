// SPDX-License-Identifier: GPL-3.0-only
import { AmbientLight, DirectionalLight, LightingEffect } from '@deck.gl/core';
import { _TerrainExtension as TerrainExtension } from '@deck.gl/extensions';
import { TerrainLayer } from '@deck.gl/geo-layers';
import { BasemapLayer } from '@tangram.gl/basemap-layers';
import { DEM_MAX_ZOOM, elevationDecoder, MAX_ELEVATION } from './elevation.ts';
import { fetchWithTiles } from './tile-cache.ts';

type Cloneable = {
  props: { extensions?: unknown[] };
  clone(props: object): unknown;
};

const TERRAIN_EXTENSION = new TerrainExtension();

/** The heights tile selection must expect, so tiles near the camera are not skipped as if the ground were at sea level. */
export function terrainZRange(exaggeration: number): [number, number] {
  return [0, MAX_ELEVATION * exaggeration];
}

const NO_EXTENSIONS: unknown[] = [];
const extendedCache = new WeakMap<unknown[], Map<unknown, unknown[]>>();

// The same list for the same input, so that a layer copied again does not look changed to deck.gl.
function extended(extensions: unknown[], extension: unknown): unknown[] {
  let byExtension = extendedCache.get(extensions);
  if (!byExtension) extendedCache.set(extensions, (byExtension = new Map()));
  let list = byExtension.get(extension);
  if (!list) byExtension.set(extension, (list = [...extensions, extension]));
  return list;
}

/** Copies of `layers` (nested arrays allowed) that also use `extension` and select tiles for `zRange`; their own extensions stay. */
export function withTerrain<T>(
  layers: T,
  extension: unknown,
  zRange: [number, number],
): T {
  if (Array.isArray(layers))
    return layers.map((layer) => withTerrain(layer, extension, zRange)) as T;
  if (!layers) return layers;
  const layer = layers as unknown as Cloneable;
  return layer.clone({
    extensions: extended(layer.props.extensions ?? NO_EXTENSIONS, extension),
    zRange,
  }) as T;
}

// Polygons follow the ground and keep their depth test; everything else (icons, text) is drawn over the slopes in front of it, as map markers are.
const KEEP_DEPTH = new Set(['PolygonLayer']);

/** `layers` (the overlays) draped on the terrain as the basemap is, with the markers drawn on top of it. */
export function drapeOnTerrain<T extends unknown[]>(
  layers: T,
  exaggeration: number,
): T {
  const draped = withTerrain(
    layers,
    TERRAIN_EXTENSION,
    terrainZRange(exaggeration),
  );
  return draped.map((layer, i) =>
    KEEP_DEPTH.has(
      (layers[i] as { constructor: { layerName?: string } }).constructor
        .layerName ?? '',
    )
      ? layer
      : (layer as Cloneable).clone({ parameters: { depthCompare: 'always' } }),
  ) as T;
}

/**
 * tangram builds its sublayers with its own function, so an `extensions` prop on `BasemapLayer`
 * never reaches them; this adds the terrain extension to the layers it renders instead.
 */
export class TerrainBasemapLayer extends (BasemapLayer as unknown as new (
  ...args: unknown[]
) => {
  renderLayers(): unknown;
  props: { zRange?: [number, number] };
}) {
  static layerName = 'TerrainBasemapLayer';

  renderLayers() {
    return withTerrain(
      super.renderLayers(),
      TERRAIN_EXTENSION,
      this.props.zRange ?? terrainZRange(1),
    );
  }
}

// How far a triangle of the terrain mesh may stray from the elevation data, in meters.
const MESH_MAX_ERROR = 1;
// The elevation tiles come from the same memory as the basemap's, so a style switch does not load them again.
const LOAD_OPTIONS = { fetch: fetchWithTiles };

/**
 * The elevation mesh, and the basemap draped on it. The basemap gets its own id: tangram reuses
 * the shader programs of layers with the same id, and those of the flat basemap lack the terrain bindings.
 */
export function createTerrainLayers(
  basemapProps: { id: string },
  exaggeration: number,
  sunlit: boolean,
  workerBaseUrl?: string,
) {
  const zRange = terrainZRange(exaggeration);
  return [
    new TerrainLayer({
      id: 'terrain',
      elevationData: '/api/v1/map/tile/terrain/dem/{z}/{x}/{y}',
      texture: null,
      tileSize: 512,
      maxZoom: DEM_MAX_ZOOM,
      meshMaxError: MESH_MAX_ERROR,
      elevationDecoder: elevationDecoder(exaggeration),
      // The worker comes from the page's own site, so nothing is fetched from another site and the security policy needs no change.
      loadOptions: workerBaseUrl
        ? {
            ...LOAD_OPTIONS,
            terrain: { workerUrl: `${workerBaseUrl}/terrain-worker.js` },
          }
        : LOAD_OPTIONS,
      operation: 'terrain+draw',
      // Flat ground gets ambient + diffuse × 0.58 = 1 under deck.gl's default lights and ambient + diffuse × sin(45°) = 1 under the sun below, so it keeps the flat map's colors while slopes turn lighter or darker.
      material: {
        ambient: sunlit ? 0.5 : 0.8,
        diffuse: sunlit ? 0.7 : 0.35,
        shininess: 0,
        specularColor: [0, 0, 0],
      },
      color: [255, 255, 255],
    }),
    new (TerrainBasemapLayer as unknown as new (props: object) => never)({
      ...basemapProps,
      id: `${basemapProps.id}-terrain`,
      zRange,
    }),
  ];
}

/** One sun in the north-west, 45° above the horizon, and an ambient light; the terrain of every basemap but the satellite is lit by it. */
export const createSun = () =>
  new LightingEffect({
    ambient: new AmbientLight({ color: [255, 255, 255], intensity: 1 }),
    sun: new DirectionalLight({
      color: [255, 255, 255],
      intensity: 1,
      direction: [0.5, -0.5, -Math.SQRT1_2],
    }),
  });
