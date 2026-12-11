// SPDX-License-Identifier: GPL-3.0-only
import { TextLayer } from '@deck.gl/layers';
import type { TeardropItem } from './points.ts';
import { textWidth } from './sprite.ts';
import { rgba, type OverlayStyle } from './style.ts';

export interface Caption {
  item: TeardropItem;
  text: string;
  /** Which line under the pin it is, from 0. */
  row: number;
}

const rowHeight = (style: OverlayStyle) =>
  style.caption.textSize + 2 * style.caption.paddingY;

/** How far below its point a pin's captions reach and how wide they are, in pixels; null when it has none. */
export function captionSize(item: TeardropItem, style: OverlayStyle) {
  const { captions = [] } = item;
  if (!captions.length) return null;
  const c = style.caption;
  return {
    width:
      Math.max(...captions.map((t) => textWidth(t, c.textSize, c.weight))) +
      2 * c.paddingX,
    bottom:
      c.gap +
      captions.length * rowHeight(style) +
      (captions.length - 1) * c.rowGap,
  };
}

/** The words under the pins: what a station is, and what tapping a building opens. A phone has no hover to show a tooltip with. */
export function captionLayers(
  items: TeardropItem[],
  style: OverlayStyle,
  fontFamily = style.font.family,
) {
  const c = style.caption;
  const kindOf = (item: TeardropItem) =>
    item.kind === 'station' || item.kind === 'building' ? item.kind : 'ticket';
  const fade = (item: TeardropItem) =>
    item.dimmed ? style.tokens.dimmedAlpha : 1;
  return [
    new TextLayer<Caption>({
      id: 'overlay-captions',
      data: items.flatMap((item) =>
        (item.captions ?? []).map((text, row) => ({ item, text, row })),
      ),
      pickable: true,
      getPosition: ({ item }) => item.position,
      getText: ({ text }) => text,
      getSize: c.textSize,
      getColor: ({ item }) => rgba(c.textColor, fade(item)),
      // The text stands inside its pill's padding.
      getPixelOffset: ({ row }) => [
        0,
        c.gap + c.paddingY + row * (rowHeight(style) + c.rowGap),
      ],
      getAlignmentBaseline: 'top',
      fontFamily,
      fontWeight: c.weight,
      characterSet: 'auto',
      background: true,
      backgroundPadding: [c.paddingX, c.paddingY],
      backgroundBorderRadius: c.radius,
      getBackgroundColor: ({ item }) => rgba(c.background, fade(item)),
      getBorderColor: ({ item }) =>
        rgba(style.tokens.kind[kindOf(item)], fade(item)),
      getBorderWidth: c.borderWidth,
    }),
  ];
}
