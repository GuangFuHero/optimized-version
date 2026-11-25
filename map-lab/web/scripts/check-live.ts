// Drives a running app through the live-state, Share view, style-push and goto paths and prints what it saw.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { launchBrowser, waitForMap } from "./browser.ts";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:15791/" },
    live: { type: "string", default: "../data/live" },
    styles: { type: "string", default: "../styles" },
    width: { type: "string", default: "1280" },
    height: { type: "string", default: "800" },
    gpu: { type: "boolean", default: false },
    // Comma-separated: pan, share, style, goto.
    checks: { type: "string", default: "pan,share,style,goto" },
  },
});
const checks = new Set(values.checks!.split(","));
const live = resolve(values.live!);
const stateFile = `${live}/state.json`;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const browser = await launchBrowser(values.gpu!);
try {
  const page = await browser.newPage({ viewport: { width: Number(values.width), height: Number(values.height) } });
  page.on("console", (m) => m.type() === "error" && console.error(`[browser] ${m.text()}`));
  await page.goto(`${values.url}#13/23.98/121.60/0/0`);
  await waitForMap(page);

  if (checks.has("pan")) {
    const box = (await page.locator(".map canvas").boundingBox())!;
    const startedAt = Date.now();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 60, { steps: 10 });
    await page.mouse.up();
    const releasedAt = Date.now();
    // The state is current once state.json holds the view the URL hash shows after the pan.
    const [, latitude, longitude] = (await page.evaluate(() => window.location.hash)).slice(1).split("/").map(Number);
    let took = -1;
    while (Date.now() - releasedAt < 10_000) {
      const view = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")).view : null;
      if (view && Math.abs(view.latitude - latitude) < 1e-4 && Math.abs(view.longitude - longitude) < 1e-4) {
        took = Date.now() - releasedAt;
        break;
      }
      await sleep(50);
    }
    console.log(
      `pan: the drag took ${releasedAt - startedAt} ms; state.json held the final view ${took} ms after the mouse was released` +
        ` (view ${JSON.stringify(JSON.parse(readFileSync(stateFile, "utf8")).view)})`,
    );
  }

  if (checks.has("share")) {
    await page.locator(".share-note").fill("check-live");
    await page.getByRole("button", { name: "Share view" }).click();
    await page.waitForFunction(() => /^(saved|failed)/.test(document.querySelector(".share-result")?.textContent ?? ""));
    const result = await page.locator(".share-result").textContent();
    console.log(`share: ${result}`);
    const png = readFileSync(`${live}/latest.png`);
    const record = JSON.parse(readFileSync(`${live}/latest.json`, "utf8"));
    const stats = await page.evaluate(async (b64) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      const data = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      const colours = new Set<number>();
      for (let i = 0; i < data.length; i += 4) colours.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
      return { width: bitmap.width, height: bitmap.height, colours: colours.size };
    }, png.toString("base64"));
    console.log(
      `share: latest.png ${stats.width}×${stats.height}, ${png.length} bytes, ${stats.colours} distinct colours; ` +
        `state: backend ${record.state.backend}, device ${record.state.device}, canvas ${JSON.stringify(record.state.canvas)}, ` +
        `view ${JSON.stringify(record.state.view)}, note ${JSON.stringify(record.note)}`,
    );
  }

  if (checks.has("style")) {
    const file = `${resolve(values.styles!)}/light.json`;
    const original = readFileSync(file, "utf8");
    const recolour = (color: string) => {
      const style = JSON.parse(original);
      style.layers.find((l: any) => l.id === "water").paint["fill-color"] = color;
      // The editor only draws the lines in view, so the name near the top is what tells the text apart.
      style.name = `edited ${color}`;
      writeFileSync(file, JSON.stringify(style, null, 2) + "\n");
    };
    const editorText = () => page.locator(".cm-content").innerText();
    try {
      recolour("#ff00ff");
      const startedAt = Date.now();
      await page.waitForFunction(() => document.querySelector(".cm-content")!.textContent!.includes("edited #ff00ff"), undefined, { timeout: 10_000 });
      console.log(`style: with no edits, the editor showed the disk change after ${Date.now() - startedAt} ms`);

      await page.locator(".cm-content").click();
      await page.keyboard.press("ControlOrMeta+Home");
      await page.keyboard.type(" ");
      await sleep(1500);
      recolour("#00ffff");
      await page.locator(".changed-banner").waitFor({ timeout: 10_000 });
      console.log(`style: with unsaved edits the banner shows: ${JSON.stringify(await page.locator(".changed-banner").innerText())}`);
      await page.getByRole("button", { name: "Keep mine" }).click();
      const kept = (await editorText()).includes("edited #ff00ff");
      console.log(`style: Keep mine hides the banner (${(await page.locator(".changed-banner").count()) === 0}) and keeps the editor text (${kept})`);
    } finally {
      writeFileSync(file, original);
    }
  }

  if (checks.has("goto")) {
    const target = { zoom: 11, latitude: 24.25, longitude: 121.25, bearing: 20, pitch: 30 };
    const response = await fetch(`${values.url}live/goto`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(target),
    });
    console.log(`goto: ${response.status} ${await response.text()}`);
    await page.waitForFunction(() => window.location.hash === "#11.00/24.25000/121.25000/20.0/30.0", undefined, { timeout: 10_000 });
    console.log(`goto: hash is now ${await page.evaluate(() => window.location.hash)}`);
  }
} finally {
  await browser.close();
}
