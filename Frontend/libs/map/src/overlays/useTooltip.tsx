// SPDX-License-Identifier: GPL-3.0-only
import { useEffect, useState, type ReactNode } from 'react';
import type { OverlayData } from './index.ts';
import type { OverlayStyle } from './style.ts';
import { OverlayTooltip } from './Tooltip.tsx';
import { findTip, tipTargetOf } from './tooltip.ts';

/** A pointer event from a touch screen (deck.gl passes the gesture's event, with the browser's own inside it as `srcEvent`). */
const isTouch = (event: unknown) => {
  const e = event as
    | { pointerType?: string; srcEvent?: { pointerType?: string } }
    | undefined;
  return (e?.pointerType ?? e?.srcEvent?.pointerType) === 'touch';
};

/**
 * The tooltip of the overlays. Hovering shows the tooltip of what is under the pointer. A tap (a touch on a touch screen) shows the tooltip of what it hits, and a tap elsewhere closes it; hovering does nothing for a touch. The tooltip is kept as the item it is for and
 * looked up in the current `data` on every render, so it follows the item when it moves and goes when the item is gone.
 */
export function useTooltip({
  data,
  style,
  project,
  paused = false,
}: {
  data: OverlayData | null;
  style: OverlayStyle | null;
  project(position: [number, number]): number[] | null;
  paused?: boolean;
}) {
  const [target, setTarget] = useState<string | null>(null);
  const shown = !paused && data && style ? findTip(data, target, style) : null;
  // An item that is gone (moved away, deleted, merged into a cluster) is forgotten, so that another item landing on its spot does not reopen the tooltip.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (target && data && style && !paused && !shown) setTarget(null);
  }, [target, data, style, paused, shown]);
  const xy = shown && project(shown.position);
  const element: ReactNode =
    shown && xy && style ? (
      <OverlayTooltip
        tip={shown.tip}
        x={xy[0]}
        y={xy[1] - shown.lift}
        style={style}
      />
    ) : null;
  return {
    element,
    onHover: (info: { object?: unknown }, event?: unknown) => {
      if (!isTouch(event)) setTarget(tipTargetOf(info.object));
    },
    onClick: (info: { object?: unknown }, event?: unknown) => {
      if (isTouch(event)) setTarget(tipTargetOf(info.object));
    },
    clear: () => setTarget(null),
  };
}
