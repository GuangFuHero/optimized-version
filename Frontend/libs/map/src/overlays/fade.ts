// SPDX-License-Identifier: GPL-3.0-only
type LngLat = [number, number];

/** The longer side of a fade image has `FADE_SIZE` pixels, at most `MAX_LONG`; the shorter has at least `MIN_SHORT`, so a thin area still fades across its width. */
const FADE_SIZE = 96;
const MIN_SHORT = 24;
const MAX_LONG = 768;

/**
 * How much of an area's fill is left at `depth` (0 at the outline, 1 at the deepest point): all of it until `start`, then falling in a straight line to nothing at `end`.
 * An `end` at or below `start` counts as just above it, so the fade always has a width.
 */
export function fadeValue(depth: number, start: number, end: number) {
  const from = Math.min(Math.max(start, 0), 0.98);
  const to = Math.min(Math.max(end, from + 0.01), 1);
  return depth <= from ? 1 : Math.max(0, 1 - (depth - from) / (to - from));
}

/** The fill of one area as a picture: `alpha` (0 to 255, rows from north to south) over `bounds` ([west, south, east, north]). */
export interface Fade {
  width: number;
  height: number;
  alpha: Uint8ClampedArray;
  bounds: [number, number, number, number];
}

/** The distance from (x, y) to the segment a-b. */
function distanceToSegment(
  x: number,
  y: number,
  [ax, ay]: LngLat,
  [bx, by]: LngLat,
) {
  const [dx, dy] = [bx - ax, by - ay];
  const length2 = dx * dx + dy * dy;
  const t =
    length2 === 0
      ? 0
      : Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / length2));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

/** Whether (x, y) lies inside the ring (even-odd rule). */
function inside(x: number, y: number, ring: LngLat[]) {
  let yes = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
      yes = !yes;
  }
  return yes;
}

/**
 * The fill of an area as a small picture: whole at the outline, fading between `start` and `end` of the way to the deepest point inside (`fadeValue`). Depth is measured on the ground from the outline, so a thin area fades across its width.
 * A hole is outside the area: it has no fill, and the fill is whole along its edge too.
 */
export function fadeField(
  polygon: LngLat[],
  start: number,
  end: number,
  size = FADE_SIZE,
  holes: LngLat[][] = [],
): Fade | null {
  const ring =
    polygon.length > 1 &&
    polygon[0][0] === polygon[polygon.length - 1][0] &&
    polygon[0][1] === polygon[polygon.length - 1][1]
      ? polygon.slice(0, -1)
      : polygon;
  const lngs = ring.map((p) => p[0]);
  const lats = ring.map((p) => p[1]);
  const [west, east, south, north] = [
    Math.min(...lngs),
    Math.max(...lngs),
    Math.min(...lats),
    Math.max(...lats),
  ];
  const k = Math.cos((((south + north) / 2) * Math.PI) / 180);
  // The picture has a pixel of margin on every side; pixels are square on the ground.
  const [long, short] = [
    Math.max((east - west) * k, north - south),
    Math.min((east - west) * k, north - south),
  ];
  // An outline with no width or no height (fewer than three points, all on one point or one line) has no inside to fade.
  if (ring.length < 3 || !(short > 0)) return null;
  const pixel = Math.max(
    Math.min(long / (size - 2), short / (MIN_SHORT - 2)),
    long / (MAX_LONG - 2),
  );
  const width = Math.max(3, Math.ceil(((east - west) * k) / pixel) + 2);
  const height = Math.max(3, Math.ceil((north - south) / pixel) + 2);
  const local = [ring, ...holes].map((r) =>
    r.map(([lng, lat]) => [lng * k, lat] as LngLat),
  );
  const [x0, y1] = [west * k - pixel, north + pixel];
  const depth = new Float32Array(width * height);
  let deepest = 0;
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const [x, y] = [x0 + (col + 0.5) * pixel, y1 - (row + 0.5) * pixel];
      let near = Infinity;
      for (const r of local)
        for (let i = 0, j = r.length - 1; i < r.length; j = i++)
          near = Math.min(near, distanceToSegment(x, y, r[j], r[i]));
      const signed =
        local.filter((r) => inside(x, y, r)).length % 2 === 1 ? near : -near;
      depth[row * width + col] = signed;
      deepest = Math.max(deepest, signed);
    }
  }
  const alpha = new Uint8ClampedArray(width * height);
  for (let i = 0; i < alpha.length; i++) {
    const cover = Math.min(1, Math.max(0, 0.5 + depth[i] / pixel));
    alpha[i] = Math.round(
      255 *
        cover *
        fadeValue(
          deepest > 0 ? Math.max(0, depth[i]) / deepest : 0,
          start,
          end,
        ),
    );
  }
  // The picture is exactly the grid: `width` × `height` pixels from (x0, y1) down and to the right.
  return {
    width,
    height,
    alpha,
    bounds: [x0 / k, y1 - height * pixel, (x0 + width * pixel) / k, y1],
  };
}
