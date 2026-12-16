// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
import {
  fitBounds,
  type SceneItem,
  type VectorMapProps,
} from '@rescue-frontend/map';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  RescueMapControllerValue,
  RescueMapHandle,
  RescueMapLocationCell,
  RescueMapMarkerItem,
  RescueMapPublicZone,
} from '../../types';
import { createMapViewportStore } from '../../viewport-store';
import { VectorMapCanvas } from '.';
import { scaleBar, sameInAddress, toVectorZoom, fromVectorZoom } from './view';

const vectorMap: { props?: VectorMapProps } = {};
// deck.gl needs WebGL, so the canvas is shown with a stand-in for the vector map that keeps what it was given.
vi.mock('@rescue-frontend/map', () => ({
  fitBounds: vi.fn(() => ({ longitude: 121.5, latitude: 23.5, zoom: 12.5 })),
  VectorMap: (props: VectorMapProps) => {
    vectorMap.props = props;
    return props.aboveCredits ?? null;
  },
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLElement | undefined;
// jsdom has no WebGL, so the canvas is given a context unless a test takes it away.
const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');
beforeEach(() => {
  getContext.mockReturnValue({} as RenderingContext);
});
const unmount = () => {
  act(() => root?.unmount());
  container?.remove();
};
afterEach(() => {
  unmount();
  vi.useRealTimers();
});

const marker = (
  id: string,
  extra: Partial<RescueMapMarkerItem> = {},
): RescueMapMarkerItem => ({
  id,
  title: `標題${id}`,
  subtitle: '',
  position: [23.6, 121.4],
  label: '',
  variant: 'urgent-ticket',
  detailType: 'ticket',
  ...extra,
});
const cell: RescueMapLocationCell = {
  id: 'cell:abc',
  cell: 'abc',
  detailType: 'cell',
  position: [23.65, 121.41],
  variant: 'urgent-ticket',
  count: 3,
  members: [],
};
const ring = [
  [23.6, 121.4],
  [23.6, 121.5],
  [23.7, 121.5],
];
const hole = [
  [23.62, 121.45],
  [23.62, 121.46],
  [23.63, 121.46],
];
const zone = (
  id: string,
  kind: RescueMapPublicZone['kind'],
  extra: Partial<RescueMapPublicZone> = {},
): RescueMapPublicZone => ({
  id,
  name: id,
  polygons: [[ring as [number, number][]]],
  kind,
  teams: [],
  ...extra,
});

const controller = (
  extra: Partial<RescueMapControllerValue> = {},
): RescueMapControllerValue =>
  ({
    baseLayer: 'osm',
    markers: [],
    closureAreas: [],
    publicZones: [],
    dataType: 'ticket',
    initialView: { center: [23.6, 121.4], zoom: 15 },
    setViewportState: vi.fn(),
    ...extra,
  }) as unknown as RescueMapControllerValue;

async function show(
  props: Partial<Parameters<typeof VectorMapCanvas>[0]> = {},
) {
  unmount();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root?.render(
      createElement(VectorMapCanvas, {
        controller: controller(),
        onMarkerClick: vi.fn(),
        locationCells: [],
        ...props,
      }),
    ),
  );
}
const items = () => vectorMap.props?.items as SceneItem[];

describe('the scene the canvas hands the vector map', () => {
  it('draws a ticket by its variant, a station by its type, an open building with its count, and no coarse ticket', async () => {
    await show({
      controller: controller({
        markers: [
          marker('t1', {
            ticketMeta: {
              priority: 'high',
              taskType: 'rescue',
              status: 'in_progress',
            },
          }),
          marker('t2', { variant: 'in-progress' }),
          marker('s1', {
            detailType: 'station',
            variant: 'resource-station',
            stationMeta: { type: 'water' },
          }),
          marker('sp1', {
            pin: { shape: 'square', count: 2, dimmed: true },
          }),
          marker('b1', {
            building: { uuid: 'u', ticketCount: 4, shortfall: null },
          }),
          marker('b2', {
            building: { uuid: 'u2', ticketCount: null, shortfall: null },
          }),
          marker('coarse', { locationCell: 'abc' }),
        ],
        selectedMarkerId: 't1',
      }),
    });
    expect(items()).toEqual([
      expect.objectContaining({
        id: 't1',
        component: 'teardrop-ticket-urgent',
        position: [121.4, 23.6],
        label: '標題t1',
        priority: 'high',
        taskType: 'rescue',
        status: '處理中',
      }),
      expect.objectContaining({
        id: 't2',
        component: 'teardrop-ticket-in-progress',
        status: undefined,
      }),
      expect.objectContaining({
        id: 's1',
        component: 'teardrop-station',
        stationType: 'water',
      }),
      expect.objectContaining({
        id: 'sp1',
        component: 'teardrop-building',
        tickets: 2,
        dimmed: true,
      }),
      expect.objectContaining({
        id: 'b1',
        component: 'teardrop-building',
        tickets: 4,
      }),
      // A guest is given no counts.
      expect.objectContaining({
        id: 'b2',
        component: 'teardrop-building',
        tickets: 0,
      }),
    ]);
    expect(vectorMap.props?.selectedId).toBe('t1');
    expect(vectorMap.props?.guestView).toBe(false);
    // With no selection in the controller, the pin marked selected is the open one; the controller's wins.
    const markers = [marker('t1'), marker('t2', { pin: { selected: true } })];
    await show({ controller: controller({ markers }) });
    expect(vectorMap.props?.selectedId).toBe('t2');
    await show({ controller: controller({ markers, selectedMarkerId: 't1' }) });
    expect(vectorMap.props?.selectedId).toBe('t1');
  });

  it("draws a guest's cell as one ticket for each of its tickets at its centre, in the guest view", async () => {
    await show({ locationCells: [cell] });
    expect(items().map((i) => i.id)).toEqual([
      'cell:abc#0',
      'cell:abc#1',
      'cell:abc#2',
    ]);
    expect(items()[0]).toMatchObject({
      component: 'teardrop-ticket-urgent',
      position: [121.41, 23.65],
    });
    expect(vectorMap.props?.guestView).toBe(true);
  });

  it('draws the areas: a 危險區, a 責任區 of two parts, a 標示區 and one the public cannot see, with the label and popup on the first part, and the popup only when the label opens one', async () => {
    await show({
      controller: controller({
        closureAreas: [
          {
            id: 'h',
            name: null,
            polygons: [[ring, hole]],
            highlighted: true,
          },
        ] as never,
        publicZones: [
          zone('team', 'team_zone', {
            teams: ['甲隊'],
            comment: '備註',
            polygons: [[ring], [ring]] as never,
            dimmed: true,
          }),
          zone('mark', 'mark_zone', { isPublic: true }),
          zone('secret', 'mark_zone', { isPublic: false }),
        ],
      }),
    });
    expect(items().map((i) => i.component)).toEqual([
      'area-hazard',
      'area-team',
      'area-team',
      'area-mark',
      'area-mark-hidden',
    ]);
    expect(items()[0]).toMatchObject({
      polygon: [
        [121.4, 23.6],
        [121.5, 23.6],
        [121.5, 23.7],
      ],
      holes: [
        [
          [121.45, 23.62],
          [121.46, 23.62],
          [121.46, 23.63],
        ],
      ],
      label: '危險區',
      popup: undefined,
    });
    expect(items()[0]).toMatchObject({ highlighted: true, dimmed: undefined });
    expect(items()[1]).toMatchObject({ highlighted: undefined, dimmed: true });
    expect(items()[1].holes).toEqual([]);
    expect(items()[1]).toMatchObject({
      label: '責任區・team',
      popup: ['責任區・team', '負責：甲隊', '備註'],
    });
    // A part after the first draws unlabelled, so an area is labelled once.
    expect(items()[2].label).toBeUndefined();
    expect(items()[2].popup).toBeUndefined();
    expect(items()[3].popup).toBeUndefined();
  });
});

describe('what a click gives back', () => {
  it('a marker, a cell of a guest stack, and the map position as [lat, lng]', async () => {
    const onMarkerClick = vi.fn();
    const onLocationCellClick = vi.fn();
    const onMapClick = vi.fn();
    const t1 = marker('t1');
    await show({
      controller: controller({ markers: [t1] }),
      locationCells: [cell],
      onMarkerClick,
      onLocationCellClick,
      onMapClick,
    });
    vectorMap.props?.onSelect?.('t1');
    vectorMap.props?.onSelect?.('cell:abc#1');
    vectorMap.props?.onSelect?.(null);
    vectorMap.props?.onMapClick?.([121.5, 23.7]);
    expect(onMarkerClick).toHaveBeenCalledExactlyOnceWith(t1);
    expect(onLocationCellClick).toHaveBeenCalledExactlyOnceWith(cell);
    expect(onMapClick).toHaveBeenCalledExactlyOnceWith([23.7, 121.5]);
  });

  it('a draft point or an outline as [lng, lat] there and {lat, lng} or [lat, lng] back, and null both ways', async () => {
    const draft = {
      points: [
        [23.6, 121.4],
        [23.7, 121.5],
      ] as [number, number][],
      invalid: true,
    };
    const onDraftPointChange = vi.fn();
    const draftPointAction = createElement('button', null, '清除');
    await show({
      draftPoint: { lat: 23.7, lng: 121.5 },
      onDraftPointChange,
      draftPointAction,
    });
    expect(vectorMap.props?.draftPoint).toEqual([121.5, 23.7]);
    expect(vectorMap.props?.draftPointAction).toBe(draftPointAction);
    vectorMap.props?.onDraftPointChange?.([121.6, 23.8]);
    vectorMap.props?.onDraftPointChange?.(null);
    expect(onDraftPointChange.mock.calls).toEqual([
      [{ lat: 23.8, lng: 121.6 }],
      [null],
    ]);
    await show({ draftPoint: null });
    expect(vectorMap.props?.draftPoint).toBeNull();
    const onChange = vi.fn();
    const onFinish = vi.fn();
    await show({ draftArea: { ...draft, drawing: { onChange, onFinish } } });
    expect(vectorMap.props?.drawArea).toMatchObject({
      points: [
        [121.4, 23.6],
        [121.5, 23.7],
      ],
      invalid: true,
    });
    vectorMap.props?.drawArea?.onChange?.([[121.6, 23.8]]);
    vectorMap.props?.drawArea?.onFinish?.([[121.6, 23.8]]);
    expect(onChange).toHaveBeenCalledExactlyOnceWith([[23.8, 121.6]]);
    expect(onFinish).toHaveBeenCalledExactlyOnceWith();
    // Without the page's handlers the outline is only shown.
    await show({ draftArea: draft });
    expect(vectorMap.props?.drawArea?.onChange).toBeUndefined();
    expect(vectorMap.props?.drawArea?.onFinish).toBeUndefined();
    await show({ editArea: { ...draft, onChange } });
    expect(vectorMap.props?.drawArea).toBeUndefined();
    expect(vectorMap.props?.editArea).toMatchObject({
      points: [
        [121.4, 23.6],
        [121.5, 23.7],
      ],
      invalid: true,
    });
    vectorMap.props?.editArea?.onChange([[121.7, 23.9]]);
    expect(onChange).toHaveBeenLastCalledWith([[23.9, 121.7]]);
    await show();
    expect(vectorMap.props?.editArea).toBeUndefined();
  });
});

describe("the view, in Leaflet's zoom outside the map", () => {
  const report = (longitude: number, latitude: number, zoom: number) =>
    act(async () =>
      vectorMap.props?.onViewChange?.({
        longitude,
        latitude,
        zoom,
        width: 800,
        height: 600,
        bounds: [longitude - 1, latitude - 1, longitude + 1, latitude + 1],
      }),
    );

  it('opens at the stored view, converted, with the zoom limits, and takes the page’s cursor, double-click zoom, cluster zoom and credits', async () => {
    const viewportStore = createMapViewportStore({
      position: { center: [23.5, 121.3], zoom: 16 },
    });
    await show({ viewportStore });
    expect(toVectorZoom(16)).toBe(15);
    expect(vectorMap.props?.initialViewState).toEqual({
      longitude: 121.3,
      latitude: 23.5,
      zoom: 15,
    });
    expect(vectorMap.props).toMatchObject({
      minZoom: 6,
      maxZoom: 17,
      cursor: undefined,
      doubleClickZoom: true,
      clusterMaxZoom: undefined,
      compactCredits: undefined,
    });
    await show({
      cursor: 'crosshair',
      disableDoubleClickZoom: true,
      clusterMaxZoom: 14,
      compactCredits: true,
    });
    expect(vectorMap.props).toMatchObject({
      cursor: 'crosshair',
      doubleClickZoom: false,
      clusterMaxZoom: 13,
      compactCredits: true,
    });
    await show({ clusterMaxZoom: 14, editingArea: true });
    expect(vectorMap.props?.clusterMaxZoom).toBe(-1);
  });

  it('draws the basemap of the controller’s layer, flat', async () => {
    await show({ controller: controller({ baseLayer: 'nlsc' }) });
    expect(vectorMap.props).toMatchObject({
      basemap: 'satellite',
      workerBaseUrl: '/map-workers',
    });
    expect(vectorMap.props?.threeD).toBeUndefined();
    await show({ controller: controller({ baseLayer: 'dark' }) });
    expect(vectorMap.props).toMatchObject({ basemap: 'dark' });
  });

  it('opens at the initial view without a stored one', async () => {
    await show();
    expect(vectorMap.props?.initialViewState).toEqual({
      longitude: 121.4,
      latitude: 23.6,
      zoom: 14,
    });
  });

  it('keeps the map where it is when the address hands back its view rounded, and follows another', async () => {
    const viewportStore = createMapViewportStore({});
    await show({ viewportStore });
    await report(121.123456789, 23.987654321, 14.123456);
    const held = { ...vectorMap.props?.initialViewState };
    expect(held).toEqual({
      longitude: 121.123456789,
      latitude: 23.987654321,
      zoom: 14.123456,
    });
    await act(async () =>
      viewportStore.setState({
        position: { center: [23.9876543, 121.1234568], zoom: 15.12 },
      }),
    );
    expect(vectorMap.props?.initialViewState).toEqual(held);
    await act(async () =>
      viewportStore.setState({
        position: { center: [23.1, 121.2], zoom: 12 },
      }),
    );
    expect(vectorMap.props?.initialViewState).toEqual({
      longitude: 121.2,
      latitude: 23.1,
      zoom: 11,
    });
  });

  it('tells a view that is the same in the address from one that is not', () => {
    const a = { longitude: 121.12345678, latitude: 23.1, zoom: 14.001 };
    expect(sameInAddress(a, { ...a, longitude: 121.12345679 })).toBe(true);
    expect(sameInAddress(a, { ...a, longitude: 121.1235 })).toBe(false);
    expect(sameInAddress(a, { ...a, zoom: 14.02 })).toBe(false);
  });

  it('writes the opening view to the controller at once and not to the page, and later moves to both after 250 ms, with the zoom in Leaflet steps', async () => {
    vi.useFakeTimers();
    const c = controller();
    const onViewChange = vi.fn();
    await show({ controller: c, onViewChange });
    expect(fromVectorZoom(13)).toBe(14);
    await report(121.5, 23.7, 13);
    expect(c.setViewportState).toHaveBeenCalledExactlyOnceWith({
      center: [23.7, 121.5],
      zoom: 14,
      bbox: [120.5, 22.7, 122.5, 24.7],
    });
    expect(onViewChange).not.toHaveBeenCalled();
    // The same view with other bounds is a resize: the controller follows it, the page is not told.
    await act(async () =>
      vectorMap.props?.onViewChange?.({
        longitude: 121.5,
        latitude: 23.7,
        zoom: 13,
        width: 800,
        height: 600,
        bounds: [121, 23, 122, 24],
      }),
    );
    await act(async () => vi.advanceTimersByTimeAsync(250));
    expect(c.setViewportState).toHaveBeenLastCalledWith({
      center: [23.7, 121.5],
      zoom: 14,
      bbox: [121, 23, 122, 24],
    });
    expect(onViewChange).not.toHaveBeenCalled();
    await report(121.6, 23.7, 13);
    await report(121.6, 23.8, 13);
    await act(async () => vi.advanceTimersByTimeAsync(249));
    expect(c.setViewportState).toHaveBeenCalledTimes(2);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(c.setViewportState).toHaveBeenCalledTimes(3);
    expect(c.setViewportState).toHaveBeenLastCalledWith({
      center: [23.8, 121.6],
      zoom: 14,
      bbox: [120.6, 22.8, 122.6, 24.8],
    });
    expect(onViewChange).toHaveBeenCalledExactlyOnceWith({
      center: [23.8, 121.6],
      zoom: 14,
    });
  });
});

describe('the zoom buttons and the scale line', () => {
  const press = (title: string) =>
    act(async () =>
      container
        ?.querySelector<HTMLButtonElement>(`button[title="${title}"]`)
        ?.click(),
    );

  it('are not drawn unless asked for', async () => {
    await show();
    expect(container?.querySelector('button')).toBeNull();
  });

  it('move the view one whole step, no further than the limits', async () => {
    await show({ showZoomControl: true });
    await press('放大');
    expect(vectorMap.props?.initialViewState?.zoom).toBe(15);
    await press('縮小');
    await press('縮小');
    expect(vectorMap.props?.initialViewState?.zoom).toBe(13);
    const disabled = (title: string) =>
      container?.querySelector<HTMLButtonElement>(`button[title="${title}"]`)
        ?.disabled;
    expect([disabled('放大'), disabled('縮小')]).toEqual([false, false]);
    for (let n = 0; n < 12; n++) await press('縮小');
    expect(vectorMap.props?.initialViewState?.zoom).toBe(6);
    expect([disabled('放大'), disabled('縮小')]).toEqual([false, true]);
    for (let n = 0; n < 12; n++) await press('放大');
    expect(vectorMap.props?.initialViewState?.zoom).toBe(17);
    expect([disabled('放大'), disabled('縮小')]).toEqual([true, false]);
  });

  it("measures the scale line as Leaflet's does", () => {
    expect(scaleBar(0, 10, 120)).toEqual({ width: 65, label: '10 km' });
    expect(scaleBar(23.6, 18, 120)).toEqual({ width: 91, label: '50 m' });
  });

  it('writes the scale line of the view in the corner when asked for', async () => {
    await show({ showScale: true });
    expect(container?.textContent).toMatch(/\d+ (m|km)$/);
    expect(vectorMap.props?.aboveCredits).toBeTruthy();
    await show({ showScale: false });
    expect(vectorMap.props?.aboveCredits).toBeFalsy();
  });

  it('shows a notice in place of the map without WebGL 2, with the link to the list only when asked for', async () => {
    getContext.mockReturnValue(null);
    vectorMap.props = undefined;
    const withList = {
      controller: controller({ dataType: 'ticket', subDataTypes: ['pending'] }),
    };
    await show(withList);
    expect(vectorMap.props).toBeUndefined();
    expect(container?.textContent).toContain('需要 WebGL 2');
    expect(container?.querySelector('a')).toBeNull();
    await show({ ...withList, listLink: true });
    expect(container?.querySelector('a')?.getAttribute('href')).toBe(
      '/list/ticket/pending',
    );
  });
});

describe('the handle a page steers the map with', () => {
  const open = async () => {
    vi.useFakeTimers();
    const onMapReady = vi.fn<(handle: RescueMapHandle) => void>();
    await show({ onMapReady });
    const opening = {
      longitude: 121.4,
      latitude: 23.6,
      zoom: 13,
      width: 800,
      height: 600,
      bounds: [121, 23, 122, 24] as [number, number, number, number],
    };
    await act(async () => vectorMap.props?.onViewChange?.(opening));
    return { onMapReady, opening };
  };

  it('is handed over once, at the opening view, and reads the reported view in Leaflet’s zoom', async () => {
    const { onMapReady, opening } = await open();
    await act(async () =>
      vectorMap.props?.onViewChange?.({ ...opening, zoom: 14 }),
    );
    expect(onMapReady).toHaveBeenCalledTimes(1);
    expect(onMapReady.mock.calls[0][0].view()).toEqual({
      center: [23.6, 121.4],
      zoom: 15,
      west: 121,
      south: 23,
      east: 122,
      north: 24,
      width: 800,
      height: 600,
    });
  });

  it('moves to a centre, or to bounds within the zoom limits, jumping or flying', async () => {
    const { onMapReady } = await open();
    const handle = onMapReady.mock.calls[0][0];
    await act(async () =>
      handle.move({ center: [23.7, 121.5], zoom: 16 }, { duration: 500 }),
    );
    expect(vectorMap.props?.initialViewState).toEqual({
      longitude: 121.5,
      latitude: 23.7,
      zoom: 15,
      transitionMs: 500,
    });
    await act(async () =>
      handle.move({ bounds: [121, 23, 122, 24], padding: 20, maxZoom: 15 }),
    );
    expect(fitBounds).toHaveBeenCalledWith(
      expect.objectContaining({ width: 800, height: 600 }),
      [121, 23, 122, 24],
      { padding: 20, maxZoom: 14 },
    );
    expect(vectorMap.props?.initialViewState).toEqual({
      longitude: 121.5,
      latitude: 23.5,
      zoom: 12.5,
    });
    await act(async () => handle.move({ center: [23.7, 121.5], zoom: 40 }));
    expect(vectorMap.props?.initialViewState?.zoom).toBe(17);
    await act(async () => handle.move({ bounds: [121, 23, 122, 24] }));
    expect(fitBounds).toHaveBeenLastCalledWith(
      expect.anything(),
      [121, 23, 122, 24],
      { padding: undefined, maxZoom: 17 },
    );
  });

  it('tells its subscribers of a settled view, and of a move that changes nothing, until they stop', async () => {
    const { onMapReady, opening } = await open();
    const handle = onMapReady.mock.calls[0][0];
    const heard = vi.fn();
    const stop = handle.subscribe(heard);
    await act(async () =>
      vectorMap.props?.onViewChange?.({ ...opening, longitude: 121.6 }),
    );
    expect(heard).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(250));
    expect(heard).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ center: [23.6, 121.6], zoom: 14 }),
    );
    heard.mockClear();
    await act(async () => handle.move({ center: [23.6, 121.6], zoom: 14 }));
    expect(heard).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    await act(async () => handle.move({ center: [23.6, 121.6], zoom: 14 }));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
