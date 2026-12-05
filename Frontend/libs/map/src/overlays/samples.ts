// SPDX-License-Identifier: GPL-3.0-only
import { WebMercatorViewport } from '@deck.gl/core';
import type { OverlayData } from './index.ts';
import type { GlowLevel } from './h3.ts';
import { sizeOf } from './clusters.ts';
import {
  itemsToOverlayData,
  type ComponentKey,
  type SceneItem,
} from './scene.ts';
import { clusterTip, stationTypeWord } from './tooltip.ts';

/** Where the made-up samples lie, and how the stories look at them (Guangfu). */
export const SAMPLE_VIEW = {
  longitude: 121.4099,
  latitude: 23.6446,
  zoom: 16.5,
};
export const SAMPLE_SIZE = { width: 960, height: 540 };

/** Pixel offsets from the middle of the sample view, as longitude and latitude. */
export type At = (dx: number, dy: number) => [number, number];

export function sampleProjector(view = SAMPLE_VIEW, size = SAMPLE_SIZE): At {
  const viewport = new WebMercatorViewport({ ...view, ...size });
  return (dx, dy) =>
    viewport.unproject([size.width / 2 + dx, size.height / 2 + dy]) as [
      number,
      number,
    ];
}

/** A caption under a sample, naming its state; drawn by the stories only. */
export interface Caption {
  position: [number, number];
  text: string;
}
/** A sample's data, the captions under it, and the items whose tooltip the story shows all the time (their keys: an item's id, or a cluster's position joined with a comma). */
export type SampleData = OverlayData & {
  captions?: Caption[];
  tipKeys?: string[];
};

const ZOOM = SAMPLE_VIEW.zoom;
/** A caption a little below the sample's point. */
const under = (
  at: At,
  x: number,
  y: number,
  text: string,
  drop = 16,
): Caption => ({ position: at(x, y + drop), text });

/** One teardrop of a sample and what its caption says. */
interface Spec {
  id: string;
  component: ComponentKey;
  x: number;
  y: number;
  label: string;
  caption: string;
  fields?: Partial<SceneItem>;
  selected?: boolean;
  dimmed?: boolean;
}

/** The teardrops of `specs` as the app would draw them, with their selected and dimmed states and a caption each. */
function drops(at: At, specs: Spec[]): SampleData {
  const items = specs.map(
    (s): SceneItem => ({
      id: s.id,
      component: s.component,
      position: at(s.x, s.y),
      label: s.label,
      ...s.fields,
    }),
  );
  const data = itemsToOverlayData(items, { zoom: ZOOM });
  for (const t of data.teardrops ?? []) {
    const spec = specs.find((s) => s.id === t.id);
    t.selected = !!spec?.selected;
    t.dimmed = !!spec?.dimmed;
  }
  return {
    ...data,
    captions: specs.map((s) => under(at, s.x, s.y, s.caption)),
  };
}

/** Clusters of `kind` of the three sizes (and, for tickets, ones holding a critical or a high-priority ticket), each with a caption. */
function clusterRow(
  at: At,
  kind: 'ticket' | 'station',
  y: number,
  xs: number[],
  counts: number[],
  glows: GlowLevel[] = [],
): SampleData {
  const titles =
    kind === 'ticket'
      ? ['三樓需要輪椅協助', '清運淤泥', '屋頂漏水', '需要發電機']
      : ['光復國小收容所', '供水站', '醫療站', '沐浴站'];
  const clusters = counts.map((count, i) => ({
    position: at(xs[i], y),
    count,
    kind,
    glow: glows[i],
    tip: clusterTip(count, titles, kind),
  }));
  return {
    clusters,
    captions: counts.map((n, i) =>
      under(
        at,
        xs[i],
        y,
        `${kind} cluster ${sizeOf(n)} (${n})${glows[i] ? ` · ${glows[i]} glow` : ''}`,
        44,
      ),
    ),
  };
}

