// SPDX-License-Identifier: GPL-3.0-only
import {
  Box,
  Route,
  Ban,
  MapPin,
  MapIcon,
  MapPinned,
  Satellite,
} from 'lucide-react';
import { designTokens } from '@rescue-frontend/ui';

import type {
  RescueMapBaseLayer,
  RescueMapBaseLayerConfig,
  RescueMapLeafletBaseLayer,
  RescueMapOverlayLayer,
  RescueMapOverlayLayerConfig,
  RescueMapPublicZone,
  RescueMapVectorBaseLayer,
} from './types';

const { color, primitives } = designTokens;

/**
 * Basemap swatches are pictures of terrain, not UI surfaces, so they reach the raw green ramp
 * rather than a semantic token — the design system has no `bg.terrain`, and inventing one for a
 * 40px thumbnail would put a colour in the palette that no interface element ever uses.
 */
const TERRAIN_PREVIEW = `linear-gradient(135deg, ${primitives.color.green[500]} 0%, ${primitives.color.green[700]} 100%)`;
const STREET_PREVIEW = `linear-gradient(135deg, ${color.bg.neutral.sunken} 0%, ${color.border.default} 100%)`;

/**
 * Where a map opens when the disaster has no map view set: all of Taiwan, never a hard-coded township
 * (prototype `wg-bridge.js` MAP-VIEW-102).
 */
export const MAP_VIEW_TAIWAN: {
  center: [number, number];
  zoom: number;
} = {
  center: [23.65, 120.95],
  zoom: 7,
};

/**
 * The zooms a map view is saved at: the main map's own range (`rescue-map-canvas`), which the backend
 * holds a saved view to as well (ADR-395).
 */
export const MAP_VIEW_MIN_ZOOM = 7;
export const MAP_VIEW_MAX_ZOOM = 18;

export const RESCUE_MAP_DESKTOP_DETAIL_DRAWER_WIDTH = 352;

export const BASE_LAYER_CONFIG: Record<
  RescueMapLeafletBaseLayer,
  RescueMapBaseLayerConfig
> = {
  'osm-direct': {
    label: 'OSM 標準街道圖',
    description: '',
    preview: STREET_PREVIEW,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    tileSourceType: 'road',
    tileSource: 'osm-direct',
    icon: MapIcon,
  },
  osm: {
    label: 'OSM 標準街道圖',
    description: '快取資源',
    preview: STREET_PREVIEW,
    attribution: '&copy; OpenStreetMap contributors',
    attributionSource: { type_: 'road', source: 'osm' },
    url: '/api/v1/map/tile/road/osm/{z}/{x}/{y}',
    tileSourceType: 'road',
    tileSource: 'osm',
    icon: MapIcon,
  },
  eox: {
    label: '衛星影像（EOX）',
    description: '適合觀察地形與現地狀況',
    preview: TERRAIN_PREVIEW,
    attribution:
      'EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2024)',
    attributionSource: { type_: 'satellite', source: 'eox' },
    url: '/api/v1/map/tile/satellite/eox/{z}/{x}/{y}',
    tileSourceType: 'satellite',
    tileSource: 'eox',
    icon: Satellite,
    licenseNote: '僅限非商業用途（CC BY-NC-SA 4.0）',
  },
  nasa_gibs: {
    label: '衛星影像（NASA GIBS）',
    description: 'NASA HLS Sentinel-2 最新日期前一日的過境影像，可能有雲或空白',
    preview: TERRAIN_PREVIEW,
    attribution:
      '&copy; NASA EOSDIS GIBS, contains modified Copernicus Sentinel data',
    attributionSource: { type_: 'satellite', source: 'nasa_gibs' },
    url: '/api/v1/map/tile/satellite/nasa_gibs/{z}/{x}/{y}',
    tileSourceType: 'satellite',
    tileSource: 'nasa_gibs',
    icon: Satellite,
    maxNativeZoom: 12,
  },
  nlsc: {
    label: '衛星影像（國土測繪中心）',
    description: '內政部國土測繪中心混合正射影像',
    preview: TERRAIN_PREVIEW,
    attribution: '&copy; 內政部國土測繪中心',
    attributionSource: { type_: 'satellite', source: 'nlsc' },
    url: '/api/v1/map/tile/satellite/nlsc/{z}/{x}/{y}',
    tileSourceType: 'satellite',
    tileSource: 'nlsc',
    icon: Satellite,
    licenseNote: '依國土測繪圖資服務雲服務使用條款',
  },
};

// The words of the vector map's layer panel.
const VECTOR_MAP_WORDING = {
  light: { label: '淺色', description: '街道與地名' },
  dark: { label: '深色', description: '夜間檢視' },
  satellite: { label: '衛星', description: '衛星與航照影像' },
  threeD: { label: '3D', description: '地形起伏與立體建物' },
};

/** The basemaps the site's layer panel offers on the vector map. */
export const VECTOR_BASEMAP_CONFIG: Record<
  RescueMapVectorBaseLayer,
  Pick<RescueMapBaseLayerConfig, 'label' | 'description' | 'preview' | 'icon'>
