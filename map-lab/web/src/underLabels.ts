import { BasemapLayer } from "@tangram.gl/basemap-layers";

type Sublayer = { constructor: { layerName?: string } };

/** `extra` placed just before the first label layer of `sublayers`, or after all of them when there is none. */
export function insertBeforeLabels<T>(sublayers: T[], extra: unknown[]): unknown[] {
  const at = sublayers.findIndex((layer) => (layer as Sublayer).constructor.layerName === "MVTLabelLayer");
  const index = at === -1 ? sublayers.length : at;
  return [...sublayers.slice(0, index), ...extra, ...sublayers.slice(index)];
}

export interface UnderLabelsProps {
  /** Layers drawn over the basemap's shapes and under its labels. */
  underLabels?: unknown[];
}

/** tangram draws its labels as sublayers of `BasemapLayer`, so a layer can only go under them by joining that list. */
export class UnderLabelsBasemapLayer extends (BasemapLayer as unknown as new (...args: unknown[]) => {
  renderLayers(): unknown[];
  props: UnderLabelsProps;
}) {
  static layerName = "UnderLabelsBasemapLayer";

  renderLayers() {
    return insertBeforeLabels(super.renderLayers(), this.props.underLabels ?? []);
  }
}
