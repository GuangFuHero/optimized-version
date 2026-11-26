const STYLING = /%c|color: white; background: red; padding: 2px 6px; border-radius: 3px;/g;

/** One line of a browser console error, without luma.gl's styling codes, or null if it says nothing. */
export function causeLine(text: string): string | null {
  const line = text.replace(STYLING, "").split("\n")[0].replace(/\s+/g, " ").trim();
  return line === "" ? null : line.slice(0, 200);
}

/** Whether a console error is likely the cause of a crash: a shader error, not a failed request or a parameter warning. */
export function looksLikeCause(line: string): boolean {
  return /WGSL|shader/i.test(line);
}

/**
 * The one-line report for a failure a render is expected to have (the page crashed, or the map never
 * finished loading), or null for any other error, which is a bug in the script and keeps its stack trace.
 */
export function describeRenderFailure(error: Error, backend: string, firstError: string | null): string | null {
  const what = /crashed/.test(error.message)
    ? `the page crashed on ${backend}`
    : /Timeout/.test(error.message)
      ? `the map did not finish loading on ${backend}`
      : null;
  if (!what) return null;
  return `render failed: ${what}${firstError ? ` (first console error: ${firstError})` : ""}`;
}
