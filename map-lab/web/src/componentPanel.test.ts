import { describe, expect, it } from "vitest";
import { previewUrl } from "./ComponentPanel.tsx";
import { BUNDLED_STYLE } from "./overlays/index.ts";

describe("the panel's component preview", () => {
  it("is the icon, not a glow: a waiting ticket (which glows on the map) previews as its drop", () => {
    const svg = decodeURIComponent(previewUrl("teardrop-ticket-urgent", BUNDLED_STYLE)!);
    expect(svg).not.toContain("radialGradient");
    expect(svg).toContain(BUNDLED_STYLE.tokens.kind.ticket);
  });
});
