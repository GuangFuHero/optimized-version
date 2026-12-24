// SPDX-License-Identifier: GPL-3.0-only
'use client';

import { Box } from '@mui/material';
import dynamic from 'next/dynamic';

import { Callout, designTokens } from '@rescue-frontend/ui';

import { NO_WEBGL2_WORDING } from '../vector-map-canvas/webgl2';
import { useMapless } from '../location-picker/use-mapless';
import type { MapBounds, MapViewPickerRequest, MapViewValue } from './types';

export type { MapBounds, MapViewPickerRequest, MapViewValue };

const { color, radius } = designTokens;

const MapViewPickerCanvas = dynamic(
  () =>
    import('./vector-map-view-picker-canvas').then(
      (module) => module.VectorMapViewPickerCanvas,
    ),
  { ssr: false },
);

interface MapViewPickerProps {
  /** The map's name for a screen reader. */
  label: string;
  /** Where the map opens. Read once: later changes move nothing, `request` does. */
  initial: MapViewValue;
  editable: boolean;
  onMove: (view: MapViewValue, bounds: MapBounds) => void;
  request?: MapViewPickerRequest | null;
  height?: number;
  /** Opens framing this box instead of `initial`. Read once, like `initial`. */
  bounds?: MapBounds;
  /** Whether a fractional zoom is made whole once a move settles. */
  wholeZoom?: boolean;
  /** Whether the ring marks the centre. */
  centreRing?: boolean;
}

/**
 * A small map to choose a view by: what is saved is the centre of what it shows and its zoom, so a
 * ring marks the centre (prototype `st-app.jsx` `MapViewRow`). Nobody types a latitude.
 */
export function MapViewPicker({
  label,
  initial,
  editable,
  onMove,
  request = null,
  height = 260,
  bounds,
  wholeZoom,
  centreRing = true,
}: MapViewPickerProps) {
  const mapless = useMapless();

  return (
    <Box
      sx={{
        position: 'relative',
        height,
        borderRadius: `${radius.md}px`,
        overflow: 'hidden',
        border: `1px solid ${color.border.default}`,
        bgcolor: color.bg.neutral.sunken,
      }}
    >
      {mapless ? (
        <Box
          sx={{ display: 'grid', placeItems: 'center', height: '100%', p: 2 }}
        >
          <Callout tone="warning">{NO_WEBGL2_WORDING.message}</Callout>
        </Box>
      ) : (
        <>
          <MapViewPickerCanvas
            label={label}
            initial={initial}
            editable={editable}
            onMove={onMove}
            request={request}
            bounds={bounds}
            wholeZoom={wholeZoom}
          />
          {centreRing && (
            <Box
              aria-hidden
              sx={{
                position: 'absolute',
                left: '50%',
                top: '50%',
                width: 18,
                height: 18,
                ml: '-9px',
                mt: '-9px',
                zIndex: 500,
                pointerEvents: 'none',
                borderRadius: `${radius.full}px`,
                border: `2px solid ${color.brand.primary.default}`,
                boxShadow: `0 0 0 2px ${color.bg.neutral.default}`,
              }}
            />
          )}
        </>
      )}
    </Box>
  );
}
