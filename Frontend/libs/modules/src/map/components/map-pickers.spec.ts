// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
import { fitBounds, type VectorMapProps } from '@rescue-frontend/map';
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RescueMapView } from '../types';
import { NO_WEBGL2_WORDING } from './vector-map-canvas/webgl2';
import { MapViewPicker } from './map-view-picker';
import { LocationPicker } from './location-picker';
import type { PickedPoint } from './location-picker/types';
import { VectorLocationPickerCanvas } from './location-picker/vector-location-picker-canvas';
import type {
  MapBounds,
  MapViewPickerRequest,
  MapViewValue,
} from './map-view-picker/types';
import { VectorMapViewPickerCanvas } from './map-view-picker/vector-map-view-picker-canvas';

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
  fitBounds: vi.fn(() => ({ longitude: 121.5, latitude: 23.5, zoom: 12.5 })),
}));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

const EVENT_VIEW: RescueMapView = { center: [23.6, 120.9], zoom: 8 };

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

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('the view picker’s vector map', () => {
  let moved: MapViewValue[];
  let shown: MapBounds[];

  const INITIAL: MapViewValue = { lat: 23.6, lng: 120.9, zoom: 8 };

  function pickerView({
    editable,
    request = null,
    bounds,
    wholeZoom,
  }: {
    editable: boolean;
    request?: MapViewPickerRequest | null;
    bounds?: MapBounds;
    wholeZoom?: boolean;
  }): ReactElement {
    return createElement(VectorMapViewPickerCanvas, {
      label: '事件地圖視角',
      initial: INITIAL,
      editable,
      request,
      bounds,
      wholeZoom,
      onMove: (view: MapViewValue, box: MapBounds) => {
        moved.push(view);
        shown.push(box);
      },
    });
  }

  const report = (
    longitude: number,
    latitude: number,
    zoom: number,
    width = 800,
    height = 600,
  ) =>
    act(async () =>
      vectorMap.props?.onViewChange?.({
        longitude,
        latitude,
        zoom,
        width,
        height,
        bounds: [longitude - 1, latitude - 1, longitude + 1, latitude + 1],
      }),
    );

  beforeEach(() => {
    moved = [];
    shown = [];
    vi.mocked(fitBounds).mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens on the initial view, with the zoom limits, and reports every view as the map has it', async () => {
    await renderPanel(pickerView({ editable: true }));

    expect(vectorMap.props).toMatchObject({
      basemap: 'light',
      contours: false,
      compactCredits: true,
      minZoom: 6,
      maxZoom: 17,
      initialViewState: { longitude: 120.9, latitude: 23.6, zoom: 8 },
    });
    await report(120.9, 23.6, 8);
    await report(121.2, 23.9, 10);
    expect(moved).toEqual([INITIAL, { lat: 23.9, lng: 121.2, zoom: 10 }]);
    expect(shown).toEqual([
      [119.9, 22.6, 121.9, 24.6],
      [120.2, 22.9, 122.2, 24.9],
    ]);

    // A box given only after the map opened is not where it opens: a move is reported, not framed.
    await rerender(pickerView({ editable: true, bounds: [120, 23, 121, 24] }));
    await report(121.5, 23.5, 9);
    expect(fitBounds).not.toHaveBeenCalled();
    expect(moved).toHaveLength(3);
  });

  it('frames a box it is given for the map’s size, no wider than its zoom limit, again for a new size while the view is still the framed one, and reports from then on', async () => {
    const box: MapBounds = [100, 0, 140, 50];
    vi.mocked(fitBounds)
      .mockReturnValueOnce({
        longitude: 121,
        latitude: 23.6,
        zoom: 3,
      } as ReturnType<typeof fitBounds>)
      .mockReturnValueOnce({
        longitude: 121.1,
        latitude: 23.7,
        zoom: 9,
      } as ReturnType<typeof fitBounds>);
    await renderPanel(pickerView({ editable: true, bounds: box }));

    await report(120.9, 23.6, 7, 300, 150);

    expect(fitBounds).toHaveBeenLastCalledWith(
      { width: 300, height: 150 },
      box,
      { maxZoom: 17 },
    );
    expect(vectorMap.props?.initialViewState).toEqual({
      longitude: 121,
      latitude: 23.6,
      zoom: 6,
    });

    // The real size arrives while the map still shows the framed view: the box is framed again.
    await report(121, 23.6, 6, 736, 258);

    expect(fitBounds).toHaveBeenLastCalledWith(
      { width: 736, height: 258 },
      box,
      { maxZoom: 17 },
    );
    expect(vectorMap.props?.initialViewState).toEqual({
      longitude: 121.1,
      latitude: 23.7,
      zoom: 9,
    });
    expect(moved).toEqual([]);

    // The framed view itself is not reported, as nothing was changed.
    await report(121.1, 23.7, 9, 736, 258);
    expect(moved).toEqual([]);

    // Moved by the admin: reported, and a later size change leaves it alone.
    await report(121.3, 23.8, 9, 736, 258);
    await report(121.3, 23.8, 9, 500, 300);

    expect(fitBounds).toHaveBeenCalledTimes(2);
    expect(moved).toEqual([
      { lat: 23.8, lng: 121.3, zoom: 9 },
      { lat: 23.8, lng: 121.3, zoom: 9 },
    ]);
  });

  it('is a picture the pointer and the keyboard cannot reach when it cannot be moved, with no zoom buttons, and says so in place of a map without WebGL 2', async () => {
    await renderPanel(pickerView({ editable: false }));

    const host = container.querySelector<HTMLElement>('[role="img"]');
    expect(host?.getAttribute('aria-label')).toBe('事件地圖視角');
    expect(host?.hasAttribute('inert')).toBe(true);
    expect(getComputedStyle(host as HTMLElement).pointerEvents).toBe('none');
    expect(container.querySelector('button')).toBeNull();

    // Without WebGL 2 it says so and draws no map.
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(null);
    vectorMap.props = undefined;
    await renderPanel(
      createElement(MapViewPicker, {
        label: '事件地圖視角',
        initial: INITIAL,
        editable: true,
        onMove: (view: MapViewValue) => moved.push(view),
      }),
    );
    getContext.mockRestore();

    expect(container.textContent).toContain(NO_WEBGL2_WORDING.message);
    expect(vectorMap.props).toBeUndefined();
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

    const press = (title: string) =>
      act(async () =>
        container
          .querySelector<HTMLButtonElement>(`button[title="${title}"]`)
          ?.click(),
      );
    await press('放大');
    expect(vectorMap.props?.initialViewState?.zoom).toBe(9);
    for (let n = 0; n < 12; n++) await press('放大');
    expect(vectorMap.props?.initialViewState?.zoom).toBe(17);

    await rerender(pickerView({ editable: false }));

    expect(container.querySelector('button')).toBeNull();
    expect(container.querySelector('[role="img"]')).not.toBeNull();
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
      zoom: 11,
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
      zoom: 11,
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

    // With rounding off, a fractional zoom stays.
    await rerender(pickerView({ editable: true, wholeZoom: false }));
    await report(121, 23.8, 8.4);
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(vectorMap.props?.initialViewState?.zoom).toBe(8.4);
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
      zoom: EVENT_VIEW.zoom,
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
      zoom: 16,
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
      zoom: 17,
    });

    // Brought from the main map: the view goes to it, keeping the closer zoom.
    await rerender(
      pickerElement({ value: { lat: 23.75, lng: 121.15, source: 'seed' } }),
    );

    expect(vectorMap.props?.initialViewState).toEqual({
      longitude: 121.15,
      latitude: 23.75,
      zoom: 17,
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

  it('shows the no-WebGL 2 sentence instead of a map, keeps 用目前定位, says to type an address when the device fails, reads the address point’s 座標 line, and ignores a late automatic look', async () => {
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(null);
    vectorMap.props = undefined;
    const changed: PickedPoint[] = [];
    let fail: PositionErrorCallback | undefined;
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (
          _ok: PositionCallback,
          err: PositionErrorCallback,
        ) => {
          fail = err;
        },
      },
    });

    const picker = (value: PickedPoint | null) =>
      createElement(LocationPicker, {
        value,
        onChange: (point: PickedPoint) => changed.push(point),
        autoLocate: false,
      });
    await renderPanel(picker(null));

    expect(container.textContent).toContain(NO_WEBGL2_WORDING.message);
    expect(container.textContent).not.toContain('點地圖任一處放置大頭針');
    expect(vectorMap.props).toBeUndefined();

    await act(async () =>
      Array.from(container.querySelectorAll('button'))
        .find((button) => button.textContent === '用目前定位')
        ?.click(),
    );
    await act(async () => fail?.({} as GeolocationPositionError));
    expect(container.textContent).toContain('拿不到定位，請改填地址');

    await rerender(picker({ lat: 23.6725, lng: 121.4235, source: 'address' }));
    expect(container.textContent).toContain(
      '座標 23.67250, 121.42350 · 地址的門牌',
    );
    expect(container.textContent).not.toContain('拿不到定位');

    // A device that answers still gives a point from 用目前定位.
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (ok: PositionCallback) =>
          ok({
            coords: { latitude: 23.5, longitude: 121.3 },
          } as GeolocationPosition),
      },
    });
    await act(async () =>
      Array.from(container.querySelectorAll('button'))
        .find((button) => button.textContent === '用目前定位')
        ?.click(),
    );
    expect(changed).toEqual([{ lat: 23.5, lng: 121.3, source: 'gps' }]);

    // The automatic look on opening, answering after the address gave the point, leaves the point.
    let late: PositionCallback | undefined;
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (ok: PositionCallback) => {
          late = ok;
        },
      },
    });
    const auto = (value: PickedPoint | null) =>
      createElement(LocationPicker, {
        key: 'auto',
        value,
        onChange: (point: PickedPoint) => changed.push(point),
      });
    await renderPanel(auto(null));
    await rerender(auto({ lat: 23.6725, lng: 121.4235, source: 'address' }));
    await act(async () =>
      late?.({
        coords: { latitude: 23.4, longitude: 121.2 },
      } as GeolocationPosition),
    );
    expect(changed).toHaveLength(1);

    getContext.mockRestore();
    Reflect.deleteProperty(navigator, 'geolocation');
  });
});
