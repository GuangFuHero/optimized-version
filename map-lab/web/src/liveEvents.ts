import { useEffect, useRef } from "react";
import type { View } from "./hash.ts";
import type { SceneOp } from "./overlays/scene.ts";

interface Handlers {
  onStyle(name: string): void;
  onGoto(view: View): void;
  onOverlays(): void;
  onScene(ops: SceneOp[]): void;
}

/** Listens to the server's event stream; the browser reconnects by itself if it drops. */
export function useLiveEvents(handlers: Handlers) {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    const source = new EventSource("/live/events");
    source.addEventListener("style", (e) => latest.current.onStyle(JSON.parse(e.data).name));
    source.addEventListener("scene", (e) => latest.current.onScene(JSON.parse(e.data).ops));
    source.addEventListener("overlays", () => latest.current.onOverlays());
    source.addEventListener("goto", (e) => latest.current.onGoto(JSON.parse(e.data)));
    return () => source.close();
  }, []);
}
