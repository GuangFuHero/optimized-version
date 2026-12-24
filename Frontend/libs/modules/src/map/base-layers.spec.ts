// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';

import { parseSiteRouteState } from '../route/parse';

describe('parseSiteRouteState', () => {
  it('opens a link to a layer the site no longer offers (CARTO, the old raster layers) on the viewer’s own layer', () => {
    for (const layer of ['carto', 'nlsc', 'eox', 'osm-direct']) {
      const state = parseSiteRouteState(
        'map',
        [layer, 'ticket'],
        new URLSearchParams(),
      );

      expect(state.baseLayer).toBeUndefined();
      expect(state.dataType).toBe('ticket');
    }
  });

  it('reads the base layer segments', () => {
    const layerOf = (segment: string) =>
      parseSiteRouteState('map', [segment, 'ticket'], new URLSearchParams())
        .baseLayer;

    expect(['light', 'dark', 'satellite'].map(layerOf)).toEqual([
      'light',
      'dark',
      'satellite',
    ]);
  });
});
