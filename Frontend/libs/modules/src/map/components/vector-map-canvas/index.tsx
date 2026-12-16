// SPDX-License-Identifier: GPL-3.0-only
'use client';

import { Box } from '@mui/material';
import { fitBounds, VectorMap } from '@rescue-frontend/map';
import { Callout, designTokens } from '@rescue-frontend/ui';
import Link from 'next/link';
import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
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
  RescueMapDraftArea,
  RescueMapDraftPoint,
  RescueMapEditArea,
  RescueMapHandle,
  RescueMapHandleView,
  RescueMapLocationCell,
  RescueMapMarkerItem,
  RescueMapView,
  RescueMapViewportStoreLike,
} from '../../types';
import { createMapViewportStore } from '../../viewport-store';
import { CONTROL_MARGIN, scaleLineStyle } from '../map-control-styles';
import { toSceneItems } from './items';
import {
  fromVectorZoom,
  sameInAddress,
  scaleBar,
  toVectorZoom,
  type VectorView,
} from './view';
import { NO_WEBGL2_WORDING, supportsWebGL2 } from './webgl2';
import { MapZoomButtons } from './zoom-buttons';

const { color, spacing } = designTokens;

/** Where the 「資料來源」 link goes. */
export const CREDITS_HREF = '/credits';
/** The folder of the site's public files that holds the tile-reading workers. */
export const WORKER_BASE_URL = '/map-workers';
/** The same wait as the Leaflet canvas before a view is written to the controller. */
const VIEWPORT_SYNC_DEBOUNCE_MS = 250;
/** The scale line's longest, in px. */
const SCALE_MAX_WIDTH = 120;
const EMPTY_VIEWPORT_STORE = createMapViewportStore({});

/** [lat, lng] to [lng, lat] and back. */
const flip = (points: [number, number][]) =>
  points.map(([a, b]): [number, number] => [b, a]);

/** The view the map last reported, in Leaflet's zoom. */
function readView(
  latest: RefObject<{
    view: VectorView;
    bbox: number[];
    width: number;
    height: number;
  } | null>,
): RescueMapHandleView {
  const { view, bbox, width, height } = latest.current as NonNullable<
    typeof latest.current
  >;
  const [west, south, east, north] = bbox;
  return {
    center: [view.latitude, view.longitude],
    zoom: fromVectorZoom(view.zoom),
    west,
    south,
    east,
    north,
    width,
    height,
  };
}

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
  compactCredits?: boolean;
  clusterAppearance?: RescueMapClusterAppearance;
  draftArea?: RescueMapDraftArea | null;
  editArea?: RescueMapEditArea | null;
  cursor?: string;
  disableDoubleClickZoom?: boolean;
  editingArea?: boolean;
  /** In Leaflet's zoom. */
  clusterMaxZoom?: number;
  onMapReady?: (handle: RescueMapHandle) => void;
  /** Whether the no-WebGL 2 notice links to the list. */
  listLink?: boolean;
}

