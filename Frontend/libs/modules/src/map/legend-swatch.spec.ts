// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
import { designTokens } from '@rescue-frontend/ui';
import { MapPin } from 'lucide-react';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import { LegendSwatch } from './legend-swatch';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

async function show(props: Parameters<typeof LegendSwatch>[0]) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(LegendSwatch, props)));
  return container.firstElementChild as HTMLElement;
}

const { color } = designTokens;

describe('LegendSwatch', () => {
  it('draws a drop filled, outlined or faded, with a glow of the priority when it has one', async () => {
    const filled = getComputedStyle(
      await show({ kind: 'drop', look: 'filled' }),
    );
    expect(filled.backgroundColor).not.toBe('');
    expect(filled.opacity).toBe('');
    expect(filled.boxShadow).toBe('');

    const glowing = getComputedStyle(
      await show({ kind: 'drop', look: 'filled', glow: 'critical' }),
    );
    expect(glowing.boxShadow).toContain(color.bg.danger.default);
    const amber = getComputedStyle(
      await show({ kind: 'drop', look: 'filled', glow: 'high' }),
    );
    expect(amber.boxShadow).toContain(color.bg.warning.default);

    const outlined = getComputedStyle(
      await show({ kind: 'drop', look: 'outlined' }),
    );
    expect(outlined.backgroundColor).not.toBe(filled.backgroundColor);
    expect(
      getComputedStyle(await show({ kind: 'drop', look: 'faded' })).opacity,
    ).toBe('0.5');
  });

  it('draws a station square with its icon and a space square with its count', async () => {
    const station = await show({ kind: 'station', icon: MapPin });
    expect(station.querySelector('svg')).not.toBeNull();
    expect(getComputedStyle(station).backgroundColor).not.toBe('');
    const space = await show({ kind: 'space', count: 3 });
    expect(space.textContent).toBe('3');
    expect(space.querySelector('svg')).toBeNull();
    expect(getComputedStyle(space).backgroundColor).not.toBe(
      getComputedStyle(station).backgroundColor,
    );
  });
});
