import { icons, teardropGeometry, type TeardropItem } from "./points.ts";
import { sprite } from "./sprite.ts";
import type { OverlayStyle } from "./style.ts";
import { clusterDiameter, type ClusterItem } from "./clusters.ts";
import { GLOW_LEVELS, type GlowLevel } from "./h3.ts";

/** A halo behind a waiting ticket of that priority (and a cluster holding one): a soft ring of the level's token, `glow.<level>.size` px wide around the disc, fading out. */
function halo(radius: number, centreAboveAnchor: number, level: GlowLevel, style: OverlayStyle) {
  const g = style.glow[level];
  const colour = style.tokens.glow[level];
  const r = radius + g.size;
  const fade = `<defs><radialGradient id="h"><stop offset="${radius / r}" stop-color="${colour}" stop-opacity="${g.strength}"/><stop offset="1" stop-color="${colour}" stop-opacity="0"/></radialGradient></defs>`;
  // The halo is centred on the disc, which is `centreAboveAnchor` px above the point the item stands on.
  return sprite(`${fade}<circle cx="${r}" cy="${r}" r="${r}" fill="url(#h)"/>`, 2 * r, 2 * r, r, r + centreAboveAnchor);
}

/** How strong a pulsing glow is at `phase` (0 to 1 around a pulse): between `glow.minOpacity` and 1. */
export function glowOpacity(style: OverlayStyle, phase: number) {
  return style.glow.minOpacity + (1 - style.glow.minOpacity) * (0.5 + 0.5 * Math.cos(2 * Math.PI * phase));
}

/** The id of the glow layer of a level. */
export const glowLayerId = (level: GlowLevel) => `overlay-glow-${level}`;

/** The glows, drawn under the teardrops and clusters they belong to: one layer per level (so a level can pulse on its own), none of them pickable. */
export function glowLayers(teardrops: TeardropItem[], clusters: ClusterItem[], style: OverlayStyle) {
  return GLOW_LEVELS.map((level) => {
    const drops = teardrops.filter((t) => t.glow === level).map((t) => {
      const { centre, reach } = teardropGeometry(t, style);
      return { position: t.position, radius: reach, above: centre };
    });
    const discs = style.glow.clusters ? clusters.filter((c) => c.glow === level).map((c) => ({ position: c.position, radius: clusterDiameter(c, style) / 2, above: 0 })) : [];
    return icons(glowLayerId(level), [...drops, ...discs], (g) => halo(g.radius, g.above, level, style), false);
  });
}

/**
 * `layers` with the opacity of each pulsing level's glow layer set for `phase`. Only those layers are cloned (their data and sprites are reused), so a pulse changes one
 * number a frame; with no level pulsing the same array comes back and nothing changes.
 */
export function withGlowPhase<L extends { id: string; clone(props: { opacity: number }): L }>(layers: L[], style: OverlayStyle, phase: number): L[] {
  const pulsing = GLOW_LEVELS.filter((level) => style.glow[level].pulse).map(glowLayerId);
  if (!pulsing.length) return layers;
  const opacity = glowOpacity(style, phase);
  return layers.map((l) => (pulsing.includes(l.id) ? l.clone({ opacity }) : l));
}
