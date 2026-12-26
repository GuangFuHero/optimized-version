// SPDX-License-Identifier: GPL-3.0-only
import {
  FlyToInterpolator,
  type Layer,
  LinearInterpolator,
  MapView,
  WebMercatorViewport,
} from '@deck.gl/core';
import DeckGL from '@deck.gl/react';
import { Box, Link } from '@mui/material';
import { BasemapLayer } from '@tangram.gl/basemap-layers';
import { designTokens, fontStack, withAlpha } from '@rescue-frontend/ui';
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react';

import { credits, onPhone } from './attribution.ts';
import { AreaPopup } from './overlays/AreaPopup.tsx';
import type { AreaItem } from './overlays/areas.ts';
import type { ClusterItem } from './overlays/clusters.ts';
import { ringCentre } from './overlays/geometry.ts';
import { fanOffsets } from './overlays/spread.ts';
import { DraftPoint } from './DraftPoint.tsx';
import { createElevationSampler, loadDemTile } from './elevation.ts';
import { AreaEditor } from './AreaEditor.tsx';
import { areaEditLayers } from './overlays/areaEditing.ts';
import {
  createOverlayLayers,
  withBasemap,
  BUNDLED_STYLE,
} from './overlays/index.ts';
import { withGlowPhase } from './overlays/glow.ts';
import {
  clusterPoints,
  itemsToOverlayData,
  pickedId,
  type SceneItem,
} from './overlays/scene.ts';
import { useGlowPhase } from './overlays/useGlowPhase.ts';
import { useTooltip } from './overlays/useTooltip.tsx';
import { fetchWithTiles } from './tile-cache.ts';
import {
  type Basemap,
  basemapStyles,
  withMaxZoom,
  withTileSource,
  withoutDashes,
  withoutMaxZoom,
  withoutSource,
} from './styles.ts';
import { createSun, createTerrainLayers, drapeOnTerrain } from './terrain.ts';

const { color, spacing, typography } = designTokens;

// tangram's own style type is not exported, and is looser than the style specification's.
type BasemapStyle = ConstructorParameters<typeof BasemapLayer>[0]['style'];

// How long the view takes to level out when 3D is turned off.
const TRANSITION_MS = 1000;
// How far the map may be tilted while 3D is on.
const MAX_PITCH = 60;
// The ground is drawn at its true height.
const EXAGGERATION = 1;
// How long the view must rest before the camera follows the ground under it.
const ELEVATION_DELAY_MS = 150;
const elevations = createElevationSampler(loadDemTile);
const SATELLITE_CREDIT_URL = '/api/v1/map/attribution/satellite';
// How far from the edges the members of a tapped cluster are fitted, in pixels.
const CLUSTER_FIT_PADDING = 50;
// A click this soon after a corner, and this near it on the screen, finishes the outline.
const REPEAT_CLICK_MS = 500;
const REPEAT_CLICK_PX = 6;
/** The waits before asking for the satellite credit again when a request fails; the last one repeats until it answers. */
const CREDIT_RETRY_MS = [1000, 2000, 4000, 30000];
/** How long one request for the satellite credit may take to be answered before it is given up and asked again. */
const CREDIT_DEADLINE_MS = 10000;

