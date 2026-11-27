import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { formatHash } from "../src/hash.ts";
import { parseStateFile } from "../src/liveState.ts";
import { adjustStyleText } from "../src/styleText.ts";
import { evaluate } from "../src/problems.ts";
import { parseBackendOption } from "../src/gpu.ts";
import { causeLine, describeRenderFailure, looksLikeCause } from "../src/renderFailure.ts";
import { appUrl, backendInUse, glRenderer, launchBrowser, openPage, setContours, setSampleAreas, setTerrain, waitForMap } from "./browser.ts";

const SIDEBAR_WIDTH = 360;
// The components panel beside the map (not shown on a phone); the same 240 px as `.panel` in src/app.css.
const PANEL_WIDTH = 240;
const PHONE_SIDEBAR_SHARE = 0.45;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    // A style file to draw instead of the state's editor text.
    style: { type: "string" },
    // A JSON file of {layer id: visible}, and a buildings source id, applied to the style text as the sidebar would.
    toggles: { type: "string" },
    "building-source": { type: "string" },
    // A scene file (overlays placed on the map) to draw.
    scene: { type: "string" },
    width: { type: "string" },
    height: { type: "string" },
    url: { type: "string", default: "http://localhost:15790/" },
    gpu: { type: "boolean", default: false },
    // webgpu or webgl; without it the app chooses (auto). webgpu needs the real GPU, so it implies --gpu.
    backend: { type: "string" },
    // Save the whole page (sidebar, readout and credit included) instead of the map canvas alone.
    page: { type: "boolean", default: false },
  },
});
const backend = parseBackendOption(values.backend);
const [statePath, outPath] = positionals;
if (!statePath || !outPath) {
  console.error("usage: render <state.json> <out.png> [--style <file>] [--scene <file>] [--width W --height H] [--url URL] [--gpu] [--backend webgpu|webgl] [--page]");
  process.exit(2);
}

const { state, note } = parseStateFile(JSON.parse(readFileSync(statePath, "utf8")));
if (note) console.log(`note: ${note}`);
const baseText: string = values.style ? readFileSync(values.style, "utf8") : state.editorText;
const styleText = adjustStyleText(baseText, {
  buildingSource: values["building-source"],
  toggles: values.toggles ? JSON.parse(readFileSync(values.toggles, "utf8")) : undefined,
});
const { problems } = evaluate(styleText, null);
if (problems.length > 0) {
  console.error(`the style text has ${problems.length} problem(s):`);
  for (const problem of problems) console.error(`  line ${problem.line}: ${problem.message}`);
  if (!values.style) console.error("Fix the text, or draw another style with --style <file>.");
  process.exit(1);
}

// The state's canvas is the map alone; the viewport adds the sidebar, which sits beside the map or above it.
const { canvas } = state;
const phone = state.device === "phone";
const width = Number(values.width ?? (phone ? canvas.width : canvas.width + SIDEBAR_WIDTH + PANEL_WIDTH));
const height = Number(values.height ?? (phone ? Math.round(canvas.height / (1 - PHONE_SIDEBAR_SHARE)) : canvas.height));

const browser = await launchBrowser(values.gpu! || backend === "webgpu");
let firstError: string | null = null;
let firstCause: string | null = null;
try {
  const page = await openPage(browser, { width, height, deviceScaleFactor: canvas.devicePixelRatio });
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const line = causeLine(message.text());
    firstError ??= line;
    if (line && looksLikeCause(line)) firstCause ??= line;
  });
  // The app opens "light" first whatever the state's preset is, so every style request gets the state's text.
  await page.route(
    (url) => /^\/style\/[^/]+$/.test(url.pathname),
    (route) => (route.request().method() === "GET" ? route.fulfill({ body: styleText, contentType: "application/json" }) : route.continue()),
  );
  if (values.scene) {
    const scene = JSON.parse(readFileSync(values.scene, "utf8"));
    await page.addInitScript((scene) => ((globalThis as any).__initialScene = scene), scene);
  }
  await page.goto(appUrl(values.url!, backend, formatHash(state.view)));
  await waitForMap(page);
  await setSampleAreas(page, state.sampleAreas ?? true);
  await setContours(page, state.contours ?? true);
  if (state.terrain?.on) await setTerrain(page, state.terrain);
  console.log(`GL renderer: ${await glRenderer(page)}`);
  console.log(`backend: ${await backendInUse(page)}`);
  const target = page.locator(".map canvas");
  if (values.page) {
    await page.screenshot({ path: resolve(outPath) });
    console.log(`saved ${resolve(outPath)} (whole page ${width}×${height})`);
  } else {
    // Hide the controls and credit that sit over the map, so the picture matches a Share view.
    await page.addStyleTag({ content: ".map-overlay { display: none; }" });
    await target.screenshot({ path: resolve(outPath) });
    const box = await target.boundingBox();
    console.log(`saved ${resolve(outPath)} (map ${Math.round(box!.width)}×${Math.round(box!.height)} CSS px at ${canvas.devicePixelRatio}x)`);
  }
} catch (error) {
  const report = describeRenderFailure(error as Error, backend ?? "auto", firstCause ?? firstError);
  if (!report) throw error;
  console.error(report);
  process.exitCode = 1;
} finally {
  await browser.close();
}
