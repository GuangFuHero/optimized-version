// SPDX-License-Identifier: GPL-3.0-only
import type { OverlayData } from './index.ts';
import { clusterDiameter } from './clusters.ts';
import { teardropGeometry } from './points.ts';
import { charWidth, textWidth } from './sprite.ts';
import type { OverlayStyle } from './style.ts';

/**
 * What a hover or a tap on a ticket, a station, a building or a cluster says, as one line: `head` (「title · status」, 「name · N 件」, or a cluster's 「N 張」) and, for a cluster or a same-cell stack,
 * the titles of its first members after it.
 */
export interface Tip {
  head: string;
  titles?: string[];
  /** There are more members than `titles` lists. */
  more?: boolean;
}

/** A station type's word, as the app lists it; a type outside the list is itself, no type is 「站點」. */
export const STATION_TYPE_WORD: Record<string, string> = {
  water: '加水',
  shelter: '避難',
  shower: '洗澡',
  toilet: '廁所',
  transport: '交通',
  medical: '醫療',
  supply: '物資',
  gas_station: '加油',
  charge: '充電',
  power: '發電',
  cellular: '通訊',
};
export const stationTypeWord = (type?: string | null) =>
  type ? (STATION_TYPE_WORD[type.trim().toLowerCase()] ?? type) : '站點';

/** The app's word for a ticket's status. */
export const TICKET_STATUS_WORD = {
  'ticket-urgent': '待處理',
  'ticket-in-progress': '處理中',
} as const;

/** The most ticket titles a cluster's tooltip lists; the rest are counted. */
export const TIP_MAX_TITLES = 8;

/** A cluster's tip: how many (the app's units: 「N 張」 tickets, 「N 站」 stations, as in its admin lists), and the titles of its first few members (the tickets of a same-cell stack in the guest view). */
export const clusterTip = (
  count: number,
  titles: string[],
  kind: 'ticket' | 'station' = 'ticket',
): Tip => {
  // A member with no title (a guest's ticket has none) adds nothing to list.
  const named = titles.filter(Boolean);
  const head = `${count} ${kind === 'station' ? '站' : '張'}`;
  return named.length
    ? {
        head,
        titles: named.slice(0, TIP_MAX_TITLES),
        more: count > Math.min(named.length, TIP_MAX_TITLES),
      }
    : { head };
};

/** `text` cut to fit `max` pixels, ending in 「…」 (a line is cut, never wrapped). */
export function cutText(text: string, max: number, size: number, weight = 400) {
  if (textWidth(text, size, weight) <= max) return text;
  const chars = Array.from(text);
  const ellipsis = charWidth('…', size, weight);
  let width = 0;
  let kept = 0;
  while (
    kept < chars.length &&
    Math.ceil(width + charWidth(chars[kept], size, weight) + ellipsis) <= max
  )
    width += charWidth(chars[kept++], size, weight);
  return `${chars.slice(0, Math.max(kept, 1)).join('')}…`;
}

/** The line a tip shows in `max` pixels: its head and as many whole titles as fit, then 「…」 when some are left out; a line that is still too long is cut with 「…」. */
export function tipText(tip: Tip, max: number, size: number, weight = 400) {
  const titles = tip.titles ?? [];
  if (!titles.length) return cutText(tip.head, max, size, weight);
  const left = (n: number) => (n < titles.length || tip.more ? '…' : '');
  for (let n = titles.length; n >= 1; n--) {
    const line = `${tip.head} · ${titles.slice(0, n).join('、')}${left(n)}`;
    if (textWidth(line, size, weight) <= max) return line;
  }
  return cutText(`${tip.head} · ${titles[0]}${left(1)}`, max, size, weight);
}

/** Which item a tooltip is for: its id (or, for a cluster, its `tipKey` or else its position). */
const keyOf = (item: {
  id?: string;
  tipKey?: string;
  position: [number, number];
}) => item.id ?? item.tipKey ?? item.position.join(',');

/** The key of a picked object (an icon's datum holds its item as `item`), or null when the item has no tip. */
export const tipTargetOf = (object: unknown): string | null => {
  const item = (
    object as
      | { item?: { id?: string; position: [number, number]; tip?: Tip } }
      | null
      | undefined
  )?.item;
  return item?.tip ? keyOf(item) : null;
};

/** The tip and position of the item `key` names in the current `data`, and how far above and below its point its drawing reaches in `style`; null when it is no longer there (moved away, deleted, merged into a cluster). */
export function findTip(
  data: OverlayData,
  key: string | null,
  style: OverlayStyle,
): { tip: Tip; position: [number, number]; lift: number; drop: number } | null {
  if (!key) return null;
  const drop = [...(data.teardrops ?? []), ...(data.spread?.pins ?? [])].find(
    (i) => keyOf(i) === key,
  );
  if (drop?.tip) {
    const { centre, reach } = teardropGeometry(drop, style);
    return {
      tip: drop.tip,
      position: drop.position,
      lift: centre + reach,
      drop: 0,
    };
  }
  const cluster = (data.clusters ?? []).find((i) => keyOf(i) === key);
  return cluster?.tip
    ? {
        tip: cluster.tip,
        position: cluster.position,
        lift: clusterDiameter(cluster, style) / 2,
        drop: clusterDiameter(cluster, style) / 2,
      }
    : null;
}

/** The gap between the tooltip box and the item, in pixels. */
export const TIP_GAP = 6;

/** The place of a tooltip `box` for an item whose top is at (`x`, `top`) and bottom at `bottom`, in a map of `bounds` (a side of 0 is not known and not enforced): centred on `x` but inside the map's width, above the item unless that would leave the map's top, then below it. */
export function placeTooltip(
  x: number,
  top: number,
  bottom: number,
  box: { width: number; height: number },
  bounds: { width: number; height: number },
) {
  const below = bounds.height > 0 && top - TIP_GAP - box.height < 0;
  return {
    x:
      bounds.width > 0
        ? Math.max(box.width / 2, Math.min(x, bounds.width - box.width / 2))
        : x,
    y: below ? bottom : top,
    below,
  };
}
