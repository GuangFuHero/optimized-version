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

const withoutBuildingsCache = new WeakMap<
  StyleSpecification,
  StyleSpecification
>();

/** `style` without its building layers, which are drawn only while 3D is on. */
export function withoutBuildings(
  style: StyleSpecification,
): StyleSpecification {
  let hidden = withoutBuildingsCache.get(style);
  if (!hidden)
    withoutBuildingsCache.set(
      style,
      (hidden = {
        ...style,
        layers: style.layers.filter(
          (layer) => !('source' in layer && layer.source === 'buildings'),
        ),
      }),
    );
  return hidden;
}

const withoutDashesCache = new WeakMap<
  StyleSpecification,
  StyleSpecification
>();

/**
 * `style` with every `line-dasharray` removed, so dashed lines draw solid. deck.gl's PathLayer keeps
 * dashed lines' dash offsets in step with the camera, and while terrain is on the screen pass and the
 * terrain texture pass use different cameras: each pass undoes the other's update and asks for a redraw,
 * so the whole draped basemap is drawn again every frame, even with the view at rest.
 * The same object comes back for the same style, so deck.gl does not see a new style on every call.
 */
export function withoutDashes(style: StyleSpecification): StyleSpecification {
  let stripped = withoutDashesCache.get(style);
  if (!stripped) {
    stripped = {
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
    withoutDashesCache.set(style, stripped);
  }
  return stripped;
}
