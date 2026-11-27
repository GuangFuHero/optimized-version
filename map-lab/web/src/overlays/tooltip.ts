/** What a hover or a tap on a pin, a building card or a cluster says: a title and a few lines under it. The same text in Storybook and map-lab. */
export interface Tip {
  title: string;
  lines: string[];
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

/** A cluster's tip: how many, and the titles of its first few members (the tickets of a same-cell stack in the guest view), the rest counted. */
export function clusterTip(count: number, titles: string[]): Tip {
  const shown = titles.slice(0, TIP_MAX_TITLES);
  return { title: `${count} 張`, lines: count > shown.length ? [...shown, `…還有 ${count - shown.length} 張`] : shown };
}

/** The tip of a picked object: an icon's datum holds its item as `item`, and the item carries its `tip`. */
export const tipOf = (object: unknown): Tip | null => (object as { item?: { tip?: Tip } } | null | undefined)?.item?.tip ?? null;
