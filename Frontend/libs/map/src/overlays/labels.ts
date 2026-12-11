// SPDX-License-Identifier: GPL-3.0-only
import type { WebMercatorViewport } from '@deck.gl/core';
import { AREA_LABELS_ID, type AreaItem } from './areas.ts';
import { captionSize } from './captions.ts';
import { CELL_LABELS_ID, type CellItem, type CellLabel } from './cells.ts';
import { clusterDiameter } from './clusters.ts';
import type { OverlayData } from './index.ts';
import { placeLabels, type ScreenBox } from './place-labels.ts';
import { teardropGeometry } from './points.ts';
import { textWidth } from './sprite.ts';
import type { OverlayStyle } from './style.ts';

/** The labels that fit on the screen: the areas' where nothing covers them, and the cells' words. */
export interface PlacedLabels {
  areas: AreaItem[];
  cells: CellLabel[];
}

type Viewport = Pick<
  WebMercatorViewport,
  'project' | 'unproject' | 'width' | 'height'
>;

/** Where a cell's words are tried, in their own heights from the middle of the cell. */
const CELL_LABEL_STEPS = [0, -1, 1, -1.5, 1.5, -2, 2];

const overlap = (a: ScreenBox, b: ScreenBox) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** The words of a cell: 「12 求助」, or only the number when they would reach over its sides, and a small number when that would too. They move up or down, inside the cell, off a pin standing in it; the number is never left out. */
function cellLabel(
  item: CellItem,
  style: OverlayStyle,
  viewport: Viewport,
  pins: ScreenBox[],
) {
  const { textSize, smallTextSize, weight, spare } = style.cell.label;
  const [x, y] = viewport.project(item.position);
  const reach =
    item.ring.reduce((sum, corner) => {
      const [cx, cy] = viewport.project(corner);
      return sum + Math.hypot(cx - x, cy - y);
    }, 0) / item.ring.length;
  // Between two sides of the hexagon.
  const across = reach * Math.sqrt(3) - spare;
  const count = String(item.count);
  const whole = `${count} 求助`;
  const fits = (words: string) => textWidth(words, textSize, weight) <= across;
  const text = fits(whole) ? whole : count;
  const size = fits(count) ? textSize : smallTextSize;
  const halfWidth = textWidth(text, size, weight) / 2;
  const boxAt = (offsetY: number): ScreenBox => ({
    left: x - halfWidth,
    right: x + halfWidth,
    top: y + offsetY - size / 2,
    bottom: y + offsetY + size / 2,
  });
  const offsetY =
    CELL_LABEL_STEPS.map((step) => step * size * 1.5).find(
      (offset) =>
        Math.abs(offset) + size / 2 <= across / 2 &&
        !pins.some((pin) => overlap(pin, boxAt(offset))),
    ) ?? 0;
  const label: CellLabel = { item, text, size, offsetY };
  return { label, box: boxAt(offsetY) };
}

/** Where every label goes at a view. A 危險區's is placed first, then the smaller areas'; an area's label keeps clear of the pins, the clusters, the cells' words, `corners` (what stands over the map) and whatever `isCovered` says floats over it, and one that fits nowhere is left out. */
export function placeMapLabels(
  data: OverlayData,
  style: OverlayStyle,
  viewport: Viewport,
  {
    corners = [],
    isCovered,
  }: { corners?: ScreenBox[]; isCovered?: (box: ScreenBox) => boolean } = {},
): PlacedLabels {
  const around = (
    position: [number, number],
    halfWidth: number,
    above: number,
    below = above,
  ): ScreenBox => {
    const [x, y] = viewport.project(position);
    return {
      left: x - halfWidth,
      right: x + halfWidth,
      top: y - above,
      bottom: y + below,
    };
  };
  const pins = [
    ...(data.teardrops ?? []).map((i) => {
      const { centre, reach } = teardropGeometry(i, style);
      const caption = captionSize(i, style);
      return around(
        i.position,
        Math.max(reach, (caption?.width ?? 0) / 2),
        centre + reach,
        caption?.bottom ?? 0,
      );
    }),
    ...(data.clusters ?? []).map((i) => {
      const radius = clusterDiameter(i, style) / 2;
      return around(i.position, radius, radius);
    }),
  ];
  const cells = (data.cells ?? []).map((i) =>
    cellLabel(i, style, viewport, pins),
  );
  const labelled = (data.areas ?? []).filter((i) => i.label);
  const l = style.area.label;
  const spots = placeLabels(
    labelled.map((i) => {
      const points = i.polygon.map((p) => viewport.project(p));
      const xs = points.map((p) => p[0]);
      const ys = points.map((p) => p[1]);
      return {
        priority: i.kind === 'hazard' ? 1 : 0,
        area: {
          left: Math.min(...xs),
          right: Math.max(...xs),
          top: Math.min(...ys),
          bottom: Math.max(...ys),
        },
        label: {
          width:
            textWidth(i.label, l.textSize, l.weight) +
            2 * (l.paddingX + l.borderWidth),
          height: l.textSize + 2 * (l.paddingY + l.borderWidth),
        },
      };
    }),
    {
      width: viewport.width,
      height: viewport.height,
      obstacles: [...pins, ...cells.map(({ box }) => box), ...corners],
      isCovered,
    },
  );
  return {
    areas: labelled.flatMap((i, n) => {
      const spot = spots[n];
      if (!('x' in spot)) return [];
      const [longitude, latitude] = viewport.unproject([spot.x, spot.y]);
      return { ...i, labelAt: [longitude, latitude] as [number, number] };
    }),
    cells: cells.map(({ label }) => label),
  };
}

/** `layers` with the label layers holding the placed labels; with none placed yet, the same array comes back. */
export function withPlacedLabels<
  L extends { id: string; clone(props: { data: unknown[] }): L },
>(layers: L[], placed: PlacedLabels | null): L[] {
  if (!placed) return layers;
  return layers.map((layer) =>
    layer.id === AREA_LABELS_ID
      ? layer.clone({ data: placed.areas })
      : layer.id === CELL_LABELS_ID
        ? layer.clone({ data: placed.cells })
        : layer,
  );
}
