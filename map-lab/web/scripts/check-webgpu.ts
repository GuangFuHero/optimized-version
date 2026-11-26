// Tries each part of the map on WebGPU in a headless browser with the real GPU and prints what happened: did it load, what is on the screen, and the first errors.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { appUrl, backendInUse, launchBrowser, openPage, setSampleAreas, setTerrain, untilCrash, waitForMap } from "./browser.ts";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:15790/" },
    styles: { type: "string", default: "../styles" },
    out: { type: "string", default: "../data/webgpu-check" },
    // Run only the items whose name contains this text.
    only: { type: "string" },
    // The graphics choice to test.
    backend: { type: "string", default: "webgpu" },
  },
});

type Style = { sources: Record<string, unknown>; layers: { type: string }[] };
const light: Style = JSON.parse(readFileSync(resolve(values.styles!, "light.json"), "utf8"));
const only = (...types: string[]) => ({ ...light, layers: light.layers.filter((layer) => types.includes(layer.type)) });
const EMPTY = { version: 8, sources: {}, layers: [] };

const FLAT = "13/23.98/121.60/0/0";
const TILTED = "14.2/23.98/121.60/20/60";
const BUILDINGS = "16.3/23.9735/121.6055/20/60";

interface Item {
  name: string;
  style: unknown;
  hash: string;
  terrain?: boolean;
  samples?: boolean;
  share?: boolean;
}
const items: Item[] = [
  { name: "flat basemap", style: light, hash: FLAT },
  { name: "background and fills only", style: only("background", "fill"), hash: FLAT },
  { name: "lines only", style: only("background", "line"), hash: FLAT },
  { name: "labels only", style: only("background", "symbol"), hash: FLAT },
  { name: "fills only, tilted", style: only("background", "fill"), hash: TILTED },
  { name: "labels only, tilted", style: only("background", "symbol"), hash: TILTED },
  { name: "3D buildings (fill-extrusion only)", style: only("background", "fill-extrusion"), hash: BUILDINGS },
  { name: "3D buildings (whole style)", style: light, hash: BUILDINGS },
  { name: "hillshade only", style: only("background", "hillshade"), hash: FLAT },
  { name: "terrain mesh (no basemap layers)", style: EMPTY, hash: TILTED, terrain: true },
  { name: "draped basemap", style: light, hash: TILTED, terrain: true },
  { name: "buildings on terrain", style: light, hash: BUILDINGS, terrain: true },
  { name: "sample areas, flat", style: EMPTY, hash: FLAT, samples: true },
  { name: "sample areas, draped", style: EMPTY, hash: TILTED, terrain: true, samples: true },
  { name: "Share view snapshot", style: EMPTY, hash: FLAT, samples: true, share: true },
];

const out = resolve(values.out!);
mkdirSync(out, { recursive: true });
const browser = await launchBrowser(true);
const decoder = await browser.newPage();
try {
  for (const item of items.filter((item) => !values.only || item.name.includes(values.only))) {
    const page = await openPage(browser, { width: 1280, height: 800 });
    const problems = new Map<string, number>();
    const note = (text: string) => {
      const line = text.split("\n")[0].replace(/\s+/g, " ").slice(0, 200);
      problems.set(line, (problems.get(line) ?? 0) + 1);
    };
    // openPage already prints errors; this keeps a count of every error and warning for the summary.
    page.on("console", (m) => ["error", "warning"].includes(m.type()) && !m.location().url.includes("/live/") && note(`${m.type()}: ${m.text()}`));
    page.on("pageerror", (error) => note(`page error: ${error.message}`));
    let snapshot: Buffer | null = null;
    await page.route(
      (url) => url.pathname === "/live/snapshot",
      (route) => {
        snapshot = route.request().postDataBuffer();
        return route.fulfill({ json: { name: "check" } });
      },
    );
    await page.route(
      (url) => /^\/style\/[^/]+$/.test(url.pathname),
      (route) => (route.request().method() === "GET" ? route.fulfill({ json: item.style as object }) : route.continue()),
    );
    let outcome = "loaded";
    let backend = "";
    try {
      await page.goto(appUrl(values.url!, values.backend as "webgpu", item.hash));
      await waitForMap(page);
      await setSampleAreas(page, item.samples ?? false);
      if (item.terrain) await setTerrain(page, { on: true, exaggeration: 1 });
      backend = await backendInUse(page);
      if (item.share) {
        await page.getByText("Share view").click();
        await page.waitForFunction(() => document.querySelector(".share-result")?.textContent, undefined, { timeout: 15_000 });
        outcome += `, Share view: ${await page.locator(".share-result").textContent()}`;
      }
    } catch (error) {
      outcome = (error as Error).message.split("\n")[0];
      if (!outcome.includes("crashed")) backend = await backendInUse(page).catch(() => "");
    }
    const file = `${out}/${item.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.png`;
    let colours = "no picture";
    if (!outcome.includes("crashed")) {
      const png = await untilCrash(page, page.screenshot({ path: file })).catch(() => null);
      if (png) colours = `${await distinctColours(png)} colours`;
      if (snapshot) {
        const start = (snapshot as Buffer).indexOf(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
        if (start >= 0) {
          writeFileSync(file.replace(".png", "-snapshot.png"), (snapshot as Buffer).subarray(start));
          colours += `; snapshot ${await distinctColours((snapshot as Buffer).subarray(start))} colours`;
        }
      }
    }
    console.log(`\n## ${item.name}\n${outcome}; backend: ${backend || "?"}; screenshot: ${colours}`);
    for (const [line, count] of [...problems].slice(0, 6)) console.log(`  ${count}× ${line}`);
    if (problems.size > 6) console.log(`  … ${problems.size - 6} more kinds`);
    await page.close().catch(() => {});
  }
} finally {
  await browser.close();
}

/** How many different colours a PNG holds; a blank or one-colour picture means nothing was drawn. */
async function distinctColours(png: Buffer): Promise<number> {
  return decoder.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const data = new Uint32Array(context.getImageData(0, 0, bitmap.width, bitmap.height).data.buffer);
    return new Set(data).size;
  }, png.toString("base64"));
}
