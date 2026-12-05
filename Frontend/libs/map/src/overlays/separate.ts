// SPDX-License-Identifier: GPL-3.0-only
import { WebMercatorViewport } from '@deck.gl/core';
import type { ClusterItem } from './clusters.ts';

/** Pixels left between two discs that were pushed apart. */
const GAP = 4;
const MAX_PASSES = 200;

/**
 * Moves cluster discs of different kinds apart on the screen where they would overlap, so that a ticket cluster and a station cluster are both visible. Done in pixels at the
 * whole zoom the clusters were made at (the discs keep their size in pixels at any zoom, and the world only grows as the zoom rises, so a pair apart at this zoom stays apart at every
 * higher one up to the next whole zoom): each overlapping pair moves half the overlap away from each other along the line between the discs (a tie goes left for tickets and right for
 * stations), over and over until nothing overlaps, since a push can bring a disc against another. A disc that overlaps nothing keeps its place exactly. Discs of the `fixed`
 * kind never move: the other kind takes the whole push (the guest view, where a ticket's disc is at its H3 cell's centre).
 */
export function separateClusters(
  clusters: ClusterItem[],
  zoom: number,
  diameterOf: (cluster: ClusterItem) => number,
  fixed?: ClusterItem['kind'],
): ClusterItem[] {
  if (
    !clusters.some((c) => c.kind === 'ticket') ||
    !clusters.some((c) => c.kind === 'station')
  )
    return clusters;
  const view = new WebMercatorViewport({
    longitude: 0,
    latitude: 0,
    zoom: 0,
    width: 1,
    height: 1,
  });
  // projectFlat gives the position in a world 512 px wide: at this zoom it is 2^zoom times as wide.
  const scale = 2 ** Math.floor(zoom);
  const spots = clusters.map(
    (c) =>
      view.projectFlat(c.position).map((v) => v * scale) as [number, number],
  );
  const radius = clusters.map((c) => diameterOf(c) / 2);
  const moved = clusters.map(() => false);
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    let any = false;
    for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        // Two discs of one kind are already apart (that is what a cluster's radius keeps); only a push can bring them together, and then they are pushed apart too.
        if (clusters[i].kind === clusters[j].kind && !moved[i] && !moved[j])
          continue;
        const [dx, dy] = [spots[j][0] - spots[i][0], spots[j][1] - spots[i][1]];
        const distance = Math.hypot(dx, dy);
        const need = radius[i] + radius[j] + GAP;
        if (distance >= need) continue;
        const [ux, uy] =
          distance > 1e-9
            ? [dx / distance, dy / distance]
            : clusters[i].kind === 'ticket'
              ? [1, 0]
              : [-1, 0];
        // Each disc that may move takes its share of the push (all of it when the other is fixed).
        const [wi, wj] = [
          clusters[i].kind === fixed ? 0 : 1,
          clusters[j].kind === fixed ? 0 : 1,
        ];
        if (wi + wj === 0) continue;
        const push = need - distance + 0.01;
        spots[i] = [
          spots[i][0] - (ux * push * wi) / (wi + wj),
          spots[i][1] - (uy * push * wi) / (wi + wj),
        ];
        spots[j] = [
          spots[j][0] + (ux * push * wj) / (wi + wj),
          spots[j][1] + (uy * push * wj) / (wi + wj),
        ];
        moved[i] ||= wi > 0;
        moved[j] ||= wj > 0;
        any = true;
      }
    }
    if (!any) break;
  }
  return clusters.map((c, i) =>
    moved[i]
      ? {
          ...c,
          position: view.unprojectFlat([
            spots[i][0] / scale,
            spots[i][1] / scale,
          ]) as [number, number],
        }
      : c,
  );
}
