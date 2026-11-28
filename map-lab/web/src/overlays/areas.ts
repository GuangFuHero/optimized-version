import { FillStyleExtension, PathStyleExtension } from "@deck.gl/extensions";
import { PolygonLayer, TextLayer } from "@deck.gl/layers";
import { ringCentre } from "./geometry.ts";
import { rgba, type OverlayStyle } from "./style.ts";

/** deck.gl draws a hatch at half the pixel size it is given (measured against the app's 8 px stripes), so the style's px are doubled. */
const HATCH_SCALE = 2;

export interface AreaItem {
  id?: string;
  /** Outer ring, closed or not. */
  polygon: [number, number][];
  kind: "hazard" | "team" | "mark";
  label: string;
  /** A 標示區 only an admin sees: dashed and fainter. */
  hidden?: boolean;
  /** The one picked in the admin list: heavier edge. */
  highlighted?: boolean;
  /** The others while one is picked: faded. */
  dimmed?: boolean;
  /** The outline crosses itself (while being edited): drawn red. */
  invalid?: boolean;
}

/** An area has a boundary line only while it is picked (or crosses itself, being edited); a 標示區 only an admin sees keeps its dashed one always. Fills, stripes and labels are always there. */
export const showsEdge = (i: AreaItem) => !!(i.highlighted || i.hidden || i.invalid);

/**
 * 危險區 (orange and white stripes: a hatch pattern deck.gl draws in the shader, kept 16 px wide at any zoom), 責任區 and 標示區 (a tinted fill and an edge), with the label of each.
 */
export function areaLayers(items: AreaItem[], style: OverlayStyle) {
  const a = style.area;
  const hazard = items.filter((i) => i.kind === "hazard");
  const zones = items.filter((i) => i.kind !== "hazard");
  const zoneStyle = (i: AreaItem) => (i.kind === "team" ? a.team : a.mark);
  const zoneColor = (i: AreaItem) => (i.kind === "team" ? style.tokens.area.team : style.tokens.area.mark);
  const label = a.label;
  return [
    new PolygonLayer<AreaItem>({
      id: "overlay-zones",
      data: zones,
      getPolygon: (i) => i.polygon,
      stroked: true,
      filled: true,
      lineWidthUnits: "pixels",
      pickable: true,
      getFillColor: (i) => {
        const z = zoneStyle(i);
        return rgba(zoneColor(i), i.hidden ? a.hidden.fillAlpha : i.dimmed ? z.dimmedFillAlpha : z.fillAlpha);
      },
      getLineColor: (i) => {
        const z = zoneStyle(i);
        return i.invalid ? rgba(style.areaEdit.invalid) : rgba(zoneColor(i), i.dimmed ? z.dimmedEdgeAlpha : z.edgeAlpha);
      },
      getLineWidth: (i) => (!showsEdge(i) ? 0 : i.highlighted ? zoneStyle(i).highlightedWidth : zoneStyle(i).edgeWidth),
      extensions: [new PathStyleExtension({ dash: true })],
      // Props of the dash extension, which the layer's type does not list; the dash is in screen pixels.
      ...({ getDashArray: (i: AreaItem) => (i.hidden ? a.hidden.dash : [0, 0]), dashUnits: "pixels" } as object),
    }),
    new PolygonLayer<AreaItem>({
      id: "overlay-hazard",
      data: hazard,
      getPolygon: (i) => i.polygon,
      stroked: true,
      filled: true,
      lineWidthUnits: "pixels",
      pickable: true,
      getFillColor: (i) => rgba(style.tokens.area.hazardStripe, i.dimmed ? a.hazard.dimmedAlpha : a.hazard.fillAlpha),
      getLineColor: (i) => (i.invalid ? rgba(style.areaEdit.invalid) : rgba(style.tokens.area.hazardEdge, a.hazard.edgeAlpha)),
      getLineWidth: (i) => (!showsEdge(i) ? 0 : i.highlighted ? a.hazard.highlightedWidth : a.hazard.edgeWidth),
      extensions: [new FillStyleExtension({ pattern: true, proceduralPattern: true })],
      // Props of the pattern extension, which the layer's type does not list.
      ...({
        fillPatternMapping: { stripes: { type: "hatch", angle: a.hazard.stripeAngle, strokeWidth: a.hazard.stripeWidth * HATCH_SCALE, gap: a.hazard.stripeGap * HATCH_SCALE } },
        fillPatternSizeUnits: "pixels",
        fillPatternMask: true,
        getFillPattern: () => "stripes",
        getFillPatternBackgroundColor: (i: AreaItem) => rgba(a.hazard.stripeBackground, i.dimmed ? a.hazard.dimmedAlpha : a.hazard.fillAlpha),
      } as object),
    }),
    new TextLayer<AreaItem>({
      id: "overlay-area-labels",
      data: items,
      getPosition: (i) => ringCentre(i.polygon),
      getText: (i) => i.label,
      getSize: label.textSize,
      getColor: rgba(label.textColor),
      fontFamily: style.font.family,
      fontWeight: label.weight,
      characterSet: "auto",
      background: true,
      backgroundPadding: [label.paddingX, label.paddingY],
      backgroundBorderRadius: label.radius,
      getBackgroundColor: rgba(label.background),
      getBorderColor: (i) => rgba(i.kind === "hazard" ? label.borderHazard : label.border),
      getBorderWidth: label.borderWidth,
    }),
  ];
}
