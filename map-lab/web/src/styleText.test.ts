import { describe, expect, it } from "vitest";
import { adjustStyleText } from "./styleText.ts";

const text = JSON.stringify(
  {
    version: 8,
    layers: [
      { id: "water", type: "fill", source: "protomaps" },
      { id: "buildings-3d", type: "fill-extrusion", source: "buildings" },
    ],
  },
  null,
  2,
);

describe("adjustStyleText", () => {
  it("hides and shows layers", () => {
    const hidden = JSON.parse(adjustStyleText(text, { toggles: { water: false } }));
    expect(hidden.layers[0].layout.visibility).toBe("none");
    const shown = JSON.parse(adjustStyleText(JSON.stringify(hidden), { toggles: { water: true } }));
    expect(shown.layers[0].layout.visibility).toBe("visible");
  });

  it("switches the buildings source", () => {
    const style = JSON.parse(adjustStyleText(text, { buildingSource: "gba-buildings" }));
    expect(style.layers[1].source).toBe("gba-buildings");
  });

  it("applies several toggles and leaves the rest alone", () => {
    const style = JSON.parse(adjustStyleText(text, { toggles: { water: false, "buildings-3d": false } }));
    expect(style.layers.map((l: any) => l.layout.visibility)).toEqual(["none", "none"]);
    expect(style.version).toBe(8);
  });

  it("refuses an unknown layer", () => {
    expect(() => adjustStyleText(text, { toggles: { nope: true } })).toThrow(/no layer "nope"/);
  });
});
