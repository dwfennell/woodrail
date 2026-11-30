// End-to-end seaport control (docs/superpowers/specs/2026-11-30-seaport-control.md), Game mode on a 390×844 phone
// with touch, headless, on the starter map (its coast plot's river runs into the sea):
//  1. keep: a harbour by the sea with planks and stone on its quay (as trains would leave them); its card's quay rows,
//     the planks' Export switch tapped off (Keep); the next boat takes the stone and pays for it, and leaves the planks
//     on the quay (the payoff: the coins, and the pile still there).
//  2. tug: a river landing up the river that runs into that sea, a tug at it; its route planned by taps (the boat's
//     card, the harbour tapped on the map: a stop, as it's on the same water), the landing's stop set to Drop and pick
//     up by taps on its chip; logs on the landing's jetty. The tug carries the kept planks up the river to the landing
//     (the payoff at the far end: the landing's pile, delivered by barge), and the logs down to the quay, where the
//     next boat sells them (the payoff: coins, the logs gone off the quay).
//
// Usage: npm run e2e:seaport [-- <out dir>]   (default out: e2e-out/seaport). Pictures of each moment in the out dir.
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { testClockIn } from "../../scripts/e2e/lib/fast.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/seaport";
mkdirSync(OUT, { recursive: true });
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5402, strictPort: false }, logLevel: "error" });
await server.listen();
await server.warmupRequest("/src/main.ts");
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
// (The test clock: the boats' runs wait on game time, and at a frame or two a second under SwiftShader a frame's 0.1 s
// step made 240 game seconds an hour of real time: a CI shard killed it at 20 min, mid-voyage. See lib/fast.mjs.)
testClockIn(b);
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
await ctx.addInitScript(() => {
  localStorage.setItem("woodrail.helpSeen", "1");
  window.__allClicks = 0;
  window.addEventListener("click", () => window.__allClicks++, { capture: true });
});
const p = await ctx.newPage();
const cdp = await ctx.newCDPSession(p);
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});
let failures = 0;
let passes = 0;
const check = (what, ok, detail = "") => {
  if (ok) passes++;
  else failures++;
  console.log(ok ? "PASS" : "FAIL", what, detail);
};
const shot = (n) => p.screenshot({ path: `${OUT}/${n}.jpg`, quality: 85, timeout: 120000 }).catch((e) => console.log(`(no picture ${n}: ${e.message.split("\n")[0]})`));
const frames = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const settle = () => p.evaluate(() => Promise.race([window.woodrail.settled(3), new Promise((r) => setTimeout(r, 20000))]));
const tapped = async (act) => {
  const before = await p.evaluate(() => window.__allClicks);
  await act();
  await p.waitForFunction((n) => window.__allClicks > n, before, { timeout: 30000 }).catch(() => {});
  await frames();
};
const touch = (type, x, y, t) => cdp.send("Input.dispatchTouchEvent", { type, timestamp: t, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
/** A world point's place on screen (CSS px). */
const screenOf = (v) =>
  p.evaluate((v) => {
    const w = window.woodrail;
    const c = new w.camera.position.constructor(v.x, v.y ?? 0, v.z).project(w.camera);
    const r = w.canvas.getBoundingClientRect();
    return [r.left + ((c.x + 1) / 2) * r.width, r.top + ((1 - c.y) / 2) * r.height];
  }, v);
/** The camera on a point, from overhead-ish (in the room above any card: `inRoom`). */
const look = async (v, dist = 1300) => {
  await p.evaluate(([v, dist]) => window.woodrail.director.glideTo(new window.woodrail.controls.target.constructor(v.x, 0, v.z), dist, { duration: 0.2, inRoom: true }), [v, dist]);
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
  await frames();
};
const tapWorld = async (v) => {
  const [x, y] = await screenOf(v);
  await tapped(() => p.touchscreen.tap(x, y));
};
/** A card button, once it's drawn and has stood still past the card tap guard. */
const tapButton = async (sel) => {
  await p.waitForFunction((sel) => [...document.querySelectorAll(sel)].some((e) => e.getBoundingClientRect().width > 0), sel, { timeout: 30000 });
  await frames();
  await p.waitForTimeout(400);
  // (Where it stands once it's stood still for a few animation frames: a card redrawn under the tap, a row added
  // above it, moves it, and a tap where it was lands on the row instead. Up to 5 s.)
  const [x, y] = await p.evaluate(async (sel) => {
    const at = () => {
      const r = [...document.querySelectorAll(sel)].find((e) => e.getBoundingClientRect().width > 0)?.getBoundingClientRect();
      return r ? [r.left + r.width / 2, r.top + r.height / 2] : [0, 0];
    };
    let last = at();
    for (let still = 0, t0 = performance.now(); still < 4 && performance.now() - t0 < 5000; ) {
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50)));
      const now = at();
      still = now[0] === last[0] && now[1] === last[1] ? still + 1 : 0;
      last = now;
    }
    return last;
  }, sel);
  await tapped(() => p.touchscreen.tap(x, y));
};
/** A tray tab, then a shelf on it, by their words. */
const openShelf = async (tab, shelf) => {
  await p.evaluate(() => window.woodrail.hud.hideCards());
  const t = await p.evaluate((tab) => {
    const e = [...document.querySelectorAll(".tabs button")].find((b) => b.textContent.includes(tab));
    const r = e.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  }, tab);
  await tapped(() => p.touchscreen.tap(...t));
  const back = await p.evaluate(() => {
    const e = [...document.querySelectorAll(".scroller .tray-item")].find((b) => b.querySelector(".label")?.textContent === "Back");
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  });
  if (back) await tapped(() => p.touchscreen.tap(...back));
  const s = await p.evaluate((shelf) => {
    const e = [...document.querySelectorAll(".scroller .tray-group")].find((b) => b.querySelector(".label")?.textContent === shelf);
    if (!e) return null;
    e.scrollIntoView({ inline: "center" });
    const r = e.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  }, shelf);
  if (!s) return false;
  await tapped(() => p.touchscreen.tap(...s));
  return true;
};
/** A tray item dragged out by a finger and let go over a world point (the piece's middle there). */
const dragOut = async (key, v, want = null) => {
  await p.evaluate((key) => document.querySelector(`.scroller .tray-item[data-key="${key}"]`)?.scrollIntoView({ inline: "center" }), key);
  await frames();
  const from = await p.evaluate((key) => {
    const e = document.querySelector(`.scroller .tray-item[data-key="${key}"]`);
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  }, key);
  if (!from) return false;
  let [tx, ty] = await screenOf(v);
  let t = Date.now() / 1000;
  await touch("touchStart", from[0], from[1], t);
  for (let k = 1; k <= 16; k++) await touch("touchMove", from[0] + ((tx - from[0]) * k) / 16, from[1] + ((ty - from[1]) * k) / 16, (t += 0.04));
  // (A moment held still over the spot: the ghost settles there.)
  for (let k = 0; k < 4; k++) await touch("touchMove", tx, ty, (t += 0.05));
  await frames();
  // (Held, the ghost sits off the finger: nudged, as a player does, until it stands where it's wanted.)
  for (let n = 0; want && n < 3; n++) {
    const at = await p.evaluate(() => window.woodrail.interaction.mode?.pose ?? null);
    if (!at) break;
    const dx = want.x - at.x;
    const dz = want.z - at.z;
    if (Math.hypot(dx, dz) < 6) break;
    v = { x: v.x + dx, z: v.z + dz };
    const [nx, ny] = await screenOf(v);
    for (let k = 1; k <= 6; k++) await touch("touchMove", tx + ((nx - tx) * k) / 6, ty + ((ny - ty) * k) / 6, (t += 0.04));
    for (let k = 0; k < 3; k++) await touch("touchMove", nx, ny, (t += 0.05));
    [tx, ty] = [nx, ny];
    await frames();
  }
  if (process.env.WATER_DEBUG) await shot(`debug-drag-${key.replace(/[:]/g, "_")}-${Date.now() % 100000}`);
  if (process.env.WATER_DEBUG) console.log("drop", key, v, await p.evaluate(() => { const m = window.woodrail.interaction.mode; return JSON.stringify({ kind: m.kind, pose: m.pose, snap: m.snap?.kind, blocked: m.blocked ?? null, hint: m.hint ?? null }); }));
  await touch("touchEnd", 0, 0, (t += 0.05));
  await settle();
  return true;
};
const pieceIds = (type) => p.evaluate((type) => [...window.woodrail.layout.pieceIds()].filter((id) => window.woodrail.layout.getPiece(id).type === type), type);
/** Eighth turns given to the tray's next piece so far (it keeps them from one drag to the next). */
let trayTurns = 0;
/** The tray's ↻ Turn chip tapped `n` times (an eighth of a turn each: the next piece out turns with it). */
const turnTray = async (n) => {
  for (let k = 0; k < n; k++) {
    trayTurns = (trayTurns + 1) % 8;
    const at = await p.evaluate(() => {
      const e = [...document.querySelectorAll(".tray button.chip")].find((b) => b.textContent.includes("↻"));
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2];
    });
    if (at) await tapped(() => p.touchscreen.tap(...at));
  }
};
const toast = () => p.evaluate(() => [...document.querySelectorAll(".toast")].map((t) => t.textContent).join(" | "));
/**
 * Game time passing (the page's own clock), up to `seconds` of it, till `done` is true in the page. Bounded in real time
 * too (four times the game time, at least 2 min): game time that stops or crawls fails the check, not the run.
 */
