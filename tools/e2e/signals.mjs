// End-to-end: signals the player places (docs/superpowers/specs/2026-10-31-signals.md §10.2), Game mode on a 390×844
// phone with touch. Setup learns Switches, Signals and Routes and lays a line from the first town's station to the
// forest with the game's own pathfinder (named shortcuts: not what's tested). Then, all by the player's touches:
//   1-2. The Signal dragged from the Switch shelf onto the line, along it the way trains go: the ghost snaps to a joint
//        facing that way, the blocks are tinted (an overlay mesh shown), each pointer move costs under 1 ms (median).
//   3. Let go: on that joint, the tint gone. A long press on its post: its card, the tint back; Turn round turns it
//      (its post crosses the track), and back. A tap opens its card too (as any piece's); Always red holds it, Auto
//      lets it go (signals audit U5: a tap used to hold it, and the card took a long press). The Signal tool: tapped in
//      the tray, a tap on the track puts another down; tapped again, it's put away. Undo takes the last one away.
//
// Groups (`-- --list`): `pairs` is all of the above and the parts below (4-8); `one-way` (a phone, by touch) and
// `one-way-mouse` (a 1440×900 page) the One way, the Signals shelf's second tile: a signal alone, facing the way it's
// dragged or drawn along the track, placed where its preview stood; its card's Both ways and a pair's One way only; and
// its payoff, a train following another on the stretch it guards. `one-way-route` (a 1440×900 page): One way dragged
// onto a passing loop's main road; its payoff, the line's train coming back by the side road, never against it.
//
// Usage: npm run e2e:signals [-- <out dir>]   (default out: e2e-out/signals)
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { pinClocksIn, stillIndustriesIn } from "../../scripts/e2e/pin-clocks.mjs";
import { groups } from "../../scripts/e2e/lib/groups.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/signals";
mkdirSync(OUT, { recursive: true });
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5396, strictPort: false }, logLevel: "error" });
await server.listen();
await server.warmupRequest("/src/main.ts");
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
// (Clocks held still: this counts idle frames, and a clock in view draws one at each minute; e2e:station-clock tests that.)
pinClocksIn(b);
// (Industries' axes and saws held still: not what this tests, and in view they keep `settled()` and idle counts waiting.)
stillIndustriesIn(b);
const errors = [];
/** A page of its own (each group's: a new game), a phone with touch or a desktop page with a mouse. */
const open = async ({ phone = true } = {}) => {
  const ctx = await b.newContext(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => {
    localStorage.setItem("woodrail.helpSeen", "1");
    window.__allClicks = 0;
    window.addEventListener("click", () => window.__allClicks++, { capture: true });
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  return { ctx, page, session: await ctx.newCDPSession(page) };
};
let { ctx, page: p, session: cdp } = await open();
const results = [];
const check = (what, ok, detail = "") => {
  results.push({ name: what, ok: !!ok });
  console.log(ok ? "PASS" : "FAIL", what, detail);
};
const suite = groups("signals", { results, errors, check });
const shot = (n) => p.screenshot({ path: `${OUT}/${n}.png`, timeout: 120000 }).catch((e) => console.log(`(no picture ${n}: ${e.message.split("\n")[0]})`));
const frames = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const settle = () => p.evaluate(() => Promise.race([window.woodrail.settled(3), new Promise((r) => setTimeout(r, 20000))]));
/** A tap, then its click seen (the click shield counts it too) and a frame after. */
const tapped = async (act) => {
  const before = await p.evaluate(() => window.__allClicks);
  await act();
  await p.waitForFunction((n) => window.__allClicks > n, before, { timeout: 30000 }).catch(() => {});
  await frames();
};
/** Stamped touches (each with when it happens: a slow machine delivers them late). */
const touch = (type, x, y, t) => cdp.send("Input.dispatchTouchEvent", { type, timestamp: t, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
/** A world point's place on screen (CSS px). */
const screenOf = (v) =>
  p.evaluate((v) => {
    const w = window.woodrail;
    const c = new w.camera.position.constructor(v.x, v.y, v.z).project(w.camera);
    const r = w.canvas.getBoundingClientRect();
    return [r.left + ((c.x + 1) / 2) * r.width, r.top + ((1 - c.y) / 2) * r.height];
  }, v);
const glideTo = async (v, dist = 900) => {
  await p.evaluate(([v, dist]) => window.woodrail.director.glideTo(new window.woodrail.controls.target.constructor(v.x, v.y, v.z), dist, { duration: 0.2 }), [v, dist]);
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
  await frames();
};
/** A card's chip by its text, once drawn and still past the card tap guard. */
const tapChip = async (text, sel = ".lever-chip") => {
  await p.waitForFunction(([t, sel]) => [...document.querySelectorAll(`.piece-card ${sel}`)].some((e) => e.getBoundingClientRect().width > 0 && e.textContent === t), [text, sel], { timeout: 20000 });
  await frames();
  await p.waitForTimeout(400);
  const [x, y] = await p.evaluate(([t, sel]) => {
    const r = [...document.querySelectorAll(`.piece-card ${sel}`)].find((e) => e.getBoundingClientRect().width > 0 && e.textContent === t).getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  }, [text, sel]);
  await tapped(() => p.touchscreen.tap(x, y));
};
const tapAt = (x, y) => tapped(() => p.touchscreen.tap(x, y));
const marks = () => p.evaluate(() => [...window.woodrail.layout.signals()].map((m) => ({ id: m.id, at: m.at, held: m.held, style: m.style })));
const tintShown = () => p.evaluate(() => window.woodrail.blockTint.mesh.visible && (window.woodrail.blockTint.mesh.geometry.getAttribute("position")?.count ?? 0) > 0);

/** Into Game mode from the title (a new game, or the saved one after a reload). */
const start = async () => {
  await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
  await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.classList.contains("primary")).click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
  await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 180000 });
  await settle();
  await p.keyboard.press("Escape");
};
/**
 * The Signal dragged out of the Switch shelf (opened if it isn't) and along the track toward a joint, the way trains
 * go, then let go: the joint end it went on (−1: none).
 */
const dragSignal = async (joint, key = "signal") => {
  const shelf = await p.evaluate((key) => {
    // (The shelf open already: the Signal's on the tray.)
    if (document.querySelector(`.scroller .tray-item[data-key="${key}"]`)) return null;
    const g = [...document.querySelectorAll(".scroller .tray-group")].find((b) => b.querySelector(".label")?.textContent === "Signals");
    if (!g) return null;
    g.scrollIntoView({ inline: "center" });
    const r = g.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  }, key);
  if (shelf) await tapAt(...shelf);
  const from = await tileAt(key);
  if (!from) return -1;
  const before = new Set((await marks()).map((m) => m.id));
  const [bx, by] = await screenOf({ x: joint.x - Math.cos(joint.heading) * 120, y: joint.y, z: joint.z - Math.sin(joint.heading) * 120 });
  const [nx, ny] = await screenOf({ x: joint.x - Math.cos(joint.heading) * 30, y: joint.y, z: joint.z - Math.sin(joint.heading) * 30 });
  let t = Date.now() / 1000;
  await touch("touchStart", from[0], from[1], t);
  for (let k = 1; k <= 12; k++) await touch("touchMove", from[0] + ((bx - from[0]) * k) / 12, from[1] + ((by + 56 - from[1]) * k) / 12, (t += 0.03));
  midHeld = await p.evaluate(() => ({ kind: window.woodrail.interaction.mode.kind, from: null }));
  midHeld.from = from;
  midHeld.to = [bx, by, nx, ny];
  for (let k = 1; k <= 10; k++) await touch("touchMove", bx + ((nx - bx) * k) / 10, by + 56 + ((ny - by) * k) / 10, (t += 0.03));
  await frames();
  // (Where the preview's posts stood just before it was let go: each ghost model's foot, world plan x, z.)
  lastHeld = await p.evaluate(() => {
    const m = window.woodrail.interaction.mode;
    return { kind: m.kind, target: m.target, overTray: m.overTray, cramped: window.woodrail.interaction.signals.signalCramped };
  });
  lastFeet = await p.evaluate(() => {
    const w = window.woodrail;
    const m = w.interaction.mode;
    return ["post0", "post1"].map((n) => {
      const post = m.ghost?.getObjectByName(n);
      const f = post?.visible ? post.getObjectByName("model")?.children[0] : null;
      if (!f || !m.ghost.visible) return null;
      f.updateWorldMatrix(true, false);
      const v = f.getWorldPosition(new w.camera.position.constructor());
      return { x: v.x, z: v.z };
    });
  });
  await touch("touchEnd", 0, 0, (t += 0.05));
  await settle();
  return (await marks()).find((m) => !before.has(m.id))?.at ?? -1;
};
/** A tray tile by its key, scrolled into view: its middle on screen (null: not on the tray). */
const tileAt = async (key) => {
  await p.evaluate((key) => document.querySelector(`.scroller .tray-item[data-key="${key}"]`)?.scrollIntoView({ inline: "center" }), key);
  await frames();
  return p.evaluate((key) => {
    const e = document.querySelector(`.scroller .tray-item[data-key="${key}"]`);
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  }, key);
};
/** The Signals shelf opened on the tray (by a tap, or a click on a page with no touch): false if it isn't there. */
const openSignalsShelf = async (mouse = false) => {
  const at = await p.evaluate(() => {
    if (document.querySelector('.scroller .tray-item[data-key="signal"]')) return "open";
    const g = [...document.querySelectorAll(".scroller .tray-group")].find((b) => b.querySelector(".label")?.textContent === "Signals");
    if (!g) return null;
    g.scrollIntoView({ inline: "center" });
    const r = g.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  });
  if (at === "open") return true;
  if (!at) return false;
  if (mouse) await tapped(() => p.mouse.click(...at));
  else await tapAt(...at);
  return true;
};
/** The middle of `dragSignal`'s path along the track to a joint (75 mm back): where to frame, so the finger stays on screen. */
const alongBack = (j) => ({ x: j.x - Math.cos(j.heading) * 75, y: j.y, z: j.z - Math.sin(j.heading) * 75 });
/** The preview's posts' feet as `dragSignal` last let go (null each where it wasn't shown). */
let lastFeet = [null, null];
/** The drag as `dragSignal` last let go: its mode, target joint, over the tray, the joint it found cramped. */
let lastHeld = null;
let midHeld = null;

/**
 * Setup (not what's tested): Switches, Signals and Routes learned; the station's line to the forest laid by the game's
 * own pathfinder. The joint to put a signal on (`at`, `joint`): in the middle of the line, between two pieces of plain
 * track; `second`, another a quarter of the way along.
 */
const layLine = () => p.evaluate(async () => {
  const { play } = await import("/src/play/player.ts");
  const { rulesFor } = await import("/src/play/rules.ts");
  const { connectorRef, pieceOfRef } = await import("/src/track/layout.ts");
  const w = window.woodrail;
  for (const r of ["switches", "routes"]) w.learn(r);
  const town = w.world.landscape.towns[0].id;
  const station = w.world.stations.get(town);
  const forest = [...w.world.depots.values()].find((id) => w.layout.getPiece(id)?.type === "depot-forest");
  if (forest === undefined) return { error: "no forest" };
  const before = new Set(w.layout.pieceIds());
  let line = null;
  for (const [i, j] of [[1, 0], [1, 1], [0, 0], [0, 1]]) {
    const r = play(w.world.layout, w.editor(), connectorRef(station, i), connectorRef(forest, j), { blocked: rulesFor(w.world), maxPieces: 80, fiddle: 3 });
    if (r.ok) {
      line = [...w.layout.pieceIds()].filter((id) => !before.has(id));
      break;
    }
  }
  if (!line) return { error: "no line to the forest" };
  // (Two pieces joined end to end, both with one path, in the middle of the line: the approach piece and the next.)
  const plain = (id) => w.layout.getPiece(id).type.startsWith("straight") || w.layout.getPiece(id).type.startsWith("curve");
  const pairs = [];
  for (const a of line) {
    if (!plain(a)) continue;
    for (const c of [0, 1]) {
      const o = w.layout.joinedConnector(connectorRef(a, c));
      if (o === -1) continue;
      const bId = pieceOfRef(o);
      if (line.includes(bId) && plain(bId)) pairs.push({ a, c, b: bId });
    }
  }
  if (pairs.length === 0) return { error: "no joint between plain pieces" };
  const pick = pairs[Math.floor(pairs.length / 2)];
  const at = connectorRef(pick.a, pick.c);
  const { jointPose } = await import("/src/game/signal-place.ts");
  const j = jointPose(w.layout, at);
  w.invalidate();
  return { at, a: pick.a, b: pick.b, joint: j, laid: line.length, second: pairs[Math.floor(pairs.length / 4)] };
});
/**
 * Setup for the payoff (harness shortcuts: laid on the flat table past the land's edge, depots, trains and their line
 * made by the economy's own functions, as a player's taps would): a line of two trains between two loops, the forest
 * and the sawmill at its ends. `window.__lineTrains()` puts the trains back where they began; `__lineRun(secs)` ticks
 * the game's own sim and economy ahead (the forest kept stocked), counting deliveries and ticks both ran in the stretch.
 */
const layLoopLine = () => p.evaluate(async () => {
  const w = window.woodrail;
  const { chain, loopOn } = await import("/src/economy/loop-fixtures.ts");
  const { appendPiece, connectorRef } = await import("/src/track/index.ts");
  const { editLine, joinLine } = await import("/src/game/lines.ts");
  const { CARGO } = await import("/src/economy/cargo.ts");
  const { PILE_CAP } = await import("/src/economy/constants.ts");
  // (Clear what parts 1-3 and 6 left: their marks, so the payoff's run is about this line's signal only.)
  for (const m of [...w.layout.signals()]) w.layout.removeSignal(m.id);
  const b = w.director.bounds;
  const S = "straight-216";
  const x0 = b.x0 + 260;
  const z = b.z1 - 260;
  const [a] = [w.layout.addPiece("depot-forest", { x: x0, z, heading: 0 })];
  appendPiece(w.layout, "buffer-turnback", false, connectorRef(a, 0));
  const [w1] = chain(w.layout, [S], connectorRef(a, 1));
  const l1 = loopOn(w.layout, connectorRef(w1, 1), [S, S], [S]);
  const mid = chain(w.layout, Array(10).fill(S), connectorRef(l1.s2, 0));
  const l2 = loopOn(w.layout, connectorRef(mid[9], 1), [S, S], [S]);
  const [, bb] = chain(w.layout, [S, "depot-sawmill"], connectorRef(l2.s2, 0));
  appendPiece(w.layout, "buffer-turnback", false, connectorRef(bb, 1));
  const forest = w.economy.addDepot("forest", a).id;
  const mill = w.economy.addDepot("sawmill", bb).id;
  const put = (pieceId) => {
    const r = w.sim.addTrain(["engine", "timber", "timber"], { pieceId, pathIndex: 0, reversed: false, s: 60 });
    if (r.kind !== "placed") return -1;
    const e = w.sim.getTrain(r.trainId).cars[0].id;
    w.sim.setLever(e, 1);
    return e;
  };
  const starts = [mid[1], l1.main[0]];
  window.__lineTrains = () => {
    for (const e of window.__engines ?? []) {
      const t = w.sim.findCar(e)?.train;
      if (t) w.sim.removeTrain(t.id);
    }
    w.economy.prune();
    const engines = starts.map(put);
    const red = editLine(w.economy, engines[0], (s) => s.push({ depotId: forest, action: "auto" }, { depotId: mill, action: "auto" }));
    joinLine(w.economy, engines[1], red.id);
    for (const e of engines) w.economy.routeOf(e).next = 1;
    window.__engines = engines;
    w.invalidate();
    return engines;
  };
  // Ticks run ahead: goods unloaded at the mill by each engine's train, and ticks both trains ran in the long stretch.
  window.__lineRun = (secs) => {
    const out = { unloaded: 0, together: 0, arrived: {}, firstAtMill: {} };
    const engines = window.__engines;
    const onMid = (e) => {
      const t = w.sim.findCar(e)?.train;
      return !!t && t.speed > 1 && t.bogies.some((x) => mid.includes(x.pieceId));
    };
    for (let i = 0; i < secs * 120; i++) {
      // (The forest kept stocked and the mill's yard cleared, so neither run is held up by the other's goods.)
      if (i % 120 === 0) {
        w.economy.depot(forest).piles[CARGO.log.index] = PILE_CAP;
        w.economy.depot(mill).piles[CARGO.log.index] = 0;
      }
      const before = engines.map((e) => w.economy.routeOf(e)?.at ?? false);
      w.sim.tick();
      w.economy.tick();
      for (const ev of w.economy.drainEvents()) if (ev.kind === "unloaded" && ev.depotId === mill) out.unloaded++;
      engines.forEach((e, k) => {
        if (!before[k] && w.economy.routeOf(e)?.at) {
          out.arrived[k] = (out.arrived[k] ?? 0) + 1;
          const r = w.economy.routeOf(e);
          if (r.stops[r.next]?.depotId === mill && out.firstAtMill[k] === undefined) out.firstAtMill[k] = i / 120;
        }
      });
      if (onMid(engines[0]) && onMid(engines[1])) out.together++;
    }
    w.invalidate();
    return out;
  };
  window.__lineTrains();
  return { mid, joint: (await import("/src/game/signal-place.ts")).jointPose(w.layout, connectorRef(mid[4], 1)), at: connectorRef(mid[4], 1), engines: window.__engines };
});

suite.add("pairs", async () => {
// A new game.
await p.goto(PAGE);
await start();
await p.evaluate(() => document.querySelector(".coach:not([hidden]) .coach-skip")?.click());

// Setup (not what's tested): Switches, Signals and Routes learned; the station's line to the forest laid by the game's
// own pathfinder. The joint to put the signal on: in the middle of the line, between two pieces of plain track.
const setup = await layLine();
check("setup: a line from the station to the forest, a joint mid-way", !setup.error, JSON.stringify(setup));
if (!setup.error) {
  const { at, joint } = setup;
  await glideTo(joint, 800);
  await settle();
  await shot("0-line");

  // 1-2. The Signal dragged from its own Signals shelf along the line the way trains go (toward the joint), and held there.
  const opened = await p.evaluate(() => {
    const groups = [...document.querySelectorAll(".scroller .tray-group")];
    const g = groups.find((b) => b.querySelector(".label")?.textContent === "Signals");
    if (!g) return null;
    g.scrollIntoView({ inline: "center" });
    const r = g.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  });
  check("the Signals shelf is on the tray", !!opened);
  if (opened) await tapAt(...opened);
  await p.evaluate(() => document.querySelector('.scroller .tray-item[data-key="signal"]')?.scrollIntoView({ inline: "center" }));
  await frames();
  const from = await p.evaluate(() => {
    const e = document.querySelector('.scroller .tray-item[data-key="signal"]');
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  });
  // (Its picture is the signal (a post with red and green lamps), drawn as the pieces' are: not a track piece.)
  const tile = await p.waitForFunction(() => {
    const items = [...document.querySelectorAll(".scroller .tray-item:not(.tray-back)")];
    const e = document.querySelector('.scroller .tray-item[data-key="signal"]');
    return e && e.querySelector("img") ? { first: items[0] === e, src: e.querySelector("img").src.length } : null;
  }, null, { timeout: 30000 }).then((h) => h.jsonValue()).catch(() => null);
  check("the Signal is first on its own shelf, its picture drawn", !!tile?.first && tile.src > 100, JSON.stringify(tile));
  await shot("0b-tray-signals");
  check("the Signal is on the Signals shelf", !!from, from ? "" : JSON.stringify(await p.evaluate(() => [...document.querySelectorAll(".scroller .tray-item")].map((e) => e.dataset.key ?? e.querySelector(".label")?.textContent))));
  // (On touch a held thing rides 56 px above the finger: the finger goes that far below the track.)
  const back = { x: joint.x - Math.cos(joint.heading) * 120, y: joint.y, z: joint.z - Math.sin(joint.heading) * 120 };
  const near = { x: joint.x - Math.cos(joint.heading) * 30, y: joint.y, z: joint.z - Math.sin(joint.heading) * 30 };
  const [bx, by] = await screenOf(back);
  const [nx, ny] = await screenOf(near);
  let held = null;
  if (from) {
    await p.evaluate(() => (window.woodrail.interaction.signalMoveMs.length = 0));
    let t = Date.now() / 1000;
    await touch("touchStart", from[0], from[1], t);
    for (let k = 1; k <= 12; k++) await touch("touchMove", from[0] + ((bx - from[0]) * k) / 12, from[1] + ((by + 56 - from[1]) * k) / 12, (t += 0.03));
    // Along the line toward the joint, the way trains will go.
    for (let k = 1; k <= 10; k++) await touch("touchMove", bx + ((nx - bx) * k) / 10, by + 56 + ((ny - by) * k) / 10, (t += 0.03));
    await frames();
    held = await p.evaluate(() => {
      const w = window.woodrail;
      const m = w.interaction.mode;
      const ms = [...w.interaction.signalMoveMs].sort((a, b) => a - b);
      const post = (n) => m.ghost?.getObjectByName(n);
      // (Where each ghost's post stands in the world: its model's foot, as the drawn signal's post top is over its own.)
      const foot = (n) => {
        const f = post(n)?.getObjectByName("model")?.children[0];
        if (!f) return null;
        f.updateWorldMatrix(true, false);
        const v = f.getWorldPosition(new w.camera.position.constructor());
        return { x: v.x, z: v.z };
      };
      const p0 = foot("post0");
      const p1 = foot("post1");
      return { kind: m.kind, target: m.target, ghost: m.ghost?.visible, both: !!post("post1")?.visible, feet: [p0, p1], across: p0 && p1 ? Math.hypot(p0.x - p1.x, p0.z - p1.z) : 0, tint: w.blockTint.mesh.visible && (w.blockTint.mesh.geometry.getAttribute("position")?.count ?? 0) > 0, moves: ms.length, median: ms[Math.floor(ms.length / 2)], worst: ms[ms.length - 1] };
    });
    await shot("1-held");
    check("held over the line: the ghost snaps to the joint, facing the way the finger went", held.kind === "drag-signal" && held.ghost && held.target === at, JSON.stringify({ ...held, at }));
    // (The user: "the preview when moving and placing should always include both".)
    check("…the preview shows both posts of the pair, one each side of the track", held.both && held.across > 30, JSON.stringify({ both: held.both, across: held.across }));
    check("the blocks are tinted while it's held (an overlay mesh shown)", held.tint === true);
    check("each pointer move placing it costs under 1 ms (median)", held.moves >= 10 && held.median < 1, JSON.stringify({ moves: held.moves, median: held.median, worst: held.worst }));
    await touch("touchEnd", 0, 0, (t += 0.05));
    await settle();
  }

  // 3. Let go: a pair on that joint, one each way (the user: lights "on both sides of the track"), the tint gone.
  const placed = await marks();
  const other = await p.evaluate((at) => window.woodrail.layout.joinedConnector(at), at);
  check("let go: a pair on that joint, one each way", placed.length === 2 && placed.some((m) => m.at === at) && placed.some((m) => m.at === other), JSON.stringify({ placed, at, other }));
  const posts = await p.evaluate((ids) => ids.map((id) => window.woodrail.marksView.topOf(id)), placed.map((m) => m.id));
  check("…their posts on both sides of the track", posts.every(Boolean) && Math.hypot(posts[0].x - posts[1].x, posts[0].z - posts[1].z) > 30, JSON.stringify(posts));
  // (The user: "the preview of the signal doesn't match where it's actually placed". Each post just where its ghost stood.)
  if (held?.feet?.[0] && held.feet[1] && posts.every(Boolean)) {
    const ids = [placed.find((m) => m.at === at)?.id, placed.find((m) => m.at === other)?.id];
    const tops = await p.evaluate((ids) => ids.map((id) => window.woodrail.marksView.topOf(id)), ids);
    const off = tops.map((t, i) => (t ? Math.hypot(t.x - held.feet[i].x, t.z - held.feet[i].z) : Infinity));
    check("…each post stands just where its preview did (within 0.5 mm)", off.every((d) => d < 0.5), JSON.stringify({ off, feet: held.feet, tops }));
  } else check("…each post stands just where its preview did (within 0.5 mm)", false, JSON.stringify({ feet: held?.feet, posts }));
  const lit = await p.evaluate((ids) => ids.map((id) => window.woodrail.marksView.shownOf(id)), placed.map((m) => m.id));
  check("…drawn as lamps, lit green with the line clear", lit.every((l) => l?.look === "plain" && l.clear), JSON.stringify(lit));
  check("…and the tint is gone", !(await tintShown()));
  await shot("2-placed");
  const id = placed.find((m) => m.at === at)?.id;
  const partner = placed.find((m) => m.at !== at)?.id;
  if (id !== undefined) {
    const post = async () => p.evaluate((id) => window.woodrail.marksView.topOf(id), id);
    const top0 = await post();
    // A long press on its post: its card, and its blocks tinted.
    const [px, py] = await screenOf({ x: top0.x, y: top0.y - 20, z: top0.z });
    let t = Date.now() / 1000;
    await touch("touchStart", px, py, t);
    await p.waitForTimeout(800);
    await frames();
    await touch("touchEnd", 0, 0, Date.now() / 1000);
    await frames();
    const card = await p.evaluate(() => document.querySelector(".piece-card:not([hidden]) .card-title")?.textContent ?? null);
    // (Its title says what it shows now, and why: signals audit U6.)
    check("a long press on its post opens its card", card?.startsWith("Signal · ") === true, JSON.stringify(card));
    check("…with its blocks tinted", await tintShown());
    // Its modes (the user: "auto or forced on or off"): Auto pressed; Always red holds it, Always green lets trains by.
    const modes = async () => p.evaluate((id) => ({ pressed: [...document.querySelectorAll(".piece-card:not([hidden]) .signal-mode")].map((b) => [b.querySelector(".signal-mode-name").textContent, b.getAttribute("aria-pressed")]), mode: window.woodrail.layout.getSignal(id)?.mode, clear: window.woodrail.sim.markClear(id) }), id);
    const m0 = await modes();
    check("its card: Auto, Always red and Always green, Auto pressed", JSON.stringify(m0.pressed) === JSON.stringify([["Auto", "true"], ["Always red", "false"], ["Always green", "false"]]) && m0.mode === "auto", JSON.stringify(m0));
    await shot("3-card");
    await tapChip("Always red", ".signal-mode");
    const m1 = await modes();
    check("Always red: held, shown red, pressed", m1.mode === "red" && !m1.clear && m1.pressed[1][1] === "true" && (await p.evaluate((id) => window.woodrail.marksView.shownOf(id)?.clear === false, id)), JSON.stringify(m1));
    await shot("3b-card-red");
    await tapChip("Always green", ".signal-mode");
    const m2 = await modes();
    check("Always green: shown green, pressed", m2.mode === "green" && m2.clear && m2.pressed[2][1] === "true", JSON.stringify(m2));
    await tapChip("Auto", ".signal-mode");
    check("…and back to Auto", (await modes()).mode === "auto");
    // The set moved by a drag on its post (the user: "signal sets should move together"): both picked up, the preview
    // showing both, and both put down on another joint, one each side; one Undo puts both back. (On touch a drag moves a
    // signal while its card is open, as it is here from the long press; else it pans.)
    check("its card is open (a drag on its post then moves it)", await p.evaluate((id) => window.woodrail.interaction.selectedMark === id, id));
    const dest = await p.evaluate(async (at) => {
      const { jointPose } = await import("/src/game/signal-place.ts");
      const { connectorRef, pieceOfRef, indexOfRef } = await import("/src/track/layout.ts");
      const L = window.woodrail.layout;
      // (Two pieces on along the line, the way it guards: that piece's far end.)
      let ref = at;
      for (let k = 0; k < 2; k++) {
        const next = L.joinedConnector(ref);
        if (next === -1) return null;
        ref = connectorRef(pieceOfRef(next), 1 - indexOfRef(next));
      }
      if (L.joinedConnector(ref) === -1 || L.signalAt(ref) || L.signalAt(L.joinedConnector(ref))) return null;
      const j = jointPose(L, ref);
      return { at: ref, x: j.x, y: j.y, z: j.z, heading: j.heading };
    }, at);
    if (dest) {
      // (Framed on both joints, so the picture shows the set's ghost where it's going.)
      const from0 = await post();
      await glideTo({ x: (from0.x + dest.x) / 2, y: 0, z: (from0.z + dest.z) / 2 }, 1100);
      await settle();
      const top = await post();
      const [sx, sy] = await screenOf({ x: top.x, y: top.y - 20, z: top.z });
      const [ex, ey] = await screenOf({ x: dest.x - Math.cos(dest.heading) * 30, y: dest.y, z: dest.z - Math.sin(dest.heading) * 30 });
      let t = Date.now() / 1000;
      await touch("touchStart", sx, sy, t);
      for (let k = 1; k <= 16; k++) await touch("touchMove", sx + ((ex - sx) * k) / 16, sy + ((ey + 56 - sy) * k) / 16, (t += 0.03));
      await frames();
      const moving = await p.evaluate((ids) => {
        const w = window.woodrail;
        const m = w.interaction.mode;
        const post = (n) => m.ghost?.getObjectByName(n);
        return { kind: m.kind, moving: m.moving, target: m.target, ghost: !!m.ghost?.visible, both: !!post("post1")?.visible, hidden: [...w.marksView.hidden].sort(), want: [...ids].sort(), drawn: ids.map((i) => !!w.marksView.topOf(i)) };
      }, [id, partner]);
      await shot("2c-moving-pair");
      check("picked up by a drag on its post: both signals in the hand, neither drawn where they were", moving.kind === "drag-signal" && JSON.stringify(moving.hidden) === JSON.stringify(moving.want) && moving.drawn.every((d) => !d), JSON.stringify(moving));
      check("…the moving preview shows both posts", moving.ghost && moving.both && moving.target === dest.at, JSON.stringify({ ...moving, dest: dest.at }));
      await touch("touchEnd", 0, 0, (t += 0.05));
      await settle();
      const after = await p.evaluate(([id, partner, at]) => {
        const L = window.woodrail.layout;
        return { a: L.getSignal(id)?.at, b: L.getSignal(partner)?.at, joined: L.joinedConnector(L.getSignal(id)?.at ?? -1), oldA: !!L.signalAt(at), oldB: !!L.signalAt(L.joinedConnector(at)), count: L.signalCount };
      }, [id, partner, at]);
      check("let go: both moved to the new joint, one each side, none left where they were", after.a === dest.at && after.b === after.joined && !after.oldA && !after.oldB && after.count === 2, JSON.stringify({ ...after, dest: dest.at }));
      await shot("2d-moved-pair");
      const undoAt = await p.evaluate(() => {
        const r = document.querySelector('button[aria-label="Undo (Ctrl+Z)"]').getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
      });
      await tapAt(...undoAt);
      await p.waitForTimeout(300);
      const back = await p.evaluate(([id, partner, at]) => {
        const L = window.woodrail.layout;
        return { a: L.getSignal(id)?.at, b: L.getSignal(partner)?.at, other: L.joinedConnector(at) };
      }, [id, partner, at]);
      check("…one Undo puts both back", back.a === at && back.b === back.other, JSON.stringify({ ...back, at }));
    } else check("a joint two pieces on to move the pair to", false);
    // The pair from the side this one faces (its lamps toward its trains): it held red, its partner beside it green.
    // (Setup for the picture: the mode set as its card sets it, the card closed, the view turned round the joint.)
    await p.evaluate((id) => {
      const w = window.woodrail;
      w.sim.setMarkMode(id, "red");
      w.hud.hideCards?.();
      w.interaction.clearSelection();
      const t = w.controls.target;
      w.__camWas = w.camera.position.clone();
      w.camera.position.set(2 * t.x - w.camera.position.x, w.camera.position.y, 2 * t.z - w.camera.position.z);
      w.camera.lookAt(t);
      w.controls.update();
      w.invalidate();
    }, id);
    await settle();
    const pair = await p.evaluate((ids) => ids.map((i) => window.woodrail.marksView.shownOf(i)?.clear), [id, partner]);
    check("the pair: one held red, the other green", pair[0] === false && pair[1] === true, JSON.stringify(pair));
    await shot("3c-pair-red-green");
    await p.evaluate((id) => {
      const w = window.woodrail;
      w.sim.setMarkMode(id, "auto");
      w.camera.position.copy(w.__camWas);
      w.camera.lookAt(w.controls.target);
      w.controls.update();
      w.interaction.selectMark(id);
      w.invalidate();
    }, id);
    await settle();
    // (Setup for Turn round, not what's tested: its partner taken away, so the other way is free.)
    if (partner !== undefined) await p.evaluate((id) => window.woodrail.editor().removeSignal(id), partner);
    await frames();
    // Turn round: it guards the other way (its post on the other side of the track), then back.
    await tapChip("Turn round");
    const turned = await marks();
    const top1 = await post();
    check("Turn round: it faces the other way on the same joint", turned[0]?.at !== at && (await p.evaluate(([a, b]) => window.woodrail.layout.joinedConnector(a) === b, [at, turned[0]?.at])), JSON.stringify(turned));
    check("…its post crossed the track", top1 && Math.hypot(top1.x - top0.x, top1.z - top0.z) > 30, JSON.stringify({ top0, top1 }));
    await shot("4-turned");
    await tapChip("Turn round");
    check("Turn round again: back as it was", (await marks())[0]?.at === at);
    // Closed (Escape, as the card's close): the tint goes.
    await p.keyboard.press("Escape");
    await p.evaluate(() => window.woodrail.hud.hideCards?.());
    await p.evaluate(() => window.woodrail.interaction.clearSelection());
    await frames();
    check("its card closed: the tint is gone", !(await tintShown()));

    // A tap on its post opens its card (signals audit U5); Always red holds it at red, Auto lets it go.
    const [qx, qy] = await screenOf({ x: top0.x, y: top0.y - 20, z: top0.z });
    await tapAt(qx, qy);
    await p.waitForTimeout(500);
    const tapCard = await p.evaluate(() => document.querySelector(".piece-card:not([hidden]) .card-title")?.textContent ?? null);
    check("a tap on its post opens its card (and holds nothing)", tapCard?.startsWith("Signal · ") === true && (await marks())[0]?.held === false, JSON.stringify(tapCard));
    await tapChip("Always red", ".signal-mode");
    await p.waitForTimeout(300);
    const heldTitle = await p.evaluate(() => document.querySelector(".piece-card:not([hidden]) .card-title")?.textContent ?? null);
    check("Always red on it holds it at red, and its title says so", (await marks())[0]?.held === true && (await p.evaluate((id) => !window.woodrail.sim.markClear(id), id)) && heldTitle === "Signal · red: held here", JSON.stringify(heldTitle));
    await shot("5-held");
    await tapChip("Auto", ".signal-mode");
    await p.waitForTimeout(300);
    check("Auto lets it go", (await marks())[0]?.held === false);
    await p.evaluate(() => window.woodrail.hud.hideCards?.());
    await p.evaluate(() => window.woodrail.interaction.clearSelection());
  }

  // The Signal tool: tapped in the tray, a tap on the track puts one down; tapped again, it's put away.
  const item = await p.evaluate(() => {
    const e = document.querySelector('.scroller .tray-item[data-key="signal"]');
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  });
  if (item) {
    await tapAt(...item);
    check("a tap on the Signal in the tray: the Signal tool is on", await p.evaluate(() => window.woodrail.interaction.signalToolOn));
    const second = await p.evaluate(async (s) => {
      const { jointPose } = await import("/src/game/signal-place.ts");
      const { connectorRef } = await import("/src/track/layout.ts");
      const j = jointPose(window.woodrail.layout, connectorRef(s.a, s.c));
      // (A little short of the joint, on the approach piece.)
      return { x: j.x - Math.cos(j.heading) * 40, y: j.y, z: j.z - Math.sin(j.heading) * 40 };
    }, setup.second);
    await glideTo(second, 800);
    await settle();
    const [sx, sy] = await screenOf(second);
    await tapAt(sx, sy);
    await p.waitForTimeout(300);
    check("…a tap on the track puts another pair down", (await marks()).length === 3, JSON.stringify(await marks()));
    await shot("6-tool");
    // A drag along the track with the tool on: a signal at joints a train's length or more apart, one undo step.
    const run = await p.evaluate(async (s) => {
      const { jointPose } = await import("/src/game/signal-place.ts");
      const { connectorRef, pieceOfRef, indexOfRef } = await import("/src/track/layout.ts");
      const w = window.woodrail;
      // (Along the line from the first signal's joint, ten pieces on: each piece's far joint.)
      const pts = [];
      let ref = w.layout.joinedConnector(connectorRef(s.a, s.c));
      for (let k = 0; k < 10 && ref !== -1; k++) {
        const id = pieceOfRef(ref);
        const def = w.layout.getPiece(id);
        if (!def) break;
        const out = connectorRef(id, 1 - indexOfRef(ref));
        const j = jointPose(w.layout, out);
        if (!j || w.layout.joinedConnector(out) === -1) break;
        pts.push({ x: j.x, y: j.y, z: j.z });
        ref = w.layout.joinedConnector(out);
      }
      return pts;
    }, { a: setup.a, c: await p.evaluate((at) => at % 8, at) });
    if (run.length >= 4) {
      const mid = run[Math.floor(run.length / 2)];
      await glideTo(mid, 1700);
      await settle();
      const scr = [];
      for (const v of run) scr.push(await screenOf(v));
      const before = (await marks()).length;
      let t = Date.now() / 1000;
      await touch("touchStart", scr[0][0], scr[0][1], t);
      for (let i = 1; i < scr.length; i++) for (let k = 1; k <= 6; k++) await touch("touchMove", scr[i - 1][0] + ((scr[i][0] - scr[i - 1][0]) * k) / 6, scr[i - 1][1] + ((scr[i][1] - scr[i - 1][1]) * k) / 6, (t += 0.03));
      await touch("touchEnd", 0, 0, (t += 0.05));
      await settle();
      const after = (await marks()).length;
      check("a drag along the track with the Signal tool: signals at joints along it", after - before >= 2, JSON.stringify({ before, after, joints: run.length }));
      await shot("7-run");
      // (Put away by a tap on it in the tray; Undo, as for a ready piece, would put it away too.)
      await tapAt(...item);
      check("…tapped again, the Signal tool is put away", !(await p.evaluate(() => window.woodrail.interaction.signalToolOn)));
      const undoAt = await p.evaluate(() => {
        const r = document.querySelector('button[aria-label="Undo (Ctrl+Z)"]').getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
      });
      await tapAt(...undoAt);
      await p.waitForTimeout(300);
      check("…one Undo takes the whole run away", (await marks()).length === before, JSON.stringify(await marks()));
    } else check("a run of joints along the line to drag over", false, JSON.stringify(run));
    // Undo (the toolbar's): the last one taken away.
    const undo = await p.evaluate(() => {
      const e = document.querySelector('button[aria-label="Undo (Ctrl+Z)"]');
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    });
    if (undo) await tapAt(...undo);
    await p.waitForTimeout(300);
    check("Undo takes the last pair away", (await marks()).length === 1, JSON.stringify(await marks()));
  }
}
// 6. Idle with signals placed and the game paused: no frames drawn; and a few draws however many (signals spec §5).
if (!setup.error) {
  const more = await p.evaluate(async () => {
    const w = window.woodrail;
    const { connectorRef } = await import("/src/track/layout.ts");
    // (Harness shortcuts: more marks on the line's joints, by the editor as a drop would, in each style; the game paused
    // as the toolbar's pause would.)
    const styles = ["plain", "semaphore", "colour-light"];
    let n = 0;
    for (const id of [...w.layout.pieceIds()]) {
      if (n >= 12) break;
      for (const c of [0, 1]) {
        const at = connectorRef(id, c);
        if (w.layout.joinedConnector(at) === -1 || w.layout.signalAt(at) || w.layout.signalAt(w.layout.joinedConnector(at))) continue;
        const m = w.editor().addSignal(at, styles[n % 3]);
        if (m !== -1) n++;
        break;
      }
    }
    w.paused = true;
    w.invalidate();
    return { n, count: w.layout.signalCount };
  });
  // (The kits' models load, the arms glide to their aspects: then nothing.)
  await p.waitForTimeout(3000);
  await settle();
  const f0 = await p.evaluate(() => window.woodrail.framesDrawn);
  await p.waitForTimeout(4000);
  const f1 = await p.evaluate(() => window.woodrail.framesDrawn);
  check("paused, with signals placed: no frames drawn while idle", f1 === f0, JSON.stringify({ ...more, f0, f1 }));
  const draws = await p.evaluate(() => window.woodrail.marksView.drawCalls);
  check("signals drawn instanced: a few draws for them all", draws > 0 && draws <= 24, JSON.stringify({ draws, marks: more.count }));
  await shot("8-styles");
}
// 4-5. The payoff, on a line of two trains between two loops (setup, harness shortcuts: laid on the flat table past
// the land's edge, depots, trains and their line made by the economy's own functions, as a player's taps would; the
// game's own sim and economy ticked ahead of SwiftShader's few frames a second, the forest kept stocked).
if (!setup.error) {
  const line = await layLoopLine();
  check("setup: a line of two trains between two loops, on the table", line.engines.every((e) => e !== -1), JSON.stringify(line.engines));
  await glideTo(line.joint, 900);
  await settle();
  await shot("9-line");
  // The Signal dragged from the tray onto the middle of the long stretch, along it the way the trains go.
  const placedAt = await dragSignal(line.joint);
  check("4. the Signal dragged onto the middle of the long stretch", placedAt === line.at, JSON.stringify({ placedAt, want: line.at }));
  const withSignal = await p.evaluate(() => window.__lineRun(240));
  check("4. the follower leaves its loop while the leader is still in the stretch", withSignal.together > 120 * 5, JSON.stringify(withSignal));
  check("4. both trains deliver", (withSignal.arrived[0] ?? 0) > 0 && (withSignal.arrived[1] ?? 0) > 0, JSON.stringify(withSignal));
  await shot("10-following");

  // 5. Held at red from its card (a tap on its post, Always red). The next train stops at it, its card says so (with
  // Signal, the line it waits for tinted), and after 5 s that it's held.
  const markId = await p.evaluate((at) => window.woodrail.layout.signalAt(at)?.id ?? -1, line.at);
  const postScreen = async () => {
    const top = await p.evaluate((id) => window.woodrail.marksView.topOf(id), markId);
    await glideTo(top, 900);
    return screenOf({ x: top.x, y: top.y - 20, z: top.z });
  };
  await tapAt(...(await postScreen()));
  await tapChip("Always red", ".signal-mode");
  check("5. a tap on its post and Always red hold it at red", await p.evaluate((id) => window.woodrail.layout.getSignal(id)?.held === true, markId));
  await p.evaluate(() => window.woodrail.hud.hideCards?.());
  await p.evaluate(() => window.woodrail.interaction.clearSelection());
  const stopped = await p.evaluate(() => {
    const w = window.woodrail;
    for (let s = 0; s < 120; s++) {
      window.__lineRun(1);
      for (const e of window.__engines) {
        const t = w.sim.findCar(e)?.train;
        if (t && w.sim.atRedSignal(t.id)) return e;
      }
    }
    return -1;
  });
  check("5. the next train stops at it", stopped !== -1);
  if (stopped !== -1) {
    // (Its engine's card, opened by a tap on the engine, as a player would: its words.)
    const cardText = async () => {
      if (!(await p.evaluate(() => window.woodrail.hud.engineCardOpen))) {
        const mid = await p.evaluate((e) => {
          const t = window.woodrail.sim.findCar(e).train;
          const [a, c] = [t.world[0], t.world[1]];
          return { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2, z: (a.z + c.z) / 2 };
        }, stopped);
        await glideTo(mid, 900);
        await tapAt(...(await screenOf(mid)));
        await p.waitForFunction(() => window.woodrail.hud.engineCardOpen, null, { timeout: 20000 }).catch(() => {});
      }
      // (The card's words follow the game: a frame drawn after the ticks.)
      await p.evaluate(() => window.woodrail.invalidate());
      await frames();
      await frames();
      return p.evaluate(() => document.querySelector(".engine-card .engine-status")?.textContent ?? null);
    };
    check("5. its card: waiting at a red signal", (await cardText()) === "Waiting at a red signal", await cardText());
    // (Signal beside the status: the line that signal guards is tinted while the card is open; a tap glides there.)
    const chip = await p.evaluate(() => {
      const b = document.querySelector(".engine-card .show-signal");
      return !!b && !b.hidden && b.getBoundingClientRect().width > 0;
    });
    check("5. its card offers Signal, and the line the signal guards is tinted", chip && (await tintShown()), JSON.stringify({ chip, tint: await tintShown() }));
    await p.evaluate(() => window.__lineRun(6));
    // (A new status shows once it has held STATUS_HOLD_MS of real time, 0.6 s: read again until then, as a player
    // looking at the card would see it change.)
    const want = "Waiting at a signal you're holding at red. Tap it, then Auto";
    let held = await cardText();
    for (const until = Date.now() + 5000; held !== want && Date.now() < until; ) held = await cardText();
    check("5. after 5 s: waiting at a signal you're holding", held === want, held);
    await p.keyboard.press("Escape");
    await p.evaluate(() => window.woodrail.hud.hideCards?.());
    await tapAt(...(await postScreen()));
    await tapChip("Auto", ".signal-mode");
    await p.evaluate(() => window.woodrail.hud.hideCards?.());
    await p.evaluate(() => window.woodrail.interaction.clearSelection());
    const went = await p.evaluate((e) => {
      const w = window.woodrail;
      const t0 = w.sim.findCar(e).train.bogies[0].pieceId;
      window.__lineRun(10);
      return w.sim.findCar(e).train.bogies[0].pieceId !== t0;
    }, stopped);
    check("5. its card's Auto lets it go: the train goes on", went);
  }

  // 4 (on). The same layout with no signal: removed by taps (the user: "there doesn't seem to be a way to remove signals
  // once they are placed"): a long press on its post, its card's Remove signals, both of the set gone; one Undo brings
  // both back; Remove again. Then the trains put back where they began; fewer goods delivered in the same 4 minutes.
  const openCard = async () => {
    const [lx, ly] = await postScreen();
    const t = Date.now() / 1000;
    await touch("touchStart", lx, ly, t);
    await p.waitForTimeout(800);
    await touch("touchEnd", 0, 0, Date.now() / 1000);
    // (Measured once the card has popped in, not mid-way through its grow.)
    await p.waitForTimeout(600);
    await frames();
    return p.evaluate(() => {
      const e = [...document.querySelectorAll(".piece-card:not([hidden]) button")].find((b) => b.textContent === "Remove signals" && b.getBoundingClientRect().width > 0);
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2, r.height];
    });
  };
  const gone = () => p.evaluate((at) => ({ here: !!window.woodrail.layout.signalAt(at), other: !!window.woodrail.layout.signalAt(window.woodrail.layout.joinedConnector(at)), count: window.woodrail.layout.signalCount }), line.at);
  let del = await openCard();
  check("4. its card has Remove signals, a finger's height", !!del && del[2] >= 44, JSON.stringify(del));
  await shot("11-card-remove");
  if (del) {
    await p.waitForTimeout(400);
    await tapAt(del[0], del[1]);
  }
  await p.waitForTimeout(600);
  const g1 = await gone();
  check("4. Remove signals on its card takes the set away, both", !g1.here && !g1.other && g1.count === 0, JSON.stringify(g1));
  const undoBtn = await p.evaluate(() => {
    const r = document.querySelector('button[aria-label="Undo (Ctrl+Z)"]').getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  });
  await tapAt(...undoBtn);
  await p.waitForTimeout(400);
  const g2 = await gone();
  check("4. …one Undo brings both back", g2.here && g2.other && g2.count === 2, JSON.stringify(g2));
  // Clear (the tray's eraser) swept over a post takes the set too, one Undo brings it back.
  const clearBtn = await p.evaluate(() => {
    const e = document.querySelector(".tray-erase");
    if (!e || !e.getBoundingClientRect().width) return null;
    const r = e.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  });
  if (clearBtn) {
    await tapAt(...clearBtn);
    const [cx, cy] = await postScreen();
    // (A tap with Clear on, on the post: as a sweep's first point.)
    await tapAt(cx, cy);
    await p.waitForTimeout(400);
    const g3 = await gone();
    const track = await p.evaluate((at) => !!window.woodrail.layout.getPiece(Math.floor(at / 8)), line.at);
    check("4. Clear tapped on a post takes the set away, its track stays", !g3.here && !g3.other && track, JSON.stringify({ ...g3, track }));
    // (Clear put away, then Undo: a player's pause between taps.)
    await p.waitForTimeout(600);
    // (Clear put away by a tap on it, again if the first didn't take, as a player would see it still lit.)
    // (Each measured afresh: the tray and bar can move while Clear is on.)
    const at = (sel) => p.evaluate((sel) => {
      const e = document.querySelector(sel);
      if (!e || !e.getBoundingClientRect().width) return null;
      const r = e.getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    }, sel);
    for (let k = 0; k < 2 && (await p.evaluate(() => window.woodrail.interaction.isErasing)); k++) {
      const c = await at(".tray-erase");
      if (c) await tapAt(...c);
      await p.waitForTimeout(600);
    }
    const before = await p.evaluate(() => ({ erasing: window.woodrail.interaction.isErasing, mode: window.woodrail.interaction.mode.kind }));
    check("4. Clear put away", !before.erasing, JSON.stringify(before));
    const u = await at('button[aria-label="Undo (Ctrl+Z)"]');
    if (u) await tapAt(...u);
    await p.waitForTimeout(600);
    const g4 = await gone();
    if (!g4.here) console.log("(after Clear's Undo:", JSON.stringify({ before, mode: await p.evaluate(() => window.woodrail.interaction.mode.kind), history: await p.evaluate(() => document.querySelector('button[aria-label="Undo (Ctrl+Z)"]')?.disabled) }), ")");
    check("4. …one Undo brings both back", g4.here && g4.other, JSON.stringify(g4));
  } else check("4. the tray's Clear", false);
  del = await openCard();
  if (del) {
    await p.waitForTimeout(400);
    await tapAt(del[0], del[1]);
  }
  check("4. removed again: the line has no signal", await p.evaluate((at) => !window.woodrail.layout.signalAt(window.woodrail.layout.joinedConnector(at)) && window.woodrail.layout.signalCount === 0, line.at));
  await p.evaluate(() => window.__lineTrains());
  const without = await p.evaluate(() => window.__lineRun(240));
  const stops = (r) => (r.arrived[0] ?? 0) + (r.arrived[1] ?? 0);
  // (The trains follow each other only while they go the same way: from the start, here. After that they meet and pass
  // at the loops, as without the signal; so the payoff is the follower's delivery coming sooner, and no fewer stops or
  // goods in the 4 minutes. The harness's lineFollowers counts the gain over 30 minutes: 78 stops against 73.)
  check("4. payoff: the follower delivers sooner with the signal", (withSignal.firstAtMill[1] ?? Infinity) < (without.firstAtMill[1] ?? Infinity), JSON.stringify({ with: withSignal.firstAtMill, without: without.firstAtMill }));
  check("4. …and no fewer stops or goods delivered in 4 game minutes", stops(withSignal) >= stops(without) && withSignal.unloaded >= without.unloaded, JSON.stringify({ with: withSignal, without }));
  check("4. without it, never both in the stretch at once", without.together === 0, JSON.stringify(without));
}

// 7. An old save with a semaphore signal piece (a kit skin, no longer on the tray) loads, and its signal still holds a
// train (setup: the piece laid and held, and a train put down before it, as the old tray and a tap would; saved by the
// reload itself, as a player leaving would).
if (!setup.error) {
  const old = await p.evaluate(async () => {
    const w = window.woodrail;
    const { chain } = await import("/src/economy/loop-fixtures.ts");
    const { appendPiece, connectorRef } = await import("/src/track/index.ts");
    const b = w.director.bounds;
    // (Along the other edge of the view's bounds, clear of the payoff's line.)
    const first = w.layout.addPiece("straight-216", { x: b.x0 + 260, z: b.z0 + 260, heading: 0 });
    appendPiece(w.layout, "buffer-turnback", false, connectorRef(first, 0));
    const ids = [first, ...chain(w.layout, ["straight-216", "kit-semaphore-signal", "straight-216", "straight-216"], connectorRef(first, 1))];
    appendPiece(w.layout, "buffer-turnback", false, connectorRef(ids[ids.length - 1], 1));
    const sig = ids[2];
    w.sim.toggleSignal(sig);
    const r = w.sim.addTrain(["engine", "timber"], { pieceId: ids[1], pathIndex: 0, reversed: false, s: 120 });
    if (r.kind !== "placed") return { error: `no room for the train: ${r.kind}` };
    w.sim.setLever(w.sim.getTrain(r.trainId).cars[0].id, 0);
    return { sig, held: w.sim.signalHeld(sig) };
  });
  check("7. setup: a semaphore signal piece laid and held, a train before it", old.held === true, JSON.stringify(old));
  await p.reload();
  await start();
  const after = await p.evaluate(() => {
    const w = window.woodrail;
    const sig = [...w.layout.pieceIds()].find((id) => w.layout.getPiece(id).type === "kit-semaphore-signal");
    if (sig === undefined) return { error: "no signal piece after the reload" };
    const t = [...w.sim.trainIds()].map((i) => w.sim.getTrain(i)).find((x) => x.cars.length === 2 && x.cars[0].kind === "engine");
    if (!t) return { error: "no train" };
    w.sim.setLever(t.cars[0].id, 1);
    for (let i = 0; i < 120 * 20; i++) w.sim.tick();
    return { held: w.sim.signalHeld(sig), stood: t.speed < 1 && w.sim.atRedSignal(t.id), front: t.bogies[0].pieceId, sig };
  });
  check("7. an old save's semaphore signal piece loads, held, and holds a train at it", !after.error && after.held && after.stood, JSON.stringify(after));
}

// 8. Where a post stands on the map (the user: a signal on a line along a hill's foot had its post inside the hill's
// side, its lamp out of the cliff). Setup: a straight face of a hill found on this Hilly map, and two straights laid
// along its foot 30 mm out (by the game's own placement rules, as the tray would; the face square to the felt). What's
// tested is by the player's path: a Signal dragged from the tray onto the middle joint, by touch.
{
  await p.evaluate(() => {
    const h = window.woodrail.hud;
    window.__said = [];
    for (const k of ["toast", "refuse"]) {
      const f = h[k].bind(h);
      h[k] = (m, ...a) => (m && window.__said.push(m), f(m, ...a));
    }
  });
  const run = await p.evaluate(async () => {
    const w = window.woodrail;
    const g = w.world.landscape.grid;
    const { CELL } = await import("/src/landscape/grid.ts");
    const { connectorRef } = await import("/src/track/layout.ts");
    const { jointPose } = await import("/src/game/signal-place.ts");
    const S = "straight-216";
    const level = (col, row) => {
      const i = g.index(col, row);
      return i === -1 ? -1 : g.height[i];
    };
    // (A face: a run of 6 hill squares, and the two rows before them flat felt. The map's hills are rounded blobs: a few.)
    const faces = [];
    for (const i of g.height.keys()) {
      if (g.height[i] < 1 || faces.length > 40) continue;
      const col = g.colOf(i);
      const row = g.rowOf(i);
      for (const [nc, nr] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
        const [tc, tr] = [-nr, nc];
        let ok = true;
        for (let k = 0; k < 6 && ok; k++) {
          const [c, r] = [col + tc * k, row + tr * k];
          ok = level(c, r) >= 1 && level(c + nc, r + nr) === 0 && level(c + 2 * nc, r + 2 * nr) === 0;
        }
        if (ok) faces.push({ col, row, nc, nr, tc, tr });
      }
    }
    for (const f of faces) {
      // (The face's line, 30 mm out on the felt, along its six squares: the joint between the two straights at its middle.)
      const fx = g.centreX(f.col) + (f.nc * CELL) / 2 + f.nc * 30 - (f.tc * CELL) / 2;
      const fz = g.centreZ(f.row) + (f.nr * CELL) / 2 + f.nr * 30 - (f.tr * CELL) / 2;
      const heading = Math.atan2(f.tr, f.tc);
      const ids = [];
      let pose = { x: fx, z: fz, heading };
      for (let k = 0; k < 2; k++) {
        const r = w.interaction.placement(S, false, pose, 0, -1);
        if (r.reason) break;
        const id = w.editor().place(S, pose, 0, false, r.risers);
        ids.push(id);
        const c = w.layout.worldConnector(id * 8 + 1, { x: 0, z: 0, heading: 0, y: 0, kind: "peg" });
        pose = { x: c.x, z: c.z, heading: c.heading };
      }
      if (ids.length === 2) {
        w.invalidate();
        // (The joint between the two, trains going along the face with the hill on their right, and the other way.)
        const at = connectorRef(ids[0], 1);
        const j = jointPose(w.layout, at);
        const right = { x: -Math.sin(j.heading), z: Math.cos(j.heading) };
        const hillRight = right.x * -f.nc + right.z * -f.nr > 0.5;
        return { at: hillRight ? at : w.layout.joinedConnector(at), ids, face: f };
      }
      for (const id of ids.reverse()) w.editor().remove(id);
    }
    return { error: `no face with room for a line at its foot (${faces.length} faces)` };
  });
  check("8. setup: two straights laid along a hill's foot, its face square to the line", !run.error, JSON.stringify(run));
  if (!run.error) {
    const joint = await p.evaluate(async (at) => (await import("/src/game/signal-place.ts")).jointPose(window.woodrail.layout, at), run.at);
    await glideTo(alongBack(joint), 700);
    await settle();
    const before = (await marks()).length;
    const at = await dragSignal(joint);
    const stood = await p.evaluate(
      async ([at]) => {
        const w = window.woodrail;
        const { hillsOf } = await import("/src/landscape/hill-shape.ts");
        const hills = hillsOf(w.world.landscape.grid);
        const other = w.layout.joinedConnector(at);
        return [at, other].map((a) => {
          const m = [...w.layout.signals()].find((s) => s.at === a);
          const top = m && w.marksView.topOf(m.id);
          return top ? { at: a, x: top.x, z: top.z, ground: hills.groundAt(top.x, top.z), mirrored: w.marksView.shownOf(m.id)?.mirrored ?? false } : null;
        });
      },
      [run.at],
    );
    await shot("8-hill-foot");
    check("8. a Signal dragged onto the joint by the hill's foot is put down, a pair", at === run.at && (await marks()).length === before + 2, JSON.stringify({ at, want: run.at }));
    // (Both on the open side: the one whose right is the hill stands on its left, drawn mirrored.)
    check("8. …neither post in the hill: each stands on the felt (the ground under it at the line's height, 0)", stood.every((s) => s && s.ground === 0), JSON.stringify(stood));
    check("8. …the one facing with the hill on its right stands on its left, mirrored", stood[0]?.mirrored === true && stood[1]?.mirrored === false, JSON.stringify(stood));
    const off = stood.map((s, i) => (s && lastFeet[i] ? Math.hypot(s.x - lastFeet[i].x, s.z - lastFeet[i].z) : Infinity));
    check("8. …each post just where its preview stood (within 0.5 mm)", off.every((d) => d < 0.5), JSON.stringify({ off, feet: lastFeet }));
  }

  // On a raised line: a ramp standing free on the felt and two straights on risers off its top (laid by placement, as
  // the tray lays them). A signal dragged to the ramp's top has no ground beside it: refused, saying so.
  const raised = await p.evaluate(async () => {
    const w = window.woodrail;
    const b = w.director.bounds;
    const { connectorRef } = await import("/src/track/layout.ts");
    const { jointPose } = await import("/src/game/signal-place.ts");
    // (From the middle of the view's bounds outward, so the camera can frame it with the tray clear of it.)
    const cx = (b.x0 + b.x1) / 2;
    const cz = (b.z0 + b.z1) / 2;
    for (let tries = 0; tries < 800; tries++) {
      const a = (tries >> 2) * 0.7;
      const rad = 72 * Math.sqrt(tries >> 2);
      const x = cx + Math.cos(a) * rad;
      const z = cz + Math.sin(a) * rad;
      const heading = (tries % 4) * (Math.PI / 2);
      const ids = [];
      let pose = { x: Math.round(x / 18) * 18, z: Math.round(z / 18) * 18, heading };
      let y = 0;
      for (const type of ["ramp", "straight-216", "straight-216"]) {
        const r = w.interaction.placement(type, false, pose, y, -1);
        if (r.reason) break;
        const id = w.editor().place(type, pose, y, false, r.risers);
        ids.push(id);
        const c = w.layout.worldConnector(id * 8 + 1, { x: 0, z: 0, heading: 0, y: 0, kind: "peg" });
        pose = { x: c.x, z: c.z, heading: c.heading };
        y = c.y;
      }
      if (ids.length === 3) {
        w.invalidate();
        const at = connectorRef(ids[0], 1);
        return { at, joint: jointPose(w.layout, at), ids };
      }
      for (const id of ids.reverse()) w.editor().remove(id);
    }
    return { error: "no room for a ramp and a raised line" };
  });
  check("8. setup: a ramp on the felt and a line on risers off its top", !raised.error && raised.joint?.y > 40, JSON.stringify(raised));
  if (!raised.error) {
    await glideTo(alongBack(raised.joint), 700);
    await settle();
    // (The hill's pair's card and toast closed first, as a player would before taking another from the tray.)
    await p.keyboard.press("Escape");
    await settle();
    await p.evaluate(() => window.__said.splice(0));
    const before = (await marks()).length;
    let at = await dragSignal(raised.joint);
    if (lastHeld?.kind !== "drag-signal") {
      await p.keyboard.press("Escape");
      await p.waitForTimeout(2500);
      at = await dragSignal(raised.joint);
    }
    const said = await p.evaluate(() => window.__said.splice(0));
    await shot("8-raised");
    check("8. a Signal dragged to the top of the ramp, the line raised: not put down", at === -1 && (await marks()).length === before, JSON.stringify({ at, lastHeld }));
    check("8. …it says why: no ground beside the raised line", said.some((m) => /^No ground beside the line there: it's raised/.test(m)), JSON.stringify({ said, lastHeld, midHeld }));
  }
}

}, { about: "a pair dragged on by touch, its card, the Signal tool, the payoff on a line of two trains, idle frames, old saves, posts by hills and raised track" });

// ---- one-way signals ------------------------------------------------------------------------------------------------
// (The user: "I'd like to make it easier to place one-sided signals". The Signals shelf's second tile, One way: dragged,
// one signal facing the way the finger or mouse went along the track; tapped, the Signal tool's run puts one down at
// each joint, facing the way it's drawn. A pair's card: One way only; a lone one's: Turn round and Both ways.)

/** A new game on a fresh page (a phone by touch, or a 1440×900 desktop page by mouse), and the line to the forest. */
const freshGame = async (phone) => {
  await ctx.close().catch(() => {});
  ({ ctx, page: p, session: cdp } = await open({ phone }));
  await p.goto(PAGE);
  await start();
  await p.evaluate(() => document.querySelector(".coach:not([hidden]) .coach-skip")?.click());
  return layLine();
};
/** The marks on the joint of joint end `at`: this way (`at`), the other (its other end). */
const onJoint = (at) =>
  p.evaluate((at) => {
    const L = window.woodrail.layout;
    return { here: L.signalAt(at)?.id ?? -1, other: L.signalAt(L.joinedConnector(at))?.id ?? -1, count: L.signalCount };
  }, at);
/** The held ghost's posts: shown each, and the first's foot (world plan x, z). */
const ghostNow = () =>
  p.evaluate(() => {
    const w = window.woodrail;
    const m = w.interaction.mode;
    const post = (n) => m.ghost?.getObjectByName(n);
    const f = post("post0")?.getObjectByName("model")?.children[0];
    let foot = null;
    if (f && m.ghost?.visible) {
      f.updateWorldMatrix(true, false);
      const v = f.getWorldPosition(new w.camera.position.constructor());
      foot = { x: v.x, z: v.z };
    }
    return { kind: m.kind, target: m.target, oneWay: m.oneWay, ghost: !!m.ghost?.visible, first: !!post("post0")?.visible, second: !!post("post1")?.visible, foot };
  });
/** A point `d` mm back from a joint along the way it's crossed (negative: past it). */
const backOf = (j, d) => ({ x: j.x - Math.cos(j.heading) * d, y: j.y, z: j.z - Math.sin(j.heading) * d });
/** The joint pose of a piece's connector (`a`, `c`: as `layLine`'s `second`). */
const jointOf = (a, c) =>
  p.evaluate(async ([a, c]) => {
    const { jointPose } = await import("/src/game/signal-place.ts");
    const { connectorRef } = await import("/src/track/layout.ts");
    return jointPose(window.woodrail.layout, connectorRef(a, c));
  }, [a, c]);
const undo = async (mouse = false) => {
  const u = await p.evaluate(() => {
    const r = document.querySelector('button[aria-label="Undo (Ctrl+Z)"]').getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  });
  if (mouse) await tapped(() => p.mouse.click(...u));
  else await tapAt(...u);
  await p.waitForTimeout(300);
};
/** A card's lever chips, by their words. */
const levers = () => p.evaluate(() => [...document.querySelectorAll(".piece-card:not([hidden]) .lever-chip")].filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.textContent));

suite.add(
  "one-way",
  async () => {
    const setup = await freshGame(true);
    check("one-way: setup, a line from the station to the forest", !setup.error, JSON.stringify(setup));
    if (setup.error) return;
    const { at, joint } = setup;
    await glideTo(alongBack(joint), 800);
    await settle();
    // The Signals shelf: the Signal (a pair) and One way beside it, each with its own picture.
    check("one-way: the Signals shelf is on the tray", await openSignalsShelf());
    const tiles = await p
      .waitForFunction(() => {
        const t = (k) => document.querySelector(`.scroller .tray-item[data-key="${k}"]`);
        const [a, c] = [t("signal"), t("signal:one-way")];
        return a?.querySelector("img") && c?.querySelector("img") ? { next: a.nextElementSibling === c, label: c.querySelector(".label")?.textContent, pics: [a.querySelector("img").src, c.querySelector("img").src] } : null;
      }, null, { timeout: 30000 })
      .then((h) => h.jsonValue())
      .catch(() => null);
    check("one-way: One way on the shelf beside the Signal, a picture of its own", !!tiles?.next && tiles.label === "One way" && tiles.pics[0] !== tiles.pics[1] && tiles.pics[1].length > 100, JSON.stringify({ ...tiles, pics: tiles?.pics.map((x) => x.length) }));
    await shot("ow-0-shelf");

    // Dragged by touch from the tray along the line toward the joint (the way trains go): one post, facing that way.
    const from = await tileAt("signal:one-way");
    const [bx, by] = await screenOf(backOf(joint, 120));
    const [nx, ny] = await screenOf(backOf(joint, 30));
    const [cx, cy] = await screenOf(backOf(joint, 70));
    await p.evaluate(() => (window.woodrail.interaction.signalMoveMs.length = 0));
    let t = Date.now() / 1000;
    await touch("touchStart", from[0], from[1], t);
    for (let k = 1; k <= 12; k++) await touch("touchMove", from[0] + ((bx - from[0]) * k) / 12, from[1] + ((by + 56 - from[1]) * k) / 12, (t += 0.03));
    for (let k = 1; k <= 10; k++) await touch("touchMove", bx + ((nx - bx) * k) / 10, by + 56 + ((ny - by) * k) / 10, (t += 0.03));
    await frames();
    const fwd = await ghostNow();
    await shot("ow-1-held");
    check("one-way: held over the line, one post, facing the way the finger went", fwd.kind === "drag-signal" && fwd.oneWay && fwd.ghost && fwd.first && !fwd.second && fwd.target === at, JSON.stringify({ ...fwd, at }));
    // The finger back along the line: it turns to face that way (the joint's other end); on again, back as it was.
    for (let k = 1; k <= 6; k++) await touch("touchMove", nx + ((cx - nx) * k) / 6, ny + 56 + ((cy - ny) * k) / 6, (t += 0.03));
    await frames();
    const rev = await ghostNow();
    const other = await p.evaluate((at) => window.woodrail.layout.joinedConnector(at), at);
    await shot("ow-2-held-back");
    check("one-way: …the finger back along the line: it faces back, one post still", rev.target === other && !rev.second, JSON.stringify({ ...rev, other }));
    for (let k = 1; k <= 6; k++) await touch("touchMove", cx + ((nx - cx) * k) / 6, cy + 56 + ((ny - cy) * k) / 6, (t += 0.03));
    await frames();
    const fwd2 = await ghostNow();
    check("one-way: …on again: it faces on", fwd2.target === at && !fwd2.second, JSON.stringify(fwd2));
    const ms = await p.evaluate(() => [...window.woodrail.interaction.signalMoveMs].sort((a, b) => a - b));
    check("one-way: each pointer move placing it costs under 1 ms (median)", ms.length >= 20 && ms[Math.floor(ms.length / 2)] < 1, JSON.stringify({ moves: ms.length, median: ms[Math.floor(ms.length / 2)], worst: ms.at(-1) }));
    await p.evaluate(() => {
      window.__said = [];
      const h = window.woodrail.hud;
      const f = h.toast.bind(h);
      h.toast = (m, ...a) => (m && window.__said.push(m), f(m, ...a));
    });
    await touch("touchEnd", 0, 0, (t += 0.05));
    // (The toast is up for a few seconds (`toastMs`): found and read at once, before the slower checks; a slow
    // machine's settle used to outlast it. Looked for each frame: a numeric polling runs on a page timer, which slow
    // frames starve, and found it late, its seconds nearly gone by the tap (CI: the tap turned nothing, 4 branches).)
    const toast = await p
      .waitForFunction(() => {
        const e = [...document.querySelectorAll(".toast")].find((x) => x.classList.contains("show") && x.textContent?.includes("One-way signal placed"));
        if (!e) return null;
        const r = e.getBoundingClientRect();
        return r.width > 0 ? [r.x + r.width / 2, r.y + r.height / 2] : null;
      }, null, { timeout: 8000, polling: "raf" })
      .then((h) => h.jsonValue())
      .catch(() => null);
    // (What showed instead, if it never came: another toast ahead of it in the queue, or none.)
    const seen = toast
      ? null
      : await p.evaluate(() => {
          const h = window.woodrail.hud;
          return { els: [...document.querySelectorAll(".toast")].map((x) => `${x.className}: ${x.textContent}`), queue: (h.toastQueue ?? []).map((q) => q.message), showing: h.toastShowing?.message ?? null, waitsForCard: h.toastWaitsForCard, help: !h.help?.hidden, coach: !!h.coach?.shown };
        });
    const j1 = await onJoint(at);
    // (A frame and a moment first, as a player's tap comes: tapped the instant the toast showed, the tap's click could
    // reach the click shield before its press did, and be taken for the signal drag's (a press on the map: dropped).)
    // (What the tap's press met, seen by the page as it came: the toast still up, or what was there instead.)
    await p.evaluate(() => {
      window.__toastTap = null;
      window.addEventListener(
        "pointerdown",
        (e) => {
          const t = window.woodrail.hud.toastShowing;
          const el = document.elementFromPoint(e.clientX, e.clientY);
          window.__toastTap = { up: !!document.querySelector(".toast.show"), showing: t?.message ?? null, under: el ? `${el.tagName}.${String(el.className).split(" ").join(".")}` : null, t: Math.round(e.timeStamp) };
        },
        { capture: true, once: true },
      );
    });
    if (toast) {
      await frames();
      await p.waitForTimeout(500);
      await tapAt(...toast);
    }
    // (Till it has turned, 10 s at most: the click counted by `tapped` can be an earlier one delivered late, a frame
    // being seconds on a slow machine, and the toast's own click handled a frame on.)
    let j2 = await onJoint(at);
    for (let n = 0; toast && n < 40 && j2.here !== -1; n++) {
      await p.waitForTimeout(250);
      j2 = await onJoint(at);
    }
    check("one-way: let go: one signal on the joint, facing on, none the other way", j1.here !== -1 && j1.other === -1 && j1.count === 1, JSON.stringify(j1));
    const said = await p.evaluate(() => window.__said.splice(0));
    check("one-way: …its toast offers to turn it round", said.includes("One-way signal placed. Tap here to turn it round"), JSON.stringify(said));
    check("one-way: a tap on the toast turns it round", !!toast && j2.here === -1 && j2.other === j1.here, JSON.stringify({ toast, seen, ...j2, press: await p.evaluate(() => window.__toastTap) }));
    // (Undo only when the toast turned it: else Undo would take the signal itself away.)
    if (toast) await undo();
    const j3 = await onJoint(at);
    check("one-way: …Undo: facing on again", j3.here === j1.here && j3.other === -1, JSON.stringify(j3));
    if (j3.here !== j1.here) return;
    // (Its post, once the view has drawn it: back as it was put down, after the turn and its Undo.)
    await settle();
    const top = await p.evaluate((id) => window.woodrail.marksView.topOf(id), j1.here);
    const off = top && fwd2.foot ? Math.hypot(top.x - fwd2.foot.x, top.z - fwd2.foot.z) : Infinity;
    check("one-way: …its post just where its preview stood (within 0.5 mm)", off < 0.5, JSON.stringify({ off, top, foot: fwd2.foot }));
    await shot("ow-3-placed");

    // Its card: Turn round and Both ways. Both ways: a pair; the pair's card: One way only (this one kept).
    const tapPost = async (id) => {
      const top = await p.evaluate((id) => window.woodrail.marksView.topOf(id), id);
      await tapAt(...(await screenOf({ x: top.x, y: top.y - 20, z: top.z })));
      await p.waitForTimeout(500);
    };
    await tapPost(j1.here);
    const l1 = await levers();
    check("one-way: its card offers Turn round and Both ways", l1[0] === "Turn round" && l1[1] === "Both ways", JSON.stringify(l1));
    await shot("ow-4-card");
    await tapChip("Both ways");
    const j4 = await onJoint(at);
    const l2 = await levers();
    check("one-way: Both ways: a signal facing back on the joint too, a pair", j4.here === j1.here && j4.other !== -1 && j4.count === 2, JSON.stringify(j4));
    check("one-way: …the pair's card offers One way only", l2[0] === "One way only" && !l2.includes("Turn round"), JSON.stringify(l2));
    await shot("ow-5-pair-card");
    await tapChip("One way only");
    const j5 = await onJoint(at);
    check("one-way: One way only: this one kept, the one facing back taken off", j5.here === j1.here && j5.other === -1 && j5.count === 1, JSON.stringify(j5));
    // Its look, tapped round on its card (feature audit 2026-11-29): lamps and semaphore; the colour light only once
    // Electricity is learned (its blueprint's promise).
    const looksRound = async () => {
      const seen = [];
      for (let k = 0; k < 3; k++) {
        const chip = (await levers()).find((t) => t.startsWith("Look:"));
        if (!chip) break;
        await tapChip(chip);
        seen.push((await marks()).find((m) => m.id === j1.here)?.style);
      }
      return seen;
    };
    const before = await looksRound();
    check("signal look: before Electricity, its card's Look goes round lamps and semaphore, no colour light", before.length === 3 && before.includes("plain") && before.includes("semaphore") && !before.includes("colour-light"), JSON.stringify(before));
    // (Setup: Electricity put in what's learned, without the learned toast a school's study shows, which would lie
    // over the post; the card opened again by a tap on the post.)
    await p.evaluate(() => window.woodrail.progress().learned.add("electricity"));
    await p.keyboard.press("Escape");
    await p.evaluate(() => (window.woodrail.hud.hideCards?.(), window.woodrail.interaction.clearSelection()));
    await frames();
    await tapPost(j1.here);
    const after = await looksRound();
    check("signal look: …Electricity learned, the colour light is one of them", after.includes("colour-light"), JSON.stringify(after));
    await p.keyboard.press("Escape");
    await p.evaluate(() => (window.woodrail.hud.hideCards?.(), window.woodrail.interaction.clearSelection()));
    await frames();

    // The One way tapped: the Signal tool, putting signals down one each; a tap on the track: one, no pair.
    const tile = await tileAt("signal:one-way");
    await tapAt(...tile);
    const armed = await p.evaluate(() => ({ on: window.woodrail.interaction.signalToolOn, lit: document.querySelector('.scroller .tray-item[data-key="signal:one-way"]')?.classList.contains("armed") }));
    check("one-way: tapped in the tray: the Signal tool is on, One way lit", armed.on && armed.lit, JSON.stringify(armed));
    const second = await jointOf(setup.second.a, setup.second.c);
    if (second) {
      await glideTo(backOf(second, 40), 800);
      await settle();
      const n0 = (await marks()).length;
      await tapAt(...(await screenOf(backOf(second, 40))));
      await p.waitForTimeout(300);
      const ms2 = await marks();
      const lone = ms2.find((m) => m.id !== j1.here);
      check("one-way: …a tap on the track puts one down", ms2.length === n0 + 1 && !!lone, JSON.stringify(ms2));
      check("one-way: …with no signal facing back on its joint", lone && (await onJoint(lone.at)).other === -1, JSON.stringify(lone));
    } else check("one-way: a second joint for the tool", false, JSON.stringify(setup.second));
    await tapAt(...(await tileAt("signal:one-way")));
    check("one-way: …tapped again, put away", !(await p.evaluate(() => window.woodrail.interaction.signalToolOn)));

    // The payoff: on a line of two trains between two loops, One way dragged onto the middle of the long stretch the
    // way they set out. The train behind leaves its loop while the one ahead is still in the stretch, and both pass it
    // going its way to the mill and back the other way.
    const line = await layLoopLine();
    check("one-way: setup, a line of two trains between two loops", line.engines.every((e) => e !== -1), JSON.stringify(line.engines));
    await glideTo(line.joint, 900);
    await settle();
    const placedAt = await dragSignal(line.joint, "signal:one-way");
    const lj = await onJoint(line.at);
    check("one-way: dragged onto the stretch the way the trains go: one signal, facing them", placedAt === line.at && lj.other === -1 && lj.count === 1, JSON.stringify({ placedAt, want: line.at, ...lj }));
    const withSignal = await p.evaluate(() => window.__lineRun(240));
    await shot("ow-6-following");
    check("one-way: payoff, the train behind leaves its loop while the one ahead is still in the stretch", withSignal.together > 120 * 5, JSON.stringify(withSignal));
    check("one-way: …both pass it going its way and reach the mill", withSignal.firstAtMill[0] !== undefined && withSignal.firstAtMill[1] !== undefined, JSON.stringify(withSignal.firstAtMill));
    check("one-way: …and come back past it the other way, and on again (it holds no one going against it)", (withSignal.arrived[0] ?? 0) >= 2 && (withSignal.arrived[1] ?? 0) >= 2, JSON.stringify(withSignal.arrived));
    // (Taken off by the editor, not what's tested here: the pairs group removes them from the card; the trains put back.)
    await p.evaluate((id) => window.woodrail.editor().removeSignal(id), lj.here);
    await p.evaluate(() => window.__lineTrains());
    const without = await p.evaluate(() => window.__lineRun(240));
    check("one-way: …the train behind delivers sooner than with no signal", (withSignal.firstAtMill[1] ?? Infinity) < (without.firstAtMill[1] ?? Infinity), JSON.stringify({ with: withSignal.firstAtMill, without: without.firstAtMill }));
    check("one-way: …without it, never both in the stretch at once", without.together === 0, JSON.stringify({ together: without.together }));

    // Paused with a one-way signal: nothing drawn while idle.
    await p.evaluate(async (at) => {
      const w = window.woodrail;
      w.editor().addSignal(at);
      w.paused = true;
      w.invalidate();
    }, line.at);
    await p.waitForTimeout(2000);
    await settle();
    const f0 = await p.evaluate(() => window.woodrail.framesDrawn);
    await p.waitForTimeout(4000);
    const f1 = await p.evaluate(() => window.woodrail.framesDrawn);
    check("one-way: paused with it placed, no frames drawn while idle", f1 === f0, JSON.stringify({ f0, f1 }));
  },
  { about: "One way by touch on a phone: its tile, its ghost facing the way the finger goes, placed where shown, the toast's turn, its card's Both ways and One way only, the tool's tap, the payoff of a train following another" },
);

suite.add(
  "one-way-mouse",
  async () => {
    const setup = await freshGame(false);
    check("one-way by mouse: setup, a line from the station to the forest", !setup.error, JSON.stringify(setup));
    if (setup.error) return;
    const { at, joint } = setup;
    await glideTo(alongBack(joint), 900);
    await settle();
    check("one-way by mouse: the Signals shelf is on the tray", await openSignalsShelf(true));
    const from = await tileAt("signal:one-way");
    check("one-way by mouse: One way on it", !!from);
    if (!from) return;
    // Dragged by the mouse along the line toward the joint: one post, facing that way, put down where shown.
    const [bx, by] = await screenOf(backOf(joint, 120));
    const [nx, ny] = await screenOf(backOf(joint, 30));
    await p.mouse.move(...from);
    await p.mouse.down();
    for (let k = 1; k <= 12; k++) await p.mouse.move(from[0] + ((bx - from[0]) * k) / 12, from[1] + ((by - from[1]) * k) / 12);
    for (let k = 1; k <= 10; k++) await p.mouse.move(bx + ((nx - bx) * k) / 10, by + ((ny - by) * k) / 10);
    await frames();
    const held = await ghostNow();
    await shot("ow-m-1-held");
    check("one-way by mouse: held over the line, one post, facing the way the mouse went", held.kind === "drag-signal" && held.first && !held.second && held.target === at, JSON.stringify({ ...held, at }));
    await p.mouse.up();
    await settle();
    const j1 = await onJoint(at);
    const top = j1.here !== -1 ? await p.evaluate((id) => window.woodrail.marksView.topOf(id), j1.here) : null;
    const off = top && held.foot ? Math.hypot(top.x - held.foot.x, top.z - held.foot.z) : Infinity;
    check("one-way by mouse: let go: one signal, facing on, its post where its preview stood (within 0.5 mm)", j1.here !== -1 && j1.other === -1 && off < 0.5, JSON.stringify({ ...j1, off }));
    await shot("ow-m-2-placed");

    // Clicked in the tray: the Signal tool; drawn along the line back toward the station (against the first): a signal
    // at joints a train's length apart, each alone and facing the way it was drawn; one Undo takes the run.
    await tapped(() => p.mouse.click(...from));
    check("one-way by mouse: clicked in the tray, the Signal tool is on", await p.evaluate(() => window.woodrail.interaction.signalToolOn));
    const run = await p.evaluate(async (at) => {
      const { jointPose } = await import("/src/game/signal-place.ts");
      const { connectorRef, pieceOfRef, indexOfRef } = await import("/src/track/layout.ts");
      const L = window.woodrail.layout;
      // (Back along the line from the joint, toward the station: each piece's far joint, twelve pieces back.)
      const pts = [];
      let ref = at;
      for (let k = 0; k < 12; k++) {
        const id = pieceOfRef(ref);
        const back = connectorRef(id, 1 - indexOfRef(ref));
        const next = L.joinedConnector(back);
        if (next === -1) break;
        const j = jointPose(L, back);
        // (`at`: the joint end a signal facing the way drawn, back toward the station, goes on.)
        pts.push({ x: j.x, y: j.y, z: j.z, at: back });
        ref = next;
        if (!L.getPiece(pieceOfRef(ref))?.type.match(/^(straight|curve)/)) break;
      }
      return pts;
    }, at);
    if (run.length >= 4) {
      const mid = run[Math.floor(run.length / 2)];
      await glideTo(mid, 1500);
      await settle();
      const scr = [];
      for (const v of run) scr.push(await screenOf(v));
      const before = new Set((await marks()).map((m) => m.id));
      await p.mouse.move(...scr[0]);
      await p.mouse.down();
      for (let i = 1; i < scr.length; i++) for (let k = 1; k <= 6; k++) await p.mouse.move(scr[i - 1][0] + ((scr[i][0] - scr[i - 1][0]) * k) / 6, scr[i - 1][1] + ((scr[i][1] - scr[i - 1][1]) * k) / 6);
      await frames();
      const ghosts = await p.evaluate(() => {
        const m = window.woodrail.interaction.mode;
        return { kind: m.kind, n: m.ghosts?.length ?? 0, seconds: (m.ghosts ?? []).filter((g) => g.getObjectByName("post1")?.visible).length };
      });
      await shot("ow-m-3-run");
      await p.mouse.up();
      await settle();
      check("one-way by mouse: the run's ghosts show one post a joint", ghosts.kind === "signal-run" && ghosts.n >= 2 && ghosts.seconds === 0, JSON.stringify(ghosts));
      const added = (await marks()).filter((m) => !before.has(m.id));
      const facing = await p.evaluate((ats) => {
        const L = window.woodrail.layout;
        return ats.map((a) => ({ a, partner: !!L.signalAt(L.joinedConnector(a)) }));
      }, added.map((m) => m.at));
      check("one-way by mouse: a drag along the line puts signals at joints along it, alone", added.length >= 2 && facing.every((f) => !f.partner), JSON.stringify({ added: added.length, facing }));
      check("one-way by mouse: …each facing the way it was drawn (back toward the station)", facing.every((f) => run.some((r) => r.at === f.a)), JSON.stringify({ facing, drawn: run.map((r) => r.at) }));
      await tapped(() => p.mouse.click(...from));
      await undo(true);
      check("one-way by mouse: …one Undo takes the run away", (await marks()).length === before.size, JSON.stringify(await marks()));
    } else check("one-way by mouse: a run of joints along the line", false, JSON.stringify(run));
  },
  { about: "One way by mouse on a 1440×900 page: dragged from the tray, placed where shown; the tool's run along the line, each signal facing the way it was drawn" },
);


/**
 * Setup for `one-way-route` (harness shortcuts: laid on the flat table past the land's edge; depots, the train and its
 * line made by the economy's own functions, as a player's taps would): ⊐ forest ══ (a passing loop: main road straight,
 * side road round) ══ ══ sawmill ⊏, one train on the line. `__owReset()` puts the train back; `__owRun(secs)` ticks the
 * game's own sim and economy, counting stops at each end, the main road run each way, and the side road.
 */
const layOwLine = () => p.evaluate(async () => {
  const w = window.woodrail;
  const { chain, loopOn } = await import("/src/economy/loop-fixtures.ts");
  const { appendPiece, connectorRef } = await import("/src/track/index.ts");
  const { editLine } = await import("/src/game/lines.ts");
  const { jointPose } = await import("/src/game/signal-place.ts");
  for (const m of [...w.layout.signals()]) w.layout.removeSignal(m.id);
  const b = w.director.bounds;
  const S = "straight-216";
  const a = w.layout.addPiece("depot-forest", { x: b.x0 + 260, z: b.z1 - 260, heading: 0 });
  appendPiece(w.layout, "buffer-turnback", false, connectorRef(a, 0));
  const [w1] = chain(w.layout, [S], connectorRef(a, 1));
  const loop = loopOn(w.layout, connectorRef(w1, 1), [S, S], [S]);
  const [, , mill] = chain(w.layout, [S, S, "depot-sawmill"], connectorRef(loop.s2, 0));
  appendPiece(w.layout, "buffer-turnback", false, connectorRef(mill, 1));
  const forest = w.economy.addDepot("forest", a).id;
  const sawmill = w.economy.addDepot("sawmill", mill).id;
  const [m0, m1] = loop.main;
  window.__owReset = () => {
    if (window.__owEngine !== undefined) {
      const t = w.sim.findCar(window.__owEngine)?.train;
      if (t) w.sim.removeTrain(t.id);
      w.economy.prune();
    }
    const r = w.sim.addTrain(["engine", "timber", "timber"], { pieceId: w1, pathIndex: 0, reversed: false, s: 60 });
    const e = w.sim.getTrain(r.trainId).cars[0].id;
    w.sim.setLever(e, 1);
    editLine(w.economy, e, (st) => st.push({ depotId: forest, action: "auto" }, { depotId: sawmill, action: "auto" }));
    w.economy.routeOf(e).next = 1;
    window.__owEngine = e;
    w.invalidate();
  };
  window.__owRun = (secs) => {
    const e = window.__owEngine;
    const out = { forest: 0, sawmill: 0, withIt: 0, against: 0, side: 0 };
    let was = -1;
    let at = false;
    for (let i = 0; i < secs * 120; i++) {
      w.sim.tick();
      w.economy.tick();
      const t = w.sim.findCar(e)?.train;
      const r = w.economy.routeOf(e);
      if (!t || !r) continue;
      if (r.at && !at) out[r.stops[r.next % r.stops.length].depotId === forest ? "forest" : "sawmill"]++;
      at = !!r.at;
      const now = t.bogies[0].pieceId;
      if (now !== was) {
        if (was === m0 && now === m1) out.withIt++;
        if (was === m1 && now === m0) out.against++;
        if (loop.side.includes(now)) out.side++;
        was = now;
      }
    }
    w.invalidate();
    return out;
  };
  window.__owReset();
  const at = connectorRef(m0, 1);
  return { at, joint: jointPose(w.layout, at) };
});

suite.add(
  "one-way-route",
  async () => {
    const setup = await freshGame(false);
    check("one-way route: setup, a line from the station to the forest", !setup.error, JSON.stringify(setup));
    if (setup.error) return;
    const { at, joint } = await layOwLine();
    // Without a signal: both ways by the passing loop's main road (the shorter).
    const plain = await p.evaluate(() => window.__owRun(240));
    check("one-way route: without a signal, the train runs the loop's main road both ways", plain.withIt >= 2 && plain.against >= 2 && plain.side === 0, JSON.stringify(plain));
    // The player drags One way onto the main road, the way trains go to the sawmill.
    await glideTo(alongBack(joint), 900);
    await settle();
    check("one-way route: the Signals shelf is on the tray", await openSignalsShelf(true));
    const from = await tileAt("signal:one-way");
    check("one-way route: One way on it", !!from);
    if (!from) return;
    const [bx, by] = await screenOf(backOf(joint, 120));
    const [nx, ny] = await screenOf(backOf(joint, 30));
    await p.mouse.move(...from);
    await p.mouse.down();
    for (let k = 1; k <= 12; k++) await p.mouse.move(from[0] + ((bx - from[0]) * k) / 12, from[1] + ((by - from[1]) * k) / 12);
    for (let k = 1; k <= 10; k++) await p.mouse.move(bx + ((nx - bx) * k) / 10, by + ((ny - by) * k) / 10);
    await frames();
    await p.mouse.up();
    await settle();
    const j = await onJoint(at);
    check("one-way route: one signal on the main road, facing toward the sawmill", j.here !== -1 && j.other === -1, JSON.stringify(j));
    await shot("owr-1-placed");
    // The payoff: the train goes to the sawmill by the main road, with the signal, and comes back by the side road,
    // never against it; it still serves both ends.
    await p.evaluate(() => window.__owReset());
    const one = await p.evaluate(() => window.__owRun(240));
    check("one-way route: payoff, back by the side road, never against the one-way signal", one.against === 0 && one.withIt >= 2 && one.side >= 2, JSON.stringify(one));
    check("one-way route: …and it still serves both ends", one.forest >= 2 && one.sawmill >= 2 && one.forest >= plain.forest - 1, JSON.stringify({ one, plain }));
  },
  { about: "One way on a passing loop's main road, dragged on by mouse: the line's train comes back by the side road, never against it, serving both ends" },
);

/** The Signal tool's preview (a ghost where a tap or click would put a signal): shown, its first post's joint end, posts. */
const previewNow = () =>
  p.evaluate(() => {
    const s = window.woodrail.interaction.signals;
    const g = s.hoverGhost;
    const arrow = g?.getObjectByName("post0")?.getObjectByName("arrow");
    return { shown: !!g?.visible, key: s.hoverKey, second: !!g?.getObjectByName("post1")?.visible, arrowScale: arrow?.scale.x ?? 0 };
  });
/** A screen point `px` off a joint, square to the track on screen (+: to the track's right as seen). */
const offTrack = async (j, px) => {
  const [sx, sy] = await screenOf(j);
  const [ax, ay] = await screenOf({ x: j.x + Math.cos(j.heading) * 100, y: j.y, z: j.z + Math.sin(j.heading) * 100 });
  const len = Math.hypot(ax - sx, ay - sy);
  return [sx - ((ay - sy) / len) * px, sy + ((ax - sx) / len) * px, len / 100];
};
/** What the game said (toasts and refusals) since last asked. */
const hearSaid = () =>
  p.evaluate(() => {
    const h = window.woodrail.hud;
    window.__said = [];
    if (!h.__heard) {
      h.__heard = true;
      for (const k of ["toast", "refuse"]) {
        const f = h[k].bind(h);
        h[k] = (m, ...a) => (m && window.__said.push(m), f(m, ...a));
      }
    }
  });
const said = () => p.evaluate(() => window.__said.splice(0));

suite.add(
  "forgiving",
  async () => {
    // Zoomed out on a desktop page, by mouse (the user: "signals are super finnicky to place, especially one-way").
    const setup = await freshGame(false);
    check("forgiving: setup, a line from the station to the forest", !setup.error, JSON.stringify(setup));
    if (setup.error) return;
    const { at, joint } = setup;
    const other = await p.evaluate((at) => window.woodrail.layout.joinedConnector(at), at);
    await glideTo(joint, 2200);
    await settle();
    await hearSaid();
    check("forgiving: the Signals shelf is on the tray", await openSignalsShelf(true));
    const oneWayTile = await tileAt("signal:one-way");
    await tapped(() => p.mouse.click(...oneWayTile));
    check("forgiving: One way clicked: the tool is on", await p.evaluate(() => window.woodrail.interaction.signalToolOn));
    await said();

    // The mouse 18 px off the track by the joint: the preview there before the click, one post, its arrow big enough to
    // see zoomed out; the click puts it just where the preview stood.
    const [hx, hy, pxPerMm] = await offTrack(joint, 18);
    await p.mouse.move(hx - 30, hy - 30);
    await p.mouse.move(hx, hy, { steps: 4 });
    await frames();
    const pv = await previewNow();
    await shot("fg-1-preview");
    const shownAt = Number(pv.key.split(":")[0]);
    check("forgiving: 18 px off the track, zoomed out: the preview is on the joint, one post", pv.shown && (shownAt === at || shownAt === other) && !pv.second, JSON.stringify({ ...pv, at, other, pxPerMm }));
    check("forgiving: …its arrow drawn bigger than the model's, to read at this zoom", pv.arrowScale > 1, JSON.stringify(pv));
    await tapped(() => p.mouse.click(hx, hy));
    await settle();
    const j1 = await onJoint(shownAt);
    check("forgiving: the click puts one there, facing as its preview did, none the other way", j1.here !== -1 && j1.other === -1 && j1.count === 1, JSON.stringify(j1));
    // A click by it again: turned round (the tool's flip), one Undo turns it back.
    await p.mouse.move(hx + 2, hy + 1);
    await frames();
    const pvTurn = await previewNow();
    check("forgiving: the mouse back over it: the preview shows it turned round", pvTurn.shown && Number(pvTurn.key.split(":")[0]) === (shownAt === at ? other : at), JSON.stringify(pvTurn));
    await tapped(() => p.mouse.click(hx + 2, hy + 1));
    await settle();
    const j2 = await onJoint(shownAt);
    check("forgiving: …a click on it turns it round", j2.here === -1 && j2.other === j1.here && j2.count === 1, JSON.stringify({ ...j2, said: await said() }));
    await undo(true);
    check("forgiving: …Undo: facing as first put down", (await onJoint(shownAt)).here === j1.here);
    await undo(true);
    check("forgiving: …Undo again: gone", (await marks()).length === 0, JSON.stringify(await marks()));

    // R with the tool on: the preview turns, and the click puts it down that way. (Undo put the tool away: on again.)
    if (!(await p.evaluate(() => window.woodrail.interaction.signalToolOn))) await tapped(() => p.mouse.click(...oneWayTile));
    await p.mouse.move(hx, hy + 1);
    await frames();
    const before = await previewNow();
    await p.keyboard.press("r");
    await frames();
    const flipped = await previewNow();
    check("forgiving: R: the preview faces the other way", Number(flipped.key.split(":")[0]) === (Number(before.key.split(":")[0]) === at ? other : at), JSON.stringify({ before, flipped }));
    await tapped(() => p.mouse.click(hx, hy + 1));
    await settle();
    const j3 = await onJoint(Number(flipped.key.split(":")[0]));
    check("forgiving: …clicked: it faces the way R turned it", j3.here !== -1 && j3.other === -1, JSON.stringify(j3));
    await undo(true);

    // Clicks all round the joint, 24 px off it (along the track and square to it), each lands on that joint.
    const allClick = await tileAt("signal");
    await tapped(() => p.mouse.click(...allClick));
    check("forgiving: the Signal tool on", await p.evaluate(() => window.woodrail.interaction.signalToolOn && !window.woodrail.interaction.signals.signalOneWay));
    const [jx, jy] = await screenOf(joint);
    const misses = [];
    for (let k = 0; k < 8; k++) {
      const x = jx + 24 * Math.cos((k * Math.PI) / 4);
      const y = jy + 24 * Math.sin((k * Math.PI) / 4);
      await p.mouse.move(x, y);
      await tapped(() => p.mouse.click(x, y));
      const j = await onJoint(at);
      if (!(j.here !== -1 && j.other !== -1)) misses.push({ k, ...j, said: await said() });
      if ((await marks()).length > 0) await p.evaluate(() => window.woodrail.editor().undo());
    }
    check("forgiving: clicks 24 px off the joint all round it, zoomed out: every one a pair on it", misses.length === 0, JSON.stringify(misses));

    // On a joint with a pair already: refused saying why, and the nearest joint that takes one marked.
    await tapped(() => p.mouse.click(jx, jy));
    await said();
    await tapped(() => p.mouse.click(jx, jy));
    const told = await said();
    // (The spot marked: a joint end with no signal on it, another joint than the one clicked.)
    const spot = await p.evaluate(([at, other]) => {
      const w = window.woodrail;
      const s = w.interaction.signals.lastSpot;
      return s !== -1 && s !== at && s !== other && !w.layout.signalAt(s);
    }, [at, other]);
    await shot("fg-2-refused");
    check("forgiving: a click on a joint with a pair: says one faces each way there already, the nearest free one marked", told.some((t) => t.startsWith("There's a signal each way there already") && t.includes("marked")) && spot, JSON.stringify({ told, spot }));
    const kept = (await marks()).length;
    check("forgiving: …nothing put down by the refused click (the pair alone)", kept === 2, JSON.stringify(await marks()));
    // (The pair taken back: undone till none are left, whatever the refusal did.)
    await p.evaluate(() => {
      const w = window.woodrail;
      for (let n = 0; n < 6 && w.layout.signalCount > 0; n++) w.editor().undo();
    });
    await tapped(() => p.mouse.click(...allClick));
    check("forgiving: …the tool put away", !(await p.evaluate(() => window.woodrail.interaction.signalToolOn)));

    // Dragged from the shelf straight onto the joint (not along the track), a shake as it's let go: it faces the way the
    // line's train runs there (a train run along it first; harness: the sim ticked and the game's own traffic log fed),
    // the ghost saying so before release; R turns the ghost; let go, it lands as shown.
    const ran = await p.evaluate(async ([at, other]) => {
      const w = window.woodrail;
      const { pieceOfRef } = await import("/src/track/layout.ts");
      // (A train on the joint's approach piece, set off one way, then (if it didn't cross the joint) the other.)
      const start = pieceOfRef(at);
      for (const rev of [false, true]) {
        const r = w.sim.addTrain(["engine", "timber"], { pieceId: start, pathIndex: 0, reversed: rev, s: 20 });
        if (r.kind !== "placed") continue;
        const t = w.sim.getTrain(r.trainId);
        w.sim.setLever(t.cars[0].id, 1);
        for (let i = 0; i < 120 * 8; i++) {
          w.sim.tick();
          w.traffic.observe(w.sim, w.layout);
        }
        const way = w.traffic.wayAt(at, other);
        w.sim.removeTrain(t.id);
        if (way !== -1) return { way };
      }
      return { way: -1 };
    }, [at, other]);
    check("forgiving: setup, a train run over the joint one way", ran.way !== -1, JSON.stringify(ran));
    await glideTo(joint, 2200);
    await settle();
    const from = await tileAt("signal:one-way");
    const [tx, ty] = await offTrack(joint, 10);
    await p.evaluate(() => (window.woodrail.interaction.signalMoveMs.length = 0));
    await p.mouse.move(...from);
    await p.mouse.down();
    for (let k = 1; k <= 14; k++) await p.mouse.move(from[0] + ((tx - from[0]) * k) / 14, from[1] + ((ty - from[1]) * k) / 14);
    for (const [dx, dy] of [[2, 0], [-1, 2], [1, -1]]) await p.mouse.move(tx + dx, ty + dy);
    await frames();
    const held = await ghostNow();
    await shot("fg-3-held");
    check("forgiving: dragged straight onto the joint: one post, facing the way the train ran there", held.kind === "drag-signal" && held.first && !held.second && held.target === ran.way, JSON.stringify({ ...held, way: ran.way }));
    await p.keyboard.press("r");
    await frames();
    const turned = await ghostNow();
    check("forgiving: …R while held: the ghost faces the other way", turned.target === (ran.way === at ? other : at), JSON.stringify(turned));
    await p.keyboard.press("r");
    await frames();
    const ms = await p.evaluate(() => [...window.woodrail.interaction.signalMoveMs].sort((a, b) => a - b));
    await p.mouse.up();
    await settle();
    const j4 = await onJoint(ran.way);
    check("forgiving: …let go (R twice: back): it lands as its ghost showed", j4.here !== -1 && j4.other === -1, JSON.stringify(j4));
    // Selecting it by mouse, zoomed out: the mouse 12 px off its post lights it (a hand, its line tinted), a click there
    // opens its card (the user: "selecting them is also very difficult").
    if (j4.here !== -1) {
      const top = await p.evaluate((id) => window.woodrail.marksView.topOf(id), j4.here);
      const [px, py] = await screenOf({ x: top.x, y: top.y - 12, z: top.z });
      await p.mouse.move(px + 40, py + 40);
      await p.mouse.move(px + 12, py, { steps: 3 });
      await frames();
      const lit = await p.evaluate(() => ({ id: window.woodrail.interaction.signals.hoverMarkId, cursor: window.woodrail.canvas.style.cursor, tint: window.woodrail.blockTint.mesh.visible }));
      await shot("fg-3b-hover");
      check("forgiving: the mouse 12 px off a signal's post: it's lit (a hand, its line tinted)", lit.id === j4.here && lit.cursor === "pointer" && lit.tint, JSON.stringify({ ...lit, want: j4.here }));
      await tapped(() => p.mouse.click(px + 12, py));
      await p.waitForTimeout(400);
      const sel = await p.evaluate(() => window.woodrail.interaction.selectedMark);
      check("forgiving: …a click there opens its card", sel === j4.here, JSON.stringify({ sel, want: j4.here }));
      await p.keyboard.press("Escape");
      await p.evaluate(() => (window.woodrail.hud.hideCards?.(), window.woodrail.interaction.clearSelection()));
    }
    check("forgiving: …each pointer move costs under 1 ms (median)", ms.length >= 10 && ms[Math.floor(ms.length / 2)] < 1, JSON.stringify({ moves: ms.length, median: ms[Math.floor(ms.length / 2)], worst: ms.at(-1) }));

    // By touch on a phone: the One way tool, a finger 30 px off the track by a joint: its preview as the finger goes
    // down, and lifted, it's there.
    const ph = await freshGame(true);
    if (ph.error) return check("forgiving by touch: setup", false, JSON.stringify(ph));
    await glideTo(ph.joint, 1300);
    await settle();
    check("forgiving by touch: the Signals shelf is on the tray", await openSignalsShelf());
    await tapAt(...(await tileAt("signal:one-way")));
    const [fx, fy] = await offTrack(ph.joint, 30);
    let t = Date.now() / 1000;
    await touch("touchStart", fx, fy, t);
    await frames();
    const down = await previewNow();
    await shot("fg-4-finger-down");
    await touch("touchEnd", 0, 0, (t += 0.08));
    await settle();
    const downAt = Number(down.key.split(":")[0]);
    const ph1 = await onJoint(downAt);
    const pOther = await p.evaluate((at) => window.woodrail.layout.joinedConnector(at), ph.at);
    check("forgiving by touch: a finger 30 px off the track: its preview on the joint as it goes down", down.shown && (downAt === ph.at || downAt === pOther), JSON.stringify({ ...down, at: ph.at }));
    check("forgiving by touch: …lifted: one signal there, as the preview showed", ph1.here !== -1 && ph1.other === -1 && ph1.count === 1, JSON.stringify(ph1));
    await tapAt(fx, fy);
    await settle();
    const ph2 = await onJoint(downAt);
    check("forgiving by touch: …tapped again: turned round", ph2.here === -1 && ph2.other === ph1.here, JSON.stringify(ph2));
    // The tool put away, a tap 18 px off its post opens its card.
    await tapAt(...(await tileAt("signal:one-way")));
    if (ph2.other !== -1) {
      const top = await p.evaluate((id) => window.woodrail.marksView.topOf(id), ph2.other);
      const [px, py] = await screenOf({ x: top.x, y: top.y - 12, z: top.z });
      await tapAt(px + 18, py);
      await p.waitForTimeout(500);
      const sel = await p.evaluate(() => window.woodrail.interaction.selectedMark);
      await shot("fg-5-card");
      check("forgiving by touch: a tap 18 px off a signal's post opens its card", sel === ph2.other, JSON.stringify({ sel, want: ph2.other }));
    }
  },
  { about: "Forgiving placing and picking: zoomed out by mouse, the tool's preview off the track and its click there, a click to turn a one-way round, R, clicks all round a joint, a refusal pointing at the nearest spot; a shelf drag facing the way trains run, R while held; by touch, the preview as the finger goes down" },
);

await suite.run();
check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
await b.close();
await server.close();
suite.finish();
