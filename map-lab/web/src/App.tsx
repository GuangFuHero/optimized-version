import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";
import { useCallback, useEffect, useRef, useState } from "react";
import { TERRAIN_OFF, type TerrainState } from "./elevation.ts";
import { sendLiveState } from "./api.ts";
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
  const [goto, setGoto] = useState<{ view: View; seq: number } | null>(null);
  const sidebarState = useRef<SidebarState | null>(null);
  const mapState = useRef<MapState | null>(null);
  const sendDelay = useRef(createDebouncer(SEND_DELAY_MS, SEND_MAX_WAIT_MS)).current;

  const getState = useCallback(() => {
    if (!sidebarState.current || !mapState.current) return null;
    return buildState(sidebarState.current, mapState.current, {
      canvas: currentCanvas(),
      windowWidth: window.innerWidth,
      clientId,
      now: new Date(),
    });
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

  useLiveEvents({
    onStyle: (name) => setChangedStyle((previous) => ({ name, seq: (previous?.seq ?? 0) + 1 })),
    onOverlays: () => setOverlaysSeq((n) => n + 1),
    onGoto: (view) => setGoto((previous) => ({ view, seq: (previous?.seq ?? 0) + 1 })),
  });

  return (
    <div className="app">
      <Sidebar
        onStyle={setStyle}
        changedStyle={changedStyle}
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
        overlaysSeq={overlaysSeq}
        getState={getState}
        onState={(state) => {
          mapState.current = state;
          scheduleSend();
        }}
      />
    </div>
  );
}