const playUntil = async (fn, arg, seconds) => {
  const t0 = await p.evaluate(() => window.woodrail.simSeconds);
  const until = Date.now() + Math.max(120, seconds * 4) * 1000;
  for (;;) {
    const r = await p.evaluate(fn, arg);
    if (r) return r;
    const t = await p.evaluate(() => window.woodrail.simSeconds);
    if (t - t0 > seconds) return null;
    if (Date.now() > until) {
      console.log(`(game time crawled: ${(t - t0).toFixed(1)} of ${seconds} s in ${Math.max(120, seconds * 4)} s)`);
      return null;
    }
    await p.waitForTimeout(1000);
  }
};

// A new game.
await p.goto(PAGE);
await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.classList.contains("primary")).click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 180000 });
await settle();
await p.keyboard.press("Escape");
await p.evaluate(() => document.querySelector(".coach:not([hidden]) .coach-skip")?.click());

// ——— Setup (not what's tested) ———
// The coast bought (as Add land would), Train routes, Cranes 1, River barges and Harbours learned (a shortcut to the
// state); a harbour by the sea put down (as the workshop's would be: placing it isn't what's tested), and a river
// landing up the river that runs into that sea (placing one is e2e:water's), on the same water as the harbour's quay.
const sea = await p.evaluate(async () => {
  const w = window.woodrail;
  const { plotsForSale, syncIndustries } = await import("/src/game/world.ts");
  const { siteWhy } = await import("/src/game/industries.ts");
  const { QUAY } = await import("/src/game/harbours.ts");
  const { LANDING_MOOR, mooring, waterAt } = await import("/src/game/boats.ts");
  const coast = w.world.landscape.coast;
  for (const q of plotsForSale(w.world.landscape)) if ((coast.side === "s" && q.pz === coast.plot) || (coast.side === "n" && q.pz === -coast.plot) || (coast.side === "e" && q.px === coast.plot) || (coast.side === "w" && q.px === -coast.plot)) w.unlockPlot(q.px, q.pz);
  for (const r of ["routes", "cranes1", "barges", "harbours"]) w.learn(r);
  w.progress().coins = 400;
  w.hud.setCoins(400);
  const g = w.world.landscape.grid;
  const land = w.world.landscape;
  const groundAt = (pose, t) => g.groundY(g.cellAtWorld(pose.x + Math.cos(pose.heading) * t, pose.z + Math.sin(pose.heading) * t));
  /** A pose whose (t, l) point is on this square, the piece standing back from it on the land. */
  const poseFor = (col, row, heading, t, l) => {
    const c = Math.cos(heading);
    const s = Math.sin(heading);
    return { x: g.centreX(col) - c * t + s * l, z: g.centreZ(row) - s * t - c * l, heading };
  };
  // The harbour: on a sea square whose water a river runs into (its tugs' mooring on that water).
  const rivers = new Set();
  for (let i = 0; i < g.cellCount; i++) if (g.surface[i] === 1) rivers.add(waterAt(land, { x: g.centreX(g.colOf(i)), z: g.centreZ(g.rowOf(i)) }));
  let harbour = null;
  for (let i = 0; i < g.cellCount && !harbour; i++) {
    if (g.surface[i] !== 5) continue;
    for (const heading of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const pose = poseFor(g.colOf(i), g.rowOf(i), heading, QUAY.t, QUAY.l);
      const under = g.cellAtWorld(pose.x + Math.cos(heading) * 108, pose.z + Math.sin(heading) * 108);
      if (under === -1 || g.surface[under] === 5 || g.surface[under] === 1) continue;
      if (siteWhy(land, "depot-harbour", pose) !== null || w.interaction.placeWhy("depot-harbour", pose, g.groundY(under), -1)) continue;
      if (!rivers.has(waterAt(land, { x: g.centreX(g.colOf(i)), z: g.centreZ(g.rowOf(i)) }))) continue;
      harbour = pose;
      break;
    }
  }
  if (!harbour) return { why: "no harbour site on water a river runs into" };
  const hid = w.editor().place("depot-harbour", harbour, groundAt(harbour, 108), false);
  syncIndustries(w.world, true);
  w.depotView.setWorld(w.economy, w.layout);
  const H = w.economy.depotAtPiece(hid).id;
  const moor = mooring(w.world, H);
  const water = waterAt(land, moor);
  // The landing: on a river square of that water, well up the river from the harbour, clear of other track.
  let landing = null;
  for (let i = 0; i < g.cellCount && !landing; i++) {
    if (g.surface[i] !== 1) continue;
    const at = { x: g.centreX(g.colOf(i)), z: g.centreZ(g.rowOf(i)) };
    if (waterAt(land, at) !== water || Math.hypot(at.x - moor.x, at.z - moor.z) < 1500) continue;
    for (const heading of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const pose = poseFor(g.colOf(i), g.rowOf(i), heading, LANDING_MOOR.t, LANDING_MOOR.l);
      if (siteWhy(land, "kit-landing", pose) !== null || w.interaction.placeWhy("kit-landing", pose, groundAt(pose, 108), -1)) continue;
      if (![...w.layout.pieceIds()].every((id) => Math.hypot(w.layout.getPiece(id).pose.x - pose.x, w.layout.getPiece(id).pose.z - pose.z) > 400)) continue;
      landing = pose;
      break;
    }
  }
  if (!landing) return { why: "no landing site up the river", water };
  const lid = w.editor().place("kit-landing", landing, groundAt(landing, 108), false);
  syncIndustries(w.world, true);
  w.depotView.setWorld(w.economy, w.layout);
  const L = w.economy.depotAtPiece(lid).id;
  const q = { x: harbour.x + Math.cos(harbour.heading) * QUAY.t - Math.sin(harbour.heading) * QUAY.l, z: harbour.z + Math.sin(harbour.heading) * QUAY.t + Math.cos(harbour.heading) * QUAY.l };
  const jetty = { x: landing.x + Math.cos(landing.heading) * 108 - Math.sin(landing.heading) * 45, z: landing.z + Math.sin(landing.heading) * 108 + Math.cos(landing.heading) * 45 };
  const yard = { x: harbour.x + Math.cos(harbour.heading) * 108 - Math.sin(harbour.heading) * 40, z: harbour.z + Math.sin(harbour.heading) * 108 + Math.cos(harbour.heading) * 40 };
  return { H, L, harbour, landing, quay: q, yard, jetty, moor: { x: moor.x, z: moor.z }, water, landWater: waterAt(land, mooring(w.world, L)) };
});
check("the coast bought, a harbour by the sea and a river landing up the river that runs into it", !!sea.H && sea.L !== undefined && sea.water === sea.landWater, JSON.stringify(sea));
if (!sea.H) throw new Error("no seaport");
const pileOf = (depot, kind) =>
  p.evaluate(
    async ([depot, kind]) => {
      const { CARGO } = await import("/src/economy/cargo.ts");
      return window.woodrail.economy.depot(depot).piles[CARGO[kind].index];
    },
    [depot, kind],
  );
