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

const withoutContoursCache = new WeakMap<
  StyleSpecification,
  StyleSpecification
>();

/** `style` without its contour layers. */
export function withoutContours(style: StyleSpecification): StyleSpecification {
  let hidden = withoutContoursCache.get(style);
  if (!hidden)
    withoutContoursCache.set(
      style,
      (hidden = {
        ...style,
        layers: style.layers.filter(
          (layer) => !('source' in layer && layer.source === 'contours'),
        ),
      }),
    );
  return hidden;
}
