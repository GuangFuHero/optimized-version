import type { StyleSpecification } from "@maplibre/maplibre-gl-style-spec";
import { modify, type Edit } from "jsonc-parser";

export interface TextEdit {
  from: number;
  to: number;
  insert: string;
}

export interface LayerRow {
  index: number;
  id: string;
  visible: boolean;
  /** The paint property the color picker edits; absent when the layer has no single literal color. */
  colorProperty?: string;
  /** The literal color as `#rrggbb`. */
  color?: string;
}

const COLOR_PROPERTY: Record<string, string> = {
  background: "background-color",
  fill: "fill-color",
  line: "line-color",
  "fill-extrusion": "fill-extrusion-color",
  symbol: "text-color",
};

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

// Only an opaque hex string is a "single literal color": expressions and rgba() values have no one picker value.
function literalColor(value: unknown): string | undefined {
  if (typeof value !== "string" || !HEX.test(value)) return undefined;
  const hex = value.slice(1).toLowerCase();
  return "#" + (hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex);
}

export function listLayers(style: StyleSpecification): LayerRow[] {
  return style.layers.map((layer, index) => {
    const colorProperty = COLOR_PROPERTY[layer.type];
    const paint = (layer as { paint?: Record<string, unknown> }).paint;
    const color = colorProperty ? literalColor(paint?.[colorProperty]) : undefined;
    return {
      index,
      id: layer.id,
      visible: layer.layout?.visibility !== "none",
      ...(color ? { colorProperty, color } : {}),
    };
  });
}

function toTextEdits(edits: Edit[]): TextEdit[] {
  return edits.map((e) => ({ from: e.offset, to: e.offset + e.length, insert: e.content }));
}

const FORMAT = { formattingOptions: { insertSpaces: true, tabSize: 2 } };

export function setVisibility(text: string, index: number, visible: boolean): TextEdit[] {
  return toTextEdits(modify(text, ["layers", index, "layout", "visibility"], visible ? "visible" : "none", FORMAT));
}

export function setColor(text: string, index: number, property: string, color: string): TextEdit[] {
  return toTextEdits(modify(text, ["layers", index, "paint", property], color, FORMAT));
}
