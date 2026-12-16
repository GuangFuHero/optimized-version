// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';
import {
  clusterPoints,
  itemsToOverlayData,
  pickedId,
  type SceneItem,
} from '../src/overlays/scene.ts';

const GUANGFU = { longitude: 121.4099, latitude: 23.6446, zoom: 16.5 };
const item = (
  id: string,
  component: SceneItem['component'],
  dx = 0,
  dy = 0,
): SceneItem => ({
  id,
  component,
  position: [GUANGFU.longitude + dx, GUANGFU.latitude + dy],
});

describe('clustering (80 px radius, one index per kind, selected and standalone kinds stay out)', () => {
  // Three points 10 m apart and one 2 km away.
  const near = (id: string, component: SceneItem['component'], dx: number) =>
    item(id, component, dx);
  const items = [
    near('a', 'teardrop-station', 0),
    near('b', 'teardrop-station', 0.0001),
    near('c', 'teardrop-ticket-urgent', 0.0002),
    item('far', 'teardrop-ticket-urgent', 0.02),
  ];

  it('joins tickets with tickets and stations with stations, never one kind with the other', () => {
    const { clusters, single } = clusterPoints(items, 16);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]).toMatchObject({ count: 2, kind: 'station' });
    expect(single.map((i) => i.id).sort()).toEqual(['c', 'far']);
    // The same items cluster up to clusterMaxZoom and stand alone above it.
    expect(
      clusterPoints(items, 16, 'gradient', false, 16).clusters,
    ).toHaveLength(1);
    const above = clusterPoints(items, 16.5, 'gradient', false, 15);
    expect(above.clusters).toEqual([]);
    expect(above.single).toHaveLength(4);
  });
  it('never puts a ticket and a station at the very same point in one cluster', () => {
    const same = [
      near('s1', 'teardrop-station', 0),
      near('s2', 'teardrop-station', 0),
      near('t1', 'teardrop-ticket-urgent', 0),
      near('t2', 'teardrop-ticket-in-progress', 0),
    ];
    for (const zoom of [3, 10, 16, 22, 26]) {
      const { clusters, single } = clusterPoints(same, zoom);
      expect(single, `zoom ${zoom}`).toEqual([]);
      expect(clusters.map((c) => [c.kind, c.count]).sort()).toEqual([
        ['station', 2],
        ['ticket', 2],
      ]);
    }
    // The tip lists the titled members first, even when they come after more than it can list.
    const nine = Array.from({ length: 9 }, (_, n) => ({
      ...near(`n${n}`, 'teardrop-ticket-in-progress', 0),
      label: n === 8 ? '末' : '',
    }));
    expect(clusterPoints(nine, 16).clusters[0].tip?.titles).toEqual(['末']);
  });
  it('takes the kind of its members, the box around them and one of them to open, and the flat disc in the admin appearance', () => {
    const tickets = [
      near('a', 'teardrop-ticket-urgent', 0),
      near('b', 'teardrop-ticket-in-progress', 0.0001),
    ];
    expect(clusterPoints(tickets, 16).clusters[0]).toMatchObject({
      kind: 'ticket',
      solid: false,
    });
    expect(clusterPoints(tickets, 16, 'solid').clusters[0].solid).toBe(true);
    const [west, south] = tickets[0].position;
    const [cluster] = clusterPoints(tickets, 16).clusters;
    expect(cluster.bounds).toEqual([west, south, west + 0.0001, south]);
    expect(['a', 'b']).toContain(cluster.firstId);
    expect(cluster.ids?.sort()).toEqual(['a', 'b']);
  });
  it('glows as its most urgent waiting ticket: critical over high, and not for medium, low or one in progress', () => {
    const t = (
      id: string,
      component: SceneItem['component'],
      priority: string,
      dx: number,
    ): SceneItem => ({ ...near(id, component, dx), priority });
    const glow = (...items: SceneItem[]) =>
      clusterPoints(items, 16).clusters[0].glow;
    expect(
      glow(
        t('a', 'teardrop-ticket-urgent', 'high', 0),
        t('b', 'teardrop-ticket-urgent', 'critical', 0.0001),
        t('c', 'teardrop-ticket-urgent', 'medium', 0.0002),
      ),
    ).toBe('critical');
    expect(
      glow(
        t('a', 'teardrop-ticket-urgent', 'high', 0),
        t('b', 'teardrop-ticket-urgent', 'low', 0.0001),
      ),
    ).toBe('high');
    expect(
      glow(
        t('a', 'teardrop-ticket-urgent', 'medium', 0),
        t('b', 'teardrop-ticket-in-progress', 'critical', 0.0001),
      ),
    ).toBeUndefined();
    // A dimmed ticket does not glow, whatever its priority.
    const dimmed = {
      ...t('d', 'teardrop-ticket-urgent', 'critical', 0.0002),
      dimmed: true,
    };
    expect(
      glow(t('a', 'teardrop-ticket-urgent', 'medium', 0), dimmed),
    ).toBeUndefined();
    expect(glow(t('a', 'teardrop-ticket-urgent', 'high', 0), dimmed)).toBe(
      'high',
    );
  });
  it('a scene item that says dimmed is drawn dimmed, and the others are not', () => {
    const data = itemsToOverlayData(
      [
        { ...near('a', 'teardrop-station', 0), dimmed: true },
        near('b', 'teardrop-station', 0.1),
        {
          ...item('x', 'area-mark'),
          polygon: [[121.4, 23.6]],
          dimmed: true,
          highlighted: true,
        },
        { ...item('y', 'area-mark'), polygon: [[121.4, 23.6]] },
      ],
      { zoom: 16 },
    );
    expect((data.teardrops ?? []).map((t) => !!t.dimmed)).toEqual([
      true,
      false,
    ]);
    expect(
      (data.areas ?? []).map((a) => [!!a.dimmed, !!a.highlighted]),
    ).toEqual([
      [true, true],
      [false, false],
    ]);
  });
  it('lets them go at a zoom where 10 m is more than 80 px', () => {
    expect(clusterPoints(items, 21).clusters).toEqual([]);
  });
  it('keeps buildings and the picked teardrop out of the clusters', () => {
    const data = itemsToOverlayData(
      [
        ...items,
        item('bld', 'teardrop-building', 0.0001),
        item('no-polygon', 'area-team'),
        { ...item('box', 'area-team'), polygon: [[121.4, 23.6]] },
      ],
      { selectedId: 'b', zoom: 16 },
    );
    // An area with no polygon has nothing to draw or label, so it is left out.
    expect((data.areas ?? []).map((a) => a.id)).toEqual(['box']);
    expect(data.clusters).toHaveLength(0);
    expect((data.teardrops ?? []).find((p) => p.selected)).toBeTruthy();
    expect(
      (data.teardrops ?? []).filter((p) => p.kind === 'building'),
    ).toHaveLength(1);
    // A spread cluster's members stay in it, faded, even the picked one, and draw as pins at the given spots with the point they spread from.
    const spread = {
      ids: ['a', 'b'],
      centre: items[0].position,
      positions: [
        [1, 2],
        [3, 4],
      ] as [number, number][],
    };
    const spreadOut = itemsToOverlayData(items, {
      selectedId: 'b',
      zoom: 16,
      spread,
    });
    expect(spreadOut.clusters).toMatchObject([{ count: 2, faded: true }]);
    expect(spreadOut.spread?.centre).toEqual(spread.centre);
    expect(
      spreadOut.spread?.pins.map((p) => [p.id, p.position, !!p.selected]),
    ).toEqual([
      ['a', [1, 2], false],
      ['b', [3, 4], true],
    ]);
    expect((spreadOut.teardrops ?? []).map((p) => p.id)).toEqual(['c', 'far']);
    // The faded cluster has no glow of its own, and its pins keep theirs.
    const urgent = ['u1', 'u2'].map((id, n) => ({
      ...near(id, 'teardrop-ticket-urgent', n * 0.0001),
      priority: 'critical',
    }));
    const glowing = itemsToOverlayData(urgent, {
      zoom: 16,
      spread: { ...spread, ids: ['u1', 'u2'] },
    });
    expect(glowing.clusters?.[0]).toMatchObject({ faded: true });
    expect(glowing.clusters?.[0].glow).toBeUndefined();
    expect(glowing.spread?.pins.map((p) => p.glow)).toEqual([
      'critical',
      'critical',
    ]);
  });
});

describe('picking', () => {
  it("finds the item behind an icon's datum or a polygon's, and none for the rest", () => {
    expect(pickedId({ item: { id: 'p' }, sprite: {} })).toBe('p');
    expect(pickedId({ id: 'a', polygon: [] })).toBe('a');
    expect(pickedId(null)).toBeNull();
    expect(pickedId({ position: [0, 0] })).toBeNull();
  });
});
