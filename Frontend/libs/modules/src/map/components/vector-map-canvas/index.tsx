// SPDX-License-Identifier: GPL-3.0-only
'use client';

import { Box } from '@mui/material';
import { VectorMap } from '@rescue-frontend/map';
import { Button, Callout, designTokens, Icons } from '@rescue-frontend/ui';
import Link from 'next/link';
import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useStore } from 'zustand';
import { useEventCallback } from 'usehooks-ts';

import { createSiteHref } from '../../../route/serialize';
import {
  MAP_VIEW_MAX_ZOOM,
  MAP_VIEW_MIN_ZOOM,
  toBasemap,
} from '../../constants';
import { isLocationCellId } from '../../location-cells';
import type {
  RescueMapClusterAppearance,
  RescueMapControllerValue,
  RescueMapDraftPoint,
  RescueMapLocationCell,
  RescueMapMarkerItem,
  RescueMapView,
  RescueMapViewportStoreLike,
} from '../../types';
import { createMapViewportStore } from '../../viewport-store';
import {
  CONTROL_MARGIN,
  scaleLineStyle,
  zoomPillStyle,
} from '../map-control-styles';
import { toSceneItems } from './items';
import {
  fromVectorZoom,
  sameInAddress,
  scaleBar,
  toVectorZoom,
  type VectorView,
} from './view';

const { color } = designTokens;

/** Where the 「資料來源」 link goes. */
const CREDITS_HREF = '/credits';
/** The folder of the site's public files that holds the tile-reading workers. */
const WORKER_BASE_URL = '/map-workers';
// The words of the notice for a browser without WebGL 2.
const NO_WEBGL2_WORDING = {
  message: '這個瀏覽器無法顯示地圖（需要 WebGL 2）。',
  listLink: '改看列表',
};
/** The same wait as the Leaflet canvas before a view is written to the controller. */
const VIEWPORT_SYNC_DEBOUNCE_MS = 250;
/** The scale line's longest, in px. */
const SCALE_MAX_WIDTH = 120;
/** The scale line clears the credits line under it. */
const SCALE_BOTTOM = 28;
const ZOOM_STEP = 1;
const EMPTY_VIEWPORT_STORE = createMapViewportStore({});

interface VectorMapCanvasProps {
  controller: RescueMapControllerValue;
  onMarkerClick: (item: RescueMapMarkerItem) => void;
  locationCells: readonly RescueMapLocationCell[];
  onLocationCellClick?: (cell: RescueMapLocationCell) => void;
  onMapClick?: (position: [number, number]) => void;
  viewportStore?: RescueMapViewportStoreLike;
  draftPoint?: RescueMapDraftPoint | null;
  onDraftPointChange?: (point: RescueMapDraftPoint | null) => void;
  draftPointAction?: ReactNode;
  onViewChange?: (view: RescueMapView) => void;
  showScale?: boolean;
  showZoomControl?: boolean;
  zoomControlTop?: number;
  clusterAppearance?: RescueMapClusterAppearance;
  threeD?: boolean;
}

const supportsWebGL2 = () =>
  Boolean(document.createElement('canvas').getContext('webgl2'));

