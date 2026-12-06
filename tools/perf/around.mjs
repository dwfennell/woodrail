// How soon the land around the world (the plots for sale, drawn as they'd be if bought) is drawn after a map loads,
// on the perf harness's throttled phone page (390×844, DPR 2, CPU 4×), from the build (`npm run build` first):
// `node tools/perf/around.mjs [--map late|fresh|both] [--out <dir>]`.
//
// Per map, two loads:
// 1. Left alone: time from ready to play to the first plot around drawn and to all of them; how many times the land
//    around was made (`aroundToken`: one per `prepareAround` run) and how many landscape views were built; long tasks,
//    the longest frame and main-thread time (% of wall, throttled) while it's made; then main-thread time idle after.
// 2. Add land opened straight after ready, and a far plot chosen by a tap on its badge: time from the tap to that plot
//    drawn.
// A plot counts as drawn when the landscape view shows it (`aroundShown`, or before that existed, in its `around`).
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { preview } from "vite";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const HERE = fileURLToPath(new URL(".", import.meta.url));
const arg = (name, d) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? d : process.argv[i + 1];
};
const WHICH = arg("map", "both");
/** A build elsewhere (`--dist <dir>`: say, main's, kept to measure against), else `dist`. */
const DIST = arg("dist", null);
/** Only the left-alone load, or only the one where a plot is chosen (`--only alone|choose`). */
const ONLY = arg("only", null);
/** A CPU profile of the stretch from ready to all of it drawn (`--profile`): its top functions printed, the profile kept. */
const PROFILE = process.argv.includes("--profile");
const OUT = arg("out", `perf-out/around-${Date.now()}`);
const LATE = readFileSync(`${ROOT}/docs/agents/reports/2026-12-06-warehouse-lines-here.txt`, "utf8").trim();
/** The late map's far plot: the old harbour, a river and hills (the Add land framing QA). */
const LATE_PLOT = { px: -2, pz: -2 };
mkdirSync(OUT, { recursive: true });

const server = await preview({ root: ROOT, preview: { port: 0 }, logLevel: "warn", ...(DIST ? { build: { outDir: DIST } } : {}) });
const BASE = server.resolvedUrls.local[0];
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium",
  headless: false,
  args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const INSTRUMENT = readFileSync(`${HERE}/instrument.js`, "utf8");
const r0 = (x) => (x === null || x === undefined ? null : Math.round(x));
const r1 = (x) => (x === null || x === undefined ? null : Math.round(x * 10) / 10);

// Page side: from ready to play, every 100 ms, which plots around are drawn; long tasks and frames recorded throughout.
const WATCH = () => {
  const W = (window.__around = { first: null, all: null, views: 0, tokens: null, plots: 0, chosen: null, chosenAt: null, chosenDrawn: null });
  const shown = (v, px, pz) => (v.aroundShown ? v.aroundShown(px, pz) : (v.around ?? []).some((a) => a.px === px && a.pz === pz));
  let lastView = null;
  let token0 = null;
  const tick = async () => {
    const w = window.woodrail;
    const P = window.__perf;
    if (!w?.landscapeView || P?.readyAt === null || P?.readyAt === undefined) return;
    P.rec = true;
    const v = w.landscapeView;
    if (v !== lastView) {
      lastView = v;
      W.views++;
    }
    if (token0 === null) token0 = w.aroundToken ?? 0;
    W.tokens = (w.aroundToken ?? 0) - token0;
    W.runs = w.aroundToken ?? 0;
    // (Drawn: what the view shows of the land around. All: nothing more being made, and some shown.)
    const n = v.aroundShownCount ? v.aroundShownCount() : (v.around ?? []).length;
    W.plots = Math.max(W.plots, n);
    const t = performance.now();
    if (n > 0 && W.first === null) W.first = t;
    if (n > 0 && !w.aroundPreparing && W.all === null) W.all = t;
    if (W.all !== null && w.aroundPreparing) W.all = null;
    if (W.chosen && W.chosenDrawn === null && shown(v, W.chosen.px, W.chosen.pz)) W.chosenDrawn = t;
  };
  setInterval(() => void tick(), 100);
};

