// End-to-end: a warehouse's stock levels (Keep stocked, spec docs/superpowers/specs/2026-11-30-stock-levels.md; Game
// mode, a 390×844 phone with touch). A new game; track from the first town's station to the forest yard and on to the
// sawmill, a warehouse on the way (the warehouse suite's set-up). On the warehouse's card, by taps: "+ Add a good",
// Planks, then + three times on its Keep stocked line: it reads "Keep stocked 0/6", its − and + 44 px, the card inside
// the screen. A train's route forest → sawmill → warehouse by taps: it runs (the sawmill making planks all along), and
// the warehouse fills to 6 and stops: no more planks are left there however long it runs, the rest staying at the
// sawmill. − taps it down to 4 and back up, and the level is kept through a save and load. Then a second train, its
// route warehouse → town by taps: the town is supplied from the warehouse. Goods counted by the crane's own events.
//
// Usage: npm run e2e:stock-levels [-- <out dir>]   (default out: e2e-out/stock-levels)
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { aimAt } from "../../scripts/e2e/lib/aim.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/stock-levels";
mkdirSync(OUT, { recursive: true });
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5398, strictPort: false }, logLevel: "error" });
await server.listen();
await server.warmupRequest("/src/main.ts");
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
await ctx.addInitScript(() => {
  localStorage.setItem("woodrail.helpSeen", "1");
  window.__allClicks = 0;
  window.addEventListener("click", () => window.__allClicks++, { capture: true });
});
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});
let failures = 0;
const check = (what, ok, detail = "") => {
  if (!ok) failures++;
  console.log(ok ? "PASS" : "FAIL", what, detail);
};
const shot = (n) => p.screenshot({ path: `${OUT}/${n}.png`, timeout: 120000 }).catch((e) => console.log(`(no picture ${n}: ${e.message.split("\n")[0]})`));
const frames = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const settle = () => p.evaluate(() => Promise.race([window.woodrail.settled(3), new Promise((r) => setTimeout(r, 20000))]));
/** A tap, then its click seen (the click shield counts it too) and a frame after. */
const tapped = async (act) => {
  const before = await p.evaluate(() => window.__allClicks);
  await act();
  await p.waitForFunction((n) => window.__allClicks > n, before, { timeout: 60000 }).catch(() => {});
  await frames();
};
const worldAt = (what) =>
  p.evaluate((what) => {
    const w = window.woodrail;
    if (what.engine !== undefined || what.car !== undefined) {
      const found = w.sim.findCar(what.engine ?? what.car);
      const t = found.train;
      const i = what.car !== undefined ? found.index : 0;
      const [a, c] = [t.world[2 * i], t.world[2 * i + 1]];
      return { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2, z: (a.z + c.z) / 2 };
    }
    const piece = w.layout.getPiece(w.economy.depot(what.depot).pieceId);
    const q = piece.pose;
    const along = what.along ?? 108;
    return { x: q.x + Math.cos(q.heading) * along, y: piece.y, z: q.z + Math.sin(q.heading) * along };
  }, what);
const onScreen = async (what) => {
  const v = await worldAt(what);
  return p.evaluate((v) => {
    const w = window.woodrail;
    const c = new w.camera.position.constructor(v.x, v.y, v.z).project(w.camera);
    return [((c.x + 1) / 2) * innerWidth, ((1 - c.y) / 2) * innerHeight];
  }, v);
};
const showing = async (what, dist = 1300, theta = null) => {
  const v = await worldAt(what);
  await p.evaluate(([v, dist, theta]) => window.woodrail.director.glideTo(new window.woodrail.controls.target.constructor(v.x, v.y, v.z), dist, { duration: 0.2, ...(theta === null ? {} : { theta }) }), [v, dist, theta]);
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
  await frames();
};
/**
 * Tap a depot or an engine where the game's own hit test finds it (`aimAt`: a model in front of a depot's track middle,
 * or the track under an engine, took a tap meant for it; 2026-11-06, a warehouse tap that opened no card). Nowhere from
 * this side: the view turned a quarter round, as a player would, and asked again; then the old aim, its middle.
 * `cars`: a car standing on the depot counts as it (a route's stop, while planning).
 */
