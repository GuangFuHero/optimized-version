import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";

const { values } = parseArgs({
  options: {
    hash: { type: "string", default: "13/23.98/121.60/0/0" },
    out: { type: "string", default: "../docs/screenshots/shot.png" },
    url: { type: "string", default: "http://localhost:15790/" },
    // "old=>new": replaces text in the sidebar's editor through its search panel (as a person would), then waits for the map.
    replace: { type: "string", multiple: true },
    // A preset from the sidebar's dropdown, chosen before any --replace.
    preset: { type: "string" },
    width: { type: "string", default: "1280" },
    height: { type: "string", default: "800" },
    // The label of a sidebar radio button to choose (e.g. "GlobalBuildingAtlas"), after the edits.
    radio: { type: "string" },
    // Use the Mac's GPU (Chromium's new headless mode through ANGLE/Metal) instead of software WebGL.
    gpu: { type: "boolean", default: false },
  },
});

const out = resolve(values.out!);
mkdirSync(dirname(out), { recursive: true });

// Headless Chromium has no WebGPU, so deck.gl falls back to WebGL; SwiftShader gives it a software GL.
const browser = await chromium.launch(
  values.gpu
    ? { channel: "chromium", args: ["--use-angle=metal", "--ignore-gpu-blocklist"] }
    : { args: ["--use-angle=swiftshader", "--use-gl=angle", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] },
);
try {
  const page = await browser.newPage({ viewport: { width: Number(values.width), height: Number(values.height) } });
  await page.addInitScript(() => {
    const log: { value: string; time: number }[] = [];
    (globalThis as any).__mapLoadedLog = log;
    new MutationObserver(() => {
      log.push({ value: document.documentElement.dataset.mapLoaded ?? "", time: performance.now() });
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-map-loaded"] });
  });
  page.on("console", (message) => {
    if (message.type() === "error") console.error(`[browser] ${message.text()}`);
  });
  await page.goto(`${values.url}#${values.hash!.replace(/^#/, "")}`);
  await page.waitForFunction(() => document.documentElement.dataset.mapLoaded === "true", undefined, {
    timeout: 60_000,
  });

  // Waits for the map to load again after an edit and prints how long that took.
  async function reportReload(what: string) {
    const reloaded = await page
      .waitForFunction(
        () => {
          const g = globalThis as any;
          return g.__mapLoadedLog.some((e: any) => e.value === "true" && e.time > g.__editedAt);
        },
        undefined,
        { timeout: 6_000 },
      )
      .then(() => true, () => false);
    if (reloaded) {
      const ms = await page.evaluate(() => {
        const g = globalThis as any;
        return g.__mapLoadedLog.find((e: any) => e.value === "true" && e.time > g.__editedAt).time - g.__editedAt;
      });
      console.log(`${what}: mapLoaded again after ${Math.round(ms)} ms`);
    } else {
      console.log(`${what}: the map did not reload within 6 s`);
  }
  }

  console.log(
    "GL renderer:",
    await page.evaluate(() => {
      const gl = document.createElement("canvas").getContext("webgl2")!;
      return gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")!.UNMASKED_RENDERER_WEBGL);
    }),
  );

  if (values.preset) {
    await page.evaluate(() => ((globalThis as any).__editedAt = performance.now()));
    await page.selectOption("select", values.preset);
    await page.waitForFunction(
      () => {
        const g = globalThis as any;
        return g.__mapLoadedLog.some((e: any) => e.value === "true" && e.time > g.__editedAt);
      },
      undefined,
      { timeout: 60_000 },
    );
  }

  for (const spec of values.replace ?? []) {
    const [from, to] = spec.split("=>");
    await page.locator(".cm-content").click();
    await page.keyboard.press("ControlOrMeta+f");
    // CodeMirror reads a search field on "change", which fill() does not fire.
    for (const [name, value] of [["search", from], ["replace", to]]) {
      const field = page.locator(`.cm-search input[name="${name}"]`);
      await field.fill(value);
      await field.dispatchEvent("change");
    }
    await page.evaluate(() => {
      (globalThis as any).__editedAt = performance.now();
      document.querySelector<HTMLElement>('.cm-search button[name="replaceAll"]')!.click();
    });
    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+Home");
    await reportReload(JSON.stringify(spec));
  }
  if (values.radio) {
    await page.evaluate(() => ((globalThis as any).__editedAt = performance.now()));
    await page.getByLabel(values.radio).check();
    await reportReload(`radio ${JSON.stringify(values.radio)}`);
  }
  await page.screenshot({ path: out });
  console.log(`saved ${out}`);
} finally {
  await browser.close();
}
