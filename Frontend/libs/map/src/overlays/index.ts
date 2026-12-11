// SPDX-License-Identifier: GPL-3.0-only
import { areaLabelLayers, areaLayers, type AreaItem } from './areas.ts';
import { captionLayers } from './captions.ts';
import { cellLabelLayers, cellLayers, type CellItem } from './cells.ts';
import { clusterLayers, type ClusterItem } from './clusters.ts';
import { glowLayers } from './glow.ts';
import { teardropLayers, type TeardropItem } from './points.ts';
import type { OverlayStyle } from './style.ts';

export type { AreaItem, CellItem, ClusterItem, TeardropItem };
export { BUNDLED_STYLE, withBasemap, type OverlayStyle } from './style.ts';

/** What the overlays draw; each part is optional. */
export interface OverlayData {
  areas?: AreaItem[];
  cells?: CellItem[];
  clusters?: ClusterItem[];
  teardrops?: TeardropItem[];
}

/** Every overlay component's layers, bottom to top: areas, a guest's cells, the labels of both, the glows, the pins' captions, the pins and the clusters. Words on the map use `fontFamily`, by default the style's. */
export function createOverlayLayers(
  data: OverlayData,
  style: OverlayStyle,
  fontFamily?: string,
) {
  return [
    ...areaLayers(data.areas ?? [], style),
    ...cellLayers(data.cells ?? [], style),
    ...areaLabelLayers(data.areas ?? [], style, fontFamily),
    ...cellLabelLayers(style, fontFamily),
    ...glowLayers(data.teardrops ?? [], data.clusters ?? [], style),
    ...captionLayers(data.teardrops ?? [], style, fontFamily),
    ...teardropLayers(data.teardrops ?? [], style),
    ...clusterLayers(data.clusters ?? [], style),
  ];
}