const putOn = (depot, goods) =>
  p.evaluate(
    async ([depot, goods]) => {
      const { CARGO } = await import("/src/economy/cargo.ts");
      const d = window.woodrail.economy.depot(depot);
      for (const [k, n] of Object.entries(goods)) d.piles[CARGO[k].index] = n;
    },
    [depot, goods],
  );
const coins = () => p.evaluate(() => window.woodrail.progress().coins);

// ——— 1. Keep ——— (SEAPORT_SKIP_KEEP=1: on to the tug, for working on it.)
if (!process.env.SEAPORT_SKIP_KEEP) {
// Planks and stone on the quay (setup: as trains would leave them).
await putOn(sea.H, { planks: 6, stone: 4 });
// The harbour's card, by a tap on its yard.
await look(sea.yard, 1100);
await tapWorld({ ...sea.yard, y: 8 });
let rows = await p.waitForFunction(() => { const g = [...document.querySelectorAll(".depot-card:not([hidden]) .harbour-order-row")].map((r) => r.dataset.good); return g.length > 0 ? g : null; }, null, { timeout: 20000 }).then((h) => h.jsonValue()).catch(() => null);
if (!rows) {
  // (A tap that missed: again, on the yard's track.)
  await tapWorld({ x: sea.harbour.x + Math.cos(sea.harbour.heading) * 108, y: 4, z: sea.harbour.z + Math.sin(sea.harbour.heading) * 108 });
  rows = await p.waitForFunction(() => { const g = [...document.querySelectorAll(".depot-card:not([hidden]) .harbour-order-row")].map((r) => r.dataset.good); return g.length > 0 ? g : null; }, null, { timeout: 20000 }).then((h) => h.jsonValue()).catch(() => null);
}
check("a tap on the harbour opens its card, a row for each good on the quay (one list with the goods to import)", !!rows && rows.includes("planks") && rows.includes("stone"), JSON.stringify(rows));
const before = await p.evaluate(() => [...document.querySelectorAll(".depot-card:not([hidden]) .harbour-order-row")].map((r) => ({ good: r.dataset.good, last: r.lastElementChild?.classList.contains("quay-export") ?? false, on: r.querySelector(".quay-export")?.getAttribute("aria-checked"), quay: r.querySelector(".harbour-quay-n")?.textContent ?? "" })));
const row = (g) => before.find((r) => r.good === g);
check("…each good's Export switch last in its row and on to start with (everything exported, as before), the quay's count under its name", before.every((r) => r.last && r.on === "true") && row("planks")?.quay === "6 on the quay" && row("stone")?.quay === "4 on the quay", JSON.stringify(before));
await shot("1-harbour-card");
// (Scrolled into view as a finger would: the card scrolls.)
await p.evaluate(() => document.querySelector('.quay-export[data-good="planks"]')?.scrollIntoView({ block: "nearest" }));
await tapButton('.quay-export[data-good="planks"]');
const kept = await p.evaluate(async (H) => {
  const w = window.woodrail;
  return { kept: w.economy.quayKeeps(w.economy.depot(H), "planks"), stone: w.economy.quayKeeps(w.economy.depot(H), "stone"), switch: document.querySelector('.quay-export[data-good="planks"]')?.getAttribute("aria-checked") ?? null, line: document.querySelector(".harbour-export-line")?.textContent ?? null };
}, sea.H);
check("the planks' Export switch tapped off: kept on the quay, the stone still exported, the card saying so", kept.kept && !kept.stone && kept.switch === "false" && /only goods set to Export/.test(kept.line ?? ""), JSON.stringify(kept));
await shot("2-planks-kept");
// The card's fit on the phone: its rows within the card, nothing cut off, every switch a finger's size.
const fit = await p.evaluate(() => {
  const card = document.querySelector(".depot-card:not([hidden])")?.getBoundingClientRect();
  const out = [...document.querySelectorAll(".harbour-order-row, .harbour-order-heads, .quay-export")].map((e) => e.getBoundingClientRect()).filter((r) => !card || r.left < card.left - 0.5 || r.right > card.right + 0.5);
  const small = [...document.querySelectorAll(".quay-export")].map((e) => e.getBoundingClientRect()).filter((r) => r.height < 40 || r.width < 44);
  return { card: card && { left: card.left, right: card.right, width: card.width }, out: out.length, small: small.length, vw: innerWidth, page: document.documentElement.scrollWidth };
});
check("…the card's quay rows fit a 390 px phone: within the card, the switches finger-sized, no sideways scroll", fit.out === 0 && fit.small === 0 && fit.page <= fit.vw, JSON.stringify(fit));
// The next boat: takes the stone and pays, leaves the planks.
await p.evaluate(() => window.woodrail.hud.hideCards());
const coins0 = await coins();
const sold = await playUntil(
  async ([H, c0]) => {
    const { CARGO } = await import("/src/economy/cargo.ts");
    const d = window.woodrail.economy.depot(H);
    return d.piles[CARGO.stone.index] === 0 ? { planks: d.piles[CARGO.planks.index], coins: window.woodrail.progress().coins - c0 } : null;
  },
  [sea.H, coins0],
  240,
);
check("the next boat takes the stone and pays for it, and leaves the kept planks on the quay (the payoff)", !!sold && sold.planks === 6 && sold.coins > 0, JSON.stringify(sold));
await look(sea.quay, 1300);
await shot("3-boat-left-planks");

}

