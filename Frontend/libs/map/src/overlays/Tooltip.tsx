// SPDX-License-Identifier: GPL-3.0-only
import { textWidth } from './sprite.ts';
import { placeTooltip, TIP_GAP, tipText, type Tip } from './tooltip.ts';
import type { OverlayStyle } from './style.ts';

/** The tooltip box at a point of the map (pixels from its top left), drawn just above the point, or just below `bottom` when there is no room above in a map of `bounds`, and kept inside its width: one line, cut with 「…」 at `tooltip.maxWidth`; its look is `tooltip` in overlays/app.json. */
export function OverlayTooltip({
  tip,
  x,
  y,
  bottom = y,
  bounds = { width: 0, height: 0 },
  style,
}: {
  tip: Tip;
  x: number;
  y: number;
  bottom?: number;
  bounds?: { width: number; height: number };
  style: OverlayStyle;
}) {
  const t = style.tooltip;
  // The box is never wider than the map.
  const cap =
    bounds.width > 0 ? Math.min(t.maxWidth, bounds.width) : t.maxWidth;
  const line = tipText(
    tip,
    cap - 2 * (t.paddingX + t.borderWidth),
    t.titleSize,
    t.titleWeight,
  );
  // An item panned out of the map takes its tooltip with it; the target stays, so the tooltip returns with the item.
  if (
    bounds.width > 0 &&
    (x < 0 || x > bounds.width || bottom < 0 || y > bounds.height)
  )
    return null;
  const edge = 2 * t.borderWidth;
  const place = placeTooltip(
    x,
    y,
    bottom,
    {
      width: Math.min(
        cap,
        textWidth(line, t.titleSize, t.titleWeight) + 2 * t.paddingX + edge,
      ),
      height: Math.ceil(t.titleSize * 1.5) + 2 * t.paddingY + edge,
    },
    bounds,
  );
  return (
    <div
      data-tooltip
      style={{
        position: 'absolute',
        left: place.x,
        top: place.y,
        transform: place.below
          ? `translate(-50%, ${TIP_GAP}px)`
          : `translate(-50%, calc(-100% - ${TIP_GAP}px))`,
        pointerEvents: 'none',
        maxWidth: cap,
        padding: `${t.paddingY}px ${t.paddingX}px`,
        background: t.background,
        border: `${t.borderWidth}px solid ${t.border}`,
        borderRadius: t.radius,
        boxShadow: t.shadow,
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
