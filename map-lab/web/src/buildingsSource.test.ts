import { describe, expect, it } from "vitest";
import { readBuildingsSource, setBuildingsSource } from "./buildingsSource.ts";
import type { TextEdit } from "./layers.ts";

function apply(text: string, edits: TextEdit[]): string {
  return [...edits].sort((a, b) => b.from - a.from).reduce((t, e) => t.slice(0, e.from) + e.insert + t.slice(e.to), text);
}

const style = {
  version: 8,
  sources: {},
  layers: [
    { id: "other", type: "fill", source: "buildings" },
    { id: "buildings-3d", type: "fill-extrusion", source: "buildings", paint: {} },
  ],
};
const text = JSON.stringify(style, null, 2) + "\n";

const withSource = (source: string) =>
  JSON.stringify({ ...style, layers: [style.layers[0], { ...style.layers[1], source }] }, null, 2) + "\n";

describe("buildings source switch", () => {
  it("reads the source of the extrusion layer, not of other layers", () => {
    expect(readBuildingsSource(text)).toBe("buildings");
    expect(readBuildingsSource(withSource("gba-buildings"))).toBe("gba-buildings");
  });

  it("rewrites only that layer's source and leaves the rest of the text alone", () => {
    const edited = apply(text, setBuildingsSource(text, "gba-buildings"));
    expect(edited).toBe(withSource("gba-buildings"));
    expect(JSON.parse(edited).layers[0].source).toBe("buildings");
  });

  it("follows a hand edit", () => {
    expect(readBuildingsSource(withSource("custom"))).toBe("custom");
  });

  it("does nothing when there is no extrusion layer or the text is not JSON", () => {
    const without = JSON.stringify({ layers: [{ id: "x" }] });
    expect(readBuildingsSource(without)).toBeNull();
    expect(setBuildingsSource(without, "gba-buildings")).toEqual([]);
    expect(readBuildingsSource("{ nope")).toBeNull();
  });
});
