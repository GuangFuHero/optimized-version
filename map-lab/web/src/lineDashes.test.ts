import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";
import { describe, expect, it } from "vitest";
import { withoutDashes } from "./lineDashes.ts";

const style = {
  version: 8,
  sources: {},
  layers: [
    { id: "bg", type: "background", paint: { "background-color": "#fff" } },
    { id: "solid", type: "line", source: "s", paint: { "line-color": "#000", "line-width": 2 } },
    { id: "dashed", type: "line", source: "s", paint: { "line-color": "#000", "line-dasharray": [3, 2] } },
    { id: "no-paint", type: "line", source: "s" },
  ],
} as unknown as StyleSpecification;

describe("withoutDashes", () => {
  const result = withoutDashes(style);

  it("removes line-dasharray and keeps the rest of the layer", () => {
    expect(result.layers.find((l) => l.id === "dashed")).toEqual({ id: "dashed", type: "line", source: "s", paint: { "line-color": "#000" } });
  });
  it("leaves other layers as they are", () => {
    for (const id of ["bg", "solid", "no-paint"]) {
      expect(result.layers.find((l) => l.id === id)).toBe(style.layers.find((l) => l.id === id));
    }
  });
  it("does not change the style it is given", () => {
    expect((style.layers[2] as { paint: object }).paint).toHaveProperty("line-dasharray");
  });
  it("returns the same object for the same style", () => {
    expect(withoutDashes(style)).toBe(result);
  });
});
