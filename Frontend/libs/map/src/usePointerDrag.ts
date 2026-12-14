// SPDX-License-Identifier: GPL-3.0-only
import { useEffect, useRef, useState } from 'react';

/**
 * Follows the pointer that pressed a handle until it is let go, in screen pixels. A press released without moving ends with null, as does a cancel.
 */
export function usePointerDrag() {
  // Where the dragged handle is on the screen while it is dragged.
  const [dragged, setDragged] = useState<number[] | null>(null);
  // Takes the window listeners of a drag in progress off, if the handle goes away mid-drag.
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);
  /** `from` is where the handle is now, so a take-over starts from there. */
  const start = (
    down: React.PointerEvent,
    from: number[],
    onEnd: (at: number[] | null) => void,
    onMove?: (at: number[]) => void,
  ) => {
    stopDrag.current?.();
    const [x0, y0] = from;
    const at = (e: PointerEvent) => [
      x0 + e.clientX - down.clientX,
      y0 + e.clientY - down.clientY,
    ];
    const move = (e: PointerEvent) => {
      if (e.pointerId !== down.pointerId) return;
      setDragged(at(e));
      onMove?.(at(e));
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      stopDrag.current = null;
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== down.pointerId) return;
      stop();
      setDragged(null);
      onEnd(
        dragged || e.clientX !== down.clientX || e.clientY !== down.clientY
          ? at(e)
          : null,
      );
    };
    const cancel = (e: PointerEvent) => {
      if (e.pointerId !== down.pointerId) return;
      stop();
      setDragged(null);
      onEnd(null);
    };
    stopDrag.current = stop;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  };
  return { dragged, start };
}
