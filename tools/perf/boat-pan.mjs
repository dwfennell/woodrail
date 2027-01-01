// What a pan costs while the player's boats sail, the game running (run.mjs's pans are paused): shadow passes by kind
// (`Game.frameWhy`) and the page's JS a frame drawn.
//
//   node tools/perf/boat-pan.mjs --root <dir holding dist> [--map warehouse] [--frames 80] [--throttle 4]
import { readFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { chromium } from "playwright-core";
import { preview } from "vite";

const HERE = dirname(fileURLToPath(import.meta.url));
const opt = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : dflt;
};
const server = await preview({ root: resolve(opt("root", ".")), preview: { port: 0 }, logLevel: "warn" });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium", headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
const page = await ctx.newPage();
await page.addInitScript(() => {
  localStorage.setItem("woodrail.helpSeen", "1");
  localStorage.setItem("woodrail.stats.asked", "1");
});
await page.goto(`${server.resolvedUrls.local[0]}?dev#load=${readFileSync(`${HERE}/maps/${opt("map", "warehouse")}.txt`, "utf8").trim()}`);
await page.waitForFunction(() => window.woodrail?.title?.shown !== undefined, null, { timeout: 300000 });
await page.evaluate(() => window.woodrail.title.shown && [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.offsetParent && x.classList.contains("primary"))?.click());
await page.waitForFunction(() => !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 300000 });
await page.evaluate(() => Promise.race([window.woodrail.trayThumbnailsSaved(), new Promise((r) => setTimeout(r, 90000))]));
const cdp = await ctx.newCDPSession(page);
await cdp.send("Emulation.setCPUThrottlingRate", { rate: Number(opt("throttle", 4)) });
const out = await page.evaluate(async (frames) => {
  const w = window.woodrail;
  // (Setup: every boat sailing, and staying so for the measurement.)
  w.paused = false;
  const boats = [...w.world.economy.boats.values()];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 120 && boats.some((b) => b.docked); i++) await wait(250);
  let ms = 0;
  const render = w.post.render.bind(w.post);
  w.post.render = (t) => {
    const t0 = performance.now();
    render(t);
    ms += performance.now() - t0;
  };
  const why = { ...w.frameWhy };
  const from = w.framesDrawn;
  const at = w.controls.target.clone();
  for (let last = -1, k = 0; k < frames; ) {
    if (w.framesDrawn !== last) {
      last = w.framesDrawn;
      const dx = 12 * (k++ < frames / 2 ? 1 : -1);
      w.controls.target.x += dx;
      w.camera.position.x += dx;
    }
    await new Promise(requestAnimationFrame);
  }
  const drawn = w.framesDrawn - from;
  const n = Object.fromEntries(Object.keys(why).map((k) => [k, w.frameWhy[k] - why[k]]));
  return { boats: boats.map((b) => (b.docked ? "docked" : "sailing")), at: [Math.round(at.x), Math.round(at.z)], drawn, everyCaster: n.shadows - n.shadowsMovers, shift: n.shadowsShift, movers: n.shadowsMovers, renderJsMs: Math.round((10 * ms) / drawn) / 10 };
}, Number(opt("frames", 80)));
console.log(JSON.stringify(out));
await browser.close();
await server.close();
process.exit(0);
