// SPDX-License-Identifier: GPL-3.0-only
import { areaLayers, type AreaItem } from './areas.ts';
import { clusterLayers, type ClusterItem } from './clusters.ts';
import { glowLayers } from './glow.ts';
import { teardropLayers, type TeardropItem } from './points.ts';
import type { OverlayStyle } from './style.ts';

export type { AreaItem, ClusterItem, TeardropItem };
export { BUNDLED_STYLE, withBasemap, type OverlayStyle } from './style.ts';

/** What the overlays draw; each part is optional. */
export interface OverlayData {
  areas?: AreaItem[];
  clusters?: ClusterItem[];
  teardrops?: TeardropItem[];
}

/** Every overlay component's layers, bottom to top: areas, the glows, the teardrops and the clusters. The area labels use `fontFamily`, by default the style's. */
export function createOverlayLayers(
  data: OverlayData,
  style: OverlayStyle,
  fontFamily?: string,
) {
  return [
    ...areaLayers(data.areas ?? [], style, fontFamily),
    ...glowLayers(data.teardrops ?? [], data.clusters ?? [], style),
    ...teardropLayers(data.teardrops ?? [], style),
    ...clusterLayers(data.clusters ?? [], style),
  ];
}
