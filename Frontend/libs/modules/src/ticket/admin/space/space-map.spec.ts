// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';

import type { SpaceListRow } from './space-analysis';
import {
  pinnedTickets,
  spaceIdOfMarker,
  spacesInView,
  toSpaceMarker,
} from './space-map';

const row = (patch: Partial<SpaceListRow> = {}): SpaceListRow => ({
  kind: 'space',
  id: 's1',
  name: '林森61',
  address: '花蓮縣光復鄉林森路61號',
  summary: '8 層 · 2 張任務單 · 1 層還需要幫忙',
  status: 'need',
  priority: 'critical',
  volunteerGap: 2,
  ticketCount: 2,
  needFloors: 1,
  updatedAt: '2026-10-29T08:00:00Z',
  lngLat: [121.425, 23.668],
  ...patch,
});

describe('toSpaceMarker', () => {
  it('is a square pin at the building', () => {
    const marker = toSpaceMarker(row());

    expect(marker?.position).toEqual([23.668, 121.425]);
    expect(marker?.pin).toMatchObject({
      shape: 'square',
      count: 2,
      dimmed: false,
    });
  });

  it('is faded when all its tickets are done', () => {
    expect(toSpaceMarker(row({ status: 'done' }))?.pin?.dimmed).toBe(true);
  });

  it('counts nothing while its tickets are not in', () => {
    const loading = toSpaceMarker(
      row({ status: 'loading', priority: null, ticketCount: 0, needFloors: 0 }),
    );

    expect(loading?.pin).toMatchObject({ count: 0, dimmed: false });
  });

  it('is not drawn without a point', () => {
    expect(toSpaceMarker(row({ lngLat: null }))).toBeNull();
  });

  it('has an id no ticket uuid can share, read back to the space', () => {
    const marker = toSpaceMarker(row());

    expect(marker?.id).not.toBe('s1');
    expect(spaceIdOfMarker(marker?.id ?? '')).toBe('s1');
    expect(spaceIdOfMarker('s1')).toBeNull();
  });
});

describe('pinnedTickets', () => {
  const t = (uuid: string, buildingMapUuid: string | null) => ({
    uuid,
    buildingMapUuid,
  });

  it('drops a ticket whose space has its own pin, keeps the rest', () => {
    const rows = [t('a', null), t('b', 's1'), t('c', 's2')];

    expect(pinnedTickets(rows, new Set(['s1'])).map((r) => r.uuid)).toEqual([
      'a',
      'c',
    ]);
  });
});

describe('spacesInView', () => {
  const view = { west: 121.4, south: 23.6, east: 121.5, north: 23.7, zoom: 14 };

  it('lists the spaces whose pin is inside the view', () => {
    const inside = row({ id: 'in', lngLat: [121.425, 23.668] });
    const outside = row({ id: 'out', lngLat: [121.6, 23.668] });
    expect(spacesInView([inside, outside], view).map((s) => s.id)).toEqual([
      'in',
    ]);
  });

  it('leaves out a space without a point, and lists none before the map has a view', () => {
    expect(spacesInView([row({ lngLat: null })], view)).toEqual([]);
    expect(spacesInView([row()], null)).toEqual([]);
  });
});
