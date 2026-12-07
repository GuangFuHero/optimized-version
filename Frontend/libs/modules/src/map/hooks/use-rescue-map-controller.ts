// SPDX-License-Identifier: GPL-3.0-only
'use client';

import { responseData } from '@rescue-frontend/data-access';
import type { components } from '@rescue-frontend/data-access/openapi';
import { skipToken, useQuery } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import { useEventCallback, useIsClient } from 'usehooks-ts';
import { create } from 'zustand';

import { siteRestClient } from '../../session/site-clients';

import {
  BASE_LAYER_CONFIG,
  DEFAULT_BASE_LAYER,
  DEFAULT_RESCUE_MAP_OVERLAY_LAYERS,
  MAP_VIEW_TAIWAN,
  OVERLAY_LAYER_CONFIG,
  RESCUE_MAP_OVERLAY_LAYER_ORDER,
  isSelectableBaseLayer,
  isVectorBasemap,
  resolveBaseLayer,
} from '../constants';
import { RESCUE_MAP_MARKERS } from '../mock-data';
import type {
  RescueMapBaseLayer,
  RescueMapBoundingBox,
  RescueMapControllerValue,
  RescueMapDataType,
  RescueMapLayerPreferences,
  RescueMapMarkerItem,
  RescueMapOverlayLayer,
  RescueMapRouteState,
  RescueMapView,
} from '../types';
import { filterRescueMapMarkers } from '../utils/filter-markers';

type TileAttributionResponse = components['schemas']['AttributionResponse'];

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildAttributionMarkup(
  payload: TileAttributionResponse,
  fallback: string,
) {
  const text = payload.attribution_text?.trim();

  if (!text) {
    return fallback;
  }

  const escapedText = escapeHtml(text);
  // The credit links to the provider's own page, as OpenStreetMap's attribution guidelines suggest.
  const credit = /^https?:\/\//.test(payload.attribution_url)
    ? `<a href="${escapeHtml(payload.attribution_url)}" target="_blank" rel="noopener noreferrer">${escapedText}</a>`
    : escapedText;

  if (!payload.requires_logo || !payload.logo_url) {
    return credit;
  }

  const escapedLogoUrl = escapeHtml(payload.logo_url);

  return [
    '<span style="display:inline-flex;align-items:center;gap:6px;">',
    `<img src="${escapedLogoUrl}" alt="" style="height:14px;width:auto;vertical-align:middle;" />`,
    `<span>${credit}</span>`,
    '</span>',
  ].join('');
}

interface RescueMapControllerOptions {
  /** 受控的路由狀態（前台由網址驅動）。 */
  routeState?: RescueMapRouteState;
  /** 受控模式下，UI 互動需寫回的回呼（前台用於更新網址）。 */
  onRouteStateChange?: (next: RescueMapRouteState) => void;
  /** 覆寫預設 marker 資料源。 */
  sourceMarkers?: readonly RescueMapMarkerItem[];
  closureAreas?: readonly import('../types').RescueMapClosureArea[];
  publicZones?: readonly import('../types').RescueMapPublicZone[];
  /**
   * 是否用目前 bbox 過濾 marker。地圖畫布會關閉此行為——視窗外的標記本就
   * 不可見，關閉後視角移動不會重建 markers 陣列；列表頁維持開啟。
   */
  filterMarkersByBbox?: boolean;
  /**
   * 是否用搜尋詞過濾 marker。列表的任務維度會關閉：搜尋詞已經送給後端（`q`），後端比對的
   * 描述、需求名稱這裡看不到，再過濾一次會把命中的單濾掉。
   */
  filterMarkersBySearch?: boolean;
  /** Where the map opens with no position of its own yet; all of Taiwan when not given. */
  defaultView?: RescueMapView;
  /** The map is the shared vector map: its base layers are 淺色, 深色 and 衛星, and an old choice is read as the one it maps to. */
  vectorMap?: boolean;
}

const EMPTY_ROUTE_STATE: RescueMapRouteState = {};
const MAP_LAYER_PREFERENCE_STORAGE_KEY = 'rescue-map:layer-preferences';

const FALLBACK_LAYER_PREFERENCES: Required<
  Pick<RescueMapLayerPreferences, 'enabledOverlayLayers' | 'knownOverlayLayers'>
