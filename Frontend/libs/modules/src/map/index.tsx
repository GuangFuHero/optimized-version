// SPDX-License-Identifier: GPL-3.0-only
'use client';

import { memo, useCallback, useRef, useState, type ReactNode } from 'react';

import { Box, Drawer, GlobalStyles, useMediaQuery } from '@mui/material';
import dynamic from 'next/dynamic';

import type { StationDetailActionProps } from '../station/station-detail';
import {
  RescueMapDetailDrawer,
  type RescueMapStationLayout,
  type RescueMapTicketDetailOverrides,
} from './components/rescue-map-detail-drawer';
import { RescueMapLayerPanel } from './components/rescue-map-layer-panel';
import { RescueMapStatusMessage } from './components/rescue-map-status-message';
import { RescueMapTopBar } from './components/rescue-map-top-bar';
import { RESCUE_MAP_DESKTOP_DETAIL_DRAWER_WIDTH } from './constants';
import { useMarkerDetail } from './hooks/use-marker-detail';
import { designTokens } from '@rescue-frontend/ui';

import { useMapOpening } from './hooks/use-event-map-view';
import { useRescueMapController } from './hooks/use-rescue-map-controller';
import { buildLocationCells } from './location-cells';
import { rememberMapView, type RescueMapMemoryKey } from './map-opening';
import type {
  RescueMapClusterAppearance,
  LocationCellMembersLoader,
  RescueMapClosureArea,
  RescueMapControllerValue,
  RescueMapDetailItem,
  RescueMapDraftArea,
  RescueMapDraftPoint,
  RescueMapEditArea,
  RescueMapGoneTicket,
  RescueMapHandle,
  RescueMapLocationCell,
  RescueMapMarkerItem,
  RescueMapPublicZone,
  RescueMapRouteState,
  RescueMapView,
  RescueMapViewportStoreLike,
} from './types';

const { color } = designTokens;

const MAP_LOADING_MESSAGE = '光復寶寶載入地圖中…';

const VectorMapCanvas = dynamic(
  () =>
    import('./components/vector-map-canvas').then(
      (module) => module.VectorMapCanvas,
    ),
  {
    ssr: false,
    loading: () => <RescueMapStatusMessage message={MAP_LOADING_MESSAGE} />,
  },
);

/**
 * Starts fetching the vector map's canvas and the map library, which the map otherwise asks for only
 * once it knows where to open (the event read, a round trip) and has laid itself out. A page that
 * opens on a map calls it as its code runs, so the two are under way together.
 */
export function preloadVectorMapCanvas() {
  import('./components/vector-map-canvas').catch(() => {
    // The map's own load of the canvas reports a failure; this one only starts it early.
  });
}

// 與資料維度無關的靜態全域樣式，避免每次 render 重建樣式物件。
const MAP_STATIC_GLOBAL_STYLES = {
  // The map page hides the small map's zoom buttons. `!important`: the picker's own `display` is added to the page later.
  '.location-picker-zoom': {
    display: 'none !important',
  },
} as const;

