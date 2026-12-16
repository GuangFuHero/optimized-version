// SPDX-License-Identifier: GPL-3.0-only
import { areaLayers, type AreaItem } from './areas.ts';
import { clusterLayers, type ClusterItem } from './clusters.ts';
import { glowLayers } from './glow.ts';
import { spreadLayers, teardropLayers, type TeardropItem } from './points.ts';
import type { OverlayStyle } from './style.ts';

export type { AreaItem, ClusterItem, TeardropItem };
export { BUNDLED_STYLE, withBasemap, type OverlayStyle } from './style.ts';

/** What the overlays draw; each part is optional. */
export interface OverlayData {
  areas?: AreaItem[];
  clusters?: ClusterItem[];
  teardrops?: TeardropItem[];
  /** A cluster spread out: its point, and its members as pins around it. */
  spread?: { centre: [number, number]; pins: TeardropItem[] };
}

/** Every overlay component's layers, bottom to top: areas, the glows, the teardrops, the clusters and a spread cluster's pins. The area labels and the station words use `fontFamily`, by default the style's; the station words are left out below their `stationWord.minZoom` when a `zoom` is given. */
export function createOverlayLayers(
  data: OverlayData,
  style: OverlayStyle,
  fontFamily?: string,
  zoom?: number,
) {
  return [
    ...areaLayers(data.areas ?? [], style, fontFamily),
    ...glowLayers(
      [...(data.teardrops ?? []), ...(data.spread?.pins ?? [])],
      data.clusters ?? [],
      style,
    ),
    ...teardropLayers(data.teardrops ?? [], style, fontFamily, zoom),
    ...clusterLayers(data.clusters ?? [], style),
    ...spreadLayers(data.spread, style),
  ];
}
