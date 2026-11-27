import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { glRenderer, launchBrowser, openPage, setTerrain, waitForMap } from "./browser.ts";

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
    // "layer label=#rrggbb@alpha": sets a color swatch of the sidebar's layer list through its controls (e.g. "contours 0=#ff0000@0.8"), after any --replace.
    swatch: { type: "string", multiple: true },
    // "layer=value": sets a raster layer's saturation slider in the layer list (e.g. "photo=-0.5"), after the swatches.
    saturation: { type: "string", multiple: true },
    // The label of a sidebar radio button to choose (e.g. "GlobalBuildingAtlas"), after the edits.
    radio: { type: "string" },
    // Draw with 3D terrain, through the sidebar's checkbox, at this vertical exaggeration (1 to 3).
    terrain: { type: "boolean", default: false },
    exaggeration: { type: "string", default: "1" },
    // Use the Mac's GPU (Chromium's new headless mode through ANGLE/Metal) instead of software WebGL.
    gpu: { type: "boolean", default: false },
  },
});

const out = resolve(values.out!);
mkdirSync(dirname(out), { recursive: true });

const browser = await launchBrowser(values.gpu!);
try {
  const page = await openPage(browser, { width: Number(values.width), height: Number(values.height) });
  await page.goto(`${values.url}#${values.hash!.replace(/^#/, "")}`);
  await waitForMap(page);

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

  console.log("GL renderer:", await glRenderer(page));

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
  if (values.terrain) await setTerrain(page, { on: true, exaggeration: Number(values.exaggeration) });
  for (const spec of values.swatch ?? []) {
    const [name, rest] = spec.split("=");
    const [hex, alpha] = rest.split("@");
    await page.evaluate(() => ((globalThis as any).__editedAt = performance.now()));
    await page.getByLabel(name, { exact: true }).fill(hex);
    await page.getByLabel(`${name} alpha`, { exact: true }).fill(alpha);
    await reportReload(JSON.stringify(spec));
  }
  for (const spec of values.saturation ?? []) {
    const [name, value] = spec.split("=");
    await page.evaluate(() => ((globalThis as any).__editedAt = performance.now()));
    await page.getByLabel(`${name} saturation`, { exact: true }).fill(value);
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
