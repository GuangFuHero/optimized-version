// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it } from 'vitest';

import { found } from './found.ts';
import { itemsToOverlayData, type SceneItem } from '../src/overlays/scene.ts';
import { BUNDLED_STYLE } from '../src/overlays/style.ts';
import { findTip, tipText } from '../src/overlays/tooltip.ts';

// Where the backend puts a guest's tickets: the centre of their cell, so tickets of one cell share a point.
const CENTRE: [number, number] = [121.41033872574867, 23.646991666980337];
const FAR: [number, number] = [121.46, 23.647];

const ticket = (
  id: string,
  component: SceneItem['component'],
  position: [number, number],
  label: string,
): SceneItem => ({ id, component, position, label });

const items: SceneItem[] = [
  ticket('a', 'teardrop-ticket-in-progress', CENTRE, '甲'),
  ticket('b', 'teardrop-ticket-in-progress', CENTRE, '乙'),
  {
    ...ticket('c', 'teardrop-ticket-urgent', CENTRE, '丙'),
    priority: 'high',
  },
  ticket('far', 'teardrop-ticket-in-progress', FAR, '遠'),
  {
    ...ticket('s', 'teardrop-station', [121.4112, 23.6475], '站'),
    stationType: 'water',
  },
];
const view = (zoom: number, list = items) =>
  itemsToOverlayData(list, { zoom, guestView: true });
const tickets = items.filter((i) => i.component !== 'teardrop-station');

describe("the guest view: tickets at their cell's centre, clustered like any others", () => {
  it('keeps the positions it is given', () => {
    const { clusters, teardrops: pins } = view(20, [items[3], items[4]]);
    expect(found(clusters)[0].position).toEqual(FAR);
    expect(found(pins).find((p) => p.id === 's')?.position).toEqual(
      items[4].position,
    );
  });

  it('keeps the tickets of one cell one cluster at every zoom, up to the deepest', () => {
    for (const zoom of [13, 16, 20, 22, 24, 26]) {
      const { clusters, teardrops: pins } = view(zoom, tickets);
      const stack = found(clusters).filter((c) => c.count >= 3);
      expect(stack, `zoom ${zoom}`).toHaveLength(1);
      expect(stack[0].count).toBe(3);
      expect(
        found(pins).filter((p) => ['a', 'b', 'c'].includes(p.id ?? '')),
      ).toEqual([]);
    }
  });

  it('glows the stack as its most urgent waiting ticket does, and says only how many in its tooltip', () => {
    const stack = found(view(16).clusters).find((c) => c.count === 3);
    expect(stack?.glow).toBe('high');
    // A lone urgent ticket glows as a bubble of one.
    const critical: SceneItem = {
      ...ticket('z', 'teardrop-ticket-urgent', FAR, '急'),
      priority: 'critical',
    };
    const alone = found(view(16, [critical]).clusters);
    expect(alone.map((c) => [c.count, c.glow])).toEqual([[1, 'critical']]);
    expect(stack?.tip).toEqual({ head: '3 張' });
    // Unnamed tickets (a guest's have no title) leave just the count.
    const unnamed = (n: number, at: [number, number]) =>
      Array.from({ length: n }, (_, i) =>
        ticket(`u${i}`, 'teardrop-ticket-in-progress', at, ''),
      );
    for (const [n, at] of [
      [1, FAR],
      [3, CENTRE],
    ] as const) {
      const tip = found(view(16, unnamed(n, at)).clusters)[0].tip;
      expect(tip).toEqual({ head: `${n} 張` });
      expect(tipText(found(tip), 400, 14, 700)).toBe(`${n} 張`);
    }
  });

  it('says only how many for a bigger stack and for a lone ticket, and still names a station', () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      ticket(`t${i}`, 'teardrop-ticket-in-progress', CENTRE, `單${i}`),
    );
    expect(found(view(22, many).clusters)[0].tip).toEqual({ head: '12 張' });
    const { clusters, teardrops: pins } = view(20, [items[3], items[4]]);
    expect(found(clusters)[0].tip).toEqual({ head: '1 張' });
    expect(found(pins).find((p) => p.id === 's')?.tip).toEqual({
      head: '站 · 加水',
    });
  });

  it('gives its stack the box of its members and one of them to open', () => {
    const stack = found(view(16).clusters).find((c) => c.count === 3);
    expect(stack?.bounds).toEqual([...CENTRE, ...CENTRE]);
    expect(['a', 'b', 'c']).toContain(stack?.firstId);
  });

  it('keeps a picked ticket inside its stack, which is not split', () => {
    const guest = itemsToOverlayData(tickets, {
      zoom: 22,
      guestView: true,
      selectedId: 'b',
    });
    expect(found(guest.clusters).map((c) => c.count)).toContain(3);
    expect(found(guest.teardrops).map((p) => p.id)).not.toContain('b');
  });

  it('lets a picked ticket leave its cluster outside the guest view', () => {
    const app = itemsToOverlayData(tickets, { zoom: 22, selectedId: 'b' });
    expect(found(app.teardrops).map((p) => p.id)).toContain('b');
  });

  it('draws a lone ticket, picked or not, as a round bubble of one and not as a pin', () => {
    for (const selectedId of [undefined, 'far']) {
      const lone = itemsToOverlayData(items, {
        zoom: 22,
        guestView: true,
        selectedId,
      });
      expect(found(lone.teardrops).map((p) => p.id)).toEqual(['s']);
      const bubble = found(lone.clusters).find((c) => c.count === 1);
      expect(bubble?.position).toEqual(FAR);
      expect(bubble?.tip).toEqual({ head: '1 張' });
      expect(bubble?.bounds).toEqual([...FAR, ...FAR]);
      expect(bubble?.firstId).toBe('far');
      // Its tooltip belongs to the ticket: a refresh that puts another one at the same point does not inherit it.
      const other = view(22, [
        ticket('far2', 'teardrop-ticket-in-progress', FAR, '他'),
      ]);
      expect(findTip(lone, 'far', BUNDLED_STYLE)).not.toBeNull();
      expect(findTip(other, 'far', BUNDLED_STYLE)).toBeNull();
    }
  });
});