/** The site's map drawn with the shared vector map: what `RescueMapCanvas` draws for the props the site passes. */
export function VectorMapCanvas({
  controller,
  onMarkerClick,
  locationCells,
  onLocationCellClick,
  onMapClick,
  viewportStore,
  draftPoint,
  onDraftPointChange,
  draftPointAction,
  onViewChange,
  showScale = false,
  showZoomControl = false,
  zoomControlTop,
  clusterAppearance,
  threeD = false,
}: VectorMapCanvasProps) {
  const [webgl2] = useState(supportsWebGL2);
  const items = useMemo(
    () =>
      toSceneItems({
        markers: controller.markers,
        closureAreas: controller.closureAreas,
        publicZones: controller.publicZones,
        locationCells,
      }),
    [
      controller.markers,
      controller.closureAreas,
      controller.publicZones,
      locationCells,
    ],
  );

  const viewport = useStore(viewportStore ?? EMPTY_VIEWPORT_STORE).position;
  const [centreLat, centreLng] =
    viewport?.center ?? controller.initialView.center;
  const stored = {
    longitude: centreLng,
    latitude: centreLat,
    zoom: toVectorZoom(viewport?.zoom ?? controller.initialView.zoom),
  };
  // Where the map is: it follows the address (a link, the back button) and the user, and holds
  // what the address hands back after the user moves as no move.
  const [view, setView] = useState<VectorView>(stored);
  const follow = useEffectEvent(() => {
    if (!sameInAddress(stored, view)) setView(stored);
  });
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => follow(), [stored.longitude, stored.latitude, stored.zoom]);

  const latest = useRef<{ view: VectorView; bbox: number[] } | null>(null);
  const timer = useRef<number>(undefined);
  const written = useRef<RescueMapView | null>(null);
  const write = useEventCallback(() => {
    if (!latest.current) return;
    const { view: v, bbox } = latest.current;
    const next = {
      center: [v.latitude, v.longitude] as [number, number],
      zoom: fromVectorZoom(v.zoom),
    };
    controller.setViewportState({
      ...next,
      bbox: bbox as [number, number, number, number],
    });
    // The page is told only of a move: the opening is not one, and a change of size alone is not either.
    const last = written.current;
    written.current = next;
    if (
      last &&
      (last.center[0] !== next.center[0] ||
        last.center[1] !== next.center[1] ||
        last.zoom !== next.zoom)
    )
      onViewChange?.(next);
  });
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const select = (id: string | null) => {
    if (!id) return;
    if (isLocationCellId(id)) {
      const cell = locationCells.find((c) => c.id === id.split('#')[0]);
      if (cell) onLocationCellClick?.(cell);
      return;
    }
    const marker = controller.markers.find((m) => m.id === id);
    if (marker) onMarkerClick(marker);
  };

  const zoomBy = (step: number) => {
    const zoom = Math.min(
      toVectorZoom(MAP_VIEW_MAX_ZOOM),
      Math.max(toVectorZoom(MAP_VIEW_MIN_ZOOM), view.zoom + step),
    );
    setView({ ...view, zoom });
  };

  const bar = scaleBar(
    view.latitude,
    fromVectorZoom(view.zoom),
    SCALE_MAX_WIDTH,
  );

  if (!webgl2) {
    return (
      <Box sx={{ display: 'grid', placeItems: 'center', height: '100%', p: 2 }}>
        <Callout tone="warning">
          {NO_WEBGL2_WORDING.message}
          <Box
            component={Link}
            href={createSiteHref('list', {
              dataType: controller.dataType,
              subDataTypes: controller.subDataTypes,
            })}
            sx={{ color: color.brand.secondary.subtle }}
          >
            {NO_WEBGL2_WORDING.listLink}
          </Box>
        </Callout>
      </Box>
    );
  }

  return (
    <Box sx={{ position: 'relative', width: '100%', height: '100%' }}>
      <VectorMap
        basemap={toBasemap(controller.baseLayer)}
        threeD={threeD}
        creditsHref={CREDITS_HREF}
        workerBaseUrl={WORKER_BASE_URL}
        initialViewState={view}
        minZoom={toVectorZoom(MAP_VIEW_MIN_ZOOM)}
        maxZoom={toVectorZoom(MAP_VIEW_MAX_ZOOM)}
        items={items}
        selectedId={controller.selectedMarkerId}
        onSelect={select}
        onMapClick={([lng, lat]) => onMapClick?.([lat, lng])}
        onViewChange={({ bounds, ...next }) => {
          setView(next);
          // The opening view goes to the controller at once, as the Leaflet canvas does; later ones wait.
          const opening = !latest.current;
          latest.current = { view: next, bbox: bounds };
          window.clearTimeout(timer.current);
          if (opening) write();
          else
            timer.current = window.setTimeout(write, VIEWPORT_SYNC_DEBOUNCE_MS);
        }}
        clusterAppearance={clusterAppearance === 'solid' ? 'solid' : 'gradient'}
        guestView={locationCells.length > 0}
        draftPoint={draftPoint ? [draftPoint.lng, draftPoint.lat] : null}
        onDraftPointChange={(point) =>
          onDraftPointChange?.(point && { lat: point[1], lng: point[0] })
        }
        draftPointAction={draftPointAction}
      />
      {showZoomControl && (
        <Box
          sx={{
            position: 'absolute',
            top: zoomControlTop ?? CONTROL_MARGIN,
            right: zoomControlTop === undefined ? CONTROL_MARGIN : 16,
            display: { mobile: 'none', tablet: 'flex' },
            flexDirection: 'column',
            bgcolor: color.bg.neutral.default,
            ...zoomPillStyle,
          }}
        >
          <Button
            iconOnly
            variant="ghost"
            aria-label="放大"
            title="放大"
            disabled={view.zoom >= toVectorZoom(MAP_VIEW_MAX_ZOOM)}
            onClick={() => zoomBy(ZOOM_STEP)}
          >
            <Icons.plus />
          </Button>
          <Button
            iconOnly
            variant="ghost"
            aria-label="縮小"
            title="縮小"
            disabled={view.zoom <= toVectorZoom(MAP_VIEW_MIN_ZOOM)}
            onClick={() => zoomBy(-ZOOM_STEP)}
          >
            <Icons.minus />
          </Button>
        </Box>
      )}
      {showScale && (
        <Box
          sx={{
            position: 'absolute',
            right: CONTROL_MARGIN,
            bottom: SCALE_BOTTOM,
            boxSizing: 'border-box',
            overflow: 'hidden',
            whiteSpace: 'nowrap',
            width: bar.width,
            ...scaleLineStyle(controller.dataType === 'ticket'),
          }}
        >
          {bar.label}
        </Box>
      )}
    </Box>
  );
}
