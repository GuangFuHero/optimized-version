export type StyleChange = "ignore" | "load" | "banner";

export interface StyleChangeInput {
  /** The preset open in the editor. */
  active: string | null;
  /** The preset whose file changed on disk. */
  changed: string;
  diskText: string;
  editorText: string;
  /** The text last loaded from or saved to disk. */
  baseText: string | null;
}

// Formatting differences (the server re-indents on save) do not make two styles differ.
export function sameStyle(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b));
  } catch {
    return false;
  }
}

/** What to do when a style file changes on disk: nothing, load it silently, or ask first. */
export function decideStyleChange({ active, changed, diskText, editorText, baseText }: StyleChangeInput): StyleChange {
  if (changed !== active) return "ignore";
  if (sameStyle(diskText, editorText)) return "ignore";
  if (baseText !== null && sameStyle(diskText, baseText)) return "ignore";
  return baseText === null || editorText === baseText ? "load" : "banner";
}
