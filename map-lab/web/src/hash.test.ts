import { describe, expect, it } from "vitest";
import { formatHash, parseHash } from "./hash.ts";

describe("view hash", () => {
  const view = { zoom: 13.5, latitude: 23.98, longitude: 121.6, bearing: 30, pitch: 45 };

  it("round-trips", () => {
    expect(parseHash(formatHash(view))).toEqual(view);
  });

  it("formats as zoom/lat/lon/bearing/pitch", () => {
    expect(formatHash(view)).toBe("#13.50/23.98000/121.60000/30.0/45.0");
  });

  it.each(["", "#", "#13/23.98/121.6", "#a/b/c/d/e", "#1/2/3/4/5/6"])("rejects %j", (hash) => {
    expect(parseHash(hash)).toBeNull();
  });
});
