import type { OverlayData } from "./index.ts";
import { clusterDiameter } from "./clusters.ts";
import { pinReach } from "./points.ts";
import { textWidth } from "./sprite.ts";
import type { OverlayStyle } from "./style.ts";

/**
 * What a hover or a tap on a pin, a building or a cluster says, as one line: `head` (「title · status」, 「name · N 件」, or a cluster's 「N 張」) and, for a cluster or a same-cell stack,
 * the titles of its first members after it. The same text in Storybook and map-lab.
 */
export interface Tip {
  head: string;
  titles?: string[];
  /** There are more members than `titles` lists. */
  more?: boolean;
}

/** A station type's word, as the app lists it (`STATION_TYPE_OPTIONS` in the Frontend's station/type-options.ts); a type outside the list is itself, no type is 「站點」. */
const STATION_TYPE_WORD: Record<string, string> = {
  water: "加水", shelter: "避難", shower: "洗澡", toilet: "廁所", transport: "交通", medical: "醫療", supply: "物資", gas_station: "加油", charge: "充電", power: "發電", cellular: "通訊",
};
export const stationTypeWord = (type?: string | null) => (type ? (STATION_TYPE_WORD[type] ?? type) : "站點");

/** A ticket's status word (the Frontend's `formatTicketStatusLabel`). */
export const TICKET_STATUS_WORD = { "ticket-urgent": "待處理", "ticket-in-progress": "處理中" } as const;

/** The most ticket titles a cluster's tooltip lists; the rest are counted. */
export const TIP_MAX_TITLES = 8;

/** A cluster's tip: how many, and the titles of its first few members (the tickets of a same-cell stack in the guest view). */
export const clusterTip = (count: number, titles: string[]): Tip => ({ head: `${count} 張`, titles: titles.slice(0, TIP_MAX_TITLES), more: count > Math.min(titles.length, TIP_MAX_TITLES) });

/** `text` cut to fit `max` pixels, ending in 「…」 (a line is cut, never wrapped). */
export function cutText(text: string, max: number, size: number, weight = 400) {
  if (textWidth(text, size, weight) <= max) return text;
  let cut = text;
  while (cut.length > 1 && textWidth(`${cut}…`, size, weight) > max) cut = cut.slice(0, -1);
  return `${cut}…`;
}

/** The line a tip shows in `max` pixels: its head and as many whole titles as fit, then 「…」 when some are left out; a line that is still too long is cut with 「…」. */
export function tipText(tip: Tip, max: number, size: number, weight = 400) {
  const titles = tip.titles ?? [];
  if (!titles.length) return cutText(tip.head, max, size, weight);
  for (let n = titles.length; n >= 1; n--) {
    const line = `${tip.head} · ${titles.slice(0, n).join("、")}${n < titles.length || tip.more ? "…" : ""}`;
    if (textWidth(line, size, weight) <= max) return line;
  }
  return cutText(`${tip.head} · ${titles[0]}`, max, size, weight);
}

/** Which item a tooltip is for: its id (or, for a cluster, its position). */
const keyOf = (item: { id?: string; position: [number, number] }) => item.id ?? item.position.join(",");

/** The key of a picked object (an icon's datum holds its item as `item`), or null when the item has no tip. */
export const tipTargetOf = (object: unknown): string | null => {
  const item = (object as { item?: { id?: string; position: [number, number]; tip?: Tip } } | null | undefined)?.item;
  return item?.tip ? keyOf(item) : null;
};

/** The tip and position of the item `key` names in the current `data`, and how far above its point its drawing reaches in `style`; null when it is no longer there (moved away, deleted, merged into a cluster). */
export function findTip(data: OverlayData, key: string | null, style: OverlayStyle): { tip: Tip; position: [number, number]; lift: number } | null {
  if (!key) return null;
  const pin = (data.pins ?? []).find((i) => keyOf(i) === key);
  if (pin?.tip) return { tip: pin.tip, position: pin.position, lift: pin.selected ? style.pin.anchorY - style.pin.size / 2 + pinReach(pin, style) : style.pin.anchorY };
  const tear = (data.teardrops ?? []).find((i) => keyOf(i) === key);
  if (tear?.tip) return { tip: tear.tip, position: tear.position, lift: style.teardrop.anchorY };
  const card = (data.buildings ?? []).find((i) => keyOf(i) === key);
  if (card?.tip) return { tip: card.tip, position: card.position, lift: style.building.anchorY };
  const cluster = (data.clusters ?? []).find((i) => keyOf(i) === key);
  return cluster?.tip ? { tip: cluster.tip, position: cluster.position, lift: clusterDiameter(cluster, style) / 2 } : null;
}
