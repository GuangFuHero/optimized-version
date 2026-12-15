// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
import type { VectorMapProps } from '@rescue-frontend/map';
import L from 'leaflet';
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import type { RescueMapView } from '../types';
import { LocationPicker } from './location-picker';
import { LocationPickerCanvas } from './location-picker/location-picker-canvas';
import type { PickedPoint } from './location-picker/types';
import { VectorLocationPickerCanvas } from './location-picker/vector-location-picker-canvas';
import type {
  MapViewPickerRequest,
  MapViewValue,
} from './map-view-picker/types';
import { VectorMapViewPickerCanvas } from './map-view-picker/vector-map-view-picker-canvas';
import { toVectorZoom } from './vector-map-canvas/view';

// The picker reads where the event says maps open, which needs a query client the test has no use for.
vi.mock('../hooks/use-event-map-view', () => ({
  useEventMapView: () => ({
    ready: true,
    eventView: undefined,
    view: { center: [23.6, 120.9], zoom: 8 },
  }),
}));

const vectorMap: { props?: VectorMapProps } = {};
// deck.gl needs WebGL, so the vector picker is shown with a stand-in for the vector map that keeps what it was given.
vi.mock('@rescue-frontend/map', () => ({
  VectorMap: (props: VectorMapProps) => {
    vectorMap.props = props;
    return null;
  },
}));

/** An observer method jsdom never uses. */
const doNothing = () => undefined;

/** The size Leaflet measures its container at. jsdom lays nothing out, so the test says. */
const MAP_WIDTH = 800;
const MAP_HEIGHT = 600;

const resizeObservers: ResizeObserverStub[] = [];

/** jsdom has no `ResizeObserver`, and both canvases watch their host for resizes. */
class ResizeObserverStub implements ResizeObserver {
  disconnected = false;
  observed: Element[] = [];

  constructor() {
    resizeObservers.push(this);
  }

  observe(target: Element) {
    this.observed.push(target);
  }

  unobserve = doNothing;

  disconnect() {
    this.disconnected = true;
  }
}

/** Every map Leaflet built, so the test can read what the canvases keep to themselves. */
const builtMaps: L.Map[] = [];

let unmeasured: (() => void) | null = null;

beforeAll(() => {
  const prototype = HTMLElement.prototype;
  const original = {
    clientWidth: Object.getOwnPropertyDescriptor(prototype, 'clientWidth'),
    clientHeight: Object.getOwnPropertyDescriptor(prototype, 'clientHeight'),
  };

  // jsdom lays nothing out, so Leaflet would measure a map of no width and no height.
  Object.defineProperty(prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('leaflet-container') ? MAP_WIDTH : 0;
    },
  });
  Object.defineProperty(prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('leaflet-container') ? MAP_HEIGHT : 0;
    },
  });

  unmeasured = () => {
    for (const [name, descriptor] of Object.entries(original)) {
      if (descriptor) {
        Object.defineProperty(prototype, name, descriptor);
      }
    }
  };

  Object.assign(globalThis, { ResizeObserver: ResizeObserverStub });

  // Leaflet's own hook, run as every map is made: these canvases hold their map in a ref.
  L.Map.addInitHook(function (this: L.Map) {
    builtMaps.push(this);
  });
});

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  resizeObservers.length = 0;
  builtMaps.length = 0;
});

afterAll(() => {
  unmeasured?.();
});

const EVENT_VIEW: RescueMapView = { center: [23.6, 120.9], zoom: 8 };
/** A point is looked at close enough to tell which street it is on. */
const PICKED_ZOOM = 17;

let container: HTMLDivElement;
let root: Root;

async function renderPanel(element: ReactElement) {
  await act(async () => root.render(element));
  await settle();
}

function rerender(element: ReactElement) {
  return act(async () => root.render(element));
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
}

function onlyMap(): L.Map {
  expect(builtMaps).toHaveLength(1);
  return builtMaps[0];
}

/** The markers on the small map. */
function markersOn(map: L.Map): L.Marker[] {
  const markers: L.Marker[] = [];

  map.eachLayer((layer) => {
    if (layer instanceof L.Marker) {
      markers.push(layer);
    }
  });

  return markers;
}

/** The pin a point is marked with: the one marker the location picker draws. */
function pinOf(map: L.Map): L.Marker {
  const [pin] = markersOn(map);

  if (!pin) {
    throw new Error('the map has no pin');
  }

  return pin;
}

/** The street basemap both pickers share, so a picked point is seen on a street it can be named by. */
function expectStreetBasemap(map: L.Map) {
  const host = map.getContainer();

  expect(host.querySelector('.leaflet-tile')?.getAttribute('src')).toContain(
    'tile.openstreetmap.org',
  );
  expect(host.querySelector('.leaflet-control-attribution')).not.toBeNull();
}

