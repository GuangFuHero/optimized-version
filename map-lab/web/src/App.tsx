import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";
import { useCallback, useEffect, useRef, useState } from "react";
import { TERRAIN_OFF, type TerrainState } from "./elevation.ts";
import { loadSceneFile, saveSceneFile, sendLiveState } from "./api.ts";
import { ComponentPanel } from "./ComponentPanel.tsx";
import { loadOverlayStyle, type OverlayStyle } from "./overlays/index.ts";
import { applyOp, type ComponentKey, type Scene, type SceneItem, type SceneOp } from "./overlays/scene.ts";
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
  const [overlayStyle, setOverlayStyle] = useState<OverlayStyle | null>(null);
  // A render run hands its scene over before the page starts (scripts/render.ts --scene).
  const initialScene = (window as unknown as { __initialScene?: Scene }).__initialScene;
  const [items, setItems] = useState<SceneItem[]>(initialScene?.items ?? []);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [clusterAppearance, setClusterAppearance] = useState<"gradient" | "solid">(initialScene?.clusterAppearance ?? "gradient");
  const [requestedStyle, setRequestedStyle] = useState<{ name: string; seq: number } | null>(null);
  const [goto, setGoto] = useState<{ view: View; seq: number } | null>(null);
  const sidebarState = useRef<SidebarState | null>(null);
  const mapState = useRef<MapState | null>(null);
  const sendDelay = useRef(createDebouncer(SEND_DELAY_MS, SEND_MAX_WAIT_MS)).current;

  const sceneState = useRef({ items, selectedId, clusterAppearance });
  sceneState.current = { items, selectedId, clusterAppearance };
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
  useEffect(() => void scheduleSend(), [items, selectedId, clusterAppearance]);

  useEffect(() => void loadOverlayStyle().then(setOverlayStyle), [overlaysSeq]);

  const zoom = () => mapState.current?.view.zoom ?? 16;
  const apply = useCallback((ops: SceneOp[]) => {
    for (const op of ops) {
      if (op.op === "load") {
        const { view, style: name, clusterAppearance: appearance } = op.scene;
        setGoto((previous) => ({ view: { bearing: 0, pitch: 0, ...view }, seq: (previous?.seq ?? 0) + 1 }));
        if (name) setRequestedStyle((previous) => ({ name, seq: (previous?.seq ?? 0) + 1 }));
        setClusterAppearance(appearance ?? "gradient");
        setSelectedId(null);
      }
      if (op.op === "delete") setSelectedId((id) => (id === op.id ? null : id));
    }
    setItems((current) => ops.reduce((acc, op) => applyOp(acc, op, zoom()), current));
  }, []);
  const place = (component: ComponentKey, position: [number, number]) => {
    const id = Math.random().toString(16).slice(2, 10);
    apply([{ op: "place", item: { id, component, position } }]);
    setSelectedId(id);
  };
  const deletePicked = () => selectedId && apply([{ op: "delete", id: selectedId }]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === "Delete" || e.key === "Backspace") && !(e.target as HTMLElement).closest("input, textarea, select, [contenteditable]")) deletePicked();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId]);
  const saveScene = (name: string) => {
    const state = getState();
    if (!state) return Promise.reject(new Error("the map is not ready"));
    return saveSceneFile(name, { version: 1, view: state.view, style: state.style, clusterAppearance, items });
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
        overlayStyle={overlayStyle}
        items={items}
        selectedId={selectedId}
        clusterAppearance={clusterAppearance}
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
        style={overlayStyle}
        selectedId={selectedId}
        onDelete={deletePicked}
        clusterAppearance={clusterAppearance}
        onClusterAppearance={setClusterAppearance}
        onSaveScene={saveScene}
        onLoadScene={loadScene}
      />
    </div>
  );
}
