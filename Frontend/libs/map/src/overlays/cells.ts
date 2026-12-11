// SPDX-License-Identifier: GPL-3.0-only
import { PolygonLayer, TextLayer } from '@deck.gl/layers';
import { rgba, type OverlayStyle } from './style.ts';

type LngLat = [number, number];

/** A guest's cell: the tickets are somewhere in this hexagon, and where in it is not told. */
export interface CellItem {
  id: string;
  /** The middle of the hexagon, where its label stands. */
  position: LngLat;
  /** The hexagon's corners. */
  ring: LngLat[];
  /** How many tickets it holds. */
  count: number;
  /** It holds an urgent ticket. */
  urgent?: boolean;
  selected?: boolean;
}

/** A cell's words, as they fit on the screen at the view they were measured at. */
export interface CellLabel {
  item: CellItem;
  text: string;
  size: number;
  /** How far below the middle of the cell it stands, in pixels. */
  offsetY: number;
}

/** The label layer's id, which is cloned with the words that fit (`withPlacedLabels`). */
export const CELL_LABELS_ID = 'overlay-cell-labels';

/** The hexagons. */
export function cellLayers(items: CellItem[], style: OverlayStyle) {
  const c = style.cell;
  return [
    new PolygonLayer<CellItem>({
      id: 'overlay-cells',
      data: items,
      getPolygon: (i) => i.ring,
      stroked: true,
      filled: true,
      pickable: true,
      lineWidthUnits: 'pixels',
      getFillColor: (i) =>
        rgba(
          i.urgent ? c.urgentFill : c.fill,
          i.selected ? c.selectedFillAlpha : c.fillAlpha,
        ),
      getLineColor: (i) => rgba(i.urgent ? c.urgentEdge : c.edge),
      getLineWidth: (i) => (i.selected ? c.selectedEdgeWidth : c.edgeWidth),
    }),
  ];
}

/** The cells' words: none until they are measured (`withPlacedLabels`). */
export function cellLabelLayers(
  style: OverlayStyle,
  fontFamily = style.font.family,
) {
  const { label } = style.cell;
  return [
    new TextLayer<CellLabel>({
      id: CELL_LABELS_ID,
      data: [],
      pickable: true,
      getPosition: (l) => l.item.position,
      getText: (l) => l.text,
      getSize: (l) => l.size,
      getPixelOffset: (l) => [0, l.offsetY],
      getColor: rgba(label.color),
      fontFamily,
      fontWeight: label.weight,
      characterSet: 'auto',
      background: true,
      backgroundPadding: [label.paddingX, label.paddingY],
      backgroundBorderRadius: label.radius,
      getBackgroundColor: rgba(label.background, label.backgroundAlpha),
    }),
  ];
}
