import { useState, type ReactNode } from "react";
import type { OverlayData } from "./index.ts";
import type { OverlayStyle } from "./style.ts";
import { OverlayTooltip } from "./Tooltip.tsx";
import { findTip, tipTargetOf, type TipTarget } from "./tooltip.ts";

/** A pointer event from a touch screen (deck.gl passes the gesture's event, with the browser's own inside it as `srcEvent`). */
export const isTouch = (event: unknown) => {
  const e = event as { pointerType?: string; srcEvent?: { pointerType?: string } } | undefined;
  return (e?.pointerType ?? e?.srcEvent?.pointerType) === "touch";
};

/**
 * The tooltip of Storybook and map-lab. Hovering shows the tooltip of what is under the pointer. A tap (a touch on a touch screen, or any click with `touchMode` on,
 * for testing with a mouse) shows the tooltip of what it hits, and a tap elsewhere closes it; hovering does nothing for a touch. The tooltip is kept as the item it is for and
 * looked up in the current `data` on every render, so it follows the item when it moves and goes when the item is gone.
 */
export function useTooltip({ data, style, project, touchMode, paused = false }: { data: OverlayData | null; style: OverlayStyle | null; project(position: [number, number]): number[] | null; touchMode: boolean; paused?: boolean }) {
  const [target, setTarget] = useState<TipTarget | null>(null);
  const set = (next: TipTarget | null) => setTarget((current) => (current?.key === next?.key ? current : next));
  const shown = !paused && data ? findTip(data, target) : null;
  const xy = shown && project(shown.position);
  const element: ReactNode = shown && xy && style ? <OverlayTooltip tip={shown.tip} x={xy[0]} y={xy[1] - target!.lift} style={style} /> : null;
  return {
    element,
    onHover: (info: { object?: unknown }, event?: unknown) => {
      if (!touchMode && !isTouch(event)) set(tipTargetOf(info.object));
    },
    onClick: (info: { object?: unknown }, event?: unknown) => {
      if (touchMode || isTouch(event)) set(tipTargetOf(info.object));
    },
    clear: () => setTarget(null),
  };
}
