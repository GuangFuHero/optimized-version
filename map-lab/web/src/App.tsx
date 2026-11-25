import { MapView, type LayerManager } from "@deck.gl/core";
import DeckGL, { type DeckGLRef } from "@deck.gl/react";
import { BasemapLayer } from "@tangram.gl/basemap-layers";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatHash, parseHash, type View } from "./hash.ts";

const HUALIEN: View = { zoom: 13, latitude: 23.98, longitude: 121.6, bearing: 0, pitch: 0 };
// The layer resolves relative tile and glyph URLs against the style URL, which must be absolute for that.
const STYLE_URL = new URL("/style/light", window.location.origin).href;
// How long all layers must stay loaded before the map counts as settled.
const SETTLE_MS = 800;

const views = [new MapView({ id: "map", controller: { dragRotate: true, touchRotate: true } })];

function useAttributions(): string[] {
  const [attributions, setAttributions] = useState<string[]>([]);
  useEffect(() => {
    fetch(STYLE_URL)
      .then((response) => response.json())
      .then((style) => {
        const all = Object.values<{ attribution?: string }>(style.sources).flatMap((s) =>
          s.attribution ? [s.attribution] : [],
        );
        setAttributions([...new Set(all)]);
      });
  }, []);
  return attributions;
}

export function App() {
  const [initialViewState] = useState<View>(() => parseHash(window.location.hash) ?? HUALIEN);
  const deckRef = useRef<DeckGLRef>(null);
  const settleTimer = useRef<number>(0);
  const attributions = useAttributions();
  const layers = useMemo(() => [new BasemapLayer({ id: "basemap", style: STYLE_URL })], []);

  const markLoading = () => {
    window.clearTimeout(settleTimer.current);
    document.documentElement.dataset.mapLoaded = "false";
  };

  const checkLoaded = () => {
    // Deck keeps the live layers (with their sublayers) in a protected layer manager.
    const manager = (deckRef.current?.deck as unknown as { layerManager?: LayerManager } | undefined)?.layerManager;
    const sublayers = manager?.getLayers() ?? [];
    if (sublayers.length > 0 && sublayers.every((layer) => layer.isLoaded)) {
      window.clearTimeout(settleTimer.current);
      settleTimer.current = window.setTimeout(() => {
        document.documentElement.dataset.mapLoaded = "true";
      }, SETTLE_MS);
    } else {
      markLoading();
    }
  };

  useEffect(markLoading, []);

  return (
    <>
      <DeckGL
        ref={deckRef}
        views={views}
        initialViewState={{ map: initialViewState }}
        layers={layers}
        onViewStateChange={({ viewState }) => {
          const { zoom, latitude, longitude, bearing, pitch } = viewState as View;
          window.history.replaceState(null, "", formatHash({ zoom, latitude, longitude, bearing, pitch }));
          markLoading();
        }}
        onAfterRender={checkLoaded}
      />
      <div
        style={{
          position: "absolute",
          right: 0,
          bottom: 0,
          padding: "2px 6px",
          font: "11px sans-serif",
          background: "rgba(255,255,255,0.8)",
        }}
      >
        {attributions.join(" | ")}
      </div>
    </>
  );
}
