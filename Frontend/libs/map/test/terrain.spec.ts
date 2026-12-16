// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';
import { TerrainLayer } from '@deck.gl/geo-layers';
import { fetchWithTiles } from '../src/tile-cache.ts';
import {
  createTerrainLayers,
  TerrainBasemapLayer,
  terrainZRange,
  withTerrain,
} from '../src/terrain.ts';

class FakeLayer {
  props: { id: string; extensions?: unknown[]; zRange?: unknown };
  constructor(props: { id: string; extensions?: unknown[]; zRange?: unknown }) {
    this.props = props;
  }
  clone(props: object) {
    return new FakeLayer({ ...this.props, ...props });
  }
}

describe('withTerrain', () => {
  const terrain = { name: 'terrain' };
  const clip = { name: 'clip' };

  it("adds the extension after each layer's own and sets the tile height range", () => {
    const [plain, clipped] = withTerrain(
      [
        new FakeLayer({ id: 'a' }),
        new FakeLayer({ id: 'b', extensions: [clip] }),
      ],
      terrain,
      [0, 4000],
    );
    expect(plain.props).toEqual({
      id: 'a',
      extensions: [terrain],
      zRange: [0, 4000],
    });
    expect(clipped.props.extensions).toEqual([clip, terrain]);
  });

  it('reaches layers in nested arrays and leaves the originals alone', () => {
    const original = new FakeLayer({ id: 'a', extensions: [clip] });
    const [[inner]] = withTerrain([[original]], terrain, [0, 1]);
    expect(inner.props.extensions).toEqual([clip, terrain]);
    expect(original.props.extensions).toEqual([clip]);
  });

  it('gives a layer copied again the same extension list, so it does not look changed', () => {
    const own = [clip];
    const first = withTerrain(
      new FakeLayer({ id: 'a', extensions: own }),
      terrain,
      [0, 1],
    );
    const second = withTerrain(
      new FakeLayer({ id: 'a', extensions: own }),
      terrain,
      [0, 1],
    );
    expect(second.props.extensions).toBe(first.props.extensions);
  });

  it('passes null and a single layer through', () => {
    expect(withTerrain(null, terrain, [0, 1])).toBeNull();
    expect(
      withTerrain(new FakeLayer({ id: 'a' }), terrain, [0, 1]).props.extensions,
    ).toEqual([terrain]);
  });
});

describe('terrainZRange', () => {
  it('grows with the exaggeration', () => {
    expect(terrainZRange(1)).toEqual([0, 3952]);
    expect(terrainZRange(2)).toEqual([0, 7904]);
  });
});

describe('createTerrainLayers', () => {
  const [terrain, basemap] = createTerrainLayers(
    { id: 'basemap' },
    1,
    true,
  ) as unknown as [TerrainLayer, TerrainBasemapLayer];

  it('reads the elevation tiles from the backend', () => {
    expect(terrain).toBeInstanceOf(TerrainLayer);
    expect(terrain.props.elevationData).toBe(
      '/api/v1/map/tile/terrain/dem/{z}/{x}/{y}',
    );
  });
  it('loads the elevation tiles through the tile memory', () => {
    expect(terrain.props.loadOptions?.fetch).toBe(fetchWithTiles);
    expect(terrain.props.loadOptions).not.toHaveProperty('terrain');
    const [withWorker] = createTerrainLayers(
      { id: 'basemap' },
      1,
      true,
      '/map-workers',
    ) as unknown as [TerrainLayer];
    expect(withWorker.props.loadOptions).toMatchObject({
      fetch: fetchWithTiles,
      terrain: { workerUrl: '/map-workers/terrain-worker.js' },
    });
  });
  it('drapes the basemap on it under an id of its own, with the heights tile selection must expect', () => {
    expect(basemap).toBeInstanceOf(TerrainBasemapLayer);
    expect((basemap as unknown as { id: string }).id).toBe('basemap-terrain');
    expect(basemap.props.zRange).toEqual([0, 3952]);
  });
});
