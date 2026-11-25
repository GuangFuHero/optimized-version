import { findNodeAtLocation, modify, parseTree } from "jsonc-parser";
import type { TextEdit } from "./layers.ts";

export const EXTRUSION_LAYER = "buildings-3d";

export const BUILDING_SOURCES = [
  { id: "buildings", label: "Overture" },
  { id: "gba-buildings", label: "GlobalBuildingAtlas" },
] as const;

function extrusionIndex(text: string): number {
  const layers = findNodeAtLocation(parseTree(text) ?? ({} as never), ["layers"]);
  return (layers?.children ?? []).findIndex(
    (layer) => findNodeAtLocation(layer, ["id"])?.value === EXTRUSION_LAYER,
  );
}

/** The `source` of the extrusion layer in the editor text; null when there is no such layer. */
export function readBuildingsSource(text: string): string | null {
  const index = extrusionIndex(text);
  if (index < 0) return null;
  const value = findNodeAtLocation(parseTree(text)!, ["layers", index, "source"])?.value;
  return typeof value === "string" ? value : null;
}

export function setBuildingsSource(text: string, source: string): TextEdit[] {
  const index = extrusionIndex(text);
  if (index < 0) return [];
  return modify(text, ["layers", index, "source"], source, {
    formattingOptions: { insertSpaces: true, tabSize: 2 },
  }).map((e) => ({ from: e.offset, to: e.offset + e.length, insert: e.content }));
}
