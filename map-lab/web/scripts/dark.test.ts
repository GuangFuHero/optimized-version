import { describe, expect, it } from "vitest";
import { parseColor } from "../src/layers.ts";
import { contrast, deltaE, hexToOklab, oklabToHex, simulate } from "./color.ts";
import { distances, labelPairs } from "./colorReport.ts";
import { darkColor, darkHex } from "./dark.ts";
import { buildStyle } from "./style.ts";

describe("darkHex, the conversion rule", () => {
  it("turns white ground into the darkest grey and black text into the lightest", () => {
    expect(darkHex("#ffffff")).toBe("#121212");
    expect(darkHex("#000000")).toBe("#eeeeee");
  });
  it("keeps the hue and caps the chroma", () => {
    expect(darkHex("#eaf6f8")).toBe("#222c2d");
    expect(darkHex("#6195a0")).toBe("#568994");
    const [, a, b] = hexToOklab(darkHex("#ff0000"));
    expect(Math.hypot(a, b)).toBeLessThanOrEqual(0.0901);
  });
  it("flips light-to-dark so that order of lightness is reversed", () => {
    const L = (hex: string) => hexToOklab(darkHex(hex))[0];
    expect(L("#ffffff")).toBeLessThan(L("#f2f2f2"));
    expect(L("#f2f2f2")).toBeLessThan(L("#cccccc"));
    expect(L("#cccccc")).toBeLessThan(L("#4e4e4e"));
  });
  it("keeps alpha, and leaves strings that are not colors as they are", () => {
    expect(darkColor("rgba(168, 145, 111, 0.35)")).toBe("rgba(140, 118, 84, 0.35)");
    expect(darkColor("rgb(255, 255, 255)")).toBe("#121212");
    expect(darkColor("kind")).toBe("kind");
  });
});

describe("the dark style", () => {
  const light = buildStyle("light");
  const dark = buildStyle("dark");

  it("has light's layers in light's order, with the same filters, zooms, layout and sources", () => {
    expect(dark.layers.map((l: any) => l.id)).toEqual(light.layers.map((l: any) => l.id));
    for (const [i, layer] of (dark.layers as any[]).entries()) {
      const { paint: _p, ...rest } = layer;
      const { paint: _q, ...base } = (light.layers as any[])[i];
      expect(rest).toEqual(base);
    }
    expect(dark.sources).toEqual(light.sources);
    expect(dark.sprite).toBe("/assets/sprites/v4/dark");
  });

  it("has a dark halo around every text color", () => {
    for (const layer of dark.layers as any[]) {
      if (layer.paint?.["text-halo-color"] === undefined) continue;
      const halo = parseColor(layer.paint["text-halo-color"]);
      expect(halo && hexToOklab(halo.hex)[0]).toBeLessThan(0.5);
    }
  });

  it("is dark: the ground is darker than any text", () => {
    expect(contrast((dark.layers as any[]).find((l) => l.id === "earth").paint["fill-color"], "#ffffff")).toBeGreaterThan(10);
  });
});

describe("readability", () => {
  it("has label text at least as readable on dark as on light, against its halo and against the ground", () => {
    const light = labelPairs("light");
    const dark = labelPairs("dark");
    for (const [i, row] of dark.entries()) {
      expect(row.vsGround, row.id).toBeGreaterThanOrEqual(light[i].vsGround);
      if (row.vsHalo !== null) expect(row.vsHalo, row.id).toBeGreaterThanOrEqual(light[i].vsHalo!);
    }
  });

  it("keeps the pairs a reader tells apart further apart than 0.02 (OKLab) on dark, normally and for protan, deutan and tritan vision, as far as light does", () => {
    const light = distances("light");
    for (const [i, row] of distances("dark").entries()) {
      for (const key of ["normal", "protan", "deutan", "tritan"] as const) {
        expect(row[key], `${row.pair} ${key}`).toBeGreaterThanOrEqual(Math.min(0.02, light[i][key]));
      }
    }
  });
});

describe("color blindness simulation and OKLab", () => {
  it("leaves greys alone and changes a red for protan vision", () => {
    expect(simulate("#808080", "protan")).toBe("#808080");
    expect(simulate("#ff0000", "protan")).not.toBe("#ff0000");
  });
  it("round-trips a color through OKLab and measures distances", () => {
    expect(oklabToHex(hexToOklab("#6195a0"))).toBe("#6195a0");
    expect(deltaE(hexToOklab("#000000"), hexToOklab("#ffffff"))).toBeCloseTo(1, 2);
  });
});
