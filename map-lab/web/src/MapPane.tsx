import { MapView, type LayerManager } from "@deck.gl/core";
import DeckGL, { type DeckGLRef } from "@deck.gl/react";
import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";
import { BasemapLayer } from "@tangram.gl/basemap-layers";
import { useEffect, useMemo, useRef, useState } from "react";
import { attributions } from "./attribution.ts";
import { formatHash, parseHash, type View } from "./hash.ts";

const HUALIEN: View = { zoom: 13, latitude: 23.98, longitude: 121.6, bearing: 0, pitch: 0 };
// Relative tile, glyph and sprite URLs in a style object resolve against this base.
const LOAD_OPTIONS = { baseUrl: new URL("/style/", window.location.origin).href };
// How long all layers must stay loaded before the map counts as settled.
const SETTLE_MS = 50;

const views = [new MapView({ id: "map", controller: { dragRotate: true, touchRotate: true } })];

export function MapPane({ style }: { style: StyleSpecification | null }) {
  const [initialViewState] = useState<View>(() => parseHash(window.location.hash) ?? HUALIEN);
  const deckRef = useRef<DeckGLRef>(null);
  const settleTimer = useRef<number>(0);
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

  return (
    <div className="map">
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
      <div className="attribution">{attributions(style).join(" | ")}</div>
    </div>
  );
}
