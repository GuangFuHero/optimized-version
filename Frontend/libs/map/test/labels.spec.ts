// SPDX-License-Identifier: GPL-3.0-only
import { WebMercatorViewport } from '@deck.gl/core';
import { describe, expect, it } from 'vitest';

import type { AreaItem, OverlayData } from '../src/overlays/index.ts';
import { placeMapLabels } from '../src/overlays/labels.ts';
import { itemsToOverlayData, type SceneItem } from '../src/overlays/scene.ts';
import { BUNDLED_STYLE } from '../src/overlays/style.ts';
import { basemapStyles } from '../src/styles.ts';

type LngLat = [number, number];

const CENTRE: LngLat = [121.42, 23.66];
const viewAt = (zoom: number) =>
  new WebMercatorViewport({
    longitude: CENTRE[0],
    latitude: CENTRE[1],
    zoom,
    width: 800,
    height: 600,
  });
const square = ([lng, lat]: LngLat, half: number): LngLat[] => [
  [lng - half, lat - half],
  [lng + half, lat - half],
  [lng + half, lat + half],
  [lng - half, lat + half],
];
const area = (id: string, extra: Partial<AreaItem> = {}): AreaItem => ({
  id,
  polygon: square(CENTRE, 0.002),
  kind: 'mark',
  label: `標示區・${id}`,
  ...extra,
});
const place = (data: OverlayData, zoom = 14) =>
  placeMapLabels(data, BUNDLED_STYLE, viewAt(zoom));

describe("the areas' labels", () => {
  it('do not stand on each other, and one with no room is left out', () => {
    const ids = ['甲', '乙', '丙', '丁', '戊', '己'];
    const { areas } = place({ areas: ids.map((id) => area(id)) }, 11);
    expect(areas.length).toBeGreaterThan(1);
    expect(areas.length).toBeLessThan(ids.length);
    const view = viewAt(11);
    const spots = areas.map((a) => view.project(a.labelAt ?? [0, 0]));
    for (const [n, a] of spots.entries())
      for (const b of spots.slice(n + 1))
        expect(Math.abs(a[0] - b[0]) > 80 || Math.abs(a[1] - b[1]) > 20).toBe(
          true,
        );
  });

  it('keep off a cluster standing on the area', () => {
    const clusters = [
      { position: CENTRE, count: 12, kind: 'station' as const },
    ];
    const { areas } = place({ areas: [area('甲')], clusters });
    const view = viewAt(14);
    const [x, y] = view.project(areas[0].labelAt ?? [0, 0]);
    const [cx, cy] = view.project(CENTRE);
    expect(Math.hypot(x - cx, y - cy)).toBeGreaterThan(25);
    // Zoomed out, the cluster covers everywhere the label could stand.
    expect(place({ areas: [area('甲')], clusters }, 11).areas).toEqual([]);
  });

  it('give the room to a 危險區 first', () => {
    const areas = [
      ...['甲', '乙', '丙', '丁', '戊'].map((id) => area(id)),
      area('己', { kind: 'hazard', label: '危險區・己' }),
    ];
    expect(place({ areas }, 11).areas.map((a) => a.label)).toContain(
      '危險區・己',
    );
  });
});

describe("a cell's words", () => {
  const ring = Array.from({ length: 6 }, (_, n): LngLat => {
    const turn = (n * Math.PI) / 3;
    return [
      CENTRE[0] + 0.005 * Math.cos(turn),
      CENTRE[1] + 0.0046 * Math.sin(turn),
    ];
  });
  const cell = { id: 'cell:1', position: CENTRE, ring, count: 12 };
  const words = (zoom: number, data: OverlayData = {}) =>
    place({ cells: [cell], ...data }, zoom).cells[0];

  it('are whole while they fit, then the number, then a small number, and never nothing', () => {
    const { textSize, smallTextSize } = BUNDLED_STYLE.cell.label;
    expect(words(14)).toMatchObject({ text: '12 求助', size: textSize });
    expect(words(11.5)).toMatchObject({ text: '12', size: textSize });
    expect(words(9)).toMatchObject({ text: '12', size: smallTextSize });
  });

  it('move off a building standing in the cell', () => {
    expect(words(14).offsetY).toBe(0);
    const building = {
      position: CENTRE,
      kind: 'building' as const,
      captions: ['看各樓層'],
    };
    expect(words(14, { teardrops: [building] }).offsetY).not.toBe(0);
  });
});

describe('the words under the pins', () => {
  const captionsOf = (item: Partial<SceneItem>) =>
    itemsToOverlayData(
      [
        {
          id: 'a',
          component: 'teardrop-station',
          position: CENTRE,
          ...item,
        },
      ],
      { zoom: 16 },
    ).teardrops?.[0].captions;

  it("say a station's type, and a building's count and name, or what a tap opens when it has no ticket", () => {
    expect(captionsOf({ stationType: 'toilet', label: '糖廠廁所' })).toEqual([
      '廁所',
    ]);
    const building = { component: 'teardrop-building', label: '大華' } as const;
    expect(captionsOf({ ...building, tickets: 3 })).toEqual(['3 件', '大華']);
    expect(captionsOf({ ...building, tickets: 0 })).toEqual([
      '看各樓層',
      '大華',
    ]);
    expect(captionsOf({ component: 'teardrop-ticket-urgent' })).toBeUndefined();
  });
});

describe("a guest's cells", () => {
  it('are hexagons, never pins', () => {
    const data = itemsToOverlayData(
      [
        {
          id: 'cell:1',
          component: 'cell-urgent',
          position: CENTRE,
          polygon: square(CENTRE, 0.01),
          tickets: 4,
        },
      ],
      { zoom: 14, selectedId: 'cell:1' },
    );
    expect(data.teardrops).toEqual([]);
    expect(data.clusters).toEqual([]);
    expect(data.cells).toEqual([
      expect.objectContaining({
        id: 'cell:1',
        count: 4,
        urgent: true,
        selected: true,
      }),
    ]);
  });
});

describe('an address on the map', () => {
  // The site's map stops at 17.
  it.each(['light', 'dark', 'satellite'] as const)(
    'can be found on the %s basemap: lanes are named and houses numbered before the deepest zoom',
    (basemap) => {
      const layer = (id: string) =>
        basemapStyles[basemap].layers.find((l) => l.id === id);
      expect(layer('address_label')?.minzoom).toBeLessThan(17);
      expect(JSON.stringify(layer('roads_labels'))).toContain('minor_road');
    },
  );
});
