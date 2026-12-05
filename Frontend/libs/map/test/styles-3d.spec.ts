// SPDX-License-Identifier: GPL-3.0-only
import type { StyleSpecification } from '@maplibre/maplibre-gl-style-spec';
import { describe, expect, it } from 'vitest';
import {
  basemapStyles,
  withoutBuildings,
  withoutDashes,
} from '../src/styles.ts';

const style = {
  version: 8,
  sources: {},
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': '#fff' } },
    {
      id: 'solid',
      type: 'line',
      source: 's',
      paint: { 'line-color': '#000', 'line-width': 2 },
    },
    {
      id: 'dashed',
      type: 'line',
      source: 's',
      paint: { 'line-color': '#000', 'line-dasharray': [3, 2] },
    },
    { id: 'no-paint', type: 'line', source: 's' },
  ],
} as unknown as StyleSpecification;

describe('withoutDashes', () => {
  const result = withoutDashes(style);

  it('removes line-dasharray and keeps the rest of the layer', () => {
    expect(result.layers.find((l) => l.id === 'dashed')).toEqual({
      id: 'dashed',
      type: 'line',
      source: 's',
      paint: { 'line-color': '#000' },
    });
  });
  it('leaves other layers as they are', () => {
    for (const id of ['bg', 'solid', 'no-paint']) {
      expect(result.layers.find((l) => l.id === id)).toBe(
        style.layers.find((l) => l.id === id),
      );
    }
  });
  it('does not change the style it is given', () => {
    expect((style.layers[2] as { paint: object }).paint).toHaveProperty(
      'line-dasharray',
    );
  });
  it('returns the same object for the same style', () => {
    expect(withoutDashes(style)).toBe(result);
  });
});

describe('withoutBuildings', () => {
  const withBuildings = {
    version: 8,
    sources: {},
    layers: [
      { id: 'land', type: 'fill', source: 'protomaps' },
      { id: 'buildings-3d', type: 'fill-extrusion', source: 'buildings' },
    ],
  } as unknown as StyleSpecification;
  const result = withoutBuildings(withBuildings);

  it('drops the layers drawn from the buildings source and keeps the others', () => {
    expect(result.layers.map((l) => l.id)).toEqual(['land']);
    expect(withBuildings.layers).toHaveLength(2);
  });
  it('returns the same object for the same style', () => {
    expect(withoutBuildings(withBuildings)).toBe(result);
  });
  it('takes the 3D buildings out of each bundled style', () => {
    for (const style of Object.values(basemapStyles)) {
      const drawn = (s: StyleSpecification) =>
        s.layers.some((l) => 'source' in l && l.source === 'buildings');
      expect(drawn(style)).toBe(true);
      expect(drawn(withoutBuildings(style))).toBe(false);
    }
  });
});
