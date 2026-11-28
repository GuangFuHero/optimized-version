import type { Tip } from "./tooltip.ts";
import type { OverlayStyle } from "./style.ts";

/** The tooltip box at a point of the map (pixels from its top left), drawn just above the point; its look is `tooltip` in overlays/app.json. */
export function OverlayTooltip({ tip, x, y, style }: { tip: Tip; x: number; y: number; style: OverlayStyle }) {
  const t = style.tooltip;
  return (
    <div
      data-tooltip
      style={{
        position: "absolute",
        left: x,
        top: y,
        transform: "translate(-50%, calc(-100% - 6px))",
        pointerEvents: "none",
        minWidth: t.minWidth,
        maxWidth: t.maxWidth,
        padding: `${t.paddingY}px ${t.paddingX}px`,
        background: t.background,
        border: `${t.borderWidth}px solid ${t.border}`,
        borderRadius: t.radius,
        boxShadow: t.shadow,
        fontFamily: style.font.family,
        zIndex: 5,
      }}
    >
      <div style={{ fontSize: t.titleSize, fontWeight: t.titleWeight, color: t.titleColor }}>{tip.title}</div>
      {tip.lines.map((line, i) => (
        <div key={i} style={{ marginTop: i === 0 ? 2 : 0, fontSize: t.subtitleSize, color: t.subtitleColor }}>
          {line}
        </div>
      ))}
    </div>
  );
}
