// SPDX-License-Identifier: GPL-3.0-only
import { icons, teardropGeometry, type TeardropItem } from './points.ts';
import { sprite } from './sprite.ts';
import type { OverlayStyle } from './style.ts';
import { clusterDiameter, type ClusterItem } from './clusters.ts';
import { GLOW_LEVELS, type GlowLevel } from './h3.ts';

/**
 * A halo behind a waiting ticket of that priority (and a cluster holding one): a soft glow of the level's token, `glow.<level>.size` px wide around the disc, fading out. Where the level has a
 * `ringWidth` (the dark and satellite maps) a crisp ring of the same colour stands `glow.ringGap` px outside the disc, with a `glow.keylineWidth` line of `glow.keylineColor` outside it; `ringOnly`
 * draws just the ring and its keyline (what a ping spreads).
 */
function halo(
  radius: number,
  centreAboveAnchor: number,
  level: GlowLevel,
  style: OverlayStyle,
  ringOnly = false,
) {
  const g = style.glow[level];
  const colour = style.tokens.glow[level];
  const inner = g.ringWidth ? radius + style.glow.ringGap : radius;
  const outer = g.ringWidth
    ? inner + g.ringWidth + style.glow.keylineWidth
    : radius;
  const r = ringOnly ? outer : outer + g.size;
  const fade = ringOnly
    ? ''
    : `<defs><radialGradient id="h"><stop offset="${outer / r}" stop-color="${colour}" stop-opacity="${g.strength}"/><stop offset="1" stop-color="${colour}" stop-opacity="0"/></radialGradient></defs><circle cx="${r}" cy="${r}" r="${r}" fill="url(#h)"/>`;
  const circle = (at: number, width: number, stroke: string) =>
    `<circle cx="${r}" cy="${r}" r="${at}" fill="none" stroke="${stroke}" stroke-width="${width}"/>`;
  const ring = g.ringWidth
    ? circle(inner + g.ringWidth / 2, g.ringWidth, colour) +
      (style.glow.keylineWidth
        ? circle(
            inner + g.ringWidth + style.glow.keylineWidth / 2,
            style.glow.keylineWidth,
            style.glow.keylineColor,
          )
        : '')
    : '';
  // The halo is centred on the disc, which is `centreAboveAnchor` px above the point the item stands on. A ping is anchored at its own centre (the layer lifts it by a pixel offset), so that
  // growing it with `sizeScale`, which scales about the anchor, keeps it centred on the disc.
  return sprite(
    fade + ring,
    2 * r,
    2 * r,
    r,
    ringOnly ? r : r + centreAboveAnchor,
  );
}

/** How strong a pulsing glow is at `phase` (0 to 1 around a pulse): between `glow.minOpacity` and 1. */
export function glowOpacity(style: OverlayStyle, phase: number) {
  return (
    style.glow.minOpacity +
    (1 - style.glow.minOpacity) * (0.5 + 0.5 * Math.cos(2 * Math.PI * phase))
  );
}

/** How far a ping has spread at `phase` (0 to 1 around a pulse): its ring grows from its own size to `glow.pingScale` times that while it fades out from `glow.pingOpacity` to nothing. */
export function pingLook(style: OverlayStyle, phase: number) {
  return {
    sizeScale: 1 + (style.glow.pingScale - 1) * phase,
    opacity: style.glow.pingOpacity * (1 - phase),
  };
}

/** Whether a level pings: `ping` is on and it has a ring to spread (`ringWidth`). */
export const pings = (style: OverlayStyle, level: GlowLevel) =>
  !!(style.glow[level].ping && style.glow[level].ringWidth);

/** The ids of the glow layer and of the ping layer of a level. */
export const glowLayerId = (level: GlowLevel) => `overlay-glow-${level}`;
export const pingLayerId = (level: GlowLevel) => `overlay-ping-${level}`;

/** The glows, drawn under the teardrops and clusters they belong to: one layer per level (so a level can pulse on its own), and for a level with `ping` a second one of just its ring that spreads. None is pickable. */
export function glowLayers(
  teardrops: TeardropItem[],
  clusters: ClusterItem[],
  style: OverlayStyle,
) {
  return GLOW_LEVELS.flatMap((level) => {
    const drops = teardrops
      .filter((t) => t.glow === level)
      .map((t) => {
        const { centre, reach } = teardropGeometry(t, style);
        return { position: t.position, radius: reach, above: centre };
      });
    const discs = style.glow.clusters
      ? clusters
          .filter((c) => c.glow === level)
          .map((c) => ({
            position: c.position,
            radius: clusterDiameter(c, style) / 2,
            above: 0,
          }))
      : [];
    const all = [...drops, ...discs];
    const layers = [
      icons(
        glowLayerId(level),
        all,
        (g) => halo(g.radius, g.above, level, style),
        false,
      ),
    ];
    if (pings(style, level))
      layers.push(
        icons(
          pingLayerId(level),
          all,
          (g) => halo(g.radius, g.above, level, style, true),
          false,
          (g) => [0, -g.above],
        ),
      );
    return layers;
  });
}

/**
 * `layers` with each pulsing level's glow layer's opacity, and each pinging level's ping layer's scale and opacity, set for `phase`. Only those layers are cloned (their data and sprites are reused),
 * so an animation changes two numbers a frame; with nothing pulsing or pinging the same array comes back and nothing changes.
 */
export function withGlowPhase<
  L extends {
    id: string;
    clone(props: { opacity: number; sizeScale?: number }): L;
  },
>(layers: L[], style: OverlayStyle, phase: number): L[] {
  const pulsing = GLOW_LEVELS.filter((level) => style.glow[level].pulse).map(
    glowLayerId,
  );
  const pinging = GLOW_LEVELS.filter((level) => pings(style, level)).map(
    pingLayerId,
  );
  if (!pulsing.length && !pinging.length) return layers;
  const pulse = { opacity: glowOpacity(style, phase) };
  const ping = pingLook(style, phase);
  return layers.map((l) =>
    pulsing.includes(l.id)
      ? l.clone(pulse)
      : pinging.includes(l.id)
        ? l.clone(ping)
        : l,
  );
}
