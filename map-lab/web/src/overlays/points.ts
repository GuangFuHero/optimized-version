import { IconLayer, TextLayer } from "@deck.gl/layers";
import { ellipsize, escapeXml, glyph, sprite, textWidth, type Sprite } from "./sprite.ts";
import { getIn, rgba, type OverlayStyle } from "./style.ts";

type LngLat = [number, number];

export interface PinItem {
  /** The scene item it stands for, which picking gives back. */
  id?: string;
  position: LngLat;
  label: string;
  kind: "ticket-urgent" | "ticket-in-progress" | "station";
  /** A station's type, which picks its glyph. */
  stationType?: string;
  selected?: boolean;
}
export interface BuildingItem {
  /** The scene item it stands for, which picking gives back. */
  id?: string;
  position: LngLat;
  label: string;
  /** Open tickets in the building; 0 shows 「看各樓層」. */
  tickets: number;
}
export interface TeardropItem {
  /** The scene item it stands for, which picking gives back. */
  id?: string;
  position: LngLat;
  shape: "drop" | "square" | "dot" | "station";
  /** A key of `teardrop.colors` (`priority.critical`, `stationType.shelter`, `spaceEmpty`), or a colour of its own. */
  color: string;
  stationType?: string;
  selected?: boolean;
  dimmed?: boolean;
}
export interface DraftPointItem {
  /** The scene item it stands for, which picking gives back. */
  id?: string;
  position: LngLat;
}

// The two ticket glyphs (urgent: a burst; in progress: a hammer and wrench) are drawn in the pin's 36×36 box, as in the app.
const URGENT_GLYPH = "M16.8 25V20.8L13.2 22.9L12 20.8L15.6 18.8L12 16.7L13.2 14.6L16.8 16.7V12.5H19.2V16.7L22.8 14.6L24 16.7L20.4 18.8L24 20.8L22.8 22.9L19.2 20.8V25H16.8Z";
const IN_PROGRESS_GLYPH =
  "M24.1 25L20.3 21.2L21.8 19.7L25.6 23.5L24.1 25ZM14.5 25L13 23.5L17.8 18.7L16.6 17.5L16.1 18L15.2 17.1V18.5L14.7 19L12.6 16.9L13.1 16.4H14.5L13.6 15.5L16.1 13C16.3 12.8 16.6 12.6 16.8 12.5C17.1 12.4 17.4 12.3 17.7 12.3C18 12.3 18.3 12.4 18.6 12.5C18.8 12.6 19.1 12.8 19.3 13L17.7 14.6L18.6 15.5L18.1 16L19.3 17.2L20.8 15.7C20.8 15.6 20.7 15.4 20.7 15.3C20.6 15.1 20.6 15 20.6 14.8C20.6 14.1 20.8 13.5 21.3 13C21.8 12.5 22.4 12.3 23.1 12.3C23.3 12.3 23.5 12.3 23.6 12.4C23.8 12.4 24 12.5 24.1 12.6L22.4 14.3L23.6 15.5L25.3 13.8C25.4 14 25.4 14.1 25.5 14.3C25.5 14.4 25.6 14.6 25.6 14.8C25.6 15.5 25.3 16.1 24.9 16.6C24.4 17.1 23.8 17.3 23.1 17.3C23 17.3 22.8 17.3 22.7 17.3C22.5 17.2 22.4 17.2 22.2 17.1L14.5 25Z";

/** An IconLayer drawing one sprite per item. Its data is `{ item, sprite }[]`: the components' previews in the panel (`ComponentPanel`) read the first `sprite` of a layer's data. */
export function icons<T extends { position: LngLat }>(id: string, items: T[], spriteOf: (item: T) => Sprite) {
  const drawn = items.map((item) => ({ item, sprite: spriteOf(item) }));
  return new IconLayer({
    id,
    data: drawn,
    getPosition: (d) => d.item.position,
    getIcon: ({ sprite: s }) => ({ url: s.url, width: s.width, height: s.height, anchorX: s.anchorX, anchorY: s.anchorY }),
    getSize: (d) => d.sprite.size,
    sizeUnits: "pixels",
    pickable: true,
  });
}

interface PillItem {
  position: LngLat;
  text: string;
  border: string;
  /** Pixels from the point down to the pill's top edge. */
  top: number;
}

