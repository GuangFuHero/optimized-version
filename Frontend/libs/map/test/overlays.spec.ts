// SPDX-License-Identifier: GPL-3.0-only
import { CollisionFilterExtension } from '@deck.gl/extensions';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { found } from './found.ts';
import {
  AREA_LABEL_PRIORITY,
  HAZARD_LABEL_PRIORITY,
  LABEL_COLLISION_GROUP,
  showsEdge,
} from '../src/overlays/areas.ts';
import { fadeField } from '../src/overlays/fade.ts';
import { GLYPHS } from '../src/overlays/glyphs.ts';
import {
  glowOpacity,
  pingLook,
  pings,
  withGlowPhase,
} from '../src/overlays/glow.ts';
import { BADGE_STROKE, BOX, teardropGeometry } from '../src/overlays/points.ts';
import { mix, rgba, withBasemap } from '../src/overlays/style.ts';
import { BUNDLED_STYLE, createOverlayLayers } from '../src/overlays/index.ts';
import {
  PAD,
  sprite as drawSprite,
  textWidth,
} from '../src/overlays/sprite.ts';
import {
  SAMPLES,
  sampleProjector,
  type At,
  type SampleData,
} from '../src/overlays/samples.ts';
import { itemsToOverlayData } from '../src/overlays/scene.ts';
import { useGlowPhase } from '../src/overlays/useGlowPhase.ts';
import { OverlayTooltip } from '../src/overlays/Tooltip.tsx';
import {
  clusterTip,
  cutText,
  findTip,
  stationTypeWord,
  tipText,
  type Tip,
} from '../src/overlays/tooltip.ts';

// The fade is the real one, but counted.
vi.mock('../src/overlays/fade.ts', async (original) => {
  const actual = await original<typeof import('../src/overlays/fade.ts')>();
  return { ...actual, fadeField: vi.fn(actual.fadeField) };
});

// Tests run without a browser: the canvas an area's fade picture is drawn on is a stand-in that takes the pixels and shows nothing.
vi.stubGlobal('document', {
  createElement: () => ({
    getContext: () => ({ putImageData: () => undefined }),
  }),
});
vi.stubGlobal('ImageData', class {});

/** A copy of `style` with the value at a dotted path replaced, and the value at a dotted path. */
function setIn<T>(style: T, path: string, value: unknown): T {
  const [head, ...rest] = path.split('.');
  const current = style as Record<string, unknown>;
  return {
    ...current,
    [head]: rest.length ? setIn(current[head], rest.join('.'), value) : value,
  } as T;
}
const getIn = (style: unknown, path: string) =>
  path
    .split('.')
    .reduce<unknown>(
      (node, key) => (node as Record<string, unknown> | undefined)?.[key],
      style,
    );

const at = sampleProjector();
const decoded = (url: string) => decodeURIComponent(url);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Props = Record<string, any>;
const layerNamed = (layers: { id: string; props: unknown }[], id: string) =>
  found(layers.find((l) => l.id === id)).props as Props;
const spritesOf = (
  layers: { id: string; props: unknown }[],
  id: string,
): Props[] => layerNamed(layers, id).data.map((d: Props) => d.sprite);

describe('the overlay style file', () => {
  it('reads and replaces a value by its path without touching the original', () => {
    const changed = setIn(BUNDLED_STYLE, 'tooltip.titleSize', 20);
    expect(getIn(changed, 'tooltip.titleSize')).toBe(20);
    expect(getIn(BUNDLED_STYLE, 'tooltip.titleSize')).toBe(14);
    expect(changed.teardrop.anchorY).toBe(BUNDLED_STYLE.teardrop.anchorY);
  });
});
describe('the sprite cache', () => {
  it('reuses one image and anchor, and keeps another anchor of the same image apart', () => {
    const first = drawSprite('<circle r="3"/>', 10, 10, 5, 5);
    expect(drawSprite('<circle r="3"/>', 10, 10, 5, 5)).toBe(first);
    const moved = drawSprite('<circle r="3"/>', 10, 10, 5, 9);
    expect(moved.anchorY).not.toBe(first.anchorY);
  });
});
describe('every component builds layers from the style', () => {
  it.each(Object.keys(SAMPLES) as (keyof typeof SAMPLES)[])('%s', (group) => {
    const layers = createOverlayLayers(SAMPLES[group](at), BUNDLED_STYLE);
    for (const layer of layers)
      expect(layer.props.data, layer.id).toBeDefined();
    const filled = layers.filter((l) => (l.props.data as unknown[]).length > 0);
    expect(filled.length).toBeGreaterThan(0);
  });
});

