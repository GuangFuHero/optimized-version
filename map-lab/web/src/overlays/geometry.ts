type LngLat = [number, number];

const same = (a: LngLat, b: LngLat) => a[0] === b[0] && a[1] === b[1];
/** Which side of the line a→b the point c lies on: positive, negative, or 0 on the line. */
const side = (a: LngLat, b: LngLat, c: LngLat) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
const within = (a: LngLat, b: LngLat, c: LngLat) => Math.min(a[0], b[0]) <= c[0] && c[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= c[1] && c[1] <= Math.max(a[1], b[1]);

/** Whether the segments a–b and c–d share a point, touching at an end or lying along each other included. */
export function segmentsMeet(a: LngLat, b: LngLat, c: LngLat, d: LngLat): boolean {
  const [o1, o2, o3, o4] = [side(a, b, c), side(a, b, d), side(c, d, a), side(c, d, b)];
  if (o1 !== o2 && o3 !== o4) return true;
  return (o1 === 0 && within(a, b, c)) || (o2 === 0 && within(a, b, d)) || (o3 === 0 && within(c, d, a)) || (o4 === 0 && within(c, d, b));
}

/** The corners without a closing repeat of the first and without a corner twice in a row (a double-click adds one). */
export function corners(ring: LngLat[]): LngLat[] {
  const out = ring.filter((p, i) => i === 0 || !same(p, ring[i - 1]));
  return out.length > 1 && same(out[0], out[out.length - 1]) ? out.slice(0, -1) : out;
}

/** The ring closed: the corners and the first one again, as GeoJSON wants it. */
export const closeRing = (points: LngLat[]): LngLat[] => (points.length ? [...corners(points), corners(points)[0]] : []);

/**
 * Whether the outline crosses itself: two edges that are not neighbours meet (touching counts), or two neighbours fold back
 * along each other. `closed` adds the edge from the last corner back to the first; an outline still being drawn is open.
 */
export function crossesItself(ring: LngLat[], closed = true): boolean {
  const p = corners(ring);
  const edges: [LngLat, LngLat][] = p.slice(1).map((q, i) => [p[i], q]);
  if (closed && p.length > 2) edges.push([p[p.length - 1], p[0]]);
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      const neighbours = j === i + 1 || (closed && i === 0 && j === edges.length - 1);
      if (!neighbours) {
        if (segmentsMeet(...edges[i], ...edges[j])) return true;
        continue;
      }
      // Neighbours share one corner; they cross only by running back along each other.
      const [far1, shared, far2] = j === i + 1 ? [edges[i][0], edges[i][1], edges[j][1]] : [edges[i][1], edges[i][0], edges[j][0]];
      if (side(far1, shared, far2) === 0 && (far1[0] - shared[0]) * (far2[0] - shared[0]) + (far1[1] - shared[1]) * (far2[1] - shared[1]) > 0) return true;
    }
  }
  return false;
}

/** The ring with `corner` added after the corner at `index` (the 「+」 between two corners adds one at the midpoint). */
export function addCorner(ring: LngLat[], index: number, corner: LngLat): LngLat[] {
  const p = corners(ring);
  return closeRing([...p.slice(0, index + 1), corner, ...p.slice(index + 1)]);
}

/** The ring without the corner at `index`; a triangle keeps its three corners, so a ring never has fewer. */
export function removeCorner(ring: LngLat[], index: number): LngLat[] {
  const p = corners(ring);
  return p.length <= 3 ? closeRing(p) : closeRing(p.filter((_, i) => i !== index));
}

/** The midpoint of every edge, with the index of the corner it follows. */
export function midpoints(ring: LngLat[]): { index: number; position: LngLat }[] {
  const p = corners(ring);
  return p.map((a, index) => {
    const b = p[(index + 1) % p.length];
    return { index, position: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as LngLat };
  });
}

/** The middle of the ring's bounding box: where an area's `position` is. */
export function ringCentre(ring: LngLat[]): LngLat {
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}
