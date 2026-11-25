import { describe, expect, it } from "vitest";
import { lookup, supportHints } from "./support.ts";

describe("lookup", () => {
  it("knows supported, partial and not-supported properties", () => {
    expect(lookup("paint", "fill-color")).toBe("supported");
    expect(lookup("paint", "line-dasharray")).toBe("partial");
    expect(lookup("paint", "fill-extrusion-pattern")).toBe("not-supported");
  });

  it("treats what the table does not list as unlisted", () => {
    expect(lookup("layout", "fill-sort-key")).toBe("unlisted");
    expect(lookup("layerTypes", "sky")).toBe("unlisted");
  });
});

describe("supportHints", () => {
  const text = JSON.stringify(
    {
      layers: [
        { id: "a", type: "fill", paint: { "fill-color": "#fff", "fill-pattern": "x" }, layout: { "fill-sort-key": 1 } },
        { id: "b", type: "sky" },
      ],
    },
    null,
    2,
  );

  it("marks only unsupported and unlisted names, at their text range", () => {
    const hints = supportHints(text);
    expect(hints.map((h) => text.slice(h.from, h.to))).toEqual(['"fill-sort-key"', '"sky"']);
  });

  it("explains why", () => {
    const [sortKey, sky] = supportHints(text);
    expect(sortKey.message).toContain("not in tangram.gl's support table");
    expect(sky.message).toContain("such layers are skipped");
  });

  it("gives hints for not-supported properties", () => {
    const [hint] = supportHints('{"layers":[{"type":"fill-extrusion","paint":{"fill-extrusion-pattern":"p"}}]}');
    expect(hint.message).toContain("is not supported by tangram.gl");
  });

  it("copes with text that is not a style", () => {
    expect(supportHints("{ not json")).toEqual([]);
    expect(supportHints("[]")).toEqual([]);
  });
});
