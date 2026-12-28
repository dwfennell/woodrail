// Plots for sale drawn soon after a load (the coordinator, 2026-12-06: the land around stayed bare until every plot
// was made and swapped in together, about 75 s on SwiftShader for the late map's 29). On the user's late map, on a
// phone, by taps, straight after it loads:
//   1. Add land opens.
//   2. Chosen first: a plot for sale not drawn yet, chosen by a tap on its badge, is drawn within the bound of the tap
//      (`BOUND_S`, or `BOUND_FRAMES` of the page's drawn frames where they're slow),
//      while the rest of the land around is still being made (ahead of them, not in turn).
//   3. The old harbour's plot (-2, -2: far from the start, a harbour, a river and hills), chosen by a tap on its badge,
//      is drawn within the bound as it would be if bought (the payoff): the plot shown in the land around, its harbour
//      ruin built (the ruins view's tile for it, as land around), and its river's felt drawn.
//   4. The land around is made once: all 37 plots drawn in the end, and not made again for the same map
//      (`aroundToken` steps once a load).
// Times are the page's own clock, from the tap's pointerdown: a busy page answers the test late, not the player.
// Pictures go to the out dir (default e2e-out/plots-ready).
//
// Usage: node tools/e2e/plots-ready.mjs [out-dir]
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { shot } from "../../scripts/e2e/lib/shot.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/plots-ready";
mkdirSync(OUT, { recursive: true });
const USER_MAP = readFileSync(`${ROOT}/docs/agents/reports/2026-12-06-warehouse-lines-here.txt`, "utf8").trim();
/** The old harbour's plot: far from the start, with a harbour, a river and hills. */
const PLOT = { px: -2, pz: -2 };
/**
 * The chosen plot is drawn within this long of the tap (s, the page's clock), or `BOUND_FRAMES` of this page's drawn
 * frames if that's longer. Measured on the dev server (SwiftShader, no throttling): 2.8 s, where before it waited for
 * all of its then 29 plots, about 75 s; set at about three and a half times that, to still fail if it's made in turn again.
 */
const BOUND_S = 10;
/**
 * …or this many of the page's drawn frames, on a machine where they're slow. Headless Chrome composites in software:
 * each drawn frame's commit reads the WebGL canvas back and waits for SwiftShader to finish it (a trace: ~0.85 s of each
 * ~0.95 s frame here in `GLES2::ReadPixels`), so on a loaded CI runner a frame of the late map, zoomed out over a plot,
 * takes seconds, and the tap, the glide and the plot drawn are two or three of them (CI, 2026-12-09: 13.4 s, the plot
 * drawn before its tap, no frame for all of it, no shader made). A phone composites on its GPU. Made in turn, as before,
 * is tens of frames: still a failure.
 */
const BOUND_FRAMES = 6;
/**
 * This page's time per drawn frame (ms) just before `tap` (the page's clock), from the drawn frames noted since the
 * load (`notePace`): the median of the last five gaps between them in the minute before it, or null with fewer than
 * two. (CI drew a frame every 4 to 6 s: an 8 s window held fewer than three.) The machine's speed, for the bound, taken
 * from what was drawn anyway, not from a wait (the land around would go on being made meanwhile).
 */
const framePace = (tap) =>
  p.evaluate((tap) => {
    const ts = window.__drawn.filter((t) => t < tap && t > tap - 60000).slice(-6);
    const gaps = ts.slice(1).map((t, i) => t - ts[i]).sort((a, b) => a - b);
    return gaps.length >= 2 ? Math.round(gaps[gaps.length >> 1]) : null;
  }, tap);