describe('the controls change the built layers', () => {
  it("colour: a ticket's drop is the ticket token, a station's square the station token, a building's the building token", () => {
    for (const [sample, kind] of [
      [SAMPLES.ticket, 'ticket'],
      [SAMPLES.station, 'station'],
      [SAMPLES.building, 'building'],
    ] as const) {
      const layers = createOverlayLayers(
        sample(at),
        setIn(BUNDLED_STYLE, `tokens.kind.${kind}`, '#00FF00'),
      );
      expect(decoded(sprites(layers)[0].url), kind).toContain('#00FF00');
    }
  });
  const sprites = (layers: { id: string; props: unknown }[]) =>
    spritesOf(layers, 'overlay-teardrops');
  it('a waiting ticket is a filled drop with a light icon, one in progress a light drop outlined in the ticket colour with the icon in it', () => {
    const svg = (kind: 'ticket-urgent' | 'ticket-in-progress') =>
      decoded(
        sprites(
          createOverlayLayers(
            { teardrops: [{ position: [0, 0], kind }] },
            BUNDLED_STYLE,
          ),
        )[0].url,
      );
    const { ticket } = BUNDLED_STYLE.tokens.kind;
    const light = BUNDLED_STYLE.tokens.onKind.ticket;
    expect(svg('ticket-urgent')).toMatch(
      new RegExp(`<path d="M [^"]*" fill="${ticket}" stroke="${light}"`),
    );
    expect(svg('ticket-urgent')).toContain(`fill="${light}"/>`);
    expect(svg('ticket-in-progress')).toMatch(
      new RegExp(
        `<path d="M [^"]*" fill="${light}" stroke="${ticket}" stroke-width="${BUNDLED_STYLE.teardrop.outlineWidth}"`,
      ),
    );
    expect(svg('ticket-in-progress')).toContain(`fill="${ticket}"/>`);
  });
  it("a ticket carries its type's icon, each different, and the burst when it has no type; a station's type is read trimmed and in lower case, and a type without an icon is the pin", () => {
    const icon = (taskType?: string) =>
      decoded(
        sprites(
          createOverlayLayers(
            {
              teardrops: [
                { position: [0, 0], kind: 'ticket-urgent', taskType },
              ],
            },
            BUNDLED_STYLE,
          ),
        )[0].url,
      );
    const types = ['rescue', 'supply', 'medical', 'hr'];
    for (const type of types)
      expect(icon(type), type).toContain(GLYPHS[`ticket-${type}`]);
    expect(new Set(types.map(icon)).size).toBe(4);
    expect(icon()).toContain('M16.8 25V20.8');
    for (const type of types) expect(icon(type)).not.toContain('M16.8 25V20.8');
    const stationIcon = (stationType?: string) =>
      decoded(
        sprites(
          createOverlayLayers(
            { teardrops: [{ position: [0, 0], kind: 'station', stationType }] },
            BUNDLED_STYLE,
          ),
        )[0].url,
      );
    expect(stationIcon(' Medical ')).toContain(GLYPHS.medical);
    for (const type of [undefined, 'unknown', 'building'])
      expect(stationIcon(type), String(type)).toContain(GLYPHS.other);
  });
  describe('the icon size and line width', () => {
    const icon = (
      kind: 'ticket-urgent' | 'station' | 'building',
      style: typeof BUNDLED_STYLE,
      taskType?: string,
    ) => {
      const svg = decoded(
        sprites(
          createOverlayLayers(
            { teardrops: [{ position: [0, 0], kind, taskType }] },
            style,
          ),
        )[0].url,
      );
      const [, size, stroke] =
        /<svg x="[^"]*" y="[^"]*" width="([^"]*)"[^>]*stroke-width="([^"]*)"/.exec(
          svg,
        ) ?? [];
      return { svg, size: Number(size), stroke: Number(stroke) };
    };
    const { size: base, lineWidth: line } = BUNDLED_STYLE.teardrop.icon;
    it('dark and satellite use the same icon size and line width as light', () => {
      for (const part of ['dark', 'satellite'] as const)
        expect(withBasemap(BUNDLED_STYLE, part).teardrop.icon).toEqual(
          BUNDLED_STYLE.teardrop.icon,
        );
    });
    it("a ticket's type icon is icon.size px in a 26 px drop and scales with the drop; its line stays lineWidth px on screen", () => {
      const at = (drop: number, size = base, lineWidth = line) =>
        icon(
          'ticket-urgent',
          setIn(
            setIn(
              setIn(BUNDLED_STYLE, 'teardrop.drop.size', drop),
              'teardrop.icon.size',
              size,
            ),
            'teardrop.icon.lineWidth',
            lineWidth,
          ),
          'rescue',
        );
      expect(at(26).size).toBeCloseTo(base);
      expect(at(44).size).toBeCloseTo((base * 44) / 26);
      expect(at(16).size).toBeCloseTo((base * 16) / 26);
      expect(at(26, 20).size).toBeCloseTo(20);
      for (const [drop, size, lineWidth] of [
        [26, base, line],
        [44, base, line],
        [26, 20, 2],
      ]) {
        const found = at(drop, size, lineWidth);
        expect(found.stroke).toBeCloseTo((lineWidth * 24) / found.size);
      }
    });
    it("a station's and a building's icon are icon.size px with the same on-screen line", () => {
      for (const kind of ['station', 'building'] as const) {
        const style = setIn(
          setIn(BUNDLED_STYLE, 'teardrop.icon.size', 18),
          'teardrop.icon.lineWidth',
          1.8,
        );
        expect(icon(kind, BUNDLED_STYLE).size, kind).toBe(base);
        expect(icon(kind, BUNDLED_STYLE).stroke, kind).toBeCloseTo(
          (line * 24) / base,
        );
        expect(icon(kind, style).size, kind).toBe(18);
        expect(icon(kind, style).stroke, kind).toBeCloseTo((1.8 * 24) / 18);
      }
    });
    it('the no-type burst follows icon.size, in proportion', () => {
      const scale = (size: number) =>
        Number(
          found(
            /scale\(([\d.]+)\) translate\(-18/.exec(
              icon(
                'ticket-urgent',
                setIn(BUNDLED_STYLE, 'teardrop.icon.size', size),
              ).svg,
            ),
          )[1],
        );
      expect(scale(30) / scale(15)).toBeCloseTo(2);
    });
  });
  describe('the building badge', () => {
    const badge = (
      count: number,
      style: typeof BUNDLED_STYLE = BUNDLED_STYLE,
    ) => {
      const svg = decoded(
        sprites(
          createOverlayLayers(
            { teardrops: [{ position: [0, 0], kind: 'building', count }] },
            style,
          ),
        )[0].url,
      );
      const [x, y, w, h] = found(
        /<rect x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="[\d.]+" fill="#FFFFFF" stroke/.exec(
          svg,
        ),
      )
        .slice(1)
        .map(Number);
      const text = found(/<text x="([-\d.]+)" y="([-\d.]+)"/.exec(svg));
      return {
        x,
        y,
        w,
        h,
        cx: x + w / 2,
        cy: y + h / 2,
        textX: Number(text[1]),
        textY: Number(text[2]),
      };
    };
    const squareCentre = 21;
    it('is centred over the square for 1, 2 and 3 digits', () => {
      const widths = new Set<number>();
      for (const count of [1, 9, 12, 99, 123]) {
        const b = badge(count);
        widths.add(b.w);
        expect(b.cx, String(count)).toBeCloseTo(squareCentre);
      }
      expect(widths.size).toBeGreaterThan(1);
    });
    it('offsetX and offsetY move it by that many px, right and down', () => {
      const at = (x: number, y: number) =>
        badge(
          12,
          setIn(
            setIn(BUNDLED_STYLE, 'teardrop.badge.offsetX', x),
            'teardrop.badge.offsetY',
            y,
          ),
        );
      const [home, moved] = [at(0, 0), at(3, -4)];
      expect(moved.cx - home.cx).toBeCloseTo(3);
      expect(moved.cy - home.cy).toBeCloseTo(-4);
      expect([moved.textX - home.textX, moved.textY - home.textY]).toEqual([
        3, -4,
      ]);
    });
    it('stays inside the sprite whatever the offset', () => {
      for (const [x, y] of [
        [100, 100],
        [-100, -100],
      ]) {
        const b = badge(
          123,
          setIn(
            setIn(BUNDLED_STYLE, 'teardrop.badge.offsetX', x),
            'teardrop.badge.offsetY',
            y,
          ),
        );
        // The outer edge of the badge's line is inside the sprite's room round the box.
        const half = BADGE_STROKE / 2;
        expect([
          b.x - half >= -PAD,
          b.y - half >= -PAD,
          b.x + b.w + half <= BOX + PAD,
          b.y + b.h + half <= BOX + PAD,
        ]).toEqual([true, true, true, true]);
      }
    });
    it('reaches up by what it is moved: the reach follows offsetY', () => {
      const reach = (offsetY: number) =>
        teardropGeometry(
          { position: [0, 0], kind: 'building', count: 3 },
          setIn(BUNDLED_STYLE, 'teardrop.badge.offsetY', offsetY),
        ).reach;
      expect(reach(-4) - reach(0)).toBeCloseTo(4);
      expect(reach(0) - reach(3)).toBeCloseTo(3);
      // Past where the badge is held inside the sprite the reach stops growing, as the badge does.
      expect(reach(-30)).toBeCloseTo(reach(-20));
    });
  });
  it("size: a teardrop's reach grows with its size, and the selected one reaches further", () => {
    const item = {
      position: [0, 0] as [number, number],
      kind: 'ticket-urgent' as const,
    };
    const reach = (style: typeof BUNDLED_STYLE, selected = false) =>
      teardropGeometry({ ...item, selected }, style).reach;
    expect(
      reach(setIn(BUNDLED_STYLE, 'teardrop.drop.size', 40)),
    ).toBeGreaterThan(reach(BUNDLED_STYLE));
    expect(reach(BUNDLED_STYLE, true)).toBeGreaterThan(reach(BUNDLED_STYLE));
  });
  it("width and dash: the picked zone's edge width and the hidden zone's dash", () => {
    const style = setIn(
      setIn(BUNDLED_STYLE, 'area.team.highlightedWidth', 7),
      'area.hidden.dash',
      [3, 3],
    );
    const props = layerNamed(
      createOverlayLayers(SAMPLES.areas(at), style),
      'overlay-zones',
    );
    const picked = props.data.find(
      (i: Props) => i.kind === 'team' && i.highlighted,
    );
    const hiddenMark = props.data.find((i: Props) => i.hidden);
    expect(props.getLineWidth(picked)).toBe(7);
    expect(props.getDashArray(hiddenMark)).toEqual([3, 3]);
    expect(props.getDashArray(picked)).toEqual([0, 0]);
  });
  it("sample counts: a building's count is in its badge", () => {
    const data = SAMPLES.building(at);
    found(data.teardrops)[0].count = 77;
    expect(
      decoded(sprites(createOverlayLayers(data, BUNDLED_STYLE))[0].url),
    ).toContain('>77<');
  });
  it("size: a teardrop's reach grows with its size, and the selected one reaches further", () => {
    const item = {
      position: [0, 0] as [number, number],
      kind: 'ticket-urgent' as const,
    };
    const reach = (style: typeof BUNDLED_STYLE, selected = false) =>
      teardropGeometry({ ...item, selected }, style).reach;
    expect(
      reach(setIn(BUNDLED_STYLE, 'teardrop.drop.size', 40)),
    ).toBeGreaterThan(reach(BUNDLED_STYLE));
    expect(reach(BUNDLED_STYLE, true)).toBeGreaterThan(reach(BUNDLED_STYLE));
  });
});
describe('no text on the icons', () => {
  const building = (style: typeof BUNDLED_STYLE) =>
    spritesOf(
      createOverlayLayers(SAMPLES.building(at), style),
      'overlay-teardrops',
    ).map((s) => decoded(s.url));
  it('draws no label layer at all', () => {
    const ids = createOverlayLayers(SAMPLES.ticket(at), BUNDLED_STYLE).map(
      (l) => l.id,
    );
    expect(
      ids.filter((id) => /teardrop/.test(id) && id.includes('label')),
    ).toEqual([]);
  });
  it('a ticket and a station carry no text, only their icon', () => {
    for (const sample of [SAMPLES.ticket, SAMPLES.station])
      for (const s of spritesOf(
        createOverlayLayers(sample(at), BUNDLED_STYLE),
        'overlay-teardrops',
      ))
        expect(decoded(s.url)).not.toContain('<text');
    // A station's type is written under its pin from zoom 16, not at 15, and gives way to any area label.
    const wordsAt = (zoom: number) =>
      createOverlayLayers(
        SAMPLES.station(at),
        BUNDLED_STYLE,
        undefined,
        zoom,
      ).find((l) => l.id === 'overlay-station-words');
    expect(wordsAt(15)).toBeUndefined();
    const words = found(wordsAt(16)).props as Props;
    expect(words.data.length).toBeGreaterThan(0);
    for (const d of words.data) {
      expect(words.getText(d)).toBe(stationTypeWord(d.stationType));
    }
    expect(words.extensions[0]).toBeInstanceOf(CollisionFilterExtension);
    expect(words.collisionGroup).toBe(LABEL_COLLISION_GROUP);
    expect(words.getCollisionPriority).toBeLessThan(AREA_LABEL_PRIORITY);
    // A dimmed station's word fades with its pin.
    const alpha = (color: number[]) => color[3] / 255;
    const dimmed = { ...words.data[0], dimmed: true };
    expect(alpha(words.getColor(words.data[0]))).toBeCloseTo(1, 2);
    expect(alpha(words.getColor(dimmed))).toBeCloseTo(
      BUNDLED_STYLE.tokens.dimmedAlpha,
      2,
    );
  });
  it("the building's count is a badge, shown or hidden by building.showCount, and none for no tickets", () => {
    const shown = building(BUNDLED_STYLE);
    expect(shown[0]).toContain('>3<');
    expect(shown[1]).toContain('>12<');
    expect(shown[2]).not.toContain('<text');
    for (const sprite of building(
      setIn(BUNDLED_STYLE, 'building.showCount', false),
    ))
      expect(sprite).not.toContain('<text');
  });
  it("the tooltip of a ticket and a station is its name and status or station type, a building's its count", () => {
    const heads = (sample: (at: At) => SampleData) =>
      layerNamed(
        createOverlayLayers(sample(at), BUNDLED_STYLE),
        'overlay-teardrops',
      ).data.map((d: Props) => d.item.tip.head);
    expect(heads(SAMPLES.ticket)[0]).toBe('三樓需要輪椅協助 · 待處理');
    expect(heads(SAMPLES.ticket)).toContain('清運淤泥 · 處理中');
    expect(heads(SAMPLES.station)[1]).toBe('光復國小收容所 · 避難');
    const padded = itemsToOverlayData(
      [
        {
          id: 'padded',
          component: 'teardrop-station',
          position: [121.4, 23.6],
          label: '站',
          stationType: ' Medical ',
        },
      ],
      { zoom: 20 },
    );
    expect(padded.teardrops?.[0].tip?.head).toBe('站 · 醫療');
    const finished = itemsToOverlayData(
      [
        {
          id: 'finished',
          component: 'teardrop-ticket-urgent',
          position: [121.4, 23.6],
          label: '標題',
          status: '已完成',
        },
      ],
      { zoom: 20 },
    );
    expect(finished.teardrops?.[0].tip?.head).toBe('標題 · 已完成');
    expect(heads(SAMPLES.building)[0]).toBe('大馬路 12 號 · 3 件');
    expect(heads(SAMPLES.building)[2]).toBe('社區活動中心');
    // A spread cluster's pin has its tip too.
    const pin = {
      id: 'p',
      position: [1, 2] as [number, number],
      kind: 'station' as const,
      tip: { head: '站 · 避難' },
    };
    expect(
      findTip({ spread: { centre: [0, 0], pins: [pin] } }, 'p', BUNDLED_STYLE)
        ?.tip.head,
    ).toBe('站 · 避難');
  });
});

describe('area labels', () => {
  const labels = (fontFamily?: string) =>
    layerNamed(
      createOverlayLayers(SAMPLES.areas(at), BUNDLED_STYLE, fontFamily),
      'overlay-area-labels',
    ).fontFamily;

  it("use the font family they are given, else the style's", () => {
    expect(labels('Noto Sans TC, sans-serif')).toBe('Noto Sans TC, sans-serif');
    expect(labels()).toBe(BUNDLED_STYLE.font.family);
  });
  it('are drawn only for the areas that have a label', () => {
    const { areas = [] } = SAMPLES.areas(at);
    const layers = createOverlayLayers(
      { areas: areas.map((i, n) => (n ? { ...i, label: '' } : i)) },
      BUNDLED_STYLE,
    );
    expect(layerNamed(layers, 'overlay-area-labels').data).toHaveLength(1);
  });
});

describe('area boundary lines', () => {
  it('shows a line only for a picked area and a hidden 標示區', () => {
    expect(showsEdge({ polygon: [], kind: 'team', label: '' })).toBe(false);
    expect(
      showsEdge({ polygon: [], kind: 'hazard', label: '', dimmed: true }),
    ).toBe(false);
    expect(
      showsEdge({ polygon: [], kind: 'team', label: '', highlighted: true }),
    ).toBe(true);
    expect(
      showsEdge({ polygon: [], kind: 'mark', label: '', hidden: true }),
    ).toBe(true);
  });
  it('the layers draw width 0 for the others', () => {
    const layers = createOverlayLayers(SAMPLES.areas(at), BUNDLED_STYLE);
    const zones = layerNamed(layers, 'overlay-zones');
    const hazard = layerNamed(layers, 'overlay-hazard');
    for (const item of [...zones.data, ...hazard.data]) {
      const layer = item.kind === 'hazard' ? hazard : zones;
      expect(layer.getLineWidth(item) > 0).toBe(
        !!(item.highlighted || item.hidden),
      );
    }
  });
  it('the layers draw an area with its holes, and one without as its ring', () => {
    const ring: [number, number][] = [
      [121.4, 23.6],
      [121.402, 23.6],
      [121.402, 23.602],
    ];
    const hole: [number, number][] = [
      [121.4008, 23.6008],
      [121.4012, 23.6008],
      [121.4012, 23.6012],
    ];
    const layers = createOverlayLayers(
      {
        areas: [
          { kind: 'team', label: '', polygon: ring, holes: [hole] },
          { kind: 'hazard', label: '', polygon: ring, holes: [hole] },
          { kind: 'mark', label: '', polygon: ring },
        ],
      },
      BUNDLED_STYLE,
    );
    const [team, mark] = layerNamed(layers, 'overlay-zones').data;
    expect(layerNamed(layers, 'overlay-zones').getPolygon(team)).toEqual([
      ring,
      hole,
    ]);
    expect(layerNamed(layers, 'overlay-zones').getPolygon(mark)).toEqual([
      ring,
    ]);
    const [hazard] = layerNamed(layers, 'overlay-hazard').data;
    expect(layerNamed(layers, 'overlay-hazard').getPolygon(hazard)).toEqual([
      ring,
      hole,
    ]);
    expect(fadeField).toHaveBeenCalledWith(
      ring,
      expect.any(Number),
      expect.any(Number),
      undefined,
      [hole],
    );
    // The same ring with other holes (the area edited inside) is worked out again.
    const other: [number, number][] = [
      [121.4004, 23.6004],
      [121.4006, 23.6004],
      [121.4006, 23.6006],
    ];
    createOverlayLayers(
      { areas: [{ kind: 'team', label: '', polygon: ring, holes: [other] }] },
      BUNDLED_STYLE,
    );
    expect(fadeField).toHaveBeenLastCalledWith(
      ring,
      expect.any(Number),
      expect.any(Number),
      undefined,
      [other],
    );
  });
});
describe('the team and mark areas on the dark and satellite maps', () => {
  const zones = (style: typeof BUNDLED_STYLE) =>
    layerNamed(createOverlayLayers(SAMPLES.areas(at), style), 'overlay-zones');
  const lightness = (hex: string) =>
    rgba(hex)
      .slice(0, 3)
      .reduce((a, b) => a + b, 0);
  it('have lighter colours and a stronger fill than on light, the same fade band, and the hidden 標示區 still dashed', () => {
    for (const part of ['dark', 'satellite'] as const) {
      const style = withBasemap(BUNDLED_STYLE, part);
      expect(lightness(style.tokens.area.team)).toBeGreaterThan(
        lightness(BUNDLED_STYLE.tokens.area.team),
      );
      expect(lightness(style.tokens.area.mark)).toBeGreaterThan(
        lightness(BUNDLED_STYLE.tokens.area.mark),
      );
      expect(style.area.team.fillAlpha).toBeGreaterThan(
        BUNDLED_STYLE.area.team.fillAlpha,
      );
      expect(style.area.mark.fillAlpha).toBeGreaterThan(
        BUNDLED_STYLE.area.mark.fillAlpha,
      );
      expect([style.area.team.fadeStart, style.area.team.fadeEnd]).toEqual([
        0, 0.4,
      ]);
      expect(style.tokens.area.hazardStripe).toBe(
        BUNDLED_STYLE.tokens.area.hazardStripe,
      );
      const layer = zones(style);
      const hidden = layer.data.find((i: Props) => i.hidden);
      expect(layer.getDashArray(hidden)).toEqual(
        BUNDLED_STYLE.area.hidden.dash,
      );
      // The hidden one keeps its own edge width, not the always-on edge's.
      expect(layer.getLineWidth(hidden)).toBe(style.area.mark.edgeWidth);
      expect(layer.getLineWidth(hidden)).not.toBe(style.area.restEdge.width);
    }
  });
  it('the always-on edge is off on light and dark (nothing new is drawn) and on satellite, a thin line of its colour; turning it off there draws nothing', () => {
    const plain = (layer: Props) =>
      layer.data.filter((i: Props) => !i.highlighted && !i.hidden);
    expect(BUNDLED_STYLE.area.restEdge.width).toBe(0);
    const light = zones(BUNDLED_STYLE);
    for (const item of plain(light)) expect(light.getLineWidth(item)).toBe(0);
    const dark = zones(withBasemap(BUNDLED_STYLE, 'dark'));
    for (const item of plain(dark)) expect(dark.getLineWidth(item)).toBe(0);
    const style = withBasemap(BUNDLED_STYLE, 'satellite');
    expect(style.area.restEdge.width).toBe(1);
    const layer = zones(style);
    for (const item of plain(layer)) {
      expect(layer.getLineWidth(item)).toBe(style.area.restEdge.width);
      expect(layer.getLineColor(item)).toEqual(
        rgba(style.area.restEdge.color, style.area.restEdge.alpha),
      );
    }
    // The picked one is as it was, and turning the edge off (width 0) draws nothing for the others.
    const picked = layer.data.find((i: Props) => i.highlighted);
    expect(layer.getLineWidth(picked)).toBe(style.area.team.highlightedWidth);
    const off = zones(setIn(style, 'area.restEdge.width', 0));
    for (const item of plain(off)) expect(off.getLineWidth(item)).toBe(0);
  });
});

describe('the glow by priority', () => {
  const glowData = (
    layers: { id: string; props: unknown }[],
    level: 'critical' | 'high',
  ) => layerNamed(layers, `overlay-glow-${level}`).data as Props[];
  const drop = (glow?: 'critical' | 'high', selected = false) => ({
    position: [0, 0] as [number, number],
    kind: 'ticket-urgent' as const,
    glow,
    selected,
  });
  it('a critical and a high drop each get a glow in their own layer, and a drop without a level none', () => {
    const layers = createOverlayLayers(
      {
        teardrops: [
          drop('critical'),
          drop('high'),
          drop('high'),
          drop(),
          { position: [0, 0], kind: 'ticket-in-progress' },
          { position: [0, 0], kind: 'station' },
        ],
        // A spread cluster's pins glow too, and are drawn above the clusters.
        spread: { centre: [0, 0], pins: [drop('critical')] },
      },
      BUNDLED_STYLE,
    );
    expect(glowData(layers, 'critical')).toHaveLength(2);
    expect(glowData(layers, 'high')).toHaveLength(2);
    expect(layers.findIndex((l) => l.id === 'overlay-clusters')).toBeLessThan(
      layers.findIndex((l) => l.id.startsWith('overlay-spread')),
    );
    expect(
      layers.findIndex((l) => l.id === 'overlay-glow-critical'),
    ).toBeLessThan(layers.findIndex((l) => l.id === 'overlay-teardrops'));
  });
  it('the samples glow exactly for their waiting critical and high tickets, and for their clusters with one', () => {
    const layers = createOverlayLayers(SAMPLES.ticket(at), BUNDLED_STYLE);
    const sample = SAMPLES.ticket(at);
    for (const level of ['critical', 'high'] as const) {
      const expected =
        found(sample.teardrops).filter((t) => t.glow === level).length +
        found(sample.clusters).filter((c) => c.glow === level).length;
      expect(expected, level).toBeGreaterThan(0);
      expect(glowData(layers, level)).toHaveLength(expected);
    }
    for (const sampleOf of [SAMPLES.station, SAMPLES.building])
      expect(
        glowData(createOverlayLayers(sampleOf(at), BUNDLED_STYLE), 'critical'),
      ).toHaveLength(0);
  });
  it('is behind a cluster holding such a ticket only when glow.clusters is on', () => {
    const sample = SAMPLES.ticket(at);
    const off = createOverlayLayers(
      sample,
      setIn(BUNDLED_STYLE, 'glow.clusters', false),
    );
    expect(glowData(off, 'critical')).toHaveLength(
      found(sample.teardrops).filter((t) => t.glow === 'critical').length,
    );
  });
  it("surrounds a selected ticket's ring, which is bigger than the ticket", () => {
    const radius = (selected: boolean) =>
      glowData(
        createOverlayLayers(
          { teardrops: [drop('critical', selected)] },
          BUNDLED_STYLE,
        ),
        'critical',
      )[0].sprite.size;
    expect(radius(true)).toBeGreaterThan(radius(false));
  });
  it("takes each level's colour from its token and its size and strength from its settings, critical larger than high", () => {
    const sprite = (style: typeof BUNDLED_STYLE, level: 'critical' | 'high') =>
      glowData(
        createOverlayLayers({ teardrops: [drop(level)] }, style),
        level,
      )[0].sprite;
    expect(sprite(BUNDLED_STYLE, 'critical').size).toBeGreaterThan(
      sprite(BUNDLED_STYLE, 'high').size,
    );
    expect(BUNDLED_STYLE.glow.critical.strength).toBeGreaterThan(
      BUNDLED_STYLE.glow.high.strength,
    );
    expect(decoded(sprite(BUNDLED_STYLE, 'critical').url)).toContain(
      BUNDLED_STYLE.tokens.glow.critical,
    );
    expect(decoded(sprite(BUNDLED_STYLE, 'high').url)).toContain(
      BUNDLED_STYLE.tokens.glow.high,
    );
    const changed = setIn(
      setIn(BUNDLED_STYLE, 'glow.high.size', 30),
      'tokens.glow.high',
      '#00FF00',
    );
    expect(sprite(changed, 'high').size).toBeGreaterThan(
      sprite(BUNDLED_STYLE, 'high').size,
    );
    expect(decoded(sprite(changed, 'high').url)).toContain('#00FF00');
  });
  it('pulses per level: by default only critical, between glow.minOpacity and 1', () => {
    expect(BUNDLED_STYLE.glow.critical.pulse).toBe(true);
    expect(BUNDLED_STYLE.glow.high.pulse).toBe(false);
    const seen = [0, 0.25, 0.5, 0.75].map((phase) =>
      glowOpacity(BUNDLED_STYLE, phase),
    );
    expect(Math.max(...seen)).toBeCloseTo(1);
    expect(Math.min(...seen)).toBeCloseTo(BUNDLED_STYLE.glow.minOpacity);
    const layers = createOverlayLayers(SAMPLES.ticket(at), BUNDLED_STYLE);
    const phased = withGlowPhase(layers, BUNDLED_STYLE, 0.5);
    expect(
      found(phased.find((l) => l.id === 'overlay-glow-critical')).props.opacity,
    ).toBeCloseTo(BUNDLED_STYLE.glow.minOpacity);
    // Only the pulsing level's layer is cloned.
    expect(phased.filter((l, i) => l !== layers[i]).map((l) => l.id)).toEqual([
      'overlay-glow-critical',
    ]);
    const both = setIn(
      setIn(BUNDLED_STYLE, 'glow.high.pulse', true),
      'glow.critical.pulse',
      false,
    );
    expect(
      withGlowPhase(layers, both, 0.5)
        .filter((l, i) => l !== layers[i])
        .map((l) => l.id),
    ).toEqual(['overlay-glow-high']);
    const none = setIn(
      setIn(BUNDLED_STYLE, 'glow.high.pulse', false),
      'glow.critical.pulse',
      false,
    );
    expect(withGlowPhase(layers, none, 0.5)).toBe(layers);
  });
  it('keeps the pulse still when reduced motion is asked for, and runs it otherwise', async () => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    // The file stands in for the document; the hook needs the real one, put back afterwards.
    const stubbedDocument = document;
    const stubbedImageData = ImageData;
    vi.unstubAllGlobals();
    const phaseAfterTicks = async (reduce: boolean) => {
      try {
        vi.stubGlobal('matchMedia', () => ({ matches: reduce }));
        vi.useFakeTimers();
        let phase = -1;
        const Probe = () => {
          phase = useGlowPhase(BUNDLED_STYLE);
          return null;
        };
        const root = createRoot(document.createElement('div'));
        await act(async () => root.render(createElement(Probe)));
        await act(async () => {
          vi.advanceTimersByTime(1000);
        });
        await act(async () => root.unmount());
        return phase;
      } finally {
        vi.useRealTimers();
        vi.unstubAllGlobals();
      }
    };
    try {
      expect(await phaseAfterTicks(true)).toBe(0);
      expect(await phaseAfterTicks(false)).toBeGreaterThan(0);
    } finally {
      vi.stubGlobal('document', stubbedDocument);
      vi.stubGlobal('ImageData', stubbedImageData);
    }
  });
});

