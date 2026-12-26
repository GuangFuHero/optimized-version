// SPDX-License-Identifier: GPL-3.0-only
import type { WebMercatorViewport } from '@deck.gl/core';
import { designTokens } from '@rescue-frontend/ui';
import type { ReactNode } from 'react';
import { usePointerDrag } from './usePointerDrag.ts';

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
  const { dragged, start } = usePointerDrag();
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
  // A take-over starts from where the crosshair is now.
  const startDrag = (down: React.PointerEvent) =>
    start(down, dragged ?? viewport.project(point), (at) => {
      if (at) onChange?.(viewport.unproject(at) as [number, number]);
    });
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
