// SPDX-License-Identifier: GPL-3.0-only
import type { StyleSpecification } from '@maplibre/maplibre-gl-style-spec';

import dark from './styles/dark.json' with { type: 'json' };
import light from './styles/light.json' with { type: 'json' };
import satellite from './styles/satellite.json' with { type: 'json' };

export type Basemap = 'light' | 'dark' | 'satellite';

export const basemapStyles: Record<Basemap, StyleSpecification> = {
  light: light as unknown as StyleSpecification,
  dark: dark as unknown as StyleSpecification,
  satellite: satellite as unknown as StyleSpecification,
};

/** `style` without the layers drawn from `source`. */
export function withoutSource(
  style: StyleSpecification,
  source: string,
): StyleSpecification {
  return {
    ...style,
    layers: style.layers.filter(
      (layer) => !('source' in layer && layer.source === source),
    ),
  };
}

/** `style` with `source` asking for no tiles deeper than `maxzoom`; deck.gl stretches the deepest level beyond it. A style without that source, or no `maxzoom`, comes back as it is. */
export function withMaxZoom(
  style: StyleSpecification,
  source: string,
  maxzoom?: number,
): StyleSpecification {
  const drawn = style.sources[source];
  if (!drawn || maxzoom === undefined) return style;
  return {
    ...style,
    sources: {
      ...style.sources,
      [source]: { ...drawn, maxzoom } as typeof drawn,
    },
  };
}

/** `style` with the tile address of `source` naming the data source `id` as a query value, so a tile cached under that address is always that source's. A style without that source comes back as it is. */
export function withTileSource(
  style: StyleSpecification,
  source: string,
  id: string,
): StyleSpecification {
  const drawn = style.sources[source];
  if (!drawn || !('tiles' in drawn) || !drawn.tiles) return style;
  return {
    ...style,
    sources: {
      ...style.sources,
      [source]: {
        ...drawn,
        tiles: drawn.tiles.map(
          (tile) => `${tile}?source=${encodeURIComponent(id)}`,
        ),
      },
    },
  };
}

/** `style` with every `line-dasharray` removed, so dashed lines draw solid; deck.gl redraws dashed draped lines every frame. */
export function withoutDashes(style: StyleSpecification): StyleSpecification {
  return {
    ...style,
    layers: style.layers.map((layer) => {
      const paint = (layer as { paint?: Record<string, unknown> }).paint;
      if (!paint || !('line-dasharray' in paint)) return layer;
      return {
        ...layer,
        paint: Object.fromEntries(
          Object.entries(paint).filter(([key]) => key !== 'line-dasharray'),
        ),
      } as typeof layer;
    }),
  };
}

/** `style` with the layer `id` drawn at every zoom from its `minzoom` up. */
export function withoutMaxZoom(
  style: StyleSpecification,
  id: string,
): StyleSpecification {
  return {
    ...style,
    layers: style.layers.map((layer) =>
      layer.id === id
        ? (Object.fromEntries(
            Object.entries(layer).filter(([key]) => key !== 'maxzoom'),
          ) as typeof layer)
        : layer,
    ),
  };
}