const tapOn = async (what, cars = false) => {
  // (A town grown by a delivery opens its "Pick one" sheet over the map: closed by its ✕ first, as a player would to
  // get back to the map. It covered the mine's first tap: the reward isn't what's tested.)
  if (await p.evaluate(() => [...document.querySelectorAll(".growth-sheet")].some((e) => !e.hidden && e.getBoundingClientRect().width > 0))) {
    await tapButton(".growth-sheet:not([hidden]) .close");
    await p.waitForFunction(() => ![...document.querySelectorAll(".growth-sheet")].some((e) => !e.hidden && e.getBoundingClientRect().width > 0), null, { timeout: 10000 });
  }
  await showing(what);
  let at = await aimAt(p, what, { cars });
  for (let k = 1; k < 4 && at === null; k++) {
    const theta = await p.evaluate((k) => {
      const w = window.woodrail;
      const o = w.camera.position.clone().sub(w.controls.target);
      return Math.atan2(o.x, o.z) + (k * Math.PI) / 2;
    }, k);
    await showing(what, 1300, theta);
    at = await aimAt(p, what, { cars });
  }
  const [x, y] = at ?? (await onScreen(what));
  await tapped(() => p.touchscreen.tap(x, y));
};
/**
 * Open a depot's or an engine's card by taps: a tap, then its card waited for; a tap that missed (no card) tried again,
 * a few times. False (said as a FAIL) if it never opened: never passed over quietly, so a missed tap isn't found later
 * as a card button's timeout.
 */
const openCard = async (what, tries = 4) => {
  const open = what.engine !== undefined ? () => window.woodrail.hud.engineCardOpen : () => window.woodrail.hud.depotCardOpen;
  for (let k = 0; k < tries; k++) {
    await tapOn(what);
    const ok = await p.waitForFunction(open, null, { timeout: 8000 }).then(
      () => true,
      () => false,
    );
    if (ok) return true;
    console.log(`(no card after a tap on ${JSON.stringify(what)}: tap ${k + 1} of ${tries}, again)`);
    await p.keyboard.press("Escape");
    await frames();
  }
  check(`the card of ${JSON.stringify(what)} opens by a tap`, false, `${tries} taps, no card`);
  return false;
};
/** A card button, once it's drawn and has stood still past the card tap guard. */
const tapButton = async (sel) => {
  await p.waitForFunction((sel) => [...document.querySelectorAll(sel)].some((e) => e.getBoundingClientRect().width > 0), sel, { timeout: 30000 });
  await frames();
  await p.waitForTimeout(400);
  const [x, y] = await p.evaluate((sel) => {
    const r = [...document.querySelectorAll(sel)].find((e) => e.getBoundingClientRect().width > 0).getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  }, sel);
  await tapped(() => p.touchscreen.tap(x, y));
};
const routeStops = (e) => p.evaluate((e) => window.woodrail.economy.routeOf(e)?.stops.map((s) => s.depotId) ?? null, e);
/** A route planned by taps: the engine, Plan a route, each place on the map, Done. */
const planRoute = async (engine, places) => {
  await openCard({ engine });
  await tapButton(".engine-extra .route-plan");
  for (const d of places) await tapOn({ depot: d }, true);
  await tapButton(".line-sheet .route-plan.on");
};

// 1. A new game.
await p.goto(PAGE);
await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.classList.contains("primary")).click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 180000 });
await settle();
await p.keyboard.press("Escape");
await p.evaluate(() => document.querySelector(".coach:not([hidden]) .coach-skip")?.click());

