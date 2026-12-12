// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';

import { SITE_BASE_LAYERS } from '../route/constants';
import { parseSiteRouteState } from '../route/parse';
import {
  isSelectableBaseLayer,
  isVectorBasemap,
  resolveBaseLayer,
  toBasemap,
} from './constants';

describe('isSelectableBaseLayer', () => {
  it('turns away an unavailable layer, a hidden one and an unknown name', () => {
    expect(isSelectableBaseLayer('carto')).toBe(false);
    expect(isSelectableBaseLayer('sinica')).toBe(false);
    expect(isSelectableBaseLayer('toString')).toBe(false);
    expect(isSelectableBaseLayer('nasa_gibs')).toBe(true);
  });

  it('accepts every base layer a site link may carry', () => {
    expect(
      SITE_BASE_LAYERS.filter(
        (layer) => !isSelectableBaseLayer(layer) && !isVectorBasemap(layer),
      ),
    ).toEqual([]);
  });
});

describe('the vector map basemaps', () => {
  it('map the old road layers to 淺色 and the old satellite layers to 衛星, and keep the new ones', () => {
    expect(
      (['osm-direct', 'osm', 'nasa_gibs', 'eox', 'nlsc'] as const).map(
        toBasemap,
      ),
    ).toEqual(['light', 'light', 'satellite', 'satellite', 'satellite']);
    expect((['light', 'dark', 'satellite'] as const).map(toBasemap)).toEqual([
      'light',
      'dark',
      'satellite',
    ]);
  });

  it('are what the vector map shows for any asked layer, and what Leaflet shows for a Leaflet layer only', () => {
    expect(resolveBaseLayer('nlsc', true)).toBe('satellite');
    expect(resolveBaseLayer('dark', true)).toBe('dark');
    expect(resolveBaseLayer('nlsc', false)).toBe('nlsc');
    expect(resolveBaseLayer('dark', false)).toBe('osm-direct');
    expect(resolveBaseLayer('satellite', false)).toBe('nlsc');
  });
});

describe('parseSiteRouteState', () => {
  it('opens a link to the unavailable CARTO layer on the viewer’s own layer', () => {
    const state = parseSiteRouteState(
      'map',
      ['carto', 'ticket'],
      new URLSearchParams(),
    );

    expect(state.baseLayer).toBeUndefined();
    expect(state.dataType).toBe('ticket');
  });

  it('reads the new base layer segments as well as the old ones', () => {
    const layerOf = (segment: string) =>
      parseSiteRouteState('map', [segment, 'ticket'], new URLSearchParams())
        .baseLayer;

    expect(['light', 'dark', 'satellite', 'osm', 'nlsc'].map(layerOf)).toEqual([
      'light',
      'dark',
      'satellite',
      'osm',
      'nlsc',
    ]);
  });
});
