import { LinearInterpolator, MapView, type LayerManager } from "@deck.gl/core";
import DeckGL, { type DeckGLRef } from "@deck.gl/react";
import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";
import { webgpuAdapter } from "@luma.gl/core/webgpu";
import { useEffect, useMemo, useRef, useState } from "react";
import { attributions } from "./attribution.ts";
import { formatHash, parseHash, type View } from "./hash.ts";
import { createElevationSampler, loadDemTile, type TerrainState } from "./elevation.ts";
import { createMapLayers } from "./mapLayers.ts";
import { drapeOnTerrain } from "./terrainLayers.ts";
import { OverlayTooltip } from "./overlays/Tooltip.tsx";
import { tipOf, type Tip } from "./overlays/tooltip.ts";
import { useGlowPhase } from "./overlays/useGlowPhase.ts";
import { DRAG_TYPE } from "./ComponentPanel.tsx";
import { areaEditLayers } from "./overlays/areaEditing.ts";
import { closeRing } from "./overlays/geometry.ts";
import { gridCells, guestResolution } from "./overlays/h3.ts";
import { createOverlayLayers, type OverlayStyle } from "./overlays/index.ts";
import { draggedPosition, grabOffset, itemsToOverlayData, pickedId, pointerPosition, viewportOf, type ComponentKey, type SceneItem } from "./overlays/scene.ts";
import { SAMPLE_CREDIT } from "./sampleAreas.ts";
import { planAfterDeviceFailure, planGpu, probeWebGpu, reportGpu, type GpuChoice, type GpuPlan, type GpuReport } from "./gpu.ts";
import { ShareView } from "./ShareView.tsx";
import type { LiveState, MapState } from "./liveState.ts";
import { formatReadout, resetNorth, toggle3D } from "./view.ts";

const HUALIEN: View = { zoom: 13, latitude: 23.98, longitude: 121.6, bearing: 0, pitch: 0 };
// Relative tile, glyph and sprite URLs in a style object resolve against this base.
const LOAD_OPTIONS = { baseUrl: new URL("/style/", window.location.origin).href };
// How long all layers must stay loaded before the map counts as settled.
const SETTLE_MS = 50;

// Duration of the animated 3D and reset-north moves.
const TRANSITION_MS = 1000;

interface Props {
  style: StyleSpecification | null;
  terrain: TerrainState;
  sampleAreas: boolean;
  contours: boolean;
  /** The graphics API asked for in the URL. */
  gpuRequested: GpuChoice;
  onGpu(report: GpuReport): void;
  /** A view the supervisor asked to fly to; `seq` tells repeated requests for the same view apart. */
  goto: { view: View; seq: number } | null;
  overlayStyle: OverlayStyle | null;
  /** The placed overlay items, which one is picked, and how clusters look. */
  items: SceneItem[];
  selectedId: string | null;
  clusterAppearance: "gradient" | "solid";
  guestView: boolean;
  h3Grid: boolean;
  /** A click acts as a tap on a touch screen: it shows the tooltip of what it hits, and a click elsewhere closes it. */
  touchMode: boolean;
  /** The kind of area being drawn, or null. */
  drawing: ComponentKey | null;
  /** The area whose outline crosses itself (drawn red). */
  invalidId: string | null;
  onDrawn(ring: [number, number][]): void;
  onReshape(ring: [number, number][], final: boolean): void;
  onAddCorner(index: number): void;
  onCancelDrawing(): void;
  onSelect(id: string | null): void;
  onMove(id: string, position: [number, number]): void;
  onPlace(component: ComponentKey, position: [number, number]): void;
  getState(): LiveState | null;
  onState(state: MapState): void;
}

// How long the view must rest before the camera follows the ground under it.
const ELEVATION_DELAY_MS = 150;
const elevations = createElevationSampler(loadDemTile);

