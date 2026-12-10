// SPDX-License-Identifier: GPL-3.0-only
import { fetchWithTiles } from './tile-cache.ts';

/** The deepest zoom of the elevation tiles. */
export const DEM_MAX_ZOOM = 12;
/** The tallest point in Taiwan (Yushan), which bounds the heights tile selection must expect. */
export const MAX_ELEVATION = 3952;

/** Elevation in meters of a Terrarium pixel. */
export function terrariumMeters(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

/** The Terrarium decoder for deck.gl's TerrainLayer, with every height scaled by `exaggeration`. */
export function elevationDecoder(exaggeration: number) {
  return {
    rScaler: 256 * exaggeration,
    gScaler: exaggeration,
    bScaler: exaggeration / 256,
    offset: -32768 * exaggeration,
  };
}

export interface TileAddress {
  z: number;
  x: number;
  y: number;
}

export interface TilePoint extends TileAddress {
  /** Position inside the tile, 0 to 1 from the top-left corner. */
  u: number;
  v: number;
}

export function tilePointAt(
  longitude: number,
  latitude: number,
  z: number,
): TilePoint {
  const n = 2 ** z;
  const sin = Math.sin((latitude * Math.PI) / 180);
  const worldX = ((longitude + 180) / 360) * n;
  const worldY = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * n;
  const x = Math.min(n - 1, Math.max(0, Math.floor(worldX)));
  const y = Math.min(n - 1, Math.max(0, Math.floor(worldY)));
  return { z, x, y, u: worldX - x, v: worldY - y };
}

export interface Pixels {
  width: number;
  height: number;
  /** RGBA bytes, row by row. */
  data: Uint8ClampedArray;
}

/** The elevation in meters at (`u`, `v`) of a decoded Terrarium tile, interpolating between pixel centers. */
export function elevationInTile(tile: Pixels, u: number, v: number): number {
  const fx = Math.min(tile.width - 1, Math.max(0, u * tile.width - 0.5));
  const fy = Math.min(tile.height - 1, Math.max(0, v * tile.height - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(tile.width - 1, x0 + 1);
  const y1 = Math.min(tile.height - 1, y0 + 1);
  const at = (x: number, y: number) => {
    const i = (y * tile.width + x) * 4;
    return terrariumMeters(tile.data[i], tile.data[i + 1], tile.data[i + 2]);
  };
  const top = at(x0, y0) * (1 - (fx - x0)) + at(x1, y0) * (fx - x0);
  const bottom = at(x0, y1) * (1 - (fx - x0)) + at(x1, y1) * (fx - x0);
  return top * (1 - (fy - y0)) + bottom * (fy - y0);
}

/** How many decoded elevation tiles (about 1 MB each) the sampler keeps; the least recently used go first. */
export const KEPT_TILES = 16;

/** Looks up ground elevations from elevation tiles it fetches (and keeps) through `loadTile`. */
export function createElevationSampler(
  loadTile: (tile: TileAddress) => Promise<Pixels | null>,
) {
  const tiles = new Map<string, Promise<Pixels | null>>();
  return {
    /** Meters above sea level at a place; 0 where the tile is missing. */
    async at(
      longitude: number,
      latitude: number,
      zoom: number,
    ): Promise<number> {
      const point = tilePointAt(
        longitude,
        latitude,
        Math.min(DEM_MAX_ZOOM, Math.max(0, Math.floor(zoom))),
      );
      const key = `${point.z}/${point.x}/${point.y}`;
      let tile = tiles.get(key);
      if (tile) tiles.delete(key);
      else {
        tile = loadTile(point);
        // A failed load, or a tile that is not there, is not kept, so the next sample asks again.
        tile.then(
          (pixels) => {
            if (!pixels && tiles.get(key) === tile) tiles.delete(key);
          },
          () => tiles.delete(key),
        );
      }
      tiles.set(key, tile);
      for (const oldest of tiles.keys()) {
        if (tiles.size <= KEPT_TILES) break;
        tiles.delete(oldest);
      }
      const pixels = await tile;
      return pixels ? elevationInTile(pixels, point.u, point.v) : 0;
    },
  };
}

/** Fetches and decodes a Terrarium tile from the tile server; null when the tile is not there. */
export async function loadDemTile({
  z,
  x,
  y,
}: TileAddress): Promise<Pixels | null> {
  const response = await fetchWithTiles(
    `/api/v1/map/tile/terrain/dem/${z}/${x}/${y}`,
  );
  if (response.status !== 200) return null;
  // Color management or premultiplying would change the bytes the elevation is encoded in.
  const bitmap = await createImageBitmap(await response.blob(), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(bitmap, 0, 0);
  return context.getImageData(0, 0, bitmap.width, bitmap.height);
}
