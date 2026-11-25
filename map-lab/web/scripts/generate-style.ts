import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildStyle } from "./style.ts";

const out = fileURLToPath(new URL("../../styles/light.json", import.meta.url));
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(buildStyle(), null, 2) + "\n");
console.log(`wrote ${out}`);
