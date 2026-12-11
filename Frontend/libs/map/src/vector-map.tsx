// SPDX-License-Identifier: GPL-3.0-only
import {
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

import { credits, PHONE_CREDIT } from './attribution.ts';
import { AreaPopup } from './overlays/AreaPopup.tsx';
import { AREA_LABELS_ID, type AreaItem } from './overlays/areas.ts';
import type { ClusterItem } from './overlays/clusters.ts';
import { ringCentre } from './overlays/geometry.ts';
import { DraftPoint } from './DraftPoint.tsx';
import { createElevationSampler, loadDemTile } from './elevation.ts';
import {
  createOverlayLayers,
  withBasemap,
  BUNDLED_STYLE,
} from './overlays/index.ts';
import { withGlowPhase } from './overlays/glow.ts';
import {
  placeMapLabels,
  withPlacedLabels,
  type PlacedLabels,
} from './overlays/labels.ts';
import {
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
  withoutSource,
} from './styles.ts';
import { createSun, createTerrainLayers, drapeOnTerrain } from './terrain.ts';

const { color, spacing, typography } = designTokens;

// tangram's own style type is not exported, and is looser than the style specification's.
type BasemapStyle = ConstructorParameters<typeof BasemapLayer>[0]['style'];

// Two-finger drag on a touch screen and right- or Ctrl-drag with a mouse tilt and turn the map.
const VIEW = new MapView({
  id: 'map',
  controller: { dragRotate: true, touchRotate: true },
});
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
// How long the view must rest before the labels are placed again.
const LABEL_DELAY_MS = 150;
// How far from the edges the members of a tapped cluster are fitted, in pixels.
const CLUSTER_FIT_PADDING = 50;
/** The waits before asking for the satellite credit again when a request fails. */
const CREDIT_RETRY_MS = [1000, 2000, 4000];

export interface VectorMapProps {
  basemap: Basemap;
  /** Draws the contour lines; on by default. */
  contours?: boolean;
  /** Where the 「資料來源」 link goes. */
  creditsHref: string;
  /** Stands over the credits line, in the same corner. */
  aboveCredits?: ReactNode;
  /** A folder on the page's own site holding `mvt-worker.js` and `terrain-worker.js`; unset, loaders.gl fetches them from its default host. */
  workerBaseUrl?: string;
  /** Where the map starts; when these values change later, the map jumps there, keeping its tilt and bearing. */
  initialViewState: { longitude: number; latitude: number; zoom: number };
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
  /** Called with the view when the map first has a size, and whenever it moves (the page's asked move included) or changes size; `bounds` is [west, south, east, north]. */
  onViewChange?(view: {
    longitude: number;
    latitude: number;
    zoom: number;
    bounds: [number, number, number, number];
  }): void;
  /** Clusters shade from the kind's colour (gradient), or are the admin's flat disc (solid). */
  clusterAppearance?: 'gradient' | 'solid';
  /** Draws the terrain and the 3D buildings, and lets the map be tilted; off by default. */
  threeD?: boolean;
  /** The tickets are a guest's, placed at their cell's centre by the backend: a cell's stack is never split. */
  guestView?: boolean;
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
}: VectorMapProps) {
  const wrapper = useRef<HTMLDivElement>(null);
  // The credits, and what stands over them.
  const corner = useRef<HTMLDivElement>(null);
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
    return threeD ? withoutDashes(shown) : withoutSource(shown, 'buildings');
  }, [basemap, contours, threeD, satelliteMaxZoom, satelliteSource]);
  const drawsPhoto = basemap === 'satellite';
  const [satelliteCredit, setSatelliteCredit] = useState<string>();
  useEffect(() => {
    if (!drawsPhoto) return;
    const request = new AbortController();
    let timer: number | undefined;
    const load = (attempt: number) =>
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
          if (request.signal.aborted || attempt >= CREDIT_RETRY_MS.length)
            return;
          timer = window.setTimeout(
            () => load(attempt + 1),
            CREDIT_RETRY_MS[attempt],
          );
        });
    load(0);
    return () => {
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
  } = initialViewState;
  const [size, setSize] = useState({ width: 0, height: 0 });
  const report = (view: View, at = size) => {
    // Bounds measured on no size mean nothing: the first report waits for one.
    if (!at.width) return;
    onViewChange?.({
      longitude: view.longitude,
      latitude: view.latitude,
      zoom: view.zoom,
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
  // Turning 3D off levels the view out, keeping the bearing; the tilt limit stays until it has.
  const [levelling, setLevelling] = useState(false);
  const wasThreeD = useRef(threeD);
  useEffect(() => {
    if (wasThreeD.current && !threeD) {
      // A flat view has no transition, so none would end; a drag ends it by interrupting.
      setLevelling(!!viewState.pitch);
      setViewState((view) => ({
        ...view,
        pitch: 0,
        transitionDuration: TRANSITION_MS,
        transitionInterpolator: new LinearInterpolator(['pitch', 'bearing']),
        onTransitionEnd: () => setLevelling(false),
        onTransitionInterrupt: () => setLevelling(false),
      }));
    }
    wasThreeD.current = threeD;
  }, [threeD, viewState.pitch]);
  const overlayStyle = useMemo(
    () => withBasemap(BUNDLED_STYLE, basemap),
    [basemap],
  );
  const clusterZoom = Math.floor(viewState.zoom);
  const data = useMemo(
    () =>
      items
        ? itemsToOverlayData(items, {
            selectedId,
            zoom: viewState.zoom,
            clusterAppearance,
            guestView,
            style: overlayStyle,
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
      overlayStyle,
    ],
  );
  const [popup, setPopup] = useState<{
    lines: string[];
    at: [number, number];
  } | null>(null);
  const glowPhase = useGlowPhase(data && overlayStyle);
  const tooltip = useTooltip({
    data,
    style: overlayStyle,
    project: (position) =>
      new WebMercatorViewport({ ...viewState, ...size }).project(position),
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
    const overlays = data
      ? createOverlayLayers(data, overlayStyle, fontFamily)
      : [];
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
    overlayStyle,
    threeD,
    sunlit,
    workerBaseUrl,
  ]);
  const sun = useMemo(() => createSun(), []);
  // The labels are placed once the map has a size, when the items change, and when the view comes to rest.
  const [placed, setPlaced] = useState<PlacedLabels | null>(null);
  const placeNow = useEffectEvent(() => {
    const host = wrapper.current;
    if (!data || !size.width || !host) return;
    const { left, top } = host.getBoundingClientRect();
    // Whether a button or a card of the page stands over a point of the map. A drawer or a dialog comes and goes without the labels being placed again, so it does not count.
    const covered = (x: number, y: number) => {
      const element = document.elementFromPoint?.(left + x, top + y);
      return (
        !!element &&
        !host.contains(element) &&
        !element.closest('[role="dialog"], [role="presentation"]')
      );
    };
    const corners = Array.from(corner.current?.children ?? [], (element) => {
      const box = element.getBoundingClientRect();
      return {
        left: box.left - left,
        top: box.top - top,
        right: box.right - left,
        bottom: box.bottom - top,
      };
    });
    setPlaced(
      placeMapLabels(
        data,
        overlayStyle,
        new WebMercatorViewport({ ...viewState, ...size }),
        {
          corners,
          isCovered: (box) =>
            [box.left, (box.left + box.right) / 2, box.right].some((x) =>
              [box.top, box.bottom].some((y) => covered(x, y)),
            ),
        },
      ),
    );
  });
  useEffect(() => placeNow(), [data, overlayStyle, size]);
  useEffect(() => {
    const timer = window.setTimeout(() => placeNow(), LABEL_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [viewState]);

  // The pulse changes only the glow layer's opacity, and the placed labels only the label layers, so the scene above is not rebuilt for them.
  const layers = useMemo(
    () =>
      withPlacedLabels(withGlowPhase(built, overlayStyle, glowPhase), placed),
    [built, overlayStyle, glowPhase, placed],
  );

  const viewport = new WebMercatorViewport({ ...viewState, ...size });
  const popupAt = popup && viewport.project(popup.at);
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
        views={VIEW}
        // deck.gl's picking pass fails on draped layers, so with 3D on nothing can be picked.
        _pickable={!threeD}
        viewState={{
          ...viewState,
          minZoom,
          maxZoom,
          // Tilting stops with 3D, but the map first levels out from wherever it is tilted.
          maxPitch: threeD || levelling ? MAX_PITCH : 0,
          ...(threeD && { position: [0, 0, groundHeight * EXAGGERATION] }),
        }}
        onViewStateChange={({ viewState: next }) => {
          // The camera height comes from the ground under the centre, not from the controller.
          const flat = { ...(next as View & { position?: number[] }) };
          delete flat.position;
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
          tooltip.onClick(info, event);
          setPopup(null);
          const label =
            info.layer?.id === AREA_LABELS_ID
              ? (info.object as AreaItem)
              : null;
          if (label?.popup?.length) {
            setPopup({
              lines: label.popup,
              at: label.labelAt ?? ringCentre(label.polygon),
            });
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
            const fit = new WebMercatorViewport(size).fitBounds(
              [
                [west, south],
                [east, north],
              ],
              { padding: CLUSTER_FIT_PADDING, maxZoom },
            );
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
      {popup && popupAt && overlayStyle && (
        <AreaPopup
          lines={popup.lines}
          style={overlayStyle}
          onClose={() => setPopup(null)}
          x={popupAt[0]}
          y={popupAt[1]}
        />
      )}
      <Box
        ref={corner}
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
            whiteSpace: { mobile: 'nowrap', tablet: 'normal' },
            color: color.fg.neutral.subtle,
            backgroundColor: withAlpha(color.bg.neutral.default, 0.8),
            pointerEvents: 'auto',
          }}
        >
          {credits(style, satelliteCredit, threeD).map((credit) => (
            <Box
              key={credit}
              component="span"
              sx={
                credit === PHONE_CREDIT || credit === satelliteCredit
                  ? undefined
                  : { display: { mobile: 'none', tablet: 'inline' } }
              }
            >
              {`${credit} · `}
            </Box>
          ))}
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