> = {
  enabledOverlayLayers: [...DEFAULT_RESCUE_MAP_OVERLAY_LAYERS],
  knownOverlayLayers: [...RESCUE_MAP_OVERLAY_LAYER_ORDER],
};

// Preferences saved before `knownOverlayLayers` knew only these.
const OVERLAY_LAYERS_BEFORE_PUBLIC_ZONES: readonly RescueMapOverlayLayer[] = [
  'closure-areas',
  'routes',
  'secondary-locations',
];

function normalizeOverlayLayers(
  value: unknown,
  fallback: readonly RescueMapOverlayLayer[],
): RescueMapOverlayLayer[] {
  if (!Array.isArray(value)) {
    return [...fallback];
  }

  const values = new Set(value);

  return RESCUE_MAP_OVERLAY_LAYER_ORDER.filter((layer) => values.has(layer));
}

export function normalizeLayerPreferences(
  value: unknown,
): RescueMapLayerPreferences {
  if (!value || typeof value !== 'object') {
    return FALLBACK_LAYER_PREFERENCES;
  }

  const candidate = value as Partial<RescueMapLayerPreferences>;
  const baseLayer =
    candidate.baseLayer &&
    (isSelectableBaseLayer(candidate.baseLayer) ||
      isVectorBasemap(candidate.baseLayer))
      ? candidate.baseLayer
      : undefined;

  const enabledOverlayLayers = normalizeOverlayLayers(
    candidate.enabledOverlayLayers,
    FALLBACK_LAYER_PREFERENCES.enabledOverlayLayers,
  );
  const knownOverlayLayers = new Set(
    Array.isArray(candidate.knownOverlayLayers)
      ? candidate.knownOverlayLayers
      : OVERLAY_LAYERS_BEFORE_PUBLIC_ZONES,
  );

  return {
    baseLayer,
    // A layer added since these were saved starts as its default: its absence from them was no one's
    // choice.
    enabledOverlayLayers: RESCUE_MAP_OVERLAY_LAYER_ORDER.filter(
      (layer) =>
        enabledOverlayLayers.includes(layer) ||
        (!knownOverlayLayers.has(layer) &&
          DEFAULT_RESCUE_MAP_OVERLAY_LAYERS.includes(layer)),
    ),
    knownOverlayLayers: [...RESCUE_MAP_OVERLAY_LAYER_ORDER],
  };
}

export function readLayerPreferences(): RescueMapLayerPreferences {
  if (typeof window === 'undefined') {
    return FALLBACK_LAYER_PREFERENCES;
  }

  // A browser that blocks site data throws on any touch of localStorage: the map then opens on its
  // default layer.
  try {
    const storedValue = window.localStorage.getItem(
      MAP_LAYER_PREFERENCE_STORAGE_KEY,
    );

    return storedValue
      ? normalizeLayerPreferences(JSON.parse(storedValue))
      : FALLBACK_LAYER_PREFERENCES;
  } catch {
    return FALLBACK_LAYER_PREFERENCES;
  }
}

export function writeLayerPreferences(preferences: RescueMapLayerPreferences) {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.setItem(
      MAP_LAYER_PREFERENCE_STORAGE_KEY,
      JSON.stringify(preferences),
    );
  } catch {
    // Blocked site data: the layers picked hold until the page closes.
  }
}

const useLayerPreferences = create(readLayerPreferences);

