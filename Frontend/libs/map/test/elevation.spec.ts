// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';
import {
  createElevationSampler,
  KEPT_TILES,
  elevationDecoder,
  elevationInTile,
  terrariumMeters,
  tilePointAt,
  type Pixels,
} from '../src/elevation.ts';

/** A 2×2 tile whose pixels encode the given elevations in meters. */
function tileOf(meters: [number, number, number, number]): Pixels {
  const data = new Uint8ClampedArray(16);
  meters.forEach((m, i) => {
    const shifted = m + 32768;
    data[i * 4] = Math.floor(shifted / 256);
    data[i * 4 + 1] = Math.floor(shifted) % 256;
    data[i * 4 + 2] = Math.round((shifted % 1) * 256);
    data[i * 4 + 3] = 255;
  });
  return { width: 2, height: 2, data };
}

describe('terrariumMeters', () => {
  it('decodes sea level, a height and a depth', () => {
    expect(terrariumMeters(128, 0, 0)).toBe(0);
    expect(terrariumMeters(129, 44, 128)).toBeCloseTo(300.5);
    expect(terrariumMeters(127, 255, 0)).toBe(-1);
  });
});

describe('elevationDecoder', () => {
  it('scales every term, so the decoded height scales with it', () => {
    const decode = (
      d: ReturnType<typeof elevationDecoder>,
      r: number,
      g: number,
      b: number,
    ) => r * d.rScaler + g * d.gScaler + b * d.bScaler + d.offset;
    expect(decode(elevationDecoder(1), 129, 44, 128)).toBeCloseTo(300.5);
    expect(decode(elevationDecoder(2), 129, 44, 128)).toBeCloseTo(601);
    expect(decode(elevationDecoder(3), 128, 0, 0)).toBe(0);
  });
});

describe('tilePointAt', () => {
  it('puts the origin at the middle of the world tile', () => {
    expect(tilePointAt(0, 0, 0)).toEqual({ z: 0, x: 0, y: 0, u: 0.5, v: 0.5 });
  });
  it('finds the tile and the place inside it', () => {
    const point = tilePointAt(121.55, 23.95, 12);
    expect(point).toMatchObject({ z: 12, x: 3430, y: 1767 });
    expect(point.u).toBeCloseTo(0.97, 2);
  });
});

describe('elevationInTile', () => {
  const tile = tileOf([0, 100, 200, 300]);
  it("returns a pixel's own elevation at its center", () => {
    expect(elevationInTile(tile, 0.25, 0.25)).toBeCloseTo(0);
    expect(elevationInTile(tile, 0.75, 0.75)).toBeCloseTo(300);
  });
  it('interpolates between pixel centers', () => {
    expect(elevationInTile(tile, 0.5, 0.5)).toBeCloseTo(150);
    expect(elevationInTile(tile, 0.5, 0.25)).toBeCloseTo(50);
  });
  it('holds the edge value beyond the outermost centers', () => {
    expect(elevationInTile(tile, 0, 0)).toBeCloseTo(0);
    expect(elevationInTile(tile, 1, 1)).toBeCloseTo(300);
  });
});

describe('createElevationSampler', () => {
  it('loads a tile once and clamps the zoom to the deepest tiles', async () => {
    const loaded: string[] = [];
    const sampler = createElevationSampler(async ({ z, x, y }) => {
      loaded.push(`${z}/${x}/${y}`);
      return tileOf([100, 100, 100, 100]);
    });
    expect(await sampler.at(121.55, 23.95, 16.4)).toBeCloseTo(100);
    expect(await sampler.at(121.55, 23.95, 14)).toBeCloseTo(100);
    expect(loaded).toEqual(['12/3430/1767']);
  });
  it('loads a tile again after a load that failed', async () => {
    let calls = 0;
    const sampler = createElevationSampler(async () => {
      if (++calls === 1) throw new Error('offline');
      return tileOf([100, 100, 100, 100]);
    });
    await expect(sampler.at(121.55, 23.95, 12)).rejects.toThrow('offline');
    expect(await sampler.at(121.55, 23.95, 12)).toBeCloseTo(100);
    expect(calls).toBe(2);
  });
  it('keeps only the most recently used tiles', async () => {
    const loaded: string[] = [];
    const sampler = createElevationSampler(async ({ x }) => {
      loaded.push(`${x}`);
      return tileOf([100, 100, 100, 100]);
    });
    const places = Array.from(
      { length: KEPT_TILES + 1 },
      (_, i) => 121 + i * 0.1,
    );
    for (const longitude of places) await sampler.at(longitude, 23.95, 12);
    expect(loaded).toHaveLength(KEPT_TILES + 1);
    await sampler.at(places[KEPT_TILES], 23.95, 12);
    expect(loaded).toHaveLength(KEPT_TILES + 1);
    await sampler.at(places[0], 23.95, 12);
    expect(loaded).toHaveLength(KEPT_TILES + 2);
  });
  it('answers 0 where the tile is missing, and asks again next time', async () => {
    let calls = 0;
    const sampler = createElevationSampler(async () =>
      ++calls === 1 ? null : tileOf([100, 100, 100, 100]),
    );
    expect(await sampler.at(0, 0, 3)).toBe(0);
    expect(await sampler.at(0, 0, 3)).toBeCloseTo(100);
    expect(calls).toBe(2);
  });
});
