import { findNodeAtLocation, parseTree, type Node } from "jsonc-parser";
import table from "./tangram-support.json" with { type: "json" };

export type Support = "supported" | "partial" | "not-supported" | "unlisted";
export type Section = "layerTypes" | "paint" | "layout";

export interface Hint {
  from: number;
  to: number;
  message: string;
}

/** What tangram.gl's support table says about a layer type or property; what it does not list is unsupported. */
export function lookup(section: Section, name: string): Support {
  const status = (table[section] as Record<string, string>)[name];
  return (status as Support | undefined) ?? "unlisted";
}

function hintFor(section: Section, name: string, from: number, to: number): Hint | null {
  const status = lookup(section, name);
  if (status !== "not-supported" && status !== "unlisted") return null;
  const what = section === "layerTypes" ? `layer type "${name}"` : `"${name}"`;
  const effect = section === "layerTypes" ? "such layers are skipped" : "it is ignored";
  const reason = status === "unlisted" ? "is not in tangram.gl's support table" : "is not supported by tangram.gl";
  return { from, to, message: `${what} ${reason}; ${effect}` };
}

/** Warnings for the layer types and paint/layout properties of `text` that tangram.gl does not support. */
export function supportHints(text: string): Hint[] {
  const tree = parseTree(text);
  const layers = tree && findNodeAtLocation(tree, ["layers"]);
  const hints: Hint[] = [];
  for (const layer of layers?.type === "array" ? (layers.children ?? []) : []) {
    const type = findNodeAtLocation(layer, ["type"]);
    const typeHint =
      type?.type === "string" ? hintFor("layerTypes", type.value, type.offset, type.offset + type.length) : null;
    if (typeHint) hints.push(typeHint);
    for (const section of ["paint", "layout"] as const) {
      const properties: Node | undefined = findNodeAtLocation(layer, [section]);
      for (const property of properties?.type === "object" ? (properties.children ?? []) : []) {
        const key = property.children?.[0];
        if (key?.type !== "string") continue;
        const hint = hintFor(section, key.value, key.offset, key.offset + key.length);
        if (hint) hints.push(hint);
      }
    }
  }
  return hints;
}
