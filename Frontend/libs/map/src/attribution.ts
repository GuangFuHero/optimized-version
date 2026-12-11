// SPDX-License-Identifier: GPL-3.0-only
import type { StyleSpecification } from '@maplibre/maplibre-gl-style-spec';

/** The ids of the sources that at least one visible layer draws from. */
export function drawnSources(style: StyleSpecification): Set<string> {
  return new Set(
    style.layers.flatMap((layer) =>
      'source' in layer && layer.source && layer.layout?.visibility !== 'none'
        ? [layer.source]
        : [],
    ),
  );
}

/** Credits in the order they are shown, each with the sources that call for it. */
const CREDITS = [
  ['© OpenStreetMap', ['protomaps', 'counties']],
  ['Overture', ['counties', 'buildings']],
  ['Mapterhorn', ['dem', 'contours']],
  ['Copernicus', ['dem', 'contours']],
] as const;

/** The credit a phone's line has room for, beside the satellite photo's; the rest are on the 「資料來源」 page. */
export const PHONE_CREDIT = '© OpenStreetMap';

/** The short credits of the sources `style` draws (with 3D on, the terrain draws the elevation data too), plus the satellite credit once it is known. */
export function credits(
  style: StyleSpecification,
  satellite?: string,
  threeD = false,
): string[] {
  const used = drawnSources(style);
  if (threeD) used.add('dem');
  return [
    ...CREDITS.filter(([, sources]) => sources.some((id) => used.has(id))).map(
      ([name]) => name,
    ),
    ...(satellite && used.has('photo') ? [satellite] : []),
  ];
}
