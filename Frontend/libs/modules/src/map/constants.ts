// SPDX-License-Identifier: GPL-3.0-only
import {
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
  RescueMapOverlayLayer,
  RescueMapOverlayLayerConfig,
  RescueMapPublicZone,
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
  zoom: 6,
};

/**
 * The zooms a map view is saved at: the main map's own range, which the backend
 * holds a saved view to as well (ADR-395).
 */
export const MAP_VIEW_MIN_ZOOM = 6;
export const MAP_VIEW_MAX_ZOOM = 17;

export const RESCUE_MAP_DESKTOP_DETAIL_DRAWER_WIDTH = 352;

/** The basemaps the site's layer panel offers on the vector map. */
export const VECTOR_BASEMAP_CONFIG: Record<
  RescueMapBaseLayer,
  Pick<RescueMapBaseLayerConfig, 'label' | 'description' | 'preview' | 'icon'>
> = {
  light: {
    label: '淺色',
    description: '街道與地名',
    preview: STREET_PREVIEW,
    icon: MapIcon,
  },
  dark: {
    label: '深色',
    description: '夜間檢視',
    preview: STREET_PREVIEW,
    icon: MapIcon,
  },
  satellite: {
    label: '衛星',
    description: '衛星與航照影像',
    preview: TERRAIN_PREVIEW,
    icon: Satellite,
  },
};

export const isVectorBasemap = (layer: string): layer is RescueMapBaseLayer =>
  Object.prototype.hasOwnProperty.call(VECTOR_BASEMAP_CONFIG, layer);

/** The base layer a map opens on, until the viewer picks another. */
export const DEFAULT_BASE_LAYER: RescueMapBaseLayer = 'light';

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