describe('the one-line tooltip text', () => {
  const fit = (tip: Tip, max: number) => tipText(tip, max, 14, 700);
  it("is a pin's title and status, whole, when it fits", () => {
    expect(fit({ head: '清運淤泥 · 處理中' }, 400)).toBe('清運淤泥 · 處理中');
  });
  it('cuts a line that is too long with 「…」 and never makes it longer than the width', () => {
    const long = {
      head: '這是一個很長很長很長很長很長很長的任務單標題 · 處理中',
    };
    const line = fit(long, 200);
    expect(line.endsWith('…')).toBe(true);
    expect(textWidth(line, 14, 700)).toBeLessThanOrEqual(200);
    expect(line.length).toBeLessThan(long.head.length);
    // The longest start of the text that fits with 「…」 after it, at least one character.
    const longest = (text: string, max: number, weight: number) => {
      let cut = text;
      while (cut.length > 1 && textWidth(`${cut}…`, 14, weight) > max)
        cut = cut.slice(0, -1);
      return `${cut}…`;
    };
    const mixed = 'Water 加水站 No.12 · 光復國小 shelter 避難所 (24h)';
    for (const weight of [400, 700])
      for (let max = 0; max <= 400; max++)
        expect(cutText(mixed, max, 14, weight), `${weight}/${max}`).toBe(
          textWidth(mixed, 14, weight) <= max
            ? mixed
            : longest(mixed, max, weight),
        );
  });
  it('is placed above its item and centred on it, kept inside the map sideways, and put below the item when there is no room above', () => {
    const tip = { head: '清運淤泥 · 處理中' };
    const place = (x: number, y: number) => {
      const html = renderToStaticMarkup(
        createElement(OverlayTooltip, {
          tip,
          x,
          y,
          bottom: y + 40,
          bounds: { width: 400, height: 300 },
          style: BUNDLED_STYLE,
        }),
      );
      return {
        left: Number(/left:([\d.]+)px/.exec(html)?.[1]),
        top: Number(/top:([\d.]+)px/.exec(html)?.[1]),
        below: !html.includes('-100%'),
      };
    };
    expect(place(200, 150)).toEqual({ left: 200, top: 150, below: false });
    const { titleSize, titleWeight, paddingX, borderWidth } =
      BUNDLED_STYLE.tooltip;
    const wide =
      textWidth(tip.head, titleSize, titleWeight) +
      2 * (paddingX + borderWidth);
    expect(place(2, 150).left).toBe(wide / 2);
    expect(place(398, 150).left).toBe(400 - wide / 2);
    expect(place(200, 10)).toEqual({ left: 200, top: 50, below: true });
    // An item outside the map has no tooltip; one on its edge still has.
    const html = (x: number, y: number) =>
      renderToStaticMarkup(
        createElement(OverlayTooltip, {
          tip,
          x,
          y,
          bottom: y + 40,
          bounds: { width: 400, height: 300 },
          style: BUNDLED_STYLE,
        }),
      );
    expect(html(200, 350)).toBe('');
    expect(html(-10, 150)).toBe('');
    expect(html(410, 150)).toBe('');
    expect(html(200, -50)).toBe('');
    expect(html(0, 150)).not.toBe('');
    // On a map narrower than the box, the box is cut to the map's width and stays inside it.
    const narrow = renderToStaticMarkup(
      createElement(OverlayTooltip, {
        tip: { head: '這是一個很長很長很長很長很長很長的任務單標題 · 處理中' },
        x: 2,
        y: 150,
        bounds: { width: 240, height: 300 },
        style: BUNDLED_STYLE,
      }),
    );
    expect(narrow).toContain('max-width:240px');
    const text = />([^<]*)<\/div>$/.exec(narrow)?.[1] ?? '';
    expect(text.endsWith('…')).toBe(true);
    const box =
      textWidth(text, titleSize, titleWeight) + 2 * (paddingX + borderWidth);
    expect(box).toBeLessThanOrEqual(240);
    expect(Number(/left:([\d.]+)px/.exec(narrow)?.[1])).toBe(box / 2);
  });
  it('lists as many whole titles of a stack as fit, then 「…」', () => {
    const tip = clusterTip(5, [
      '任務單 09',
      '任務單 10',
      '任務單 11',
      '任務單 12',
      '任務單 13',
    ]);
    expect(fit(tip, 2000)).toBe(
      '5 張 · 任務單 09、任務單 10、任務單 11、任務單 12、任務單 13',
    );
    const some = fit(tip, 250);
    expect(some).toMatch(/^5 張 · 任務單 09、任務單 10.*…$/);
    expect(some).not.toContain('任務單 13');
    expect(textWidth(some, 14, 700)).toBeLessThanOrEqual(250);
  });
  it('shows 「…」 after all the listed titles when the cluster has more members than titles', () => {
    expect(fit(clusterTip(12, ['甲', '乙']), 2000)).toBe('12 張 · 甲、乙…');
  });
  it('cuts the first title when not even one fits, and marks the titles left out with 「…」 even when the first fits whole', () => {
    expect(
      fit(clusterTip(3, ['一個非常非常非常長的標題']), 90).endsWith('…'),
    ).toBe(true);
    const two = clusterTip(2, ['一個長標題', '二']);
    const first = `${two.head} · ${two.titles?.[0]}`;
    const max = textWidth(first, 14, 700);
    const line = fit(two, max);
    expect(line.endsWith('…')).toBe(true);
    expect(textWidth(line, 14, 700)).toBeLessThanOrEqual(max);
    expect(fit(clusterTip(1, ['一個長標題']), max)).toBe('1 張 · 一個長標題');
  });
});

