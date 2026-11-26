import { describe, expect, it } from "vitest";
import { formatReadout, resetNorth, toggle3D } from "./view.ts";

const flat = { zoom: 15.2, latitude: 23.976, longitude: 121.607, bearing: 20, pitch: 0 };

describe("3D toggle", () => {
  it("tilts a flat map to 60° and keeps the rest of the view", () => {
    expect(toggle3D(flat)).toEqual({ ...flat, pitch: 60 });
  });

  it("flattens a tilted map, whatever its pitch", () => {
    expect(toggle3D({ ...flat, pitch: 60 }).pitch).toBe(0);
    expect(toggle3D({ ...flat, pitch: 12.5 }).pitch).toBe(0);
  });
});

describe("reset north", () => {
  it("sets the bearing to 0 and keeps the pitch", () => {
    expect(resetNorth({ ...flat, bearing: -135, pitch: 45 })).toEqual({ ...flat, bearing: 0, pitch: 45 });
  });
});

describe("readout", () => {
  it("shows zoom, pitch, bearing and the backend in use", () => {
    const gpu = { requested: "auto", backend: "webgl2", fallback: null } as const;
    expect(formatReadout({ ...flat, pitch: 55.4 }, gpu)).toBe("zoom 15.2 · pitch 55° · bearing 20° · webgl2");
  });

  it("adds why the backend is not the one asked for", () => {
    const gpu = { requested: "webgpu", backend: "webgl2", fallback: "WebGPU unavailable: not a secure context" } as const;
    expect(formatReadout(flat, gpu)).toBe("zoom 15.2 · pitch 0° · bearing 20° · webgl2 (WebGPU unavailable: not a secure context)");
  });

  it("omits the backend until the device exists", () => {
    expect(formatReadout(flat, null)).toBe("zoom 15.2 · pitch 0° · bearing 20°");
  });
});
