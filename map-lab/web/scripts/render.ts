import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { formatHash } from "../src/hash.ts";
import { parseStateFile } from "../src/liveState.ts";
import { adjustStyleText } from "../src/styleText.ts";
import { evaluate } from "../src/problems.ts";
import { glRenderer, launchBrowser, openPage, setTerrain, waitForMap } from "./browser.ts";

const SIDEBAR_WIDTH = 360;
const PHONE_SIDEBAR_SHARE = 0.45;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    // A style file to draw instead of the state's editor text.
    style: { type: "string" },
    // A JSON file of {layer id: visible}, and a buildings source id, applied to the style text as the sidebar would.
    toggles: { type: "string" },
    "building-source": { type: "string" },
    width: { type: "string" },
    height: { type: "string" },
    url: { type: "string", default: "http://localhost:15790/" },
    gpu: { type: "boolean", default: false },
  },
});
const [statePath, outPath] = positionals;
if (!statePath || !outPath) {
  console.error("usage: render <state.json> <out.png> [--style <file>] [--width W --height H] [--url URL] [--gpu]");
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
const width = Number(values.width ?? (phone ? canvas.width : canvas.width + SIDEBAR_WIDTH));
const height = Number(values.height ?? (phone ? Math.round(canvas.height / (1 - PHONE_SIDEBAR_SHARE)) : canvas.height));

const browser = await launchBrowser(values.gpu!);
try {
  const page = await openPage(browser, { width, height, deviceScaleFactor: canvas.devicePixelRatio });
  // The app opens "light" first whatever the state's preset is, so every style request gets the state's text.
  await page.route(
    (url) => /^\/style\/[^/]+$/.test(url.pathname),
    (route) => (route.request().method() === "GET" ? route.fulfill({ body: styleText, contentType: "application/json" }) : route.continue()),
  );
  await page.goto(`${values.url}#${formatHash(state.view).slice(1)}`);
  await waitForMap(page);
  if (state.terrain?.on) await setTerrain(page, state.terrain);
  const readout = (await page.locator(".readout").textContent()) ?? "";
  console.log(`GL renderer: ${await glRenderer(page)}`);
  console.log(`backend: ${readout.split(" · ").at(-1)}`);
  // Hide the controls and credit that sit over the map, so the picture matches a Share view.
  await page.addStyleTag({ content: ".map-overlay { display: none; }" });
  const target = page.locator(".map canvas");
  await target.screenshot({ path: resolve(outPath) });
  const box = await target.boundingBox();
  console.log(`saved ${resolve(outPath)} (map ${Math.round(box!.width)}×${Math.round(box!.height)} CSS px at ${canvas.devicePixelRatio}x)`);
} finally {
  await browser.close();
}