describe('pins and clusters read the same token', () => {
  it("a ticket cluster is the ticket token's colour, the same as the ticket's drop, and a station cluster the station token's", () => {
    for (const [kind, sample] of [
      ['ticket', SAMPLES.ticket],
      ['station', SAMPLES.station],
    ] as const) {
      const style = setIn(BUNDLED_STYLE, `tokens.kind.${kind}`, SAME);
      expect(clusterSprite(kind, style), kind).toContain(SAME);
      expect(
        decoded(
          spritesOf(
            createOverlayLayers(sample(at), style),
            'overlay-teardrops',
          )[0].url,
        ),
        kind,
      ).toContain(SAME);
      // The other kind does not change.
      const other = kind === 'ticket' ? 'station' : 'ticket';
      expect(clusterSprite(other, style)).not.toContain(SAME);
    }
  });
  const SAME = '#12AB34';
  const clusterSprite = (
    kind: 'ticket' | 'station',
    style: typeof BUNDLED_STYLE,
    solid = false,
  ) => {
    const layers = createOverlayLayers(
      { clusters: [{ position: [0, 0], count: 5, kind, solid }] },
      style,
    );
    return decoded(spritesOf(layers, 'overlay-clusters')[0].url);
  };
  it("the gradient's light end is the token mixed toward white by tokens.clusterTint, and the flat disc is the token itself", () => {
    expect(clusterSprite('ticket', BUNDLED_STYLE)).toContain(
      mix(
        BUNDLED_STYLE.tokens.kind.ticket,
        '#FFFFFF',
        BUNDLED_STYLE.tokens.clusterTint,
      ),
    );
    // A cluster with its members spread over it is drawn faded.
    expect(clusterSprite('ticket', BUNDLED_STYLE)).not.toContain('<g opacity');
    expect(
      decoded(
        spritesOf(
          createOverlayLayers(
            {
              clusters: [
                { position: [0, 0], count: 5, kind: 'ticket', faded: true },
              ],
            },
            BUNDLED_STYLE,
          ),
          'overlay-clusters',
        )[0].url,
      ),
    ).toContain('opacity="0.3"');
    expect(
      clusterSprite('ticket', setIn(BUNDLED_STYLE, 'tokens.clusterTint', 0)),
    ).toContain(`stop-color="${BUNDLED_STYLE.tokens.kind.ticket}"`);
    expect(
      clusterSprite(
        'station',
        setIn(BUNDLED_STYLE, 'tokens.kind.station', SAME),
        true,
      ),
    ).toContain(`fill="${SAME}"`);
  });
});