export function useRescueMapController({
  routeState,
  onRouteStateChange,
  sourceMarkers = RESCUE_MAP_MARKERS,
  closureAreas: sourceClosureAreas = [],
  publicZones: sourcePublicZones = [],
  filterMarkersByBbox = true,
  filterMarkersBySearch = true,
  defaultView = MAP_VIEW_TAIWAN,
  vectorMap = false,
}: RescueMapControllerOptions = {}): RescueMapControllerValue {
  // 受控（提供 onRouteStateChange）由外部網址驅動；
  // 非受控（後台）則退回內部狀態，維持既有行為。
  const isControlled = onRouteStateChange != null;
  const [internalState, setInternalState] =
    useState<RescueMapRouteState>(EMPTY_ROUTE_STATE);
  const isClient = useIsClient();
  const storedPreferences = useLayerPreferences();
  const layerPreferences: RescueMapLayerPreferences = isClient
    ? storedPreferences
    : FALLBACK_LAYER_PREFERENCES;
  const state = isControlled
    ? (routeState ?? EMPTY_ROUTE_STATE)
    : internalState;
  const baseLayer: RescueMapBaseLayer = resolveBaseLayer(
    state.baseLayer ?? layerPreferences.baseLayer ?? DEFAULT_BASE_LAYER,
    vectorMap,
  );
  // The vector map has no tile layer or attribution of its own to look up: it reads the default's.
  const leafletLayer = isVectorBasemap(baseLayer)
    ? DEFAULT_BASE_LAYER
    : baseLayer;

  // Without an answer — the API unavailable — the layer keeps the attribution it is configured with.
  const attributionSource = BASE_LAYER_CONFIG[leafletLayer]?.attributionSource;
  const { data: attributionPayload } = useQuery({
    queryKey: ['map', 'attribution', attributionSource],
    queryFn: attributionSource
      ? ({ signal }) =>
          siteRestClient
            .GET('/api/v1/map/attribution/{type_}/{source}', {
              params: { path: attributionSource },
              cache: 'force-cache',
              signal,
            })
            .then(responseData)
      : skipToken,
    staleTime: Infinity,
    retry: false,
    meta: { quietErrors: true },
  });

  const updateLayerPreferences = useCallback(
    (
      updater: (
        current: RescueMapLayerPreferences,
      ) => RescueMapLayerPreferences,
    ) => {
      const next = normalizeLayerPreferences(
        updater(useLayerPreferences.getState()),
      );
      useLayerPreferences.setState(next, true);
      writeLayerPreferences(next);
    },
    [],
  );

  const pending = useRef<{
    previous: RescueMapRouteState;
    next: RescueMapRouteState;
  } | null>(null);
  const readState = useEventCallback(() =>
    pending.current?.previous === state ? pending.current.next : state,
  );

  const commit = useEventCallback((next: RescueMapRouteState) => {
    pending.current = { previous: state, next };

    if (isControlled) {
      onRouteStateChange(next);
      return;
    }

    setInternalState(next);
  });

  const [layerPanelOpen, setLayerPanelOpen] = useState(false);
  const openLayerPanel = useCallback(() => setLayerPanelOpen(true), []);
  const closeLayerPanel = useCallback(() => setLayerPanelOpen(false), []);

  const dataType = state.dataType;
  const subDataTypes = state.subDataTypes ?? [];
  const enabledOverlayLayers = normalizeOverlayLayers(
    layerPreferences.enabledOverlayLayers,
    FALLBACK_LAYER_PREFERENCES.enabledOverlayLayers,
  );
  const enabledOverlayLayerSet = new Set(enabledOverlayLayers);
  const selectedMarkerId = state.selectedMarkerId;

  const setBaseLayer = useCallback(
    (layer: RescueMapBaseLayer) => {
      if (
        !(vectorMap ? isVectorBasemap(layer) : isSelectableBaseLayer(layer))
      ) {
        return;
      }

      commit({ ...readState(), baseLayer: layer });
      updateLayerPreferences((current) => ({ ...current, baseLayer: layer }));
    },
    [commit, updateLayerPreferences, readState, vectorMap],
  );

  const toggleOverlayLayer = useCallback(
    (layer: RescueMapOverlayLayer) => {
      if (OVERLAY_LAYER_CONFIG[layer].disabledReason) {
        return;
      }

      updateLayerPreferences((current) => {
        const currentLayers = new Set(
          normalizeOverlayLayers(
            current.enabledOverlayLayers,
            FALLBACK_LAYER_PREFERENCES.enabledOverlayLayers,
          ),
        );

        if (currentLayers.has(layer)) {
          currentLayers.delete(layer);
        } else {
          currentLayers.add(layer);
        }

        return {
          ...current,
          enabledOverlayLayers: RESCUE_MAP_OVERLAY_LAYER_ORDER.filter(
            (candidate) => currentLayers.has(candidate),
          ),
        };
      });
    },
    [updateLayerPreferences],
  );

  const setDataType = useCallback(
    (nextDataType: RescueMapDataType) => {
      if (readState().dataType === nextDataType) {
        return;
      }

      // 切換維度時清除子分類與詳情，避免殘留另一維度的選取。
      commit({
        ...readState(),
        dataType: nextDataType,
        subDataTypes: [],
        selectedMarkerId: undefined,
      });
    },
    [commit, readState],
  );

  const toggleSubDataType = useCallback(
    (value: string) => {
      const current = new Set(readState().subDataTypes ?? []);

      if (current.has(value)) {
        current.delete(value);
      } else {
        current.add(value);
      }

      commit({ ...readState(), subDataTypes: [...current] });
    },
    [commit, readState],
  );

  const setSelectedMarkerId = useCallback(
    (markerId: string | undefined) => {
      commit({ ...readState(), selectedMarkerId: markerId });
    },
    [commit, readState],
  );

  const setViewportState = useCallback(
    (next: {
      center: [number, number];
      zoom: number;
      bbox: RescueMapBoundingBox;
    }) => {
      const current = readState();
      const currentPosition = current.position;
      const currentBbox = current.bbox;

      const positionUnchanged =
        currentPosition?.zoom === next.zoom &&
        currentPosition.center[0] === next.center[0] &&
        currentPosition.center[1] === next.center[1];
      const bboxUnchanged =
        currentBbox?.[0] === next.bbox[0] &&
        currentBbox?.[1] === next.bbox[1] &&
        currentBbox?.[2] === next.bbox[2] &&
        currentBbox?.[3] === next.bbox[3];

      if (positionUnchanged && bboxUnchanged) {
        return;
      }

      commit({
        ...current,
        position: {
          center: next.center,
          zoom: next.zoom,
        },
        bbox: next.bbox,
      });
    },
    [commit, readState],
  );

  const tileLayer = (() => {
    const baseConfig = BASE_LAYER_CONFIG[leafletLayer];
    const resolvedAttribution =
      attributionPayload &&
      buildAttributionMarkup(attributionPayload, baseConfig.attribution);

    if (
      !resolvedAttribution ||
      resolvedAttribution === baseConfig.attribution
    ) {
      return baseConfig;
    }

    return {
      ...baseConfig,
      attribution: resolvedAttribution,
    };
  })();
  // 只取用過濾真正需要的欄位；視角（position／bbox）提交不應重建 markers 陣列，
  // 否則地圖每次移動都會觸發下游 marker 圖層重新同步。
  const filterBbox = filterMarkersByBbox ? state.bbox : undefined;
  const filterSearch = filterMarkersBySearch ? state.search : undefined;
  const markerFilterState = {
    dataType: state.dataType,
    subDataTypes: state.subDataTypes,
    search: filterSearch,
    bbox: filterBbox,
  } satisfies RescueMapRouteState;
  const markers = (() => {
    return filterRescueMapMarkers(sourceMarkers, markerFilterState);
  })();
  const closureAreas = enabledOverlayLayerSet.has('closure-areas')
    ? [...sourceClosureAreas]
    : [];
  const publicZones = enabledOverlayLayerSet.has('public-zones')
    ? [...sourcePublicZones]
    : [];
  const overlayLayerMeta = (() => {
    return {
      'closure-areas': {
        itemCount: sourceClosureAreas.length,
        sourceLabel: 'areas (hazardous_zone)',
      },
      'public-zones': {
        itemCount: sourcePublicZones.length,
        sourceLabel: 'areas (team_zone, mark_zone)',
      },
      routes: {
        itemCount: 0,
        sourceLabel: 'routes + base_geometries',
      },
      'secondary-locations': {
        itemCount: 0,
        sourceLabel: 'secondary_locations + base_geometries',
      },
    } as const;
  })();
  const initialView = {
    center: state.position?.center ?? defaultView.center,
    zoom: state.position?.zoom ?? defaultView.zoom,
  };

  return {
    baseLayer,
    setBaseLayer,
    dataType,
    setDataType,
    subDataTypes,
    toggleSubDataType,
    enabledOverlayLayers,
    toggleOverlayLayer,
    selectedMarkerId,
    setSelectedMarkerId,
    setViewportState,
    layerPanelOpen,
    openLayerPanel,
    closeLayerPanel,
    markers,
    closureAreas,
    publicZones,
    overlayLayerMeta,
    tileLayer,
    initialView,
  };
}
