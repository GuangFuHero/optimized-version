// SPDX-License-Identifier: GPL-3.0-only
import {
  FlyToInterpolator,
  LinearInterpolator,
  WebMercatorViewport,
} from '@deck.gl/core';
import { TerrainLayer } from '@deck.gl/geo-layers';
import type { StyleSpecification } from '@maplibre/maplibre-gl-style-spec';
import { BasemapLayer } from '@tangram.gl/basemap-layers';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { drawnSources } from '../src/attribution.ts';
import { TerrainBasemapLayer } from '../src/terrain.ts';
import type { SceneItem } from '../src/overlays/scene.ts';
import {
  fitBounds,
  VectorMap,
  type VectorMapProps,
} from '../src/vector-map.tsx';

type DeckProps = {
  layers: { id: string; props: Record<string, unknown> }[];
  views?: { props: { controller: { doubleClickZoom?: boolean } } };
  getCursor?: (state: { isDragging: boolean }) => string;
  viewState: {
    longitude?: number;
    transitionDuration?: number;
    transitionInterpolator?: unknown;
    zoom?: number;
    minZoom?: number;
    maxZoom?: number;
    maxPitch?: number;
    pitch?: number;
    bearing?: number;
    position?: number[];
    onTransitionEnd?: () => void;
    onTransitionInterrupt?: () => void;
  };
  onViewStateChange: (change: {
    viewState: object;
    interactionState?: { inTransition?: boolean };
  }) => void;
  onResize: (size: { width: number; height: number }) => void;
  effects?: unknown[];
  _pickable?: boolean;
  onClick: (info: {
    object?: object | null;
    coordinate?: number[];
    layer?: { id: string };
  }) => void;
};
const deck: { props?: DeckProps } = {};
// deck.gl needs WebGL, so the component is shown with a stand-in that only keeps what it was given.
vi.mock('@deck.gl/react', () => ({
  default: (props: DeckProps) => {
    deck.props = props;
    return null;
  },
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLElement | undefined;
const unmount = () => {
  act(() => root?.unmount());
  container?.remove();
};
afterEach(() => {
  unmount();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function show(props: Partial<VectorMapProps> = {}) {
  // An earlier map of the same test goes first, so its timers and requests stop.
  unmount();
  container = document.createElement('div');
  root = createRoot(container);
  const element = createElement(VectorMap, {
    basemap: 'light',
    creditsHref: '#',
    initialViewState: { longitude: 121.4099, latitude: 23.6446, zoom: 14 },
    ...props,
  });
  await act(async () => root?.render(element));
}

describe('VectorMap with 3D off', () => {
  it('draws one flat basemap, with no building layers, and no tilt', async () => {
    await show();
    const layers = deck.props?.layers ?? [];
    expect(layers).toHaveLength(1);
    expect(layers[0]).toBeInstanceOf(BasemapLayer);
    expect(layers[0]).not.toBeInstanceOf(TerrainBasemapLayer);
    expect(
      drawnSources(layers[0].props.style as StyleSpecification),
    ).not.toContain('buildings');
    // The flat outlines are not handed over to the 3D buildings, so they draw at every zoom.
    const flat = (layers[0].props.style as StyleSpecification).layers.find(
      (layer) => layer.id === 'buildings',
    );
    expect(flat).toBeDefined();
    expect(flat).not.toHaveProperty('maxzoom');
    expect(deck.props?.viewState.maxPitch).toBe(0);
    expect(deck.props?._pickable).toBe(true);
    expect(layers[0].props.loadOptions).not.toHaveProperty('mvt');
    await show({ workerBaseUrl: '/map-workers' });
    expect(deck.props?.layers[0].props.loadOptions).toMatchObject({
      mvt: { workerUrl: '/map-workers/mvt-worker.js' },
    });
  });
});

describe('VectorMap style', () => {
  // The basemap is the first layer, or the second with the terrain under it.
  const styleOf = () =>
    deck.props?.layers.find((layer) => layer.props.style)?.props
      .style as StyleSpecification;
  const sourcesOf = () => drawnSources(styleOf());
  const dashed = () =>
    styleOf().layers.some(
      (layer) =>
        'line-dasharray' in ((layer as { paint?: object }).paint ?? {}),
    );

  it('draws no contour layers with contours off', async () => {
    await show({ contours: true });
    expect(sourcesOf()).toContain('contours');
    await show({ contours: false });
    expect(sourcesOf()).not.toContain('contours');
  });
  it('draws dashed lines solid with 3D on, and as they are with 3D off', async () => {
    await show({ threeD: false });
    expect(dashed()).toBe(true);
    await show({ threeD: true });
    expect(dashed()).toBe(false);
  });
  it('gives the basemap the same style object while the settings stay', async () => {
    await show();
    const first = deck.props?.layers[0].props.style;
    await act(async () =>
      root?.render(
        createElement(VectorMap, {
          basemap: 'light',
          creditsHref: '#',
          selectedId: 'x',
          initialViewState: {
            longitude: 121.4099,
            latitude: 23.6446,
            zoom: 14,
          },
        }),
      ),
    );
    expect(deck.props?.layers[0].props.style).toBe(first);
  });
});

// jsdom has no canvas: an area's fade picture is drawn on one that shows nothing.
beforeAll(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

describe('VectorMap view changes', () => {
  it("does not keep the controller's camera height, so the flat map is not raised after 3D", async () => {
    await show({ threeD: false });
    await act(async () =>
      deck.props?.onViewStateChange({
        viewState: {
          longitude: 121.5,
          latitude: 23.7,
          zoom: 15,
          position: [0, 0, 300],
        },
      }),
    );
    expect(deck.props?.viewState.position).toBeUndefined();
    expect(deck.props?.viewState).toMatchObject({ longitude: 121.5, zoom: 15 });
  });
  it('reports the view once it has a size, and the new view with its bounds on a move', async () => {
    const onViewChange = vi.fn();
    await show({ onViewChange });
    expect(onViewChange).not.toHaveBeenCalled();
    // deck.gl moves the view once while it starts, before it has a size.
    await act(async () =>
      deck.props?.onViewStateChange({
        viewState: { longitude: 121.4099, latitude: 23.6446, zoom: 14 },
      }),
    );
    expect(onViewChange).not.toHaveBeenCalled();
    await act(async () => deck.props?.onResize({ width: 800, height: 600 }));
    expect(onViewChange).toHaveBeenCalledTimes(1);
    expect(onViewChange.mock.calls[0][0]).toMatchObject({
      longitude: 121.4099,
      latitude: 23.6446,
      zoom: 14,
      width: 800,
      height: 600,
    });
    expect(onViewChange.mock.calls[0][0].bounds[2]).toBeGreaterThan(121.4099);
    await act(async () => deck.props?.onResize({ width: 900, height: 600 }));
    expect(onViewChange).toHaveBeenCalledTimes(2);
    expect(onViewChange.mock.calls[1][0]).toMatchObject({ width: 900 });
    expect(onViewChange.mock.calls[1][0].bounds[2]).toBeGreaterThan(
      onViewChange.mock.calls[0][0].bounds[2],
    );
    await act(async () =>
      deck.props?.onViewStateChange({
        viewState: { longitude: 121.5, latitude: 23.7, zoom: 15 },
      }),
    );
    const [view] = onViewChange.mock.calls[2];
    expect(view).toMatchObject({ longitude: 121.5, latitude: 23.7, zoom: 15 });
    const [west, south, east, north] = view.bounds;
    expect(west).toBeLessThan(121.5);
    expect(east).toBeGreaterThan(121.5);
    expect(south).toBeLessThan(23.7);
    expect(north).toBeGreaterThan(23.7);
  });
  it('jumps and reports when the asked view changes, and not when the same one is shown again', async () => {
    const onViewChange = vi.fn();
    const render = (longitude: number, transitionMs?: number) =>
      act(async () =>
        root?.render(
          createElement(VectorMap, {
            basemap: 'light',
            creditsHref: '#',
            onViewChange,
            initialViewState: {
              longitude,
              latitude: 23.6446,
              zoom: 14,
              transitionMs,
            },
          }),
        ),
      );
    await show({
      onViewChange,
      initialViewState: { longitude: 121.4, latitude: 23.6446, zoom: 14 },
    });
    await act(async () => deck.props?.onResize({ width: 800, height: 600 }));
    await act(async () =>
      deck.props?.onViewStateChange({
        viewState: { longitude: 121.9, latitude: 23.6446, zoom: 14, pitch: 0 },
      }),
    );
    onViewChange.mockClear();
    await render(121.4);
    expect(deck.props?.viewState.longitude).toBe(121.9);
    expect(onViewChange).not.toHaveBeenCalled();
    await render(121.6);
    expect(deck.props?.viewState.longitude).toBe(121.6);
    expect(onViewChange).toHaveBeenCalledTimes(1);
    expect(onViewChange.mock.calls[0][0]).toMatchObject({ longitude: 121.6 });
    expect(deck.props?.viewState.transitionInterpolator).toBeUndefined();
    // With transitionMs the jump flies; a change of transitionMs alone moves nothing.
    await render(121.7, 800);
    expect(deck.props?.viewState.transitionDuration).toBe(800);
    expect(deck.props?.viewState.transitionInterpolator).toBeInstanceOf(
      FlyToInterpolator,
    );
    await render(121.7, 500);
    expect(deck.props?.viewState.transitionDuration).toBe(800);
    // An instant jump after a flight does not fly.
    await render(121.8);
    expect(deck.props?.viewState.transitionInterpolator).toBeUndefined();
  });
  it('gives the zoom limits, cursor and double-click zoom to the view', async () => {
    await show({ minZoom: 8, maxZoom: 18 });
    expect(deck.props?.viewState).toMatchObject({ minZoom: 8, maxZoom: 18 });
    // Unset, the cursor is deck.gl's own; set, it is the page's, and it is given back once unset. Double-click zoom is on unless turned off.
    expect(deck.props?.getCursor?.({ isDragging: false })).toBe('grab');
    expect(deck.props?.views?.props.controller.doubleClickZoom).toBe(true);
    await show({ cursor: 'crosshair', doubleClickZoom: false });
    expect(deck.props?.getCursor?.({ isDragging: true })).toBe('crosshair');
    expect(deck.props?.views?.props.controller.doubleClickZoom).toBe(false);
    await act(async () =>
      root?.render(
        createElement(VectorMap, {
          basemap: 'light',
          creditsHref: '#',
          initialViewState: {
            longitude: 121.4099,
            latitude: 23.6446,
            zoom: 14,
          },
        }),
      ),
    );
    expect(deck.props?.getCursor?.({ isDragging: false })).toBe('grab');
    expect(deck.props?.getCursor?.({ isDragging: true })).toBe('grabbing');
  });
});

describe('VectorMap clicks', () => {
  const ticket = (id: string, position: [number, number]): SceneItem => ({
    id,
    component: 'teardrop-ticket-urgent',
    position,
    label: id,
  });
  const lone = ticket('ticket', [121.4, 23.6]);
  // deck.gl gives `onClick` the layer's datum, which for an icon layer is `{ item, sprite }`.
  const datum = (layer: string) =>
    (
      deck.props?.layers.find((l) => l.id === layer)?.props as {
        data: object[];
      }
    ).data[0];
  const click = async (
    props: Partial<VectorMapProps>,
    object: object | null | (() => object),
  ) => {
    await show({
      initialViewState: { longitude: 0, latitude: 0, zoom: 3 },
      ...props,
    });
    await act(async () => deck.props?.onResize({ width: 800, height: 600 }));
    await act(async () =>
      deck.props?.onClick({
        object: typeof object === 'function' ? object() : object,
        coordinate: [121.5, 23.7, 0],
      }),
    );
  };
  it('gives the position of a click on an empty spot or inside an area, and not of one on a ticket', async () => {
    const onMapClick = vi.fn();
    const onSelect = vi.fn();
    await click({ onMapClick, onSelect }, null);
    await click({ onMapClick, onSelect }, { id: 'zone', polygon: [] });
    expect(onMapClick.mock.calls).toEqual([[[121.5, 23.7]], [[121.5, 23.7]]]);
    expect(onSelect.mock.calls).toEqual([[null], [null]]);
    await click({ onMapClick, onSelect, items: [lone] }, () =>
      datum('overlay-teardrops'),
    );
    expect(onMapClick).toHaveBeenCalledTimes(2);
    expect(onSelect).toHaveBeenLastCalledWith('ticket');
    // A click inside an area closes a spread.
    const pile = [lone, ticket('same', [121.4, 23.6])];
    await click({ items: pile }, () => datum('overlay-clusters'));
    expect(
      deck.props?.layers.some((l) => l.id.startsWith('overlay-spread')),
    ).toBe(true);
    await act(async () =>
      deck.props?.onClick({
        object: { id: 'zone', polygon: [] },
        coordinate: [121.5, 23.7, 0],
      }),
    );
    expect(
      deck.props?.layers.some((l) => l.id.startsWith('overlay-spread')),
    ).toBe(false);
  });
  describe('on a cluster', () => {
    const apart = [lone, ticket('other', [121.41, 23.61])];
    const stacked = [lone, ticket('same', [121.4, 23.6])];
    const piles = [
      ...stacked,
      ticket('far1', [100, 40]),
      ticket('far2', [100, 40]),
    ];
    const tap = (props: Partial<VectorMapProps>) =>
      click(props, () => datum('overlay-clusters'));
    it('zooms to fit its members, no further than maxZoom, and neither selects nor reports a map click', async () => {
      const onSelect = vi.fn();
      const onMapClick = vi.fn();
      const onViewChange = vi.fn();
      await tap({ items: apart, onSelect, onMapClick, onViewChange });
      const view = deck.props?.viewState;
      expect(view?.longitude).toBeCloseTo(121.405);
      expect(view?.zoom).toBeGreaterThan(10);
      expect(onViewChange.mock.lastCall?.[0].zoom).toBe(view?.zoom);
      await tap({ items: apart, maxZoom: 12 });
      expect(deck.props?.viewState.zoom).toBe(12);
      expect(onSelect).not.toHaveBeenCalled();
      expect(onMapClick).not.toHaveBeenCalled();
      // The same fit is the exported one, which maxZoom caps.
      const size = { width: 800, height: 600 };
      const box: [number, number, number, number] = [
        121.4, 23.6, 121.41, 23.61,
      ];
      expect(fitBounds(size, box, { padding: 50 }).zoom).toBe(view?.zoom);
      expect(fitBounds(size, box, { maxZoom: 5 }).zoom).toBe(5);
      // Below the view's zoom, clusterMaxZoom leaves the two tickets as teardrops.
      await show({
        items: apart,
        clusterMaxZoom: 2,
        initialViewState: { longitude: 0, latitude: 0, zoom: 3 },
      });
      const drawn = (id: string) =>
        (deck.props?.layers.find((l) => l.id === id)?.props.data ??
          []) as unknown[];
      expect(drawn('overlay-clusters')).toEqual([]);
      expect(drawn('overlay-teardrops')).toHaveLength(2);
      // A zoom closes a spread.
      await tap({ items: stacked, maxZoom: 18 });
      const spread = () =>
        deck.props?.layers.filter((l) => l.id.startsWith('overlay-spread'));
      expect(spread()).toHaveLength(2);
      await act(async () =>
        deck.props?.onViewStateChange({
          viewState: { ...deck.props?.viewState, zoom: 4 },
        }),
      );
      expect(spread()).toEqual([]);
    });
    it("opens a guest's stack on one point instead of zooming, and spreads a stack outside the guest view where it is, its pins selectable until the map is tapped", async () => {
      const onSelect = vi.fn();
      await tap({ items: stacked, guestView: true, onSelect });
      expect(['ticket', 'same']).toContain(onSelect.mock.calls[0][0]);
      expect(deck.props?.viewState.zoom).toBe(3);
      // A guest's ticket cluster that is no single point but cannot split zooms, and never spreads.
      await tap({
        items: [lone, ticket('near', [121.4000001, 23.6])],
        guestView: true,
        maxZoom: 18,
      });
      expect(deck.props?.viewState.zoom).toBe(18);
      expect(
        deck.props?.layers.some((l) => l.id.startsWith('overlay-spread')),
      ).toBe(false);
      // A guest's pile of stations on one point does spread: only the tickets are kept together.
      const station = (id: string): SceneItem => ({
        id,
        component: 'teardrop-station',
        position: [121.4, 23.6],
      });
      await tap({
        items: [station('s1'), station('s2')],
        guestView: true,
        maxZoom: 18,
      });
      expect(
        deck.props?.layers.some((l) => l.id.startsWith('overlay-spread')),
      ).toBe(true);
      await tap({ items: piles, onSelect, maxZoom: 18 });
      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(deck.props?.viewState.zoom).toBe(3);
      // The spread's layers carry the cluster's point in their ids, so each spread has its own.
      const layer = (id: string) =>
        deck.props?.layers.find((l) => l.id.startsWith(id))?.props as {
          data: { item: { id: string; position: number[] } }[];
          transitions: Record<
            string,
            { duration: number; enter: () => number[] }
          >;
          getSourcePosition: number[];
          getTargetPosition: (pin: object) => number[];
        };
      const ids = () =>
        (deck.props?.layers ?? [])
          .map((l) => l.id)
          .filter((id) => id.startsWith('overlay-spread'));
      // The members stand around the stack's point, each with a leg to it, and the disc stays under them, faded.
      const pins = () => layer('overlay-spread-pins').data;
      expect(pins().map((d) => d.item.id)).toEqual(['ticket', 'same']);
      // The two stand 35 px either side of the stack's point, in the same row, and each leg starts at that point.
      const degrees =
        (35 * 360) / (512 * 2 ** (deck.props?.viewState.zoom ?? 0));
      const [east, west] = pins().map((d) => d.item.position);
      expect(east[0] - lone.position[0]).toBeCloseTo(degrees, 4);
      expect(west[0] - lone.position[0]).toBeCloseTo(-degrees, 4);
      expect(east[1]).toBeCloseTo(lone.position[1], 4);
      expect(west[1]).toBeCloseTo(lone.position[1], 4);
      expect(layer('overlay-spread-legs').data).toHaveLength(2);
      expect(layer('overlay-spread-legs').getSourcePosition[0]).toBeCloseTo(
        lone.position[0],
      );
      expect(layer('overlay-spread-legs').getSourcePosition[1]).toBeCloseTo(
        lone.position[1],
      );
      // Each leg ends at its pin (the legs' data are the pins themselves).
      const legs = layer('overlay-spread-legs');
      expect(
        (legs.data as unknown as object[]).map((pin) =>
          legs.getTargetPosition(pin),
        ),
      ).toEqual(pins().map((d) => d.item.position));
      expect(layer('overlay-clusters').data).toHaveLength(2);
      // Both glide out from the stack's point over 200 ms.
      for (const [id, attribute] of [
        ['overlay-spread-pins', 'getPosition'],
        ['overlay-spread-legs', 'getTargetPosition'],
      ]) {
        const glide = layer(id).transitions[attribute];
        expect(glide.duration).toBe(200);
        expect(glide.enter()[0]).toBeCloseTo(lone.position[0]);
        expect(glide.enter()[1]).toBeCloseTo(lone.position[1]);
      }
      // A tap on a pin selects it and leaves the spread open.
      await act(async () =>
        deck.props?.onClick({
          object: pins()[1],
          coordinate: [121.5, 23.7, 0],
        }),
      );
      expect(onSelect).toHaveBeenLastCalledWith('same');
      expect(pins()).toHaveLength(2);
      // Another pile spreading takes the first one's place with layers of its own.
      const first = ids();
      const clusters = layer('overlay-clusters').data as unknown as {
        item: { ids: string[] };
      }[];
      await act(async () =>
        deck.props?.onClick({
          object: clusters.find((c) => c.item.ids.includes('far1')),
          coordinate: [121.5, 23.7, 0],
        }),
      );
      expect(ids()).toHaveLength(2);
      expect(ids()).not.toEqual(first);
      expect(pins().map((d) => d.item.id)).toEqual(['far1', 'far2']);
      // A tap on the map closes it.
      await act(async () =>
        deck.props?.onClick({ object: null, coordinate: [121.5, 23.7, 0] }),
      );
      expect(ids()).toEqual([]);
      // A pile on one point spreads even where the map stops clustering early,
      await tap({ items: stacked, maxZoom: 18, clusterMaxZoom: 10 });
      expect(ids()).toHaveLength(2);
      // but a pile that splits before clusterMaxZoom is zoomed to, not spread.
      await tap({
        items: [lone, ticket('wide', [121.5, 23.7])],
        maxZoom: 18,
        clusterMaxZoom: 10,
      });
      expect(deck.props?.viewState.zoom).toBeGreaterThan(3);
      expect(ids()).toEqual([]);
      // Re-showing the same map keeps its spread open, where `show` would mount it again.
      const rerender = (items: SceneItem[], selectedId?: string) =>
        act(async () =>
          root?.render(
            createElement(VectorMap, {
              basemap: 'light',
              creditsHref: '#',
              initialViewState: { longitude: 0, latitude: 0, zoom: 3 },
              items,
              selectedId,
              maxZoom: 18,
            }),
          ),
        );
      // But a member going away closes it,
      await tap({ items: piles, maxZoom: 18 });
      expect(ids()).toHaveLength(2);
      await rerender(piles.slice(0, 1));
      expect(ids()).toEqual([]);
      // and so does the pile gaining one.
      await tap({ items: piles, maxZoom: 18 });
      expect(ids()).toHaveLength(2);
      await rerender([...piles, ticket('third', [121.4, 23.6])]);
      expect(ids()).toEqual([]);
      // and so does a member swapped for another at the same point,
      await tap({ items: piles, maxZoom: 18 });
      expect(ids()).toHaveLength(2);
      await rerender([
        piles[0],
        { ...piles[1], position: [100, 40] },
        ticket('swapped', [121.4, 23.6]),
      ]);
      expect(ids()).toEqual([]);
      // but a refresh that only re-orders the items leaves it open,
      const nearby = [
        ticket('n1', [121.40002377901713, 23.60004737247745]),
        ticket('n2', [121.40005926379688, 23.600031077144244]),
        ticket('n3', [121.40007742794839, 23.600012172934765]),
      ];
      await tap({ items: nearby, maxZoom: 18 });
      expect(ids()).toHaveLength(2);
      await rerender([...nearby].reverse());
      expect(ids()).toHaveLength(2);
      // and the whole pile moving with the same members closes it.
      await tap({ items: piles, maxZoom: 18 });
      expect(ids()).toHaveLength(2);
      await rerender([
        ...stacked.map((p) => ({
          ...p,
          position: [121.41, 23.61] as [number, number],
        })),
        ...piles.slice(stacked.length),
      ]);
      expect(ids()).toEqual([]);
      // Selecting one of its pins keeps it open: the item that was selected when it opened stays out of the pile.
      const trio = [...stacked, ticket('third', [121.4, 23.6])];
      await tap({ items: trio, selectedId: 'ticket', maxZoom: 18 });
      expect(pins().map((d) => d.item.id)).toEqual(['same', 'third']);
      await rerender(trio, 'same');
      expect(pins().map((d) => d.item.id)).toEqual(['same', 'third']);
    });
  });
});

// jsdom has no pointer events: a mouse event stands in, with the pointer's id set on it.
const fire = (
  type: string,
  target: EventTarget,
  x: number,
  y: number,
  pointerId?: number,
  button = 0,
) =>
  act(async () => {
    target.dispatchEvent(
      Object.assign(
        new MouseEvent(type, {
          bubbles: true,
          clientX: x,
          clientY: y,
          button,
        }),
        { pointerId },
      ),
    );
  });
describe('VectorMap draft point', () => {
  const at: [number, number] = [121.4099, 23.6446];
  const crosshair = () =>
    container?.querySelector<HTMLElement>('[title="拖曳可移動位置"]');
  const showDraft = async (props: Partial<VectorMapProps> = {}) => {
    await show({ draftPoint: at, ...props });
    await act(async () => deck.props?.onResize({ width: 800, height: 600 }));
  };

  it('draws the crosshair at the point, with the action above it, and not when the point is null', async () => {
    const error = vi.spyOn(console, 'error');
    await showDraft({
      draftPointAction: createElement('button', null, '確定'),
    });
    expect(crosshair()).not.toBeNull();
    // Four ticks in each of the two strokes, drawn without a duplicate-key warning.
    expect(crosshair()?.querySelectorAll('line')).toHaveLength(8);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
    expect(container?.querySelector('button')?.textContent).toBe('確定');
    const place = crosshair()?.parentElement?.style;
    expect(parseFloat(place?.left ?? '')).toBeCloseTo(400);
    expect(parseFloat(place?.top ?? '')).toBeCloseTo(300);
    await show({ draftPoint: null });
    expect(crosshair()).toBeNull();
  });
  it('reports the point it is dropped at, and a drag is not a move of the map', async () => {
    const onDraftPointChange = vi.fn();
    await showDraft({ onDraftPointChange });
    const grip = crosshair() as HTMLElement;
    await fire('pointerdown', grip, 400, 300);
    await fire('pointermove', window, 450, 300);
    expect(parseFloat(grip.parentElement?.style.left ?? '')).toBeCloseTo(450);
    // Another finger neither moves the point, nor cancels the drag, nor ends it.
    await fire('pointermove', window, 700, 300, 2);
    expect(parseFloat(grip.parentElement?.style.left ?? '')).toBeCloseTo(450);
    await fire('pointercancel', window, 450, 300, 2);
    await fire('pointermove', window, 460, 300);
    expect(parseFloat(grip.parentElement?.style.left ?? '')).toBeCloseTo(460);
    await fire('pointerup', window, 500, 300, 2);
    expect(onDraftPointChange).not.toHaveBeenCalled();
    await fire('pointerup', window, 500, 300);
    expect(onDraftPointChange).toHaveBeenCalledTimes(1);
    const [point] = onDraftPointChange.mock.calls[0];
    expect(point[0]).toBeGreaterThan(at[0]);
    expect(point[1]).toBeCloseTo(at[1], 3);
    // A press released without moving saves nothing.
    await fire('pointerdown', grip, 400, 300);
    await fire('pointerdown', grip, 400, 300, 3);
    await fire('pointerup', window, 400, 300, 3);
    await fire('pointerup', window, 400, 300);
    expect(onDraftPointChange).toHaveBeenCalledTimes(1);
    // A second pointer going down on the grip takes over from where the crosshair is: the first one's moves and release do nothing.
    const east = (n: number) =>
      (onDraftPointChange.mock.calls[n][0][0] - at[0]) / (point[0] - at[0]);
    await fire('pointerdown', grip, 400, 300);
    await fire('pointermove', window, 450, 300);
    await fire('pointerdown', grip, 450, 300, 3);
    await fire('pointermove', window, 480, 300);
    expect(parseFloat(grip.parentElement?.style.left ?? '')).toBeCloseTo(450);
    await fire('pointermove', window, 470, 300, 3);
    expect(parseFloat(grip.parentElement?.style.left ?? '')).toBeCloseTo(470);
    await fire('pointerup', window, 500, 300);
    await fire('pointerup', window, 470, 300, 3);
    expect(onDraftPointChange).toHaveBeenCalledTimes(2);
    // The first drop was 100 px east of the point, this one 70.
    expect(east(1)).toBeCloseTo(0.7, 3);
    // Released without moving, a take-over still drops the crosshair where it is.
    await fire('pointerdown', grip, 400, 300);
    await fire('pointermove', window, 450, 300);
    await fire('pointerdown', grip, 450, 300, 4);
    await fire('pointerup', window, 450, 300, 4);
    expect(onDraftPointChange).toHaveBeenCalledTimes(3);
    expect(east(2)).toBeCloseTo(0.5, 3);
    // A cancelled drag drops nothing and stops following the pointer; so does a point removed mid-drag.
    await fire('pointerdown', grip, 400, 300);
    await fire('pointermove', window, 450, 300);
    await fire('pointercancel', window, 450, 300);
    expect(parseFloat(grip.parentElement?.style.left ?? '')).toBeCloseTo(400);
    await fire('pointermove', window, 600, 300);
    expect(parseFloat(grip.parentElement?.style.left ?? '')).toBeCloseTo(400);
    await fire('pointerdown', grip, 400, 300);
    await show({ draftPoint: null });
    await fire('pointerup', window, 500, 300);
    expect(onDraftPointChange).toHaveBeenCalledTimes(3);
  });
  it('lets the point go when the user moves the map, or the page asks for another view', async () => {
    const onDraftPointChange = vi.fn();
    await showDraft({ onDraftPointChange });
    await act(async () =>
      deck.props?.onViewStateChange({
        viewState: { longitude: 121.5, latitude: 23.7, zoom: 15 },
      }),
    );
    expect(onDraftPointChange).toHaveBeenLastCalledWith(null);
    onDraftPointChange.mockClear();
    await act(async () =>
      root?.render(
        createElement(VectorMap, {
          basemap: 'light',
          creditsHref: '#',
          draftPoint: at,
          onDraftPointChange,
          initialViewState: { longitude: 121.6, latitude: 23.7, zoom: 15 },
        }),
      ),
    );
    expect(onDraftPointChange).toHaveBeenLastCalledWith(null);
  });
});

describe('VectorMap area popup', () => {
  const zone: SceneItem = {
    id: 'zone',
    component: 'area-team',
    position: [121.4, 23.6],
    label: '甲區',
    polygon: [
      [121.39, 23.59],
      [121.41, 23.59],
      [121.41, 23.61],
      [121.39, 23.61],
    ],
    popup: ['甲區', '一隊、二隊', '<b>備註</b>'],
  };
  const plain: SceneItem = { ...zone, id: 'plain', popup: undefined };
  const popup = () => container?.querySelector('[data-area-popup]');
  const datum = (layer: string) =>
    (
      deck.props?.layers.find((l) => l.id === layer)?.props as {
        data: object[];
      }
    ).data[0];
  const click = (object: object | null, layer?: string) =>
    act(async () =>
      deck.props?.onClick({
        object,
        layer: layer ? { id: layer } : undefined,
        coordinate: [121.4, 23.6, 0],
      }),
    );
  const showArea = async (item: SceneItem, props = {}) => {
    await show({ items: [item], ...props });
    await act(async () => deck.props?.onResize({ width: 800, height: 600 }));
  };

  it('opens from the label with its lines as text, and the body stays a map click', async () => {
    const onMapClick = vi.fn();
    await showArea(zone, { onMapClick });
    await click(datum('overlay-zones'), 'overlay-zones');
    expect(popup()).toBeNull();
    expect(onMapClick).toHaveBeenCalledTimes(1);
    await click(datum('overlay-area-labels'), 'overlay-area-labels');
    expect(
      Array.from(popup()?.firstElementChild?.children ?? []).map(
        (c) => c.textContent,
      ),
    ).toEqual(['甲區', '一隊、二隊', '<b>備註</b>']);
    expect(popup()?.querySelector('b')).toBeNull();
    expect(onMapClick).toHaveBeenCalledTimes(1);
    // It follows its area: new lines show, and it closes when the area goes.
    const showItems = (items?: SceneItem[]) =>
      act(async () =>
        root?.render(
          createElement(VectorMap, {
            basemap: 'light',
            creditsHref: '#',
            initialViewState: {
              longitude: 121.4099,
              latitude: 23.6446,
              zoom: 14,
            },
            items,
          }),
        ),
      );
    await showItems([{ ...zone, popup: ['甲區', '改過的備註'] }]);
    expect(popup()?.textContent).toContain('改過的備註');
    expect(popup()?.textContent).not.toContain('一隊、二隊');
    await showItems([]);
    expect(popup()).toBeNull();
    // An area with that id coming back does not bring it back.
    await showItems([zone]);
    expect(popup()).toBeNull();
    // Nor does the map being given no items at all.
    await click(datum('overlay-area-labels'), 'overlay-area-labels');
    expect(popup()).not.toBeNull();
    await showItems();
    expect(popup()).toBeNull();
    await showItems([zone]);
    expect(popup()).toBeNull();
  });
  it('opens nothing for an area without lines, whose label click is a map click', async () => {
    const onMapClick = vi.fn();
    await showArea(plain, { onMapClick });
    await click(datum('overlay-area-labels'), 'overlay-area-labels');
    expect(popup()).toBeNull();
    expect(onMapClick).toHaveBeenCalledTimes(1);
  });
  it('closes on a click elsewhere, on Escape and on its button, and only one is open', async () => {
    await show({ items: [zone, { ...zone, id: 'other', popup: ['乙區'] }] });
    const labels = (
      deck.props?.layers.find((l) => l.id === 'overlay-area-labels')?.props as {
        data: object[];
      }
    ).data;
    await click(labels[0], 'overlay-area-labels');
    await click(labels[1], 'overlay-area-labels');
    expect(container?.querySelectorAll('[data-area-popup]')).toHaveLength(1);
    expect(popup()?.textContent).toContain('乙區');
    await click(null);
    expect(popup()).toBeNull();
    await click(labels[0], 'overlay-area-labels');
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(popup()).toBeNull();
    await click(labels[0], 'overlay-area-labels');
    await act(async () =>
      popup()
        ?.querySelector('button')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true })),
    );
    expect(popup()).toBeNull();
  });
});

describe('VectorMap tilt limit after 3D', () => {
  const view = { longitude: 121.4099, latitude: 23.6446, zoom: 14 };
  const rerender = (threeD: boolean) =>
    act(async () =>
      root?.render(
        createElement(VectorMap, {
          basemap: 'light',
          creditsHref: '#',
          initialViewState: view,
          threeD,
        }),
      ),
    );
  const tiltedThenOff = async () => {
    await show({ threeD: true });
    await act(async () =>
      deck.props?.onViewStateChange({
        viewState: { ...view, pitch: 30, bearing: 40 },
      }),
    );
    await rerender(false);
  };

  it('allows no tilt once 3D is off from a flat view, and levels it out from a start deck.gl accepts, a turned one back to north', async () => {
    await show({ threeD: true });
    const before = deck.props?.viewState;
    expect(before?.maxPitch).toBe(60);
    await rerender(false);
    expect(deck.props?.viewState.maxPitch).toBe(0);
    // No level-out runs from a flat view, so a turn in a transition is stored facing north.
    await act(async () =>
      deck.props?.onViewStateChange({
        viewState: { ...deck.props?.viewState, bearing: -15 },
        interactionState: { inTransition: true },
      }),
    );
    expect(deck.props?.viewState.bearing).toBe(0);
    expect(() =>
      new LinearInterpolator(['pitch', 'bearing']).initializeProps(
        before ?? {},
        deck.props?.viewState ?? {},
      ),
    ).not.toThrow();
    // A turned view that is not tilted also turns back to north.
    await show({ threeD: true });
    await act(async () =>
      deck.props?.onViewStateChange({ viewState: { ...view, bearing: 40 } }),
    );
    expect(deck.props?.viewState.bearing).toBe(40);
    await rerender(false);
    expect(deck.props?.viewState.bearing).toBe(0);
    await act(async () => deck.props?.viewState.onTransitionEnd?.());
    // With 3D off, a view turned by hand is stored facing north.
    await act(async () =>
      deck.props?.onViewStateChange({ viewState: { ...view, bearing: 30 } }),
    );
    expect(deck.props?.viewState.bearing).toBe(0);
    // A turn in a transition of its own, such as a key pressed during another key's move, is stored facing north too.
    await act(async () =>
      deck.props?.onViewStateChange({
        viewState: { ...deck.props?.viewState, bearing: -15 },
        interactionState: { inTransition: true },
      }),
    );
    expect(deck.props?.viewState.bearing).toBe(0);
  });
  it('keeps the limit until the level-out ends, as it turns to north', async () => {
    await tiltedThenOff();
    expect(deck.props?.viewState.maxPitch).toBe(60);
    expect(deck.props?.viewState.bearing).toBe(0);
    // A frame of the level-out itself is kept as it is.
    await act(async () =>
      deck.props?.onViewStateChange({
        viewState: { ...deck.props?.viewState, bearing: 20 },
        interactionState: { inTransition: true },
      }),
    );
    expect(deck.props?.viewState.bearing).toBe(20);
    await act(async () => deck.props?.viewState.onTransitionEnd?.());
    expect(deck.props?.viewState.maxPitch).toBe(0);
  });
  it('drops the limit when a drag interrupts the level-out', async () => {
    await tiltedThenOff();
    expect(deck.props?.viewState.maxPitch).toBe(60);
    await act(async () =>
      deck.props?.onViewStateChange({
        viewState: { ...deck.props?.viewState, bearing: 20 },
        interactionState: { inTransition: true },
      }),
    );
    expect(deck.props?.viewState.bearing).toBe(20);
    // The event that interrupts still reports the transition, so the interrupt finishes the turn.
    await act(async () => deck.props?.viewState.onTransitionInterrupt?.());
    expect(deck.props?.viewState.maxPitch).toBe(0);
    expect(deck.props?.viewState.bearing).toBe(0);
    await act(async () =>
      deck.props?.onViewStateChange({
        viewState: { ...deck.props?.viewState, bearing: 20 },
        interactionState: { inTransition: true },
      }),
    );
    expect(deck.props?.viewState.bearing).toBe(0);
    // With 3D back on, an interrupt leaves the bearing alone.
    await rerender(true);
    await act(async () =>
      deck.props?.onViewStateChange({
        viewState: { ...deck.props?.viewState, bearing: 20 },
      }),
    );
    await act(async () => deck.props?.viewState.onTransitionInterrupt?.());
    expect(deck.props?.viewState.bearing).toBe(20);
  });
});

describe('VectorMap with 3D on', () => {
  it('draws the terrain and the basemap on it, with the buildings and a tilt of up to 60, and lights the light and dark basemaps by the sun', async () => {
    await show({ threeD: true });
    const layers = deck.props?.layers ?? [];
    expect(layers[0]).toBeInstanceOf(TerrainLayer);
    expect(layers[0].props.elevationData).toBe(
      '/api/v1/map/tile/terrain/dem/{z}/{x}/{y}',
    );
    expect(layers[1]).toBeInstanceOf(TerrainBasemapLayer);
    expect(drawnSources(layers[1].props.style as StyleSpecification)).toContain(
      'buildings',
    );
    // With 3D on, the flat outlines stop at the zoom where the extrusion starts.
    expect(
      (layers[1].props.style as StyleSpecification).layers.find(
        (layer) => layer.id === 'buildings',
      ),
    ).toHaveProperty('maxzoom', 15);
    expect(deck.props?.viewState.maxPitch).toBe(60);
    expect(deck.props?.viewState.pitch).toBe(0);
    expect(deck.props?._pickable).toBe(false);
    // The north-west sun lights the terrain of the light and dark basemaps; the satellite keeps deck.gl's default lights.
    const material = () =>
      (deck.props?.layers[0].props.material as { ambient: number }).ambient;
    for (const basemap of ['light', 'dark'] as const) {
      await show({ basemap, threeD: true });
      expect(deck.props?.effects, basemap).toHaveLength(1);
      expect(material(), basemap).toBe(0.5);
      const [sun] = deck.props?.effects as {
        directionalLights: { direction: number[] }[];
      }[];
      expect(sun.directionalLights[0].direction, basemap).toEqual([
        0.5,
        -0.5,
        -Math.SQRT1_2,
      ]);
    }
    await show({ basemap: 'satellite', threeD: true });
    expect(deck.props?.effects).toHaveLength(0);
    expect(material()).toBe(0.8);
  });
});

describe('VectorMap tile requests', () => {
  it('does not fetch the visible tiles again when the basemap or the contours switch', async () => {
    const tiles = [0, 1, 2].map(
      (n) => `http://localhost/api/v1/map/tile/vector/basemap/14/${n}/0`,
    );
    const tileFetch = vi.fn(async () => new Response(new Uint8Array([1])));
    vi.stubGlobal('fetch', tileFetch);
    const render = async (props: Partial<VectorMapProps>) => {
      await show(props);
      const { fetch } = deck.props?.layers[0].props.loadOptions as {
        fetch: typeof globalThis.fetch;
      };
      await Promise.all(tiles.map((tile) => fetch(tile)));
    };
    await render({ basemap: 'light' });
    expect(tileFetch).toHaveBeenCalledTimes(tiles.length);
    for (const props of [
      { basemap: 'dark' },
      { basemap: 'light' },
      { basemap: 'light', contours: false },
      { basemap: 'light', contours: true },
    ] as const) {
      await act(async () => root?.unmount());
      await render(props);
    }
    expect(tileFetch).toHaveBeenCalledTimes(tiles.length);
  });
});

describe('VectorMap credits', () => {
  const stubCredit = (failures = 0) => {
    let failed = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url !== '/api/v1/map/attribution/satellite'
          ? new Response(null, { status: 404 })
          : failed++ < failures
            ? new Response(null, { status: 500 })
            : Response.json({
                attribution_text: '© 內政部國土測繪中心',
                max_zoom: 12,
                source: 'nlsc',
              }),
      ),
    );
  };
  const flush = () => act(async () => undefined);
  const basemapStyle = () =>
    deck.props?.layers.find((layer) => layer.props.style)?.props
      .style as StyleSpecification;
  const photoMaxZoom = () =>
    basemapStyle().sources.photo as { maxzoom?: number; tiles?: string[] };

  it('ends the satellite basemap credits with the photo credit and the link the caller gave, giving up on a request not answered by the deadline and asking again, waiting longer each time and then every 30 s, while replies fail, and draws the photo from the source and to the zoom the answer gives', async () => {
    vi.useFakeTimers();
    stubCredit(4);
    // The first request is never answered; it is aborted at the deadline and asked again.
    let stalled: AbortSignal | undefined;
    vi.mocked(fetch).mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          stalled = init?.signal ?? undefined;
          stalled?.addEventListener('abort', () => reject(new Error('stall')));
        }),
    );
    await show({ basemap: 'satellite', creditsHref: '/sources' });
    await flush();
    await act(async () => vi.advanceTimersByTimeAsync(9999));
    expect(stalled?.aborted).toBe(false);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(stalled?.aborted).toBe(true);
    for (const wait of [1000, 2000, 4000, 30000, 30000]) {
      expect(container?.textContent).not.toContain('國土測繪中心');
      expect(drawnSources(basemapStyle())).not.toContain('photo');
      await act(async () => vi.advanceTimersByTimeAsync(wait));
    }
    expect(drawnSources(basemapStyle())).toContain('photo');
    expect(photoMaxZoom().maxzoom).toBe(12);
    expect(photoMaxZoom().tiles).toEqual([
      '/api/v1/map/tile/satellite/{z}/{x}/{y}?source=nlsc',
    ]);
    expect(container?.textContent).toBe(
      '© OpenStreetMap contributors, Overture Maps Foundation · Mapterhorn · Copernicus · © 內政部國土測繪中心 · 資料來源',
    );
    expect(container?.querySelector('a')?.getAttribute('href')).toBe(
      '/sources',
    );
  });

  it('has no photo credit on the light basemap', async () => {
    stubCredit();
    await show({
      basemap: 'light',
      creditsHref: '/sources',
      aboveCredits: createElement('i', null, '比例尺'),
    });
    await flush();
    // What the caller stands over the credits line comes first, in the same corner.
    expect(container?.textContent).toBe(
      '比例尺© OpenStreetMap contributors, Overture Maps Foundation · Mapterhorn · Copernicus · 資料來源',
    );
    expect(container?.querySelector('i')?.nextElementSibling?.textContent).toBe(
      '© OpenStreetMap contributors, Overture Maps Foundation · Mapterhorn · Copernicus · 資料來源',
    );
    // Past the zoom where the counties end, with 3D off, the Overture credit goes.
    await show({
      basemap: 'light',
      creditsHref: '/sources',
      initialViewState: { longitude: 121.4099, latitude: 23.6446, zoom: 16 },
    });
    await flush();
    expect(container?.textContent).toBe(
      '© OpenStreetMap contributors · Mapterhorn · Copernicus · 資料來源',
    );
    // Compact, only the phone's credit stays in the markup, at every width.
    await show({
      basemap: 'light',
      creditsHref: '/sources',
      compactCredits: true,
    });
    await flush();
    expect(container?.textContent).toBe(
      '© OpenStreetMap contributors · 資料來源',
    );
  });
});