/** Note when each frame is drawn (`framesDrawn` stepping), watched each animation frame (a timer would starve). */
const notePace = () =>
  p.evaluate(() => {
    const w = window.woodrail;
    const drawn = (window.__drawn = []);
    let f = w.framesDrawn;
    const look = (t) => {
      if (w.framesDrawn !== f) {
        f = w.framesDrawn;
        drawn.push(t);
        if (drawn.length > 200) drawn.shift();
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
/** The bound (s) for a page drawing a frame every `ms` (null: not measured, `BOUND_S`). */
const boundFor = (ms) => Math.max(BOUND_S, ms === null ? 0 : Math.round(BOUND_FRAMES * ms) / 1000);
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5476, strictPort: false }, logLevel: "error" });
await server.listen();
await server.warmupRequest("/src/main.ts");
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const errors = [];
let failures = 0;
const check = (what, ok, detail = "") => {
  if (!ok) failures++;
  console.log(ok ? "PASS" : "FAIL", what, ok ? "" : detail);
};

const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const p = await ctx.newPage();
p.on("pageerror", (e) => errors.push(e.message));
await p.addInitScript(() => {
  localStorage.setItem("woodrail.helpSeen", "1");
  localStorage.setItem("woodrail.stats.asked", "1");
});
await p.goto(`${PAGE}#load=${encodeURIComponent(USER_MAP)}`);
await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 300000 });
const runs0 = await p.evaluate(() => window.woodrail.aroundToken);
await notePace();

// 1. Straight after the load: Add land (by its button, or on a phone ☰ and then it), and the harbour plot's badge.
await p.keyboard.press("Escape");
const tapButton = async (title) => {
  const box = await p.evaluate((title) => {
    const el = [...document.querySelectorAll("button")].find((e) => (e.title === title || e.getAttribute("aria-label") === title) && e.getBoundingClientRect().width > 0 && !e.closest("[hidden]"));
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, title);
  if (!box) return false;
  await p.touchscreen.tap(box.x, box.y);
  await p.waitForTimeout(400);
  return true;
};
const cardOpen = () => p.evaluate(() => !!document.querySelector(".land-card") && !document.querySelector(".land-card").hidden);
// (A toast over the top bar can take the first tap: again till the card is open.)
for (let k = 0; k < 4 && !(await cardOpen()); k++) {
  if (!(await tapButton("Choose land to add to the map"))) {
    await tapButton("Menu");
    await tapButton("Choose land to add to the map");
  }
  await p.waitForTimeout(600);
}
check("Add land opens straight after the map loads", await cardOpen());
await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 120000, polling: 100 });
// 2. Chosen first: a plot for sale not drawn yet (glided to if need be, as a player pans there), chosen straight away,
// is drawn ahead of the rest, within the bound (timed by the page's own clock: a busy page answers the test late).
const badgeOf = () =>
  p.evaluate(() => {
    const w = window.woodrail;
    const r = w.canvas.getBoundingClientRect();
    const room = w.director.roomOf();
    const V = w.camera.position.constructor;
    const all = w.landscapeView.saleGroup.children
      .filter((c) => c.isSprite)
      .map((c) => {
        const px = Math.round(c.position.x / 2232 - 0.5);
        const pz = Math.round(c.position.z / 1656 - 0.5);
        const v = new V(c.position.x, c.position.y, c.position.z).project(w.camera);
        const x = ((v.x + 1) / 2) * r.width;
        const y = ((1 - v.y) / 2) * r.height;
        return { px, pz, x: r.left + x, y: r.top + y, in: v.z < 1 && x > room.left + 24 && x < room.right - 24 && y > room.top + 24 && y < room.bottom - 24, drawn: w.landscapeView.aroundShown(px, pz) };
      })
      .filter((q) => !q.drawn);
    return all.find((q) => q.in) ?? all[0] ?? null;
  });
