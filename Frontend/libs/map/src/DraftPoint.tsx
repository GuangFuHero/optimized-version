// SPDX-License-Identifier: GPL-3.0-only
import type { WebMercatorViewport } from '@deck.gl/core';
import { designTokens } from '@rescue-frontend/ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';

const { color } = designTokens;
// The crosshair is 26px to see and 44px to grab with a gloved thumb; white under the stroke, to read on any basemap.
const BOX = 44;
const RING = [
  [22, 2, 22, 13],
  [22, 31, 22, 42],
  [2, 22, 13, 22],
  [31, 22, 42, 22],
];

/** A picked point as a crosshair that can be dragged; `children` float above it and follow it. */
export function DraftPoint({
  point,
  viewport,
  onChange,
  children,
}: {
  point: [number, number];
  viewport: WebMercatorViewport;
  onChange?(point: [number, number]): void;
  children?: ReactNode;
}) {
  // Where the crosshair is on the screen while it is dragged.
  const [dragged, setDragged] = useState<number[] | null>(null);
  // Takes the window listeners of a drag in progress off, if the point goes away mid-drag.
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);
  const [x, y] = dragged ?? viewport.project(point);
  const draw = (stroke: string, width: number) => (
    <>
      <circle
        cx="22"
        cy="22"
        r="13"
        fill="none"
        stroke={stroke}
        strokeWidth={width}
      />
      {RING.map(([x1, y1, x2, y2], i) => (
        <line
          key={i}
          x1={x1}
          y1={y1}
          x2={x2}
          y2={y2}
          stroke={stroke}
          strokeWidth={width}
        />
      ))}
    </>
  );
  const startDrag = (down: React.PointerEvent) => {
    stopDrag.current?.();
    // A take-over starts from where the crosshair is now.
    const taken = dragged;
    const [x0, y0] = taken ?? viewport.project(point);
    const at = (e: PointerEvent) => [
      x0 + e.clientX - down.clientX,
      y0 + e.clientY - down.clientY,
    ];
    const move = (e: PointerEvent) => {
      if (e.pointerId === down.pointerId) setDragged(at(e));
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
      if (taken || e.clientX !== down.clientX || e.clientY !== down.clientY)
        onChange?.(viewport.unproject(at(e)) as [number, number]);
    };
    const cancel = (e: PointerEvent) => {
      if (e.pointerId !== down.pointerId) return;
      stop();
      setDragged(null);
    };
    stopDrag.current = stop;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  };
  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        width: 0,
        height: 0,
        zIndex: 4,
      }}
    >
      <div
        title="拖曳可移動位置"
        onPointerDown={startDrag}
        style={{
          position: 'absolute',
          left: -BOX / 2,
          top: -BOX / 2,
          width: BOX,
          height: BOX,
          cursor: 'grab',
          lineHeight: 0,
          touchAction: 'none',
        }}
      >
        <svg width={BOX} height={BOX} viewBox="0 0 44 44" aria-hidden="true">
          {draw(color.bg.neutral.default, 4)}
          {draw(color.bg.primary.default, 2)}
        </svg>
      </div>
      {children && (
        <div
          style={{
            position: 'absolute',
            left: 0,
            bottom: BOX / 2 + 4,
            transform: 'translateX(-50%)',
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