/** The top functions of a CPU profile by total (inclusive) time, in ms. */
function topSelf(profile, n = 25) {
  const byId = new Map(profile.nodes.map((x) => [x.id, x]));
  const parent = new Map();
  for (const x of profile.nodes) for (const c of x.children ?? []) parent.set(c, x.id);
  const total = new Map();
  const label = (x) => `${x.callFrame.functionName || "(anon)"} ${x.callFrame.url.split("/").pop()}:${x.callFrame.lineNumber + 1}`;
  profile.samples.forEach((id, i) => {
    const ms = (profile.timeDeltas[i] ?? 0) / 1000;
    const seen = new Set();
    for (let at = id; at !== undefined; at = parent.get(at)) {
      const l = label(byId.get(at));
      if (seen.has(l)) continue;
      seen.add(l);
      total.set(l, (total.get(l) ?? 0) + ms);
    }
  });
  return [...total].sort((a, b) => b[1] - a[1]).slice(0, n).map(([l, ms]) => `${Math.round(ms)} ${l}`);
}

async function measure(map, choose) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem("woodrail.helpSeen", "1");
    localStorage.setItem("woodrail.stats.asked", "1");
  });
  await page.addInitScript(INSTRUMENT);
  await page.addInitScript(WATCH);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]));
  await page.goto(map === "late" ? `${BASE}?dev#load=${encodeURIComponent(LATE)}` : `${BASE}?dev`);
  await page.waitForFunction(() => window.woodrail?.title && (window.woodrail.title.shown || window.__perf.readyAt !== null), null, { timeout: 300000 });
  if (map === "fresh")
    await page.evaluate(() => {
      if (!window.woodrail.title.shown) return;
      [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.offsetParent && x.classList.contains("primary"))?.click();
      document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click();
      document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click();
    });
  await page.waitForFunction(() => window.__perf.readyAt !== null, null, { timeout: 300000 });
  if (PROFILE) {
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 1000 });
    await cdp.send("Profiler.start");
  }
  const m0 = await metrics();
  const readyAt = await page.evaluate(() => window.__perf.readyAt);
  const result = { map, errors };
  if (choose) {
    await page.keyboard.press("Escape");
    await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.title === "Choose land to add to the map")?.click());
    await page.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 120000, polling: 100 });
    const pick = await page.evaluate((late) => {
      const w = window.woodrail;
      const r = w.canvas.getBoundingClientRect();
      const room = w.director.roomOf?.() ?? { left: 0, top: 0, right: r.width, bottom: r.height };
      const V = w.camera.position.constructor;
      const W = 2232;
      const D = 1656;
      // (The plots for sale: their badges.)
      const sale = w.landscapeView.saleGroup.children.filter((c) => c.isSprite).map((c) => ({ px: Math.round(c.position.x / W - 0.5), pz: Math.round(c.position.z / D - 0.5) }));
      const on = sale
        .map((p) => {
          const v = new V((p.px + 0.5) * W, 320, (p.pz + 0.5) * D).project(w.camera);
          const x = ((v.x + 1) / 2) * r.width;
          const y = ((1 - v.y) / 2) * r.height;
          const far = Math.hypot((p.px + 0.5) * W - w.camera.position.x, (p.pz + 0.5) * D - w.camera.position.z);
          return { ...p, x, y, far, in: v.z < 1 && x > room.left + 20 && x < room.right - 20 && y > room.top + 20 && y < room.bottom - 20 };
        })
        .filter((p) => p.in)
        .sort((a, b) => b.far - a.far);
      return on.find((p) => late && p.px === -2 && p.pz === -2) ?? on[0] ?? null;
    }, map === "late");
    if (!pick) {
      result.chosen = { error: "no plot badge on screen" };
    } else {
      await page.evaluate((p) => Object.assign(window.__around, { chosen: { px: p.px, pz: p.pz }, chosenAt: performance.now() }), pick);
      await page.touchscreen.tap(pick.x, pick.y);
      await page.waitForFunction(() => window.__around.chosenDrawn !== null, null, { timeout: 400000, polling: 200 }).catch(() => {});
      const c = await page.evaluate(() => window.__around);
      result.chosen = { plot: [pick.px, pick.pz], sinceReadyAtTapS: r1((c.chosenAt - readyAt) / 1000), tapToDrawnS: c.chosenDrawn === null ? null : r1((c.chosenDrawn - c.chosenAt) / 1000) };
    }
    if (LATE_PLOT && map === "late" && pick && (pick.px !== LATE_PLOT.px || pick.pz !== LATE_PLOT.pz)) result.chosen.note = "the harbour plot's badge wasn't on screen: the farthest one was chosen";
  }
  await page.waitForFunction(() => window.__around.all !== null, null, { timeout: 600000, polling: 500 }).catch(() => {});
  const m1 = await metrics();
  if (PROFILE) {
    const { profile } = await cdp.send("Profiler.stop");
    writeFileSync(`${OUT}/${map}-${choose ? "choose" : "alone"}.cpuprofile`, JSON.stringify(profile));
    result.profile = topSelf(profile);
  }
  const p = await page.evaluate(() => ({ W: window.__around, P: { longtasks: window.__perf.longtasks, raf: window.__perf.raf } }));
  // (Dev timing of each kind of slice, if the build has it.)
  result.slices = await page.evaluate(() => {
    const by = {};
    for (const [k, ms] of globalThis.__slices ?? []) {
      const b = (by[k] ??= { n: 0, total: 0, max: 0 });
      b.n++;
      b.total += ms;
      b.max = Math.max(b.max, ms);
    }
    for (const b of Object.values(by)) (b.total = Math.round(b.total)), (b.max = Math.round(b.max));
    return by;
  });
  const end = p.W.all ?? performance.now();
  const during = (t) => t >= readyAt && t <= end;
  const lt = p.P.longtasks.filter((x) => during(x[0]));
  const frames = p.P.raf.filter((x) => during(x[0]) && x[2] > 0).map((x) => x[1]);
  const wall = (end - readyAt) / 1000;
  result.around = {
    plots: p.W.plots,
    firstS: p.W.first === null ? null : r1((p.W.first - readyAt) / 1000),
    allS: p.W.all === null ? null : r1((p.W.all - readyAt) / 1000),
    made: p.W.tokens,
    runs: p.W.runs,
    views: p.W.views,
    longTasks: lt.length,
    longestTaskMs: r0(Math.max(0, ...lt.map((x) => x[1]))),
    longTaskMs: r0(lt.reduce((s, x) => s + x[1], 0)),
    framesDrawn: frames.length,
    longestFrameMs: r0(Math.max(0, ...frames)),
    mainThreadPct: r1(((m1.TaskDuration - m0.TaskDuration) / wall) * 100),
  };
  // Idle after: nothing touched, the land around drawn.
  if (!choose) {
    await page.waitForTimeout(3000);
    const i0 = await metrics();
    const f0 = await page.evaluate(() => window.woodrail.framesDrawn);
    await page.waitForTimeout(10000);
    const i1 = await metrics();
    const f1 = await page.evaluate(() => window.woodrail.framesDrawn);
    result.idleAfter = { mainThreadPct: r1(((i1.TaskDuration - i0.TaskDuration) / 10) * 100), framesDrawn: f1 - f0 };
  }
  await ctx.close();
  return result;
}

const results = [];
for (const map of WHICH === "both" ? ["late", "fresh"] : [WHICH]) {
  for (const choose of ONLY === "alone" ? [false] : ONLY === "choose" ? [true] : [false, true]) {
    const r = await measure(map, choose);
    console.log(JSON.stringify(r));
    results.push(r);
  }
}
writeFileSync(`${OUT}/around.json`, JSON.stringify(results, null, 2));
await browser.close();
await server.close();
