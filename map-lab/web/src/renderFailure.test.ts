import { describe, expect, it } from "vitest";
import { causeLine, describeRenderFailure, looksLikeCause } from "./renderFailure.ts";

describe("causeLine", () => {
  it("keeps the first line and drops luma.gl's styling", () => {
    const text = "luma.gl: %cWebGPU color: white; background: red; padding: 2px 6px; border-radius: 3px; Error while parsing WGSL: :762:1 error: unexpected token\nin vec2 x;";
    expect(causeLine(text)).toBe("luma.gl: WebGPU Error while parsing WGSL: :762:1 error: unexpected token");
  });
  it("is null for an empty message and cuts a long one", () => {
    expect(causeLine("  \n")).toBeNull();
    expect(causeLine("x".repeat(500))).toHaveLength(200);
  });
});

describe("describeRenderFailure", () => {
  it("names a page crash, the backend and the first console error", () => {
    expect(describeRenderFailure(new Error("the page crashed"), "webgpu", "Error while parsing WGSL")).toBe(
      "render failed: the page crashed on webgpu (first console error: Error while parsing WGSL)",
    );
  });
  it("names a map that never finished loading, with no console error", () => {
    expect(describeRenderFailure(new Error("page.waitForFunction: Timeout 60000ms exceeded."), "auto", null)).toBe(
      "render failed: the map did not finish loading on auto",
    );
  });
  it("leaves other errors to show their stack", () => {
    expect(describeRenderFailure(new TypeError("x is not a function"), "webgl", null)).toBeNull();
  });
});

describe("looksLikeCause", () => {
  it("accepts shader errors and not failed requests or parameter warnings", () => {
    expect(looksLikeCause("luma.gl: WebGPU Error while parsing WGSL")).toBe(true);
    expect(looksLikeCause("luma.gl: Illegal parameter depthTest in WebGPU")).toBe(false);
    expect(looksLikeCause("Failed to load resource: net::ERR_FAILED")).toBe(false);
  });
});
