// Debug only: counts the WebGL draw calls per frame while the view is still and while it rotates, split into the screen and offscreen passes (deck.gl's terrain covers).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { appUrl, launchBrowser, openPage, setTerrain, waitForMap } from "./browser.ts";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:15790/" },
    hash: { type: "string", default: "14/23.98/121.60/0/60" },
    style: { type: "string" },
    terrain: { type: "boolean", default: false },
    seconds: { type: "string", default: "3" },
  },
});
const styleText = values.style ? readFileSync(resolve(values.style), "utf8") : null;

const browser = await launchBrowser(true);
try {
  const page = await openPage(browser, { width: 1280, height: 800 });
  await page.addInitScript(() => {
    const g = globalThis as any;
    g.__draws = { screen: 0, offscreen: 0, offscreenPasses: 0, frames: 0 };
    const proto = WebGL2RenderingContext.prototype as any;
    let offscreen = false;
    const bind = proto.bindFramebuffer;
    proto.bindFramebuffer = function (target: number, framebuffer: unknown) {
      offscreen = framebuffer !== null;
      if (offscreen) g.__draws.offscreenPasses++;
      return bind.call(this, target, framebuffer);
    };
    for (const name of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced", "drawRangeElements"]) {
      const original = proto[name];
      proto[name] = function (...args: unknown[]) {
        g.__draws[offscreen ? "offscreen" : "screen"]++;
        return original.apply(this, args);
      };
    }
    const tick = () => {
      g.__draws.frames++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  if (styleText) {
    await page.route(
      (url) => /^\/style\/[^/]+$/.test(url.pathname),
      (route) => (route.request().method() === "GET" ? route.fulfill({ body: styleText, contentType: "application/json" }) : route.continue()),
    );
  }
  await page.goto(appUrl(values.url!, "webgl", values.hash!));
  await waitForMap(page);
  if (values.terrain) await setTerrain(page, { on: true, exaggeration: 1 });
  await new Promise((done) => setTimeout(done, 2000));
  await waitForMap(page);

  const reset = () => page.evaluate(() => Object.assign((globalThis as any).__draws, { screen: 0, offscreen: 0, offscreenPasses: 0, frames: 0 }));
  const read = async (label: string) => {
    const d = await page.evaluate(() => ({ ...(globalThis as any).__draws }));
    const per = (n: number) => (n / d.frames).toFixed(1);
    console.log(`${label}: ${d.frames} frames; per frame ${per(d.screen)} screen draws, ${per(d.offscreen)} offscreen draws in ${per(d.offscreenPasses)} offscreen passes`);
  };

  await reset();
  await new Promise((done) => setTimeout(done, Number(values.seconds) * 1000));
  await read("view still");

  const box = (await page.locator(".map canvas").boundingBox())!;
  await reset();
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
  await read("view rotating");
} finally {
  await browser.close();
}
