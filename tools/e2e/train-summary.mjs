// End-to-end: what a train carries, on its cards (#9), in Game mode on a 360×740 phone with touch. A new game; track
// from the first town's station to the forest yard; an engine and a flatbed on it, sent off with the engine card's Go.
// Once the forest's crane has loaded logs onto the flatbed, a tap on the train opens its engine card: the summary says
// "1 car · steady" and the logs on board, in two lines that fit the card at 360 px, its buttons 44 px or more; it
// follows the load as it changes, and is set only then (not per frame). A second tap, on the wagon, opens its card with
// its load ("🪵 Logs: 3 of 3"). Empty: the engine card has Delete cargo beside the load; while the train moves the wagon
// card's Empty is greyed ("Stop the train first") and a tap tips nothing out; stopped, the wagon card's Empty tips its logs out ("Tipped out 3 🪵"), the card
// says "Empty" and the button goes. Last, the engine card's Delete cargo: a first tap asks ("Delete cargo? Tap again") and
// throws nothing away; a second does, and the wagon stays empty standing and as Go sends the train off.
// And planks at a town's station: a tap on them sells one, paid for once; what the town has bought stays there, a tap on
// it opening the town's card and a drag saying why.
//
// Usage: npm run e2e:train-summary [-- <out dir>]   (default out: e2e-out/train-summary)
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { pinClocksIn, stillIndustriesIn } from "../../scripts/e2e/pin-clocks.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/train-summary";
mkdirSync(OUT, { recursive: true });
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5393, strictPort: false }, logLevel: "error" });
await server.listen();
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
// (Clocks held still: this counts idle frames, and a clock in view draws one at each minute; e2e:station-clock tests that.)
pinClocksIn(b);
// (Industries' axes and saws held still: not what this tests, and in view they keep `settled()` and idle counts waiting.)
stillIndustriesIn(b);
const ctx = await b.newContext({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});
await p.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
let failures = 0;
const check = (what, ok, detail = "") => {
  if (!ok) failures++;
  console.log(ok ? "PASS" : "FAIL", what, detail);
};
const shot = (n) => p.screenshot({ path: `${OUT}/${n}.png`, timeout: 120000 }).catch((e) => console.log(`(no picture ${n}: ${e.message.split("\n")[0]})`));
const settle = () => p.evaluate(() => Promise.race([window.woodrail.settled(3), new Promise((r) => setTimeout(r, 20000))]));
/** A card button tapped as a finger does, once it's drawn and has stood still past the card tap guard. */
const tapButton = async (selector) => {
  await settle();
  await p.waitForTimeout(400);
  const r = await p.evaluate((s) => {
    const el = [...document.querySelectorAll(s)].find((e) => e.getBoundingClientRect().width > 0);
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  }, selector);
  if (r) await p.touchscreen.tap(r.x, r.y);
  return !!r;
};
/** Where car `id` is on the screen. */
const carOnScreen = (id) =>
  p.evaluate((id) => {
    const w = window.woodrail;
    const o = w.trainView.carObject(id);
    if (!o) return null;
    const v = o.getWorldPosition(new w.camera.position.constructor()).project(w.camera);
    const r = w.canvas.getBoundingClientRect();
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
  }, id);
/**
 * Where a finger's tap on car `id` is taken as that car, by the game's own touch pick (`Interaction.pick`, the tap's
 * rules): the nearest such point to the car's middle, with the map (not a HUD chip or a card) under it, once the view
 * has stopped. Null if none. (The car's middle alone isn't enough: from some views the forest yard's crane, or the goals
 * chip, is over it, and the tap went there: the flaky wagon tap, QA 2026-11-01.) Only aims: the tap is the finger's.
 */