export interface VectorMapProps {
  basemap: Basemap;
  /** Draws the contour lines; on by default. */
  contours?: boolean;
  /** Where the 「資料來源」 link goes. */
  creditsHref: string;
  /** Stands over the credits line, in the same corner. */
  aboveCredits?: ReactNode;
  /** Shows the phone's short credits line at every width; off by default. */
  compactCredits?: boolean;
  /** A folder on the page's own site holding `mvt-worker.js` and `terrain-worker.js`; unset, loaders.gl fetches them from its default host. */
  workerBaseUrl?: string;
  /** Where the map starts; when these values change later, the map jumps there, keeping its tilt and bearing. */
  initialViewState: {
    longitude: number;
    latitude: number;
    zoom: number;
    /** When the map jumps to these values, it flies there over this many milliseconds. */
    transitionMs?: number;
  };
  /** A picked point, drawn as a crosshair that can be dragged. */
  draftPoint?: [number, number] | null;
  /** Called with the new point when the crosshair is dropped, or with null when the map moves. */
  onDraftPointChange?(point: [number, number] | null): void;
  /** Floats above the crosshair and follows it. */
  draftPointAction?: ReactNode;
  /** The zoom the map cannot go below or above. */
  minZoom?: number;
  maxZoom?: number;
  /** Tickets, stations, buildings and areas to draw on the map. */
  items?: SceneItem[];
  /** The item drawn picked: ringed and larger, and out of its cluster. */
  selectedId?: string | null;
  /** Called with the id of the item that was clicked, or null for a click elsewhere. */
  onSelect?(id: string | null): void;
  /** Called with the position of a click that hits no ticket, station, building or cluster; a click inside an area counts. */
  onMapClick?(position: [number, number]): void;
  /** Called with the view when the map first has a size, and whenever it moves (the page's asked move included) or changes size; `bounds` is [west, south, east, north], `width` and `height` the map's size in px. */
  onViewChange?(view: {
    longitude: number;
    latitude: number;
    zoom: number;
    width: number;
    height: number;
    bounds: [number, number, number, number];
  }): void;
  /** Clusters shade from the kind's colour (gradient), or are the admin's flat disc (solid). */
  clusterAppearance?: 'gradient' | 'solid';
  /** Draws the terrain and the 3D buildings, and lets the map be tilted; off by default. */
  threeD?: boolean;
  /** The tickets are a guest's, placed at their cell's centre by the backend: a cell's stack is never split. */
  guestView?: boolean;
  /** The deepest zoom at which points cluster; past it every point stands alone. Unset, they cluster at every zoom. */
  clusterMaxZoom?: number;
  /** An outline being drawn: its corners, and whether it crosses itself. With `onChange`, each click adds a corner; without, it is only shown. */
  drawArea?: {
    points: [number, number][];
    invalid: boolean;
    onChange?(points: [number, number][]): void;
    onFinish?(points: [number, number][]): void;
  };
  /** An outline being changed: a handle on each corner to drag, or click away, and a 「+」 on each edge to add a corner. `onChange` gets the corners once a handle is let go. */
  editArea?: {
    points: [number, number][];
    invalid: boolean;
    onChange(points: [number, number][]): void;
  };
  /** The cursor over the map; unset, deck.gl's own. */
  cursor?: string;
  /** On by default. Off, a double-click is two clicks. */
  doubleClickZoom?: boolean;
}

/** The view that shows `bounds` ([west, south, east, north]) on a map of `size`, within `padding` px of the edges and no deeper than `maxZoom`. */
export function fitBounds(
  size: { width: number; height: number },
  bounds: [number, number, number, number],
  options: { padding?: number; maxZoom?: number } = {},
) {
  const [west, south, east, north] = bounds;
  return new WebMercatorViewport(size).fitBounds(
    [
      [west, south],
      [east, north],
    ],
    options,
  );
}

type View = VectorMapProps['initialViewState'] & {
  bearing?: number;
  pitch?: number;
};

