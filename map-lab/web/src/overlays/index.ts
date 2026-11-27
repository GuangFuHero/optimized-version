import { areaLayers, type AreaItem } from "./areas.ts";
import { cellLayers, gridLayers, type CellItem } from "./cells.ts";
import { clusterLayers, type ClusterItem } from "./clusters.ts";
import { glowLayers } from "./glow.ts";
import { buildingLayers, draftPointLayers, pinLayers, teardropLayers, type BuildingItem, type DraftPointItem, type PinItem, type TeardropItem } from "./points.ts";
import type { OverlayStyle } from "./style.ts";

export type { AreaItem, BuildingItem, CellItem, ClusterItem, DraftPointItem, PinItem, TeardropItem };
export { BUNDLED_STYLE, getIn, loadOverlayStyle, saveOverlayStyle, setIn, type OverlayStyle } from "./style.ts";

/** What the overlays draw; each part is optional. */
export interface OverlayData {
  areas?: AreaItem[];
  cells?: CellItem[];
  /** H3 cells to outline as a grid. */
  grid?: string[];
  clusters?: ClusterItem[];
  pins?: PinItem[];
  buildings?: BuildingItem[];
  teardrops?: TeardropItem[];
  draftPoints?: DraftPointItem[];
}

/** Every overlay component's layers, bottom to top: areas, cells, then the points, the glows, the pins and clusters. Storybook and map-lab both come through here. */
export function createOverlayLayers(data: OverlayData, style: OverlayStyle, options: { glowPhase?: number } = {}) {
  return [
    ...areaLayers(data.areas ?? [], style),
    ...gridLayers(data.grid ?? [], style),
    ...cellLayers(data.cells ?? [], style),
    ...teardropLayers(data.teardrops ?? [], style),
    ...buildingLayers(data.buildings ?? [], style),
    ...glowLayers(data.pins ?? [], data.clusters ?? [], style, options.glowPhase),
    ...pinLayers(data.pins ?? [], style),
    ...clusterLayers(data.clusters ?? [], style),
    ...draftPointLayers(data.draftPoints ?? [], style),
  ];
}
