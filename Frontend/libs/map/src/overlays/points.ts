// SPDX-License-Identifier: GPL-3.0-only
import { CollisionFilterExtension } from '@deck.gl/extensions';
import { IconLayer, LineLayer, TextLayer } from '@deck.gl/layers';
import { LABEL_COLLISION_GROUP } from './areas.ts';
import { GLYPHS } from './glyphs.ts';
import type { GlowLevel } from './h3.ts';
import {
  glyph,
  PAD,
  sprite,
  textWidth,
  escapeXml,
  type Sprite,
} from './sprite.ts';
import { mix, rgba, type OverlayStyle } from './style.ts';
import { STATION_TYPE_WORD, stationTypeWord, type Tip } from './tooltip.ts';

type LngLat = [number, number];

/** A station type's icon: the type trimmed and in lower case, or the pin for a type outside the app's list. */
const stationIcon = (type = '') => {
  const key = type.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(STATION_TYPE_WORD, key)
    ? key
    : 'other';
};

/** The one icon set of the map (the admin's teardrops, on every page): a ticket's drop, a station's square with its type's icon, a building's square with the Building icon. */
export interface TeardropItem {
  /** The scene item it stands for, which picking gives back. */
  id?: string;
  position: LngLat;
  /** What hovering or tapping it says. */
  tip?: Tip;
  kind: 'ticket-urgent' | 'ticket-in-progress' | 'station' | 'building';
  /** A station's type, which picks its icon. */
  stationType?: string;
  /** A ticket's type (rescue, supply, medical or hr), which picks its icon; none draws the burst. */
  taskType?: string;
  /** The glow behind it: that of a waiting ticket with a critical or high priority. */
  glow?: GlowLevel;
  /** A building's open tickets: its count badge. */
  count?: number;
  selected?: boolean;
  dimmed?: boolean;
}
// A ticket's icon when it has no type: a burst, drawn in a 36×36 box, as in the app (the drop scales it to its size).
const BURST_GLYPH =
  'M16.8 25V20.8L13.2 22.9L12 20.8L15.6 18.8L12 16.7L13.2 14.6L16.8 16.7V12.5H19.2V16.7L22.8 14.6L24 16.7L20.4 18.8L24 20.8L22.8 22.9L19.2 20.8V25H16.8Z';

/** An IconLayer drawing one sprite per item. Its data is `{ item, sprite }[]`. */
export function icons<T extends { position: LngLat }>(
  id: string,
  items: T[],
  spriteOf: (item: T) => Sprite,
  pickable = true,
  pixelOffset?: (item: T) => [number, number],
  alpha?: (item: T) => number,
) {
  const drawn = items.map((item) => ({ item, sprite: spriteOf(item) }));
  return new IconLayer({
    id,
    data: drawn,
    getPosition: (d) => d.item.position,
    getIcon: ({ sprite: s }) => ({
      url: s.url,
      width: s.width,
      height: s.height,
      anchorX: s.anchorX,
      anchorY: s.anchorY,
    }),
    getSize: (d) => d.sprite.size,
    sizeUnits: 'pixels',
    // Loaded as plain images: deck.gl's default, an ImageBitmap, has its alpha multiplied into its colours already, and the layer multiplies it in again, which turns a soft glow black.
    loadOptions: { image: { type: 'image' } },
    ...(pixelOffset && {
      getPixelOffset: (d: { item: T }) => pixelOffset(d.item),
    }),
    ...(alpha && {
      getColor: (d: { item: T }): [number, number, number, number] => [
        255,
        255,
        255,
        Math.round(255 * alpha(d.item)),
      ],
    }),
    pickable,
  });
}

export const BOX = 42;
/** How far a count badge overlaps the top edge of its square, in pixels, when `teardrop.badge.offsetY` is 0. */
const BADGE_OVERLAP = 2;
/** The width of the line round a count badge. */
export const BADGE_STROKE = 1.5;

/** Whether a building has its count badge: `building.showCount` is on and it has open tickets. The drawing and the reach (tooltip, glow) both ask this. */
const showsBadge = (item: TeardropItem, style: OverlayStyle) =>
  item.kind === 'building' && style.building.showCount && (item.count ?? 0) > 0;
const MIDDLE = BOX / 2;

/**
 * The count badge of a building: its width and the sprite point of its middle. It is centred over the square, moved by `teardrop.badge`'s offsets, and kept inside the sprite.
 */
function badgeBox(item: TeardropItem, style: OverlayStyle, half: number) {
  const b = style.teardrop.badge;
  const w = Math.max(
    b.height,
    textWidth(String(item.count ?? 0), b.textSize, b.weight) + 8,
  );
  const within = (centre: number, extent: number) =>
    Math.min(
      Math.max(centre, (extent + BADGE_STROKE) / 2 - PAD),
      BOX + PAD - (extent + BADGE_STROKE) / 2,
    );
  return {
    w,
    x: within(MIDDLE + b.offsetX, w),
    y: within(
      MIDDLE - half - b.height / 2 + BADGE_OVERLAP + b.offsetY,
      b.height,
    ),
  };
}

