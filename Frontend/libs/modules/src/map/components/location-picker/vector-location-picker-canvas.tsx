// SPDX-License-Identifier: GPL-3.0-only
'use client';

import { Box } from '@mui/material';
import { VectorMap } from '@rescue-frontend/map';
import { useState } from 'react';

import type { RescueMapView } from '../../types';
import { CONTROL_MARGIN } from '../map-control-styles';
import { CREDITS_HREF, WORKER_BASE_URL } from '../vector-map-canvas';
import { toVectorZoom, type VectorView } from '../vector-map-canvas/view';
import { MapZoomButtons } from '../vector-map-canvas/zoom-buttons';
import type { PickedPoint } from './types';

const PICKED_ZOOM = 17;
const MAX_ZOOM = 19;

interface VectorLocationPickerCanvasProps {
  value: PickedPoint | null;
  onPick: (point: { lat: number; lng: number }) => void;
  startView: RescueMapView;
}

/** The location picker drawn with the shared vector map: `LocationPickerCanvas`, for the public site. */
export function VectorLocationPickerCanvas({
  value,
  onPick,
  startView,
}: VectorLocationPickerCanvasProps) {
  const [view, setView] = useState<VectorView>(() =>
    value
      ? {
          longitude: value.lng,
          latitude: value.lat,
          zoom: toVectorZoom(PICKED_ZOOM),
        }
      : {
          longitude: startView.center[1],
          latitude: startView.center[0],
          zoom: toVectorZoom(startView.zoom),
        },
  );
  // A point brought in (not placed on this map) is looked at, keeping a closer zoom.
  const [seen, setSeen] = useState({
    lat: value?.lat,
    lng: value?.lng,
    source: value?.source,
  });
  if (
    value &&
    (value.lat !== seen.lat ||
      value.lng !== seen.lng ||
      value.source !== seen.source)
  ) {
    setSeen({ lat: value.lat, lng: value.lng, source: value.source });
    if (value.source !== 'manual')
      setView({
        longitude: value.lng,
        latitude: value.lat,
        zoom: Math.max(view.zoom, toVectorZoom(PICKED_ZOOM)),
      });
  }

  return (
    <Box sx={{ position: 'absolute', inset: 0 }}>
      <VectorMap
        basemap="light"
        contours={false}
        creditsHref={CREDITS_HREF}
        compactCredits
        workerBaseUrl={WORKER_BASE_URL}
        initialViewState={view}
        maxZoom={toVectorZoom(MAX_ZOOM)}
        onViewChange={({ longitude, latitude, zoom }) =>
          setView({ longitude, latitude, zoom })
        }
        onMapClick={([lng, lat]) => onPick({ lat, lng })}
        draftPoint={value ? [value.lng, value.lat] : null}
        // The map sends null when it moves; the pin stays where it was put, as Leaflet's marker does.
        onDraftPointChange={(point) =>
          point && onPick({ lat: point[1], lng: point[0] })
        }
      />
      <MapZoomButtons
        zoom={view.zoom}
        minZoom={0}
        maxZoom={toVectorZoom(MAX_ZOOM)}
        onZoom={(zoom) => setView({ ...view, zoom })}
        className="location-picker-zoom"
        sx={{
          position: 'absolute',
          top: CONTROL_MARGIN,
          right: CONTROL_MARGIN,
          display: { mobile: 'none', tablet: 'flex' },
        }}
      />
    </Box>
  );
}
