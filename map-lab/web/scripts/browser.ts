import { chromium, type Browser, type Page } from "playwright";
import { searchWithChoice, type GpuChoice } from "../src/gpu.ts";

/**
 * SwiftShader gives the app a software WebGL 2, and `gpu` uses the Mac's GPU (Chromium's new headless mode
 * through ANGLE/Metal) instead. Only the GPU launch has a WebGPU adapter, and it needs no extra flag.
 */
export function launchBrowser(gpu: boolean): Promise<Browser> {
  return chromium.launch(
    gpu
      ? { channel: "chromium", args: ["--use-angle=metal", "--ignore-gpu-blocklist"] }
      : { args: ["--use-angle=swiftshader", "--use-gl=angle", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] },
  );
}

const crashes = new WeakMap<Page, Promise<never>>();

/** Waits for `condition`, and fails at once if the page crashes meanwhile. */
export function untilCrash<T>(page: Page, condition: Promise<T>): Promise<T> {
  return Promise.race([condition, crashes.get(page)!]);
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
  crashes.set(page, new Promise<never>((_, reject) => page.on("crash", () => reject(new Error("the page crashed")))));
  crashes.get(page)!.catch(() => {});
  page.on("console", (message) => {
    if (message.type() === "error" && !new URL(message.location().url || "about:blank").pathname.startsWith("/live/")) {
      console.error(`[browser] ${message.text()}`);
    }
  });
  return page;
}

export function waitForMap(page: Page): Promise<unknown> {
  return untilCrash(
    page,
    page.waitForFunction(() => document.documentElement.dataset.mapLoaded === "true", undefined, { timeout: 60_000 }),
  );
}

/** Waits for the map to finish loading again after `__editedAt` (set by the caller just before an edit). */
export function waitForRedraw(page: Page): Promise<unknown> {
  return untilCrash(
    page,
    page.waitForFunction(
      () => {
        const g = globalThis as any;
        return g.__mapLoadedLog.some((e: any) => e.value === "true" && e.time > g.__editedAt);
      },
      undefined,
      { timeout: 240_000 },
    ),
  );
}

/** The app's URL with the graphics choice as a query parameter (none keeps the app's own `auto`) and the view as the hash. */
export function appUrl(base: string, backend: GpuChoice | undefined, hash: string): string {
  const url = new URL(base);
  url.search = searchWithChoice(url.search, backend ?? "auto");
  url.hash = hash.replace(/^#/, "");
  return url.href;
}

/** The graphics API in use as the readout shows it, e.g. "webgl2" or "webgl2 (WebGPU unavailable: no GPU adapter)". */
export async function backendInUse(page: Page): Promise<string> {
  return ((await page.locator(".readout").textContent()) ?? "").split(" · ").at(-1)!;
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
  if (terrain.on) await page.locator('.option-group input[type="range"]').fill(String(terrain.exaggeration));
  await waitForRedraw(page);
}

/** Turns the contour lines on or off through the sidebar's checkbox, then waits for the map to draw again. */
export async function setContours(page: Page, on: boolean): Promise<void> {
  const checkbox = page.getByLabel("等高線");
  if ((await checkbox.isChecked()) === on) return;
  await page.evaluate(() => ((globalThis as any).__editedAt = performance.now()));
  await checkbox.setChecked(on);
  await waitForRedraw(page);
}

/** Turns the sample areas on or off through the sidebar's checkbox, then waits for the map to draw again. */
export async function setSampleAreas(page: Page, on: boolean): Promise<void> {
  const checkbox = page.getByLabel("Sample areas");
  if ((await checkbox.isChecked()) === on) return;
  await page.evaluate(() => ((globalThis as any).__editedAt = performance.now()));
  await checkbox.setChecked(on);
  await waitForRedraw(page);
}
