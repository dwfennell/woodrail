// What the game costs while the player does nothing, on a map (default: the warehouse map), with the camera still and no
// input: paused, running at 1× (trains moving, the view the map opens with), running zoomed out (the trains small),
// and running with the camera over the spot farthest from every train; then paused, a pan and a zoom (gestures). For each: frames drawn a second and why
// (`woodrail.frameWhy`, when the build counts them: a temporary counter, not in the game), shadow passes a second, the main thread's JS by function (self time, from a CPU profile), GC, timers, and DOM
// writes a second by where they land (a MutationObserver over the page). Run after a build (unminified for names):
//   npx vite build --minify false --outDir perf-out/b/dist && node tools/perf/idle-states.mjs --root perf-out/b
//   [--map warehouse] [--seconds 20] [--throttle 4] [--dpr 2] [--out <file.json>] [--shots <dir>] [--no-draw]
// Compare two builds on the same machine, one after the other: SwiftShader draws on the CPU here.
import { preview } from "vite";
import { chromium } from "playwright-core";
import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const ROOT = resolve(opt("root", "."));
const MAP = opt("map", "warehouse");
const SECONDS = Number(opt("seconds", 20));
const THROTTLE = Number(opt("throttle", 4));
const DPR = Number(opt("dpr", 2));
const OUT = opt("out", null);
const SHOTS = opt("shots", null);
// Harness shortcut (`--no-draw`): the post pass's render (the scene, its shadow pass, the screen) made a no-op, so the
// game's loop runs at its own 30 ticks a second here (SwiftShader takes a second or more a frame on this map, and the
// loop waits on it) and the frames it decides to draw are counted as a phone would draw them. What a drawn frame costs
// is measured without it.
const NO_DRAW = argv.includes("--no-draw");

const server = await preview({ root: ROOT, preview: { port: 0 }, logLevel: "warn" });
const BASE = server.resolvedUrls.local[0];
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium",
  headless: false,
  args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: DPR, hasTouch: true, isMobile: true });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.addInitScript(() => {
  localStorage.setItem("woodrail.helpSeen", "1");
  localStorage.setItem("woodrail.stats.asked", "1");
  // DOM writes, by where they land: the nearest element with an id, or its first class.
  window.__dom = { rec: false, by: {} };
  const where = (n) => {
    let e = n.nodeType === 1 ? n : n.parentElement;
    while (e && !e.id && !(e.classList && e.classList.length)) e = e.parentElement;
    return e ? (e.id ? `#${e.id}` : `.${e.classList[0]}`) : "?";
  };
  addEventListener("DOMContentLoaded", () =>
    new MutationObserver((ms) => {
      if (!window.__dom.rec) return;
      for (const m of ms) {
        const k = `${where(m.target)} ${m.type === "attributes" ? `@${m.attributeName}` : m.type}`;
        window.__dom.by[k] = (window.__dom.by[k] ?? 0) + 1;
      }
    }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true }),
  );
  // Timers' callbacks, counted by delay.
  window.__timers = { rec: false, by: {} };
  for (const name of ["setTimeout", "setInterval"]) {
    const orig = window[name];
    window[name] = function (fn, ms, ...rest) {
      if (typeof fn !== "function") return orig.call(window, fn, ms, ...rest);
      const k = `${name === "setTimeout" ? "timeout" : "interval"}:${ms | 0}`;
      return orig.call(window, function (...a) {
        if (window.__timers.rec) window.__timers.by[k] = (window.__timers.by[k] ?? 0) + 1;
        return fn.apply(this, a);
      }, ms, ...rest);
    };
  }
});
const cdp = await ctx.newCDPSession(page);
await cdp.send("Emulation.setCPUThrottlingRate", { rate: THROTTLE });
const map = readFileSync(`${HERE}/maps/${MAP}.txt`, "utf8").trim();
await page.goto(`${BASE}?dev#load=${map}`);
await page.waitForFunction(() => window.woodrail?.title && (window.woodrail.title.shown || document.querySelector("#loading.done")), null, { timeout: 300000 });
await page.evaluate(() => {
  if (!window.woodrail.title.shown) return;
  [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.offsetParent && x.classList.contains("primary"))?.click();
});
await page.waitForFunction(() => window.woodrail?.mode?.() && !window.woodrail.title.shown && document.querySelector("#loading.done"), null, { timeout: 300000 });
await page.evaluate((ms) => Promise.race([window.woodrail.trayThumbnailsSaved(), new Promise((r) => setTimeout(r, ms))]), 120000);
await page.keyboard.press("Escape");
// Settle with the game paused (carving, the land around, models), then measure.
await page.evaluate(() => (window.woodrail.paused = true));
await page.evaluate(() => Promise.race([window.woodrail.settled(5), new Promise((r) => setTimeout(r, 60000))]));
await page.waitForTimeout(2000);