// 2. Setup (not what's tested): Routes and Warehouses learned (a shortcut to the state), track from the first town's
// station to the forest yard and on to the sawmill, laid by the player's own pathfinder, and a straight on the way
// swapped for a warehouse (as a drop would put one in a line). An engine and two flatbeds put down at the warehouse
// (as the tray would), lever off.
const setup = await p.evaluate(async () => {
  const { play } = await import("/src/play/player.ts");
  const { rulesFor } = await import("/src/play/rules.ts");
  const { connectorRef } = await import("/src/track/layout.ts");
  const w = window.woodrail;
  w.learn("routes");
  w.learn("warehouses");
  const town = w.world.landscape.towns[0].id;
  const station = w.world.stations.get(town);
  const depotPiece = (type) => [...w.world.depots.values()].find((id) => w.layout.getPiece(id)?.type === type);
  const forest = depotPiece("depot-forest");
  const sawmill = depotPiece("depot-sawmill");
  if (forest === undefined || sawmill === undefined) return { error: "no forest or sawmill" };
  const lay = (a, b) => {
    const before = new Set(w.layout.pieceIds());
    for (const [i, j] of [[1, 0], [1, 1], [0, 0], [0, 1]]) {
      if (w.layout.joinedConnector(connectorRef(a, i)) !== -1 || w.layout.joinedConnector(connectorRef(b, j)) !== -1) continue;
      const r = play(w.world.layout, w.editor(), connectorRef(a, i), connectorRef(b, j), { blocked: rulesFor(w.world), maxPieces: 80, fiddle: 3 });
      if (r.ok) return [...w.layout.pieceIds()].filter((id) => !before.has(id));
    }
    return null;
  };
  const toForest = lay(station, forest);
  if (!toForest) return { error: "no track to the forest" };
  const toMill = lay(forest, sawmill);
  if (!toMill) return { error: "no track from the forest to the sawmill" };
  // (A straight in the middle of the station's run, away from both ends.)
  const straights = toForest.filter((id) => w.layout.getPiece(id).type === "straight-216");
  if (straights.length < 3) return { error: `too few straights to the forest: ${straights.length}` };
  const store = w.editor().swap(straights[Math.floor(straights.length / 2)], "depot-warehouse");
  // (Another straight, nearer the station, for the mine later.)
  window.__mineAt = straights[1];
  if (store === -1) return { error: "no warehouse swapped in" };
  const depot = (id, role) => w.economy.depotAtPiece(id) ?? w.economy.addDepot(role, id);
  const ids = { forest: depot(forest, "forest").id, sawmill: depot(sawmill, "sawmill").id, warehouse: depot(store, "warehouse").id, town: w.economy.depotAtPiece(station)?.id };
  const put = () => {
    for (const s of [0, 20, 40, 60]) {
      const r = w.sim.addTrain(["engine", "timber", "timber"], { pieceId: store, pathIndex: 0, reversed: false, s });
      if (r.kind === "placed") {
        const e = w.sim.getTrain(r.trainId).cars[0].id;
        w.sim.setLever(e, 0);
        return e;
      }
    }
    return -1;
  };
  window.__put = put;
  window.__store = ids.warehouse;
  // Harness shortcut: the game's own sim and economy ticks (as `Game.frame` runs them), run ahead of SwiftShader's few
  // frames a second; the forest kept stocked (its logs aren't what's tested). The crane's events counted by depot.
  const { PILE_CAP } = await import("/src/economy/constants.ts");
  const { CARGO } = await import("/src/economy/cargo.ts");
  window.__run = (secs) => {
    const n = { loaded: {}, unloaded: {} };
    for (let i = 0; i < secs * 120; i++) {
      if (i % 120 === 0) for (const d of w.economy.allDepots()) if (d.role === "forest") d.piles[CARGO.log.index] = PILE_CAP;
      w.sim.tick();
      w.economy.tick();
      for (const ev of w.economy.drainEvents()) {
        if (ev.kind !== "loaded" && ev.kind !== "unloaded") continue;
        const k = `${ev.depotId}:${ev.cargo}`;
        n[ev.kind][k] = (n[ev.kind][k] ?? 0) + 1;
      }
    }
    w.invalidate();
    return n;
  };
  const engine = put();
  w.invalidate();
  return { ...ids, engine, laid: toForest.length + toMill.length };
});
check("setup: station → warehouse → forest → sawmill, a train at the warehouse", !setup.error && setup.engine !== -1 && setup.town !== undefined, JSON.stringify(setup));
if (!setup.error && setup.engine !== -1) {
  const { forest, sawmill, warehouse, town, engine } = setup;
  const planks = (d) => p.evaluate(async (d) => (await import("/src/economy/cargo.ts")).CARGO.planks.index, null).then((i) => p.evaluate(([d, i]) => window.woodrail.economy.depot(d).piles[i], [d, i]));
  const level = () => p.evaluate(async (d) => window.woodrail.economy.depot(d).stock[(await import("/src/economy/cargo.ts")).CARGO.planks.index], warehouse);
  const lineText = () => p.evaluate(() => document.querySelector(".depot-store .store-level .store-sub")?.textContent ?? null);

  // (The hand-run train at the warehouse says once why nothing happens there: the toast waited for, as the warehouse
  // suite does, so it isn't over the yard as it's tapped.)
  const STORE_NO_ROUTE = "Warehouses trade with trains on a route. Plan a route with a stop here";
  await p.waitForFunction((t) => window.woodrail.hud.hasToast(t), STORE_NO_ROUTE, { timeout: 30000 }).catch(() => {});
  await shot("0-start");

  // 2. The warehouse's card, by taps: + Add a good, Planks; its Keep stocked line reads off; + three times.
  await openCard({ depot: warehouse });
  await settle();
  await tapButton(".depot-store .store-add");
  await tapButton('.depot-store [data-list="planks"]');
  const off = await lineText();
  check("planks listed by taps: its Keep stocked line reads off", off === "Keep stocked: off", JSON.stringify(off));
  for (let k = 0; k < 3; k++) await tapButton('.depot-store [data-stock="planks"][data-step="1"]');
  const set = await p.evaluate(() => {
    const card = document.querySelector(".depot-card").getBoundingClientRect();
    const btns = [...document.querySelectorAll(".depot-store .store-level button")].filter((b) => b.getBoundingClientRect().width > 0).map((b) => ({ w: b.offsetWidth, h: b.offsetHeight, right: b.getBoundingClientRect().right }));
    return { text: document.querySelector(".depot-store .store-level .store-sub")?.textContent, btns, left: card.left, right: card.right };
  });
  check("…+ tapped three times: Keep stocked 0/6", set.text === "Keep stocked 0/6" && (await level()) === 6, JSON.stringify(set));
  check("…its − and + 44 px, inside a 390 px screen", set.btns.length === 2 && set.btns.every((x) => x.w >= 44 && x.h >= 44 && x.right <= 390) && set.left >= 0 && set.right <= 390, JSON.stringify(set));
  await shot("1-keep-stocked-6");
  await p.keyboard.press("Escape");

  // 3. Route 1 by taps: forest, sawmill, warehouse. It runs: the warehouse fills to 6 and stops there.
  await planRoute(engine, [forest, sawmill, warehouse]);
  const stops1 = await routeStops(engine);
  check("route 1 planned by taps: forest, sawmill, warehouse", JSON.stringify(stops1) === JSON.stringify([forest, sawmill, warehouse]), JSON.stringify(stops1));
  await p.keyboard.press("Escape");
  await p.evaluate((e) => window.woodrail.sim.setLever(e, 1), engine);
  const run1 = await p.evaluate(() => window.__run(480));
  const held1 = await planks(warehouse);
  const made = run1.loaded[`${sawmill}:planks`] ?? 0;
  check("route 1: planks loaded at the sawmill and left at the warehouse, up to its level of 6", held1 === 6 && (run1.unloaded[`${warehouse}:planks`] ?? 0) === 6 && made === 6, JSON.stringify({ held1, run1 }));
  const sawStock = await planks(sawmill);
  const run1b = await p.evaluate(() => window.__run(240));
  check("…and stops: four more minutes, no planks loaded for it or left there, the sawmill keeps its own", (run1b.loaded[`${sawmill}:planks`] ?? 0) === 0 && (run1b.unloaded[`${warehouse}:planks`] ?? 0) === 0 && (await planks(warehouse)) === 6 && (await planks(sawmill)) >= sawStock, JSON.stringify({ run1b, sawStock }));
  await p.evaluate((e) => window.woodrail.sim.setLever(e, 0), engine);
  await p.evaluate(() => window.__run(20));
  await openCard({ depot: warehouse });
  await settle();
  const full = await lineText();
  check("…the card says so: Keep stocked 6/6", full === "Keep stocked 6/6", JSON.stringify(full));
  await shot("2-keep-stocked-full");

  // 4. − down to 4 by taps; + back up to 6. The level kept through a save and load (the game's own).
  await tapButton('.depot-store [data-stock="planks"][data-step="-1"]');
  check("…− tapped: Keep stocked 6/4", (await lineText()) === "Keep stocked 6/4" && (await level()) === 4, JSON.stringify(await lineText()));
  await tapButton('.depot-store [data-stock="planks"][data-step="1"]');
  check("…+ tapped: back to 6/6", (await lineText()) === "Keep stocked 6/6" && (await level()) === 6, JSON.stringify(await lineText()));
  await p.keyboard.press("Escape");
  const kept = await p.evaluate(async (d) => {
    const { serializeWorld, deserializeWorld } = await import("/src/persist/save.ts");
    const { CARGO } = await import("/src/economy/cargo.ts");
    const data = JSON.parse(JSON.stringify(serializeWorld(window.woodrail.world)));
    const back = deserializeWorld(data);
    return back.ok ? back.value.economy.depot(d).stock[CARGO.planks.index] : back.error;
  }, warehouse);
  check("…its level kept through a save and load", kept === 6, JSON.stringify(kept));

  // 5. The first train put away (harness shortcut: the toy box, as a drag there would); a second at the warehouse, its
  // route warehouse → town by taps: the town is supplied from the warehouse's stock.
  await p.evaluate((e) => (window.woodrail.sim.removeTrain(window.woodrail.sim.findCar(e).train.id), window.woodrail.invalidate()), engine);
  const engine2 = await p.evaluate(() => window.__put());
  check("a second train at the warehouse", engine2 !== -1);
  await planRoute(engine2, [warehouse, town]);
  const stops2 = await routeStops(engine2);
  check("route 2 planned by taps: warehouse, town", JSON.stringify(stops2) === JSON.stringify([warehouse, town]), JSON.stringify(stops2));
  await p.keyboard.press("Escape");
  await p.evaluate((e) => window.woodrail.sim.setLever(e, 1), engine2);
  const run2 = await p.evaluate(() => window.__run(300));
  const picked = run2.loaded[`${warehouse}:planks`] ?? 0;
  const delivered = run2.unloaded[`${town}:planks`] ?? 0;
  check("route 2: the town supplied from the warehouse's stock (picked up there, delivered)", picked >= 3 && delivered >= 3 && (await planks(warehouse)) < 6, JSON.stringify({ picked, delivered, run2 }));
  await shot("3-town-supplied");
}

check("no page errors", errors.length === 0, errors.slice(0, 5).join(" | "));
await b.close();
await server.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
