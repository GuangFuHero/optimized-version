import { describe, expect, it } from "vitest";
import { decideStyleChange, sameStyle } from "./styleSync.ts";

const base = { active: "light", changed: "light", diskText: '{"a":2}', editorText: '{"a":1}', baseText: '{"a":1}' };

describe("decideStyleChange", () => {
  it("loads the file when the editor has no unsaved edits", () => {
    expect(decideStyleChange(base)).toBe("load");
  });
  it("asks first when the editor has unsaved edits", () => {
    expect(decideStyleChange({ ...base, editorText: '{"a":3}' })).toBe("banner");
  });
  it("ignores a file that matches the editor, even if indented differently", () => {
    expect(decideStyleChange({ ...base, diskText: '{\n  "a": 1\n}\n' })).toBe("ignore");
  });
  it("ignores the file this editor loaded or saved itself", () => {
    expect(decideStyleChange({ ...base, diskText: '{ "a": 1 }', editorText: '{"a":3}' })).toBe("ignore");
  });
  it("ignores another preset", () => {
    expect(decideStyleChange({ ...base, changed: "muted" })).toBe("ignore");
  });
});

describe("sameStyle", () => {
  it("compares text that is not JSON exactly", () => {
    expect(sameStyle("{oops", "{oops")).toBe(true);
    expect(sameStyle("{oops", "{oops ")).toBe(false);
  });
});
