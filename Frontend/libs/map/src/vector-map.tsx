// SPDX-License-Identifier: GPL-3.0-only
import { MapView } from '@deck.gl/core';
import DeckGL from '@deck.gl/react';
import { Box, Link } from '@mui/material';
import { BasemapLayer } from '@tangram.gl/basemap-layers';
import { designTokens, fontStack, withAlpha } from '@rescue-frontend/ui';
import { useEffect, useMemo, useRef, useState } from 'react';

import { credits } from './attribution.ts';
import { fetchWithSprites } from './sprites.ts';
import { type Basemap, basemapStyles, withoutContours } from './styles.ts';

const { color, spacing, typography } = designTokens;

// tangram's own style type is not exported, and is looser than the style specification's.
type BasemapStyle = ConstructorParameters<typeof BasemapLayer>[0]['style'];

const VIEW = new MapView({ id: 'map', controller: true });
const SATELLITE_CREDIT_URL = '/api/v1/map/attribution/satellite';

export interface VectorMapProps {
  basemap: Basemap;
  /** Draws the contour lines; on by default. */
  contours?: boolean;
  /** Where the 「資料來源」 link goes. */
  creditsHref: string;
  initialViewState: { longitude: number; latitude: number; zoom: number };
}

/** The vector basemap with its credits line. */
export function VectorMap({
  basemap,
  contours = true,
  creditsHref,
  initialViewState,
}: VectorMapProps) {
  const wrapper = useRef<HTMLDivElement>(null);
  // tangram draws labels on a canvas, which cannot resolve the `var()` inside `fontStack`.
  const [fontFamily, setFontFamily] = useState<string>();
  useEffect(() => {
    if (wrapper.current) {
      setFontFamily(getComputedStyle(wrapper.current).fontFamily);
    }
  }, []);

  const style = contours
    ? basemapStyles[basemap]
    : withoutContours(basemapStyles[basemap]);
  const drawsPhoto = basemap === 'satellite';
  const [satelliteCredit, setSatelliteCredit] = useState<string>();
  useEffect(() => {
    if (!drawsPhoto) return;
    const request = new AbortController();
    fetch(SATELLITE_CREDIT_URL, { signal: request.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((source) => setSatelliteCredit(source?.attribution_text))
      .catch(() => undefined);
    return () => request.abort();
  }, [drawsPhoto]);

  // Relative tile and sprite URLs in the styles resolve against the page's origin.
  const loadOptions = useMemo(
    () => ({ baseUrl: globalThis.location?.origin, fetch: fetchWithSprites }),
    [],
  );
  // The layer keeps its id across basemaps, so switching changes only the style and the tiles already loaded stay.
  const layers = useMemo(
    () =>
      fontFamily
        ? [
            new BasemapLayer({
              id: 'basemap',
              style: style as BasemapStyle,
              loadOptions,
              fontFamily,
            }),
          ]
        : [],
    [style, loadOptions, fontFamily],
  );

  return (
    <Box
      ref={wrapper}
      sx={{
        position: 'relative',
        width: '100%',
        height: '100%',
        fontFamily: fontStack.body,
      }}
    >
      <DeckGL
        views={VIEW}
        initialViewState={initialViewState}
        layers={layers}
      />
      <Box
        sx={{
          ...typography.body[300],
          position: 'absolute',
          right: 0,
          bottom: 0,
          px: `${spacing[2]}px`,
          color: color.fg.neutral.subtle,
          backgroundColor: withAlpha(color.bg.neutral.default, 0.8),
        }}
      >
        {credits(style, satelliteCredit)
          .map((credit) => `${credit} · `)
          .join('')}
        <Link href={creditsHref}>資料來源</Link>
      </Box>
    </Box>
  );
}