const merge = (...parts: SampleData[]): SampleData => ({
  teardrops: parts.flatMap((p) => p.teardrops ?? []),
  clusters: parts.flatMap((p) => p.clusters ?? []),
  captions: parts.flatMap((p) => p.captions ?? []),
  tipKeys: parts.flatMap((p) => p.tipKeys ?? []),
});

export const SAMPLES = {
  ticket: (at: At): SampleData => {
    const t = (
      id: string,
      component: Spec['component'],
      x: number,
      y: number,
      caption: string,
      extra: Partial<Spec> = {},
    ): Spec => ({
      id,
      component,
      x,
      y,
      label: '三樓需要輪椅協助',
      caption,
      ...extra,
    });
    const waiting = (
      id: string,
      x: number,
      taskType: string | undefined,
      priority: string,
      caption: string,
      extra: Partial<Spec> = {},
    ) =>
      t(id, 'teardrop-ticket-urgent', x, -210, caption, {
        fields: { taskType, priority },
        ...extra,
      });
    const going = (
      id: string,
      x: number,
      taskType: string | undefined,
      caption: string,
    ) =>
      t(id, 'teardrop-ticket-in-progress', x, -120, caption, {
        label: '清運淤泥',
        fields: { taskType, priority: 'critical' },
      });
    const states = drops(at, [
      waiting('a', -330, 'rescue', 'critical', 'waiting · rescue · critical'),
      waiting('b', -150, 'supply', 'high', 'waiting · supply · high'),
      waiting('c', 30, 'medical', 'medium', 'waiting · medical · medium'),
      waiting('d', 210, 'hr', 'low', 'waiting · hr · low'),
      waiting('e', 390, undefined, 'critical', 'waiting · no type · critical'),
      going('f', -420, 'rescue', 'in progress · rescue (no glow)'),
      going('g', -240, 'supply', 'in progress · supply'),
      going('i', -60, 'medical', 'in progress · medical'),
      going('j', 120, 'hr', 'in progress · hr'),
      going('k', 300, undefined, 'in progress · no type'),
      t('sel', 'teardrop-ticket-urgent', -330, -30, 'waiting, selected', {
        selected: true,
        fields: { taskType: 'medical', priority: 'critical' },
      }),
      t(
        'sel2',
        'teardrop-ticket-in-progress',
        -150,
        -30,
        'in progress, selected',
        { label: '清運淤泥', selected: true, fields: { taskType: 'hr' } },
      ),
      t('dim', 'teardrop-ticket-in-progress', 30, -30, 'dimmed (done)', {
        label: '清運淤泥',
        dimmed: true,
        fields: { taskType: 'supply' },
      }),
      t('h', 'teardrop-ticket-urgent', -350, 100, 'hover or tap: the tooltip', {
        fields: { taskType: 'rescue', priority: 'high' },
      }),
    ]);
    const stack = clusterRow(at, 'ticket', 70, [60], [5], ['critical']);
    stack.clusters = (stack.clusters ?? []).map((c) => ({
      ...c,
      tip: clusterTip(5, [
        '任務單 09',
        '任務單 10',
        '任務單 11',
        '任務單 12',
        '任務單 13',
      ]),
    }));
    stack.captions = [under(at, 60, 70, "a same-spot stack's tooltip", 44)];
    const clusters = clusterRow(
      at,
      'ticket',
      195,
      [-330, -110, 110, 330],
      [4, 27, 134, 27],
      ['critical', 'high'],
    );
    return {
      ...merge(states, stack, clusters),
      tipKeys: ['h', at(60, 70).join(',')],
    };
  },
  station: (at: At): SampleData => {
    const types = [
      'water',
      'shelter',
      'shower',
      'toilet',
      'transport',
      'medical',
      'supply',
      'gas_station',
      'charge',
      'power',
      'cellular',
      'other',
    ];
    const xs = [-375, -225, -75, 75, 225, 375];
    const s = (
      id: string,
      x: number,
      y: number,
      caption: string,
      stationType: string,
      extra: Partial<Spec> = {},
    ): Spec => ({
      id,
      component: 'teardrop-station',
      x,
      y,
      label: '光復國小收容所',
      caption,
      fields: { stationType },
      ...extra,
    });
    const states = drops(at, [
      ...types.map((type, i) =>
        s(
          `t${i}`,
          xs[i % 6],
          i < 6 ? -200 : -70,
          `${type} · ${stationTypeWord(type)}`,
          type,
        ),
      ),
      s('sel', -300, 60, 'selected', 'shelter', { selected: true }),
      s('dim', -100, 60, 'dimmed (not active)', 'shelter', { dimmed: true }),
      s('h', 100, 60, 'hover or tap: the tooltip', 'shelter'),
    ]);
    const clusters = clusterRow(
      at,
      'station',
      190,
      [-250, 0, 250],
      [4, 27, 134],
    );
    return { ...merge(states, clusters), tipKeys: ['h'] };
  },
  building: (at: At): SampleData => {
    const b = (
      id: string,
      x: number,
      y: number,
      caption: string,
      tickets: number,
      extra: Partial<Spec> = {},
    ): Spec => ({
      id,
      component: 'teardrop-building',
      x,
      y,
      label: '大馬路 12 號',
      caption,
      fields: { tickets },
      ...extra,
    });
    const states = drops(at, [
      b('a', -330, -90, 'building · 3 件', 3),
      b('b', -165, -90, 'building · 12 件 (wider badge)', 12),
      b('c', 0, -90, 'no open tickets: no badge', 0, { label: '社區活動中心' }),
      b('d', 165, -90, 'selected', 3, { selected: true }),
      b('e', 330, -90, 'dimmed', 3, { dimmed: true }),
      b('h', -165, 110, 'hover or tap: the tooltip', 3),
      b('f', 0, 110, '123 件 (widest badge)', 123),
    ]);
    return {
      ...states,
      captions: [
        ...(states.captions ?? []),
        under(at, 165, 110, 'a building is never in a cluster', 0),
      ],
      tipKeys: ['h'],
    };
  },
  areas: (at: At): SampleData => {
    const box = (
      x: number,
      y: number,
      w: number,
      h: number,
    ): [number, number][] => [
      at(x, y),
      at(x + w, y),
      at(x + w, y + h),
      at(x, y + h),
      at(x, y),
    ];
    return {
      areas: [
        {
          kind: 'hazard',
          label: '危險區 · 淹水',
          polygon: box(-420, -220, 260, 200),
        },
        {
          kind: 'hazard',
          label: '危險區 · 淡化',
          dimmed: true,
          polygon: box(-420, 40, 260, 170),
        },
        {
          kind: 'team',
          label: '責任區 A 組 (concave)',
          polygon: [
            at(-120, -220),
            at(140, -220),
            at(140, -140),
            at(-30, -140),
            at(-30, -20),
            at(-120, -20),
            at(-120, -220),
          ],
        },
        {
          kind: 'team',
          label: '責任區 B 組',
          highlighted: true,
          polygon: box(-120, 40, 260, 170),
        },
        {
          kind: 'mark',
          label: '標示區 · 集合點',
          polygon: box(180, -220, 240, 200),
        },
        {
          kind: 'mark',
          label: '標示區 · 未公開',
          hidden: true,
          polygon: box(180, 40, 240, 170),
        },
      ],
      captions: [
        under(at, -290, -20, '危險區 · no line', 12),
        under(at, -290, 210, '危險區 · dimmed', 12),
        under(at, 10, -20, '責任區 · no line, concave, fading', 12),
        under(at, 10, 210, '責任區 · selected (line)', 12),
        under(at, 300, -20, '標示區 · no line', 12),
        under(at, 300, 210, '標示區 · hidden (dashed)', 12),
      ],
    };
  },
};
