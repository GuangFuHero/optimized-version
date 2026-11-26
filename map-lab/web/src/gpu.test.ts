import { describe, expect, it } from "vitest";
import {
  parseBackendOption,
  parseGpuChoice,
  planAfterDeviceFailure,
  planGpu,
  probeWebGpu,
  reportGpu,
  searchWithChoice,
} from "./gpu.ts";

describe("parseGpuChoice", () => {
  it("reads the gpu parameter and defaults to auto", () => {
    expect(parseGpuChoice("?gpu=webgpu")).toBe("webgpu");
    expect(parseGpuChoice("?x=1&gpu=webgl")).toBe("webgl");
    expect(parseGpuChoice("")).toBe("auto");
    expect(parseGpuChoice("?gpu=auto")).toBe("auto");
    expect(parseGpuChoice("?gpu=vulkan")).toBe("auto");
  });
});

describe("searchWithChoice", () => {
  it("sets the parameter and keeps the others", () => {
    expect(searchWithChoice("", "webgpu")).toBe("?gpu=webgpu");
    expect(searchWithChoice("?a=1&gpu=webgl", "webgpu")).toBe("?a=1&gpu=webgpu");
  });
  it("drops the parameter for auto", () => {
    expect(searchWithChoice("?gpu=webgl", "auto")).toBe("");
    expect(searchWithChoice("?a=1&gpu=webgl", "auto")).toBe("?a=1");
  });
});

describe("probeWebGpu", () => {
  const adapter = { requestAdapter: async () => ({}) };

  it("is available with an adapter", async () => {
    expect(await probeWebGpu({ gpu: adapter }, true)).toEqual({ available: true });
  });
  it("names an insecure page as the reason when navigator.gpu is missing", async () => {
    expect(await probeWebGpu({}, false)).toEqual({ available: false, reason: "not a secure context" });
  });
  it("says the browser lacks WebGPU when the page is secure", async () => {
    expect(await probeWebGpu({}, true)).toEqual({ available: false, reason: "this browser has no WebGPU" });
  });
  it("reports a missing adapter and a failing request", async () => {
    expect(await probeWebGpu({ gpu: { requestAdapter: async () => null } }, true)).toEqual({
      available: false,
      reason: "no GPU adapter",
    });
    const failing = { gpu: { requestAdapter: async () => Promise.reject(new Error("blocked\nmore")) } };
    expect(await probeWebGpu(failing, true)).toEqual({ available: false, reason: "the adapter request failed: blocked" });
  });
});

describe("planGpu", () => {
  const yes = { available: true } as const;
  const no = { available: false, reason: "not a secure context" } as const;

  it("uses WebGPU for auto (when auto is allowed to) and for webgpu when it is available", () => {
    expect(planGpu("auto", yes, true)).toEqual({ requested: "auto", type: "webgpu", fallback: null });
    expect(planGpu("webgpu", yes, true)).toEqual({ requested: "webgpu", type: "webgpu", fallback: null });
    expect(planGpu("webgpu", yes, false)).toEqual({ requested: "webgpu", type: "webgpu", fallback: null });
  });
  it("keeps auto on WebGL2 while auto may not use WebGPU, and says so", () => {
    expect(planGpu("auto", yes, false)).toEqual({
      requested: "auto",
      type: "webgl",
      fallback: "auto uses WebGL2 for now; choose WebGPU to try it",
    });
  });
  it("falls back to WebGL2 with the reason when it is not", () => {
    for (const requested of ["auto", "webgpu"] as const) {
      expect(planGpu(requested, no, true)).toEqual({
        requested,
        type: "webgl",
        fallback: "WebGPU unavailable: not a secure context",
      });
    }
  });
  it("uses WebGL2 when asked, whatever the browser offers", () => {
    expect(planGpu("webgl", yes)).toEqual({ requested: "webgl", type: "webgl", fallback: null });
    expect(planGpu("webgl", no).fallback).toBeNull();
  });
});

describe("device creation failure", () => {
  it("moves a WebGPU plan to WebGL2 and keeps the first line of the error", () => {
    const plan = planAfterDeviceFailure({ requested: "webgpu", type: "webgpu", fallback: null }, new Error("lost\nstack"));
    expect(plan).toEqual({ requested: "webgpu", type: "webgl", fallback: "WebGPU device creation failed: lost" });
  });
});

describe("reportGpu", () => {
  it("takes the backend from the device, not from the choice", () => {
    const plan = { requested: "webgpu", type: "webgpu", fallback: null } as const;
    expect(reportGpu(plan, "webgpu")).toEqual({ requested: "webgpu", backend: "webgpu", fallback: null });
    expect(reportGpu(plan, "webgl")).toEqual({ requested: "webgpu", backend: "webgl2", fallback: null });
  });
  it("carries the fallback reason with a WebGL2 device only", () => {
    const plan = { requested: "auto", type: "webgl", fallback: "WebGPU unavailable: no GPU adapter" } as const;
    expect(reportGpu(plan, "webgl")).toEqual({ requested: "auto", backend: "webgl2", fallback: "WebGPU unavailable: no GPU adapter" });
  });
});

describe("parseBackendOption", () => {
  it("accepts webgpu and webgl and leaves an absent option to the app", () => {
    expect(parseBackendOption("webgpu")).toBe("webgpu");
    expect(parseBackendOption("webgl")).toBe("webgl");
    expect(parseBackendOption(undefined)).toBeUndefined();
  });
  it("rejects anything else, including auto and the display names", () => {
    for (const value of ["auto", "webgl2", "WebGPU", ""]) expect(() => parseBackendOption(value)).toThrow(/--backend/);
  });
});
