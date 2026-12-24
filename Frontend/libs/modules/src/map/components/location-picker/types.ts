// SPDX-License-Identifier: GPL-3.0-only
/** A point marked on the small map, and how it got there — shown beside its coordinates. */
export interface PickedPoint {
  lat: number;
  lng: number;
  /** Brought from the main map; the device's location; a tap or drag on this map; or the 門牌 the typed address was checked to. */
  source: 'seed' | 'gps' | 'manual' | 'address';
}
