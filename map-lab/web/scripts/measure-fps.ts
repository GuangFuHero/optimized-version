// Frame times while the view is rotated by dragging, with terrain off and on, for each hash.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { parseBackendOption } from "../src/gpu.ts";
import { frameStats } from "../src/frameStats.ts";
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
    exaggeration: { type: "string", default: "1" },
    // Only these runs: "off", "on" or both.
    terrain: { type: "string", multiple: true, default: ["off", "on"] },
  },
});
const backend = parseBackendOption(values.backend);
const styleText = values.style ? readFileSync(resolve(values.style), "utf8") : null;

const browser = await launchBrowser(values.gpu! || backend === "webgpu");
try {
  for (const hash of values.hash ?? []) {
    for (const terrain of values.terrain!.map((value) => value === "on")) {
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
      const label = `${hash} terrain ${terrain ? "on " : "off"}`;
      try {
        await page.goto(appUrl(values.url!, backend, hash));
        await waitForMap(page);
        if (terrain) await setTerrain(page, { on: true, exaggeration: Number(values.exaggeration) });
        await new Promise((done) => setTimeout(done, 2000));
        if (shaderErrors.length > 0) {
          console.log(`${label}: not supported on ${await backendInUse(page)}: ${shaderErrors[0]}`);
          continue;
        }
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
        const stats = frameStats(await page.evaluate(() => (globalThis as any).__frameTimes));
        console.log(
          `${label} (${await backendInUse(page)}): ${stats.frames} frames, ${stats.fps.toFixed(1)} fps, ` +
            `median ${stats.medianMs.toFixed(1)} ms, p95 ${stats.p95Ms.toFixed(1)} ms` +
            (shaderErrors.length > 0 ? `; shader errors: ${shaderErrors[0]}` : ""),
        );
      } catch (error) {
        console.log(`${label}: failed: ${(error as Error).message.split("\n")[0]}`);
      } finally {
        await page.close().catch(() => {});
      }
    }
  }
} finally {
  await browser.close();
}