describe('VectorMap area drawing', () => {
  const corners: [number, number][] = [
    [121.4, 23.63],
    [121.42, 23.63],
    [121.41, 23.65],
  ];
  // One screen pixel in degrees of longitude at the starting zoom.
  const px = 360 / (512 * 2 ** 14);
  const draw = async (props: Partial<VectorMapProps>) => {
    await show(props);
    await act(async () => deck.props?.onResize({ width: 800, height: 600 }));
  };
  const rerender = (props: Partial<VectorMapProps>) =>
    act(async () =>
      root?.render(
        createElement(VectorMap, {
          basemap: 'light',
          creditsHref: '#',
          initialViewState: {
            longitude: 121.4099,
            latitude: 23.6446,
            zoom: 14,
          },
          ...props,
        }),
      ),
    );
  const click = (
    [longitude, latitude]: [number, number],
    object: object | null = null,
  ) =>
    act(async () =>
      deck.props?.onClick({ object, coordinate: [longitude, latitude, 0] }),
    );
  const layer = (id: string) =>
    deck.props?.layers.find((l) => l.id === id)?.props as Record<
      string,
      unknown
    >;

  it('draws an open dashed line through two corners and a closed polygon from three, red while it crosses itself, with a circle on each corner', async () => {
    await draw({ drawArea: { points: corners.slice(0, 2), invalid: false } });
    expect(layer('overlay-area-edit-line')).toMatchObject({
      data: [corners.slice(0, 2)],
      getColor: [15, 23, 42, 255],
      getDashArray: [6, 6],
      pickable: false,
    });
    expect(layer('overlay-area-edit-vertices')).toMatchObject({
      data: corners.slice(0, 2),
      getRadius: 6,
      getFillColor: [255, 255, 255, 255],
      getLineColor: [15, 23, 42, 255],
      pickable: false,
    });
    await rerender({ drawArea: { points: corners, invalid: true } });
    expect(layer('overlay-area-edit-outline')).toMatchObject({
      data: [corners],
      getLineColor: [211, 47, 47, 255],
      getFillColor: [211, 47, 47, 46],
      getDashArray: [6, 6],
    });
    expect(layer('overlay-area-edit-vertices').getLineColor).toEqual([
      211, 47, 47, 255,
    ]);
    await rerender({ drawArea: { points: corners, invalid: false } });
    expect(layer('overlay-area-edit-outline').getLineColor).toEqual([
      15, 23, 42, 255,
    ]);
  });
  it('turns every click into a corner, even on a ticket, and picks nothing', async () => {
    const [onSelect, onMapClick, onChange] = [vi.fn(), vi.fn(), vi.fn()];
    const ticket: SceneItem = {
      id: 'ticket',
      component: 'teardrop-ticket-urgent',
      position: [121.4, 23.6],
    };
    await draw({
      items: [ticket],
      onSelect,
      onMapClick,
      drawArea: { points: corners.slice(0, 2), invalid: false, onChange },
    });
    expect(deck.props?._pickable).toBe(false);
    await click(corners[2], { id: 'ticket', item: ticket });
    expect(onChange).toHaveBeenCalledWith(corners);
    expect(onSelect).not.toHaveBeenCalled();
    expect(onMapClick).not.toHaveBeenCalled();
  });
  it('shows the outline only, and clicks stay map clicks, without onChange', async () => {
    const onMapClick = vi.fn();
    await draw({
      onMapClick,
      drawArea: { points: corners.slice(0, 2), invalid: false },
    });
    expect(layer('overlay-area-edit-line')).toBeDefined();
    await click(corners[2]);
    expect(onMapClick).toHaveBeenCalledWith(corners[2]);
  });
  describe('a quick repeat click on the last corner', () => {
    const last = corners[2];
    const [onChange, onFinish] = [vi.fn(), vi.fn()];
    // Adds the last corner by a click, then shows the outline with it, as the page does.
    const withCorners = async (invalid = false) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      onChange.mockClear();
      onFinish.mockClear();
      const drawArea = {
        points: corners.slice(0, 2),
        invalid,
        onChange,
        onFinish,
      };
      await draw({ drawArea });
      await click(last);
      await rerender({ drawArea: { ...drawArea, points: corners } });
      onChange.mockClear();
    };
    const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
    const near = (px_: number): [number, number] => [
      last[0] + px_ * px,
      last[1],
    ];
    it('finishes a valid outline of three corners, and adds nothing', async () => {
      await withCorners();
      later(100);
      await click(near(3));
      expect(onFinish).toHaveBeenCalledWith(corners);
      expect(onChange).not.toHaveBeenCalled();
    });
    it('does nothing while the outline crosses itself', async () => {
      await withCorners(true);
      later(100);
      await click(near(3));
      expect(onFinish).not.toHaveBeenCalled();
      expect(onChange).not.toHaveBeenCalled();
    });
    it('is a new corner after 500 ms or farther than 6 px, and a click on the last corner itself adds nothing', async () => {
      await withCorners();
      later(600);
      await click(near(3));
      expect(onFinish).not.toHaveBeenCalled();
      expect(onChange).toHaveBeenCalledTimes(1);
      later(100);
      await click(near(10));
      expect(onChange).toHaveBeenCalledTimes(2);
      later(600);
      await click(last);
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(onFinish).not.toHaveBeenCalled();
      // Two corners are nothing to finish: a quick repeat click does nothing.
      const two = {
        points: corners.slice(0, 1),
        invalid: false,
        onChange,
        onFinish,
      };
      await draw({ drawArea: two });
      await click(corners[1]);
      await rerender({ drawArea: { ...two, points: corners.slice(0, 2) } });
      onChange.mockClear();
      later(100);
      await click([corners[1][0] + 3 * px, corners[1][1]]);
      expect(onChange).not.toHaveBeenCalled();
      expect(onFinish).not.toHaveBeenCalled();
    });
  });
});

