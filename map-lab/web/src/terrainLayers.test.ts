import { describe, expect, it } from "vitest";
import { terrainZRange, withTerrain } from "./terrainLayers.ts";

class FakeLayer {
  props: { id: string; extensions?: unknown[]; zRange?: unknown };
  constructor(props: { id: string; extensions?: unknown[]; zRange?: unknown }) {
    this.props = props;
  }
  clone(props: object) {
    return new FakeLayer({ ...this.props, ...props });
  }
}

describe("withTerrain", () => {
  const terrain = { name: "terrain" };
  const clip = { name: "clip" };

  it("adds the extension after each layer's own and sets the tile height range", () => {
    const [plain, clipped] = withTerrain(
      [new FakeLayer({ id: "a" }), new FakeLayer({ id: "b", extensions: [clip] })],
      terrain,
      [0, 4000],
    );
    expect(plain.props).toEqual({ id: "a", extensions: [terrain], zRange: [0, 4000] });
    expect(clipped.props.extensions).toEqual([clip, terrain]);
  });

  it("reaches layers in nested arrays and leaves the originals alone", () => {
    const original = new FakeLayer({ id: "a", extensions: [clip] });
    const [[inner]] = withTerrain([[original]], terrain, [0, 1]);
    expect(inner.props.extensions).toEqual([clip, terrain]);
    expect(original.props.extensions).toEqual([clip]);
  });

  it("gives a layer copied again the same extension list, so it does not look changed", () => {
    const own = [clip];
    const first = withTerrain(new FakeLayer({ id: "a", extensions: own }), terrain, [0, 1]);
    const second = withTerrain(new FakeLayer({ id: "a", extensions: own }), terrain, [0, 1]);
    expect(second.props.extensions).toBe(first.props.extensions);
  });

  it("passes null and a single layer through", () => {
    expect(withTerrain(null, terrain, [0, 1])).toBeNull();
    expect(withTerrain(new FakeLayer({ id: "a" }), terrain, [0, 1]).props.extensions).toEqual([terrain]);
  });
});

describe("terrainZRange", () => {
  it("grows with the exaggeration", () => {
    expect(terrainZRange(1)).toEqual([0, 3952]);
    expect(terrainZRange(2)).toEqual([0, 7904]);
  });
});
