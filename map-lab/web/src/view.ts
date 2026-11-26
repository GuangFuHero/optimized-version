import type { GpuReport } from "./gpu.ts";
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

/** The graphics API in use, with the reason when it is not the one asked for. */
export function formatGpu(gpu: GpuReport): string {
  return gpu.fallback ? `${gpu.backend} (${gpu.fallback})` : gpu.backend;
}

export function formatReadout(view: View, gpu: GpuReport | null): string {
  const parts = [
    `zoom ${view.zoom.toFixed(1)}`,
    `pitch ${Math.round(view.pitch)}°`,
    `bearing ${Math.round(view.bearing)}°`,
  ];
  if (gpu) parts.push(formatGpu(gpu));
  return parts.join(" · ");
}
