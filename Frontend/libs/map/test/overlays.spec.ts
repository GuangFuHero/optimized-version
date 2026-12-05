// SPDX-License-Identifier: GPL-3.0-only
import { describe, expect, it, vi } from 'vitest';
import { found } from './found.ts';
import { showsEdge } from '../src/overlays/areas.ts';
import { fadeField } from '../src/overlays/fade.ts';
import { GLYPHS } from '../src/overlays/glyphs.ts';
import { pingLook, pings } from '../src/overlays/glow.ts';
import { BADGE_STROKE, BOX, teardropGeometry } from '../src/overlays/points.ts';
import { basemapOf, mix, rgba, withBasemap } from '../src/overlays/style.ts';
import { BUNDLED_STYLE, createOverlayLayers } from '../src/overlays/index.ts';
import { PAD, textWidth } from '../src/overlays/sprite.ts';
import { itemsToOverlayData } from '../src/overlays/scene.ts';
import { clusterTip, tipText, type Tip } from '../src/overlays/tooltip.ts';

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

describe('the controls change the built layers', () => {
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
  it("a ticket carries its type's icon, each different, and the burst when it has no type", () => {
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
});

describe('area boundary lines', () => {
  it('shows a line only for a picked area, a self-crossing one and a hidden 標示區', () => {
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
    expect(
      showsEdge({ polygon: [], kind: 'hazard', label: '', invalid: true }),
    ).toBe(true);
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
      },
      BUNDLED_STYLE,
    );
    expect(glowData(layers, 'critical')).toHaveLength(1);
    expect(glowData(layers, 'high')).toHaveLength(2);
    expect(
      layers.findIndex((l) => l.id === 'overlay-glow-critical'),
    ).toBeLessThan(layers.findIndex((l) => l.id === 'overlay-teardrops'));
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
  it('cuts the first title when not even one fits', () => {
    expect(
      fit(clusterTip(3, ['一個非常非常非常長的標題']), 90).endsWith('…'),
    ).toBe(true);
  });
});

describe('pins and clusters read the same token', () => {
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
});

describe("each kind's shadow token", () => {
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
  it("is chosen by the basemap: the sidebar's style key or the style's name, either saying so; dark and satellite are told apart, anything else is light", () => {
    expect(basemapOf('dark', 'map-lab light')).toBe('dark');
    expect(basemapOf('light', 'map-lab dark')).toBe('dark');
    expect(basemapOf('light', 'map-lab satellite')).toBe('satellite');
    expect(basemapOf('satellite')).toBe('satellite');
    expect(basemapOf(null, 'map-lab dark')).toBe('dark');
    expect(basemapOf(undefined, 'map-lab satellite')).toBe('satellite');
    for (const name of [
      'light',
      'muted',
      'light-terrain',
      'light-hillshade-top',
      'map-lab light',
      '',
      null,
      undefined,
    ])
      expect(basemapOf(name), String(name)).toBe('light');
  });
  it("leaves the light look exactly as it is: the style used on light is the file's own, with no part laid over it", () => {
    expect(withBasemap(BUNDLED_STYLE, 'light')).toBe(BUNDLED_STYLE);
  });
  it('a file with no dark or satellite part (an old or hand-edited one) means no override: the style itself', () => {
    const style: Partial<typeof BUNDLED_STYLE> = { ...BUNDLED_STYLE };
    delete style.dark;
    delete style.satellite;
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
