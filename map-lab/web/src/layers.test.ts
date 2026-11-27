import { describe, expect, it } from "vitest";
import { formatColor, listLayers, parseColor, setColor, setSaturation, setVisibility, type TextEdit } from "./layers.ts";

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
    { id: "ranked", type: "line", paint: { "line-color": ["match", ["get", "rank"], 0, "rgba(168, 145, 111, 0.35)", [1, 2], "#a8916f80", "rgba(168, 145, 111, 0.65)"] } },
    { id: "cased", type: "fill", paint: { "fill-color": ["case", ["==", ["get", "kind"], "wood"], "#e6f3d6", ["in", ["get", "kind"], ["literal", ["a", "b"]]], ["get", "x"], "#ffffff"] } },
    { id: "zoomy", type: "line", paint: { "line-color": ["interpolate", ["linear"], ["zoom"], 5, "#fff", 9, "#000"] } },
  ],
};
const text = JSON.stringify(style, null, 2) + "\n";

describe("listLayers", () => {
  const rows = listLayers(style as never);

  it("gives a literal hex, hex-with-alpha or rgba color one swatch, normalised", () => {
    expect(rows[0].swatches).toEqual([{ path: ["background-color"], label: "color", hex: "#f2f2f2", alpha: 1 }]);
    expect(rows[3].swatches[0]).toMatchObject({ hex: "#aabbcc", alpha: 1 });
    expect(rows[4].swatches[0]).toMatchObject({ path: ["fill-color"], hex: "#000000", alpha: 0.5 });
    expect(parseColor("#a8916f80")).toEqual({ hex: "#a8916f", alpha: 0.5 });
    expect(parseColor("#abc8")).toEqual({ hex: "#aabbcc", alpha: 0.53 });
  });

  it("gives a match expression one swatch per literal output, labelled by its key, and one for the fallback", () => {
    expect(rows[2].swatches.map((w) => [w.path, w.label, w.hex])).toEqual([
      [["line-color", 3], "a", "#ffffff"],
      [["line-color", 4], "other", "#000000"],
    ]);
    expect(rows[6].swatches.map((w) => [w.path, w.label, w.alpha])).toEqual([
      [["line-color", 3], "0", 0.35],
      [["line-color", 5], "1,2", 0.5],
      [["line-color", 6], "other", 0.65],
    ]);
  });

  it("gives a case expression one swatch per literal output, skipping outputs that are expressions", () => {
    expect(rows[7].swatches.map((w) => [w.path, w.label])).toEqual([
      [["fill-color", 2], "wood"],
      [["fill-color", 5], "other"],
    ]);
  });

  it("offers no swatch for other expressions, missing colors or colors it does not read", () => {
    expect(rows[5].swatches).toEqual([]);
    expect(rows[8].swatches).toEqual([]);
    expect(parseColor("red")).toBeNull();
  });

  it("reads visibility from the layout", () => {
    expect(rows.map((r) => r.visible)).toEqual([true, false, true, true, true, true, true, true, true]);
  });
});

describe("writing colors", () => {
  it("writes hex when opaque and rgba otherwise", () => {
    expect(formatColor("#a8916f", 1)).toBe("#a8916f");
    expect(formatColor("#a8916f", 0.35)).toBe("rgba(168, 145, 111, 0.35)");
  });

  it("changes only the one output of a match expression and leaves the rest of the text as it was", () => {
    const edited = apply(text, setColor(text, 6, ["line-color", 5], formatColor("#112233", 0.4)));
    expect(edited).toBe(text.replace('"#a8916f80"', '"rgba(17, 34, 51, 0.4)"'));
    const next = JSON.parse(edited);
    expect(next.layers[6].paint["line-color"]).toEqual(["match", ["get", "rank"], 0, "rgba(168, 145, 111, 0.35)", [1, 2], "rgba(17, 34, 51, 0.4)", "rgba(168, 145, 111, 0.65)"]);
    expect(listLayers(next).map((r) => r.id)).toEqual(listLayers(style as never).map((r) => r.id));
  });

  it("changes only the fallback of a case expression", () => {
    const edited = apply(text, setColor(text, 7, ["fill-color", 5], "#000000"));
    const expression = JSON.parse(edited).layers[7].paint["fill-color"];
    expect(expression.slice(0, 5)).toEqual(["case", ["==", ["get", "kind"], "wood"], "#e6f3d6", ["in", ["get", "kind"], ["literal", ["a", "b"]]], ["get", "x"]]);
    expect(expression[5]).toBe("#000000");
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
    const edited = apply(text, setColor(text, 1, ["fill-color"], "#ff00ff"));
    expect(edited).toBe(text.replace('"#eaf6f8"', '"#ff00ff"'));
  });

  it("keeps the rest of the text byte for byte when hiding a layer that has a layout", () => {
    const edited = apply(text, setVisibility(text, 1, true));
    expect(edited).toBe(text.replace('"none"', '"visible"'));
  });
});

describe("raster saturation", () => {
  const raster = { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#123456" } }, { id: "photo", type: "raster", source: "photo" }, { id: "tinted", type: "raster", source: "photo", paint: { "raster-saturation": -0.5 } }] };
  const rasterText = JSON.stringify(raster, null, 2);

  it("reads raster-saturation from raster layers only, missing as 0", () => {
    expect(listLayers(raster as never).map((row) => row.saturation)).toEqual([undefined, 0, -0.5]);
  });

  it("writes raster-saturation and changes nothing else", () => {
    const edited = apply(rasterText, setSaturation(rasterText, 2, -1));
    expect(edited).toBe(rasterText.replace("-0.5", "-1"));
    const added = JSON.parse(apply(rasterText, setSaturation(rasterText, 1, 0.5)));
    expect(added.layers[1].paint).toEqual({ "raster-saturation": 0.5 });
    expect({ ...added, layers: [added.layers[0], { id: "photo", type: "raster", source: "photo" }, added.layers[2]] }).toEqual(raster);
  });
});
