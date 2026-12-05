// SPDX-License-Identifier: GPL-3.0-only
import { glowLevel, isTicket, type GlowLevel } from './h3.ts';
import { clusterDiameter } from './clusters.ts';
import { separateClusters } from './separate.ts';
import { BUNDLED_STYLE, type OverlayStyle } from './style.ts';
import {
  clusterTip,
  stationTypeWord,
  TICKET_STATUS_WORD,
  TIP_MAX_TITLES,
  type Tip,
} from './tooltip.ts';
import Supercluster from 'supercluster';
import type {
  AreaItem,
  ClusterItem,
  OverlayData,
  TeardropItem,
} from './index.ts';

type LngLat = [number, number];

/** The components a person can place; clusters are not among them, they form from the placed points. */
export const COMPONENTS = [
  {
    key: 'teardrop-ticket-urgent',
    label: 'Ticket, waiting',
    label_zh: '待處理任務單',
  },
  {
    key: 'teardrop-ticket-in-progress',
    label: 'Ticket, in progress',
    label_zh: '處理中任務單',
  },
  { key: 'teardrop-station', label: 'Station', label_zh: '站點' },
  { key: 'teardrop-building', label: 'Building (開啟空間)', label_zh: '大樓' },
  { key: 'draft-point', label: 'Draft-point crosshair', label_zh: '選點十字' },
  { key: 'area-hazard', label: '危險區 (stripes)', label_zh: '危險區' },
  { key: 'area-team', label: '責任區', label_zh: '責任區' },
  { key: 'area-mark', label: '標示區', label_zh: '標示區' },
  {
    key: 'area-mark-hidden',
    label: '標示區, hidden (dashed)',
    label_zh: '未公開標示區',
  },
  {
    key: 'cell',
    label: 'H3 cell 「N 求助」 (not on the public site)',
    label_zh: '求助格',
  },
] as const;
export type ComponentKey = (typeof COMPONENTS)[number]['key'];

export interface SceneItem {
  id: string;
  component: ComponentKey;
  /** [longitude, latitude]; an area's is the middle of its box, a cell's the cell's centre. */
  position: LngLat;
  label?: string;
  tickets?: number;
  stationType?: string;
  /** A ticket's type: rescue, supply, medical or hr. */
  taskType?: string;
  /** A ticket's priority: critical, high, medium or low. A waiting ticket glows when it is critical or high. */
  priority?: string;
  /** A finished ticket, an inactive station or a space whose tickets are all done: drawn dimmed. */
  dimmed?: boolean;
  polygon?: LngLat[];
}

/** The more urgent of two glows: critical over high over none. */
const worse = (a?: GlowLevel, b?: GlowLevel) =>
  a === 'critical' || b === 'critical' ? 'critical' : (a ?? b);

/** What a teardrop clusters with: tickets with tickets, stations with stations. A building (and anything else) never clusters. */
const clusterKind = (i: SceneItem): ClusterItem['kind'] | null =>
  isTicket(i)
    ? 'ticket'
    : i.component === 'teardrop-station'
      ? 'station'
      : null;

/**
 * A cluster index per kind, so that a ticket and a station at the very same point never share a disc (the app's marker layer, leaflet.markercluster, has one group for tickets and
 * one for stations). Within a kind: a cluster lies within 80 px (supercluster's radius, here at deck.gl's 512 px tiles) of its members, at every zoom; its colour is the kind's token,
 * the same as its icon's, or the admin's flat `solid` disc; its size is by count (under 10, under 100, more).
 */
