// SPDX-License-Identifier: GPL-3.0-only
type Offset = [number, number];

/** Eight members or fewer fan out in a circle, more in a spiral. */
const MAX_IN_CIRCLE = 8;

/** The pixel offsets, from the cluster's point, at which `count` members stand when it spreads: a circle whose circumference is 25 px per member (and two more), or an outward spiral 28 px between neighbours. */
export function fanOffsets(count: number): Offset[] {
  if (count <= MAX_IN_CIRCLE) {
    // Never less than 35 px, so the pins stand clear of the disc.
    const radius = Math.max((25 * (count + 2)) / (2 * Math.PI), 35);
    return Array.from({ length: count }, (_, i) => {
      const angle = (i * 2 * Math.PI) / count;
      return [
        Math.round(radius * Math.cos(angle)),
        Math.round(radius * Math.sin(angle)),
      ];
    });
  }
  const offsets: Offset[] = [];
  let length = 11;
  let angle = 0;
  for (let i = count; i >= 0; i--) {
    if (i < count)
      offsets[i] = [
        Math.round(length * Math.cos(angle)),
        Math.round(length * Math.sin(angle)),
      ];
    angle += 28 / length + i * 0.0005;
    length += (5 * 2 * Math.PI) / angle;
  }
  return offsets;
}
