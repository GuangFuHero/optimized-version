import { describe, expect, it } from "vitest";
import { attributions } from "./attribution.ts";

const style = (layers: object[]) =>
  ({
    version: 8,
    sources: {
      a: { type: "vector", attribution: "A credit" },
      b: { type: "vector", attribution: "B credit" },
      c: { type: "vector" },
    },
    layers,
  }) as never;

describe("attributions", () => {
  it("lists the credit of each source a visible layer uses, once", () => {
    const layers = [
      { id: "1", type: "fill", source: "a" },
      { id: "2", type: "line", source: "a" },
      { id: "bg", type: "background" },
    ];
    expect(attributions(style(layers))).toEqual(["A credit"]);
  });

  it("leaves out sources only hidden layers or no layer uses", () => {
    const layers = [
      { id: "1", type: "fill", source: "a" },
      { id: "2", type: "fill", source: "b", layout: { visibility: "none" } },
    ];
    expect(attributions(style(layers))).toEqual(["A credit"]);
  });

  it("includes the sources the app uses itself, even when every layer of them is hidden", () => {
    const layers = [{ id: "1", type: "fill", source: "a", layout: { visibility: "none" } }];
    expect(attributions(style(layers), ["a"])).toEqual(["A credit"]);
  });

  it("follows the source a layer is switched to", () => {
    expect(attributions(style([{ id: "1", type: "fill", source: "b" }]))).toEqual(["B credit"]);
  });

  it("skips sources without an attribution and a missing style", () => {
    expect(attributions(style([{ id: "1", type: "fill", source: "c" }]))).toEqual([]);
    expect(attributions(null)).toEqual([]);
  });
});
