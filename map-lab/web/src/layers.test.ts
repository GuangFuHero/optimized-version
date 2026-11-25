import { describe, expect, it } from "vitest";
import { listLayers, setColor, setVisibility, type TextEdit } from "./layers.ts";

function apply(text: string, edits: TextEdit[]): string {
  return [...edits].sort((a, b) => b.from - a.from).reduce((t, e) => t.slice(0, e.from) + e.insert + t.slice(e.to), text);
}

const style = {
  version: 8,
  sources: {},
  layers: [
    { id: "bg", type: "background", paint: { "background-color": "#F2F2F2" } },
    { id: "water", type: "fill", paint: { "fill-color": "#eaf6f8" }, layout: { visibility: "none" } },
    { id: "roads", type: "line", paint: { "line-color": ["match", ["get", "kind"], "a", "#fff", "#000"] } },
    { id: "short", type: "fill", paint: { "fill-color": "#abc" } },
    { id: "translucent", type: "fill", paint: { "fill-color": "rgba(0, 0, 0, 0.5)" } },
    { id: "plain", type: "fill" },
  ],
};
const text = JSON.stringify(style, null, 2) + "\n";

describe("listLayers", () => {
  const rows = listLayers(style as never);

  it("offers a picker for a single literal hex color, normalised", () => {
    expect(rows[0]).toMatchObject({ id: "bg", colorProperty: "background-color", color: "#f2f2f2" });
    expect(rows[3].color).toBe("#aabbcc");
  });

  it("offers no picker for expressions, rgba() colors or missing colors", () => {
    for (const i of [2, 4, 5]) {
      expect(rows[i].color).toBeUndefined();
      expect(rows[i].colorProperty).toBeUndefined();
    }
  });

  it("reads visibility from the layout", () => {
    expect(rows.map((r) => r.visible)).toEqual([true, false, true, true, true, true]);
  });
});

describe("edits", () => {
  it("hides a layer by writing layout.visibility", () => {
    const next = JSON.parse(apply(text, setVisibility(text, 2, false)));
    expect(next.layers[2].layout).toEqual({ visibility: "none" });
    expect(next.layers[0]).toEqual(style.layers[0]);
  });

  it("shows a hidden layer again", () => {
    const next = JSON.parse(apply(text, setVisibility(text, 1, true)));
    expect(next.layers[1].layout.visibility).toBe("visible");
  });

  it("sets a color and changes nothing else", () => {
    const edited = apply(text, setColor(text, 1, "fill-color", "#ff00ff"));
    expect(edited).toBe(text.replace('"#eaf6f8"', '"#ff00ff"'));
  });

  it("keeps the rest of the text byte for byte when hiding a layer that has a layout", () => {
    const edited = apply(text, setVisibility(text, 1, true));
    expect(edited).toBe(text.replace('"none"', '"visible"'));
  });
});
