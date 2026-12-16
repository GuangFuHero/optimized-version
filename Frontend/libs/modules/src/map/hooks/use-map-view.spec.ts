// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RescueMapHandle, RescueMapHandleView } from '../types';
import { useMapView } from './use-map-view';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const at = (zoom: number): RescueMapHandleView => ({
  center: [23.6, 121.4],
  zoom,
  west: 121,
  south: 23,
  east: 122,
  north: 24,
  width: 800,
  height: 600,
});

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  vi.useRealTimers();
});

function setup() {
  let listener: (view: RescueMapHandleView) => void = () => undefined;
  const stop = vi.fn();
  const handle: RescueMapHandle = {
    move: vi.fn(),
    view: () => at(10),
    subscribe: (l) => {
      listener = l;
      return stop;
    },
  };
  const seen: (RescueMapHandleView | null)[] = [];
  function Probe(props: { handle: RescueMapHandle | null; settleMs?: number }) {
    seen.push(useMapView(props.handle, { settleMs: props.settleMs }));
    return null;
  }
  root = createRoot(document.createElement('div'));
  const render = (props: Parameters<typeof Probe>[0]) =>
    act(async () => root?.render(createElement(Probe, props)));
  return {
    handle,
    stop,
    seen,
    render,
    send: (v: RescueMapHandleView) => listener(v),
  };
}

describe('useMapView', () => {
  it('is null without a handle, reads the view at once, follows each settled one at once or after settleMs, and lets go on unmount', async () => {
    vi.useFakeTimers();
    const { handle, stop, seen, render, send } = setup();
    await render({ handle: null });
    expect(seen.at(-1)).toBeNull();
    await render({ handle });
    expect(seen.at(-1)).toEqual(at(10));
    await act(async () => send(at(11)));
    expect(seen.at(-1)).toEqual(at(11));
    await render({ handle, settleMs: 300 });
    await act(async () => send(at(12)));
    await act(async () => send(at(13)));
    await act(async () => vi.advanceTimersByTimeAsync(299));
    expect(seen.at(-1)).toEqual(at(11));
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(seen.at(-1)).toEqual(at(13));
    await act(async () => root?.unmount());
    expect(stop).toHaveBeenCalled();
  });
});