/** A pin taken hold of and dragged to `to`, still held: Leaflet reports every step it takes. */
function dragTo(
  marker: L.Marker,
  via: [number, number][],
  to: [number, number],
) {
  marker.fire('dragstart');

  via.forEach((step) => {
    marker.setLatLng(step);
    marker.fire('drag');
  });

  marker.setLatLng(to);
  marker.fire('drag');
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('the location picker’s map', () => {
  let picked: { lat: number; lng: number }[];

  function pickerElement({
    value,
  }: {
    value: PickedPoint | null;
  }): ReactElement {
    return createElement(LocationPickerCanvas, {
      value,
      startView: EVENT_VIEW,
      onPick: (point: { lat: number; lng: number }) => picked.push(point),
    });
  }

  beforeEach(() => {
    picked = [];
  });

  it('opens on the event’s view when no point is picked yet', async () => {
    await renderPanel(pickerElement({ value: null }));

    const map = onlyMap();

    expect(map.getZoom()).toBe(EVENT_VIEW.zoom);
    expect(
      map
        .latLngToContainerPoint(EVENT_VIEW.center)
        .distanceTo(L.point(MAP_WIDTH / 2, MAP_HEIGHT / 2)),
    ).toBeLessThan(1);
    expect(markersOn(map)).toEqual([]);
    expect(picked).toEqual([]);
  });

  it('opens on a point already picked, at street zoom, with the pin on it', async () => {
    await renderPanel(
      pickerElement({ value: { lat: 23.7, lng: 121.1, source: 'seed' } }),
    );

    const map = onlyMap();
    const pin = pinOf(map);

    expectStreetBasemap(map);
    expect(map.getZoom()).toBe(PICKED_ZOOM);
    expect(
      map
        .latLngToContainerPoint(L.latLng(23.7, 121.1))
        .distanceTo(L.point(MAP_WIDTH / 2, MAP_HEIGHT / 2)),
    ).toBeLessThan(1);
    expect(pin.getLatLng()).toEqual(L.latLng(23.7, 121.1));
    // Showing the point on the map is not picking it: the page already knows where it is.
    expect(picked).toEqual([]);
  });

  it('takes a tap on the map as the point picked there', async () => {
    await renderPanel(pickerElement({ value: null }));

    onlyMap().fire('click', { latlng: L.latLng(23.65, 121.05) });

    expect(picked).toEqual([{ lat: 23.65, lng: 121.05 }]);
  });

  it('reports the pin once it is let go, not while it is dragged', async () => {
    await renderPanel(
      pickerElement({ value: { lat: 23.7, lng: 121.1, source: 'seed' } }),
    );

    const pin = pinOf(onlyMap());

    dragTo(pin, [[23.705, 121.105]], [23.71, 121.11]);

    expect(picked).toEqual([]);

    pin.fire('dragend');

    expect(picked).toEqual([{ lat: 23.71, lng: 121.11 }]);
  });

  it('moves the view to a point brought in, and stays where it is for one placed by hand', async () => {
    await renderPanel(
      pickerElement({ value: { lat: 23.7, lng: 121.1, source: 'seed' } }),
    );

    const map = onlyMap();
    const atSeed = map.getCenter();

    // Put on this map: the pin moves, the view stays where it was looking.
    await rerender(
      pickerElement({ value: { lat: 23.75, lng: 121.15, source: 'manual' } }),
    );
    await settle();

    expect(pinOf(map).getLatLng()).toEqual(L.latLng(23.75, 121.15));
    expect(map.getCenter()).toEqual(atSeed);
    expect(map.getZoom()).toBe(PICKED_ZOOM);

    // Brought from the main map: the view goes to it.
    await rerender(
      pickerElement({ value: { lat: 23.75, lng: 121.15, source: 'seed' } }),
    );
    await settle();

    expect(
      map
        .latLngToContainerPoint(L.latLng(23.75, 121.15))
        .distanceTo(L.point(MAP_WIDTH / 2, MAP_HEIGHT / 2)),
    ).toBeLessThan(1);
    expect(picked).toEqual([]);
  });

  it('leaves no observer running once it unmounts, and its map off the page', async () => {
    await renderPanel(pickerElement({ value: null }));

    const observer = resizeObservers.at(-1);
    const host = onlyMap().getContainer();

    await act(async () => root.unmount());

    expect(observer?.observed).toEqual([host]);
    expect(observer?.disconnected).toBe(true);
    expect(container.querySelector('.leaflet-container')).toBeNull();
  });
});

describe('the view picker’s vector map', () => {
  let moved: MapViewValue[];

  const INITIAL: MapViewValue = { lat: 23.6, lng: 120.9, zoom: 8 };

  function pickerView({
    editable,
    request = null,
  }: {
    editable: boolean;
    request?: MapViewPickerRequest | null;
  }): ReactElement {
    return createElement(VectorMapViewPickerCanvas, {
      label: '事件地圖視角',
      initial: INITIAL,
      editable,
      request,
      onMove: (view: MapViewValue) => moved.push(view),
    });
  }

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

  beforeEach(() => {
    moved = [];
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens on the initial view, with the zoom limits, and reports every view in Leaflet’s zoom', async () => {
    await renderPanel(pickerView({ editable: true }));

    expect(vectorMap.props).toMatchObject({
      basemap: 'light',
      contours: false,
      compactCredits: true,
      minZoom: 6,
      maxZoom: 17,
      initialViewState: { longitude: 120.9, latitude: 23.6, zoom: 7 },
    });
    await report(120.9, 23.6, 7);
    await report(121.2, 23.9, 10);
    expect(moved).toEqual([INITIAL, { lat: 23.9, lng: 121.2, zoom: 11 }]);
  });

  it('is a picture the pointer and the keyboard cannot reach when it cannot be moved, with no zoom buttons', async () => {
    await renderPanel(pickerView({ editable: false }));

    const host = container.querySelector<HTMLElement>('[role="img"]');
    expect(host?.getAttribute('aria-label')).toBe('事件地圖視角');
    expect(host?.hasAttribute('inert')).toBe(true);
    expect(getComputedStyle(host as HTMLElement).pointerEvents).toBe('none');
    expect(container.querySelector('button')).toBeNull();
  });

  it('can be moved once the viewer may change it, and not again when they may not', async () => {
    await renderPanel(pickerView({ editable: false }));
    await rerender(pickerView({ editable: true }));

    const host = container.querySelector<HTMLElement>('[role="application"]');
    expect(host?.getAttribute('aria-label')).toBe(
      '事件地圖視角：用方向鍵移動地圖，按 + 或 − 放大縮小',
    );
    expect(host?.hasAttribute('inert')).toBe(false);
    expect(container.querySelectorAll('button')).toHaveLength(2);

    await rerender(pickerView({ editable: false }));

    expect(container.querySelector('button')).toBeNull();
    expect(container.querySelector('[role="img"]')).not.toBeNull();
  });

  it('zooms by the buttons, one step at a time, within the limits', async () => {
    await renderPanel(pickerView({ editable: true }));

    const press = (title: string) =>
      act(async () =>
        container
          .querySelector<HTMLButtonElement>(`button[title="${title}"]`)
          ?.click(),
      );
    await press('放大');
    expect(vectorMap.props?.initialViewState?.zoom).toBe(8);
    for (let n = 0; n < 12; n++) await press('放大');
    expect(vectorMap.props?.initialViewState?.zoom).toBe(17);
  });

  it('takes a view it is asked for, including the same one again', async () => {
    const asked: MapViewValue = { lat: 24.2, lng: 120.5, zoom: 11 };

    await renderPanel(pickerView({ editable: false }));
    await rerender(
      pickerView({ editable: false, request: { view: asked, id: 1 } }),
    );

    expect(vectorMap.props?.initialViewState).toEqual({
      longitude: 120.5,
      latitude: 24.2,
      zoom: 10,
    });

    // Moved elsewhere in the meantime; the same view asked for again, with a new id, brings it back.
    await report(119.9, 24.4, 8);
    expect(vectorMap.props?.initialViewState?.zoom).toBe(8);
    await rerender(
      pickerView({ editable: false, request: { view: asked, id: 2 } }),
    );

    expect(vectorMap.props?.initialViewState).toEqual({
      longitude: 120.5,
      latitude: 24.2,
      zoom: 10,
    });
  });

  it('makes a fractional zoom whole once the move has settled for 250 ms, and a whole one stays', async () => {
    vi.useFakeTimers();
    await rerender(pickerView({ editable: true }));

    await report(121, 23.8, 8.4);
    await report(121, 23.8, 8.6);
    await act(async () => vi.advanceTimersByTimeAsync(249));
    expect(vectorMap.props?.initialViewState?.zoom).toBe(8.6);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(vectorMap.props?.initialViewState).toEqual({
      longitude: 121,
      latitude: 23.8,
      zoom: 9,
    });

    await report(121, 23.8, 9);
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(vectorMap.props?.initialViewState?.zoom).toBe(9);
  });
});

describe('the location picker’s vector map', () => {
  let picked: { lat: number; lng: number }[];

  function pickerElement({
    value,
  }: {
    value: PickedPoint | null;
  }): ReactElement {
    return createElement(VectorLocationPickerCanvas, {
      value,
      startView: EVENT_VIEW,
      onPick: (point: { lat: number; lng: number }) => picked.push(point),
    });
  }

  const press = (title: string) =>
    act(async () =>
      container
        .querySelector<HTMLButtonElement>(`button[title="${title}"]`)
        ?.click(),
    );

  beforeEach(() => {
    picked = [];
  });

  it('opens on the event’s view when no point is picked yet', async () => {
    await renderPanel(pickerElement({ value: null }));

    expect(vectorMap.props?.initialViewState).toEqual({
      longitude: EVENT_VIEW.center[1],
      latitude: EVENT_VIEW.center[0],
      zoom: toVectorZoom(EVENT_VIEW.zoom),
    });
    expect(vectorMap.props?.draftPoint).toBeNull();
    expect(vectorMap.props?.compactCredits).toBe(true);
    expect(picked).toEqual([]);
  });

  it('opens on a point already picked, at street zoom, with the pin on it', async () => {
    await renderPanel(
      pickerElement({ value: { lat: 23.7, lng: 121.1, source: 'seed' } }),
    );

    expect(vectorMap.props?.basemap).toBe('light');
    expect(vectorMap.props?.maxZoom).toBe(18);
    expect(vectorMap.props?.contours).toBe(false);
    expect(vectorMap.props?.initialViewState).toEqual({
      longitude: 121.1,
      latitude: 23.7,
      zoom: toVectorZoom(PICKED_ZOOM),
    });
    expect(vectorMap.props?.draftPoint).toEqual([121.1, 23.7]);
    // Showing the point on the map is not picking it: the page already knows where it is.
    expect(picked).toEqual([]);
  });

  it('takes a tap on the map as the point picked there', async () => {
    await renderPanel(pickerElement({ value: null }));

    act(() => vectorMap.props?.onMapClick?.([121.05, 23.65]));

    expect(picked).toEqual([{ lat: 23.65, lng: 121.05 }]);
  });

  it('takes the pin dropped as the point picked, and ignores the map moving', async () => {
    await renderPanel(
      pickerElement({ value: { lat: 23.7, lng: 121.1, source: 'seed' } }),
    );

    act(() => vectorMap.props?.onDraftPointChange?.([121.11, 23.71]));

    expect(picked).toEqual([{ lat: 23.71, lng: 121.11 }]);

    act(() => vectorMap.props?.onDraftPointChange?.(null));

    expect(picked).toHaveLength(1);
    expect(vectorMap.props?.draftPoint).toEqual([121.1, 23.7]);
  });

  it('moves the view to a point brought in, and stays where it is for one placed by hand', async () => {
    await renderPanel(
      pickerElement({ value: { lat: 23.7, lng: 121.1, source: 'seed' } }),
    );
    await press('放大');

    // Put on this map: the pin moves, the view stays where it was looking.
    await rerender(
      pickerElement({ value: { lat: 23.75, lng: 121.15, source: 'manual' } }),
    );

    expect(vectorMap.props?.draftPoint).toEqual([121.15, 23.75]);
    expect(vectorMap.props?.initialViewState).toEqual({
      longitude: 121.1,
      latitude: 23.7,
      zoom: toVectorZoom(PICKED_ZOOM) + 1,
    });

    // Brought from the main map: the view goes to it, keeping the closer zoom.
    await rerender(
      pickerElement({ value: { lat: 23.75, lng: 121.15, source: 'seed' } }),
    );

    expect(vectorMap.props?.initialViewState).toEqual({
      longitude: 121.15,
      latitude: 23.75,
      zoom: toVectorZoom(PICKED_ZOOM) + 1,
    });
    expect(picked).toEqual([]);
  });

  it('zooms by the buttons, one step at a time, no further than 18', async () => {
    await renderPanel(
      pickerElement({ value: { lat: 23.7, lng: 121.1, source: 'seed' } }),
    );

    await press('放大');
    expect(vectorMap.props?.initialViewState?.zoom).toBe(17);
    await press('放大');
    expect(vectorMap.props?.initialViewState?.zoom).toBe(18);
    await press('放大');
    expect(vectorMap.props?.initialViewState?.zoom).toBe(18);
    await press('縮小');
    expect(vectorMap.props?.initialViewState?.zoom).toBe(17);
  });

  it('draws the Leaflet map, with its hint, in a browser without WebGL 2', async () => {
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(null);
    vectorMap.props = undefined;
    // The device never answers, so the picker stays locating.
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: () => undefined },
    });

    await renderPanel(
      createElement(LocationPicker, {
        value: null,
        onChange: () => undefined,
        vectorMap: true,
      }),
    );
    getContext.mockRestore();
    Reflect.deleteProperty(navigator, 'geolocation');

    expect(container.textContent).toContain('定位中…');
    expect(container.querySelector('.leaflet-container')).not.toBeNull();
    expect(vectorMap.props).toBeUndefined();
    expect(container.textContent).toContain('正在取得目前定位…');
    expect(container.textContent).not.toContain('WebGL 2');
  });
});
