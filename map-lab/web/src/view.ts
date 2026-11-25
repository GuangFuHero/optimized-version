import type { View } from "./hash.ts";

// deck.gl's MapView limits the pitch to this by default, which we keep.
export const TILTED_PITCH = 60;

/** The view the "3D" button leads to: tilted when flat, flat when tilted. */
export function toggle3D(view: View): View {
  return { ...view, pitch: view.pitch > 0 ? 0 : TILTED_PITCH };
}

export function resetNorth(view: View): View {
  return { ...view, bearing: 0 };
}

export function formatReadout(view: View, backend: string | null): string {
  const parts = [
    `zoom ${view.zoom.toFixed(1)}`,
    `pitch ${Math.round(view.pitch)}°`,
    `bearing ${Math.round(view.bearing)}°`,
  ];
  if (backend) parts.push(backend);
  return parts.join(" · ");
}
