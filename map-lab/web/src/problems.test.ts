import { describe, expect, it } from "vitest";
import { evaluate } from "./problems.ts";

const valid = JSON.stringify(
  {
    version: 8,
    sources: {},
    layers: [{ id: "bg", type: "background", paint: { "background-color": "#fff" } }],
  },
  null,
  2,
);

describe("evaluate", () => {
  it("accepts a valid style and returns it", () => {
    const result = evaluate(valid, null);
    expect(result.problems).toEqual([]);
    expect(result.style?.layers[0].id).toBe("bg");
  });

  it("reports bad JSON with its line and keeps the last valid style", () => {
    const previous = evaluate(valid, null).style;
    const broken = valid.replace('"sources": {},', '"sources": ,');
    const result = evaluate(broken, previous);
    expect(result.style).toBe(previous);
    expect(result.problems.length).toBeGreaterThan(0);
    expect(result.problems[0].line).toBe(3);
  });

  it("reports an unknown layer type on the line of the layer", () => {
    const previous = evaluate(valid, null).style;
    const result = evaluate(valid.replace('"background"', '"nonsense"'), previous);
    expect(result.style).toBe(previous);
    const typeLine = valid.split("\n").findIndex((l) => l.includes('"type"')) + 1;
    const problem = result.problems.find((p) => p.message.startsWith("layers.0.type"));
    expect(problem?.line).toBe(typeLine);
  });

  it("uses the new style once the text is fixed", () => {
    const previous = evaluate(valid, null).style;
    const broken = evaluate(valid.replace('"sources": {},', '"sources": ,'), previous);
    const fixed = evaluate(valid.replace('"bg"', '"other"'), broken.style);
    expect(fixed.style).not.toBe(previous);
    expect(fixed.style?.layers[0].id).toBe("other");
  });

  it("has no previous style to keep on the first invalid text", () => {
    expect(evaluate("[]", null)).toEqual({
      style: null,
      problems: [{ line: 1, message: "A style must be a JSON object" }],
    });
  });

  it("rejects comments, which JSON does not allow", () => {
    expect(evaluate("// hi\n" + valid, null).problems.length).toBeGreaterThan(0);
  });
});
