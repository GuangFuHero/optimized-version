// SPDX-License-Identifier: GPL-3.0-only
import {
  CollisionFilterExtension,
  FillStyleExtension,
  PathStyleExtension,
} from '@deck.gl/extensions';
import { BitmapLayer, PolygonLayer, TextLayer } from '@deck.gl/layers';
import { fadeField, type Fade } from './fade.ts';
import { FadeCurveExtension } from './fade-extension.ts';

// One instance for every area's fill: deck.gl treats a new extension object as a change.
const FADE_CURVE_EXTENSION = new FadeCurveExtension();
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
}

/** A fade as a canvas: white, with the fade as its alpha, so that the layer's tint and opacity are all that is needed to draw it. */
function canvasOf(fade: Fade) {
  // The depth goes in the red channel, with the picture left opaque: a canvas is taken as having
  // its alpha multiplied into its colours, which would scale a depth kept in the alpha channel
  // away before the shader ever saw it.
  const pixels = new Uint8ClampedArray(fade.width * fade.height * 4).fill(255);
  fade.depth.forEach((d, i) => (pixels[4 * i] = d));
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [fade.width, fade.height];
  canvas
    .getContext('2d')
    ?.putImageData(new ImageData(pixels, fade.width, fade.height), 0, 0);
  return canvas;
}
/**
 * The canvas of an area's fade, made once for a ring and a fade start and end. An outline with no inside (its corners dragged onto one point) has no fill to draw:
 * that is remembered too (as null), so it is not worked out again.
 */
type FadeImage = {
  image: HTMLCanvasElement;
  bounds: [number, number, number, number];
  /** How much depth one texel covers, which sets how far the outline is softened. */
  pixel: number;
} | null;
const images = new WeakMap<[number, number][], Map<string, FadeImage>>();
function fadeImage(
  polygon: [number, number][],
  start: number,
  end: number,
): FadeImage {
  // Keyed on the ring itself, which stays the same array until the area is edited, and on the fade start and end.
  let mine = images.get(polygon);
  if (!mine) images.set(polygon, (mine = new Map()));
  const key = `${start}|${end}`;
  if (!mine.has(key)) {
    const fade = fadeField(polygon, start, end);
    mine.set(
      key,
      fade && { image: canvasOf(fade), bounds: fade.bounds, pixel: fade.pixel },
    );
  }
  return mine.get(key) ?? null;
}

/** The zone layer's own fill is only there to be picked (a click inside selects the area): the visible fill is the fade image under it. */
const PICK_ALPHA = 1 / 255;

/** The collision group of the area labels and the station words: labels that would overlap hide each other, and the higher priority stays. */
export const LABEL_COLLISION_GROUP = 'overlay-labels';
/** A danger area's label stays over the other areas' labels. */
export const HAZARD_LABEL_PRIORITY = 2;
export const AREA_LABEL_PRIORITY = 1;

/** An area has a boundary line only while it is picked; a hidden 標示區 keeps its dashed one always. The dark and satellite maps may add a thin line to every area (`area.restEdge`). */
export const showsEdge = (i: AreaItem) => !!(i.highlighted || i.hidden);

/**
 * 危險區 is drawn as stripes by a deck.gl hatch pattern; 責任區 and 標示區 as a tinted fill that fades toward the middle, with an edge. Each has its label.
 */
export function areaLayers(
  items: AreaItem[],
  style: OverlayStyle,
  fontFamily = style.font.family,
) {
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
      const { image, bounds, pixel } = faded;
      return new BitmapLayer({
        id: `overlay-zone-fade-${i.id ?? n}`,
        image,
        bounds,
        extensions: [FADE_CURVE_EXTENSION],
        fadeCurve: {
          start: z.fadeStart,
          end: z.fadeEnd,
          pixel,
          tint: (rgba(zoneColor(i)).slice(0, 3) as number[]).map(
            (c) => c / 255,
          ) as [number, number, number],
        },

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
        return rgba(zoneColor(i), i.dimmed ? z.dimmedEdgeAlpha : z.edgeAlpha);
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
      getLineColor: rgba(style.tokens.area.hazardEdge, a.hazard.edgeAlpha),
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
      fontFamily,
      fontWeight: label.weight,
      characterSet: 'auto',
      background: true,
      backgroundPadding: [label.paddingX, label.paddingY],
      backgroundBorderRadius: label.radius,
      getBackgroundColor: rgba(label.background),
      getBorderColor: (i) =>
        rgba(i.kind === 'hazard' ? style.tokens.area.hazardEdge : label.border),
      getBorderWidth: label.borderWidth,
      extensions: [new CollisionFilterExtension()],
      // Props of the collision extension, which the layer's type does not list.
      ...({
        collisionGroup: LABEL_COLLISION_GROUP,
        getCollisionPriority: (i: AreaItem) =>
          i.kind === 'hazard' ? HAZARD_LABEL_PRIORITY : AREA_LABEL_PRIORITY,
      } as object),
    }),
  ];
}
