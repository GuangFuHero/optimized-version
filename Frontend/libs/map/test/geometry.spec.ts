// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';
import { ringCentre } from '../src/overlays/geometry.ts';
import { fanOffsets } from '../src/overlays/spread.ts';

describe('ringCentre', () => {
  it("is the middle of the ring's bounding box", () => {
    expect(
      ringCentre([
        [0, 0],
        [4, 0],
        [4, 2],
        [0, 2],
        [0, 0],
      ]),
    ).toEqual([2, 1]);
  });
});

describe('fanOffsets', () => {
  const gaps = (offsets: [number, number][]) =>
    offsets
      .slice(1)
      .map(([x, y], i) => Math.hypot(x - offsets[i][0], y - offsets[i][1]));
  it('puts up to 8 members on a circle 25 px per member (and two more) round, and more along a spiral 28 px between neighbours', () => {
    const circle = fanOffsets(7);
    const radius = (25 * 9) / (2 * Math.PI);
    for (const [x, y] of circle)
      expect(Math.hypot(x, y)).toBeCloseTo(radius, 0);
    for (const gap of gaps(circle)) expect(Math.abs(gap - 31)).toBeLessThan(2);
    const spiral = fanOffsets(12);
    expect(spiral).toHaveLength(12);
    // Near the middle the turns are tight, so a chord is shorter than the 28 px along the curve.
    for (const gap of gaps(spiral)) expect(gap).toBeGreaterThan(20);
    for (const gap of gaps(spiral)) expect(gap).toBeLessThan(32);
    // Eight is still a circle, nine a spiral whose innermost pin is 11 px out.
    for (const [x, y] of fanOffsets(8))
      expect(Math.hypot(x, y)).toBeCloseTo((25 * 10) / (2 * Math.PI), 0);
    expect(Math.hypot(...fanOffsets(9)[8])).toBeLessThan(35);
    // A small circle is no smaller than 35 px, to stand clear of the disc.
    for (const [x, y] of fanOffsets(2)) expect(Math.hypot(x, y)).toBe(35);
    // The first member is the outermost.
    expect(Math.hypot(...spiral[0])).toBeGreaterThan(Math.hypot(...spiral[11]));
  });
});