/**
 * Where a teardrop's drawing is: `centre` is how many pixels above the point it stands on the middle of its body is, and `reach` how far the body (with the selection ring and the
 * badge) reaches from that middle. The glow, the tooltip and the sprite all read it.
 */
export function teardropGeometry(item: TeardropItem, style: OverlayStyle) {
  const t = style.teardrop;
  const scale = item.selected ? t.selectedScale : 1;
  if (item.kind === 'ticket-urgent' || item.kind === 'ticket-in-progress') {
    const r = t.drop.size / 2;
    // A selected drop grows about its tip, which stays on its point, so its body rises.
    return {
      centre: r * Math.SQRT2 * scale,
      reach: (item.selected ? r + 5.5 : r) * scale,
    };
  }
  const half = (item.kind === 'station' ? t.station.size : t.square.size) / 2;
  // The badge's top is how far above the square's middle (as moved by `offsetY`, positive is down); the selection ring is 6 px out.
  const badge = showsBadge(item, style)
    ? MIDDLE - badgeBox(item, style, half).y + t.badge.height / 2
    : 0;
  return {
    centre: t.anchorY - MIDDLE,
    reach: Math.max(item.selected ? half + 6 : half, badge) * scale,
  };
}

/** The sprite of one teardrop. */
function teardropSprite(item: TeardropItem, style: OverlayStyle) {
  const t = style.teardrop;
  const { kind: name } = item;
  const kind = name === 'station' || name === 'building' ? name : 'ticket';
  // Where "dimmed" means grey (the dark and satellite maps, `tokens.dimmedGrey`) a dimmed pin takes the dimmed fill and ink; on the light map it only fades.
  const grey = item.dimmed ? style.tokens.dimmedGrey : 0;
  const fill = grey
    ? mix(style.tokens.kind[kind], style.tokens.dimmedFill, grey)
    : style.tokens.kind[kind];
  const onFill = grey
    ? mix(style.tokens.onKind[kind], style.tokens.dimmedInk, grey)
    : style.tokens.onKind[kind];
  const centreY =
    t.anchorY - teardropGeometry({ ...item, selected: false }, style).centre;
  const scale = item.selected ? t.selectedScale : 1;
  // A drop grows about its tip (the anchor), a square about its middle.
  const pivot = kind === 'ticket' ? t.anchorY : centreY;
  const ring = `stroke="${t.ringColor}" stroke-width="${t.ringWidth}"`;
  const selection = (shape: string) => (item.selected ? shape : '');
  let body: string;
  if (kind === 'ticket') {
    const r = t.drop.size / 2;
    // The burst is 14 px wide at `icon.size` 14 in the default 26 px drop; it, like the type icon (`icon.size` px in that drop), grows and shrinks with the drop and follows `icon.size`.
    const k = (r / 15) * (t.icon.size / 14);
    const iconSize = (t.icon.size * t.drop.size) / 26;
    // Waiting (not yet in progress): a drop filled with the ticket colour and a light icon; in progress: a light drop outlined in the ticket colour, with the icon in it.
    const waiting = name === 'ticket-urgent' || grey > 0;
    const [dropFill, inkColour] = waiting ? [fill, onFill] : [onFill, fill];
    const edge = waiting
      ? ring
      : `stroke="${fill}" stroke-width="${t.outlineWidth}"`;
    const icon =
      `ticket-${item.taskType}` in GLYPHS
        ? glyph(
            `ticket-${item.taskType}`,
            MIDDLE - iconSize / 2,
            centreY - iconSize / 2,
            iconSize,
            inkColour,
            t.icon.lineWidth,
          )
        : `<path transform="translate(${MIDDLE} ${centreY}) scale(${k}) translate(-18 -18.75)" d="${BURST_GLYPH}" fill="${inkColour}"/>`;
    body = `<g transform="translate(${MIDDLE} ${centreY}) rotate(-45)">${selection(`<path d="${dropPath(r + 4)}" fill="none" stroke="${style.tokens.selected}" stroke-width="3"/>`)}<path d="${dropPath(r)}" fill="${dropFill}" ${edge}/></g>${icon}`;
  } else {
    const { size, radius } = kind === 'station' ? t.station : t.square;
    const x = MIDDLE - size / 2;
    const y = centreY - size / 2;
    const inner = glyph(
      kind === 'station' ? stationIcon(item.stationType) : 'building',
      MIDDLE - t.icon.size / 2,
      centreY - t.icon.size / 2,
      t.icon.size,
      onFill,
      t.icon.lineWidth,
    );
    const outline = selection(
      `<rect x="${x - 4.5}" y="${y - 4.5}" width="${size + 9}" height="${size + 9}" rx="${radius + 4.5}" fill="none" stroke="${style.tokens.selected}" stroke-width="3"/>`,
    );
    const count = item.count ?? 0;
    let badge = '';
    if (showsBadge(item, style)) {
      const b = t.badge;
      const { w, x: bx, y: by } = badgeBox(item, style, size / 2);
      badge =
        `<rect x="${bx - w / 2}" y="${by - b.height / 2}" width="${w}" height="${b.height}" rx="${b.height / 2}" fill="${b.background}" stroke="${fill}" stroke-width="${BADGE_STROKE}"/>` +
        `<text x="${bx}" y="${by}" text-anchor="middle" dominant-baseline="central" font-family="${escapeXml(style.font.dataFamily)}" font-size="${b.textSize}" font-weight="${b.weight}" fill="${b.textColor}">${count}</text>`;
    }
    body = `${outline}<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${radius}" fill="${fill}" ${ring}/>${inner}${badge}`;
  }
  const opacity = (item.dimmed ? style.tokens.dimmedAlpha : 1) * t.alpha;
  const shadow = {
    color: style.tokens.shadow[kind],
    alpha: (item.selected ? 0.34 : 0.3) * style.tokens.shadowStrength,
    blur: item.selected ? 12 : 6,
    dy: item.selected ? 6 : 3,
  };
  return sprite(
    `<g opacity="${opacity}" transform="translate(${MIDDLE} ${pivot}) scale(${scale}) translate(${-MIDDLE} ${-pivot})">${body}</g>`,
    BOX,
    BOX,
    MIDDLE,
    t.anchorY,
    shadow,
  );
}

