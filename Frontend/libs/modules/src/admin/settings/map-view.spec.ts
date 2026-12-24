// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';

import {
  initialMapView,
  mapBoundsBody,
  mapBoundsFromMap,
  mapViewBody,
  mapViewFromMap,
  sameMapBounds,
  sameMapView,
} from './map-view';

describe('地圖預設位置', () => {
  it('saves a whole zoom within 6 to 17, as the backend takes no other', () => {
    const at = (zoom: number) => ({ lat: 23.67, lng: 121.418, zoom });
    expect(mapViewFromMap(at(13.6)).zoom).toBe(14);
    expect(mapViewFromMap(at(5.4)).zoom).toBe(6);
    expect(mapViewFromMap(at(17.7)).zoom).toBe(17);
    expect(mapViewFromMap(at(14)).zoom).toBe(14);
  });

  it('keeps the centre to 5 decimals, about a metre', () => {
    expect(
      mapViewFromMap({ lat: 23.6712345, lng: 121.4187654, zoom: 14 }),
    ).toEqual({
      lat: 23.67123,
      lng: 121.41877,
      zoom: 14,
    });
  });

  it('counts a view within 1e-4 of the saved one, at its zoom, as the same', () => {
    const saved = { lat: 23.67, lng: 121.418, zoom: 14 };
    expect(
      sameMapView(saved, { lat: 23.67005, lng: 121.41795, zoom: 14 }),
    ).toBe(true);
    expect(sameMapView(saved, { lat: 23.6702, lng: 121.418, zoom: 14 })).toBe(
      false,
    );
    expect(sameMapView(saved, { lat: 23.67, lng: 121.418, zoom: 15 })).toBe(
      false,
    );
    expect(sameMapView(null, saved)).toBe(false);
    expect(sameMapView(saved, null)).toBe(false);
  });

  it('opens on the saved view, or on all of Taiwan when none is set', () => {
    const saved = { lat: 23.67, lng: 121.418, zoom: 14 };
    expect(initialMapView(saved)).toEqual(saved);
    expect(initialMapView(null)).toEqual({ lat: 23.65, lng: 120.95, zoom: 6 });
    expect(initialMapView(undefined)).toEqual({
      lat: 23.65,
      lng: 120.95,
      zoom: 6,
    });
  });

  it('sends the view whole to set it, and null to clear it', () => {
    const view = { lat: 23.67, lng: 121.418, zoom: 14 };
    expect(mapViewBody(view)).toEqual({ map_view: view });
    expect(mapViewBody(null)).toEqual({ map_view: null });
  });
});

describe('地圖範圍', () => {
  const saved = { west: 120.1, south: 22.9, east: 122.1, north: 25.3 };

  it('keeps the four edges to 5 decimals, about a metre', () => {
    expect(
      mapBoundsFromMap([120.1234567, 22.9876543, 122.0000049, 25.3000051]),
    ).toEqual({ west: 120.12346, south: 22.98765, east: 122, north: 25.30001 });
  });

  it('counts a range with every edge within 1e-4 of the saved one as the same', () => {
    expect(sameMapBounds(saved, { ...saved, west: 120.10005 })).toBe(true);
    expect(sameMapBounds(saved, { ...saved, north: 25.3002 })).toBe(false);
    expect(sameMapBounds(saved, { ...saved, south: 22.8 })).toBe(false);
    expect(sameMapBounds(null, saved)).toBe(false);
  });

  it('sends the range whole to set it, and null to clear it', () => {
    expect(mapBoundsBody(saved)).toEqual({ map_bounds: saved });
    expect(mapBoundsBody(null)).toEqual({ map_bounds: null });
  });
});