interface MapProps {
  /** 自訂 marker 資料源；未提供時使用預設 mock data。 */
  markers?: readonly RescueMapMarkerItem[];
  /** 受控的路由狀態（前台由網址驅動）。後台不傳則使用內部狀態。 */
  routeState?: RescueMapRouteState;
  /** 受控模式下 UI 互動的寫回回呼（前台用於更新網址）。 */
  onRouteStateChange?: (next: RescueMapRouteState) => void;
  /** 自訂地圖上方控制項。未提供時使用後台預設工具列與 KPI。 */
  renderControls?: (controller: RescueMapControllerValue) => ReactNode;
  /** 自訂任務詳情內容、狀態與 footer 操作。 */
  ticketDetailOverrides?: (
    marker: RescueMapMarkerItem,
  ) => RescueMapTicketDetailOverrides | undefined;
  /** 自訂站點詳情次要操作，例如分享。 */
  stationDetailSecondaryAction?: (
    marker: RescueMapMarkerItem,
  ) => StationDetailActionProps | undefined;
  /** 站點詳情的版面：前台傳 `'site'`；後台不傳，維持後台的版面。 */
  stationLayout?: RescueMapStationLayout;
  /**
   * A ticket the caller holds beside the markers — opened from a building, or looked up for a link
   * (ADR-444) — opened when selected: the ticket, even when the map's own filters leave its pin out,
   * or the word that it was deleted or never was. The map does not look it up itself.
   */
  linkedItem?: RescueMapMarkerItem | RescueMapGoneTicket | null;
  /** 是否顯示比例尺。 */
  showScale?: boolean;
  /** 點擊地圖空白處時回傳經緯度。 */
  onMapClick?: (position: [number, number]) => void;
  /** 後台正在圈選、尚未儲存的區域外框。 */
  draftArea?: RescueMapDraftArea | null;
  /** 後台正在調整邊界的區域：每個轉角一個把手。 */
  editArea?: RescueMapEditArea | null;
  /** 覆寫地圖互動游標。 */
  cursor?: string;
  /** A double-click then adds a corner (or nothing) instead of zooming. */
  disableDoubleClickZoom?: boolean;
  editingArea?: boolean;
  /**
   * A point picked on the map, marked by a crosshair that drags (the site's 「在這裡新增」).
   * Moving the map by hand lets it go, through `onDraftPointChange(null)`.
   */
  draftPoint?: RescueMapDraftPoint | null;
  /** The crosshair dragged to a new point, or let go (`null`) as the map is moved by hand. */
  onDraftPointChange?: (point: RescueMapDraftPoint | null) => void;
  /** Floats above the crosshair — what to do with the point. */
  draftPointAction?: ReactNode;
  /** 封閉區域疊圖資料。 */
  closureAreas?: readonly RescueMapClosureArea[];
  /** 責任區與標示區疊圖資料。 */
  publicZones?: readonly RescueMapPublicZone[];
  /** 以 external store 提供視角狀態，避免拖動時將 viewport 更新擴散到整個 React tree。 */
  viewportStore?: RescueMapViewportStoreLike;
  /** 只用於訪客提示文案（「登入後可看」）；遮不遮由後端決定。 */
  isAuthenticated?: boolean;
  /**
   * The layer panel uses a layer's guest wording. Only the public site passes it, for someone not
   * signed in; the back office leaves `isAuthenticated` unset, so that alone cannot decide it.
   */
  guestLayerCopy?: boolean;
  /**
   * Opt-in: selecting a marker opens no detail drawer, and the map keeps its full width. The
   * caller shows the selection itself (`controller.selectedMarkerId`). Default: the drawer opens.
   */
  hideDetailDrawer?: boolean;
  /**
   * Opt-in: show the zoom buttons, top right, from 768px up — a phone pinches, and its bottom edge
   * is taken by 請求協助. Default: hidden.
   */
  showZoomControl?: boolean;
  /**
   * With `showZoomControl`: how far from the map's top the buttons start, to sit under a control the
   * page puts in the corner (the site's 圖層 button). Default: the vector map's own margin.
   */
  zoomControlTop?: number;
  /** The vector map shows its short credits line at every width. */
  compactCredits?: boolean;
  /** Opt-in cluster look, read once when the map is built. Default: the site's gradient discs. */
  clusterAppearance?: RescueMapClusterAppearance;
  /** Opt-in: markers stop clustering above this zoom (read once). Default: they always cluster. */
  clusterMaxZoom?: number;
  /**
   * Opt-in: receives the vector map's handle once it is built, for callers that steer it
   * themselves, and whether it opened where this browser last left it (`viewMemoryKey`).
   */
  onMapReady?: (map: RescueMapHandle, opening: { restored: boolean }) => void;
  /**
   * Which map this is, for it to open where this browser last left it (MAP-VIEW-104). Not given, it
   * remembers nothing and opens at the event's view.
   */
  viewMemoryKey?: RescueMapMemoryKey;
  /** A tap on an open building's entry (`marker.building`), which selects nothing: its floors. */
  onOpenBuilding?: (buildingUuid: string) => void;
  /**
   * Opt-in: the guest's cells as the backend counts them (`ticketCells`, ADR-387), in place of
   * grouping the coarse tickets among `markers`, which holds a page of them only. Default: grouped.
   */
  locationCells?: readonly RescueMapLocationCell[];
  /** With `locationCells`: reads a cell's tickets when it is opened, as those cells come without. */
  loadLocationCellMembers?: LocationCellMembersLoader;
}

