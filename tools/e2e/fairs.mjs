// End-to-end: town fairs (Game mode, a 390×844 phone with touch). Spec docs/superpowers/specs/2026-11-28-late-game-coin-sinks.md, C.
//
//   1. Setup (named shortcuts, not what's tested): Larkfield a City (deliveries written as trains would bring them, as
//      e2e:grand; treats and fairs open then), 2 000 coins. Its card opened on its station, as a tap on it does.
//   2. By taps: its Build tab, the Fair row's "Hold a fair · 1200 🪙" (44 px), tapped: 1 200 coins paid, the News says so,
//      bunting, a market stall and an ice cream kiosk stand by its station, the row says the fair is on, a 😊 more.
//   3. The payoff: a rider getting off at Larkfield pays twice the fare (the passengers' own hook, as a coach's rider
//      does), and Larkfield needs fewer goods to grow (its smile).
//   4. 0 frames drawn idle with the fair in view.
//   5. A month of game time on (the clock moved on: a setup shortcut): the stalls come down, the toast says so, the
//      fares are plain again, the smile stays, and the row says another in 11 months.
//   6. A reload: the fair's year and its smile kept.
//
// Usage: npm run e2e:fairs [-- <out dir>]   (default out: e2e-out/fairs)
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { pinClocksIn, stillIndustriesIn } from "../../scripts/e2e/pin-clocks.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/fairs";
mkdirSync(OUT, { recursive: true });
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5411, strictPort: false }, logLevel: "error" });
await server.listen();
await server.warmupRequest("/src/main.ts");
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
pinClocksIn(b);
stillIndustriesIn(b);
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
await ctx.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});
let failures = 0;
let checks = 0;
const check = (what, ok, detail = "") => {
  checks++;
  if (!ok) failures++;
  console.log(ok ? "PASS" : "FAIL", what, detail);
};
const shot = (n) => p.screenshot({ path: `${OUT}/${n}.jpg`, type: "jpeg", quality: 82, timeout: 120000 }).catch((e) => console.log(`(no picture ${n}: ${e.message.split("\n")[0]})`));
const settle = () => p.evaluate(() => Promise.race([window.woodrail.settled(3), new Promise((r) => setTimeout(r, 20000))]));
/** Tap the middle of the first visible element matching `selector` (scrolled into view first). */
const tap = async (selector) => {
  const at = await p.evaluate((selector) => {
    const el = [...document.querySelectorAll(selector)].find((e) => e.getBoundingClientRect().width > 0);
    if (!el) return null;
    el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, h: r.height };
  }, selector);
  if (!at) return null;
  await p.waitForTimeout(300);
  await p.touchscreen.tap(at.x, at.y);
  await p.waitForTimeout(700);
  return at;
};

await p.goto(PAGE);
await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.classList.contains("primary")).click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 180000 });
await settle();
await p.keyboard.press("Escape");
await p.evaluate(() => document.querySelector(".coach:not([hidden]) .coach-skip")?.click());
await p.evaluate(() => {
  const hud = window.woodrail.hud;
  const toast = hud.toast.bind(hud);
  window.__toasts = [];
  hud.toast = (m, ...a) => {
    window.__toasts.push(m);
    return toast(m, ...a);
  };
});

// 1. Setup.
const town = await p.evaluate(async () => {
  const { townLevel } = await import("/src/game/towns.ts");
  const w = window.woodrail;
  const pr = w.progress();
  const t = w.world.landscape.towns[0];
  // (A City: every level's goods up to it, as delivered.)
  const bag = {};
  for (let k = 0; k < 3; k++) for (const [g, n] of Object.entries(townLevel(k).wants)) bag[g] = (bag[g] ?? 0) + n;
  w.economy.delivered.set(t.id, bag.planks ?? 0);
  w.economy.deliveredGoods.set(t.id, bag);
  pr.bestLevel = Math.max(pr.bestLevel, 3);
  pr.coins = 2000;
  w.hud.setCoins(pr.coins);
  w.invalidate();
  const station = w.world.stations.get(t.id);
  const d = w.world.economy.depotAtPiece(station);
  const pose = w.layout.getPiece(station).pose;
  return { id: t.id, name: t.name, depot: d.id, at: { x: pose.x, z: pose.z } };
});
await p.evaluate((v) => window.woodrail.director.glideTo(new window.woodrail.controls.target.constructor(v.x, 0, v.z), 900, { duration: 0.2, phi: 0.95 }), town.at);
await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
await p.evaluate((d) => window.woodrail.interaction.openDepotCard(d), town.depot);
await p.waitForTimeout(3000);
// (Growing to a City may offer a reward: shut, the card opened again.)
await p.evaluate(() => document.querySelectorAll(".growth-sheet:not([hidden]) .close").forEach((x) => x.click()));
await p.waitForTimeout(800);
await p.evaluate((d) => window.woodrail.interaction.openDepotCard(d), town.depot);
await p.waitForTimeout(1200);