export function clusterPoints(
  items: SceneItem[],
  zoom: number,
  appearance: 'gradient' | 'solid' = 'gradient',
) {
  const clusters: ClusterItem[] = [];
  const single: SceneItem[] = [];
  for (const kind of ['ticket', 'station'] as const) {
    const members = items.filter((i) => clusterKind(i) === kind);
    const index = new Supercluster<
      { id: string; glow?: GlowLevel },
      { glow?: GlowLevel }
    >({
      radius: 80,
      extent: 512,
      // Past the deepest zoom a map shows, so that points on one spot are never split apart.
      maxZoom: 24,
      minPoints: 2,
      map: (p) => ({ glow: p.glow }),
      reduce: (total, p) => void (total.glow = worse(total.glow, p.glow)),
    });
    index.load(
      members.map((i) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: i.position },
        properties: { id: i.id, glow: glowLevel(i) },
      })),
    );
    const byId = new Map(members.map((i) => [i.id, i]));
    // Capped at maxZoom: supercluster groups nothing at its zoom maxZoom + 1, so deeper zooms would split a stack.
    for (const feature of index.getClusters(
      [-180, -85, 180, 85],
      Math.min(Math.floor(zoom), 24),
    )) {
      const p = feature.properties;
      if ('cluster' in p) {
        const count = p.point_count;
        const titles = index
          .getLeaves(p.cluster_id, TIP_MAX_TITLES)
          .map((leaf) => byId.get(leaf.properties.id)?.label ?? '');
        clusters.push({
          position: feature.geometry.coordinates as LngLat,
          count,
          kind,
          solid: appearance === 'solid',
          glow: p.glow,
          tip: clusterTip(count, titles, kind),
        });
      } else {
        const item = byId.get(p.id);
        if (item) single.push(item);
      }
    }
  }
  return { clusters, single };
}

/** What hovering or tapping an item says, in one line: its name, and its status, station type or count. */
export function tipFor(i: SceneItem): Tip {
  const title = i.label ?? '';
  if (
    i.component === 'teardrop-ticket-urgent' ||
    i.component === 'teardrop-ticket-in-progress'
  )
    return {
      head: `${title} · ${TICKET_STATUS_WORD[i.component.slice(9) as keyof typeof TICKET_STATUS_WORD]}`,
    };
  if (i.component === 'teardrop-building')
    return { head: i.tickets ? `${title} · ${i.tickets} 件` : title };
  return {
    head:
      i.component === 'teardrop-station'
        ? `${title} · ${stationTypeWord(i.stationType)}`
        : title,
  };
}

/** What the overlay components draw for the placed items. */
export function itemsToOverlayData(
  items: SceneItem[],
  options: {
    selectedId?: string | null;
    zoom: number;
    clusterAppearance?: 'gradient' | 'solid';
    /** The tickets are a guest's: already at their cell's centre, so a stack of them is never split. */
    guestView?: boolean;
    invalidId?: string | null;
    style?: OverlayStyle;
  },
): OverlayData {
  const { selectedId, zoom } = options;
  const picked = (i: SceneItem) => i.id === selectedId;
  // The picked teardrop leaves its cluster, as in the app; in the guest view a picked ticket stays in its stack, which is never split.
  const apart = (i: SceneItem) =>
    picked(i) && !(options.guestView && isTicket(i));
  const { clusters, single } = clusterPoints(
    items.filter((i) => !apart(i)),
    zoom,
    options.clusterAppearance,
  );
  const points = [
    ...single,
    ...items.filter((i) => clusterKind(i) && apart(i)),
    ...items.filter((i) => i.component === 'teardrop-building'),
  ];
  return {
    // A ticket cluster and a station cluster that would overlap are moved apart on the screen.
    // (In the guest view the tickets stay at their cell's centre, so only a station cluster gives way.)
    clusters: separateClusters(
      clusters,
      zoom,
      (c) => clusterDiameter(c, options.style ?? BUNDLED_STYLE),
      options.guestView ? 'ticket' : undefined,
    ),
    teardrops: points.map(
      (i): TeardropItem => ({
        id: i.id,
        position: i.position,
        tip: tipFor(i),
        kind: i.component.slice(9) as TeardropItem['kind'],
        stationType: i.stationType,
        taskType: i.taskType,
        glow: glowLevel(i),
        count: i.tickets,
        selected: picked(i),
        dimmed: i.dimmed,
      }),
    ),
    areas: items
      .filter((i) => i.component.startsWith('area-'))
      .map(
        (i): AreaItem => ({
          id: i.id,
          polygon: i.polygon ?? [],
          kind:
            i.component === 'area-hazard'
              ? 'hazard'
              : i.component === 'area-team'
                ? 'team'
                : 'mark',
          label: i.label ?? '',
          hidden: i.component === 'area-mark-hidden',
          highlighted: picked(i),
          invalid: i.id === options.invalidId,
        }),
      ),
  };
}

/** The scene item behind a picked object (an icon's datum holds it as `item`, a polygon's datum is it). */
export const pickedId = (object: unknown): string | null => {
  const o = object as
    | { id?: string; item?: { id?: string } }
    | null
    | undefined;
  return o?.item?.id ?? o?.id ?? null;
};
