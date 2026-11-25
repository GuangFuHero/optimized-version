import { setBuildingsSource } from "./buildingsSource.ts";
import { setVisibility, type TextEdit } from "./layers.ts";

function applyEdits(text: string, edits: TextEdit[]): string {
  return [...edits].sort((a, b) => b.from - a.from).reduce((current, e) => current.slice(0, e.from) + e.insert + current.slice(e.to), text);
}

/** `text` with the buildings source switched and the layers shown or hidden, by the same edits the sidebar makes. */
export function adjustStyleText(
  text: string,
  options: { buildingSource?: string; toggles?: Record<string, boolean> },
): string {
  let result = text;
  if (options.buildingSource) result = applyEdits(result, setBuildingsSource(result, options.buildingSource));
  for (const [id, visible] of Object.entries(options.toggles ?? {})) {
    const index = (JSON.parse(result).layers as { id: string }[]).findIndex((layer) => layer.id === id);
    if (index < 0) throw new Error(`the style has no layer "${id}"`);
    result = applyEdits(result, setVisibility(result, index, visible));
  }
  return result;
}
