import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

const { values } = parseArgs({
  options: {
    hash: { type: "string", default: "13/23.98/121.60/0/0" },
    out: { type: "string", default: "../docs/screenshots/shot.png" },
    url: { type: "string", default: "http://localhost:15790/" },
  },
});

const out = resolve(values.out!);
mkdirSync(dirname(out), { recursive: true });

// Headless Chromium has no WebGPU, so deck.gl falls back to WebGL; SwiftShader gives it a software GL.
const browser = await chromium.launch({
  args: ["--use-angle=swiftshader", "--use-gl=angle", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (message) => {
    if (message.type() === "error") console.error(`[browser] ${message.text()}`);
  });
  await page.goto(`${values.url}#${values.hash!.replace(/^#/, "")}`);
  await page.waitForFunction(() => document.documentElement.dataset.mapLoaded === "true", undefined, {
    timeout: 60_000,
  });
  await page.screenshot({ path: out });
  console.log(`saved ${out}`);
} finally {
  await browser.close();
}
