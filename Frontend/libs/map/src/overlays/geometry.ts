// SPDX-License-Identifier: GPL-3.0-only
type LngLat = [number, number];

/** The middle of the ring's bounding box: where an area's `position` is. */
export function ringCentre(ring: LngLat[]): LngLat {
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  return [
    (Math.min(...xs) + Math.max(...xs)) / 2,
    (Math.min(...ys) + Math.max(...ys)) / 2,
  ];
}
