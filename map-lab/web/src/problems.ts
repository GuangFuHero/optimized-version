import { validateStyleMin, type StyleSpecification } from "@maplibre/maplibre-gl-style-spec";
import {
  findNodeAtLocation,
  parse,
  parseTree,
  printParseErrorCode,
  type JSONPath,
  type ParseError,
} from "jsonc-parser";

export interface Problem {
  /** 1-based line in the editor text. */
  line: number;
  message: string;
}

export interface Evaluation {
  /** The last style that passed validation; null until one has. */
  style: StyleSpecification | null;
  problems: Problem[];
}

export function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

// Validation errors read "layers[3].paint.fill-color: message"; turn the prefix into a JSON path.
function splitError(message: string): { path: JSONPath; text: string } {
  const match = /^([^\s:]+): (.*)$/s.exec(message);
  if (!match) return { path: [], text: message };
  const path: JSONPath = [];
  for (const [, key, index] of match[1].matchAll(/([^.[\]]+)|\[(\d+)\]/g)) {
    path.push(index === undefined ? key : Number(index));
  }
  return { path, text: match[2] };
}

/**
 * Parses and validates `text`. Valid text becomes the new style; otherwise `previous` is kept
 * and the problems say where the text is wrong.
 */
export function evaluate(text: string, previous: StyleSpecification | null): Evaluation {
  const parseErrors: ParseError[] = [];
  const value = parse(text, parseErrors, { disallowComments: true });
  if (parseErrors.length > 0) {
    return {
      style: previous,
      problems: parseErrors.map((e) => ({
        line: lineAt(text, e.offset),
        message: printParseErrorCode(e.error),
      })),
    };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { style: previous, problems: [{ line: 1, message: "A style must be a JSON object" }] };
  }

  const errors = validateStyleMin(value as StyleSpecification);
  if (errors.length === 0) return { style: value as StyleSpecification, problems: [] };

  const tree = parseTree(text);
  return {
    style: previous,
    problems: errors.map((error) => {
      const { path, text: message } = splitError(error.message);
      let node = tree && findNodeAtLocation(tree, path);
      for (let n = path.length - 1; !node && n > 0 && tree; n--) node = findNodeAtLocation(tree, path.slice(0, n));
      return { line: lineAt(text, node?.offset ?? 0), message: path.length ? `${path.join(".")}: ${message}` : message };
    }),
  };
}
