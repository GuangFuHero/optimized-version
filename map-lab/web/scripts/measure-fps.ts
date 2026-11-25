// Frames per second while the view is rotated by dragging, with terrain off and on, for each hash.
import { parseArgs } from "node:util";
import { launchBrowser, openPage, setTerrain, waitForMap } from "./browser.ts";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:15790/" },
    hash: { type: "string", multiple: true },
    gpu: { type: "boolean", default: false },
    seconds: { type: "string", default: "4" },
    exaggeration: { type: "string", default: "1" },
  },
});

const browser = await launchBrowser(values.gpu!);
try {
  for (const hash of values.hash ?? []) {
    for (const terrain of [false, true]) {
      const page = await openPage(browser, { width: 1280, height: 800 });
      await page.goto(`${values.url}#${hash}`);
      await waitForMap(page);
      if (terrain) await setTerrain(page, { on: true, exaggeration: Number(values.exaggeration) });
      await new Promise((done) => setTimeout(done, 2000));
      await page.evaluate(() => {
        const g = globalThis as any;
        g.__frames = 0;
        const tick = () => {
          g.__frames++;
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
      const frames = await page.evaluate(() => (globalThis as any).__frames);
      console.log(`${hash} terrain ${terrain ? "on " : "off"}: ${(frames / ((Date.now() - startedAt) / 1000)).toFixed(1)} fps`);
      await page.close();
    }
  }
} finally {
  await browser.close();
}
