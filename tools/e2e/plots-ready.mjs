// Plots for sale drawn soon after a load (the coordinator, 2026-12-06: the land around stayed bare until every plot
// was made and swapped in together, about 75 s on SwiftShader for the late map's 29). On the user's late map, on a
// phone, by taps, straight after it loads:
//   1. Add land opens.
//   2. Chosen first: a plot for sale not drawn yet, chosen by a tap on its badge, is drawn within `BOUND_S` of the tap,
//      while the rest of the land around is still being made (ahead of them, not in turn).
//   3. The old harbour's plot (-2, -2: far from the start, a harbour, a river and hills), chosen by a tap on its badge,
//      is drawn within `BOUND_S` as it would be if bought (the payoff): the plot shown in the land around, its harbour
//      ruin built (the ruins view's tile for it, as land around), and its river's felt drawn.
//   4. The land around is made once: all 29 plots drawn in the end, and not made again for the same map
//      (`aroundToken` steps once a load).
// Times are the page's own clock, from the tap's pointerdown: a busy page answers the test late, not the player.
// Pictures go to the out dir (default e2e-out/plots-ready).
//
// Usage: node tools/e2e/plots-ready.mjs [out-dir]
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/plots-ready";
mkdirSync(OUT, { recursive: true });
const USER_MAP = readFileSync(`${ROOT}/docs/agents/reports/2026-12-06-warehouse-lines-here.txt`, "utf8").trim();
/** The old harbour's plot: far from the start, with a harbour, a river and hills. */
const PLOT = { px: -2, pz: -2 };
/**
 * The chosen plot is drawn within this long of the tap (s, the page's clock). Measured on the dev server (SwiftShader,
 * no throttling): 2.8 s, where before it waited for all 29 plots, about 75 s; set at about three and a half times that,
 * to hold on a slow runner and still fail if it's made in turn again.
 */
const BOUND_S = 10;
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
  await p.waitForFunction(() => window.__other.at !== null, null, { timeout: BOUND_S * 1000 * 10, polling: 500 }).catch(() => {});
  const o = await p.evaluate(() => window.__other);
  const s2 = o.at === null ? null : Math.round(o.at) / 1000;
  console.log("  a plot not drawn at its tap:", JSON.stringify({ plot: [other.px, other.pz], s: s2, preparing: o.preparing }));
  check(`a plot not drawn yet, chosen, is drawn within ${BOUND_S} s of the tap (took ${s2} s), ahead of the rest`, s2 !== null && s2 <= BOUND_S && o.preparing === true, JSON.stringify(o));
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
await p.waitForFunction(() => ["shown", "ruin", "river"].every((k) => window.__plot.seen[k] !== undefined), null, { timeout: BOUND_S * 1000 * 10, polling: 500 }).catch(() => {});
const got = await p.evaluate(() => {
  const W = window.__plot;
  const at = (k) => (W.seen[k] === undefined ? null : Math.round(W.seen[k] - W.tap) / 1000);
  return { shown: at("shown"), ruin: at("ruin"), river: at("river"), preparing: window.woodrail.aroundPreparing, preparingWhenDrawn: W.preparingWhenDrawn, longestFrameGap: Math.round(W.gap) / 1000, gapFrom: Math.round(W.gapAt) / 1000, programs: [W.programs, W.programsSeen] };
});
const took = Math.max(got.shown ?? Infinity, got.ruin ?? Infinity, got.river ?? Infinity);
console.log("  drawn after the tap (s, the page's clock):", JSON.stringify(got));
check(`the chosen plot is drawn within ${BOUND_S} s of the tap (took ${took} s)`, got.shown !== null && took <= BOUND_S, JSON.stringify(got));
check("…its harbour ruin is built, as land around", got.ruin !== null, JSON.stringify(got));
check("…its river's felt is drawn", got.river !== null, JSON.stringify(got));
await p.waitForTimeout(800);
await p.screenshot({ path: `${OUT}/1-chosen-drawn.png` });

// (Chosen first, when it wasn't drawn at the tap: drawn while the rest of the land around was still being made.)
if (!before.drawn) check("…drawn ahead of the rest: the land around was still being made", got.preparingWhenDrawn === true, JSON.stringify(got));
else console.log("  (it was drawn before its tap: chosen first is step 2's)");

// 4. Made once for the load: all of it drawn, the land around not made again.
await p.waitForFunction(() => !window.woodrail.aroundPreparing, null, { timeout: 600000, polling: 500 });
const end = await p.evaluate(() => ({ runs: window.woodrail.aroundToken, shown: window.woodrail.landscapeView.aroundShownCount() }));
check("all the land around is drawn in the end (29 plots)", end.shown === 29, JSON.stringify(end));
check("…made once since the map loaded, not again", end.runs === runs0, JSON.stringify({ runs0, ...end }));

check("no page errors", errors.length === 0, errors.slice(0, 5).join(" | "));
await b.close();
await server.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