// 2. By taps: Build, then Hold a fair.
const before = await p.evaluate(async (townId) => {
  const { smilesOf, statusOf } = await import("/src/game/town-life.ts");
  const w = window.woodrail;
  return { coins: w.progress().coins, smiles: smilesOf(w.world, townId), wants: statusOf(w.world, townId).wants, props: w.world.props.all().length };
}, town.id);
await tap('.town-tab[data-tab="build"]');
const row = await p.evaluate(() => {
  const sec = document.querySelector('.places-sec[data-section="fair"]');
  const btn = sec?.querySelector(".place-btn");
  return sec ? { text: btn?.textContent ?? null, h: btn?.getBoundingClientRect().height ?? 0, sub: sec.querySelector(".places-sub")?.textContent } : null;
});
check("2. Larkfield's Build tab (a City) has a Fair row: Hold a fair · 1200 🪙, 44 px", row?.text === "Hold a fair · 1200 🪙" && row.h >= 44, JSON.stringify(row));
await shot("fair-1-row");
await tap('.places-sec[data-section="fair"] .place-btn');
await p.waitForFunction((id) => window.woodrail.world.economy.fairs.has(id), town.id, { timeout: 30000 }).catch(() => {});
await p.waitForTimeout(1200);
const held = await p.evaluate(async ({ townId, at }) => {
  const { smilesOf } = await import("/src/game/town-life.ts");
  const { FAIR_PROPS } = await import("/src/game/fairs.ts");
  const w = window.woodrail;
  const f = w.world.economy.fairs.get(townId);
  const props = (f?.props ?? []).map((id) => w.world.props.get(id)).filter(Boolean);
  return {
    coins: w.progress().coins,
    record: f ? { left: f.left, year: f.year, n: f.props.length } : null,
    assets: props.map((q) => q.asset),
    near: props.every((q) => Math.hypot(q.x - at.x, q.z - at.z) < 500),
    want: FAIR_PROPS,
    smiles: smilesOf(w.world, townId),
    news: (w.journal.toJSON().entries ?? []).map((e) => e.text).slice(0, 4),
    row: document.querySelector('.places-sec[data-section="fair"] .place-note')?.textContent ?? null,
    smilesShown: document.querySelector(".places-smiles")?.textContent ?? null,
  };
}, { townId: town.id, at: town.at });
check("2. tapped: 1 200 coins paid", held.coins === before.coins - 1200, `${before.coins} → ${held.coins}`);
check("2. bunting, a market stall and an ice cream kiosk stand by its station", held.record && held.assets.length === held.want.length && held.want.every((a) => held.assets.includes(a)) && held.near, JSON.stringify(held));
check("2. the News says a fair is on in Larkfield, riders paying double", held.news.some((t) => t.startsWith(`🎪 A fair in ${town.name}! Riders there pay 2×`)), JSON.stringify(held.news));
check("2. the row says the fair is on, and the town has a 😊 more", held.row === "🎪 The fair is on" && held.smiles === before.smiles + 1 && (held.smilesShown.match(/😊/gu) ?? []).length === held.smiles, JSON.stringify(held));
await p.evaluate(() => window.woodrail.hud.hideCards());
await p.waitForTimeout(800);
await settle();
await shot("fair-2-stalls");