const r1 = (x) => Math.round(x * 10) / 10;
function topSelf(profile, seconds, n = 20) {
  const byId = new Map(profile.nodes.map((x) => [x.id, x]));
  const selfMs = new Map();
  for (let i = 0; i < profile.samples.length; i++) selfMs.set(profile.samples[i], (selfMs.get(profile.samples[i]) ?? 0) + (profile.timeDeltas[i] ?? 0) / 1000);
  const self = new Map();
  for (const [id, ms] of selfMs) {
    const x = byId.get(id);
    const l = `${x.callFrame.functionName || "(anonymous)"} ${x.callFrame.url.split("/").pop()}:${x.callFrame.lineNumber + 1}`;
    self.set(l, (self.get(l) ?? 0) + ms);
  }
  let js = 0;
  let gc = 0;
  let program = 0;
  for (const [k, v] of self) {
    if (k.startsWith("(garbage collector)")) gc += v;
    else if (k.startsWith("(program)")) program += v;
    else if (!k.startsWith("(idle)") && !k.startsWith("(root)")) js += v;
  }
  const top = [...self]
    .filter(([k]) => !/^\((root|program|idle|garbage collector)\)/.test(k))
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k, v]) => [k, r1(v / seconds)]);
  return { jsMsPerS: r1(js / seconds), gcMsPerS: r1(gc / seconds), programMsPerS: r1(program / seconds), top };
}

async function measure(name, gesture = null) {
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
  await cdp.send("HeapProfiler.collectGarbage");
  const before = await page.evaluate(() => {
    window.__dom.by = {};
    window.__dom.rec = true;
    window.__timers.by = {};
    window.__timers.rec = true;
    return { f: window.woodrail.framesDrawn, why: { ...(window.woodrail.frameWhy ?? {}) }, heap: performance.memory?.usedJSHeapSize ?? 0 };
  });
  await cdp.send("Profiler.start");
  const t0 = Date.now();
  if (gesture) await gesture();
  else await page.waitForTimeout(SECONDS * 1000);
  const { profile } = await cdp.send("Profiler.stop");
  const wall = (Date.now() - t0) / 1000;
  const after = await page.evaluate(() => {
    window.__dom.rec = false;
    window.__timers.rec = false;
    return { f: window.woodrail.framesDrawn, why: { ...(window.woodrail.frameWhy ?? {}) }, dom: window.__dom.by, timers: window.__timers.by, heap: performance.memory?.usedJSHeapSize ?? 0 };
  });
  const why = {};
  for (const [k, v] of Object.entries(after.why)) if (v - (before.why[k] ?? 0) > 0) why[k] = r1((v - (before.why[k] ?? 0)) / wall);
  const shadowsPerS = why.shadows ?? 0;
  // (Shadow passes that drew every caster: not the shadow split's cheaper kinds, `ShadowPass`.)
  const shadowsAllPerS = r1((why.shadows ?? 0) - (why.shadowsMovers ?? 0));
  const dom = Object.entries(after.dom).sort((a, b) => b[1] - a[1]);
  const domPerS = r1(dom.reduce((s, [, v]) => s + v, 0) / wall);
  const timers = Object.fromEntries(Object.entries(after.timers).map(([k, v]) => [k, r1(v / wall)]));
  const prof = topSelf(profile, wall);
  if (OUT) writeFileSync(OUT.replace(/\.json$/, `-${name.replace(/ /g, "-")}.cpuprofile`), JSON.stringify(profile));
  const res = { name, seconds: r1(wall), framesPerS: r1((after.f - before.f) / wall), why, shadowsPerS, shadowsAllPerS, domPerS, dom: dom.slice(0, 15).map(([k, v]) => [k, r1(v / wall)]), timers, ...prof };
  console.log(`\n== ${name}: ${why.ticks ?? "?"} ticks/s, ${res.framesPerS} frames/s, shadows ${shadowsPerS}/s (all ${shadowsAllPerS}/s), JS ${prof.jsMsPerS} ms/s, GC ${prof.gcMsPerS} ms/s, DOM ${domPerS} writes/s`);
  console.log("why:", JSON.stringify(why));
  console.log("timers:", JSON.stringify(timers));
  console.log("dom:", JSON.stringify(res.dom));
  for (const [k, v] of prof.top) console.log(`  ${String(v).padStart(7)} ms/s  ${k}`);
  return res;
}

// (A shadow pass asked for is taken as drawn, as three's would clear the ask, and what it keeps kept: `ShadowSplit.skip`.)
if (NO_DRAW)
  await page.evaluate(() => {
    const w = window.woodrail;
    w.post.render = () => {
      const sm = w.renderer.shadowMap;
      if (!sm.needsUpdate) return;
      w.stage.shadowSplit.skip?.();
      sm.needsUpdate = false;
    };
  });
