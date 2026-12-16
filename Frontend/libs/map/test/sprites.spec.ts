// SPDX-License-Identifier: GPL-3.0-only
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { bundledSprite, fetchWithSprites } from '../src/sprites.ts';
import { basemapStyles } from '../src/styles.ts';

afterEach(() => vi.unstubAllGlobals());

describe('bundledSprite', () => {
  it.each(['light', 'dark'])(
    'finds the %s sheets at both densities',
    (name) => {
      for (const suffix of ['', '@2x']) {
        for (const extension of ['json', 'png']) {
          const url = bundledSprite(
            `http://localhost:3000/assets/sprites/v4/${name}${suffix}.${extension}`,
          );
          expect(url).toMatch(
            new RegExp(`/sprites/${name}${suffix}\\.${extension}$`),
          );
          expect(
            existsSync(
              join(
                import.meta.dirname,
                '..',
                'src',
                'sprites',
                `${name}${suffix}.${extension}`,
              ),
            ),
          ).toBe(true);
        }
      }
    },
  );

  it('serves every sprite the styles name', () => {
    for (const style of Object.values(basemapStyles)) {
      expect(bundledSprite(`${style.sprite as string}.json`)).toBeDefined();
    }
  });

  it('ignores other URLs', () => {
    expect(
      bundledSprite('/api/v1/map/tile/vector/basemap/14/1/1'),
    ).toBeUndefined();
    expect(bundledSprite('/assets/sprites/v4/white.json')).toBeUndefined();
  });
});

describe('fetchWithSprites', () => {
  it('asks for the bundled file in place of a sprite URL and leaves other URLs alone', async () => {
    const fetchMock = vi.fn((url: string) =>
      Promise.resolve(new Response(url)),
    );
    vi.stubGlobal('fetch', fetchMock);
    await fetchWithSprites('/assets/sprites/v4/dark.json');
    await fetchWithSprites('/api/v1/map/tile/terrain/dem/12/1/1');
    const [sprite, tile] = fetchMock.mock.calls.map(([url]) => url);
    expect(sprite).toMatch(/\/sprites\/dark\.json$/);
    expect(tile).toBe('/api/v1/map/tile/terrain/dem/12/1/1');
  });
});
