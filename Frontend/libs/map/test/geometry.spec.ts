// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';
import { ringCentre } from '../src/overlays/geometry.ts';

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
