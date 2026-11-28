import { icons, type PinItem } from "./points.ts";
import { sprite } from "./sprite.ts";
import type { OverlayStyle } from "./style.ts";
import type { ClusterItem } from "./clusters.ts";

/** A halo behind an urgent ticket's pin (and a cluster holding an urgent ticket): a soft ring of `glow.color`, `glow.size` px wide around the disc, fading out. */
function halo(radius: number, centreAboveAnchor: number, style: OverlayStyle) {
  const g = style.glow;
  const r = radius + g.size;
  const fade = `<defs><radialGradient id="h"><stop offset="${radius / r}" stop-color="${g.color}" stop-opacity="${g.strength}"/><stop offset="1" stop-color="${g.color}" stop-opacity="0"/></radialGradient></defs>`;
  // The halo is centred on the disc, which is `centreAboveAnchor` px above the point the item stands on.
  return sprite(`${fade}<circle cx="${r}" cy="${r}" r="${r}" fill="url(#h)"/>`, 2 * r, 2 * r, r, r + centreAboveAnchor);
}

/** How strong the glow is at `phase` (0 to 1 around a pulse): steady at 1 unless `glow.pulse` is on, then between `glow.minOpacity` and 1. */
export function glowOpacity(style: OverlayStyle, phase: number) {
  const g = style.glow;
  return g.pulse ? g.minOpacity + (1 - g.minOpacity) * (0.5 + 0.5 * Math.cos(2 * Math.PI * phase)) : 1;
}

/** The glows, drawn under the pins and clusters they belong to, in one layer that is not pickable. */
export function glowLayer(pins: PinItem[], clusters: ClusterItem[], style: OverlayStyle) {
  const { pin, cluster, glow } = style;
  const pinGlows = pins.filter((p) => p.kind === "ticket-urgent").map((p) => ({ position: p.position, radius: pin.size / 2, above: pin.anchorY - pin.size / 2 }));
  const clusterGlows = glow.clusters
    ? clusters
        .filter((c) => c.urgent)
        .map((c) => {
          const size = c.count < 10 ? "small" : c.count < 100 ? "medium" : "large";
          return { position: c.position, radius: (c.tone === "solid" ? cluster.solid.sizes[size] : cluster.sizes[size].diameter) / 2, above: 0 };
        })
    : [];
  return icons("overlay-glow", [...pinGlows, ...clusterGlows], (g) => halo(g.radius, g.above, style), false);
}

/**
 * `layers` with the glow layer's opacity set for `phase`. Only that layer is cloned (its data and sprites are reused), so a pulse changes one
 * number a frame; with the pulse off the same array comes back and nothing changes.
 */
export function withGlowPhase<L extends { id: string; clone(props: { opacity: number }): L }>(layers: L[], style: OverlayStyle, phase: number): L[] {
  if (!style.glow.pulse) return layers;
  const opacity = glowOpacity(style, phase);
  return layers.map((l) => (l.id === "overlay-glow" ? l.clone({ opacity }) : l));
}