const tapPointOn = async (id, { moving = false } = {}) => {
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
  // (`moving`: the train runs, so the scene is never still and `settled()` would only wait out its 20 s while the train
  // drives out of view: aimed as soon as the glide is done, where the car is then.)
  if (!moving) await settle();
  return p.evaluate((id) => {
    const w = window.woodrail;
    const o = w.trainView.carObject(id);
    if (!o) return null;
    const v = o.getWorldPosition(new w.camera.position.constructor()).project(w.camera);
    const r = w.canvas.getBoundingClientRect();
    const cx = r.left + ((v.x + 1) / 2) * r.width;
    const cy = r.top + ((1 - v.y) / 2) * r.height;
    const spots = [];
    for (let dx = -36; dx <= 36; dx += 6) for (let dy = -36; dy <= 36; dy += 6) spots.push([cx + dx, cy + dy]);
    spots.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
    for (const [x, y] of spots) {
      if (x < 1 || y < 1 || x > innerWidth - 1 || y > innerHeight - 1 || document.elementFromPoint(x, y) !== w.canvas) continue;
      const hit = w.interaction.pick(x, y, true);
      if (hit?.kind === "car" && hit.carId === id) return { x, y };
    }
    return null;
  }, id);
};
/** Glide to car `id`; `inRoom`: framed where the map shows past an open card, as the game frames what a card is for. */
const lookAt = async (id, dist = 520, inRoom = false) => {
  // (A car new on the map gets its model on the next frame drawn.)
  await p.waitForFunction((id) => (window.woodrail.invalidate(), !!window.woodrail.trainView.carObject(id)), id, { timeout: 60000, polling: 500 });
  await p.evaluate(
    ({ id, dist, inRoom }) => {
      const w = window.woodrail;
      const o = w.trainView.carObject(id);
      const at = o.getWorldPosition(new w.camera.position.constructor());
      w.director.glideTo(new w.camera.position.constructor(at.x, 0, at.z), dist, { duration: 0.1, inRoom });
    },
    { id, dist, inRoom },
  );
};

// 1. A new game, on a 360 px phone.
await p.goto(PAGE);
await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.classList.contains("primary")).click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 180000 });
await settle();
await p.keyboard.press("Escape");

