import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildStyle, PRESETS, type PresetName } from "./style.ts";

const dir = fileURLToPath(new URL("../../styles/", import.meta.url));
mkdirSync(dir, { recursive: true });
for (const name of Object.keys(PRESETS) as PresetName[]) {
  const file = `${dir}${name}.json`;
  writeFileSync(file, JSON.stringify(buildStyle(name), null, 2) + "\n");
  console.log(`wrote ${file}`);
}
