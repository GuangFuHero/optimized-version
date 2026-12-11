// SPDX-License-Identifier: GPL-3.0-only
import { glowLevel, isTicket, type GlowLevel } from './h3.ts';
import { clusterDiameter } from './clusters.ts';
import { separateClusters } from './separate.ts';
import { BUNDLED_STYLE, type OverlayStyle } from './style.ts';
import {
  clusterTip,
  cutText,
  stationTypeWord,
  TICKET_STATUS_WORD,
  TIP_MAX_TITLES,
  type Tip,
} from './tooltip.ts';
import Supercluster from 'supercluster';
import type {
  AreaItem,
  ClusterItem,
  CellItem,
  OverlayData,
  TeardropItem,
} from './index.ts';

type LngLat = [number, number];

/** The components `VectorMap` draws from `SceneItem`s (a `cell` is a guest's: its `polygon` the hexagon, `tickets` the count); clusters are not among them, they form from the placed points. */
export type ComponentKey =
  | 'teardrop-ticket-urgent'
  | 'teardrop-ticket-in-progress'
  | 'teardrop-station'
  | 'teardrop-building'
  | 'area-hazard'
  | 'area-team'
  | 'area-mark'
  | 'area-mark-hidden'
  | 'cell'
  | 'cell-urgent';

export interface SceneItem {
  id: string;
  component: ComponentKey;
  /** [longitude, latitude]; an area's is the middle of its box. */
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
  /** An area's holes: rings inside the polygon, left empty. */
  holes?: LngLat[][];
  /** An area's lines (title, teams, note) that its label opens when clicked; none opens nothing. */
  popup?: string[];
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
 * Clusters tickets with tickets and stations with stations, so a ticket and a station at one point never share a disc. A cluster lies within 80 px of its members at every zoom.
 */
export function clusterPoints(
  items: SceneItem[],
  zoom: number,
  appearance: 'gradient' | 'solid' = 'gradient',
  guestView = false,
) {
  const clusters: ClusterItem[] = [];
  const single: SceneItem[] = [];
  for (const kind of ['ticket', 'station'] as const) {
    const members = items.filter((i) => clusterKind(i) === kind);
    const index = new Supercluster<
      { id: string; at: LngLat; glow?: GlowLevel },
      {
        glow?: GlowLevel;
        bounds: [number, number, number, number];
        firstId: string;
      }
    >({
      radius: 80,
      extent: 512,
      // Past the deepest zoom a map shows, so that points on one spot are never split apart.
      maxZoom: 24,
      minPoints: 2,
      map: (p) => ({
        glow: p.glow,
        bounds: [...p.at, ...p.at],
        firstId: p.id,
      }),
      reduce: (total, p) => {
        total.glow = worse(total.glow, p.glow);
        total.bounds = [
          Math.min(total.bounds[0], p.bounds[0]),
          Math.min(total.bounds[1], p.bounds[1]),
          Math.max(total.bounds[2], p.bounds[2]),
          Math.max(total.bounds[3], p.bounds[3]),
        ];
      },
    });
    index.load(
      members.map((i) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: i.position },
        properties: { id: i.id, at: i.position, glow: glowLevel(i) },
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
        // A guest's ticket tip says only how many.
        const titles =
          guestView && kind === 'ticket'
            ? []
            : index
                .getLeaves(p.cluster_id, TIP_MAX_TITLES)
                .map((leaf) => byId.get(leaf.properties.id)?.label ?? '');
        clusters.push({
          position: feature.geometry.coordinates as LngLat,
          count,
          kind,
          solid: appearance === 'solid',
          glow: p.glow,
          tip: clusterTip(count, titles, kind),
          bounds: p.bounds,
          firstId: p.firstId,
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
export function tipFor(i: SceneItem, guestView = false): Tip {
  const title = i.label ?? '';
  // A guest's ticket says only how many there are.
  if (guestView && isTicket(i)) return { head: '1 張' };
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

/** The most of a building's name its caption shows, in pixels. */
const CAPTION_MAX_WIDTH = 140;

/** The words under a pin: a station's type, so that a phone, which has no hover, tells the kinds apart; a building's tickets (or, with none, what a tap opens) and its name. */
function captionsFor(i: SceneItem): string[] | undefined {
  const { textSize, weight } = BUNDLED_STYLE.caption;
  if (i.component === 'teardrop-station')
    return [
      cutText(
        stationTypeWord(i.stationType),
        CAPTION_MAX_WIDTH,
        textSize,
        weight,
      ),
    ];
  if (i.component !== 'teardrop-building') return undefined;
  return [
    i.tickets ? `${i.tickets} 件` : '看各樓層',
    ...(i.label ? [cutText(i.label, CAPTION_MAX_WIDTH, textSize, weight)] : []),
  ];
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
    options.guestView,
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
        tip: tipFor(i, options.guestView),
        kind: i.component.slice(9) as TeardropItem['kind'],
        stationType: i.stationType,
        taskType: i.taskType,
        glow: glowLevel(i),
        count: i.tickets,
        captions: captionsFor(i),
        selected: picked(i),
        dimmed: i.dimmed,
      }),
    ),
    cells: items
      .filter((i) => i.component === 'cell' || i.component === 'cell-urgent')
      .map(
        (i): CellItem => ({
          id: i.id,
          position: i.position,
          ring: i.polygon ?? [],
          count: i.tickets ?? 0,
          urgent: i.component === 'cell-urgent',
          selected: picked(i),
        }),
      ),
    areas: items
      .filter((i) => i.component.startsWith('area-'))
      .map(
        (i): AreaItem => ({
          id: i.id,
          polygon: i.polygon ?? [],
          holes: i.holes,
          popup: i.popup,
          kind:
            i.component === 'area-hazard'
              ? 'hazard'
              : i.component === 'area-team'
                ? 'team'
                : 'mark',
          label: i.label ?? '',
          hidden: i.component === 'area-mark-hidden',
          highlighted: picked(i),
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
