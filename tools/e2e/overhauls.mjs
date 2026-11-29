// End-to-end: engine overhauls (Game mode, a 390×844 phone with touch). Spec docs/superpowers/specs/2026-11-28-late-game-coin-sinks.md, B.
//
//   1. Setup (named shortcuts, not what's tested): Engine shed learned, 5 000 coins, an engine on the track by
//      Larkfield's station, its card opened (as a tap on it does).
//   2. By taps: the card's "🔧 Tuned · 1200 🪙" (44 px), tapped: 1 200 coins paid, the toast, the engine in the works
//      (the card says so; its train stands: top speed 0).
//   3. Game time on (the clock moved on: a setup shortcut): out of the works, the toast, and the payoff: its top speed
//      10% higher than before; the card offers Rebuilt next at 3 500 coins and 5% more (one done on the map).
//   4. 0 frames drawn idle with the card open.
//   5. A reload: its grade kept, and its speed with it.
//
// Usage: npm run e2e:overhauls [-- <out dir>]   (default out: e2e-out/overhauls)
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { pinClocksIn, stillIndustriesIn } from "../../scripts/e2e/pin-clocks.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/overhauls";
mkdirSync(OUT, { recursive: true });
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5413, strictPort: false }, logLevel: "error" });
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
const setup = await p.evaluate(() => {
  const w = window.woodrail;
  const pr = w.progress();
  w.learn("engine-shed");
  pr.coins = 5000;
  w.hud.setCoins(pr.coins);
  const station = w.world.stations.get(w.world.landscape.towns[0].id);
  const placed = w.sim.addTrain(["engine"], { pieceId: station, pathIndex: 0, reversed: false, s: 60 });
  if (placed.kind !== "placed") return null;
  const train = w.sim.getTrain(placed.trainId);
  const id = train.cars[0].id;
  w.interaction.openEngineCard(id);
  return { id, train: train.id, speed: w.sim.topSpeed(train) };
});
check("1. setup: an engine on the track, its card open", !!setup && setup.speed > 0, JSON.stringify(setup));
await p.waitForTimeout(1200);
const speedOf = () => p.evaluate((t) => window.woodrail.sim.topSpeed(window.woodrail.sim.getTrain(t)), setup.train);

// 2. By taps: Overhaul.
const btn = await p.evaluate(() => {
  const b = document.querySelector(".engine-card .overhaul");
  return b ? { text: b.textContent, hidden: b.hidden, h: b.offsetHeight, drawn: b.getBoundingClientRect().height } : null;
});
check("2. the engine's card offers 🔧 Tuned · 1200 🪙, 44 px", btn && !btn.hidden && btn.text === "🔧 Tuned · 1200 🪙" && btn.h >= 44, JSON.stringify(btn));
await shot("overhaul-1-card");
await tap(".engine-card .overhaul");
await p.waitForTimeout(800);
const works = await p.evaluate((id) => {
  const w = window.woodrail;
  return { coins: w.progress().coins, rec: w.world.economy.overhauls.get(id) ?? null, text: document.querySelector(".engine-card .overhaul")?.textContent, toasts: window.__toasts.slice(-2) };
}, setup.id);
check("2. tapped: 1 200 coins paid, into the works", works.coins === 3800 && works.rec?.grade === 1 && works.rec.left > 0, JSON.stringify(works));
check("2. the card says it's in the works, and the toast", works.text === "🔧 In the works" && works.toasts.some((t) => /is in the works: back Tuned/.test(t)), JSON.stringify(works));
check("2. its train stands while it's in the works", (await speedOf()) === 0);

// 3. Game time on: out, faster.
await p.evaluate(async () => {
  const { OVERHAUL_SECONDS } = await import("/src/game/overhauls.ts");
  window.woodrail.simSeconds += OVERHAUL_SECONDS + 1;
});
await p.waitForFunction((id) => (window.woodrail.world.economy.overhauls.get(id)?.left ?? 1) === 0, setup.id, { timeout: 30000 }).catch(() => {});
await p.waitForTimeout(1500);
const out = await p.evaluate((id) => ({ text: document.querySelector(".engine-card .overhaul")?.textContent, toasts: window.__toasts.slice(-3), rec: window.woodrail.world.economy.overhauls.get(id) }), setup.id);
const speed1 = await speedOf();
check("3. out of the works, the toast says so", out.rec?.left === 0 && out.toasts.some((t) => /is out of the works: Tuned, 10% faster/.test(t)), JSON.stringify(out));
check("3. the payoff: its top speed 10% higher", Math.abs(speed1 - setup.speed * 1.1) < 1e-6, `${setup.speed} → ${speed1}`);
check("3. the card offers Rebuilt next: 3 500 coins and 5% more for the one done", out.text === "🔧 Rebuilt · 3680 🪙", String(out.text));
await shot("overhaul-2-tuned");

// 4. Idle: nothing drawn.
const idle = await p.evaluate(async () => {
  const w = window.woodrail;
  await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 20000))]);
  const f0 = w.framesDrawn;
  await new Promise((r) => setTimeout(r, 3000));
  return w.framesDrawn - f0;
});
check("4. 0 frames drawn idle with the card open", idle === 0, `${idle} frames`);

// 5. A reload keeps the grade.
await p.evaluate(() => window.woodrail.hud.closeCards?.());
await p.waitForTimeout(3000); // (saved)
await p.reload();
await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.classList.contains("primary")).click());
await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 180000 });
await settle();
const back = await p.evaluate((s) => {
  const w = window.woodrail;
  const t = w.sim.findCar(s.id)?.train;
  return { rec: w.world.economy.overhauls.get(s.id) ?? null, speed: t ? w.sim.topSpeed(t) : -1 };
}, setup);
check("5. after a reload: Tuned kept, and its speed", back.rec?.grade === 1 && Math.abs(back.speed - speed1) < 1e-6, JSON.stringify(back));
check("no errors on the page", errors.length === 0, errors.slice(0, 3).join(" | "));

console.log(failures === 0 ? `${checks}/${checks} passed` : `${failures} FAILED`);
await b.close();
await server.close();
process.exit(failures > 0 ? 1 : 0);
