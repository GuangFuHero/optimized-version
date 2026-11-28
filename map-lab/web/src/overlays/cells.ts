import { TextLayer } from "@deck.gl/layers";
import { H3HexagonLayer } from "@deck.gl/geo-layers";
import { centreOf } from "./h3.ts";
import { mix, rgba, type OverlayStyle } from "./style.ts";

export interface CellItem {
  id?: string;
  /** The H3 index. */
  cell: string;
  count: number;
  /** An urgent ticket among them: red instead of orange. */
  urgent?: boolean;
  selected?: boolean;
}

/** A guest's coarse 「N 求助」 cell: the H3 hexagon tinted and edged, the count and the unit written in it. */
export function cellLayers(items: CellItem[], style: OverlayStyle) {
  const c = style.cell;
  // A cell counts requests for help, so its normal colour is the ticket token, with a darker edge of it.
  const ticket = style.tokens.kind.ticket;
  const tone = (i: CellItem) => (i.urgent ? c.urgent : { fill: ticket, edge: mix(ticket, "#000000", 0.14) });
  const centre = (i: CellItem) => centreOf(i.cell);
  const scale = (i: CellItem) => (i.selected ? c.selected.textScale : 1);
  const text = (id: string, content: (i: CellItem) => string, size: number, anchor: "end" | "start") =>
    new TextLayer<CellItem>({
      id,
      data: items,
      getPosition: centre,
      getText: content,
      getSize: (i) => size * scale(i),
      getColor: rgba(c.text.color),
      getTextAnchor: anchor,
      // The count and the unit share a baseline, the unit a size smaller.
      getAlignmentBaseline: "bottom",
      getPixelOffset: (i) => [anchor === "end" ? -2 : 2, (c.text.countSize * scale(i)) / 2.4],
      fontFamily: style.font.dataFamily,
      fontWeight: c.text.weight,
      characterSet: "auto",
    });
  return [
    new H3HexagonLayer<CellItem>({
      id: "overlay-cells",
      data: items,
      getHexagon: (i) => i.cell,
      filled: true,
      stroked: true,
      extruded: false,
      pickable: true,
      lineWidthUnits: "pixels",
      getFillColor: (i) => rgba(tone(i).fill, i.selected ? c.selected.fillAlpha : c.fillAlpha),
      getLineColor: (i) => rgba(tone(i).edge),
      getLineWidth: (i) => (i.selected ? c.selected.edgeWidth : c.edgeWidth),
    }),
    text("overlay-cell-count", (i) => String(i.count), c.text.countSize, "end"),
    text("overlay-cell-unit", () => c.text.unit, c.text.unitSize, "start"),
  ];
}

/** The grid of H3 cells over the view: outlines only (a lab aid; the app draws no grid). */
export function gridLayers(cells: string[], style: OverlayStyle) {
  const g = style.cell.grid;
  return [new H3HexagonLayer<string>({ id: "overlay-h3-grid", data: cells, getHexagon: (c) => c, filled: false, stroked: true, extruded: false, lineWidthUnits: "pixels", getLineColor: rgba(g.color, g.alpha), getLineWidth: g.width })];
}
