import { LinearInterpolator, MapView, type LayerManager } from "@deck.gl/core";
import DeckGL, { type DeckGLRef } from "@deck.gl/react";
import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";
import { BasemapLayer } from "@tangram.gl/basemap-layers";
import { useEffect, useMemo, useRef, useState } from "react";
import { attributions } from "./attribution.ts";
import { formatHash, parseHash, type View } from "./hash.ts";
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

const views = [new MapView({ id: "map", controller: { dragRotate: true, touchRotate: true } })];

interface Props {
  style: StyleSpecification | null;
  /** A view the supervisor asked to fly to; `seq` tells repeated requests for the same view apart. */
  goto: { view: View; seq: number } | null;
  getState(): LiveState | null;
  onState(state: MapState): void;
}

export function MapPane({ style, goto, getState, onState }: Props) {
  const [viewState, setViewState] = useState<View>(() => parseHash(window.location.hash) ?? HUALIEN);
  const [backend, setBackend] = useState<string | null>(null);
  const deckRef = useRef<DeckGLRef>(null);
  const settleTimer = useRef<number>(0);
  // Set while a Share view capture waits for the next frame to be drawn.
  const pendingCapture = useRef<{ resolve(blob: Blob): void; reject(error: Error): void } | null>(null);
  const layers = useMemo(
    () => (style ? [new BasemapLayer({ id: "basemap", style: style as unknown as ConstructorParameters<typeof BasemapLayer>[0]["style"], loadOptions: LOAD_OPTIONS })] : []),
    [style],
  );

  const markLoading = () => {
    window.clearTimeout(settleTimer.current);
    document.documentElement.dataset.mapLoaded = "false";
  };

  const checkLoaded = () => {
    // Deck keeps the live layers (with their sublayers) in a protected layer manager.
    const manager = (deckRef.current?.deck as unknown as { layerManager?: LayerManager } | undefined)?.layerManager;
    const live = manager?.getLayers() ?? [];
    if (live.length > 0 && live.every((layer) => layer.isLoaded)) {
      window.clearTimeout(settleTimer.current);
      settleTimer.current = window.setTimeout(() => {
        document.documentElement.dataset.mapLoaded = "true";
      }, SETTLE_MS);
    } else {
      markLoading();
    }
  };

  useEffect(markLoading, [style]);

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
    onStateRef.current({ view: { zoom, latitude, longitude, bearing, pitch }, backend });
  }, [viewState, backend]);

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
    <div className="map">
      <DeckGL
        ref={deckRef}
        views={views}
        viewState={viewState}
        layers={layers}
        // luma.gl's "webgl" device is always WebGL 2.
        onDeviceInitialized={(device) => setBackend(device.type === "webgl" ? "webgl2" : device.type)}
        onViewStateChange={({ viewState: next }) => {
          const { zoom, latitude, longitude, bearing, pitch } = next as View;
          setViewState(next as View);
          window.history.replaceState(null, "", formatHash({ zoom, latitude, longitude, bearing, pitch }));
          markLoading();
        }}
        onAfterRender={afterRender}
      />
      <div className="map-overlay">
        <div className="controls">
          <span className="readout">{formatReadout(viewState, backend)}</span>
          <button onClick={() => moveTo(toggle3D(viewState))}>3D</button>
          <button onClick={() => moveTo(resetNorth(viewState))} title="Reset north">
            ⟲
          </button>
          <ShareView capture={capture} getState={getState} />
        </div>
        <div className="attribution">{attributions(style).join(" | ")}</div>
      </div>
    </div>
  );
}
