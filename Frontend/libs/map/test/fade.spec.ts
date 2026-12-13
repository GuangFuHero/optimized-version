// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';
import { found } from './found.ts';
import {
  fadeField,
  fadeValue,
  OUTSIDE,
  type Fade,
} from '../src/overlays/fade.ts';

const curves = new WeakMap<Fade, { start: number; end: number }>();
const field = (...args: Parameters<typeof fadeField>) => {
  const made = found(fadeField(...args));
  curves.set(made, { start: args[1], end: args[2] });
  return made;
};

describe('fadeValue', () => {
  it('is all of the fill up to the start, nothing at the end and beyond, and a straight line between', () => {
    expect(fadeValue(0, 0.2, 0.6)).toBe(1);
    expect(fadeValue(0.2, 0.2, 0.6)).toBe(1);
    expect(fadeValue(0.4, 0.2, 0.6)).toBeCloseTo(0.5, 5);
    expect(fadeValue(0.6, 0.2, 0.6)).toBe(0);
    expect(fadeValue(0.9, 0.2, 0.6)).toBe(0);
    expect(fadeValue(1, 0.2, 0.6)).toBe(0);
  });
  it('starts fading at the edge when the start is 0, and reaches the deepest point when the end is 1', () => {
    expect(fadeValue(0, 0, 1)).toBe(1);
    expect(fadeValue(0.25, 0, 1)).toBeCloseTo(0.75, 5);
    expect(fadeValue(1, 0, 1)).toBe(0);
  });
  it('treats an end at or below the start as just above it, never failing', () => {
    for (const end of [0.3, 0.2, 0, -1]) {
      expect(fadeValue(0.2, 0.3, end)).toBe(1);
      expect(fadeValue(0.31, 0.3, end)).toBeCloseTo(0, 5);
      expect(fadeValue(0.5, 0.3, end)).toBe(0);
    }
    expect(fadeValue(0, 0, 0)).toBe(1);
    expect(fadeValue(0.02, 0, 0)).toBe(0);
    expect(fadeValue(1, 5, 9)).toBe(0);
    expect(fadeValue(0.5, 0, 9)).toBeCloseTo(0.5, 5);
  });
});

/** The alpha of the pixel at a lng/lat. */
function at(fade: Fade, lng: number, lat: number) {
  const [w, s, e, n] = fade.bounds;
  const col = Math.min(
    fade.width - 1,
    Math.max(0, Math.floor(((lng - w) / (e - w)) * fade.width)),
  );
  const row = Math.min(
    fade.height - 1,
    Math.max(0, Math.floor(((n - lat) / (n - s)) * fade.height)),
  );
  return shaded(fade, row * fade.width + col);
}

/**
 * The alpha the shader works out for one texel: the stored depth put through the same fade
 * curve. `fadeField` now stores the depth and leaves the curve to the shader, so the tests
 * apply it here to go on checking the fill as it is drawn.
 */
function shaded(fade: Fade, i: number) {
  const { start, end } = curves.get(fade) ?? { start: 0, end: 1 };
  // The same two steps the shader takes: read the depth past the outside band, then the curve.
  const depth = (fade.depth[i] / 255 - OUTSIDE) / (1 - OUTSIDE);
  if (depth <= 0) return 0;
  return Math.round(255 * fadeValue(depth, start, end));
}
const box = (
  w: number,
  s: number,
  e: number,
  n: number,
): [number, number][] => [
  [w, s],
  [e, s],
  [e, n],
  [w, n],
  [w, s],
];

