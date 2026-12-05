// SPDX-License-Identifier: GPL-3.0-only
/* eslint-disable @typescript-eslint/no-non-null-assertion */
import { FillStyleExtension, PathStyleExtension } from '@deck.gl/extensions';
import { BitmapLayer, PolygonLayer, TextLayer } from '@deck.gl/layers';
import { fadeField, type Fade } from './fade.ts';
import { ringCentre } from './geometry.ts';
import { rgba, type OverlayStyle } from './style.ts';

/** deck.gl draws a hatch at half the pixel size it is given (measured against the app's 8 px stripes), so the style's px are doubled. */
const HATCH_SCALE = 2;

export interface AreaItem {
  id?: string;
  /** Outer ring, closed or not. */
  polygon: [number, number][];
  kind: 'hazard' | 'team' | 'mark';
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

/** A fade as a canvas: white, with the fade as its alpha, so that the layer's tint and opacity are all that is needed to draw it. */
function canvasOf(fade: Fade) {
  const pixels = new Uint8ClampedArray(fade.width * fade.height * 4).fill(255);
  fade.alpha.forEach((a, i) => (pixels[4 * i + 3] = a));
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [fade.width, fade.height];
  canvas
    .getContext('2d')!
    .putImageData(new ImageData(pixels, fade.width, fade.height), 0, 0);
  return canvas;
}
/**
 * The canvas of an area's fade, made once for a ring and a fade start and end. An outline with no inside (its corners dragged onto one point) has no fill to draw:
 * that is remembered too (as null), so it is not worked out again.
 */
type FadeImage = {
  image: HTMLCanvasElement;
  bounds: [number, number, number, number];
} | null;
const images = new WeakMap<[number, number][], Map<string, FadeImage>>();
function fadeImage(
  polygon: [number, number][],
  start: number,
  end: number,
): FadeImage {
  // Keyed on the ring itself, which stays the same array until the area is edited, and on the fade start and end.
  if (!images.has(polygon)) images.set(polygon, new Map());
  const mine = images.get(polygon)!;
  const key = `${start}|${end}`;
  if (!mine.has(key)) {
    const fade = fadeField(polygon, start, end);
    mine.set(key, fade && { image: canvasOf(fade), bounds: fade.bounds });
  }
  return mine.get(key)!;
}

/** The zone layer's own fill is only there to be picked (a click inside selects the area): the visible fill is the fade image under it. */
const PICK_ALPHA = 1 / 255;

/** An area has a boundary line only while it is picked (or crosses itself, being edited); the dark and satellite maps may add a thin one that is always there (`area.restEdge`; width 0 is off). A 標示區 only an admin sees keeps its dashed one always. Fills, stripes and labels are always there. */
export const showsEdge = (i: AreaItem) =>
  !!(i.highlighted || i.hidden || i.invalid);

/**
 * 危險區 (orange and white stripes: a hatch pattern deck.gl draws in the shader, kept 16 px wide at any zoom), 責任區 and 標示區 (a tinted fill that is whole at the outline and
 * fades from `area.*.fadeStart` to nothing at `area.*.fadeEnd` of the way to the deepest point inside, and an edge), with the label of each.
 */
export function areaLayers(items: AreaItem[], style: OverlayStyle) {
  const a = style.area;
  const hazard = items.filter((i) => i.kind === 'hazard');
  const zones = items.filter((i) => i.kind !== 'hazard');
  const zoneStyle = (i: AreaItem) => (i.kind === 'team' ? a.team : a.mark);
  const zoneColor = (i: AreaItem) =>
    i.kind === 'team' ? style.tokens.area.team : style.tokens.area.mark;
  const label = a.label;
  return [
    ...zones.flatMap((i, n) => {
      const z = zoneStyle(i);
      const faded = fadeImage(i.polygon, z.fadeStart, z.fadeEnd);
      if (!faded) return [];
      const { image, bounds } = faded;
      return new BitmapLayer({
        id: `overlay-zone-fade-${i.id ?? n}`,
        image,
        bounds,
        tintColor: rgba(zoneColor(i)).slice(0, 3) as [number, number, number],
        opacity: i.hidden
          ? a.hidden.fillAlpha
          : i.dimmed
            ? z.dimmedFillAlpha
            : z.fillAlpha,
        pickable: false,
      });
    }),
    new PolygonLayer<AreaItem>({
      id: 'overlay-zones',
      data: zones,
      getPolygon: (i) => i.polygon,
      stroked: true,
      filled: true,
      lineWidthUnits: 'pixels',
      pickable: true,
      getFillColor: (i) => rgba(zoneColor(i), PICK_ALPHA),
      getLineColor: (i) => {
        const z = zoneStyle(i);
        if (!showsEdge(i)) return rgba(a.restEdge.color, a.restEdge.alpha);
        return i.invalid
          ? rgba(style.areaEdit.invalid)
          : rgba(zoneColor(i), i.dimmed ? z.dimmedEdgeAlpha : z.edgeAlpha);
      },
      getLineWidth: (i) =>
        !showsEdge(i)
          ? a.restEdge.width
          : i.highlighted
            ? zoneStyle(i).highlightedWidth
            : zoneStyle(i).edgeWidth,
      extensions: [new PathStyleExtension({ dash: true })],
      // Props of the dash extension, which the layer's type does not list; the dash is in screen pixels.
      ...({
        getDashArray: (i: AreaItem) => (i.hidden ? a.hidden.dash : [0, 0]),
        dashUnits: 'pixels',
      } as object),
    }),
    new PolygonLayer<AreaItem>({
      id: 'overlay-hazard',
      data: hazard,
      getPolygon: (i) => i.polygon,
      stroked: true,
      filled: true,
      lineWidthUnits: 'pixels',
      pickable: true,
      getFillColor: (i) =>
        rgba(
          style.tokens.area.hazardStripe,
          i.dimmed ? a.hazard.dimmedAlpha : a.hazard.fillAlpha,
        ),
      getLineColor: (i) =>
        i.invalid
          ? rgba(style.areaEdit.invalid)
          : rgba(style.tokens.area.hazardEdge, a.hazard.edgeAlpha),
      getLineWidth: (i) =>
        !showsEdge(i)
          ? 0
          : i.highlighted
            ? a.hazard.highlightedWidth
            : a.hazard.edgeWidth,
      extensions: [
        new FillStyleExtension({ pattern: true, proceduralPattern: true }),
      ],
      // Props of the pattern extension, which the layer's type does not list.
      ...({
        fillPatternMapping: {
          stripes: {
            type: 'hatch',
            angle: a.hazard.stripeAngle,
            strokeWidth: a.hazard.stripeWidth * HATCH_SCALE,
            gap: a.hazard.stripeGap * HATCH_SCALE,
          },
        },
        fillPatternSizeUnits: 'pixels',
        fillPatternMask: true,
        getFillPattern: () => 'stripes',
        getFillPatternBackgroundColor: (i: AreaItem) =>
          rgba(
            a.hazard.stripeBackground,
            i.dimmed ? a.hazard.dimmedAlpha : a.hazard.fillAlpha,
          ),
      } as object),
    }),
    new TextLayer<AreaItem>({
      id: 'overlay-area-labels',
      data: items,
      getPosition: (i) => ringCentre(i.polygon),
      getText: (i) => i.label,
      getSize: label.textSize,
      getColor: rgba(label.textColor),
      fontFamily: style.font.family,
      fontWeight: label.weight,
      characterSet: 'auto',
      background: true,
      backgroundPadding: [label.paddingX, label.paddingY],
      backgroundBorderRadius: label.radius,
      getBackgroundColor: rgba(label.background),
      getBorderColor: (i) =>
        rgba(i.kind === 'hazard' ? style.tokens.area.hazardEdge : label.border),
      getBorderWidth: label.borderWidth,
    }),
  ];
}