describe('VectorMap area editing', () => {
  const corners: [number, number][] = [
    [121.405, 23.64],
    [121.415, 23.64],
    [121.415, 23.65],
    [121.405, 23.65],
  ];
  const projector = new WebMercatorViewport({
    longitude: 121.4099,
    latitude: 23.6446,
    zoom: 14,
    width: 800,
    height: 600,
  });
  const handles = (kind: string) =>
    Array.from(
      container?.querySelectorAll<HTMLElement>(`[data-handle="${kind}"]`) ?? [],
    );
  const centre = (el: HTMLElement) => [
    parseFloat(el.style.left) + parseFloat(el.style.width) / 2,
    parseFloat(el.style.top) + parseFloat(el.style.height) / 2,
  ];
  const outline = () =>
    deck.props?.layers.find((l) => l.id === 'overlay-area-edit-outline')
      ?.props as { data: [number, number][][]; getLineColor: number[] };
  const edit = async (
    points: [number, number][],
    onChange = vi.fn(),
    invalid = false,
  ) => {
    await show({ editArea: { points, invalid, onChange } });
    await act(async () => deck.props?.onResize({ width: 800, height: 600 }));
    return onChange;
  };

  it('puts a handle on each corner and a 「+」 on each edge, and draws nothing under three corners; invalid colours the outline and the borders', async () => {
    await edit(corners);
    expect(deck.props?._pickable).toBe(false);
    expect(handles('corner')).toHaveLength(4);
    expect(handles('midpoint')).toHaveLength(4);
    // The handles are clipped to the map.
    expect(handles('corner')[0].parentElement?.style.overflow).toBe('hidden');
    // The corners come last, so they are painted over the 「+」 handles.
    expect(
      handles('midpoint')[3].compareDocumentPosition(handles('corner')[0]) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const [x, y] = projector.project(corners[2]);
    expect(centre(handles('corner')[2])[0]).toBeCloseTo(x);
    expect(centre(handles('corner')[2])[1]).toBeCloseTo(y);
    const [mx, my] = projector.project([
      (corners[3][0] + corners[0][0]) / 2,
      (corners[3][1] + corners[0][1]) / 2,
    ]);
    expect(centre(handles('midpoint')[3])[0]).toBeCloseTo(mx);
    expect(centre(handles('midpoint')[3])[1]).toBeCloseTo(my);
    expect(handles('midpoint')[0].textContent).toBe('+');
    expect(outline().data).toEqual([corners]);
    expect(outline().getLineColor).toEqual([15, 23, 42, 255]);
    expect(handles('corner')[0].style.borderColor).toBe('#0f172a');
    await edit(corners, vi.fn(), true);
    expect(outline().getLineColor).toEqual([211, 47, 47, 255]);
    expect(handles('corner')[0].style.borderColor).toBe('#d32f2f');
    await edit(corners.slice(0, 2));
    expect(outline()).toBeUndefined();
    expect(handles('corner')).toHaveLength(0);
    expect(handles('midpoint')).toHaveLength(0);
  });
  it('reports the corners once a handle is let go, none while it is dragged, and the outline follows; kept corners put the handle back', async () => {
    const onChange = await edit(corners);
    const [x, y] = projector.project(corners[0]);
    // Another button than the main one starts no drag.
    await fire('pointerdown', handles('corner')[0], x, y, undefined, 2);
    await fire('pointermove', window, x + 40, y);
    await fire('pointerup', window, x + 40, y);
    expect(onChange).not.toHaveBeenCalled();
    expect(outline().data).toEqual([corners]);
    await fire('pointerdown', handles('corner')[0], x, y);
    await fire('pointermove', window, x + 40, y);
    expect(onChange).not.toHaveBeenCalled();
    expect(outline().data[0][0][0]).toBeGreaterThan(corners[0][0]);
    expect(outline().data[0].slice(1)).toEqual(corners.slice(1));
    expect(centre(handles('corner')[0])[0]).toBeCloseTo(x + 40);
    await fire('pointerup', window, x + 40, y);
    expect(onChange).toHaveBeenCalledTimes(1);
    const [next] = onChange.mock.calls[0];
    expect(next).toHaveLength(4);
    expect(next[0][0]).toBeGreaterThan(corners[0][0]);
    expect(next.slice(1)).toEqual(corners.slice(1));
    expect(outline().data).toEqual([corners]);
    expect(centre(handles('corner')[0])[0]).toBeCloseTo(x);
    // A cancelled drag gives the outline back and reports nothing.
    await fire('pointerdown', handles('corner')[0], x, y);
    await fire('pointermove', window, x + 40, y);
    expect(outline().data).not.toEqual([corners]);
    await fire('pointercancel', window, x + 40, y);
    expect(outline().data).toEqual([corners]);
    expect(onChange).toHaveBeenCalledTimes(1);
    // Fewer than three corners while the pointer is down clears the dragged outline.
    const render = (points: [number, number][]) =>
      act(async () =>
        root?.render(
          createElement(VectorMap, {
            basemap: 'light',
            creditsHref: '#',
            initialViewState: {
              longitude: 121.4099,
              latitude: 23.6446,
              zoom: 14,
            },
            editArea: { points, invalid: false, onChange },
          }),
        ),
      );
    await fire('pointerdown', handles('corner')[0], x, y);
    await fire('pointermove', window, x + 40, y);
    await render(corners.slice(0, 2));
    await render(corners);
    expect(outline().data).toEqual([corners]);
  });
  it('removes a corner by a click with four, not with three, and not right after a drag', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const onChange = await edit(corners);
    const [x, y] = projector.project(corners[1]);
    await fire('pointerdown', handles('corner')[1], x, y);
    await fire('pointermove', window, x + 40, y);
    await fire('pointerup', window, x + 40, y);
    await fire('click', handles('corner')[1], x + 40, y);
    expect(onChange).toHaveBeenCalledTimes(1);
    // A corner dragged away and back to its start stays: that is a drag, not a click.
    await fire('pointerdown', handles('corner')[1], x, y);
    await fire('pointermove', window, x + 40, y);
    await fire('pointermove', window, x, y);
    await fire('pointerup', window, x, y);
    await fire('click', handles('corner')[1], x, y);
    expect(onChange).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 100);
    // A press that moves 2 px is still a click.
    await fire('pointerdown', handles('corner')[1], x, y);
    await fire('pointermove', window, x + 2, y);
    await fire('pointerup', window, x + 2, y);
    await fire('click', handles('corner')[1], x, y);
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith([
      corners[0],
      corners[2],
      corners[3],
    ]);
    const three = await edit(corners.slice(0, 3));
    await fire('click', handles('corner')[0], x, y);
    expect(three).not.toHaveBeenCalled();
  });
  it('adds a corner at the middle of an edge by a click on its 「+」, after the edge’s first corner', async () => {
    const onChange = await edit(corners);
    await fire('click', handles('midpoint')[1], 0, 0);
    expect(onChange).toHaveBeenCalledWith([
      corners[0],
      corners[1],
      [
        (corners[1][0] + corners[2][0]) / 2,
        (corners[1][1] + corners[2][1]) / 2,
      ],
      corners[2],
      corners[3],
    ]);
  });
});
