import { describe, expect, it } from "vitest";
import { buildState, deviceLabel, newClientId, layerVisibility, parseStateFile, type Environment, type SidebarState } from "./liveState.ts";

const sidebar: SidebarState = {
  style: "light",
  editorText: "{ broken",
  problems: [{ line: 1, message: "bad" }],
  buildingSource: "overture",
  layers: { water: true },
  dirty: true,
};
const env: Environment = {
  canvas: { width: 800, height: 600, devicePixelRatio: 2 },
  windowWidth: 1280,
  clientId: "abc",
  now: new Date("2026-11-25T10:30:12.000Z"),
};

describe("deviceLabel", () => {
  it("is phone up to the layout breakpoint and desktop above it", () => {
    expect(deviceLabel(390)).toBe("phone");
    expect(deviceLabel(700)).toBe("phone");
    expect(deviceLabel(701)).toBe("desktop");
  });
});

describe("buildState", () => {
  const map = {
    view: { zoom: 12, latitude: 24, longitude: 121, bearing: 5, pitch: 30, transitionDuration: 1000 } as never,
    backend: "webgpu",
    gpu: { requested: "auto", backend: "webgpu", fallback: null } as const,
    terrain: { on: true, exaggeration: 2 },
    sampleAreas: false,
    contours: true,
  };

  it("collects everything the supervisor needs, keeping invalid text", () => {
    expect(buildState(sidebar, map, env)).toEqual({
      view: { zoom: 12, latitude: 24, longitude: 121, bearing: 5, pitch: 30 },
      style: "light",
      editorText: "{ broken",
      problems: [{ line: 1, message: "bad" }],
      buildingSource: "overture",
      layers: { water: true },
      backend: "webgpu",
      gpu: { requested: "auto", backend: "webgpu", fallback: null },
      terrain: { on: true, exaggeration: 2 },
      sampleAreas: false,
      contours: true,
      canvas: { width: 800, height: 600, devicePixelRatio: 2 },
      device: "desktop",
      dirty: true,
      clientId: "abc",
      sentAt: "2026-11-25T10:30:12.000Z",
    });
  });

  it("shows a fallback to WebGL2 and why, next to the backend in use", () => {
    const gpu = { requested: "webgpu", backend: "webgl2", fallback: "WebGPU unavailable: not a secure context" } as const;
    const state = buildState(sidebar, { ...map, backend: "webgl2", gpu }, env);
    expect(state.backend).toBe("webgl2");
    expect(state.gpu).toEqual(gpu);
  });

  it("carries the contour switch", () => {
    expect(buildState(sidebar, { ...map, contours: false }, env).contours).toBe(false);
  });

  it("labels a narrow window a phone", () => {
    expect(buildState(sidebar, map, { ...env, windowWidth: 390 }).device).toBe("phone");
  });
});

describe("layerVisibility", () => {
  it("maps layer ids to visibility", () => {
    expect(
      layerVisibility([
        { index: 0, id: "a", visible: true, swatches: [] },
        { index: 1, id: "b", visible: false, swatches: [] },
      ]),
    ).toEqual({ a: true, b: false });
  });
});

describe("parseStateFile", () => {
  const state = buildState(sidebar, { view: { zoom: 1, latitude: 2, longitude: 3, bearing: 0, pitch: 0 }, backend: null, gpu: null, terrain: { on: false, exaggeration: 1 }, sampleAreas: true, contours: true }, env);

  it("reads a state file as it is", () => {
    expect(parseStateFile(state)).toEqual({ state, note: "" });
  });
  it("reads a snapshot record and returns its note", () => {
    expect(parseStateFile({ state, note: "look here", serverTime: "2026-11-25T10:30:12+00:00" })).toEqual({ state, note: "look here" });
  });
  it("rejects anything else", () => {
    expect(() => parseStateFile({ state: {} })).toThrow(/live state/);
    expect(() => parseStateFile([1])).toThrow(/live state/);
    expect(() => parseStateFile(null)).toThrow(/live state/);
  });
});

describe("newClientId", () => {
  it("needs only getRandomValues, which insecure pages have", () => {
    const random = { getRandomValues: <T extends ArrayBufferView>(array: T) => (new Uint8Array(array.buffer).fill(171), array) };
    expect(newClientId(random)).toBe("ab".repeat(16));
  });
  it("differs between calls", () => {
    expect(newClientId()).not.toBe(newClientId());
  });
});