let other = await badgeOf();
if (other && !other.in) {
  await p.evaluate(({ px, pz }) => {
    const w = window.woodrail;
    w.director.glideTo(new w.camera.position.constructor((px + 0.5) * 2232, 320, (pz + 0.5) * 1656), 9000, { duration: 0.2, inRoom: true });
  }, other);
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 120000, polling: 100 });
  const again = await badgeOf();
  other = again?.in ? again : null;
}
if (other && (await p.evaluate(() => window.woodrail.aroundPreparing))) {
  await p.evaluate(({ px, pz }) => {
    const W = (window.__other = { tap: null, px, pz, at: null, preparing: null });
    window.addEventListener("pointerdown", (e) => (W.tap ??= e.timeStamp), { capture: true, once: true });
    // (Looked at each animation frame, as the game draws: a timer starves while frames are slow, as on CI, and would
    // time the test's own lateness.)
    const look = () => {
      if (W.tap !== null && window.woodrail.landscapeView.aroundShown(px, pz)) {
        W.at = performance.now() - W.tap;
        W.preparing = window.woodrail.aroundPreparing;
      } else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, other);
  await p.touchscreen.tap(other.x, other.y);
  await p.waitForFunction(() => window.__other.at !== null, null, { timeout: BOUND_S * 1000 * 30, polling: 500 }).catch(() => {});
  const o = await p.evaluate(() => window.__other);
  const pace2 = await framePace(o.tap ?? Number.POSITIVE_INFINITY);
  const bound2 = boundFor(pace2);
  const s2 = o.at === null ? null : Math.round(o.at) / 1000;
  console.log("  a plot not drawn at its tap:", JSON.stringify({ plot: [other.px, other.pz], s: s2, preparing: o.preparing }));
  check(`a plot not drawn yet, chosen, is drawn within ${bound2} s of the tap (took ${s2} s), ahead of the rest`, s2 !== null && s2 <= bound2 && o.preparing === true, JSON.stringify({ ...o, msPerFrame: pace2 }));
} else console.log("  (every plot for sale drawn already, or none on screen: no second plot chosen)");

// 3. The harbour plot (far from the start: a harbour, a river and hills), by a tap on its badge.
// (If its badge isn't on screen, the camera's taken to it, as a player would pan there.)
const badge = async () =>
  p.evaluate(({ px, pz }) => {
    const w = window.woodrail;
    const r = w.canvas.getBoundingClientRect();
    const room = w.director.roomOf();
    const v = new w.camera.position.constructor((px + 0.5) * 2232, 320, (pz + 0.5) * 1656).project(w.camera);
    const x = ((v.x + 1) / 2) * r.width;
    const y = ((1 - v.y) / 2) * r.height;
    return { x: r.left + x, y: r.top + y, in: v.z < 1 && x > room.left + 24 && x < room.right - 24 && y > room.top + 24 && y < room.bottom - 24 };
  }, PLOT);
let at = await badge();
if (!at.in) {
  await p.evaluate(({ px, pz }) => {
    const w = window.woodrail;
    w.director.glideTo(new w.camera.position.constructor((px + 0.5) * 2232, 320, (pz + 0.5) * 1656), 9000, { duration: 0.2, inRoom: true });
  }, PLOT);
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 120000, polling: 100 });
  at = await badge();
}
check("the harbour plot's + badge is on screen above the card", at.in, JSON.stringify(at));
const before = await p.evaluate(({ px, pz }) => ({ drawn: window.woodrail.landscapeView.aroundShown(px, pz), shown: window.woodrail.landscapeView.aroundShownCount(), preparing: window.woodrail.aroundPreparing }), PLOT);
console.log("  at the tap:", JSON.stringify(before));
// (The page's own clock: when it saw the tap, and when each part was first drawn, watched from inside.)
await p.evaluate(async ({ px, pz }) => {
  const w = window.woodrail;
  const { landForSale } = await import("/src/game/world.ts");
  const { tileAt } = await import("/src/render/dressing/tiles.ts");
  const { SURF_RIVER } = await import("/src/landscape/index.ts");
  // (For the log: what ran long around the tap: the game's frame, the land around's pieces, the ruins, timed in place.)
  const long = (window.__long = []);
  const time = (o, name, label) => {
    const f = o[name].bind(o);
    o[name] = (...a) => {
      const t = performance.now();
      try {
        return f(...a);
      } finally {
        const d = performance.now() - t;
        if (d > 250) long.push([t, label, d]);
      }
    };
  };
  for (const [o, name, label] of [[w, "frame", "frame"], [w, "syncRuins", "ruins"], [w.landscapeView, "prepareAround", "scenery"], [w.landscapeView, "warmAround", "felt"], [w.landscapeView, "showAround", "draw"], [w.landscapeView, "prepareBackdrop", "backdrop"], [w.renderer, "render", "render"]]) time(o, name, label);
  // (And the frames' pace before the tap, and the main thread's long tasks: a gap with the thread idle is the GPU's.)
  const beats = (window.__beats = []);
  const beat = (t) => {
    beats.push(t);
    if (beats.length > 400) beats.shift();
    requestAnimationFrame(beat);
  };
  requestAnimationFrame(beat);
  const busy = (window.__busy = []);
  new PerformanceObserver((l) => {
    for (const e of l.getEntries()) busy.push([e.startTime, e.duration]);
  }).observe({ type: "longtask" });
  const W = (window.__plot = { tap: null, seen: {}, preparingWhenDrawn: null, last: null, gap: 0, gapAt: null, programs: w.renderer.info.programs?.length ?? null, programsSeen: null });
  window.addEventListener("pointerdown", (e) => (W.tap ??= e.timeStamp), { capture: true });
  const land = landForSale(w.world.landscape, px, pz);
  const harbour = (land.sites ?? []).find((s) => s.role === "harbour");
  const g = land.grid;
  let cell = null;
  g.forEachCell((i, c, r) => {
    if (!cell && g.surface[i] === SURF_RIVER) cell = { x: g.centreX(c), z: g.centreZ(r) };
  });
  const look = () => {
    const v = w.landscapeView;
    const tile = cell ? v.feltTiles.river.get(tileAt(cell.x, cell.z)) : null;
    let river = false;
    if (tile?.geometry) v.feltGroup.traverse((o) => (river ||= o.isMesh && o.geometry === tile.geometry));
    const now = { shown: v.aroundShown(px, pz), ruin: !!harbour && [...w.ruinsView.tiles.values()].some((t) => t.key.includes(`harbour@${harbour.centre.x},${harbour.centre.z},`) && t.key.includes("+")), river };
    for (const [k, on] of Object.entries(now)) if (on && W.tap !== null) W.seen[k] ??= performance.now();
    if (now.shown && W.tap !== null) W.preparingWhenDrawn ??= w.aroundPreparing;
    // (For the log: the longest wait between frames since the tap, and the shader programs made meanwhile.)
    const t = performance.now();
    if (W.tap !== null) {
      const from = W.last ?? W.tap;
      if (t - from > W.gap) [W.gap, W.gapAt] = [t - from, from - W.tap];
      W.last = t;
      if (now.shown) W.programsSeen ??= w.renderer.info.programs?.length ?? null;
    }
    if (!["shown", "ruin", "river"].every((k) => W.seen[k] !== undefined)) requestAnimationFrame(look);
  };
  // (Each animation frame, as the game draws: a timer starves while frames are slow, as on CI.)
  requestAnimationFrame(look);
}, PLOT);
await p.touchscreen.tap(at.x, at.y);
await p.waitForFunction(() => !!document.querySelector(".land-card .land-facts"), null, { timeout: 30000, polling: 100 }).catch(() => {});
const facts = await p.evaluate(() => document.querySelector(".land-card .land-facts")?.textContent ?? "");
check("the card says what's on it: an old harbour and a river", /old harbour/i.test(facts) && /river/i.test(facts), facts);

