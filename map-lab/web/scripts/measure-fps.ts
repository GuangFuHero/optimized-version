// Frame times while the view is rotated by dragging, with terrain off and on, for each hash.
import type { Browser } from "playwright";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { parseBackendOption } from "../src/gpu.ts";
import { frameStats, summarizeRuns, type FrameStats } from "../src/frameStats.ts";
import { appUrl, backendInUse, launchBrowser, openPage, setTerrain, waitForMap } from "./browser.ts";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:15790/" },
    hash: { type: "string", multiple: true },
    gpu: { type: "boolean", default: false },
    // webgpu or webgl; without it the app chooses. webgpu needs the real GPU, so it implies --gpu.
    backend: { type: "string" },
    // A style file to draw instead of the saved "light".
    style: { type: "string" },
    seconds: { type: "string", default: "4" },
    // How many times each case is measured; the run with the median fps is reported, with the fps spread.
    runs: { type: "string", default: "1" },
    exaggeration: { type: "string", default: "1" },
    // Only these runs: "off", "on" or both.
    terrain: { type: "string", multiple: true, default: ["off", "on"] },
  },
});
const backend = parseBackendOption(values.backend);
const styleText = values.style ? readFileSync(resolve(values.style), "utf8") : null;

/** Opens the app, lets the map and its tiles finish loading, rotates the view by dragging and returns the frame times. */
async function measureOnce(browser: Browser, hash: string, terrain: boolean): Promise<FrameStats | string> {
  const page = await openPage(browser, { width: 1280, height: 800 });
  const shaderErrors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && /WGSL|Shader compilation/.test(m.text())) shaderErrors.push(m.text().split("\n")[0].replace(/%c|color: white; background: red; padding: 2px 6px; border-radius: 3px;/g, "").trim());
  });
  if (styleText) {
    await page.route(
      (url) => /^\/style\/[^/]+$/.test(url.pathname),
      (route) => (route.request().method() === "GET" ? route.fulfill({ body: styleText, contentType: "application/json" }) : route.continue()),
    );
  }
  try {
    await page.goto(appUrl(values.url!, backend, hash));
    await waitForMap(page);
    if (terrain) await setTerrain(page, { on: true, exaggeration: Number(values.exaggeration) });
    await new Promise((done) => setTimeout(done, 2000));
    await waitForMap(page);
    if (shaderErrors.length > 0) return `not supported on ${await backendInUse(page)}: ${shaderErrors[0]}`;
    await page.evaluate(() => {
      const g = globalThis as any;
      g.__frameTimes = [];
      const tick = (time: number) => {
        g.__frameTimes.push(time);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const box = (await page.locator(".map canvas").boundingBox())!;
    const startedAt = Date.now();
    await page.keyboard.down("Control");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    let direction = 1;
    while (Date.now() - startedAt < Number(values.seconds) * 1000) {
      await page.mouse.move(box.x + box.width / 2 + direction * 150, box.y + box.height / 2, { steps: 30 });
      direction = -direction;
    }
    await page.mouse.up();
    await page.keyboard.up("Control");
    return frameStats(await page.evaluate(() => (globalThis as any).__frameTimes));
  } catch (error) {
    return `failed: ${(error as Error).message.split("\n")[0]}`;
  } finally {
    await page.close().catch(() => {});
  }
}

const format = (stats: FrameStats) => `${stats.fps.toFixed(1)} fps, median ${stats.medianMs.toFixed(1)} ms, p95 ${stats.p95Ms.toFixed(1)} ms`;

const browser = await launchBrowser(values.gpu! || backend === "webgpu");
try {
  for (const hash of values.hash ?? []) {
    for (const terrain of values.terrain!.map((value) => value === "on")) {
      const label = `${hash} terrain ${terrain ? "on " : "off"}`;
      const results: FrameStats[] = [];
      for (let run = 0; run < Number(values.runs); run++) {
        const result = await measureOnce(browser, hash, terrain);
        if (typeof result === "string") {
          console.log(`${label}: ${result}`);
          break;
        }
        results.push(result);
        if (Number(values.runs) > 1) console.log(`${label} run ${run + 1}: ${format(result)}`);
      }
      if (results.length === Number(values.runs)) {
        const { median, minFps, maxFps } = summarizeRuns(results);
        console.log(`${label} (${backend ?? "auto"}): ${format(median)}${results.length > 1 ? `; fps ${minFps.toFixed(1)}–${maxFps.toFixed(1)} over ${results.length} runs` : ""}`);
      }
    }
  }
} finally {
  await browser.close();
}