// 3. The payoff: a rider off at Larkfield pays double; Larkfield needs fewer goods.
const fare = await p.evaluate(async (townId) => {
  const { fareFor } = await import("/src/game/passengers.ts");
  const { statusOf } = await import("/src/game/town-life.ts");
  const w = window.woodrail;
  const e = w.world.economy;
  const other = w.world.landscape.towns.find((t) => t.id !== townId);
  const from = e.depotAtPiece(w.world.stations.get(other.id));
  const to = e.depotAtPiece(w.world.stations.get(townId));
  const plain = fareFor(w.world, from, to, -1);
  const c0 = w.progress().coins;
  e.onAlight(from, to, -1);
  return { plain, paid: w.progress().coins - c0, wants: statusOf(w.world, townId).wants };
}, town.id);
check("3. the payoff: a rider off at Larkfield pays twice the fare", fare.paid === 2 * fare.plain && fare.plain > 0, JSON.stringify(fare));
const fewer = Object.keys(before.wants).every((k) => (fare.wants[k] ?? 0) <= before.wants[k]) && Object.keys(before.wants).some((k) => (fare.wants[k] ?? 0) < before.wants[k]);
check("3. …and with its smile, Larkfield needs fewer goods to grow", fewer, JSON.stringify({ before: before.wants, now: fare.wants }));

// 4. Idle with the fair in view: nothing drawn.
const idle = await p.evaluate(async () => {
  const w = window.woodrail;
  await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 20000))]);
  const f0 = w.framesDrawn;
  await new Promise((r) => setTimeout(r, 3000));
  return w.framesDrawn - f0;
});
check("4. 0 frames drawn idle with the fair in view", idle === 0, `${idle} frames`);

// 5. A month on: the stalls come down, the fares are plain, the smile stays.
await p.evaluate(async () => {
  const { MONTH_S } = await import("/src/game/calendar.ts");
  window.woodrail.simSeconds += MONTH_S + 1;
});
await p.waitForFunction((id) => (window.woodrail.world.economy.fairs.get(id)?.left ?? 1) === 0, town.id, { timeout: 30000 }).catch(() => {});
await p.waitForTimeout(1500);
const over = await p.evaluate(async ({ townId, props }) => {
  const { fareFor } = await import("/src/game/passengers.ts");
  const { smilesOf } = await import("/src/game/town-life.ts");
  const w = window.woodrail;
  const e = w.world.economy;
  const other = w.world.landscape.towns.find((t) => t.id !== townId);
  const from = e.depotAtPiece(w.world.stations.get(other.id));
  const to = e.depotAtPiece(w.world.stations.get(townId));
  const c0 = w.progress().coins;
  e.onAlight(from, to, -1);
  return { gone: w.world.props.all().length, propsBefore: props, paid: w.progress().coins - c0, plain: fareFor(w.world, from, to, -1), smiles: smilesOf(w.world, townId), toasts: window.__toasts.slice(-4), f: e.fairs.get(townId) };
}, { townId: town.id, props: before.props });
check("5. a month on, the stalls come down (the props as before the fair)", over.gone === over.propsBefore && over.f?.props.length === 0, JSON.stringify(over));
check("5. the toast says the fair is over, its 😊 staying", over.toasts.some((t) => t === `The fair in ${town.name} is over. Its 😊 stays for the year`), JSON.stringify(over.toasts));
check("5. the fares are plain again; the smile stays", over.paid === over.plain && over.smiles === held.smiles, JSON.stringify(over));
await p.evaluate((d) => window.woodrail.interaction.openDepotCard(d), town.depot);
await p.waitForTimeout(1000);
await tap('.town-tab[data-tab="build"]');
const later = await p.evaluate(() => document.querySelector('.places-sec[data-section="fair"] .place-note')?.textContent ?? null);
check("5. its row: another in 11 months", later === "Another in 11 months", String(later));
await shot("fair-3-over");

// 6. A reload keeps the fair's year and its smile.
await p.evaluate(() => window.woodrail.hud.hideCards());
await p.waitForTimeout(3000); // (saved)
await p.reload();
await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.classList.contains("primary")).click());
await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 180000 });
await settle();
const back = await p.evaluate(async (townId) => {
  const { smilesOf } = await import("/src/game/town-life.ts");
  const w = window.woodrail;
  const f = w.world.economy.fairs.get(townId);
  return { f: f ? { left: f.left, year: f.year } : null, smiles: smilesOf(w.world, townId) };
}, town.id);
check("6. after a reload: the fair's year and its smile kept", back.f && back.f.left === 0 && back.f.year > 0 && back.smiles === held.smiles, JSON.stringify(back));
check("no errors on the page", errors.length === 0, errors.slice(0, 3).join(" | "));

console.log(failures === 0 ? `${checks}/${checks} passed` : `${failures} FAILED`);
await b.close();
await server.close();
process.exit(failures > 0 ? 1 : 0);
