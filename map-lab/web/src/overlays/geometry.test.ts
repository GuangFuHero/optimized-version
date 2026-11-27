import { describe, expect, it } from "vitest";
import { addCorner, closeRing, corners, crossesItself, midpoints, removeCorner } from "./geometry.ts";

type P = [number, number];
const SQUARE: P[] = [[0, 0], [4, 0], [4, 4], [0, 4]];

describe("an outline that crosses itself", () => {
  it.each<[string, P[], boolean]>([
    ["a square", SQUARE, false],
    ["a bow tie (two edges cross)", [[0, 0], [4, 4], [4, 0], [0, 4]], true],
    ["a corner that touches an edge it does not belong to", [[0, 0], [4, 0], [4, 4], [2, 0], [0, 4]], true],
    ["an edge that runs back along its neighbour", [[0, 0], [4, 0], [2, 0], [2, 2]], true],
    ["two edges lying along each other (collinear overlap)", [[0, 0], [4, 0], [4, 2], [3, 2], [3, 0], [1, 0], [1, 3], [0, 3]], true],
    ["three corners in a straight line (a bend of 180 degrees)", [[0, 0], [2, 0], [4, 0], [4, 4], [0, 4]], false],
    ["a U shape whose arms are apart", [[0, 0], [6, 0], [6, 4], [4, 4], [4, 1], [2, 1], [2, 4], [0, 4]], false],
    ["a U shape whose arms touch", [[0, 0], [6, 0], [6, 4], [4, 4], [4, 1], [4, 1.0001], [4, 4], [0, 4]], true],
  ])("%s", (_name, ring, expected) => {
    expect(crossesItself(ring)).toBe(expected);
    expect(crossesItself(closeRing(ring))).toBe(expected);
  });
  it("an outline still being drawn is open: the closing edge does not count", () => {
    const open: P[] = [[0, 0], [4, 0], [4, 4], [1, -1]];
    expect(crossesItself(open, false)).toBe(true); // the last edge crosses the first
    expect(crossesItself([[0, 0], [4, 0], [4, 4]], false)).toBe(false);
    expect(crossesItself([[0, 0], [4, 0], [4, 4], [1, 1]], false)).toBe(false);
    // closed, the same corners are a triangle with a corner on its long side: still simple
    expect(crossesItself([[0, 0], [4, 0], [4, 4], [1, 1]], true)).toBe(false);
    // closed, the edge back from (1,-1) crosses the first edge
    expect(crossesItself([[0, 0], [4, 0], [4, 4], [1, -1]], true)).toBe(true);
  });
  it("a corner repeated by a double-click does not count as a crossing", () => {
    expect(crossesItself([...SQUARE, SQUARE[3]])).toBe(false);
  });
});

describe("adding and removing corners keeps the ring valid", () => {
  it("closeRing repeats the first corner once; corners undoes it", () => {
    expect(closeRing(SQUARE)).toEqual([...SQUARE, SQUARE[0]]);
    expect(closeRing(closeRing(SQUARE))).toEqual(closeRing(SQUARE));
    expect(corners(closeRing(SQUARE))).toEqual(SQUARE);
  });
  it("a corner added at an edge's midpoint is in the right place and the ring stays valid", () => {
    const ring = closeRing(SQUARE);
    for (const { index, position } of midpoints(ring)) {
      const grown = addCorner(ring, index, position);
      expect(corners(grown)).toHaveLength(5);
      expect(corners(grown)[index + 1]).toEqual(position);
      expect(crossesItself(grown)).toBe(false);
    }
    expect(midpoints(ring).map((m) => m.position)).toEqual([[2, 0], [4, 2], [2, 4], [0, 2]]);
  });
  it("a corner can be removed down to a triangle and no further", () => {
    let ring = closeRing(SQUARE);
    ring = removeCorner(ring, 1);
    expect(corners(ring)).toEqual([[0, 0], [4, 4], [0, 4]]);
    expect(removeCorner(ring, 0)).toEqual(ring);
    expect(crossesItself(ring)).toBe(false);
  });
});