/** Label pills: text in a rounded box on an opaque surface (a translucent one lets the imagery show through the words). */
function pills(id: string, items: PillItem[], style: OverlayStyle) {
  const { label } = style.pin;
  return new TextLayer<PillItem>({
    id,
    data: items,
    getPosition: (d) => d.position,
    getText: (d) => d.text,
    getSize: label.textSize,
    getColor: rgba(label.textColor),
    getTextAnchor: "middle",
    getAlignmentBaseline: "top",
    getPixelOffset: (d) => [0, d.top + label.paddingY],
    fontFamily: style.font.family,
    fontWeight: label.weight,
    characterSet: "auto",
    background: true,
    getBackgroundColor: rgba(label.background, label.alpha),
    getBorderColor: (d) => rgba(d.border),
    getBorderWidth: label.borderWidth,
    backgroundPadding: [label.paddingX, label.paddingY],
    backgroundBorderRadius: 999,
  });
}

const fit = (text: string, style: OverlayStyle) => {
  const { label } = style.pin;
  return ellipsize(text, label.maxWidth - 2 * label.paddingX, label.textSize, label.weight);
};

/** Round pin (a ticket's or a station's) with its label pill: the site's marker. */
export function pinLayers(items: PinItem[], style: OverlayStyle) {
  const { pin } = style;
  const half = pin.size / 2;
  const spriteOf = (item: PinItem) => {
    const tone = item.kind === "station" ? pin.station : pin.ticket;
    const inner =
      item.kind === "station"
        ? glyph(item.stationType ?? "other", 8.5, 8.5, pin.glyphSize, tone.glyph)
        : `<path d="${item.kind === "ticket-urgent" ? URGENT_GLYPH : IN_PROGRESS_GLYPH}" fill="${tone.glyph}"/>`;
    const outline = item.selected ? `<circle cx="${half}" cy="${half}" r="${half + 3.5}" fill="none" stroke="${pin.selected.outline}" stroke-width="${pin.selected.outlineWidth}"/>` : "";
    const scale = item.selected ? pin.selected.scale : 1;
    const body = `<circle cx="${half}" cy="${half}" r="${half - pin.ringWidth / 2}" fill="${tone.fill}" stroke="${pin.ringColor}" stroke-width="${pin.ringWidth}"/>${inner}${outline}`;
    return sprite(`<g opacity="${pin.alpha}" transform="translate(${half} ${half}) scale(${scale}) translate(${-half} ${-half})">${body}</g>`, pin.size, pin.size, half, pin.anchorY, style.shadow);
  };
  const labels = items.map((item) => ({ position: item.position, text: fit(item.label, style), border: item.kind === "station" ? pin.label.borderStation : pin.label.borderTicket, top: pin.size + pin.label.gap - pin.anchorY }));
  return [icons("overlay-pins", items, spriteOf), pills("overlay-pin-labels", labels, style)];
}

/** An open building's card (「N 件」 or 「看各樓層」) with its label pill: square-cornered, apart from the round pin. */
export function buildingLayers(items: BuildingItem[], style: OverlayStyle) {
  const { building: b, pin } = style;
  const cardOf = (item: BuildingItem) => {
    const counted = item.tickets > 0;
    const text = counted ? `${item.tickets} ${b.countUnit}` : b.emptyText;
    const size = counted ? b.countSize : b.textSize;
    const weight = counted ? b.countWeight : b.textWeight;
    const width = 2 * (b.borderWidth + b.paddingX) + b.glyphSize + b.gap + textWidth(text, size, weight);
    const height = 2 * (b.borderWidth + b.paddingY) + b.glyphSize;
    const half = b.borderWidth / 2;
    const body =
      `<rect x="${half}" y="${half}" width="${width - b.borderWidth}" height="${height - b.borderWidth}" rx="${b.radius}" fill="${b.background}" stroke="${b.borderColor}" stroke-width="${b.borderWidth}"/>` +
      glyph("building", b.borderWidth + b.paddingX, b.borderWidth + b.paddingY, b.glyphSize, b.textColor) +
      `<text x="${b.borderWidth + b.paddingX + b.glyphSize + b.gap}" y="${height / 2}" dominant-baseline="central" font-family="${escapeXml(style.font.family)}" font-size="${size}" font-weight="${weight}" fill="${b.textColor}">${escapeXml(text)}</text>`;
    // Where the app's icon puts the point: below a card with a count, below the whole card and pill without one.
    const anchorY = counted ? b.anchorYCounted : b.anchorYEmpty;
    return { item, anchorY, height, sprite: sprite(body, width, height, width / 2, anchorY, style.shadow) };
  };
  const cards = items.map(cardOf);
  const labels = cards.map((c) => ({ position: c.item.position, text: fit(c.item.label, style), border: pin.label.borderTicket, top: c.height + pin.label.gap - c.anchorY }));
  return [icons("overlay-buildings", cards.map((c) => ({ ...c.item, card: c })), (b) => b.card.sprite), pills("overlay-building-labels", labels, style)];
}