describe('mix', () => {
  it('is the colour itself at 0, the other at 1, and between them in the middle', () => {
    expect(mix('#000000', '#FFFFFF', 0.5)).toBe('#808080');
    expect(mix('#000000', '#000000', 0.5)).toBe('#000000');
    expect(mix('#FFFFFF', '#000000', 0.5)).toBe('#808080');
    expect(mix(BUNDLED_STYLE.tokens.kind.ticket, '#FFFFFF', 0)).toBe(
      BUNDLED_STYLE.tokens.kind.ticket,
    );
    expect(mix('#123456', '#FFFFFF', 1)).toBe('#FFFFFF');
  });
});

describe("a cluster's tooltip and the ticket colour elsewhere", () => {
  it("counts tickets in 張 and stations in 站, the app's units", () => {
    expect(clusterTip(5, []).head).toBe('5 張');
    expect(clusterTip(5, [], 'ticket').head).toBe('5 張');
    expect(clusterTip(5, [], 'station').head).toBe('5 站');
    expect(
      itemsToOverlayData(
        [
          { id: 'a', component: 'teardrop-station', position: [121.4, 23.6] },
          { id: 'b', component: 'teardrop-station', position: [121.4, 23.6] },
        ],
        { zoom: 14 },
      ).clusters?.[0].tip?.head,
    ).toBe('2 站');
  });
  it('a selected ticket drop grows about its tip, so its body rises with the scale', () => {
    const at = (selected: boolean) =>
      teardropGeometry(
        { position: [0, 0], kind: 'ticket-urgent', selected },
        BUNDLED_STYLE,
      );
    expect(at(true).centre).toBeCloseTo(
      at(false).centre * BUNDLED_STYLE.teardrop.selectedScale,
      9,
    );
  });
});

