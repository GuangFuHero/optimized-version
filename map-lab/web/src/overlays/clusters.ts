import { icons } from "./points.ts";
import { escapeXml, sprite } from "./sprite.ts";
import type { OverlayStyle } from "./style.ts";
import type { Tip } from "./tooltip.ts";

export interface ClusterItem {
  position: [number, number];
  count: number;
  /** The site's gradient discs are `ticket` or `station` (the majority's); the admin station map's is `solid`. */
  tone: "ticket" | "station" | "solid";
  /** An urgent ticket is among the members: the disc glows. */
  urgent?: boolean;
  /** What hovering or tapping the disc says: how many, and the titles of the first few. */
  tip?: Tip;
}

/** A cluster disc's diameter in pixels. */
export function clusterDiameter(item: ClusterItem, style: OverlayStyle) {
  const size = item.count < 10 ? "small" : item.count < 100 ? "medium" : "large";
  return item.tone === "solid" ? style.cluster.solid.sizes[size] : style.cluster.sizes[size].diameter;
}

/** Cluster discs with their count: a gradient in a white ring in three sizes, or the admin's flat one. */
export function clusterLayers(items: ClusterItem[], style: OverlayStyle) {
  const c = style.cluster;
  const spriteOf = (item: ClusterItem) => {
    const size = item.count < 10 ? "small" : item.count < 100 ? "medium" : "large";
    const solid = item.tone === "solid";
    const diameter = clusterDiameter(item, style);
    const textSize = solid ? (item.count >= 100 ? c.solid.denseTextSize : c.solid.textSize) : c.sizes[size].textSize;
    const tone = item.tone === "solid" ? undefined : c[item.tone];
    const fill = tone ? "url(#g)" : c.solid.fill;
    const textColor = tone ? tone.text : c.solid.text;
    const gradient = tone ? `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${tone.from}"/><stop offset="1" stop-color="${tone.to}"/></linearGradient></defs>` : "";
    const r = diameter / 2;
    const body =
      gradient +
      `<circle cx="${r}" cy="${r}" r="${r - c.ringWidth / 2}" fill="${fill}" stroke="${c.ringColor}" stroke-width="${c.ringWidth}"/>` +
      `<text x="${r}" y="${r + 0.5}" text-anchor="middle" dominant-baseline="central" font-family="${escapeXml(style.font.dataFamily)}" font-size="${textSize}" font-weight="${c.weight}" fill="${textColor}">${item.count}</text>`;
    return sprite(body, diameter, diameter, r, r, { ...style.shadow, alpha: solid ? 0.28 : 0.2, blur: solid ? 10 : 16, dy: solid ? 3 : 8 });
  };
  return [icons("overlay-clusters", items, spriteOf)];
}
