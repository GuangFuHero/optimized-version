// SPDX-License-Identifier: GPL-3.0-only
import type { ProjectSettings } from '@rescue-frontend/data-access/admin';

import type { MapBounds } from '../../map/components/map-view-picker';
import {
  MAP_VIEW_MAX_ZOOM,
  MAP_VIEW_MIN_ZOOM,
  MAP_VIEW_TAIWAN,
} from '../../map/constants';

export type MapView = NonNullable<ProjectSettings['map_view']>;
export type MapBoundsValue = NonNullable<ProjectSettings['map_bounds']>;

/** Under this, two centres, or two range edges, are the same place on the small map (prototype `st-app.jsx` `same`). */
const SAME_CENTER_TOLERANCE = 1e-4;

/**
 * What the small map shows, as it is saved. The backend refuses a zoom that is not a whole 6 to 17,
 * so it is rounded and held there whatever the map reports. The centre keeps 5 decimals, about a
 * metre (prototype `st-app.jsx`).
 */
export function mapViewFromMap(view: MapView): MapView {
  return {
    lat: Number(view.lat.toFixed(5)),
    lng: Number(view.lng.toFixed(5)),
    zoom: Math.min(
      MAP_VIEW_MAX_ZOOM,
      Math.max(MAP_VIEW_MIN_ZOOM, Math.round(view.zoom)),
    ),
  };
}

export function sameMapView(a: MapView | null, b: MapView | null): boolean {
  if (!a || !b) return false;
  return (
    Math.abs(a.lat - b.lat) < SAME_CENTER_TOLERANCE &&
    Math.abs(a.lng - b.lng) < SAME_CENTER_TOLERANCE &&
    a.zoom === b.zoom
  );
}

/** Unset, the small map opens on all of Taiwan, as every map then does (MAP-VIEW-102). */
export function initialMapView(saved: MapView | null | undefined): MapView {
  if (saved) return saved;
  const [lat, lng] = MAP_VIEW_TAIWAN.center;
  return { lat, lng, zoom: MAP_VIEW_TAIWAN.zoom };
}

/** The PATCH body: the view whole to set it, null to clear it. Nothing else rides along. */
export function mapViewBody(view: MapView | null) {
  return { map_view: view };
}

/** What the small map shows as a range, as it is saved: the four edges to 5 decimals, about a metre. */
export function mapBoundsFromMap([
  west,
  south,
  east,
  north,
]: MapBounds): MapBoundsValue {
  const round = (value: number) => Number(value.toFixed(5));
  return {
    west: round(west),
    south: round(south),
    east: round(east),
    north: round(north),
  };
}

export function sameMapBounds(
  a: MapBoundsValue | null,
  b: MapBoundsValue | null,
): boolean {
  if (!a || !b) return false;
  return (
    Math.abs(a.west - b.west) < SAME_CENTER_TOLERANCE &&
    Math.abs(a.south - b.south) < SAME_CENTER_TOLERANCE &&
    Math.abs(a.east - b.east) < SAME_CENTER_TOLERANCE &&
    Math.abs(a.north - b.north) < SAME_CENTER_TOLERANCE
  );
}

/** The PATCH body: the range whole to set it, null to clear it. Nothing else rides along. */
export function mapBoundsBody(bounds: MapBoundsValue | null) {
  return { map_bounds: bounds };
}