> = {
  light: {
    ...VECTOR_MAP_WORDING.light,
    preview: STREET_PREVIEW,
    icon: MapIcon,
  },
  dark: {
    ...VECTOR_MAP_WORDING.dark,
    preview: STREET_PREVIEW,
    icon: MapIcon,
  },
  satellite: {
    ...VECTOR_MAP_WORDING.satellite,
    preview: TERRAIN_PREVIEW,
    icon: Satellite,
  },
};

/** The 3D switch of the vector map's layer panel, drawn as an overlay layer's row. */
export const VECTOR_THREE_D_CONFIG: RescueMapOverlayLayerConfig = {
  ...VECTOR_MAP_WORDING.threeD,
  color: color.brand.secondary.default,
  icon: Box,
};

export const isVectorBasemap = (
  layer: string,
): layer is RescueMapVectorBaseLayer =>
  Object.prototype.hasOwnProperty.call(VECTOR_BASEMAP_CONFIG, layer);

/** The vector map's basemap for any layer: the old road layers are 淺色, the old satellite layers 衛星. */
export function toBasemap(layer: RescueMapBaseLayer): RescueMapVectorBaseLayer {
  if (isVectorBasemap(layer)) {
    return layer;
  }

  return layer === 'osm-direct' || layer === 'osm' ? 'light' : 'satellite';
}

/** The base layer a map shows for the one asked for (the address, the saved choice): the vector map's basemap, or on Leaflet a layer it can draw. */
export function resolveBaseLayer(
  requested: RescueMapBaseLayer,
  vectorMap: boolean,
): RescueMapBaseLayer {
  if (vectorMap) {
    return toBasemap(requested);
  }

  return isVectorBasemap(requested) ? DEFAULT_BASE_LAYER : requested;
}

/** The base layer a map opens on, until the viewer picks another. */
export const DEFAULT_BASE_LAYER: RescueMapLeafletBaseLayer = 'osm-direct';

/** 可選取並寫入偏好設定的底圖：已知、未隱藏且未停用。 */
export function isSelectableBaseLayer(
  layer: string,
): layer is RescueMapLeafletBaseLayer {
  if (!Object.prototype.hasOwnProperty.call(BASE_LAYER_CONFIG, layer)) {
    return false;
  }

  const config = BASE_LAYER_CONFIG[layer as RescueMapLeafletBaseLayer];

  return !config.hidden && !config.disabledReason;
}

export const RESCUE_MAP_OVERLAY_LAYER_ORDER: readonly RescueMapOverlayLayer[] =
  ['closure-areas', 'public-zones', 'routes', 'secondary-locations'];

export const DEFAULT_RESCUE_MAP_OVERLAY_LAYERS: readonly RescueMapOverlayLayer[] =
  ['closure-areas', 'public-zones'];

/**
 * The backend keeps no colour for an area, so each kind of zone takes one: the prototype back
 * office's legend for it (`map-panel.jsx:255`, from its `ZONE_COLORS`), picked there to stay clear of
 * the tickets' priority colours and of the 危險區's orange.
 */
export const PUBLIC_ZONE_COLORS: Record<RescueMapPublicZone['kind'], string> = {
  team_zone: designTokens.color.bg.map.teamZone,
  mark_zone: designTokens.color.bg.map.markZone,
};

export const OVERLAY_LAYER_CONFIG: Record<
  RescueMapOverlayLayer,
  RescueMapOverlayLayerConfig
> = {
  'closure-areas': {
    label: '封閉區域',
    description: '危險地帶與暫時封鎖範圍',
    // `fg.warning` is scoped to the warning-subtle fill; on this panel's white surface it is
    // 3.79:1. The orange-family text token that survives a white background is the primary
    // subtle tone (5.90:1), and closure areas are warm-toned either way.
    color: color.brand.primary.subtle,
    icon: Ban,
    sourceLabel: 'areas (hazardous_zone)',
  },
  'public-zones': {
    label: '責任區與標示區',
    description: '團隊負責的範圍，和志工休息區、集合點等',
    guestLabel: '標示區',
    guestDescription: '志工休息區、集合點等',
    guestNote: '責任區要登入才看得到',
    // The 責任區's indigo: 7.9:1 on the panel's white surface.
    color: PUBLIC_ZONE_COLORS.team_zone,
    icon: MapPinned,
    sourceLabel: 'areas (team_zone, mark_zone)',
  },
  routes: {
    label: '路線',
    description: '巡查路線與任務動線',
    // Rendered as label text in the layer panel, so it takes the subtle tone: the default blue
    // measures 3.56:1 on the panel's white surface.
    color: color.brand.secondary.subtle,
    icon: Route,
    sourceLabel: 'routes via base_geometries',
    disabledReason: '尚無資料',
  },
  'secondary-locations': {
    label: '次要位置',
    description: '地址與電線桿等輔助位置資訊',
    color: color.fg.success,
    icon: MapPin,
    sourceLabel: 'secondary_locations via base_geometries',
    disabledReason: '尚無資料',
  },
};