export function MapPane({ style, terrain, sampleAreas, contours, gpuRequested, onGpu, goto, overlayStyle, items, selectedId, clusterAppearance, guestView, h3Grid, touchMode, drawing, invalidId, onDrawn, onReshape, onAddCorner, onCancelDrawing, onSelect, onMove, onPlace, getState, onState }: Props) {
  const [viewState, setViewState] = useState<View>(() => parseHash(window.location.hash) ?? HUALIEN);
  const [plan, setPlan] = useState<GpuPlan | null>(null);
  const [gpu, setGpu] = useState<GpuReport | null>(null);
  const backend = gpu?.backend ?? null;
  const deckRef = useRef<DeckGLRef>(null);
  const settleTimer = useRef<number>(0);
  // Set while a Share view capture waits for the next frame to be drawn.
  const pendingCapture = useRef<{ resolve(blob: Blob): void; reject(error: Error): void } | null>(null);
  // The ground height under the view centre, in meters; the camera orbits that point when terrain is on.
  const [groundHeight, setGroundHeight] = useState(0);
  const elevationPending = useRef(false);
  const glowPhase = useGlowPhase(overlayStyle);
  const clusterZoom = Math.floor(viewState.zoom);
  const resolution = guestResolution(viewState.zoom);
  // The H3 grid follows the view once it has rested for a moment.
  const [gridView, setGridView] = useState(viewState);
  useEffect(() => {
    const timer = window.setTimeout(() => setGridView(viewState), 150);
    return () => window.clearTimeout(timer);
  }, [viewState]);
  const grid = useMemo(() => {
    const canvas = deckRef.current?.deck?.getCanvas();
    if (!h3Grid || !canvas) return null;
    const [west, south, east, north] = viewportOf(gridView, { width: canvas.clientWidth, height: canvas.clientHeight }).getBounds();
    return gridCells({ west, south, east, north }, resolution);
  }, [h3Grid, gridView, resolution]);
  const layers = useMemo(() => {
    if (!style) return [];
    const basemap = createMapLayers({ id: "basemap", style, loadOptions: LOAD_OPTIONS }, terrain, sampleAreas, contours);
    if (!overlayStyle) return basemap;
    const overlays = createOverlayLayers(itemsToOverlayData(items, { selectedId, zoom: viewState.zoom, clusterAppearance, guestView, invalidId, grid }), overlayStyle, { glowPhase });
    return [...basemap, ...(terrain.on ? drapeOnTerrain(overlays, terrain.exaggeration) : overlays)];
  }, [style, terrain.on, terrain.exaggeration, sampleAreas, contours, overlayStyle, items, selectedId, clusterZoom, resolution, clusterAppearance, guestView, invalidId, grid, glowPhase]);
  // Drawing a new area, or editing the picked one: handles over everything else.
  const picked = items.find((i) => i.id === selectedId);
  const editing = drawing ? "draw" : picked?.polygon ? "edit" : null;
  const editLayers = editing && overlayStyle ? areaEditLayers({ style: overlayStyle, mode: editing, ring: closeRing(picked?.polygon ?? []), invalid: invalidId === picked?.id, onDrawn, onReshape, onCancel: onCancelDrawing }) : [];

  // Pointer positions are pixels from the canvas's top left; the position is where the (flat) map has that pixel.
  const viewportNow = () => {
    const canvas = deckRef.current!.deck!.getCanvas()!;
    return viewportOf(viewState, { width: canvas.clientWidth, height: canvas.clientHeight });
  };
  // The map does not pan while the pointer is over a placed item: a drag then moves the item.
  const [overItem, setOverItem] = useState(false);
  const views = useMemo(() => [new MapView({ id: "map", controller: { dragRotate: true, touchRotate: true, dragPan: !overItem, doubleClickZoom: !drawing } })], [overItem, drawing]);
  // The tooltip of what the pointer is over (or, in touch mode, of what was last tapped), kept with the item's position so that it follows it as the map moves.
  const [tooltip, setTooltip] = useState<{ tip: Tip; position: [number, number] } | null>(null);
  const tooltipOf = (object: unknown) => {
    const tip = tipOf(object);
    return tip ? { tip, position: (object as { item: { position: [number, number] } }).item.position } : null;
  };
  useEffect(() => setTooltip(null), [touchMode, drawing]);
  const dragging = useRef<{ id: string; grab: [number, number] } | null>(null);
  const drop = (event: React.DragEvent) => {
    const component = event.dataTransfer.getData(DRAG_TYPE) as ComponentKey;
    if (!component) return;
    const box = deckRef.current!.deck!.getCanvas()!.getBoundingClientRect();
    onPlace(component, pointerPosition(viewportNow(), event.clientX - box.left, event.clientY - box.top));
  };

  useEffect(() => {
    probeWebGpu(navigator, window.isSecureContext).then((probe) => setPlan(planGpu(gpuRequested, probe)));
  }, [gpuRequested]);

  const markLoading = () => {
    window.clearTimeout(settleTimer.current);
    settleTimer.current = 0;
    document.documentElement.dataset.mapLoaded = "false";
  };

  const checkLoaded = () => {
    // Deck keeps the live layers (with their sublayers) in a protected layer manager.
    const manager = (deckRef.current?.deck as unknown as { layerManager?: LayerManager } | undefined)?.layerManager;
    const live = manager?.getLayers() ?? [];
    if (live.length === 0 || !live.every((layer) => layer.isLoaded) || elevationPending.current) {
      markLoading();
    } else if (!settleTimer.current && document.documentElement.dataset.mapLoaded !== "true") {
      // Not restarted by each frame: with terrain deck.gl draws every frame, even at rest.
      settleTimer.current = window.setTimeout(() => {
        settleTimer.current = 0;
        document.documentElement.dataset.mapLoaded = "true";
      }, SETTLE_MS);
    }
  };

  useEffect(markLoading, [style, terrain.on, terrain.exaggeration, sampleAreas, contours]);

  const { latitude, longitude, zoom } = viewState;
  useEffect(() => {
    if (!terrain.on) {
      elevationPending.current = false;
      return;
    }
    elevationPending.current = true;
    markLoading();
    let current = true;
    const timer = window.setTimeout(() => {
      elevations.at(longitude, latitude, zoom).then((meters) => {
        if (!current) return;
        elevationPending.current = false;
        setGroundHeight(meters);
        checkLoaded();
      });
    }, ELEVATION_DELAY_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [terrain.on, latitude, longitude, zoom]);

  const moveTo = (target: View) =>
    setViewState({
      ...target,
      transitionDuration: TRANSITION_MS,
      transitionInterpolator: new LinearInterpolator(["pitch", "bearing"]),
    } as View);

  useEffect(() => {
    if (goto) moveTo(goto.view);
  }, [goto]);

  const onStateRef = useRef(onState);
  onStateRef.current = onState;
  useEffect(() => {
    const { zoom, latitude, longitude, bearing, pitch } = viewState;
    onStateRef.current({ view: { zoom, latitude, longitude, bearing, pitch }, backend, gpu, terrain, sampleAreas, contours });
  }, [viewState, gpu, terrain, sampleAreas, contours]);

  // Neither WebGL nor WebGPU keeps the picture once a frame is shown, so this redraws and reads the canvas in the same task as that draw.
  const capture = () =>
    new Promise<Blob>((resolve, reject) => {
      const deck = deckRef.current?.deck;
      if (!deck) return reject(new Error("the map is not ready"));
      pendingCapture.current = { resolve, reject };
      deck.redraw("share view");
    });

  const afterRender = () => {
    checkLoaded();
    const pending = pendingCapture.current;
    pendingCapture.current = null;
    if (!pending) return;
    deckRef.current!.deck!.getCanvas()!.toBlob(
      (blob) => (blob ? pending.resolve(blob) : pending.reject(new Error("the canvas gave no image"))),
      "image/png",
    );
  };

  return (
    <div className="map" onDragOver={(e) => e.preventDefault()} onDrop={drop}>
      {plan && (
        <DeckGL
          key={plan.type}
          ref={deckRef}
          deviceProps={plan.type === "webgpu" ? { type: "webgpu", adapters: [webgpuAdapter] } : undefined}
          onError={(error) => {
            // Creating the WebGPU device failed before any frame: start again with WebGL 2.
            if (plan.type === "webgpu" && !gpu) setPlan(planAfterDeviceFailure(plan, error));
            else console.error(error);
          }}
          views={views}
          // deck.gl's picking pass fails on draped layers, so with terrain on nothing can be picked: placed items cannot be selected or dragged.
          _pickable={!terrain.on}
          viewState={terrain.on ? { ...viewState, position: [0, 0, groundHeight * terrain.exaggeration] } : viewState}
          layers={[...layers, ...(terrain.on ? drapeOnTerrain(editLayers, terrain.exaggeration) : editLayers)]}
          onDeviceInitialized={(device) => {
            const report = reportGpu(plan, device.type);
            setGpu(report);
            onGpu(report);
          }}
          onViewStateChange={({ viewState: next }) => {
            const { zoom, latitude, longitude, bearing, pitch } = next as View;
            // The camera height comes from the ground under the centre, not from the controller.
            const { position: _position, ...flat } = next as View & { position?: number[] };
            setViewState(flat as View);
            window.history.replaceState(null, "", formatHash({ zoom, latitude, longitude, bearing, pitch }));
            markLoading();
          }}
          onAfterRender={afterRender}
          onHover={(info) => {
            setOverItem(!drawing && pickedId(info.object) !== null);
            if (touchMode) return;
            const next = drawing ? null : tooltipOf(info.object);
            setTooltip((current) => (current?.tip === next?.tip ? current : next));
          }}
          onClick={(info) => {
            if (drawing) return;
            if (touchMode) setTooltip(tooltipOf(info.object));
            if (info.layer?.id === "overlay-area-midpoints") return onAddCorner(info.index);
            // A click on a corner handle is for the area editor, not a pick.
            if ((info as { isGuide?: boolean }).isGuide || info.layer?.id.startsWith("overlay-area-edit")) return;
            onSelect(pickedId(info.object));
          }}
          onDragStart={(info, event) => {
            const id = drawing ? null : pickedId(info.object);
            const item = items.find((i) => i.id === id);
            if (!item) return false;
            dragging.current = { id: item.id, grab: grabOffset(viewportNow(), item.position, info.x - ((event as { deltaX?: number }).deltaX ?? 0), info.y - ((event as { deltaY?: number }).deltaY ?? 0)) };
            onSelect(item.id);
            return true;
          }}
          onDrag={(info) => {
            if (!dragging.current) return false;
            onMove(dragging.current.id, draggedPosition(viewportNow(), dragging.current.grab, info.x, info.y));
            return true;
          }}
          onDragEnd={() => {
            const was = dragging.current;
            dragging.current = null;
            return !!was;
          }}
        />
      )}
      {tooltip && overlayStyle && deckRef.current?.deck && (() => {
        const [x, y] = viewportNow().project(tooltip.position);
        // The marker stands up to 36 px above its point; the tooltip sits above that.
        return <OverlayTooltip tip={tooltip.tip} x={x} y={y - 36} style={overlayStyle} />;
      })()}
      <div className="map-overlay">
        <div className="controls">
          <span className="readout">{formatReadout(viewState, gpu)}</span>
          <button onClick={() => moveTo(toggle3D(viewState))}>3D</button>
          <button onClick={() => moveTo(resetNorth(viewState))} title="Reset north">
            ⟲
          </button>
          <ShareView capture={capture} getState={getState} />
        </div>
        <div className="attribution">{[...attributions(style, terrain.on ? ["dem"] : []), ...(sampleAreas ? [SAMPLE_CREDIT] : [])].join(" | ")}</div>
      </div>
    </div>
  );
}
