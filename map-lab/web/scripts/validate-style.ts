// Reads a style's text from stdin and prints {problems, warnings} as JSON, each with a 1-based line.
// Problems are what the editor shows as errors; warnings are properties tangram.gl does not draw.
import { readFileSync } from "node:fs";
import { evaluate, lineAt } from "../src/problems.ts";
import { supportHints } from "../src/support.ts";

const text = readFileSync(0, "utf8");
const { problems } = evaluate(text, null);
const warnings = problems.length > 0 ? [] : supportHints(text).map((hint) => ({ line: lineAt(text, hint.from), message: hint.message }));
console.log(JSON.stringify({ problems, warnings }));
