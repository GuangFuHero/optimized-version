import { describe, expect, it } from "vitest";
import { buildState, deviceLabel, layerVisibility, type Environment, type SidebarState } from "./liveState.ts";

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
      canvas: { width: 800, height: 600, devicePixelRatio: 2 },
      device: "desktop",
      dirty: true,
      clientId: "abc",
      sentAt: "2026-11-25T10:30:12.000Z",
    });
  });

  it("labels a narrow window a phone", () => {
    expect(buildState(sidebar, map, { ...env, windowWidth: 390 }).device).toBe("phone");
  });
});

describe("layerVisibility", () => {
  it("maps layer ids to visibility", () => {
    expect(
      layerVisibility([
        { index: 0, id: "a", visible: true },
        { index: 1, id: "b", visible: false },
      ]),
    ).toEqual({ a: true, b: false });
  });
});
