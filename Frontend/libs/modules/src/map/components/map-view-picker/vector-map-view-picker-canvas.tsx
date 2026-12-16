// SPDX-License-Identifier: GPL-3.0-only
'use client';

import { Box } from '@mui/material';
import { VectorMap } from '@rescue-frontend/map';
import { useEffect, useRef, useState } from 'react';

import { MAP_VIEW_MAX_ZOOM, MAP_VIEW_MIN_ZOOM } from '../../constants';
import { CONTROL_MARGIN } from '../map-control-styles';
import { CREDITS_HREF, WORKER_BASE_URL } from '../vector-map-canvas';
import {
  fromVectorZoom,
  toVectorZoom,
  type VectorView,
} from '../vector-map-canvas/view';
import { MapZoomButtons } from '../vector-map-canvas/zoom-buttons';
import type { MapViewPickerRequest, MapViewValue } from './types';

/** A move that has not changed for this long has settled: a fractional zoom is then made whole. */
const SETTLE_MS = 250;

interface VectorMapViewPickerCanvasProps {
  label: string;
  initial: MapViewValue;
  editable: boolean;
  onMove: (view: MapViewValue) => void;
  request: MapViewPickerRequest | null;
}

/** The view picker drawn with the shared vector map: `MapViewPickerCanvas`, in place of Leaflet. */
export function VectorMapViewPickerCanvas({
  label,
  initial,
  editable,
  onMove,
  request,
}: VectorMapViewPickerCanvasProps) {
  const [view, setView] = useState<VectorView>({
    longitude: initial.lng,
    latitude: initial.lat,
    zoom: toVectorZoom(initial.zoom),
  });
  const [asked, setAsked] = useState<MapViewPickerRequest | null>(null);
  if (request !== asked) {
    setAsked(request);
    if (request)
      setView({
        longitude: request.view.lng,
        latitude: request.view.lat,
        zoom: toVectorZoom(request.view.zoom),
      });
  }
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <Box
      role={editable ? 'application' : 'img'}
      aria-label={
        editable ? `${label}：用方向鍵移動地圖，按 + 或 − 放大縮小` : label
      }
      // Pointer events off still leaves the canvas a tab stop that the keyboard moves.
      inert={!editable}
      sx={{
        position: 'absolute',
        inset: 0,
        pointerEvents: editable ? undefined : 'none',
      }}
    >
      <VectorMap
        basemap="light"
        contours={false}
        creditsHref={CREDITS_HREF}
        compactCredits
        workerBaseUrl={WORKER_BASE_URL}
        initialViewState={view}
        minZoom={toVectorZoom(MAP_VIEW_MIN_ZOOM)}
        maxZoom={toVectorZoom(MAP_VIEW_MAX_ZOOM)}
        onViewChange={({ longitude, latitude, zoom }) => {
          setView({ longitude, latitude, zoom });
          onMove({ lat: latitude, lng: longitude, zoom: fromVectorZoom(zoom) });
          window.clearTimeout(timer.current);
          if (zoom !== Math.round(zoom))
            timer.current = window.setTimeout(
              () => setView({ longitude, latitude, zoom: Math.round(zoom) }),
              SETTLE_MS,
            );
        }}
      />
      {editable && (
        <MapZoomButtons
          zoom={view.zoom}
          minZoom={toVectorZoom(MAP_VIEW_MIN_ZOOM)}
          maxZoom={toVectorZoom(MAP_VIEW_MAX_ZOOM)}
          onZoom={(zoom) => setView({ ...view, zoom })}
          sx={{
            position: 'absolute',
            top: CONTROL_MARGIN,
            right: CONTROL_MARGIN,
            display: { mobile: 'none', tablet: 'flex' },
          }}
        />
      )}
    </Box>
  );
}
