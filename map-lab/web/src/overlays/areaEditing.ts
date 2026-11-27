import { DrawPolygonMode, EditableGeoJsonLayer, getPickedEditHandle, ModifyMode } from "@deck.gl-community/editable-layers";
import { ScatterplotLayer, TextLayer } from "@deck.gl/layers";
import { addCorner, closeRing, crossesItself, midpoints } from "./geometry.ts";
import { rgba, type OverlayStyle } from "./style.ts";

type LngLat = [number, number];

/** How close (pixels) a click must be to the first corner to close the outline. */
const CLOSE_PIXELS = 12;

/**
 * `DrawPolygonMode` that refuses what would make the outline cross itself: a corner that crosses an earlier edge is not added,
 * and the outline is not finished (click on the first corner, double-click, Enter) while its closing edge crosses another.
 */
export class DrawAreaMode extends DrawPolygonMode {
  handleClick(event: any, props: any) {
    const seq = this.getClickSequence() as LngLat[];
    const handle = getPickedEditHandle(event.picks);
    const index = handle?.properties?.positionIndexes?.[0];
    const viewport = props.modeConfig?.viewport;
    const near = seq.length > 2 && viewport && Math.hypot(...(viewport.project(seq[0]).map((v: number, i: number) => v - event.screenCoords[i]) as [number, number])) < CLOSE_PIXELS;
    const closing = seq.length > 2 && (index === 0 || index === seq.length - 1 || near);
    if (closing ? crossesItself(seq, true) : crossesItself([...seq, event.mapCoords], false)) return;
    super.handleClick(event, props);
  }
  handleDoubleClick(event: any, props: any) {
    if (crossesItself(this.getClickSequence() as LngLat[], true)) return;
    super.handleDoubleClick(event, props);
  }
  handleKeyUp(event: any, props: any) {
    if (event.key === "Enter" && crossesItself(this.getClickSequence() as LngLat[], true)) return;
    super.handleKeyUp(event, props);
  }
}

/** `ModifyMode` without its hover handle between corners: the 「+」 handles are always shown and are drawn below. */
export class ModifyAreaMode extends ModifyMode {
  getGuides(props: any) {
    const guides = super.getGuides(props);
    return { ...guides, features: guides.features.filter((f: any) => f.properties.editHandleType !== "intermediate") };
  }
}

export interface AreaEditOptions {
  style: OverlayStyle;
  /** `draw`: click corners; `edit`: the corners of `ring` can be dragged, removed (click) or added (the 「+」 between two). */
  mode: "draw" | "edit";
  /** The picked area's outline, closed. */
  ring: LngLat[];
  /** The outline being edited crosses itself. */
  invalid: boolean;
  onDrawn(ring: LngLat[]): void;
  /** A corner moved (`final` false while the pointer is down), or was removed. */
  onReshape(ring: LngLat[], final: boolean): void;
  onCancel(): void;
}

/** The layers for drawing a new area or editing the picked one: the corners (the app's `rescue-map-canvas` look), the tentative outline while drawing, and the 「+」 handles. */
export function areaEditLayers({ style, mode, ring, invalid, onDrawn, onReshape, onCancel }: AreaEditOptions) {
  const e = style.areaEdit;
  const stroke = invalid ? e.invalid : e.stroke;
  const tentativeInvalid = (f: any) => {
    const polygon = f.geometry.type === "Polygon";
    return crossesItself(polygon ? f.geometry.coordinates[0] : f.geometry.coordinates, polygon);
  };
  const data = { type: "FeatureCollection" as const, features: mode === "edit" && ring.length ? [{ type: "Feature" as const, properties: {}, geometry: { type: "Polygon" as const, coordinates: [ring] } }] : [] };
  const layers: unknown[] = [
    new EditableGeoJsonLayer({
      id: "overlay-area-edit",
      data,
      mode: mode === "draw" ? DrawAreaMode : ModifyAreaMode,
      selectedFeatureIndexes: mode === "edit" ? [0] : [],
      onEdit: ({ updatedData, editType }: any) => {
        const next = updatedData.features[updatedData.features.length - 1]?.geometry.coordinates[0] as LngLat[] | undefined;
        if (editType === "addFeature" && next) onDrawn(closeRing(next));
        else if (editType === "cancelFeature") onCancel();
        else if (mode === "edit" && next) {
          if (editType === "movePosition") onReshape(next, false);
          else if (editType === "finishMovePosition") onReshape(next, true);
          else if (editType === "removePosition" && !crossesItself(next)) onReshape(next, true);
        }
      },
      // The area itself is drawn by the area component; only the handles and the tentative outline are drawn here.
      getFillColor: [0, 0, 0, 0],
      getLineColor: [0, 0, 0, 0],
      _subLayerProps: { geojson: { pickable: false } },
      getTentativeLineColor: (f: any) => rgba(tentativeInvalid(f) ? e.invalid : e.stroke),
      getTentativeFillColor: (f: any) => rgba(tentativeInvalid(f) ? e.invalid : e.stroke, e.fillAlpha),
      getTentativeLineWidth: e.width,
      editHandlePointRadiusUnits: "pixels",
      editHandlePointOutline: true,
      editHandlePointStrokeWidth: mode === "draw" ? e.vertex.width : e.corner.border,
      getEditHandlePointRadius: mode === "draw" ? e.vertex.radius : e.corner.size / 2 - e.corner.border / 2,
      getEditHandlePointColor: rgba(mode === "draw" ? e.vertex.fill : e.corner.fill),
      getEditHandlePointOutlineColor: rgba(stroke),
    } as never),
  ];
  if (mode === "edit" && ring.length) {
    const spots = midpoints(ring);
    layers.push(
      new ScatterplotLayer({ id: "overlay-area-midpoints", data: spots, getPosition: (d) => d.position, getRadius: e.midpoint.size / 2, radiusUnits: "pixels", stroked: true, lineWidthUnits: "pixels", getLineWidth: e.midpoint.border, getFillColor: rgba(e.midpoint.fill), getLineColor: rgba(e.midpoint.color), pickable: true }),
      new TextLayer({ id: "overlay-area-midpoint-glyphs", data: spots, getPosition: (d) => d.position, getText: () => e.midpoint.glyph, getSize: e.midpoint.glyphSize, getColor: rgba(e.midpoint.color), fontWeight: 700, fontFamily: style.font.family, getTextAnchor: "middle", getAlignmentBaseline: "center" }),
    );
  }
  return layers as never[];
}

/** The outline with a corner added at the midpoint after corner `index` (a click on that 「+」). */
export const addAtMidpoint = (ring: LngLat[], index: number) => addCorner(ring, index, midpoints(ring)[index].position);
