import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TERRAIN_OFF, type TerrainState } from "./elevation.ts";
import { loadSceneFile, saveSceneFile, sendLiveState } from "./api.ts";
import { ComponentPanel } from "./ComponentPanel.tsx";
import type { Tuning } from "./StyleControls.tsx";
import { applyEdits, hasEdits } from "./overlays/controls.ts";
import { basemapOf, loadOverlayStyle, saveOverlayStyle, setIn, undoOverlayStyle, withBasemap, type OverlayStyle } from "./overlays/index.ts";
import { addCorner as insertCorner, closeRing, crossesItself, midpoints, ringCentre } from "./overlays/geometry.ts";
import { applyOp, completeLoaded, type ComponentKey, type Scene, type SceneItem, type SceneOp } from "./overlays/scene.ts";
import { createDebouncer } from "./debounce.ts";
import type { View } from "./hash.ts";
import { useLiveEvents } from "./liveEvents.ts";
import { buildState, newClientId, type MapState, type SidebarState } from "./liveState.ts";
import { parseGpuChoice, type GpuReport } from "./gpu.ts";
import { MapPane } from "./MapPane.tsx";
import { Sidebar } from "./Sidebar.tsx";

// How long the state must stay unchanged before it is sent to the server.
const SEND_DELAY_MS = 1000;
// The longest a send is put off while changes keep coming, such as during a pan.
const SEND_MAX_WAIT_MS = 1000;

const clientId = newClientId();
const gpuRequested = parseGpuChoice(window.location.search);

function currentCanvas() {
  const canvas = document.querySelector<HTMLCanvasElement>(".map canvas");
  return { width: canvas?.clientWidth ?? 0, height: canvas?.clientHeight ?? 0, devicePixelRatio: window.devicePixelRatio };
}

