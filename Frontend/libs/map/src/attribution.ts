// SPDX-License-Identifier: GPL-3.0-only
import type { StyleSpecification } from '@maplibre/maplibre-gl-style-spec';

/** The ids of the sources that at least one visible layer draws from, at `zoom` when it is given (a layer draws from the larger of its own and its source's `minzoom` up to, not including, its `maxzoom`). */
export function drawnSources(
  style: StyleSpecification,
  zoom?: number,
): Set<string> {
  return new Set(
    style.layers.flatMap((layer) => {
      if (!('source' in layer) || !layer.source) return [];
      if (layer.layout?.visibility === 'none') return [];
      if (zoom === undefined) return [layer.source];
      const source = style.sources[layer.source];
      const from = Math.max(
        layer.minzoom ?? 0,
        (source && 'minzoom' in source ? source.minzoom : undefined) ?? 0,
      );
      return from <= zoom && zoom < (layer.maxzoom ?? Infinity)
        ? [layer.source]
        : [];
    }),
  );
}

const OPENSTREETMAP = '© OpenStreetMap contributors';
const OVERTURE = `${OPENSTREETMAP}, Overture Maps Foundation`;

/** Credits in the order they are shown, each with the sources that call for it. */
const CREDITS = [
  [OPENSTREETMAP, ['protomaps', 'counties']],
  [OVERTURE, ['counties', 'buildings']],
  ['Mapterhorn', ['dem', 'contours']],
  ['Copernicus', ['dem', 'contours']],
] as const;

/** The credit a phone's line has room for, beside the satellite photo's; the rest are on the 「資料來源」 page. */
export const PHONE_CREDIT = '© OpenStreetMap contributors';

/** What of `credit` stays on a phone's line: the OpenStreetMap credit (the Overture one is cut back to it) and the satellite photo's whole. */
export const onPhone = (credit: string, satellite?: string) =>
  credit.startsWith(PHONE_CREDIT)
    ? PHONE_CREDIT
    : credit === satellite
      ? credit
      : '';

/** The credits of the sources `style` draws (with 3D on, the terrain draws the elevation data too), plus the satellite credit once it is known; with a `zoom`, only the layers drawn at that zoom count. */
export function credits(
  style: StyleSpecification,
  satellite?: string,
  threeD = false,
  zoom?: number,
): string[] {
  const used = drawnSources(style, zoom);
  if (threeD) used.add('dem');
  const names = CREDITS.filter(([, sources]) =>
    sources.some((id) => used.has(id)),
  ).map(([name]) => name);
  return [
    // The Overture credit already holds the OpenStreetMap one.
    ...(names.includes(OVERTURE)
      ? names.filter((name) => name !== OPENSTREETMAP)
      : names),
    ...(satellite && used.has('photo') ? [satellite] : []),
  ];
}