/** The map drawn with the shared vector map: what `RescueMapCanvas` draws for the props the pages pass. */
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
  compactCredits,
  clusterAppearance,
  draftArea,
  editArea,
  cursor,
  disableDoubleClickZoom,
  editingArea,
  clusterMaxZoom,
  onMapReady,
  listLink,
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

  // The ticket map marks its open ticket on the pin and clears the controller's selection.
  const selectedId =
    controller.selectedMarkerId ??
    controller.markers.find((marker) => marker.pin?.selected)?.id;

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

  const latest = useRef<{
    view: VectorView;
    bbox: number[];
    width: number;
    height: number;
  } | null>(null);
  const listeners = useRef(new Set<(view: RescueMapHandleView) => void>());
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
    listeners.current.forEach((listener) => listener(readView(latest)));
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

  const handle = useMemo<RescueMapHandle>(
    () => ({
      move(target, { duration } = {}) {
        const at = latest.current;
        if (!at) return;
        const next: VectorView =
          'bounds' in target
            ? fitBounds(at, target.bounds, {
                padding: target.padding,
                maxZoom: toVectorZoom(target.maxZoom ?? MAP_VIEW_MAX_ZOOM),
              })
            : {
                latitude: target.center[0],
                longitude: target.center[1],
                zoom: toVectorZoom(target.zoom),
              };
        const goal = {
          longitude: next.longitude,
          latitude: next.latitude,
          zoom: Math.min(
            toVectorZoom(MAP_VIEW_MAX_ZOOM),
            Math.max(toVectorZoom(MAP_VIEW_MIN_ZOOM), next.zoom),
          ),
          transitionMs: duration,
        };
        setView(goal);
        // A move to where the map already is reports nothing, but still ends.
        if (
          goal.longitude === at.view.longitude &&
          goal.latitude === at.view.latitude &&
          goal.zoom === at.view.zoom
        )
          window.setTimeout(
            () => listeners.current.forEach((l) => l(readView(latest))),
            0,
          );
      },
      view: () => readView(latest),
      subscribe(listener) {
        listeners.current.add(listener);
        return () => void listeners.current.delete(listener);
      },
    }),
    [],
  );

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
          {listLink && (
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
          )}
        </Callout>
      </Box>
    );
  }

  return (
    <Box sx={{ position: 'relative', width: '100%', height: '100%' }}>
      <VectorMap
        basemap={toBasemap(controller.baseLayer)}
        creditsHref={CREDITS_HREF}
        compactCredits={compactCredits}
        aboveCredits={
          showScale && (
            <Box
              sx={{
                mr: `${CONTROL_MARGIN}px`,
                mb: `${spacing[2]}px`,
                boxSizing: 'border-box',
                overflow: 'hidden',
                whiteSpace: 'nowrap',
                width: bar.width,
                ...scaleLineStyle(controller.dataType === 'ticket'),
              }}
            >
              {bar.label}
            </Box>
          )
        }
        workerBaseUrl={WORKER_BASE_URL}
        initialViewState={view}
        minZoom={toVectorZoom(MAP_VIEW_MIN_ZOOM)}
        maxZoom={toVectorZoom(MAP_VIEW_MAX_ZOOM)}
        items={items}
        selectedId={selectedId}
        onSelect={select}
        onMapClick={([lng, lat]) => onMapClick?.([lat, lng])}
        onViewChange={({
          longitude,
          latitude,
          zoom,
          bounds,
          width,
          height,
        }) => {
          const next = { longitude, latitude, zoom };
          setView(next);
          // The opening view goes to the controller at once, as the Leaflet canvas does; later ones wait.
          const opening = !latest.current;
          latest.current = { view: next, bbox: bounds, width, height };
          window.clearTimeout(timer.current);
          if (opening) {
            write();
            onMapReady?.(handle);
          } else
            timer.current = window.setTimeout(write, VIEWPORT_SYNC_DEBOUNCE_MS);
        }}
        clusterAppearance={clusterAppearance === 'solid' ? 'solid' : 'gradient'}
        guestView={locationCells.length > 0}
        draftPoint={draftPoint ? [draftPoint.lng, draftPoint.lat] : null}
        onDraftPointChange={(point) =>
          onDraftPointChange?.(point && { lat: point[1], lng: point[0] })
        }
        draftPointAction={draftPointAction}
        drawArea={
          draftArea
            ? {
                points: flip(draftArea.points),
                invalid: draftArea.invalid,
                onChange:
                  draftArea.drawing &&
                  ((points) => draftArea.drawing?.onChange(flip(points))),
                onFinish:
                  draftArea.drawing && (() => draftArea.drawing?.onFinish()),
              }
            : undefined
        }
        editArea={
          editArea
            ? {
                points: flip(editArea.points),
                invalid: editArea.invalid,
                onChange: (points) => editArea.onChange(flip(points)),
              }
            : undefined
        }
        cursor={cursor}
        doubleClickZoom={!disableDoubleClickZoom}
        clusterMaxZoom={
          editingArea
            ? -1
            : clusterMaxZoom === undefined
              ? undefined
              : toVectorZoom(clusterMaxZoom)
        }
      />
      {showZoomControl && (
        <MapZoomButtons
          zoom={view.zoom}
          minZoom={toVectorZoom(MAP_VIEW_MIN_ZOOM)}
          maxZoom={toVectorZoom(MAP_VIEW_MAX_ZOOM)}
          onZoom={(zoom) => setView({ ...view, zoom })}
          sx={{
            position: 'absolute',
            top: zoomControlTop ?? CONTROL_MARGIN,
            right: zoomControlTop === undefined ? CONTROL_MARGIN : 16,
            display: { mobile: 'none', tablet: 'flex' },
            transition: 'top 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
          }}
        />
      )}
    </Box>
  );
}