describe('an area with no inside', () => {
  it('builds its layers without a fade picture, and does not work it out again', () => {
    const empty: [number, number][] = [];
    const items = [
      { kind: 'team' as const, label: '空', polygon: empty },
      {
        kind: 'mark' as const,
        label: '點',
        polygon: [
          [121.4, 23.6],
          [121.4, 23.6],
          [121.4, 23.6],
          [121.4, 23.6],
        ] as [number, number][],
      },
      {
        kind: 'team' as const,
        label: '好',
        polygon: [
          [121.4, 23.6],
          [121.402, 23.6],
          [121.402, 23.602],
          [121.4, 23.602],
          [121.4, 23.6],
        ] as [number, number][],
      },
    ];
    const ids = () =>
      createOverlayLayers({ areas: items }, BUNDLED_STYLE)
        .filter((l) => l.id.startsWith('overlay-zone-fade'))
        .map((l) => l.id);
    vi.mocked(fadeField).mockClear();
    expect(ids()).toHaveLength(1);
    expect(ids()).toHaveLength(1);
    // The fade was worked out once for each of the three rings, not again for the second build.
    expect(fadeField).toHaveBeenCalledTimes(3);
  });
});

describe('small things that read the style', () => {
  it("a building's reach covers its badge's top, which is above the square by the badge's height less its overlap", () => {
    const reach = (count: number, style = BUNDLED_STYLE) =>
      teardropGeometry({ position: [0, 0], kind: 'building', count }, style)
        .reach;
    const { badge, square } = BUNDLED_STYLE.teardrop;
    expect(reach(3)).toBe(square.size / 2 + badge.height - 2);
    expect(reach(0)).toBe(square.size / 2);
    expect(reach(3, setIn(BUNDLED_STYLE, 'building.showCount', false))).toBe(
      square.size / 2,
    );
  });
  it("the hazard label's border is the hazard edge token, and its place is kept over the other labels", () => {
    const props = layerNamed(
      createOverlayLayers(
        SAMPLES.areas(at),
        setIn(BUNDLED_STYLE, 'tokens.area.hazardEdge', '#00FF00'),
      ),
      'overlay-area-labels',
    );
    const hazard = props.data.find((i: Props) => i.kind === 'hazard');
    expect(props.getBorderColor(hazard).slice(0, 3)).toEqual([0, 255, 0]);
    // Labels that overlap hide each other, and a danger area keeps its label over the others.
    expect(props.extensions[0]).toBeInstanceOf(CollisionFilterExtension);
    expect(props.collisionGroup).toBe(LABEL_COLLISION_GROUP);
    const priority = (kind: string) =>
      props.getCollisionPriority(
        props.data.find((i: Props) => i.kind === kind),
      );
    expect(priority('hazard')).toBe(HAZARD_LABEL_PRIORITY);
    expect(priority('team')).toBe(AREA_LABEL_PRIORITY);
    expect(priority('hazard')).toBeGreaterThan(priority('mark'));
  });
});

describe("each kind's shadow token", () => {
  const SHADOW = '#12AB34';
  const shadowOf = (url: string) =>
    /flood-color="([^"]+)"/.exec(decoded(url))?.[1];
  it('is the shadow of its icon and of its clusters, and of no other kind', () => {
    for (const [kind, sample] of [
      ['ticket', SAMPLES.ticket],
      ['station', SAMPLES.station],
      ['building', SAMPLES.building],
    ] as const) {
      const style = setIn(BUNDLED_STYLE, `tokens.shadow.${kind}`, SHADOW);
      const icons = spritesOf(
        createOverlayLayers(sample(at), style),
        'overlay-teardrops',
      );
      expect(
        icons.map((s) => shadowOf(s.url)),
        kind,
      ).toEqual(icons.map(() => SHADOW));
      for (const other of ['ticket', 'station', 'building'].filter(
        (k) => k !== kind,
      )) {
        const others = spritesOf(
          createOverlayLayers(
            SAMPLES[other as 'ticket' | 'station' | 'building'](at),
            style,
          ),
          'overlay-teardrops',
        );
        expect(
          others.map((s) => shadowOf(s.url)),
          `${other} under ${kind}`,
        ).not.toContain(SHADOW);
      }
      if (kind !== 'building') {
        const clusters = (c: 'ticket' | 'station', solid: boolean) =>
          spritesOf(
            createOverlayLayers(
              { clusters: [{ position: [0, 0], count: 5, kind: c, solid }] },
              style,
            ),
            'overlay-clusters',
          ).map((s) => shadowOf(s.url));
        expect(clusters(kind, false)).toEqual([SHADOW]);
        expect(clusters(kind, true)).toEqual([SHADOW]);
        expect(
          clusters(kind === 'ticket' ? 'station' : 'ticket', false),
        ).not.toEqual([SHADOW]);
      }
    }
  });
  it("is seeded from its kind's colour, darker", () => {
    const brightness = (hex: string) =>
      rgba(hex)
        .slice(0, 3)
        .reduce((sum, v) => sum + v, 0);
    for (const kind of ['ticket', 'station', 'building'] as const)
      expect(brightness(BUNDLED_STYLE.tokens.shadow[kind]), kind).toBeLessThan(
        brightness(BUNDLED_STYLE.tokens.kind[kind]),
      );
  });
});

