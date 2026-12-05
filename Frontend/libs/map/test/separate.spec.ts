// SPDX-License-Identifier: GPL-3.0-only
import { WebMercatorViewport } from '@deck.gl/core';
import { describe, expect, it } from 'vitest';
import { found } from './found.ts';
import { clusterDiameter, type ClusterItem } from '../src/overlays/clusters.ts';
import { separateClusters } from '../src/overlays/separate.ts';
import { itemsToOverlayData, type SceneItem } from '../src/overlays/scene.ts';
import { BUNDLED_STYLE } from '../src/overlays/style.ts';

const diameter = (c: ClusterItem) => clusterDiameter(c, BUNDLED_STYLE);
const GUANGFU: [number, number] = [121.4099, 23.6446];
const disc = (
  kind: ClusterItem['kind'],
  count: number,
  dx = 0,
  dy = 0,
): ClusterItem => ({
  kind,
  count,
  position: [GUANGFU[0] + dx, GUANGFU[1] + dy],
});
/** The gap between the nearest cross-kind discs at the whole zoom, in pixels: negative when two overlap. */
function clearance(clusters: ClusterItem[], zoom: number) {
  const view = new WebMercatorViewport({
    longitude: 0,
    latitude: 0,
    zoom: 0,
    width: 1,
    height: 1,
  });
  const px = (c: ClusterItem) =>
    view.projectFlat(c.position).map((v) => v * 2 ** Math.floor(zoom));
  let least = Infinity;
  for (const a of clusters)
    for (const b of clusters) {
      if (a.kind === b.kind) continue;
      const [p, q] = [px(a), px(b)];
      least = Math.min(
        least,
        Math.hypot(p[0] - q[0], p[1] - q[1]) -
          diameter(a) / 2 -
          diameter(b) / 2,
      );
    }
  return least;
}
const ZOOMS = [3, 8, 11.5, 13, 16, 16.9, 20, 24];

describe('the push-apart of ticket and station clusters', () => {
  it('leaves clusters that do not overlap exactly where they are', () => {
    const apart = [disc('ticket', 5), disc('station', 5, 0.01)];
    for (const zoom of [13, 16, 20])
      expect(separateClusters(apart, zoom, diameter)).toEqual(apart);
    const same = [disc('ticket', 5), disc('ticket', 5, 0.00001)];
    expect(separateClusters(same, 16, diameter)).toBe(same);
  });
  it('moves a ticket cluster and a station cluster on the very same point apart, at every zoom', () => {
    const pair = [disc('ticket', 5), disc('station', 7)];
    for (const zoom of ZOOMS) {
      const out = separateClusters(pair, zoom, diameter);
      expect(clearance(out, zoom), `zoom ${zoom}`).toBeGreaterThanOrEqual(0);
      expect(out.map((c) => [c.kind, c.count])).toEqual([
        ['ticket', 5],
        ['station', 7],
      ]);
    }
  });
  it('moves them just enough: partly overlapping discs end up touching, not far', () => {
    const out = separateClusters(
      [disc('ticket', 5), disc('station', 5, 0.00002)],
      16,
      diameter,
    );
    expect(clearance(out, 16)).toBeLessThan(8);
  });
  it('holds when one disc overlaps several, and when a push brings it against another', () => {
    const crowd = [
      disc('ticket', 50),
      disc('station', 50, 0.00001),
      disc('station', 50, -0.00001, 0.00001),
      disc('ticket', 3, 0, -0.00002),
      disc('station', 120, 0.00002, -0.00001),
    ];
    for (const zoom of ZOOMS)
      expect(
        clearance(separateClusters(crowd, zoom, diameter), zoom),
        `zoom ${zoom}`,
      ).toBeGreaterThanOrEqual(0);
  });
  it('holds on whole scenes: tickets and stations at the same points make clusters that are apart at several zooms', () => {
    const items: SceneItem[] = [];
    for (let i = 0; i < 6; i++)
      for (const component of [
        'teardrop-ticket-urgent',
        'teardrop-station',
      ] as const)
        items.push({
          id: `${component}${i}`,
          component,
          position: [GUANGFU[0] + i * 0.00003, GUANGFU[1] + (i % 2) * 0.00002],
        });
    for (const zoom of [10, 13, 15, 16.5, 18]) {
      const { clusters } = itemsToOverlayData(items, {
        zoom,
        style: BUNDLED_STYLE,
      });
      expect(found(clusters).length, `zoom ${zoom}`).toBeGreaterThanOrEqual(2);
      expect(
        clearance(found(clusters), zoom),
        `zoom ${zoom}`,
      ).toBeGreaterThanOrEqual(0);
    }
  });
  it("is the discs' sizes that count: bigger discs are pushed further", () => {
    const gap = (count: number) => {
      const out = separateClusters(
        [disc('ticket', count), disc('station', count)],
        16,
        diameter,
      );
      const view = new WebMercatorViewport({
        longitude: 0,
        latitude: 0,
        zoom: 0,
        width: 1,
        height: 1,
      });
      const [p, q] = [
        view.projectFlat(out[0].position).map((v) => v * 2 ** 16),
        view.projectFlat(out[1].position).map((v) => v * 2 ** 16),
      ];
      return Math.hypot(p[0] - q[0], p[1] - q[1]);
    };
    expect(gap(134)).toBeGreaterThan(gap(4));
  });
  it('moves only the station cluster when tickets are fixed (the guest view), and both stay clear', () => {
    const pair = [
      disc('ticket', 5),
      disc('station', 7, 0.00001),
      disc('station', 3, -0.00001, 0.00001),
    ];
    for (const zoom of ZOOMS) {
      const out = separateClusters(pair, zoom, diameter, 'ticket');
      expect(out[0].position, `zoom ${zoom}`).toEqual(pair[0].position);
      expect(clearance(out, zoom), `zoom ${zoom}`).toBeGreaterThanOrEqual(0);
    }
  });

  it("keeps a guest's ticket stack at its cell's centre when a station cluster is on it", () => {
    // The centre of a cell, where the backend puts a guest's tickets.
    const centre: [number, number] = [121.41033872574867, 23.646991666980337];
    const tickets: SceneItem[] = [0, 1, 2].map((i) => ({
      id: `t${i}`,
      component: 'teardrop-ticket-urgent',
      position: centre,
    }));
    const stations: SceneItem[] = [0, 1].map((i) => ({
      id: `s${i}`,
      component: 'teardrop-station',
      position: [centre[0] + i * 0.00001, centre[1]],
    }));
    const all = [...tickets, ...stations];
    const guest = itemsToOverlayData(all, {
      zoom: 16,
      guestView: true,
      style: BUNDLED_STYLE,
    });
    const stack = found(guest.clusters?.find((c) => c.kind === 'ticket'));
    // (A cluster's position is supercluster's own, which differs from the cell centre only in the seventh decimal.)
    expect(stack.position[0]).toBeCloseTo(centre[0], 5);
    expect(stack.position[1]).toBeCloseTo(centre[1], 5);
    expect(clearance(found(guest.clusters), 16)).toBeGreaterThanOrEqual(0);
    // Out of the guest view the same clusters are both pushed.
    const app = itemsToOverlayData(all, { zoom: 16, style: BUNDLED_STYLE });
    expect(
      found(app.clusters?.find((c) => c.kind === 'ticket')).position[0],
    ).not.toBeCloseTo(stack.position[0], 5);
  });
});