export const Map = memo(function Map({
  markers,
  routeState,
  onRouteStateChange,
  renderControls,
  ticketDetailOverrides,
  stationDetailSecondaryAction,
  stationLayout,
  linkedItem,
  showScale = false,
  onMapClick,
  draftArea,
  editArea,
  cursor,
  disableDoubleClickZoom,
  editingArea,
  draftPoint,
  onDraftPointChange,
  draftPointAction,
  closureAreas,
  publicZones,
  viewportStore,
  isAuthenticated = false,
  guestLayerCopy = false,
  hideDetailDrawer = false,
  showZoomControl = false,
  zoomControlTop,
  compactCredits,
  clusterAppearance,
  clusterMaxZoom,
  onMapReady,
  viewMemoryKey,
  onOpenBuilding,
  locationCells: countedCells,
  loadLocationCellMembers,
}: MapProps = {}) {
  // Read once, as the canvas reads it: a position in the address (a shared link, a reload) is where
  // the map opens, at once. Without one, the map waits to know where to open (MAP-VIEW-101–104);
  // so does one from a `bbox` alone, which names no zoom, for the event's.
  const [addressPosition] = useState(
    () => viewportStore?.getState().position ?? routeState?.position,
  );
  const opening = useMapOpening({
    memoryKey: viewMemoryKey,
    addressHasPosition: Boolean(addressPosition),
    remembersOpening: viewportStore !== undefined,
  });
  const opensAtOnce = addressPosition?.zoom !== undefined;
  const openingRef = useRef(opening);
  openingRef.current = opening;
  const onMapReadyRef = useRef(onMapReady);
  onMapReadyRef.current = onMapReady;

  // The canvas is built once the opening is worked out (or at a position in the address), and reads
  // this once, as it is built.
  const handleMapReady = useCallback((map: RescueMapHandle) => {
    onMapReadyRef.current?.(map, {
      restored: openingRef.current?.restored ?? false,
    });
  }, []);

  const rememberView = useCallback(
    (view: RescueMapView) => {
      if (viewMemoryKey) {
        rememberMapView(viewMemoryKey, view);
      }
    },
    [viewMemoryKey],
  );

  const controller = useRescueMapController({
    routeState,
    onRouteStateChange,
    sourceMarkers: markers,
    closureAreas,
    publicZones,
    // 視窗外的標記在地圖上本就不可見，關閉 bbox 過濾讓視角移動不重建 markers。
    filterMarkersByBbox: false,
    defaultView: opening?.view,
  });

  // 訪客的概略區塊不在 markers 裡（見 buildLocationCells），但一樣可以被選取、開詳情。後端數好的
  // 格子（`locationCells`）優先：markers 只有一頁。
  const locationCells = countedCells ?? buildLocationCells(controller.markers);
  const selectedMarker =
    controller.markers.find(
      (marker) => marker.id === controller.selectedMarkerId,
    ) ??
    locationCells.find((cell) => cell.id === controller.selectedMarkerId) ??
    ((linkedItem && linkedItem.id === controller.selectedMarkerId
      ? linkedItem
      : null) satisfies RescueMapDetailItem | null);

  // 保留最後選取的標記，讓行動版抽屜在關閉動畫期間仍有內容可渲染。
  const {
    displayMarker,
    detailOpen,
    detailOpenings,
    setDetailOpen,
    setDisplayMarker,
  } = useMarkerDetail(selectedMarker, Boolean(controller.selectedMarkerId));
  // The phone's drawer opens on a phone only. Hidden by CSS on a wider screen, it was still an open
  // modal, and MUI hid the rest of the page — the map, the detail panel — from screen readers.
  const isPhone = useMediaQuery((theme) => theme.breakpoints.down('tablet'));

  const closeDetail = () => {
    setDetailOpen(false);
    controller.setSelectedMarkerId(undefined);
  };

  // With the drawer suppressed, the map never gives up width to it.
  const drawerOpen = detailOpen && !hideDetailDrawer;

  const handleMobileDetailExited = () => {
    if (!detailOpen) {
      setDisplayMarker(null);
    }
  };

  const handleMarkerClick = (marker: RescueMapMarkerItem) => {
    if (editingArea) return;
    controller.closeLayerPanel();

    if (marker.building) {
      onOpenBuilding?.(marker.building.uuid);
      return;
    }

    controller.setSelectedMarkerId(marker.id);
  };

  const handleLocationCellClick = (cell: RescueMapLocationCell) => {
    if (editingArea) return;
    controller.closeLayerPanel();
    controller.setSelectedMarkerId(cell.id);
  };

  return (
    <>
      <Box
        sx={{
          width: '100%',
          height: '100%',
          minHeight: '100%',
          display: 'grid',
          gridTemplateColumns: drawerOpen
            ? {
                mobile: 'minmax(0, 1fr) 0',
                tablet: `minmax(0, 1fr) ${RESCUE_MAP_DESKTOP_DETAIL_DRAWER_WIDTH}px`,
              }
            : 'minmax(0, 1fr) 0',
          gridTemplateRows: 'minmax(0, 1fr)',
          transition: 'grid-template-columns 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
          position: 'relative',
          isolation: 'isolate',
          overflow: 'hidden',
          bgcolor: color.bg.neutral.sunken,
        }}
      >
        <GlobalStyles styles={MAP_STATIC_GLOBAL_STYLES} />
        <Box
          sx={{
            gridColumn: 1,
            gridRow: 1,
            minWidth: 0,
            minHeight: 0,
            position: 'relative',
            overflow: 'hidden',
          }}
        >
          {opensAtOnce || opening ? (
            <VectorMapCanvas
              controller={controller}
              onMarkerClick={handleMarkerClick}
              locationCells={locationCells}
              onLocationCellClick={handleLocationCellClick}
              onMapClick={onMapClick}
              showScale={showScale}
              showZoomControl={showZoomControl}
              zoomControlTop={zoomControlTop}
              compactCredits={compactCredits}
              clusterAppearance={clusterAppearance}
              viewportStore={viewportStore}
              draftPoint={draftPoint}
              onDraftPointChange={onDraftPointChange}
              draftPointAction={draftPointAction}
              onViewChange={rememberView}
              draftArea={draftArea}
              editArea={editArea}
              cursor={cursor}
              disableDoubleClickZoom={disableDoubleClickZoom}
              editingArea={editingArea}
              clusterMaxZoom={clusterMaxZoom}
              // Only the site passes `stationLayout="site"`, and only the site has a list to go to.
              listLink={stationLayout === 'site'}
              onMapReady={onMapReady ? handleMapReady : undefined}
            />
          ) : (
            <RescueMapStatusMessage message={MAP_LOADING_MESSAGE} />
          )}
          {renderControls ? (
            renderControls(controller)
          ) : (
            <RescueMapTopBar controller={controller} />
          )}
        </Box>

        {hideDetailDrawer ? null : (
          <Box
            // Collapsed, the panel still holds the last detail — nothing clears it now that the phone's
            // drawer stays shut here — so keep it out of reach of the keyboard and screen readers.
            inert={!detailOpen}
            sx={{
              gridColumn: 2,
              gridRow: 1,
              position: 'relative',
              minWidth: 0,
              minHeight: 0,
              display: { mobile: 'none', tablet: 'block' },
              overflow: 'hidden',
            }}
          >
            <Box
              sx={{
                position: 'absolute',
                top: 0,
                right: 0,
                width: RESCUE_MAP_DESKTOP_DETAIL_DRAWER_WIDTH,
                height: '100%',
              }}
            >
              <RescueMapDetailDrawer
                // A new panel at each opening, so that a ticket opened again is read again (WG-028).
                key={detailOpenings}
                marker={displayMarker}
                onClose={closeDetail}
                onSelectMarker={controller.setSelectedMarkerId}
                loadLocationCellMembers={loadLocationCellMembers}
                isAuthenticated={isAuthenticated}
                ticketDetailOverrides={
                  displayMarker?.detailType === 'ticket'
                    ? ticketDetailOverrides?.(displayMarker)
                    : undefined
                }
                stationSecondaryAction={
                  displayMarker?.detailType === 'station'
                    ? stationDetailSecondaryAction?.(displayMarker)
                    : undefined
                }
                stationLayout={stationLayout}
              />
            </Box>
          </Box>
        )}
      </Box>
      <RescueMapLayerPanel
        controller={controller}
        guestLayerCopy={guestLayerCopy}
      />
      {hideDetailDrawer ? null : (
        <Drawer
          anchor="right"
          open={detailOpen && isPhone}
          onClose={closeDetail}
          ModalProps={{ keepMounted: true }}
          slotProps={{
            transition: {
              onExited: handleMobileDetailExited,
            },
          }}
          sx={{
            display: { mobile: 'block', tablet: 'none' },
            '& .MuiDrawer-paper': {
              width: '100vw',
              maxWidth: '100vw',
              // The drawer's, which starts under the announcement banner if one is up.
              height: '100%',
              overflow: 'hidden',
              bgcolor: 'transparent',
            },
          }}
        >
          <RescueMapDetailDrawer
            marker={displayMarker}
            onClose={closeDetail}
            onSelectMarker={controller.setSelectedMarkerId}
            loadLocationCellMembers={loadLocationCellMembers}
            isAuthenticated={isAuthenticated}
            ticketDetailOverrides={
              displayMarker?.detailType === 'ticket'
                ? ticketDetailOverrides?.(displayMarker)
                : undefined
            }
            stationSecondaryAction={
              displayMarker?.detailType === 'station'
                ? stationDetailSecondaryAction?.(displayMarker)
                : undefined
            }
            stationLayout={stationLayout}
          />
        </Drawer>
      )}
    </>
  );
});

Map.displayName = 'Map';

export type {
  RescueMapBaseLayer,
  RescueMapControllerValue,
  RescueMapDataType,
  RescueMapMarkerItem,
  RescueMapOverlayLayer,
  RescueMapRouteState,
} from './types';
export { readRescueMapMarkers } from './mock-data';
