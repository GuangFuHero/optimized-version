// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';

import { basemapStyles, withoutContours } from '../src/styles.ts';

const TILES = {
  protomaps: '/api/v1/map/tile/vector/basemap/{z}/{x}/{y}',
  buildings: '/api/v1/map/tile/vector/buildings/{z}/{x}/{y}',
  contours: '/api/v1/map/tile/vector/contours/{z}/{x}/{y}',
  counties: '/api/v1/map/tile/vector/counties/{z}/{x}/{y}',
  dem: '/api/v1/map/tile/terrain/dem/{z}/{x}/{y}',
  photo: '/api/v1/map/tile/satellite/{z}/{x}/{y}',
};

describe.each(Object.entries(basemapStyles))('the %s style', (_name, style) => {
  it('takes every tile from the backend', () => {
    for (const [id, source] of Object.entries(style.sources)) {
      expect((source as { tiles: string[] }).tiles).toEqual([
        TILES[id as keyof typeof TILES],
      ]);
    }
  });

  it('has no building source with a non-commercial licence and no glyph URL', () => {
    expect(Object.keys(style.sources)).not.toContain('gba-buildings');
    expect(style).not.toHaveProperty('glyphs');
  });

  it('draws only from the sources it declares', () => {
    const declared = new Set(Object.keys(style.sources));
    for (const layer of style.layers) {
      if ('source' in layer && layer.source)
        expect(declared.has(layer.source)).toBe(true);
    }
  });
});

describe('withoutContours', () => {
  it('drops the contour layers and keeps the others', () => {
    const style = basemapStyles.light;
    const hidden = withoutContours(style);
    expect(
      style.layers.some(
        (layer) => 'source' in layer && layer.source === 'contours',
      ),
    ).toBe(true);
    expect(
      hidden.layers.some(
        (layer) => 'source' in layer && layer.source === 'contours',
      ),
    ).toBe(false);
    expect(hidden.layers).toHaveLength(
      style.layers.filter(
        (layer) => !('source' in layer && layer.source === 'contours'),
      ).length,
    );
  });

  it('returns the same style object for the same input', () => {
    expect(withoutContours(basemapStyles.dark)).toBe(
      withoutContours(basemapStyles.dark),
    );
  });
});