/** The path of the teardrop: a circle with its lower-left corner square, to be rotated -45° so the point faces down. */
const dropPath = (r: number) => `M ${-r} ${r} L ${-r} 0 A ${r} ${r} 0 0 1 ${r} 0 A ${r} ${r} 0 0 1 0 ${r} Z`;

/** Teardrop, square, dot and station pins of the admin maps, with the dimmed and selected states. */
export function teardropLayers(items: TeardropItem[], style: OverlayStyle) {
  const t = style.teardrop;
  const c = 21;
  const spriteOf = (item: TeardropItem) => {
    const ink = t.inkColor;
    const fill = (getIn(t.colors, item.color) as string | undefined) ?? item.color;
    let body: string;
    if (item.shape === "drop") {
      const r = t.drop.size / 2;
      const outline = item.selected ? `<path d="${dropPath(r + 5)}" fill="none" stroke="${t.ringColor}" stroke-width="3"/>` : "";
      const border = item.selected ? ` stroke="${ink}" stroke-width="2"` : "";
      body = `<g transform="translate(${c} ${c}) rotate(-45)">${outline}<path d="${dropPath(r)}" fill="${fill}"${border}/></g>`;
    } else if (item.shape === "dot") {
      const r = t.dot.size / 2;
      body =
        (item.selected ? `<circle cx="${c}" cy="${c}" r="${r + 4}" fill="${ink}"/>` : "") +
        `<circle cx="${c}" cy="${c}" r="${r + 2}" fill="${t.ringColor}"/><circle cx="${c}" cy="${c}" r="${r}" fill="${fill}"/>`;
    } else {
      const station = item.shape === "station";
      const { size, radius } = station ? t.station : t.square;
      const bordered = station || item.selected;
      const total = size + (station ? 4 : 0);
      const x = c - total / 2;
      const inner = station ? glyph(item.stationType ?? "other", c - 6.5, c - 6.5, 13, t.glyphColor) : glyph("building", c - 7.5, c - 7.5, 15, t.glyphColor);
      const outline = item.selected ? `<rect x="${x - 4.5}" y="${x - 4.5}" width="${total + 9}" height="${total + 9}" rx="${radius + 4.5}" fill="none" stroke="${t.ringColor}" stroke-width="3"/>` : "";
      const edge = bordered ? ` stroke="${item.selected ? ink : t.ringColor}" stroke-width="2"` : "";
      const inset = bordered ? 1 : 0;
      body = `${outline}<rect x="${x + inset}" y="${x + inset}" width="${total - 2 * inset}" height="${total - 2 * inset}" rx="${radius}" fill="${fill}"${edge}/>${inner}`;
    }
    const scale = item.selected ? t.selectedScale : 1;
    const opacity = (item.dimmed ? t.dimmedAlpha : 1) * t.alpha;
    const shadow = { color: ink, alpha: item.selected ? 0.34 : 0.3, blur: item.selected ? 12 : 6, dy: item.selected ? 6 : 3 };
    return sprite(`<g opacity="${opacity}" transform="translate(${c} ${c}) scale(${scale}) translate(${-c} ${-c})">${body}</g>`, 42, 42, c, t.anchorY, shadow);
  };
  return [icons("overlay-teardrops", items, spriteOf)];
}

/** The crosshair of a point being picked: a ring and four ticks, halo under stroke so it reads on any basemap. */
export function draftPointLayers(items: DraftPointItem[], style: OverlayStyle) {
  const d = style.draftPoint;
  const m = d.size / 2;
  const edge = 2;
  const ring = (colour: string, width: number) => `<circle cx="${m}" cy="${m}" r="${d.ringRadius}" fill="none" stroke="${colour}" stroke-width="${width}"/>`;
  const ticks = (colour: string, width: number) =>
    [[m, edge, m, m - d.ringRadius], [m, m + d.ringRadius, m, d.size - edge], [edge, m, m - d.ringRadius, m], [m + d.ringRadius, m, d.size - edge, m]]
      .map(([x1, y1, x2, y2]) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${colour}" stroke-width="${width}"/>`)
      .join("");
  const drawing = sprite(ring(d.halo, d.haloWidth) + ticks(d.halo, d.haloWidth) + ring(d.stroke, d.strokeWidth) + ticks(d.stroke, d.strokeWidth), d.size, d.size, m, m);
  return [icons("overlay-draft-point", items, () => drawing)];
}
