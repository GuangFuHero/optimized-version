// SPDX-License-Identifier: GPL-3.0-only
import type { GlowLevel } from './h3.ts';
import { icons } from './points.ts';
import { escapeXml, sprite } from './sprite.ts';
import { mix, type OverlayStyle } from './style.ts';
import type { Tip } from './tooltip.ts';

export interface ClusterItem {
  position: [number, number];
  count: number;
  /** What the members are: tickets and stations never share a cluster. The disc takes its colour from the kind's token, the same as the icon's. */
  kind: 'ticket' | 'station';
  /** The admin's flat disc instead of the site's gradient one. */
  solid?: boolean;
  /** Which tooltip is this disc's, in place of its position: a guest's lone ticket's id, so a refresh that puts another ticket at the same point does not hand it the open tip. */
  tipKey?: string;
  /** The most urgent waiting ticket among the members (critical over high): the disc glows that way. */
  glow?: GlowLevel;
  /** What hovering or tapping the disc says: how many, and the titles of the first few. */
  tip?: Tip;
  /** The box around the members, [west, south, east, north]: tapping the disc zooms to it. */
  bounds?: [number, number, number, number];
  /** One of the members: tapping a guest's stack, which cannot zoom apart, opens it. */
  firstId?: string;
  /** All the members: a cluster that cannot split spreads them. */
  ids?: string[];
  /** Drawn faded: its members are spread out over it. */
  faded?: boolean;
}

/** How much of a faded disc shows. */
const FADED_ALPHA = 0.3;

/** A disc is small under 10 members, medium under 100 and large beyond. */
export const sizeOf = (count: number) =>
  count < 10 ? 'small' : count < 100 ? 'medium' : 'large';

/** A cluster disc's diameter in pixels. */
export function clusterDiameter(item: ClusterItem, style: OverlayStyle) {
  const size = sizeOf(item.count);
  return item.solid
    ? style.cluster.solid.sizes[size]
    : style.cluster.sizes[size].diameter;
}

/** Cluster discs with their count: a gradient in a white ring in three sizes, or the admin's flat one. */
export function clusterLayers(items: ClusterItem[], style: OverlayStyle) {
  const c = style.cluster;
  const spriteOf = (item: ClusterItem) => {
    const size = sizeOf(item.count);
    const solid = !!item.solid;
    const diameter = clusterDiameter(item, style);
    const textSize = solid
      ? item.count >= 100
        ? c.solid.denseTextSize
        : c.solid.textSize
      : c.sizes[size].textSize;
    const base = style.tokens.kind[item.kind];
    const fill = solid ? base : 'url(#g)';
    const textColor = style.tokens.clusterText;
    const gradient = solid
      ? ''
      : `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${mix(base, '#FFFFFF', style.tokens.clusterTint)}"/><stop offset="1" stop-color="${base}"/></linearGradient></defs>`;
    const r = diameter / 2;
    const drawn =
      gradient +
      `<circle cx="${r}" cy="${r}" r="${r - c.ringWidth / 2}" fill="${fill}" stroke="${c.ringColor}" stroke-width="${c.ringWidth}"/>` +
      `<text x="${r}" y="${r + 0.5}" text-anchor="middle" dominant-baseline="central" font-family="${escapeXml(style.font.dataFamily)}" font-size="${textSize}" font-weight="${c.weight}" fill="${textColor}">${item.count}</text>`;
    const body = item.faded
      ? `<g opacity="${FADED_ALPHA}">${drawn}</g>`
      : drawn;
    return sprite(body, diameter, diameter, r, r, {
      color: style.tokens.shadow[item.kind],
      alpha: (solid ? 0.28 : 0.2) * style.tokens.shadowStrength,
      blur: solid ? 10 : 16,
      dy: solid ? 3 : 8,
    });
  };
  return [icons('overlay-clusters', items, spriteOf)];
}
