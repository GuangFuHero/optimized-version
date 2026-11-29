import { describe, expect, it } from "vitest";
import { causeLine, describeRenderFailure, looksLikeCause } from "./renderFailure.ts";

describe("causeLine", () => {
  it("keeps the first line and drops luma.gl's styling", () => {
    const text = "luma.gl: %cERROR color: white; background: red; padding: 2px 6px; border-radius: 3px; Shader compilation error in fragment shader: 0:12: 'foo' : undeclared identifier\nin vec2 x;";
    expect(causeLine(text)).toBe("luma.gl: ERROR Shader compilation error in fragment shader: 0:12: 'foo' : undeclared identifier");
  });
  it("is null for an empty message and cuts a long one", () => {
    expect(causeLine("  \n")).toBeNull();
    expect(causeLine("x".repeat(500))).toHaveLength(200);
  });
});

describe("describeRenderFailure", () => {
  it("names a page crash and the first console error", () => {
    expect(describeRenderFailure(new Error("the page crashed"), "Shader compilation error")).toBe(
      "render failed: the page crashed (first console error: Shader compilation error)",
    );
  });
  it("names a map that never finished loading, with no console error", () => {
    expect(describeRenderFailure(new Error("page.waitForFunction: Timeout 60000ms exceeded."), null)).toBe(
      "render failed: the map did not finish loading",
    );
  });
  it("leaves other errors to show their stack", () => {
    expect(describeRenderFailure(new TypeError("x is not a function"), null)).toBeNull();
  });
});

describe("looksLikeCause", () => {
  it("accepts shader errors and not failed requests or parameter warnings", () => {
    expect(looksLikeCause("luma.gl: Shader compilation error")).toBe(true);
    expect(looksLikeCause("luma.gl: Illegal parameter depthTest")).toBe(false);
    expect(looksLikeCause("Failed to load resource: net::ERR_FAILED")).toBe(false);
  });
});