// 2. Setup (not what's tested; train-parts drags these from the tray): track from the first town's station to the
// forest yard, laid by the player's own pathfinder, and an engine and a flatbed put on it by the station.
const setup = await p.evaluate(async () => {
  const { play } = await import("/src/play/player.ts");
  const { rulesFor } = await import("/src/play/rules.ts");
  const { connectorRef } = await import("/src/track/layout.ts");
  const w = window.woodrail;
  const station = w.world.stations.get(w.world.landscape.towns[0].id);
  const forest = [...w.world.depots.values()].find((id) => w.layout.getPiece(id)?.type === "depot-forest");
  if (forest === undefined) return { error: "no forest yard" };
  const before = new Set(w.layout.pieceIds());
  let r = null;
  for (const [a, f] of [[1, 0], [1, 1], [0, 0], [0, 1]]) {
    r = play(w.world.layout, w.editor(), connectorRef(station, a), connectorRef(forest, f), { blocked: rulesFor(w.world), maxPieces: 80, fiddle: 3 });
    if (r.ok) break;
  }
  if (!r?.ok) return { error: "no track to the forest" };
  // (On a straight near the station end of the new track, as a player drops one.)
  const laid = [...w.layout.pieceIds()].filter((id) => !before.has(id) && w.layout.getPiece(id).type.startsWith("straight"));
  let placed = { kind: "none" };
  for (const id of laid.slice(1)) {
    placed = w.sim.addTrain(["engine", "timber"], { pieceId: id, pathIndex: 0, reversed: false, s: 20 });
    if (placed.kind === "placed") break;
  }
  w.invalidate();
  if (placed.kind !== "placed") return { error: `no train: ${placed.kind}`, laid: laid.length };
  const t = w.sim.getTrain(w.sim.trainIds().at(-1));
  return { engine: t.cars.find((c) => c.kind === "engine").id, wagon: t.cars.find((c) => c.kind === "timber").id };
});
check("setup: track to the forest yard, an engine and a flatbed on it", !setup.error, JSON.stringify(setup));
if (!setup.error) {
  const { engine, wagon } = setup;
  await lookAt(engine);
  await settle();

  // 3. A tap on the train: its engine card. Go (the card's own button) sends it off.
  let at = await carOnScreen(engine);
  if (at) await p.touchscreen.tap(at.x, at.y);
  await p.waitForFunction(() => window.woodrail.hud.engineCardOpen, null, { timeout: 20000 }).catch(() => {});
  check("a tap on the train opens its engine card", await p.evaluate(() => window.woodrail.hud.engineCardOpen));
  const before = await p.evaluate(() => ({ about: document.querySelector(".summary-about")?.textContent, load: document.querySelector(".summary-load")?.textContent }));
  check("…its summary: one car, its speed, empty", before.about === "1 car · steady" && before.load === "Empty", JSON.stringify(before));
  await tapButton(".engine-card .chip.go");
  await p.waitForFunction((e) => window.woodrail.sim.findCar(e)?.train.speed > 0, engine, { timeout: 30000 }).catch(() => {});
  check("Go sends it off", await p.evaluate((e) => window.woodrail.sim.findCar(e)?.train.speed > 0, engine));

  // 4. The forest's crane loads logs onto the flatbed (the game's own rules: the train stops under it), the card open
  // all the while: its load line follows, and is set only as the load changes (counted against the frames drawn).
  const follow = await p.evaluate(
    async ({ wagon }) => {
      const w = window.woodrail;
      const hud = w.hud;
      let sets = 0;
      const was = hud.setEngineSummary;
      hud.setEngineSummary = function (...a) {
        sets++;
        return was.apply(this, a);
      };
      const v0 = w.economy.loadsVersion;
      const f0 = w.framesDrawn;
      const seen = new Set();
      const t0 = performance.now();
      while (performance.now() - t0 < 900000) {
        await new Promise((r) => setTimeout(r, 500));
        if (!hud.engineCardOpen) {
          seen.add("card closed");
          break;
        }
        const c = w.economy.cargoOf(wagon);
        const want = c.count > 0 ? `🪵 ${c.count}` : "Empty";
        const got = document.querySelector(".summary-load").textContent;
        seen.add(got === want ? "ok" : `${got} != ${want}`);
        if (c.count >= 1) break;
      }
      hud.setEngineSummary = was;
      return { sets, changes: w.economy.loadsVersion - v0, frames: w.framesDrawn - f0, seen: [...seen] };
    },
    { wagon },
  );
  check("the summary follows the load as the crane loads it", follow.seen.every((s) => s === "ok") && follow.changes > 0, JSON.stringify(follow));
  check("…set only when the load changes, not per frame", follow.sets >= 1 && follow.sets <= follow.changes && follow.sets < follow.frames, JSON.stringify(follow));
  await p.evaluate(() => window.woodrail.hud.hideCards());
  const loaded = await p.evaluate((id) => window.woodrail.economy.cargoOf(id), wagon);
  check("the flatbed is loaded with logs at the forest yard", loaded.kind === "log" && loaded.count >= 1, JSON.stringify(loaded));

  // 5. The engine card, opened now: the logs on board, in two lines that fit.
  // (It runs on from the yard: framed, and tapped where it is once the glide is done. A settle here waited out its
  // 20 s while the train ran, and the tap went where it had been, off the top of the screen: QA 2026-12-05.)
  await p.evaluate(() => window.woodrail.interaction.clearSelection?.());
  await lookAt(engine, 480);
  at = await tapPointOn(engine, { moving: true });
  // (A first tap on any car takes the train and opens its engine's card.)
  if (at) await p.touchscreen.tap(at.x, at.y);
  await p.waitForFunction(() => window.woodrail.hud.engineCardOpen, null, { timeout: 20000 }).catch(() => {});
  await settle();
  const card = await p.evaluate(
    ({ wagon }) => {
      const w = window.woodrail;
      const c = w.economy.cargoOf(wagon);
      const s = document.querySelector(".engine-summary");
      // (Its one line: what the train is, then its load, beside which Delete cargo stands while there's a load.)
      const lines = [s.querySelector(".summary-about"), s.querySelector(".summary-load")].filter((e) => e && getComputedStyle(e).display !== "none");
      const all = document.querySelector(".engine-card .empty-all");
      const box = document.querySelector(".engine-card").getBoundingClientRect();
      const buttons = [...document.querySelectorAll(".engine-card button")].filter((e) => getComputedStyle(e).display !== "none" && e.getBoundingClientRect().width > 0).map((e) => {
        const r = e.getBoundingClientRect();
        return { t: e.title || e.textContent, w: Math.round(r.width), h: Math.round(r.height) };
      });
      return {
        open: w.hud.engineCardOpen,
        count: c.count,
        about: lines[0]?.textContent,
        load: lines[1]?.textContent,
        lines: lines.length,
        clipped: s.scrollWidth > s.clientWidth + 1,
        height: s.getBoundingClientRect().height,
        lineHeight: parseFloat(getComputedStyle(s).lineHeight),
        emptyAll: !!all && !all.hidden,
        card: { left: box.left, right: box.right },
        small: buttons.filter((x) => x.w < 44 || x.h < 44),
      };
    },
    { wagon },
  );
  check("the engine card opens on the loaded train", card.open);
  check("the summary says the logs on board", card.about === "1 car · steady" && card.load === `🪵 ${card.count}`, JSON.stringify({ about: card.about, load: card.load, count: card.count }));
  check("…in one line at 360 px, not cut short", card.lines === 2 && card.height <= card.lineHeight + 1 && !card.clipped, JSON.stringify(card));
  check("…with Delete cargo beside the load", card.emptyAll, JSON.stringify(card));
  check("…the card inside the screen", card.card.left >= 0 && card.card.right <= 360, JSON.stringify(card.card));
  check("…its buttons 44 px or more", card.small.length === 0, JSON.stringify(card.small));
  await shot("1-engine-card-loaded");

  // 7. A second tap, on the wagon: its own card, with its load. (The engine's card is open: the wagon's framed above
  // it, where a player sees it, not in the middle of the screen, which the card covers.)
  await lookAt(wagon, 420, true);
  await settle();
  await p.evaluate((e) => {
    const w = window.woodrail;
    // (Held still for the tap: the wagon stays under the finger.)
    w.sim.setLever(e, 0);
  }, engine);
  await p.waitForFunction((e) => Math.abs(window.woodrail.sim.findCar(e)?.train.speed ?? 1) < 1, engine, { timeout: 30000 }).catch(() => {});
  await lookAt(wagon, 420, true);
  await settle();
  // (The first tap takes the train, its engine's card; the next, on the wagon, the wagon's own. Each aimed where the
  // game's pick takes it as the wagon, after the view has stopped: a tap may move it.)
  at = await tapPointOn(wagon);
  if (at) await p.touchscreen.tap(at.x, at.y);
  await p.waitForFunction(() => window.woodrail.hud.engineCardOpen || window.woodrail.hud.carCardOpen, null, { timeout: 20000 }).catch(() => {});
  await settle();
  await p.waitForTimeout(600);
  if (!(await p.evaluate(() => window.woodrail.hud.carCardOpen))) {
    at = await tapPointOn(wagon);
    if (!at) {
      // (Framed again above the card, if the first tap moved the view off it.)
      await lookAt(wagon, 420, true);
      at = await tapPointOn(wagon);
    }
    if (at) await p.touchscreen.tap(at.x, at.y);
  }
  await p.waitForFunction(() => window.woodrail.hud.carCardOpen, null, { timeout: 20000 }).catch(() => {});
  await settle();
  const wagonCard = await p.evaluate((id) => ({ open: window.woodrail.hud.carCardOpen, text: document.querySelector(".car-load")?.textContent, count: window.woodrail.economy.cargoOf(id).count, room: window.woodrail.economy.wagonCapacity }), wagon);
  check("a tap on the wagon opens its card, with its load", !!at && wagonCard.open && (wagonCard.count > 0 ? wagonCard.text === `🪵 Logs: ${wagonCard.count} of ${wagonCard.room}` : /^Empty/.test(wagonCard.text ?? "")), JSON.stringify({ ...wagonCard, at }));
  await shot("2-wagon-card");

  // 8. Moving: the wagon card's Empty is greyed with why, and a tap on it tips nothing out. (The train is set going by
  // its lever: a harness shortcut, as step 7's stop is; the wagon card has no Go. What's tested is the button.)
  await p.evaluate((e) => window.woodrail.sim.setLever(e, 1), engine);
  await p.waitForFunction((e) => window.woodrail.sim.findCar(e)?.train.speed > 0, engine, { timeout: 30000 }).catch(() => {});
  await p.waitForFunction(() => document.querySelector(".car-card .empty-car")?.getAttribute("aria-disabled") === "true", null, { timeout: 5000 }).catch(() => {});
  const greyed = await p.evaluate(
    ({ engine, wagon }) => {
      const b = document.querySelector(".car-card .empty-car");
      return { open: window.woodrail.hud.carCardOpen, moving: window.woodrail.sim.findCar(engine)?.train.speed > 0, hidden: b?.hidden, disabled: b?.getAttribute("aria-disabled"), title: b?.title, count: window.woodrail.economy.cargoOf(wagon).count };
    },
    { engine, wagon },
  );
  check("moving: Empty greyed, \"Stop the train first\"", greyed.open && greyed.moving && !greyed.hidden && greyed.disabled === "true" && greyed.title === "Stop the train first", JSON.stringify(greyed));
  await tapButton(".car-card .empty-car");
  await p.waitForTimeout(300);
  const kept = await p.evaluate((id) => window.woodrail.economy.cargoOf(id).count, wagon);
  check("…a tap on it tips nothing out", kept === greyed.count && kept > 0, JSON.stringify({ kept, was: greyed.count }));
  await p.evaluate((e) => window.woodrail.sim.setLever(e, 0), engine);
  await p.waitForFunction((e) => Math.abs(window.woodrail.sim.findCar(e)?.train.speed ?? 1) < 1e-6, engine, { timeout: 30000 }).catch(() => {});
  await p.waitForFunction(() => document.querySelector(".car-card .empty-car")?.getAttribute("aria-disabled") === null, null, { timeout: 5000 }).catch(() => {});

  // 9. Stopped: the wagon card's Empty tips its logs out, thrown away. The card says "Empty", the button goes, a toast
  // says what went.
  const ready = await p.evaluate(() => {
    const b = document.querySelector(".car-card .empty-car");
    return { hidden: b?.hidden, disabled: b?.getAttribute("aria-disabled") ?? null };
  });
  check("stopped: the wagon card has Empty, not greyed", ready.hidden === false && ready.disabled === null, JSON.stringify(ready));
  await p.evaluate(() => {
    const w = window.woodrail;
    w.__toasts = [];
    const toast = w.hud.toast.bind(w.hud);
    w.hud.toast = (m, ...rest) => (w.__toasts.push(m), toast(m, ...rest));
  });
  const had = wagonCard.count;
  await tapButton(".car-card .empty-car");
  await p.waitForFunction((id) => window.woodrail.economy.cargoOf(id).count === 0, wagon, { timeout: 10000 }).catch(() => {});
  await settle();
  const emptied = await p.evaluate((id) => {
    const w = window.woodrail;
    const b = document.querySelector(".car-card .empty-car");
    return { count: w.economy.cargoOf(id).count, open: w.hud.carCardOpen, text: document.querySelector(".car-load")?.textContent, hidden: b?.hidden, toasts: w.__toasts };
  }, wagon);
  check("Empty tips the logs out", emptied.count === 0 && had > 0, JSON.stringify({ had, ...emptied }));
  check("…the card says Empty, and Empty goes", emptied.open && /^Empty/.test(emptied.text ?? "") && emptied.hidden === true, JSON.stringify(emptied));
  check("…a toast says what went", emptied.toasts.some((t) => t.startsWith(`Tipped out ${had} 🪵`)), JSON.stringify(emptied.toasts));
  await shot("3-wagon-emptied");

  // 10. The engine card's Delete cargo: two taps. (Setup, not what's tested: logs put back on the wagon in code, and the
  // engine's card opened as a tap on it does.)
  await p.evaluate(({ engine, wagon }) => {
    const w = window.woodrail;
    w.economy.setCargo(wagon, "log", 3);
    w.interaction.openEngineCard(engine);
  }, { engine, wagon });
  await p.waitForFunction(() => { const b = document.querySelector(".engine-card .empty-all"); return !!b && !b.hidden && b.getAttribute("aria-disabled") === null; }, null, { timeout: 10000 }).catch(() => {});
  await tapButton(".engine-card .empty-all");
  const askedAt = Date.now();
  const asked = await p.evaluate((id) => ({ text: document.querySelector(".engine-card .empty-all")?.textContent, asking: document.querySelector(".engine-card .empty-all")?.classList.contains("asking"), count: window.woodrail.economy.cargoOf(id).count }), wagon);
  check("Delete cargo: the first tap asks, and throws nothing away", asked.asking && asked.text === "Delete cargo? Tap again" && asked.count === 3, JSON.stringify(asked));
  // (The second press straight on the button, as its tap's click, and soon, as a player's second tap: it asks for only
  // 4 s (ASK_MS in hud.ts), so nothing slow goes between the taps. The picture of it asking was taken here once, and on
  // a busy machine the screenshot alone outlasted the 4 s: the button had stopped asking, the click found no
  // `.asking` and nothing was thrown away (the flake: 3 logs left, the button still there). Not before 400 ms either:
  // the card's tap guard drops a click on a button that just changed size (asking, its words are longer), as it should
  // a double tap.)
  await p.waitForTimeout(400);
  const second = await p.evaluate(() => {
    const b = document.querySelector(".engine-card .empty-all.asking");
    b?.click();
    return { asking: !!b };
  });
  const between = Date.now() - askedAt;
  check("…still asking at the second tap", second.asking, JSON.stringify({ ...second, ms: between }));
  await p.waitForFunction((id) => window.woodrail.economy.cargoOf(id).count === 0, wagon, { timeout: 10000 }).catch(() => {});
  const thrown = await p.evaluate((id) => ({ count: window.woodrail.economy.cargoOf(id).count, hidden: document.querySelector(".engine-card .empty-all")?.hidden, toasts: window.woodrail.__toasts }), wagon);
  check("…the second throws the logs away, the button goes, a toast says what went", thrown.count === 0 && thrown.hidden === true && thrown.toasts.some((t) => t.startsWith("Tipped out 3 🪵")), JSON.stringify({ ...thrown, ms: between }));
  await shot("4-cargo-deleted");

  // 11. The payoff: the logs stay gone. Standing a while, nothing puts them back; then Go (the card's own button) sends
  // the train off, and the wagon leaves empty.
  await p.waitForTimeout(2000);
  const stood = await p.evaluate((id) => window.woodrail.economy.cargoOf(id).count, wagon);
  await tapButton(".engine-card .chip.go");
  const from = await p.evaluate((e) => window.woodrail.sim.findCar(e)?.train.world[0]?.x ?? null, engine);
  await p.waitForFunction((e) => window.woodrail.sim.findCar(e)?.train.speed > 0, engine, { timeout: 30000 }).catch(() => {});
  // (Watched each animation frame for 3 s: whether it went, not whether it's moving at the end, when it may have come
  // to a stand again (at the yard, or the track's end: CI once saw it there, standing, x moved on). A timer would be
  // starved by a slow page's frames and see little of it.)
  const left = await p.evaluate(
    ({ engine, wagon }) =>
      new Promise((done) => {
        const w = window.woodrail;
        let most = 0;
        let went = false;
        const t0 = performance.now();
        const look = () => {
          most = Math.max(most, w.economy.cargoOf(wagon).count);
          went ||= (w.sim.findCar(engine)?.train.speed ?? 0) > 0;
          if (performance.now() - t0 < 3000) return void requestAnimationFrame(look);
          const t = w.sim.findCar(engine)?.train;
          done({ went, speed: t?.speed ?? null, x: t?.world[0]?.x ?? null, most, count: w.economy.cargoOf(wagon).count });
        };
        requestAnimationFrame(look);
      }),
    { engine, wagon },
  );
  check("…and stay gone: the wagon empty standing, and as Go sends the train off", stood === 0 && left.went && left.x !== from && left.most === 0 && left.count === 0, JSON.stringify({ stood, from, ...left }));
}