// …drawn: in the land around, its harbour ruin built, its river's felt drawn. Timed by the page's own clock (from the
// tap's pointerdown to the first look that saw each): a busy page answers the test late, not the player.
await p.waitForFunction(() => ["shown", "ruin", "river"].every((k) => window.__plot.seen[k] !== undefined), null, { timeout: BOUND_S * 1000 * 30, polling: 500 }).catch(() => {});
const pace3 = await framePace(await p.evaluate(() => window.__plot.tap ?? Number.POSITIVE_INFINITY));
const bound3 = boundFor(pace3);
console.log("  the page's time per drawn frame before the tap (ms):", pace3, "so the bound:", bound3, "s");
const got = await p.evaluate(() => {
  const W = window.__plot;
  const at = (k) => (W.seen[k] === undefined ? null : Math.round(W.seen[k] - W.tap) / 1000);
  return { shown: at("shown"), ruin: at("ruin"), river: at("river"), preparing: window.woodrail.aroundPreparing, preparingWhenDrawn: W.preparingWhenDrawn, longestFrameGap: Math.round(W.gap) / 1000, gapFrom: Math.round(W.gapAt) / 1000, programs: [W.programs, W.programsSeen] };
});
const took = Math.max(got.shown ?? Infinity, got.ruin ?? Infinity, got.river ?? Infinity);
const longs = await p.evaluate(() => window.__long.filter(([t]) => t > window.__plot.tap - 5000 && t < window.__plot.tap + 30000).map(([t, what, d]) => `${what} ${((t - window.__plot.tap) / 1000).toFixed(2)}s +${(d / 1000).toFixed(2)}s`));
console.log("  long around the tap (from the tap):", longs.join(", ") || "none");
const pace = await p.evaluate((took) => {
  const { tap } = window.__plot;
  const before = window.__beats.filter((t) => t < tap && t > tap - 8000);
  const gaps = before.slice(1).map((t, i) => t - before[i]).sort((a, b) => a - b);
  const end = tap + took * 1000;
  const busyMs = window.__busy.reduce((m, [t, d]) => m + Math.max(0, Math.min(t + d, end) - Math.max(t, tap)), 0);
  return { framesBefore: gaps.length, medianFrameBefore: Math.round(gaps[gaps.length >> 1] ?? -1), worstBefore: Math.round(gaps.at(-1) ?? -1), mainThreadBusyAfterTap: Math.round(busyMs) };
}, Number.isFinite(took) ? took : 30);
console.log("  frames before the tap, and the main thread after it (ms):", JSON.stringify(pace));
console.log("  drawn after the tap (s, the page's clock):", JSON.stringify(got));
check(`the chosen plot is drawn within ${bound3} s of the tap (took ${took} s)`, got.shown !== null && took <= bound3, JSON.stringify({ ...got, msPerFrame: pace3 }));
check("…its harbour ruin is built, as land around", got.ruin !== null, JSON.stringify(got));
check("…its river's felt is drawn", got.river !== null, JSON.stringify(got));
await p.waitForTimeout(800);
await shot(p, `${OUT}/1-chosen-drawn.png`);

// (Chosen first, when it wasn't drawn at the tap: drawn while the rest of the land around was still being made.)
if (!before.drawn) check("…drawn ahead of the rest: the land around was still being made", got.preparingWhenDrawn === true, JSON.stringify(got));
else console.log("  (it was drawn before its tap: chosen first is step 2's)");

// 4. Made once for the load: all of it drawn, the land around not made again. (37 plots: 29 within a plot of its land,
// and a row of 8 more out to the far side of the far shore, `plotsAround`.)
await p.waitForFunction(() => !window.woodrail.aroundPreparing, null, { timeout: 600000, polling: 500 });
const end = await p.evaluate(() => ({ runs: window.woodrail.aroundToken, shown: window.woodrail.landscapeView.aroundShownCount() }));
check("all the land around is drawn in the end (37 plots)", end.shown === 37, JSON.stringify(end));
check("…made once since the map loaded, not again", end.runs === runs0, JSON.stringify({ runs0, ...end }));

check("no page errors", errors.length === 0, errors.slice(0, 5).join(" | "));
await b.close();
await server.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