/** The vector basemap with its credits line. */
export function VectorMap({
  basemap,
  contours = true,
  creditsHref,
  aboveCredits,
  compactCredits = false,
  workerBaseUrl,
  initialViewState,
  draftPoint,
  onDraftPointChange,
  draftPointAction,
  minZoom,
  maxZoom,
  items,
  selectedId,
  onSelect,
  onMapClick,
  onViewChange,
  clusterAppearance = 'gradient',
  threeD = false,
  guestView = false,
  clusterMaxZoom,
  drawArea,
  editArea,
  cursor,
  doubleClickZoom = true,
}: VectorMapProps) {
  const wrapper = useRef<HTMLDivElement>(null);
  // tangram draws labels on a canvas, which cannot resolve the `var()` inside `fontStack`.
  const [fontFamily, setFontFamily] = useState<string>();
  useEffect(() => {
    if (wrapper.current) {
      setFontFamily(getComputedStyle(wrapper.current).fontFamily);
    }
  }, []);

  const [satelliteMaxZoom, setSatelliteMaxZoom] = useState<number>();
  const [satelliteSource, setSatelliteSource] = useState<string>();
  // Contours are optional, buildings come with 3D, and with terrain on dashed lines are drawn solid.
  const style = useMemo(() => {
    // The photo is drawn once the credit answer has named its source.
    const base =
      satelliteSource === undefined
        ? withoutSource(basemapStyles[basemap], 'photo')
        : withTileSource(
            withMaxZoom(basemapStyles[basemap], 'photo', satelliteMaxZoom),
            'photo',
            satelliteSource,
          );
    const shown = contours ? base : withoutSource(base, 'contours');
    // Without the 3D buildings, the flat outlines keep drawing past the zoom where the extrusion would take over.
    return threeD
      ? withoutDashes(shown)
      : withoutMaxZoom(withoutSource(shown, 'buildings'), 'buildings');
  }, [basemap, contours, threeD, satelliteMaxZoom, satelliteSource]);
  const drawsPhoto = basemap === 'satellite';
  const [satelliteCredit, setSatelliteCredit] = useState<string>();
  useEffect(() => {
    if (!drawsPhoto) return;
    let request: AbortController;
    let timer: number | undefined;
    let closed = false;
    const load = (attempt: number) => {
      request = new AbortController();
      const deadline = window.setTimeout(
        () => request.abort(),
        CREDIT_DEADLINE_MS,
      );
      fetch(SATELLITE_CREDIT_URL, { signal: request.signal })
        .then((response) =>
          response.ok
            ? response.json()
            : Promise.reject(new Error('no credit')),
        )
        .then((source) => {
          setSatelliteCredit(source?.attribution_text);
          setSatelliteMaxZoom(source?.max_zoom);
          setSatelliteSource(source?.source);
        })
        .catch(() => {
          if (closed) return;
          timer = window.setTimeout(
            () => load(attempt + 1),
            CREDIT_RETRY_MS[Math.min(attempt, CREDIT_RETRY_MS.length - 1)],
          );
        })
        .finally(() => window.clearTimeout(deadline));
    };
    load(0);
    return () => {
      closed = true;
      request.abort();
      window.clearTimeout(timer);
    };
  }, [drawsPhoto]);

  const [viewState, setViewState] = useState<View>({
    pitch: 0,
    bearing: 0,
    ...initialViewState,
  });
  const {
    longitude: askedLongitude,
    latitude: askedLatitude,
    zoom: askedZoom,
    transitionMs: askedMs,
  } = initialViewState;
  // Two-finger drag on a touch screen and right- or Ctrl-drag with a mouse tilt and turn the map.
  const mapView = useMemo(
    () =>
      new MapView({
        id: 'map',
        controller: { dragRotate: true, touchRotate: true, doubleClickZoom },
      }),
    [doubleClickZoom],
  );
  const [size, setSize] = useState({ width: 0, height: 0 });
  const report = (view: View, at = size) => {
    // Bounds measured on no size mean nothing: the first report waits for one.
    if (!at.width) return;
    onViewChange?.({
      longitude: view.longitude,
      latitude: view.latitude,
      zoom: view.zoom,
      ...at,
      bounds: new WebMercatorViewport({ ...view, ...at }).getBounds(),
    });
  };
  // Any move of the view lets the picked point go, as it does when the page asks for it.
  const release = () => {
    if (draftPoint) onDraftPointChange?.(null);
  };
  const jump = useEffectEvent(() => {
    if (
      viewState.longitude === askedLongitude &&
      viewState.latitude === askedLatitude &&
      viewState.zoom === askedZoom
    )
      return;
    const next = {
      ...viewState,
      longitude: askedLongitude,
      latitude: askedLatitude,
      zoom: askedZoom,
      // Set every time, so an earlier flight's duration does not carry into an instant jump.
      transitionDuration: askedMs,
      transitionInterpolator: askedMs ? new FlyToInterpolator() : undefined,
    };
    setViewState(next);
    release();
    report(next);
  });
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => jump(), [askedLongitude, askedLatitude, askedZoom]);
  const moveTo = (next: View) => {
    release();
    setViewState(next);
    report(next);
  };
  // The ground height under the view centre, in meters; the camera orbits that point while 3D is on.
  const [groundHeight, setGroundHeight] = useState(0);
  const { latitude, longitude, zoom } = viewState;
  useEffect(() => {
    if (!threeD) return;
    let current = true;
    const timer = window.setTimeout(() => {
      elevations
        .at(longitude, latitude, zoom)
        .then((meters) => {
          if (current) setGroundHeight(meters);
        })
        .catch(() => undefined);
    }, ELEVATION_DELAY_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [threeD, latitude, longitude, zoom]);
  // Turning 3D off levels the view out and turns it back to north; the tilt limit stays until it has.
  const [levelling, setLevelling] = useState(false);
  const wasThreeD = useRef(threeD);
  const levelOut = useRef(false);
  useEffect(() => {
    if (wasThreeD.current && !threeD) {
      // A view that is neither tilted nor turned has no transition, so none would end; a drag ends it by interrupting.
      setLevelling(!!viewState.pitch);
      levelOut.current = !!(viewState.pitch || viewState.bearing);
      setViewState((view) => ({
        ...view,
        pitch: 0,
        bearing: 0,
        transitionDuration: TRANSITION_MS,
        transitionInterpolator: new LinearInterpolator(['pitch', 'bearing']),
        onTransitionEnd: () => {
          setLevelling(false);
          levelOut.current = false;
        },
        onTransitionInterrupt: () => {
          setLevelling(false);
          levelOut.current = false;
          // The interrupting event still counts as in the transition, so the turn to north is finished here.
          if (!wasThreeD.current)
            setViewState((view) => ({ ...view, bearing: 0 }));
        },
      }));
    }
    wasThreeD.current = threeD;
  }, [threeD, viewState.pitch, viewState.bearing]);
  const overlayStyle = useMemo(
    () => withBasemap(BUNDLED_STYLE, basemap),
    [basemap],
  );
  // The cluster spread open: its members and where they stand, and the zoom it was opened at.
  const [spread, setSpread] = useState<{
    ids: string[];
    centre: [number, number];
    positions: [number, number][];
    zoom: number;
    apart?: string;
  } | null>(null);
  const clusterZoom = Math.floor(viewState.zoom);
  const data = useMemo(
    () =>
      items
        ? itemsToOverlayData(items, {
            selectedId,
            zoom: viewState.zoom,
            clusterAppearance,
            guestView,
            clusterMaxZoom,
            style: overlayStyle,
            spread: spread ?? undefined,
          })
        : null,
    // The clusters change only when the zoom crosses a whole number.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      items,
      selectedId,
      clusterZoom,
      clusterAppearance,
      guestView,
      clusterMaxZoom,
      overlayStyle,
      spread,
    ],
  );
  // The spread closes with any zoom change, and once its faded cluster no longer holds exactly its
  // members or stands elsewhere (to about 11 cm, as the centre's last bits vary with their order).
  // Its pins keep the positions worked out on opening.
  const fadedCluster = data?.clusters?.find((c) => c.faded);
  if (
    spread &&
    (viewState.zoom !== spread.zoom ||
      !fadedCluster ||
      Math.abs(fadedCluster.position[0] - spread.centre[0]) > 1e-6 ||
      Math.abs(fadedCluster.position[1] - spread.centre[1]) > 1e-6 ||
      fadedCluster.ids?.length !== spread.ids.length ||
      !spread.ids.every((id) => fadedCluster.ids?.includes(id)))
  )
    setSpread(null);
  const [popup, setPopup] = useState<{ id: string } | null>(null);
  const glowPhase = useGlowPhase(data && overlayStyle);
  const tooltip = useTooltip({
    data,
    style: overlayStyle,
    project: (position) =>
      new WebMercatorViewport({ ...viewState, ...size }).project(position),
    bounds: size,
  });

  // Relative tile and sprite URLs in the styles resolve against the page's origin. The tile-reading worker loads from `workerBaseUrl` when it is set.
  const loadOptions = useMemo(
    () => ({
      baseUrl: globalThis.location?.origin,
      fetch: fetchWithTiles,
      ...(workerBaseUrl && {
        mvt: { workerUrl: `${workerBaseUrl}/mvt-worker.js` },
      }),
    }),
    [workerBaseUrl],
  );
  // The corners while one of them is dragged.
  const [preview, setPreview] = useState<[number, number][] | null>(null);
  const outline =
    drawArea ??
    (editArea && editArea.points.length >= 3
      ? { ...editArea, points: preview ?? editArea.points }
      : undefined);
  const drawnPoints = outline?.points;
  const drawnInvalid = !!outline?.invalid;
  const sunlit = basemap !== 'satellite';
  // The layer keeps its id across basemaps, so switching changes only the style; tiles already loaded come from `fetchWithTiles`' memory.
  const built = useMemo<Layer[]>(() => {
    if (!fontFamily) return [];
    const basemapProps = {
      id: 'basemap',
      style: style as BasemapStyle,
      loadOptions,
      fontFamily,
    };
    const overlays = [
      ...(data
        ? createOverlayLayers(data, overlayStyle, fontFamily, clusterZoom)
        : []),
      ...(drawnPoints
        ? areaEditLayers(drawnPoints, drawnInvalid, overlayStyle)
        : []),
    ];
    return threeD
      ? [
          ...createTerrainLayers(
            basemapProps,
            EXAGGERATION,
            sunlit,
            workerBaseUrl,
          ),
          ...drapeOnTerrain(overlays, EXAGGERATION),
        ]
      : [new BasemapLayer(basemapProps), ...overlays];
  }, [
    style,
    loadOptions,
    fontFamily,
    data,
    drawnPoints,
    drawnInvalid,
    overlayStyle,
    clusterZoom,
    threeD,
    sunlit,
    workerBaseUrl,
  ]);
  const sun = useMemo(() => createSun(), []);
  // The pulse changes only the glow layer's opacity, so the scene above is not rebuilt for it.
  const layers = useMemo(
    () => withGlowPhase(built, overlayStyle, glowPhase),
    [built, overlayStyle, glowPhase],
  );

  const viewport = new WebMercatorViewport({ ...viewState, ...size });
  // The popup follows its area: the lines the area has now, and it is closed for good once the area is gone. An area with no id has no popup to follow.
  const popupArea = popup
    ? data?.areas?.find((a) => a.id === popup.id && a.popup?.length)
    : undefined;
  if (popup && !popupArea) setPopup(null);
  // When the last corner was added by a click: a quick repeat click on it finishes the outline.
  const lastCornerAt = useRef(0);
  const popupAt = popupArea && viewport.project(ringCentre(popupArea.polygon));
  return (
    <Box
      ref={wrapper}
      sx={{
        position: 'relative',
        width: '100%',
        height: '100%',
        fontFamily: fontStack.body,
      }}
    >
      <DeckGL
        views={mapView}
        // Always given: deck.gl merges props, so a dropped getCursor would keep returning the old cursor.
        getCursor={({ isDragging }) =>
          cursor ?? (isDragging ? 'grabbing' : 'grab')
        }
        // deck.gl's picking pass fails on draped layers, so with 3D on nothing can be picked; nor can anything while an outline is drawn or changed.
        _pickable={!threeD && !drawArea && !editArea}
        viewState={{
          ...viewState,
          minZoom,
          maxZoom,
          // Tilting stops with 3D, but the map first levels out from wherever it is tilted.
          maxPitch: threeD || levelling ? MAX_PITCH : 0,
          ...(threeD && { position: [0, 0, groundHeight * EXAGGERATION] }),
        }}
        onViewStateChange={({ viewState: next, interactionState }) => {
          // The camera height comes from the ground under the centre, not from the controller.
          const flat = { ...(next as View & { position?: number[] }) };
          delete flat.position;
          // This is what keeps the flat map facing north: a turn by hand is undone before it is drawn, except in a frame of the level-out.
          if (!threeD && !(levelOut.current && interactionState?.inTransition))
            flat.bearing = 0;
          moveTo(flat);
        }}
        onResize={(next) => {
          // The view is reported when the map first has a size and again at every size change, as its bounds change with it.
          report(viewState, next);
          setSize(next);
        }}
        layers={layers}
        effects={threeD && sunlit ? [sun] : []}
        onHover={tooltip.onHover}
        onClick={(info, event) => {
          if (drawArea?.onChange) {
            if (!info.coordinate) return;
            const at: [number, number] = [
              info.coordinate[0],
              info.coordinate[1],
            ];
            const { points } = drawArea;
            const last = points[points.length - 1];
            const now = Date.now();
            if (last && now - lastCornerAt.current < REPEAT_CLICK_MS) {
              const [x, y] = viewport.project(last);
              const [cx, cy] = viewport.project(at);
              if (Math.hypot(x - cx, y - cy) <= REPEAT_CLICK_PX) {
                if (points.length >= 3 && !drawArea.invalid)
                  drawArea.onFinish?.(points);
                return;
              }
            }
            if (last && last[0] === at[0] && last[1] === at[1]) return;
            drawArea.onChange([...points, at]);
            lastCornerAt.current = now;
            return;
          }
          tooltip.onClick(info, event);
          setPopup(null);
          // A click on the map or on an area closes the spread.
          if (!info.object || 'polygon' in (info.object as object))
            setSpread(null);
          const label =
            info.layer?.id === 'overlay-area-labels'
              ? (info.object as AreaItem)
              : null;
          if (label?.id && label.popup?.length) {
            setPopup({ id: label.id });
            return;
          }
          // An icon's datum holds its item as `item`.
          const item = (info.object as { item?: object } | null)?.item;
          const cluster =
            item && 'bounds' in item ? (item as ClusterItem) : null;
          if (cluster?.bounds) {
            const [west, south, east, north] = cluster.bounds;
            // A guest's stack sits on one point, so it opens instead of zooming.
            if (
              guestView &&
              cluster.kind === 'ticket' &&
              west === east &&
              south === north
            ) {
              onSelect?.(cluster.firstId ?? null);
              return;
            }
            // Members that would still be one cluster at the deepest zoom that clusters spread at once, since zooming would show nothing new.
            const members =
              guestView && cluster.kind === 'ticket' ? undefined : cluster.ids;
            const memberSet = new Set(members);
            const stays =
              members &&
              clusterPoints(
                (items ?? []).filter((i) => memberSet.has(i.id)),
                Math.min(maxZoom ?? 24, clusterMaxZoom ?? Infinity),
                clusterAppearance,
                guestView,
                clusterMaxZoom,
              );
            if (
              members &&
              stays?.clusters.length === 1 &&
              !stays.single.length
            ) {
              const [x, y] = viewport.project(cluster.position);
              setSpread({
                ids: members,
                centre: cluster.position,
                positions: fanOffsets(members.length).map(
                  ([dx, dy]) =>
                    viewport.unproject([x + dx, y + dy]) as [number, number],
                ),
                zoom: viewState.zoom,
                apart: selectedId ?? undefined,
              });
              return;
            }
            const fit = fitBounds(size, cluster.bounds, {
              padding: CLUSTER_FIT_PADDING,
              maxZoom,
            });
            moveTo({
              ...viewState,
              longitude: fit.longitude,
              latitude: fit.latitude,
              zoom: fit.zoom,
            });
            return;
          }
          // An area is no target: a click inside one is a click on the map.
          const hit =
            info.object && !('polygon' in (info.object as object))
              ? info.object
              : null;
          onSelect?.(pickedId(hit));
          if (!hit && info.coordinate)
            onMapClick?.([info.coordinate[0], info.coordinate[1]]);
        }}
      />
      {tooltip.element}
      {draftPoint && (
        <DraftPoint
          point={draftPoint}
          viewport={viewport}
          onChange={onDraftPointChange}
        >
          {draftPointAction}
        </DraftPoint>
      )}
      {editArea && editArea.points.length >= 3 && overlayStyle && (
        <AreaEditor
          points={preview ?? editArea.points}
          invalid={editArea.invalid}
          viewport={viewport}
          style={overlayStyle}
          onChange={editArea.onChange}
          onPreview={setPreview}
        />
      )}
      {popupArea?.popup && popupAt && overlayStyle && (
        <AreaPopup
          lines={popupArea.popup}
          style={overlayStyle}
          onClose={() => setPopup(null)}
          x={popupAt[0]}
          y={popupAt[1]}
        />
      )}
      <Box
        sx={{
          position: 'absolute',
          right: 0,
          bottom: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-end',
          // The map can be dragged from beside what stands here.
          pointerEvents: 'none',
        }}
      >
        {aboveCredits}
        <Box
          sx={{
            ...typography.body[300],
            px: { mobile: `${spacing[1]}px`, tablet: `${spacing[2]}px` },
            color: color.fg.neutral.subtle,
            backgroundColor: withAlpha(color.bg.neutral.default, 0.8),
            pointerEvents: 'auto',
          }}
        >
          {credits(style, satelliteCredit, threeD, viewState.zoom).map(
            (credit) => {
              const kept = onPhone(credit, satelliteCredit);
              return (
                <Box key={credit} component="span">
                  {kept}
                  {compactCredits && kept !== credit ? null : (
                    <Box
                      component="span"
                      sx={
                        kept === credit
                          ? undefined
                          : { display: { mobile: 'none', tablet: 'inline' } }
                      }
                    >
                      {credit.slice(kept.length)}
                      {kept ? '' : ' · '}
                    </Box>
                  )}
                  {kept ? ' · ' : ''}
                </Box>
              );
            },
          )}
          <Link
            href={creditsHref}
            underline="always"
            sx={{ color: color.brand.primary.subtle }}
          >
            資料來源
          </Link>
        </Box>
      </Box>
    </Box>
  );
}