describe("the dark map's look", () => {
  it('is the style with only the dark settings laid over it, and every other setting is untouched', () => {
    const dark = withBasemap(BUNDLED_STYLE, 'dark');
    const { kind, onKind, clusterTint } = BUNDLED_STYLE.dark.tokens;
    expect(dark.tokens.kind).toEqual(kind);
    expect(dark.tokens.onKind).toEqual(onKind);
    expect(dark.tokens.shadow).toEqual(BUNDLED_STYLE.tokens.shadow);
    expect(dark.tokens.clusterTint).toBe(clusterTint);
    // A key the dark part does not name keeps its light value, deep inside a group it does name.
    expect(dark.glow.clusters).toBe(BUNDLED_STYLE.glow.clusters);
    expect(dark.glow.pulsePeriod).toBe(BUNDLED_STYLE.glow.pulsePeriod);
    expect(dark.glow.critical.strength).toBe(
      BUNDLED_STYLE.dark.glow.critical.strength,
    );
    expect(dark.tokens.glow).toEqual(BUNDLED_STYLE.dark.tokens.glow);
    expect(dark.tokens.selected).toBe(BUNDLED_STYLE.tokens.selected);
    expect(dark.teardrop.drop).toEqual(BUNDLED_STYLE.teardrop.drop);
    // Only the area settings the dark part names differ.
    expect(dark.area.hazard).toEqual(BUNDLED_STYLE.area.hazard);
    expect(dark.area.label).toEqual(BUNDLED_STYLE.area.label);
    expect(dark.area.team.fadeEnd).toBe(BUNDLED_STYLE.area.team.fadeEnd);
    expect(dark.area.hidden.dash).toEqual(BUNDLED_STYLE.area.hidden.dash);
    // The original is not changed, and a style with no dark part is itself.
    expect(BUNDLED_STYLE.tokens.kind.ticket).not.toBe(dark.tokens.kind.ticket);
    expect(
      withBasemap({ ...BUNDLED_STYLE, dark: {} as never }, 'dark'),
    ).toEqual({ ...BUNDLED_STYLE, dark: {} });
  });
  it('is lighter, softer tints of the three hues, dark ink on the filled pins, a thin near-black keyline, no shadows and flat clusters with dark text', () => {
    const [light, dark] = [BUNDLED_STYLE, withBasemap(BUNDLED_STYLE, 'dark')];
    expect(dark.tokens.kind).toEqual({
      ticket: '#F2A65A',
      station: '#5BB8DA',
      building: '#A98BD6',
    });
    const brightness = (hex: string) =>
      rgba(hex)
        .slice(0, 3)
        .reduce((a, b) => a + b, 0);
    for (const kind of ['ticket', 'station', 'building'] as const) {
      expect(brightness(dark.tokens.kind[kind])).toBeGreaterThan(
        brightness(light.tokens.kind[kind]),
      );
      expect(brightness(dark.tokens.onKind[kind])).toBeLessThan(
        brightness(dark.tokens.kind[kind]) / 2,
      );
    }
    expect(dark.teardrop.ringWidth).toBe(1);
    expect(dark.cluster.ringWidth).toBe(1);
    expect(brightness(dark.teardrop.ringColor)).toBeLessThan(100);
    expect(dark.tokens.shadowStrength).toBe(0);
    expect(light.tokens.shadowStrength).toBe(1);
    expect(dark.tokens.clusterTint).toBe(0);
    expect(brightness(dark.tokens.clusterText)).toBeLessThan(200);
  });
  it('draws no shadow on dark and the same shadow as before on light', () => {
    const item = {
      teardrops: [
        { position: [0, 0] as [number, number], kind: 'station' as const },
      ],
      clusters: [
        {
          position: [0, 0] as [number, number],
          count: 5,
          kind: 'station' as const,
        },
      ],
    };
    const opacities = (style: typeof BUNDLED_STYLE) =>
      ['overlay-teardrops', 'overlay-clusters'].map(
        (id) =>
          found(
            /flood-opacity="([^"]*)"/.exec(
              decoded(spritesOf(createOverlayLayers(item, style), id)[0].url),
            ),
          )[1],
      );
    expect(opacities(BUNDLED_STYLE)).toEqual(['0.3', '0.2']);
    expect(opacities(withBasemap(BUNDLED_STYLE, 'dark'))).toEqual(['0', '0']);
  });
  it('a dimmed pin is grey on dark and satellite (a grey fill at high alpha, a grey glyph), and only faded on light', () => {
    const pin = (
      kind: 'ticket-urgent' | 'ticket-in-progress' | 'station' | 'building',
      style: typeof BUNDLED_STYLE,
    ) => {
      const layers = createOverlayLayers(
        {
          teardrops: [
            {
              position: [0, 0] as [number, number],
              kind,
              dimmed: true,
              taskType: 'rescue',
              stationType: 'water',
            },
          ],
        },
        style,
      );
      return decoded(spritesOf(layers, 'overlay-teardrops')[0].url);
    };
    for (const kind of [
      'ticket-urgent',
      'ticket-in-progress',
      'station',
      'building',
    ] as const) {
      const light = pin(kind, BUNDLED_STYLE);
      expect(light, kind).toContain(
        `<g opacity="${BUNDLED_STYLE.tokens.dimmedAlpha}"`,
      );
      expect(light, kind).not.toContain(BUNDLED_STYLE.tokens.dimmedFill);
      for (const basemap of ['dark', 'satellite'] as const) {
        const style = withBasemap(BUNDLED_STYLE, basemap);
        const svg = pin(kind, style);
        expect(svg, `${kind} ${basemap}`).toContain(
          `fill="${style.tokens.dimmedFill}"`,
        );
        expect(svg, `${kind} ${basemap}`).toContain(style.tokens.dimmedInk);
        expect(svg, `${kind} ${basemap}`).toContain(
          `<g opacity="${style.tokens.dimmedAlpha}"`,
        );
        expect(svg, `${kind} ${basemap}`).not.toContain(
          style.tokens.kind.ticket,
        );
      }
    }
    expect(withBasemap(BUNDLED_STYLE, 'dark').tokens.dimmedFill).toBe(
      '#94A3B8',
    );
    expect(withBasemap(BUNDLED_STYLE, 'satellite').tokens.dimmedFill).toBe(
      '#CBD5E1',
    );
    expect(
      withBasemap(BUNDLED_STYLE, 'dark').tokens.dimmedAlpha,
    ).toBeGreaterThan(BUNDLED_STYLE.tokens.dimmedAlpha);
  });
  it("leaves the light look exactly as it is: the style used on light is the file's own, with no part laid over it", () => {
    expect(withBasemap(BUNDLED_STYLE, 'light')).toBe(BUNDLED_STYLE);
  });
  it('a file with no dark or satellite part (an old or hand-edited one) means no override: the style itself', () => {
    const partial: Partial<typeof BUNDLED_STYLE> = { ...BUNDLED_STYLE };
    delete partial.dark;
    delete partial.satellite;
    const style = partial as typeof BUNDLED_STYLE;
    expect(withBasemap(style, 'dark')).toBe(style);
    expect(withBasemap(style, 'satellite')).toBe(style);
    expect(withBasemap(style, 'dark').tokens.kind.ticket).toBe(
      BUNDLED_STYLE.tokens.kind.ticket,
    );
  });
  it('lays only the satellite part over the style on satellite, and the dark part is not applied there', () => {
    const style = {
      ...BUNDLED_STYLE,
      satellite: { tokens: { selected: '#123456' } },
    } as never as typeof BUNDLED_STYLE;
    const sat = withBasemap(style, 'satellite');
    expect(sat.tokens.selected).toBe('#123456');
    expect(sat.tokens.kind).toEqual(BUNDLED_STYLE.tokens.kind);
    expect(sat.teardrop).toEqual(BUNDLED_STYLE.teardrop);
  });
  it('draws the same shapes and icons: the sprites differ only in colour, ring and shadow', () => {
    const item = {
      teardrops: [
        {
          position: [0, 0] as [number, number],
          kind: 'ticket-urgent' as const,
          taskType: 'rescue',
        },
      ],
    };
    const svg = (style: typeof BUNDLED_STYLE) =>
      decoded(
        spritesOf(createOverlayLayers(item, style), 'overlay-teardrops')[0].url,
      );
    const [light, dark] = [
      svg(BUNDLED_STYLE),
      svg(withBasemap(BUNDLED_STYLE, 'dark')),
    ];
    expect(light).not.toBe(dark);
    expect(dark).toContain(BUNDLED_STYLE.dark.tokens.kind.ticket);
    expect(dark).toContain(GLYPHS['ticket-rescue']);
  });
});

