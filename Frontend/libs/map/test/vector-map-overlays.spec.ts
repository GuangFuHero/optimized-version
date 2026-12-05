// SPDX-License-Identifier: GPL-3.0-only
import { beforeAll, describe, expect, it, vi } from 'vitest';

import {
  BUNDLED_STYLE,
  createOverlayLayers,
  withBasemap,
} from '../src/overlays/index.ts';
import { itemsToOverlayData, type SceneItem } from '../src/overlays/scene.ts';
import scene from '../src/overlays/stories/scene-sample.json' with { type: 'json' };
import type { Basemap } from '../src/styles.ts';

// jsdom has no canvas: an area's fade picture is drawn on one that shows nothing.
beforeAll(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

const items = scene.items as SceneItem[];

/** The calls `VectorMap` makes for its items on a basemap, up to the layers it hands to deck.gl. */
const layersOn = (basemap: Basemap) => {
  const style = withBasemap(BUNDLED_STYLE, basemap);
  const data = itemsToOverlayData(items, { zoom: scene.view.zoom, style });
  return createOverlayLayers(data, style);
};

const ticketDrops = (basemap: Basemap) =>
  decodeURIComponent(
    layersOn(basemap)
      .find((layer) => layer.id === 'overlay-teardrops')
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ?.props.data.map((d: any) => d.sprite.url)
      .join(' '),
  );

describe("VectorMap's overlays on each basemap", () => {
  it('draw the kind colours of that basemap, the dark and satellite parts of the style where they name them', () => {
    for (const basemap of ['light', 'dark', 'satellite'] as const) {
      const { ticket } = withBasemap(BUNDLED_STYLE, basemap).tokens.kind;
      expect(ticketDrops(basemap), basemap).toContain(ticket);
    }
    expect(BUNDLED_STYLE.dark?.tokens?.kind?.ticket).toBeDefined();
    expect(withBasemap(BUNDLED_STYLE, 'dark').tokens.kind.ticket).not.toBe(
      BUNDLED_STYLE.tokens.kind.ticket,
    );
    expect(ticketDrops('dark')).not.toContain(BUNDLED_STYLE.tokens.kind.ticket);
  });

  it('draw something for the sample scene on every basemap', () => {
    for (const basemap of ['light', 'dark', 'satellite'] as const) {
      const filled = layersOn(basemap).filter(
        (layer) => (layer.props.data as unknown[]).length > 0,
      );
      expect(filled.length, basemap).toBeGreaterThan(0);
    }
  });
});
