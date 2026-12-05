// SPDX-License-Identifier: GPL-3.0-only
/* eslint-disable @typescript-eslint/no-non-null-assertion */
import table from '../src/overlays/components.json' with { type: 'json' };
import { GLYPHS } from '../src/overlays/glyphs.ts';
import { STATION_TYPE_WORD } from '../src/overlays/tooltip.ts';
import { describe, expect, it } from 'vitest';
import {
  clusterPoints,
  COMPONENTS,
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
  });
  it('takes the kind of its members, and the flat disc in the admin appearance', () => {
    const tickets = [
      near('a', 'teardrop-ticket-urgent', 0),
      near('b', 'teardrop-ticket-in-progress', 0.0001),
    ];
    expect(clusterPoints(tickets, 16).clusters[0]).toMatchObject({
      kind: 'ticket',
      solid: false,
    });
    expect(clusterPoints(tickets, 16, 'solid').clusters[0].solid).toBe(true);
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
  });
  it('a scene item that says dimmed is drawn dimmed, and the others are not', () => {
    const data = itemsToOverlayData(
      [
        { ...near('a', 'teardrop-station', 0), dimmed: true },
        near('b', 'teardrop-station', 0.1),
      ],
      { zoom: 16 },
    );
    expect(data.teardrops!.map((t) => !!t.dimmed)).toEqual([true, false]);
  });
  it('lets them go at a zoom where 10 m is more than 80 px', () => {
    expect(clusterPoints(items, 21).clusters).toEqual([]);
  });
  it('keeps buildings and the picked teardrop out of the clusters', () => {
    const data = itemsToOverlayData(
      [...items, item('bld', 'teardrop-building', 0.0001)],
      { selectedId: 'b', zoom: 16 },
    );
    expect(data.clusters).toHaveLength(0);
    expect(data.teardrops!.find((p) => p.selected)).toBeTruthy();
    expect(data.teardrops!.filter((p) => p.kind === 'building')).toHaveLength(
      1,
    );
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

describe('overlays/components.json, which the MCP tool lists', () => {
  it('names exactly the components the page has, and station types it can draw', () => {
    expect(table.components.map((c) => c.name)).toEqual(
      COMPONENTS.map((c) => c.key),
    );
    expect(table.station_types.slice().sort()).toEqual(
      Object.keys(GLYPHS)
        .filter((k) => k !== 'building' && !k.startsWith('ticket-'))
        .sort(),
    );
    for (const type of Object.keys(STATION_TYPE_WORD))
      expect(table.station_types).toContain(type);
    // Each ticket type has an icon, and none is a station icon's shape.
    const ticketKeys = Object.keys(GLYPHS).filter((k) =>
      k.startsWith('ticket-'),
    );
    expect(table.task_types.map((t) => `ticket-${t}`).sort()).toEqual(
      ticketKeys.sort(),
    );
    const stationShapes = Object.entries(GLYPHS)
      .filter(([k]) => !k.startsWith('ticket-'))
      .map(([, shape]) => shape);
    for (const key of ticketKeys)
      expect(stationShapes).not.toContain(GLYPHS[key]);
  });
  it('gives an area the kind that draw_area names it by', () => {
    for (const c of table.components.filter((c) => c.kind === 'area'))
      expect(c.name).toBe(`area-${c.draw_kind}`);
  });
});
