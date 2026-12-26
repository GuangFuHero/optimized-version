// SPDX-License-Identifier: GPL-3.0-only
import type { WebMercatorViewport } from '@deck.gl/core';
import { useEffect, useRef } from 'react';
import type { OverlayStyle } from './overlays/style.ts';
import { usePointerDrag } from './usePointerDrag.ts';

type LngLat = [number, number];

// A click this soon after a drag ended is its release, not a click.
const DRAG_CLICK_GUARD_MS = 50;
// A press that moves less than this, in px (|dx| + |dy|), is a click with a little hand jitter, not a drag.
const CLICK_TOLERANCE_PX = 3;

/** The handles of an outline being changed: a dot on each corner to drag, or click away, and a 「+」 on each edge to add a corner. */
export function AreaEditor({
  points,
  invalid,
  viewport,
  style,
  onChange,
  onPreview,
}: {
  points: LngLat[];
  invalid: boolean;
  viewport: WebMercatorViewport;
  style: OverlayStyle;
  /** The corners once a handle is let go, one added or one removed. */
  onChange(points: LngLat[]): void;
  /** The corners as they are while one is dragged; null once it is let go. */
  onPreview(points: LngLat[] | null): void;
}) {
  const e = style.areaEdit;
  const line = invalid ? e.invalid : e.stroke;
  const { start } = usePointerDrag();
  const droppedAt = useRef(0);
  useEffect(() => () => onPreview(null), [onPreview]);
  const place = (at: LngLat, size: number) => {
    const [x, y] = viewport.project(at);
    return {
      position: 'absolute' as const,
      left: x - size / 2,
      top: y - size / 2,
      width: size,
      height: size,
      boxSizing: 'border-box' as const,
      borderRadius: '50%',
      touchAction: 'none',
      pointerEvents: 'auto' as const,
    };
  };
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
        zIndex: 4,
      }}
    >
      {points.map((from, i) => {
        const to = points[(i + 1) % points.length];
        const middle: LngLat = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
        return (
          <div
            key={`midpoint-${i}`}
            data-handle="midpoint"
            onClick={() =>
              onChange([
                ...points.slice(0, i + 1),
                middle,
                ...points.slice(i + 1),
              ])
            }
            style={{
              ...place(middle, e.midpoint.size),
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: e.midpoint.fill,
              border: `${e.midpoint.border}px solid ${e.midpoint.color}`,
              color: e.midpoint.color,
              font: `700 ${e.midpoint.glyphSize}px/1 sans-serif`,
              cursor: 'copy',
            }}
          >
            {e.midpoint.glyph}
          </div>
        );
      })}
      {points.map((corner, i) => (
        <div
          key={`corner-${i}`}
          data-handle="corner"
          onPointerDown={(down) => {
            // Only the main button drags (touch and pen report 0).
            if (down.button) return;
            // The outline with this corner at a screen position.
            const moved = (at: number[]) =>
              points.map((p, j) =>
                j === i ? (viewport.unproject(at) as LngLat) : p,
              );
            const [x0, y0] = viewport.project(corner);
            // Whether the press has ever moved far enough to be a drag, even if it came back.
            let dragged = false;
            start(
              down,
              [x0, y0],
              (at) => {
                onPreview(null);
                if (!dragged) return;
                droppedAt.current = Date.now();
                if (at) onChange(moved(at));
              },
              (at) => {
                if (
                  Math.abs(at[0] - x0) + Math.abs(at[1] - y0) >=
                  CLICK_TOLERANCE_PX
                )
                  dragged = true;
                onPreview(moved(at));
              },
            );
          }}
          onClick={() => {
            if (Date.now() - droppedAt.current < DRAG_CLICK_GUARD_MS) return;
            if (points.length > 3) onChange(points.filter((_, j) => j !== i));
          }}
          style={{
            ...place(corner, e.corner.size),
            background: e.corner.fill,
            border: `${e.corner.border}px solid ${line}`,
            cursor: 'move',
          }}
        />
      ))}
    </div>
  );
}