/** The path of the teardrop: a circle with its lower-left corner square, to be rotated -45° so the point faces down. */
const dropPath = (r: number) =>
  `M ${-r} ${r} L ${-r} 0 A ${r} ${r} 0 0 1 ${r} 0 A ${r} ${r} 0 0 1 0 ${r} Z`;

/** Tickets, stations and buildings, with the dimmed and selected states. A waiting ticket is a filled drop and one in progress an outlined one, each with its type's icon (a burst when it has none), a building its count when `building.showCount` is on. */
export function teardropLayers(
  items: TeardropItem[],
  style: OverlayStyle,
  fontFamily = style.font.family,
  zoom?: number,
) {
  const w = style.stationWord;
  // The word fades with its pin (the halo is one colour for the layer, so it stays).
  const fade = (i: TeardropItem) =>
    (i.dimmed ? style.tokens.dimmedAlpha : 1) * style.teardrop.alpha;
  return [
    icons('overlay-teardrops', items, (item) => teardropSprite(item, style)),
    // A station's type in words under its pin, from `stationWord.minZoom` up (always, when no zoom is given); it gives way to any area label it overlaps.
    ...(zoom !== undefined && zoom < w.minZoom
      ? []
      : [
          new TextLayer<TeardropItem>({
            id: 'overlay-station-words',
            data: items.filter((i) => i.kind === 'station'),
            getPosition: (i) => i.position,
            getText: (i) => stationTypeWord(i.stationType),
            getSize: w.textSize,
            getColor: (i) => rgba(w.textColor, fade(i)),
            fontFamily,
            fontWeight: w.weight,
            characterSet: 'auto',
            fontSettings: { sdf: true },
            outlineWidth: w.haloWidth,
            outlineColor: rgba(w.haloColor),
            getTextAnchor: 'middle',
            getAlignmentBaseline: 'top',
            getPixelOffset: [0, w.offset],
            pickable: false,
            extensions: [new CollisionFilterExtension()],
            // Props of the collision extension, which the layer's type does not list.
            ...({
              collisionGroup: LABEL_COLLISION_GROUP,
              getCollisionPriority: 0,
            } as object),
          }),
        ]),
  ];
}

/** How long the spread pins and their legs take to move out from the cluster's point, in milliseconds. */
const SPREAD_MS = 200;

/** The pins of a spread cluster, each with a leg back to the cluster's point; both glide out from that point. The layers are there with no data when nothing is spread, so that the data arriving has something to move. */
export function spreadLayers(
  spread: { centre: LngLat; pins: TeardropItem[] } | undefined,
  style: OverlayStyle,
) {
  const centre = spread?.centre ?? [0, 0];
  const pins = spread?.pins ?? [];
  return [
    new LineLayer<TeardropItem>({
      id: 'overlay-spread-legs',
      data: pins,
      getSourcePosition: centre,
      getTargetPosition: (pin) => pin.position,
      getColor: rgba(style.tokens.dimmedInk, 0.5),
      getWidth: 1,
      widthUnits: 'pixels',
      pickable: false,
      transitions: {
        getTargetPosition: { duration: SPREAD_MS, enter: () => centre },
      },
    }),
    icons('overlay-spread', pins, (item) => teardropSprite(item, style)).clone({
      transitions: {
        getPosition: { duration: SPREAD_MS, enter: () => centre },
      },
    }),
  ];
}