// The view the map opens with (the gestures start from it).
const opening = await page.evaluate(() => {
  const w = window.woodrail;
  return { t: w.controls.target.toArray(), p: w.camera.position.toArray() };
});
const results = { noDraw: NO_DRAW, map: MAP, root: ROOT, throttle: THROTTLE, dpr: DPR, errors, states: [] };
const shot = async (n) => SHOTS && (mkdirSync(SHOTS, { recursive: true }), await page.screenshot({ path: `${SHOTS}/${n}.png` }));
// 1. Paused.
results.states.push(await measure("paused"));
await shot("normal");
// 2. Running at 1×, the view the map opens with.
await page.evaluate(() => {
  window.woodrail.timeScale = 1;
  window.woodrail.paused = false;
});
await page.waitForTimeout(3000);
results.trainsRunning = await page.evaluate(() => window.woodrail.sim.trainIds().filter((id) => window.woodrail.sim.getTrain(id).speed > 0).length);
results.states.push(await measure("running"));
// 3. Running, zoomed out (as far as the camera goes, over the same spot).
await page.evaluate(() => {
  const w = window.woodrail;
  const t = w.controls.target.clone();
  const dir = w.camera.position.clone().sub(t).normalize();
  w.camera.position.copy(t).addScaledVector(dir, w.controls.maxDistance * 0.95);
  w.camera.lookAt(t);
  w.controls.update?.();
  w.invalidate();
});
await page.waitForTimeout(4000);
results.states.push(await measure("zoomed out"));
await shot("far");
// 4. Running, the camera at a normal distance over the spot on the land farthest from every train (none in sight).
await page.evaluate(() => {
  const w = window.woodrail;
  const cars = [];
  for (const id of w.sim.trainIds()) for (const p of w.sim.getTrain(id).world) cars.push(p);
  const b = w.director.bounds;
  let best = null;
  for (let i = 0; i <= 20; i++)
    for (let j = 0; j <= 20; j++) {
      const x = b.x0 + ((b.x1 - b.x0) * i) / 20;
      const z = b.z0 + ((b.z1 - b.z0) * j) / 20;
      const d = Math.min(...cars.map((c) => Math.hypot(c.x - x, c.z - z)));
      if (!best || d > best.d) best = { x, z, d };
    }
  const t = new w.camera.position.constructor(best.x, 0, best.z);
  const dir = w.camera.position.clone().sub(w.controls.target).normalize();
  w.controls.target.copy(t);
  w.camera.position.copy(t).addScaledVector(dir, 1500);
  w.camera.lookAt(t);
  w.controls.update?.();
  w.invalidate();
});
await page.waitForTimeout(4000);
results.states.push(await measure("away"));
await shot("away");
// 5. Gestures, paused, from the opening view: a finger's drags (pan), then wheel steps in and out (zoom), at a
// finger's pace (a pointer move every 16 ms, a wheel step every 120 ms). As `run.mjs`'s pan, split in two and paced.
const fromOpening = async () => {
  await page.evaluate((o) => {
    const w = window.woodrail;
    w.paused = true;
    w.controls.target.fromArray(o.t);
    w.camera.position.fromArray(o.p);
    w.camera.lookAt(w.controls.target);
    w.controls.update?.();
    w.invalidate();
  }, opening);
  await page.waitForTimeout(3000);
};
const cx = 195;
const cy = 420;
await fromOpening();
results.states.push(
  await measure("pan", async () => {
    for (let k = 0; k < 4; k++) {
      await page.mouse.move(cx - 120, cy);
      await page.mouse.down();
      for (let i = 0; i <= 60; i++) {
        await page.mouse.move(cx - 120 + i * 4 * (k % 2 ? -1 : 1) + (k % 2 ? 240 : 0), cy + Math.sin(i / 10) * 80 * (k < 2 ? 1 : -1));
        await page.waitForTimeout(16);
      }
      await page.mouse.up();
      await page.waitForTimeout(300);
    }
    await page.waitForTimeout(1000);
  }),
);
await fromOpening();
results.states.push(
  await measure("zoom", async () => {
    await page.mouse.move(cx, cy);
    for (let k = 0; k < 24; k++) {
      await page.mouse.wheel(0, Math.floor(k / 6) % 2 ? 120 : -120);
      await page.waitForTimeout(120);
    }
    await page.waitForTimeout(1000);
  }),
);
if (OUT) writeFileSync(OUT, JSON.stringify(results, null, 1));
console.log("\ntrains running:", results.trainsRunning, "errors:", errors.length ? errors : "none");
await browser.close();
await server.close();
