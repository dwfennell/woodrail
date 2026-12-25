// What the 5 s autosave costs on a map (default: warehouse), running and paused (report 2026-12-10 P2): each
// `setInterval(…, 5000)` callback timed in the page, the save writes counted (localStorage.setItem of the mode's save),
// and the main thread's JS a second from a CPU profile. Run after a build, CPU slowed 4× (a mid phone):
//   npx vite build --minify false --outDir perf-out/b/dist && node tools/perf/autosave-idle.mjs --root perf-out/b
//   [--map warehouse] [--seconds 30] [--throttle 4]
// SwiftShader draws on the CPU here, so the game is run with its drawing off (as idle-states.mjs --no-draw): this
// measures the save, not the frames.
import { preview } from "vite";
import { chromium } from "playwright-core";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, dflt) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : dflt);
const ROOT = resolve(opt("root", "."));
const MAP = opt("map", "warehouse");
const SECONDS = Number(opt("seconds", 30));
const THROTTLE = Number(opt("throttle", 4));

const server = await preview({ root: ROOT, preview: { port: 0 }, logLevel: "warn" });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium",
  headless: false,
  args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
const page = await ctx.newPage();
await page.addInitScript(() => {
  localStorage.setItem("woodrail.helpSeen", "1");
  localStorage.setItem("woodrail.stats.asked", "1");
  window.__auto = { rec: false, ms: [], writes: 0 };
  const orig = window.setInterval;
  window.setInterval = function (fn, ms, ...rest) {
    if (typeof fn !== "function" || (ms | 0) !== 5000) return orig.call(window, fn, ms, ...rest);
    return orig.call(window, function (...a) {
      const t = performance.now();
      try {
        return fn.apply(this, a);
      } finally {
        if (window.__auto.rec) window.__auto.ms.push(performance.now() - t);
      }
    }, ms, ...rest);
  };
  const set = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    if (window.__auto.rec && /^woodrail\.(game|sandbox)\.v2$/.test(k)) window.__auto.writes++;
    return set.call(this, k, v);
  };
});
const cdp = await ctx.newCDPSession(page);
await cdp.send("Emulation.setCPUThrottlingRate", { rate: THROTTLE });
const map = readFileSync(`${HERE}/maps/${MAP}.txt`, "utf8").trim();
await page.goto(`${server.resolvedUrls.local[0]}?dev#load=${map}`);
await page.waitForFunction(() => window.woodrail?.title && (window.woodrail.title.shown || document.querySelector("#loading.done")), null, { timeout: 300000 });
await page.evaluate(() => {
  if (!window.woodrail.title.shown) return;
  [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.offsetParent && x.classList.contains("primary"))?.click();
});
await page.waitForFunction(() => window.woodrail?.mode?.() && !window.woodrail.title.shown && document.querySelector("#loading.done"), null, { timeout: 300000 });
await page.evaluate((ms) => Promise.race([window.woodrail.trayThumbnailsSaved(), new Promise((r) => setTimeout(r, ms))]), 120000);
await page.keyboard.press("Escape");
await page.evaluate(() => Promise.race([window.woodrail.settled(5), new Promise((r) => setTimeout(r, 60000))]));
// (Drawing off, as idle-states.mjs --no-draw: SwiftShader's frames would starve the timers.)
await page.evaluate(() => {
  const w = window.woodrail;
  w.post.render = () => {
    const sm = w.renderer.shadowMap;
    if (!sm.needsUpdate) return;
    w.stage.shadowSplit.skip?.();
    sm.needsUpdate = false;
  };
});

await cdp.send("Profiler.enable");
await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
async function measure(name, paused) {
  await page.evaluate((p) => (window.woodrail.paused = p), paused);
  await page.waitForTimeout(6000);
  await page.evaluate(() => Object.assign(window.__auto, { rec: true, ms: [], writes: 0 }));
  await cdp.send("Profiler.start");
  const t0 = Date.now();
  await page.waitForTimeout(SECONDS * 1000);
  const { profile } = await cdp.send("Profiler.stop");
  const wall = (Date.now() - t0) / 1000;
  const a = await page.evaluate(() => Object.assign({ ...window.__auto }, (window.__auto.rec = false)));
  let js = 0;
  const idle = new Set(profile.nodes.filter((x) => /^\((idle|program|root|garbage collector)\)$/.test(x.callFrame.functionName)).map((x) => x.id));
  for (let i = 0; i < profile.samples.length; i++) if (!idle.has(profile.samples[i])) js += (profile.timeDeltas[i] ?? 0) / 1000;
  const avg = a.ms.length ? a.ms.reduce((x, y) => x + y, 0) / a.ms.length : 0;
  const max = a.ms.length ? Math.max(...a.ms) : 0;
  console.log(`${name}: ${a.ms.length} autosave ticks in ${wall.toFixed(0)} s, ${avg.toFixed(1)} ms each (max ${max.toFixed(1)}), ${a.writes} save writes; JS ${(js / wall).toFixed(1)} ms/s`);
}
await measure("running", false);
await measure("paused", true);
await browser.close();
await server.close();