describe('the ring glow on the dark and satellite maps', () => {
  const drop = (glow?: 'critical' | 'high') => ({
    position: [0, 0] as [number, number],
    kind: 'ticket-urgent' as const,
    glow,
  });
  const layersOf = (
    style: typeof BUNDLED_STYLE,
    extra: Partial<{
      clusters: {
        position: [number, number];
        count: number;
        kind: 'ticket';
        glow: 'critical' | 'high';
      }[];
    }> = {},
  ) =>
    createOverlayLayers(
      { teardrops: [drop('critical'), drop('high')], ...extra },
      style,
    );
  const glowSvg = (layers: ReturnType<typeof layersOf>, id: string) =>
    decoded((layerNamed(layers, id).data as Props[])[0].sprite.url);
  it('light keeps the soft glow exactly: no ring, no keyline, no ping layer', () => {
    const layers = layersOf(BUNDLED_STYLE);
    for (const level of ['critical', 'high']) {
      expect(glowSvg(layers, `overlay-glow-${level}`)).not.toContain('stroke=');
      expect(layers.some((l) => l.id === `overlay-ping-${level}`)).toBe(false);
    }
    expect(BUNDLED_STYLE.glow.critical.ringWidth).toBe(0);
    expect(BUNDLED_STYLE.glow.keylineWidth).toBe(0);
  });
  it('dark and satellite give each level a crisp ring of its colour (critical 2 px, high 1.5 px) over a soft halo', () => {
    for (const basemap of ['dark', 'satellite'] as const) {
      const style = withBasemap(BUNDLED_STYLE, basemap);
      const layers = layersOf(style);
      const critical = glowSvg(layers, 'overlay-glow-critical');
      const high = glowSvg(layers, 'overlay-glow-high');
      expect(critical, basemap).toContain(`stroke="#FF5252" stroke-width="2"`);
      expect(high, basemap).toContain(`stroke="#FFB020" stroke-width="1.5"`);
      expect(critical, basemap).toContain('radialGradient');
      // The soft halo is about half of what it was.
      expect([style.glow.critical.strength, style.glow.high.strength]).toEqual([
        0.45, 0.35,
      ]);
    }
  });
  it('the thin white keyline outside the ring is on satellite only', () => {
    const keyline = (basemap: 'dark' | 'satellite') =>
      glowSvg(
        layersOf(withBasemap(BUNDLED_STYLE, basemap)),
        'overlay-glow-critical',
      );
    expect(keyline('satellite')).toContain(`stroke="#FFFFFF" stroke-width="1"`);
    expect(keyline('dark')).not.toContain(`stroke="#FFFFFF"`);
  });
  it('a cluster holding such a ticket gets the same ring', () => {
    const style = withBasemap(BUNDLED_STYLE, 'dark');
    const layers = layersOf(style, {
      clusters: [
        { position: [0, 0], count: 5, kind: 'ticket', glow: 'critical' },
      ],
    });
    const data = layerNamed(layers, 'overlay-glow-critical').data as Props[];
    expect(data).toHaveLength(2);
    for (const d of data)
      expect(decoded(d.sprite.url)).toContain(`stroke="#FF5252"`);
  });
  it('critical pings (a ring that spreads and fades) instead of pulsing, high stays steady', () => {
    const style = withBasemap(BUNDLED_STYLE, 'dark');
    expect(style.glow.critical.ping).toBe(true);
    expect(style.glow.critical.pulse).toBe(false);
    expect(style.glow.high.ping).toBe(false);
    const layers = layersOf(style);
    expect(layers.some((l) => l.id === 'overlay-ping-critical')).toBe(true);
    expect(layers.some((l) => l.id === 'overlay-ping-high')).toBe(false);
    // The ping's sprite is the ring alone, with no soft halo.
    expect(glowSvg(layers, 'overlay-ping-critical')).not.toContain(
      'radialGradient',
    );
    const at = (phase: number) =>
      found(
        withGlowPhase(layers, style, phase).find(
          (l) => l.id === 'overlay-ping-critical',
        ),
      ).props as Props;
    expect(at(0).sizeScale).toBeCloseTo(1);
    expect(at(0).opacity).toBeCloseTo(style.glow.pingOpacity);
    expect(at(0.5).sizeScale).toBeCloseTo(1 + (style.glow.pingScale - 1) / 2);
    expect(at(0.5).opacity).toBeCloseTo(style.glow.pingOpacity / 2);
    expect(at(0.99).opacity).toBeLessThan(0.05);
    expect(at(0.99).sizeScale).toBeCloseTo(style.glow.pingScale, 1);
    // Only the ping layer is cloned: the steady glows keep their opacity.
    expect(
      withGlowPhase(layers, style, 0.5)
        .filter((l, i) => l !== layers[i])
        .map((l) => l.id),
    ).toEqual(['overlay-ping-critical']);
  });
  it('a level with ping on but no ring does not ping: no layer, and nothing to animate', () => {
    const style = setIn(BUNDLED_STYLE, 'glow.critical.ping', true);
    expect(pings(style, 'critical')).toBe(false);
    expect(
      createOverlayLayers(
        {
          teardrops: [
            { position: [0, 0], kind: 'ticket-urgent', glow: 'critical' },
          ],
        },
        style,
      ).some((l) => l.id === 'overlay-ping-critical'),
    ).toBe(false);
    expect(pings(setIn(style, 'glow.critical.ringWidth', 3), 'critical')).toBe(
      true,
    );
    expect(pings(withBasemap(BUNDLED_STYLE, 'dark'), 'critical')).toBe(true);
    expect(pings(BUNDLED_STYLE, 'critical')).toBe(false);
  });
  it('a ping stays centred on the disc as it spreads: its ring centre is the disc centre at scale 1 and at scale 1.8, on a drop and on a cluster', () => {
    const style = withBasemap(BUNDLED_STYLE, 'dark');
    const drop = {
      position: [0, 0] as [number, number],
      kind: 'ticket-urgent' as const,
      glow: 'critical' as const,
    };
    const layers = createOverlayLayers(
      {
        teardrops: [drop],
        clusters: [
          {
            position: [0, 0] as [number, number],
            count: 5,
            kind: 'ticket' as const,
            glow: 'critical' as const,
          },
        ],
      },
      style,
    );
    const { centre } = teardropGeometry(drop, style);
    const ping = layerNamed(layers, 'overlay-ping-critical');
    // Where the ring's centre is on screen, in pixels above the point the item stands on, when the layer's icon is drawn `scale` times as big about its anchor and moved by its pixel offset.
    const centreAbove = (d: Props, scale: number) => {
      const svg = decoded(d.sprite.url);
      const y0 = Number(found(/viewBox="-?[\d.]+ (-?[\d.]+)/.exec(svg))[1]);
      const ringY = Number(
        found(/<circle cx="[^"]*" cy="([^"]*)"/.exec(svg))[1],
      );
      const ringFromTop = (ringY - y0) * 2;
      const fromAnchor = ((d.sprite.anchorY - ringFromTop) / 2) * scale; // up, in screen px
      return fromAnchor - ping.getPixelOffset(d)[1];
    };
    const [dropData, discData] = ping.data as Props[];
    for (const scale of [1, 1.8]) {
      expect(centreAbove(dropData, scale), `drop at ${scale}`).toBeCloseTo(
        centre,
        5,
      );
      expect(centreAbove(discData, scale), `cluster at ${scale}`).toBeCloseTo(
        0,
        5,
      );
    }
    // The steady glow (never scaled) is centred the same way.
    const [glowDrop] = layerNamed(layers, 'overlay-glow-critical')
      .data as Props[];
    const svg = decoded(glowDrop.sprite.url);
    const [y0] = [Number(found(/viewBox="-?[\d.]+ (-?[\d.]+)/.exec(svg))[1])];
    expect(
      (glowDrop.sprite.anchorY -
        (Number(found(/<circle cx="[^"]*" cy="([^"]*)"/.exec(svg))[1]) - y0) *
          2) /
        2,
    ).toBeCloseTo(centre, 5);
  });
  it('pingLook spreads from 1× to pingScale× while fading from 1 to 0', () => {
    expect(pingLook(BUNDLED_STYLE, 0)).toEqual({ sizeScale: 1, opacity: 1 });
    expect(pingLook(BUNDLED_STYLE, 1)).toEqual({
      sizeScale: BUNDLED_STYLE.glow.pingScale,
      opacity: 0,
    });
  });
  it('pingLook starts at pingOpacity and fades to nothing; the light style starts at 1 and spreads to 1.8×, dark and satellite start lower and spread to 1.4×', () => {
    const style = setIn(BUNDLED_STYLE, 'glow.pingOpacity', 0.6);
    expect(pingLook(style, 0).opacity).toBeCloseTo(0.6);
    expect(pingLook(style, 0.5).opacity).toBeCloseTo(0.3);
    expect(pingLook(style, 1).opacity).toBe(0);
    expect([
      BUNDLED_STYLE.glow.pingOpacity,
      BUNDLED_STYLE.glow.pingScale,
      BUNDLED_STYLE.glow.critical.strength,
    ]).toEqual([1, 1.8, 0.85]);
    for (const part of ['dark', 'satellite'] as const) {
      const g = withBasemap(BUNDLED_STYLE, part).glow;
      expect([g.pingOpacity, g.pingScale]).toEqual([0.6, 1.4]);
    }
  });
});
