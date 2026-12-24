// SPDX-License-Identifier: GPL-3.0-only
'use client';

import { Box } from '@mui/material';
import { fitBounds, VectorMap } from '@rescue-frontend/map';
import { useEffect, useRef, useState } from 'react';

import { MAP_VIEW_MAX_ZOOM, MAP_VIEW_MIN_ZOOM } from '../../constants';
import { CONTROL_MARGIN } from '../map-control-styles';
import { CREDITS_HREF, WORKER_BASE_URL } from '../vector-map-canvas';
import type { VectorView } from '../vector-map-canvas/view';
import { MapZoomButtons } from '../vector-map-canvas/zoom-buttons';
import type { MapBounds, MapViewPickerRequest, MapViewValue } from './types';

/** A move that has not changed for this long has settled: a fractional zoom is then made whole. */
const SETTLE_MS = 250;

interface VectorMapViewPickerCanvasProps {
  label: string;
  initial: MapViewValue;
  editable: boolean;
  onMove: (view: MapViewValue, bounds: MapBounds) => void;
  request: MapViewPickerRequest | null;
  bounds?: MapBounds;
  wholeZoom?: boolean;
}

/** The view picker drawn with the shared vector map. */
export function VectorMapViewPickerCanvas({
  label,
  initial,
  editable,
  onMove,
  request,
  bounds,
  wholeZoom = true,
}: VectorMapViewPickerCanvasProps) {
  const [view, setView] = useState<VectorView>({
    longitude: initial.lng,
    latitude: initial.lat,
    zoom: initial.zoom,
  });
  const [asked, setAsked] = useState<MapViewPickerRequest | null>(null);
  if (request !== asked) {
    setAsked(request);
    if (request)
      setView({
        longitude: request.view.lng,
        latitude: request.view.lat,
        zoom: request.view.zoom,
      });
  }
  const [opening] = useState(bounds);
  const framed = useRef<{ view: VectorView; width: number; height: number }>(
    undefined,
  );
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
        minZoom={MAP_VIEW_MIN_ZOOM}
        maxZoom={MAP_VIEW_MAX_ZOOM}
        onViewChange={({
          longitude,
          latitude,
          zoom,
          width,
          height,
          bounds: shown,
        }) => {
          // The box is framed for the map's size, and again for a new size while the view
          // is still the framed one. The framed view is not reported, only the first move away from it.
          const at = framed.current;
          const onFrame =
            !!at &&
            longitude === at.view.longitude &&
            latitude === at.view.latitude &&
            zoom === at.view.zoom;
          if (
            opening &&
            (!at || (onFrame && (width !== at.width || height !== at.height)))
          ) {
            const fit = fitBounds({ width, height }, opening, {
              maxZoom: MAP_VIEW_MAX_ZOOM,
            });
            const framedView = {
              longitude: fit.longitude,
              latitude: fit.latitude,
              zoom: Math.max(fit.zoom, MAP_VIEW_MIN_ZOOM),
            };
            framed.current = { view: framedView, width, height };
            setView(framedView);
            return;
          }
          if (opening && onFrame) return;
          setView({ longitude, latitude, zoom });
          onMove({ lat: latitude, lng: longitude, zoom }, shown);
          window.clearTimeout(timer.current);
          if (wholeZoom && zoom !== Math.round(zoom))
            timer.current = window.setTimeout(
              () => setView({ longitude, latitude, zoom: Math.round(zoom) }),
              SETTLE_MS,
            );
        }}
      />
      {editable && (
        <MapZoomButtons
          zoom={view.zoom}
          minZoom={MAP_VIEW_MIN_ZOOM}
          maxZoom={MAP_VIEW_MAX_ZOOM}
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