// 12. Goods a town has bought stay bought. (Setup: the train put at the first town's station, two planks on its flatbed.)
if (!setup.error) {
  const sale = await p.evaluate(() => {
    const w = window.woodrail;
    for (const id of [...w.sim.trainIds()]) w.sim.removeTrain(id);
    const pieceId = w.world.stations.get(w.world.landscape.towns[0].id);
    const r = w.sim.addTrain(["engine", "timber"], { pieceId, pathIndex: 0, reversed: false, s: 150 });
    if (r.kind !== "placed") return { error: r.kind };
    const wagon = w.sim.getTrain(r.trainId).cars[1].id;
    w.economy.setCargo(wagon, "planks", 2);
    w.hud.hideCards();
    w.invalidate();
    return { wagon, depot: w.economy.depotAtPiece(pieceId).id };
  });
  check("setup: two planks on a flatbed at a town's station", !sale.error, JSON.stringify(sale));
  if (!sale.error) {
    await lookAt(sale.wagon, 260);
    /** Where a finger's touch is taken as the planks on the wagon ("car") or on the platform ("pile"): only aims. */
    const planksAt = async (on) => {
      await settle();
      return p.evaluate(
        ({ on, sale }) => {
          const w = window.woodrail;
          for (let y = 60; y < innerHeight - 60; y += 5)
            for (let x = 5; x < innerWidth - 5; x += 5) {
              if (document.elementFromPoint(x, y) !== w.canvas) continue;
              const hit = w.interaction.pick(x, y, true);
              if (hit?.kind === "cargo" && hit.cargo === "planks" && hit.slot.kind === on && (on === "car" ? hit.slot.carId === sale.wagon : hit.slot.depotId === sale.depot)) return { x, y };
            }
          return null;
        },
        { on, sale },
      );
    };
    /**
     * Glide to the platform's planks: they're off to the side of the wagon. (Setup: the town's half minute till it uses
     * one up starts again, so a slow page doesn't lose the plank while it's looked for.)
     */
    const lookAtPile = () =>
      p.evaluate((depot) => {
        const w = window.woodrail;
        w.economy.depot(depot).timer = 0;
        const at = w.depotView.piles().find((q) => q.depotId === depot && q.cargo === "planks");
        w.director.glideTo(new w.camera.position.constructor(at.x, 0, at.z), 260, { duration: 0.1 });
      }, sale.depot);
    const now = () =>
      p.evaluate(({ wagon, depot }) => {
        const w = window.woodrail;
        const d = w.economy.depot(depot);
        return { aboard: w.economy.cargoOf(wagon).count, sold: w.economy.delivered.get(d.townId) ?? 0, pile: d.piles.reduce((n, k) => n + k, 0), coins: document.querySelector(".coins")?.textContent, card: w.interaction.trainHand.selectedDepot };
      }, sale);
    const was = await now();
    const onWagon = await planksAt("car");
    if (onWagon) await p.touchscreen.tap(onWagon.x, onWagon.y);
    await p.waitForFunction(({ wagon }) => window.woodrail.economy.cargoOf(wagon).count === 1, sale, { timeout: 10000 }).catch(() => {});
    // (The coins come on the game's own next second: waited for, not a fixed second, which a slow machine's missed.)
    await p.waitForFunction((coins) => document.querySelector(".coins")?.textContent !== coins, was.coins, { timeout: 10000 }).catch(() => {});
    await settle();
    const sold = await now();
    check("a tap on the planks aboard sells one to the town, for coins", !!onWagon && sold.aboard === 1 && sold.sold === was.sold + 1 && sold.coins !== was.coins, JSON.stringify({ onWagon, was, sold }));
    await lookAtPile();
    const onPile = await planksAt("pile");
    if (onPile) await p.touchscreen.tap(onPile.x, onPile.y);
    await p.waitForFunction((d) => window.woodrail.interaction.trainHand.selectedDepot === d, sale.depot, { timeout: 10000 }).catch(() => {});
    const kept = await now();
    check("a tap on what the town bought leaves it there and opens the town's card", !!onPile && kept.card === sale.depot && kept.aboard === 1 && kept.pile === sold.pile && kept.sold === sold.sold && kept.coins === sold.coins, JSON.stringify({ onPile, kept }));
    await shot("5-bought-card");
    // A drag (a finger rested on it, then moved).
    await p.evaluate(() => (window.woodrail.interaction.clearSelection?.(), window.woodrail.hud.hideCards()));
    await lookAtPile();
    const from = await planksAt("pile");
    // (Seen, not only in the page: drawn, and on the screen. Watched from before the touch: it's up for two seconds or so.)
    const seen = p
      .waitForFunction(
        () => {
          const el = [...document.querySelectorAll("body *")].find((e) => e.children.length === 0 && e.textContent === "Sold: what a town buys stays there");
          const r = el?.getBoundingClientRect();
          return !!r && r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && el.checkVisibility({ opacityProperty: true });
        },
        null,
        { timeout: 20000 },
      )
      .then(() => true, () => false);
    if (from) {
      const cdp = await ctx.newCDPSession(p);
      const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
      await touch("touchStart", from.x, from.y);
      await Promise.race([seen, p.waitForTimeout(5000)]);
      await shot("6-bought-drag");
      for (let k = 1; k <= 6; k++) await touch("touchMove", from.x + 8 * k, from.y + 8 * k);
      await touch("touchEnd");
    }
    const said = await seen;
    const after = await now();
    check("a drag doesn't lift it either, and says why", !!from && said && after.aboard === 1 && after.pile === sold.pile && after.sold === sold.sold && after.coins === sold.coins, JSON.stringify({ from, said, after }));
  }
}

check("no page errors", errors.length === 0, errors.slice(0, 5).join(" | "));
await b.close();
await server.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
