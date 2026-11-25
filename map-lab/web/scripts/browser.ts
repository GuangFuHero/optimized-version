import { chromium, type Browser, type Page } from "playwright";

/**
 * deck.gl only registers its WebGL 2 adapter, so the app draws with WebGL 2: SwiftShader gives it a software GL,
 * and `gpu` uses the Mac's GPU (Chromium's new headless mode through ANGLE/Metal) instead.
 */
export function launchBrowser(gpu: boolean): Promise<Browser> {
  return chromium.launch(
    gpu
      ? { channel: "chromium", args: ["--use-angle=metal", "--ignore-gpu-blocklist"] }
      : { args: ["--use-angle=swiftshader", "--use-gl=angle", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] },
  );
}

/**
 * A page that logs every change of the app's `data-map-loaded` flag (in `__mapLoadedLog`), prints the
 * browser's errors, and cannot reach /live/*: a headless run must not overwrite a person's live state
 * or receive their view changes.
 */
export async function openPage(
  browser: Browser,
  size: { width: number; height: number; deviceScaleFactor?: number },
): Promise<Page> {
  const page = await browser.newPage({
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: size.deviceScaleFactor,
  });
  await page.route((url) => url.pathname.startsWith("/live/"), (route) => route.abort());
  await page.addInitScript(() => {
    const log: { value: string; time: number }[] = [];
    (globalThis as any).__mapLoadedLog = log;
    new MutationObserver(() => {
      log.push({ value: document.documentElement.dataset.mapLoaded ?? "", time: performance.now() });
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-map-loaded"] });
  });
  page.on("console", (message) => {
    if (message.type() === "error" && !new URL(message.location().url || "about:blank").pathname.startsWith("/live/")) {
      console.error(`[browser] ${message.text()}`);
    }
  });
  return page;
}

export function waitForMap(page: Page): Promise<unknown> {
  return page.waitForFunction(() => document.documentElement.dataset.mapLoaded === "true", undefined, {
    timeout: 60_000,
  });
}

export function glRenderer(page: Page): Promise<string> {
  return page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2")!;
    return gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")!.UNMASKED_RENDERER_WEBGL);
  });
}

/** Turns terrain on or off through the sidebar's checkbox and slider, then waits for the map to draw again. */
export async function setTerrain(page: Page, terrain: { on: boolean; exaggeration: number }): Promise<void> {
  const checkbox = page.getByLabel("3D terrain");
  if ((await checkbox.isChecked()) === terrain.on && !terrain.on) return;
  await page.evaluate(() => ((globalThis as any).__editedAt = performance.now()));
  await checkbox.setChecked(terrain.on);
  if (terrain.on) await page.locator('.terrain-controls input[type="range"]').fill(String(terrain.exaggeration));
  await page.waitForFunction(
    () => {
      const g = globalThis as any;
      return g.__mapLoadedLog.some((e: any) => e.value === "true" && e.time > g.__editedAt);
    },
    undefined,
    { timeout: 240_000 },
  );
}
