import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { launchBrowser } from "./browser.ts";

// Opens every story of a running Storybook in a headless browser and fails on any console error.
// `--shot <story id>=<file>` also saves that story's stage (the drawn overlays over their backdrop); `--backdrop` picks the basemap crop (or `all`: light, dark and satellite side by side).
const { values } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:16795/" },
    backdrop: { type: "string", default: "light" },
    shot: { type: "string", multiple: true, default: [] },
    gpu: { type: "boolean", default: false },
  },
});
const shots = new Map(values.shot!.map((s) => s.split("=") as [string, string]));

const index = (await (await fetch(new URL("index.json", values.url))).json()) as { entries: Record<string, { type: string; id: string }> };
const ids = Object.values(index.entries).filter((e) => e.type === "story").map((e) => e.id);
const browser = await launchBrowser(values.gpu!);
let failed = false;
try {
  for (const id of ids) {
    const page = await browser.newPage({ viewport: { width: values.backdrop === "all" ? 3000 : 1100, height: 700 } });
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && !m.text().startsWith("Failed to load resource") && errors.push(m.text()));
    page.on("response", (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(new URL(`iframe.html?id=${id}&viewMode=story&globals=backdrop:${values.backdrop}`, values.url).href);
    const stage = page.locator("[data-stage]");
    // A story that crashes before it draws fails with what the page reported, and the next story is still checked.
    try {
      await stage.first().waitFor({ timeout: 30000 });
      // Layers load their icons asynchronously; give them time to be drawn.
      await page.waitForTimeout(3000);
      if (shots.has(id)) await page.locator("[data-stages]").or(stage).first().screenshot({ path: resolve(shots.get(id)!) });
    } catch (error) {
      errors.push(`the story did not draw: ${(error as Error).message.split("\n")[0]}`);
    }
    console.log(`${errors.length ? "FAIL" : "ok  "} ${id}${errors.length ? `\n  ${errors.join("\n  ")}` : ""}`);
    failed ||= errors.length > 0;
    await page.close();
  }
} finally {
  await browser.close();
}
process.exitCode = failed ? 1 : 0;
