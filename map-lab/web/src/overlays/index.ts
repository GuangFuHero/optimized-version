import { areaLayers, type AreaItem } from "./areas.ts";
import { cellLayers, gridLayers, type CellItem } from "./cells.ts";
import { clusterLayers, type ClusterItem } from "./clusters.ts";
import { glowLayers } from "./glow.ts";
import { draftPointLayers, teardropLayers, type DraftPointItem, type TeardropItem } from "./points.ts";
import type { OverlayStyle } from "./style.ts";

export type { AreaItem, CellItem, ClusterItem, DraftPointItem, TeardropItem };
export { BASEMAPS, basemapOf, BUNDLED_STYLE, getIn, loadOverlayStyle, saveOverlayStyle, setIn, undoOverlayStyle, withBasemap, type Basemap, type OverlayStyle } from "./style.ts";

/** What the overlays draw; each part is optional. */
export interface OverlayData {
  areas?: AreaItem[];
  cells?: CellItem[];
  /** H3 cells to outline as a grid. */
  grid?: string[];
  clusters?: ClusterItem[];
  teardrops?: TeardropItem[];
  draftPoints?: DraftPointItem[];
}

/** Every overlay component's layers, bottom to top: areas, cells, the glows, the teardrops and the clusters. Storybook and map-lab both come through here. */
export function createOverlayLayers(data: OverlayData, style: OverlayStyle) {
  return [
    ...areaLayers(data.areas ?? [], style),
    ...gridLayers(data.grid ?? [], style),
    ...cellLayers(data.cells ?? [], style),
    ...glowLayers(data.teardrops ?? [], data.clusters ?? [], style),
    ...teardropLayers(data.teardrops ?? [], style),
    ...clusterLayers(data.clusters ?? [], style),
    ...draftPointLayers(data.draftPoints ?? [], style),
  ];
}