// ——— 2. Tug ———
if (process.env.SEAPORT_SKIP_KEEP) {
  await putOn(sea.H, { planks: 6 });
  await p.evaluate((H) => window.woodrail.economy.setQuayKeep(H, "planks", true), sea.H);
}
// A tug at the landing (setup: as a boatyard launches one, e2e:water's), and logs on its jetty (as a train would leave them).
const boatId = await p.evaluate((L) => window.woodrail.fleet.launch(L)?.id ?? null, sea.L);
check("a tug at the river landing", boatId !== null, String(boatId));
await putOn(sea.L, { log: 4 });
// Its card from the landing's (a tap on the jetty, then the boat's chip): no route yet, so planning starts.
// (Where a finger finds the landing: its jetty, else its yard, else its track.)
const along = (t, l) => ({ x: sea.landing.x + Math.cos(sea.landing.heading) * t - Math.sin(sea.landing.heading) * l, z: sea.landing.z + Math.sin(sea.landing.heading) * t + Math.cos(sea.landing.heading) * l });
for (const [t, l, y] of [[108, 45, 6], [108, 25, 6], [108, 0, 4], [60, 0, 4]]) {
  await p.evaluate(() => window.woodrail.hud.hideCards());
  await look(along(t, l), 1100);
  await tapWorld({ ...along(t, l), y });
  const ok = await p.waitForFunction(() => [...document.querySelectorAll(".landing-boat-chips .chip")].some((e) => e.getBoundingClientRect().width > 0), null, { timeout: 8000 }).then(() => true).catch(() => false);
  if (ok) break;
  await shot(`debug-landing-tap-${t}-${l}`);
}
// (Scrolled into view as a finger would: the landing's card scrolls, its boats at the foot.)
await p.evaluate(() => [...document.querySelectorAll(".landing-boat-chips .chip")].find((e) => e.getBoundingClientRect().width > 0)?.scrollIntoView({ block: "nearest" }));
await tapButton(".landing-boat-chips .chip");
const boatCardOk = await p.waitForSelector(".boat-card:not([hidden]) .route-plan", { timeout: 20000 }).then(() => true).catch(() => false);
if (!boatCardOk) {
  await shot("debug-boat-card");
  console.log("cards", await p.evaluate(() => [...document.querySelectorAll(".card:not([hidden]), .boat-card, .depot-card")].map((c) => `${c.className}|hidden=${c.hidden}|${c.textContent.slice(0, 80)}`).join(" || ")));
}
check("a tap on the tug's chip on the landing's card opens the tug's card", boatCardOk);
if (!boatCardOk) throw new Error("no boat card");
if (!(await p.evaluate(() => !!document.querySelector(".boat-card .route-plan.on")))) await tapButton(".boat-card .route-plan");
// The harbour tapped on the map: a stop (it's on the same water: the river runs into its sea).
await look(sea.yard, 1300);
await tapWorld({ ...sea.yard, y: 8 });
const stops = await playUntil(([id]) => window.woodrail.economy.boats.get(id)?.stops.length >= 2 ? window.woodrail.economy.boats.get(id).stops : null, [boatId], 10);
check("planning: the harbour tapped on the map is the tug's next stop (its river runs into the harbour's sea)", !!stops && stops[1]?.depotId === sea.H && stops[1].action === "both", JSON.stringify({ stops, toast: await toast() }));
await shot("4-route-to-harbour");
// The landing's stop to Drop and pick up, by taps on its chip (it starts as Pick up: Pick up → Only drop → Drop and pick up).
const actionOf = (i) => p.evaluate(([id, i]) => window.woodrail.economy.boats.get(id).stops[i].action, [boatId, i]);
for (let n = 0; n < 3 && (await actionOf(0)) !== "both"; n++) {
  await p.evaluate(() => document.querySelectorAll(".boat-card:not([hidden]) .boat-stop-action")[0]?.scrollIntoView({ block: "nearest" }));
  await tapButton(".boat-card:not([hidden]) .boat-stop .boat-stop-action");
}
check("…the landing's stop set to Drop and pick up by taps on its chip", (await actionOf(0)) === "both", await actionOf(0));
await tapButton(".boat-card .route-plan.on");
await p.evaluate(() => window.woodrail.hud.hideCards());
const delivered0 = await p.evaluate(() => window.woodrail.economy.boatDelivered);
// Down to the harbour (from the landing it was launched at): it picks up the kept planks there.
const atHarbour = await playUntil(
  async ([id, H]) => {
    const w = window.woodrail;
    const b = w.economy.boats.get(id);
    // (Held at the quay as it ties up, for its picture: its card's Stop, as a player would; the camera's glide runs
    // on game time, so the game itself isn't paused.)
    if (b.docked && b.stops[b.from].depotId === H && (b.load.planks ?? 0) > 0) {
      b.going = false;
      return { load: { ...b.load } };
    }
    return null;
  },
  [boatId, sea.H],
  400,
);
check("the tug sails down the river to the harbour and picks up the kept planks there", !!atHarbour && atHarbour.load.planks === 4, JSON.stringify(atHarbour));
// Tied up past the end of the quay, its barges on the water (the river's mouth behind it).
const tugAt = await p.evaluate((id) => {
  const w = window.woodrail;
  const [t] = w.fleet.poses(w.economy.boats.get(id), 0);
  return t ? { x: t.x, z: t.z } : null;
}, boatId);
await p.evaluate(() => window.woodrail.hud.hideCards());
// (Zoomed in where it is first: planning's framing left the camera far out, where the view is held to the middle of
// the table and a glide's goal at the land's edge is clamped short of the quay.)
await p.evaluate(() => window.woodrail.director.glideTo(window.woodrail.controls.target.clone(), 1500, { duration: 0.2 }));
await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
await frames();
await look(sea.yard, 1500);
await settle();
if (process.env.SEAPORT_DEBUG) console.log("camera", JSON.stringify({ tugAt, quay: sea.quay, target: await p.evaluate(() => { const t = window.woodrail.controls.target; return { x: t.x, z: t.z }; }), busy: await p.evaluate(() => window.woodrail.director.busy) }));
await shot("5-tug-at-harbour");
await p.evaluate((id) => (window.woodrail.economy.boats.get(id).going = true), boatId);
// Up the river to the landing: the planks delivered (the payoff at the far end), and the logs aboard for the sea.
const upRiver = await playUntil(
  async ([L, id, d0]) => {
    const { CARGO } = await import("/src/economy/cargo.ts");
    const w = window.woodrail;
    const n = w.economy.depot(L).piles[CARGO.planks.index];
    const b = w.economy.boats.get(id);
    return n > 0 && b.docked ? { planks: n, delivered: w.economy.boatDelivered - d0, load: { ...b.load } } : null;
  },
  [sea.L, boatId, delivered0],
  400,
);
check("…and carries them up the river to the landing, delivered by barge (the payoff at the far end), taking the logs aboard", !!upRiver && upRiver.planks === 4 && upRiver.delivered === 4 && upRiver.load.log === 4, JSON.stringify(upRiver));
await look(sea.jetty, 1000);
await shot("6-planks-at-landing");
// Back down: the logs off at the quay, and the next boat sells them (the payoff at the sea's end).
const dropped = await playUntil(
  async ([H, id]) => {
    const { CARGO } = await import("/src/economy/cargo.ts");
    const w = window.woodrail;
    const b = w.economy.boats.get(id);
    return b.docked && b.stops[b.from].depotId === H && !(b.load.log > 0) ? { logs: w.economy.depot(H).piles[CARGO.log.index], coins: w.progress().coins } : null;
  },
  [sea.H, boatId],
  400,
);
check("the tug takes the logs down to the quay and leaves them there", !!dropped, JSON.stringify(dropped));
const logsSold = await playUntil(
  async ([H, c0]) => {
    const { CARGO } = await import("/src/economy/cargo.ts");
    const w = window.woodrail;
    const d = w.economy.depot(H);
    return d.piles[CARGO.log.index] === 0 ? { coins: w.progress().coins - c0, planks: d.piles[CARGO.planks.index] } : null;
  },
  [sea.H, dropped?.coins ?? 0],
  260,
);
check("…and the next boat sells them (the payoff at the sea)", !!logsSold && logsSold.coins > 0, JSON.stringify(logsSold));

console.log(errors.length ? `page errors: ${errors.join(" / ")}` : "no page errors");
if (errors.length) failures++;
console.log(`${passes}/${passes + failures} passed`);
await b.close();
await server.close();
process.exit(failures ? 1 : 0);