export function App() {
  const [style, setStyle] = useState<StyleSpecification | null>(null);
  const [changedStyle, setChangedStyle] = useState<{ name: string; seq: number } | null>(null);
  const [terrain, setTerrain] = useState<TerrainState>(TERRAIN_OFF);
  const [sampleAreas, setSampleAreas] = useState(true);
  const [contours, setContours] = useState(true);
  const [gpu, setGpu] = useState<GpuReport | null>(null);
  const [overlaysSeq, setOverlaysSeq] = useState(0);
  // What is drawn (the file with the panel's edits) and the file as last read or written.
  const [overlayStyle, setOverlayStyle] = useState<OverlayStyle | null>(null);
  const [savedStyle, setSavedStyle] = useState<OverlayStyle | null>(null);
  // A render run hands its scene over before the page starts (scripts/render.ts --scene).
  const initialScene = (window as unknown as { __initialScene?: Scene }).__initialScene;
  const [items, setItems] = useState<SceneItem[]>(() => completeLoaded(initialScene?.items ?? [], initialScene?.view.zoom ?? 16));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [clusterAppearance, setClusterAppearance] = useState<"gradient" | "solid">(initialScene?.clusterAppearance ?? "gradient");
  const [guestView, setGuestView] = useState(initialScene?.guestView ?? false);
  // Lab only: a click acts as a tap on a touch screen (tooltips show on tap, not on hover).
  const [touchMode, setTouchMode] = useState(false);
  const [h3Grid, setH3Grid] = useState(initialScene?.h3Grid ?? false);
  // The kind of area being drawn (a click on the map adds a corner), when drawing.
  const [drawing, setDrawing] = useState<ComponentKey | null>(null);
  // The area whose outline now crosses itself, while a corner is dragged; on release it goes back to `lastValid`.
  const [invalidId, setInvalidId] = useState<string | null>(null);
  const lastValid = useRef<{ id: string; ring: [number, number][] } | null>(null);
  // What the next hand-placed cell says (and what a picked cell is set to when these change).
  const [cellCount, setCellCount] = useState(5);
  const [cellUrgent, setCellUrgent] = useState(false);
  const [requestedStyle, setRequestedStyle] = useState<{ name: string; seq: number } | null>(null);
  const [goto, setGoto] = useState<{ view: View; seq: number } | null>(null);
  const sidebarState = useRef<SidebarState | null>(null);
  const mapState = useRef<MapState | null>(null);
  const sendDelay = useRef(createDebouncer(SEND_DELAY_MS, SEND_MAX_WAIT_MS)).current;

  const sceneState = useRef({ items, selectedId, clusterAppearance, guestView, h3Grid });
  sceneState.current = { items, selectedId, clusterAppearance, guestView, h3Grid };
  const getState = useCallback(() => {
    if (!sidebarState.current || !mapState.current) return null;
    return {
      ...buildState(sidebarState.current, mapState.current, {
        canvas: currentCanvas(),
        windowWidth: window.innerWidth,
        clientId,
        now: new Date(),
      }),
      scene: sceneState.current,
    };
  }, []);

  const scheduleSend = useCallback(
    () =>
      sendDelay.call(() => {
        const state = getState();
        if (state) sendLiveState(state).catch((error) => console.warn(error));
      }),
    [sendDelay, getState],
  );
  useEffect(() => sendDelay.cancel, [sendDelay]);
  useEffect(() => void scheduleSend(), [items, selectedId, clusterAppearance, guestView, h3Grid]);

  useEffect(() => void loadOverlayStyle().then((file) => (setOverlayStyle(file), setSavedStyle(file))), [overlaysSeq]);
  // The map's look: on the dark or the satellite basemap the style with that part laid over it.
  const [styleKey, setStyleKey] = useState<string | null>(null);
  const basemap = basemapOf(styleKey, style?.name);
  const lookStyle = useMemo(() => (overlayStyle ? withBasemap(overlayStyle, basemap) : overlayStyle), [overlayStyle, basemap]);
  const tuning: Tuning = {
    basemap,
    live: overlayStyle,
    saved: savedStyle,
    onEdit: (path, value) => setOverlayStyle((current) => current && setIn(current, path, value)),
    onSave: async () => {
      // The file may have changed since it was read (the MCP server, Storybook): the edits go onto what is there now.
      const latest = applyEdits(await loadOverlayStyle(true), overlayStyle!, savedStyle!);
      await saveOverlayStyle(latest);
      setOverlayStyle(latest);
      setSavedStyle(latest);
    },
    onReset: async () => {
      if (!hasEdits(overlayStyle, savedStyle)) await undoOverlayStyle();
      const file = await loadOverlayStyle(true);
      setOverlayStyle(file);
      setSavedStyle(file);
    },
  };

  const zoom = () => mapState.current?.view.zoom ?? 16;
  const apply = useCallback((ops: SceneOp[]) => {
    for (const op of ops) {
      if (op.op === "load") {
        const { view, style: name, clusterAppearance: appearance } = op.scene;
        setGoto((previous) => ({ view: { bearing: 0, pitch: 0, ...view }, seq: (previous?.seq ?? 0) + 1 }));
        if (name) setRequestedStyle((previous) => ({ name, seq: (previous?.seq ?? 0) + 1 }));
        setClusterAppearance(appearance ?? "gradient");
        setGuestView(op.scene.guestView ?? false);
        setH3Grid(op.scene.h3Grid ?? false);
        setSelectedId(null);
        // A scene loaded mid-draw or mid-drag ends the drawing and the drag.
        setDrawing(null);
        setInvalidId(null);
        lastValid.current = null;
      }
      if (op.op === "view") {
        if (op.guestView !== undefined) setGuestView(op.guestView);
        if (op.h3Grid !== undefined) setH3Grid(op.h3Grid);
      }
      if (op.op === "delete") setSelectedId((id) => (id === op.id ? null : id));
    }
    setItems((current) => ops.reduce((acc, op) => applyOp(acc, op, zoom()), current));
  }, []);
  const place = (component: ComponentKey, position: [number, number]) => {
    const id = Math.random().toString(16).slice(2, 10);
    apply([{ op: "place", item: { id, component, position, ...(component === "cell" ? { count: cellCount, urgent: cellUrgent } : {}) } }]);
    setSelectedId(id);
  };
  const selected = items.find((i) => i.id === selectedId);
  // A drawn outline becomes a new area of the kind chosen in the panel.
  const drawn = (ring: [number, number][]) => {
    const id = Math.random().toString(16).slice(2, 10);
    apply([{ op: "place", item: { id, component: drawing!, position: ringCentre(ring), polygon: ring } }]);
    setSelectedId(id);
    setDrawing(null);
  };
  // A corner of the picked area moved: red while the outline crosses itself, and back to the last good outline on release.
  const reshape = (ring: [number, number][], final: boolean) => {
    if (!selected) return;
    // A drag that ended without its release (the area deleted, another picked) leaves the last area's ring behind.
    if (lastValid.current?.id !== selected.id) lastValid.current = { id: selected.id, ring: closeRing(selected.polygon ?? []) };
    const invalid = crossesItself(ring);
    if (final && invalid) {
      apply([{ op: "shape", id: selected.id, polygon: lastValid.current.ring }]);
      setInvalidId(null);
    } else {
      apply([{ op: "shape", id: selected.id, polygon: closeRing(ring) }]);
      setInvalidId(invalid ? selected.id : null);
    }
    if (final) lastValid.current = null;
  };
  const addCorner = (index: number) => {
    if (!selected?.polygon) return;
    const ring = closeRing(selected.polygon);
    apply([{ op: "shape", id: selected.id, polygon: insertCorner(ring, index, midpoints(ring)[index].position) }]);
  };
  const setCell = (fields: { count?: number; urgent?: boolean }) => {
    if (fields.count !== undefined) setCellCount(fields.count);
    if (fields.urgent !== undefined) setCellUrgent(fields.urgent);
    if (selected?.component === "cell") apply([{ op: "set", id: selected.id, fields }]);
  };
  const deletePicked = () => selectedId && apply([{ op: "delete", id: selectedId }]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!drawing && (e.key === "Delete" || e.key === "Backspace") && !(e.target as HTMLElement).closest("input, textarea, select, button, [contenteditable]")) deletePicked();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId, drawing]);
  const saveScene = (name: string) => {
    const state = getState();
    if (!state) return Promise.reject(new Error("the map is not ready"));
    return saveSceneFile(name, { version: 1, view: state.view, style: state.style, clusterAppearance, guestView, h3Grid, items });
  };
  const loadScene = (name: string) => loadSceneFile(name).then((scene) => apply([{ op: "load", scene }]));

  useLiveEvents({
    onStyle: (name) => setChangedStyle((previous) => ({ name, seq: (previous?.seq ?? 0) + 1 })),
    onOverlays: () => setOverlaysSeq((n) => n + 1),
    onScene: apply,
    onGoto: (view) => setGoto((previous) => ({ view, seq: (previous?.seq ?? 0) + 1 })),
  });

  return (
    <div className="app">
      <Sidebar
        onStyle={setStyle}
        changedStyle={changedStyle}
        requestedStyle={requestedStyle}
        terrain={terrain}
        onTerrain={setTerrain}
        sampleAreas={sampleAreas}
        onSampleAreas={setSampleAreas}
        contours={contours}
        onContours={setContours}
        gpuRequested={gpuRequested}
        gpu={gpu}
        onState={(state) => {
          sidebarState.current = state;
          setStyleKey(state.style);
          scheduleSend();
        }}
      />
      <MapPane
        style={style}
        terrain={terrain}
        sampleAreas={sampleAreas}
        contours={contours}
        gpuRequested={gpuRequested}
        onGpu={setGpu}
        goto={goto}
        overlayStyle={lookStyle}
        items={items}
        selectedId={selectedId}
        clusterAppearance={clusterAppearance}
        guestView={guestView}
        h3Grid={h3Grid}
        touchMode={touchMode}
        drawing={drawing}
        invalidId={invalidId}
        onDrawn={drawn}
        onReshape={reshape}
        onAddCorner={addCorner}
        onCancelDrawing={() => setDrawing(null)}
        onSelect={setSelectedId}
        onMove={(id, position) => apply([{ op: "move", id, position }])}
        onPlace={place}
        getState={getState}
        onState={(state) => {
          mapState.current = state;
          scheduleSend();
        }}
      />
      <ComponentPanel
        style={lookStyle}
        selectedId={selectedId}
        onDelete={deletePicked}
        clusterAppearance={clusterAppearance}
        onClusterAppearance={setClusterAppearance}
        guestView={guestView}
        onGuestView={setGuestView}
        h3Grid={h3Grid}
        onH3Grid={setH3Grid}
        touchMode={touchMode}
        onTouchMode={setTouchMode}
        drawing={drawing}
        onDrawing={setDrawing}
        cellCount={cellCount}
        cellUrgent={cellUrgent}
        onCell={setCell}
        selected={selected}
        onSaveScene={saveScene}
        onLoadScene={loadScene}
        tuning={tuning}
      />
    </div>
  );
}
