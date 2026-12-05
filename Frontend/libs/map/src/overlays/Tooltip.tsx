// SPDX-License-Identifier: GPL-3.0-only
import { tipText, type Tip } from './tooltip.ts';
import type { OverlayStyle } from './style.ts';

/** The tooltip box at a point of the map (pixels from its top left), drawn just above the point: one line, cut with 「…」 at `tooltip.maxWidth`; its look is `tooltip` in overlays/app.json. */
export function OverlayTooltip({
  tip,
  x,
  y,
  style,
}: {
  tip: Tip;
  x: number;
  y: number;
  style: OverlayStyle;
}) {
  const t = style.tooltip;
  const line = tipText(
    tip,
    t.maxWidth - 2 * (t.paddingX + t.borderWidth),
    t.titleSize,
    t.titleWeight,
  );
  return (
    <div
      data-tooltip
      style={{
        position: 'absolute',
        left: x,
        top: y,
        transform: 'translate(-50%, calc(-100% - 6px))',
        pointerEvents: 'none',
        maxWidth: t.maxWidth,
        padding: `${t.paddingY}px ${t.paddingX}px`,
        background: t.background,
        border: `${t.borderWidth}px solid ${t.border}`,
        borderRadius: t.radius,
        boxShadow: t.shadow,
        fontFamily: style.font.family,
        fontSize: t.titleSize,
        fontWeight: t.titleWeight,
        color: t.titleColor,
        // One line, never wrapped (the text is already cut to fit; this keeps a font that is wider than estimated from wrapping).
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        zIndex: 5,
      }}
    >
      {line}
    </div>
  );
}