describe('the fill of an area, from the outline to the deepest point', () => {
  const square = field(box(121.4, 23.6, 121.402, 23.602), 0.33, 1);
  it('is the whole fill at the outline, still whole a third of the way in, and nothing at the middle', () => {
    expect(at(square, 121.4001, 23.601)).toBe(255);
    // A third of the way from the outline to the middle of this square is a sixth of its width in.
    expect(at(square, 121.4 + 0.002 / 6, 23.601)).toBeGreaterThan(240);
    expect(at(square, 121.401, 23.601)).toBeLessThan(8);
  });
  it('falls steadily between: half way from the fade start to the middle is about half', () => {
    // Depth is a share of the half width (0.001 degrees): 0.665 of it is where the fade is at a half.
    const half = at(square, 121.4 + 0.001 * 0.665, 23.601);
    expect(half).toBeGreaterThan(90);
    expect(half).toBeLessThan(165);
  });
  it('with an end before the middle, is clear from there inward and whole outside the start', () => {
    const band = field(box(121.4, 23.6, 121.402, 23.602), 0, 0.4);
    // Depth is a share of the half width (0.001 degrees): 0.2 of it is half way through the fade, 0.5 is past the end.
    const mid = at(band, 121.4 + 0.001 * 0.2, 23.601);
    expect(mid).toBeGreaterThan(100);
    expect(mid).toBeLessThan(155);
    expect(at(band, 121.4 + 0.001 * 0.5, 23.601)).toBe(0);
    expect(at(band, 121.401, 23.601)).toBe(0);
    expect(at(band, 121.40002, 23.601)).toBeGreaterThan(200);
  });
  it('has nothing outside the area', () => {
    expect(at(square, 121.399, 23.601)).toBe(0);
  });
  it('starts fading at the edge when asked to: the first sixth is already thinner', () => {
    const edge = field(box(121.4, 23.6, 121.402, 23.602), 0, 1);
    expect(at(edge, 121.4 + 0.002 / 6, 23.601)).toBeLessThan(
      at(square, 121.4 + 0.002 / 6, 23.601) - 40,
    );
  });
  it('fades a long thin area across its width, not to one middle point', () => {
    const thin = field(box(121.4, 23.6, 121.41, 23.601), 0.33, 1);
    // Along its middle line, far from both ends and from the middle of the whole area, it is as thin as in the middle.
    expect(at(thin, 121.4025, 23.6005)).toBeLessThan(10);
    expect(at(thin, 121.4075, 23.6005)).toBeLessThan(10);
    // A quarter of the width in from a long side it is still whole or nearly.
    expect(at(thin, 121.4025, 23.6001)).toBeGreaterThan(200);
  });
  it('follows a concave shape: an L fades along both its arms, and the notch is empty', () => {
    const l: [number, number][] = [
      [121.4, 23.6],
      [121.404, 23.6],
      [121.404, 23.601],
      [121.401, 23.601],
      [121.401, 23.604],
      [121.4, 23.604],
      [121.4, 23.6],
    ];
    const fade = field(l, 0.33, 1);
    expect(at(fade, 121.4025, 23.6005)).toBeLessThan(90); // the middle of the horizontal arm
    expect(at(fade, 121.4005, 23.6025)).toBeLessThan(90); // the middle of the vertical arm
    expect(at(fade, 121.4025, 23.6001)).toBeGreaterThan(200); // at the horizontal arm's edge
    expect(at(fade, 121.4001, 23.6035)).toBeGreaterThan(200); // at the vertical arm's end
    expect(at(fade, 121.403, 23.603)).toBe(0); // in the notch of the L
  });
  it('takes a ring left open and a tiny one without trouble', () => {
    expect(
      field(box(121.4, 23.6, 121.402, 23.602).slice(0, 4), 0.33, 1).depth
        .length,
    ).toBeGreaterThan(0);
    expect(
      field(box(121.4, 23.6, 121.40001, 23.60001), 0.33, 1).depth.length,
    ).toBeGreaterThan(0);
  });
  it("is a picture whose edges are the grid's: square pixels on the ground, and an area's outline is where its fill ends", () => {
    const lat = 23.6;
    const k = Math.cos((lat * Math.PI) / 180);
    for (const [w, h] of [
      [0.002, 0.002],
      [0.0003, 0.002],
      [0.002, 0.00007],
    ]) {
      const fade = field(box(121.4, lat, 121.4 + w, lat + h), 0.33, 1);
      const [west, south, east, north] = fade.bounds;
      expect(((east - west) * k) / fade.width).toBeCloseTo(
        (north - south) / fade.height,
        9,
      );
      // Just inside the west side it is whole (near it, when the area is thin), and just outside it nothing.
      expect(
        at(fade, 121.4 + w * 0.004, lat + h / 2),
        `${w} × ${h}`,
      ).toBeGreaterThan(90);
      expect(at(fade, 121.4 - (east - west) / fade.width, lat + h / 2)).toBe(0);
    }
  });
  it('gives a long thin area (1 to 30) enough pixels across for a gradient, and still a bounded picture', () => {
    const thin = field(box(121.4, 23.6, 121.4 + 0.03, 23.6 + 0.001), 0.33, 1);
    expect(Math.min(thin.width, thin.height)).toBeGreaterThanOrEqual(24);
    expect(Math.max(thin.width, thin.height)).toBeLessThanOrEqual(768);
    const [w, s, e, n] = thin.bounds;
    const col = Math.floor(thin.width / 2);
    // Across the width, from one long side to the middle line, the depth climbs in many small
    // steps, not one, so the shader has a gradient to lay its fade curve on. (The alpha itself
    // is flat near the outline wherever the curve starts past it, which is the curve's doing.)
    const across = Array.from(
      { length: thin.height },
      (_, row) => thin.depth[row * thin.width + col],
    ).slice(0, Math.floor(thin.height / 2));
    expect(across.some((d, i) => i > 0 && d > across[i - 1])).toBe(true);
    expect(new Set(across).size).toBeGreaterThan(8);
    // The fill still fades across that width: whole at the sides, gone at the middle line.
    const alphas = Array.from({ length: thin.height }, (_, row) =>
      shaded(thin, row * thin.width + col),
    );
    expect(Math.max(...alphas)).toBe(255);
    expect(Math.min(...alphas)).toBe(0);
    expect(w).toBeLessThan(e);
    expect(s).toBeLessThan(n);
  });
  it('has no fade for an outline with no inside: no points, one point, corners dragged onto one point or one line', () => {
    expect(fadeField([], 0.33, 1)).toBeNull();
    expect(fadeField([[121.4, 23.6]], 0.33, 1)).toBeNull();
    expect(fadeField(box(121.4, 23.6, 121.4, 23.6), 0.33, 1)).toBeNull();
    expect(
      fadeField(
        [
          [121.4, 23.6],
          [121.41, 23.6],
          [121.42, 23.6],
          [121.4, 23.6],
        ],
        0.33,
        1,
      ),
    ).toBeNull();
  });
});
