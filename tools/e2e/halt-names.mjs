// End-to-end: every extra stop named and labelled (`npm run e2e:halt-names [-- <out dir>]`), Game mode on a 390×844
// phone, by touch.
//   1. A new game: a country halt dragged off the tray onto open ground near Larkfield, not joined to any track. Tapped,
//      its card has its own name (the town and the side it's on: "Larkfield West") and says it serves no town yet, and
//      why: it isn't joined to the track.
//   2. Track laid from it to Larkfield's station: its card says it's a stop of Larkfield. A line from the station to it,
//      and a coach train on the line: the train calls at it, and the Lines list names it.
//   3. A second halt dragged off the tray onto the line between Larkfield and Elderwick (15 squares apart: it's nearly as
//      near to both). Its card names the town it serves and offers the other; a tap on "Serve … instead" makes it that
//      town's stop, named for it (the toast says so), and the Lines list says its new name.
//   4. A reload, the title's Continue: both names, the town chosen and the line's stop names kept; the boards drawn.
//   5. The player's own map (docs/agents/reports/2026-11-29-two-platform-conveyor.txt: a two-platform station 8.5
//      squares from Rookhurst and 9.0 from Dimbleby, not joined): its card names it "Rookhurst West", says it isn't
//      joined and that its second road needs points at both ends; a tap makes it Dimbleby's; kept after a reload.
//
// Setup shortcuts (named, not what's under test): Passengers, Routes and Halts learned through the game's own `learned`
// (the studies skipped); the halts put in the toy box (making them is the workshop's: its price is the tray's); the line
// between the first two towns and the track to the first halt laid by the play-through's player (`play`, as
// e2e:big-stations does: track laying is e2e:draw's); the line made with `createLine` (as the line sheet makes it:
// e2e:touch's routes groups tap it out) and the coach train put on by the sim, ticked headless (the page runs too slowly
// to wait on by clock). The halts, their cards, the switch and the reload are the player's taps.
//
// Starts its own dev server (on 5471, or the next free port). Chromium: $CHROMIUM_PATH, else /opt/pw-browsers/chromium
// if present, else Playwright's own.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { quiet } from "../../scripts/e2e/lib/shot.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/halt-names";
mkdirSync(OUT, { recursive: true });
const USER_MAP = readFileSync(`${ROOT}/docs/agents/reports/2026-11-29-two-platform-conveyor.txt`, "utf8").trim();
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5471, strictPort: false }, logLevel: "error" });
await server.listen();
await server.warmupRequest("/src/main.ts");
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const errors = [];
let failures = 0;
let checks = 0;
const check = (what, ok, detail = "") => {
  checks++;
  if (!ok) failures++;
  console.log(ok ? "PASS" : "FAIL", what, detail);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A phone page (its own context: its own storage), with CDP touches. */
async function phone() {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  await p.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
  const cdp = await ctx.newCDPSession(p);
  const now = () => Date.now() / 1000;
  const touch = (type, x, y, t = now()) => cdp.send("Input.dispatchTouchEvent", { type, timestamp: t, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
  const frames = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const tap = async (x, y) => {
    const t = now();
    await touch("touchStart", x, y, t);
    await touch("touchEnd", x, y, t + 0.08);
    await frames();
    await sleep(150);
  };
  /** A finger from `a` to `b`, in steps, then lifted. */
  const drag = async (a, to) => {
    const t = now();
    await touch("touchStart", a[0], a[1], t);
    const steps = 14;
    for (let k = 1; k <= steps; k++) {
      await touch("touchMove", a[0] + ((to[0] - a[0]) * k) / steps, a[1] + ((to[1] - a[1]) * k) / steps, t + 0.03 * k);
      if (k % 3 === 0) await frames();
    }
    // (Held still over the spot a moment: the preview settles there.)
    for (let k = 0; k < 6; k++) {
      await touch("touchMove", to[0], to[1], t + 0.03 * steps + 0.05 * (k + 1));
      await frames();
    }
    await touch("touchEnd", to[0], to[1], t + 0.03 * steps + 0.4);
    await frames();
    await sleep(300);
  };
  /** The centre of the first element matching `selector` (with `text`, if given), shown, or null. */
  const centre = (selector, text) =>
    p.evaluate(
      ({ selector, text }) => {
        const e = [...document.querySelectorAll(selector)].find((x) => x.getBoundingClientRect().width > 0 && !x.closest("[hidden]") && (!text || x.textContent.trim().startsWith(text)));
        if (!e) return null;
        e.scrollIntoView({ inline: "center", block: "nearest" });
        const r = e.getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
      },
      { selector, text },
    );
  const tapEl = async (selector, text) => {
    const at = await centre(selector, text);
    if (at) {
      await frames();
      await tap(...(await centre(selector, text)));
    }
    return !!at;
  };
  const settle = () => p.evaluate(() => Promise.race([window.woodrail.settled(3), new Promise((r) => setTimeout(r, 20000))]));
  const inGame = () => p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 240000 });
  /** Screen px of a world point. */
  const screen = (x, y, z) =>
    p.evaluate(
      ([x, y, z]) => {
        const w = window.woodrail;
        const v = new w.camera.position.constructor(x, y, z).project(w.camera);
        const r = w.canvas.getBoundingClientRect();
        return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
      },
      [x, y, z],
    );
  /** Look at a world point from above and a little south, `dist` away. */
  const look = async (x, z, dist = 900) => {
    await p.evaluate(
      ([x, z, dist]) => {
        const w = window.woodrail;
        const V = w.camera.position.constructor;
        const at = new V(x, 0, z);
        w.controls.target.copy(at);
        w.camera.position.copy(at.clone().add(new V(0, 1.4, 1).normalize().multiplyScalar(dist)));
        w.camera.lookAt(at);
        w.controls.update?.();
        w.invalidate?.();
      },
      [x, z, dist],
    );
    await frames();
    await settle();
  };
  /** The open piece card: its title, detail, help and the town chips. */
  const card = () =>
    p.evaluate(() => {
      const c = document.querySelector(".piece-card");
      if (!c || c.hidden) return null;
      const t = (s) => c.querySelector(s)?.textContent ?? "";
      const row = c.querySelector(".halt-row");
      return {
        title: t(".card-title"),
        detail: t(".piece-detail"),
        warn: !!c.querySelector(".piece-detail.warn"),
        help: row && !row.hidden ? (row.querySelector(".halt-help")?.textContent ?? "") : "",
        chips: row && !row.hidden ? [...row.querySelectorAll(".halt-town")].map((x) => x.textContent) : [],
      };
    });
  /** Tap a halt (its platform's middle, a little toward its platform side), and read its card. */
  const tapHalt = async (pieceId) => {
    // (Any card open closed first, by its ✕, as a player would: the tap then opens the halt's afresh.)
    if (await centre(".piece-card:not([hidden]) .close")) await tapEl(".piece-card:not([hidden]) .close");
    await p.evaluate(() => window.woodrail.interaction.clearSelection?.());
    const pose = await p.evaluate((id) => {
      const q = window.woodrail.layout.getPiece(id);
      return q ? { ...q.pose, y: q.y } : null;
    }, pieceId);
    if (!pose) return null;
    await look(pose.x + 108 * Math.cos(pose.heading), pose.z + 108 * Math.sin(pose.heading), 700);
    const at = await screen(pose.x + 108 * Math.cos(pose.heading), pose.y + 4, pose.z + 108 * Math.sin(pose.heading));
    await tap(...at);
    await frames();
    return card();
  };
  /** The Lines list's lines: each line's stops' names (the list's stop diagram says them all). */
  const linesList = async () => {
    await p.evaluate(() => document.querySelector(".card:not([hidden]) .close")?.click());
    await tapEl('button[aria-label="Menu"]');
    await tapEl(".menu .menu-item", "Lines");
    await p.waitForFunction(() => !!document.querySelector(".lines-view:not([hidden]) .lines-diag"), null, { timeout: 10000 }).catch(() => {});
    const rows = await p.evaluate(() => [...document.querySelectorAll(".lines-view .lines-diag")].map((d) => d.getAttribute("aria-label")));
    await tapEl(".lines-view .lines-close");
    return rows;
  };
  const said = () => p.evaluate(() => (window.__said ?? []).splice(0));
  const listen = () =>
    p.evaluate(() => {
      const h = window.woodrail.hud;
      window.__said = [];
      for (const k of ["toast", "setRefusal"]) {
        const f = h[k].bind(h);
        h[k] = (m, ...a) => (m && window.__said.push(m), f(m, ...a));
      }
    });
  /** The tray item `key` (its shelf tapped open first), its centre, or null. */
  const trayItem = async (tab, shelf, key) => {
    await tapEl(".tabs button", tab);
    const sel = `.scroller .tray-item[data-key="${key}"]`;
    if (!(await centre(sel))) {
      if (await centre(".scroller .tray-back")) await tapEl(".scroller .tray-back");
      await tapEl(".scroller .tray-group", shelf);
    }
    await frames();
    await sleep(250);
    return centre(sel);
  };
  const shot = async (n) => {
    await quiet(p).catch(() => {});
    await p.screenshot({ path: `${OUT}/${n}.png`, timeout: 120000 }).catch((e) => console.log(`(no picture ${n}: ${e.message.split("\n")[0]})`));
  };
  return { p, ctx, tap, drag, centre, tapEl, settle, inGame, screen, look, card, tapHalt, linesList, said, listen, trayItem, shot, frames };
}

/** A halt's depot: its name, town, and whether the player chose it. */
const haltState = (p, pieceId) =>
  p.evaluate(async (id) => {
    const w = window.woodrail;
    const d = w.economy.depotAtPiece(id);
    const { placeName } = await import("/src/game/route-stops.ts");
    return d ? { id: d.id, name: d.name, town: w.landscape.towns.find((t) => t.id === d.townId)?.name, townId: d.townId, picked: !!d.picked, placeName: placeName(w.world, d.id) } : null;
  }, pieceId);

// ---- 1-4: a new game ----
try {
  const P = await phone();
  const { p } = P;
  await p.goto(PAGE);
  await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
  await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.classList.contains("primary")).click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
  await P.inGame();
  await P.settle();
  await p.evaluate(() => document.querySelector(".coach:not([hidden]) .coach-skip")?.click());
  await p.keyboard.press("Escape");
  await P.listen();

  // Setup: learned, two halts in the toy box, the line between the first two towns.
  const setup = await p.evaluate(async () => {
    const { play } = await import("/src/play/player.ts");
    const { rulesFor } = await import("/src/play/rules.ts");
    const { connectorRef } = await import("/src/track/layout.ts");
    const w = window.woodrail;
    for (const t of ["passengers", "routes", "halts"]) w.learn(t);
    const pr = w.progress();
    pr.add("piece:kit-country-halt", 2);
    w.hud.refreshTrayBadges();
    w.hud.trayLearned();
    const [A, B] = w.landscape.towns;
    const st = (t) => w.world.stations.get(t.id);
    const r = play(w.world.layout, w.editor(), connectorRef(st(A), 1), connectorRef(st(B), 0), { blocked: rulesFor(w.world), maxPieces: 60, fiddle: 3 });
    w.invalidate();
    // Open ground near A, off the line, for the first halt: clear of track and of any free end it would join.
    const ends = [];
    for (const id of w.layout.pieceIds()) for (let i = 0; i < 8; i++) {
      const ref = connectorRef(id, i);
      try {
        const c = w.layout.worldConnector(ref, { x: 0, z: 0, heading: 0, y: 0, kind: "peg" });
        if (c) ends.push(c);
      } catch {
        break;
      }
    }
    const pieces = [...w.layout.pieceIds()].map((id) => w.layout.getPiece(id).pose);
    let spot = null;
    for (let d = 500; d < 1300 && !spot; d += 72)
      for (let k = 0; k < 24 && !spot; k++) {
        const a = (k * Math.PI) / 12;
        const pose = { x: Math.round((A.centre.x + d * Math.cos(a) - 108) / 18) * 18, z: Math.round((A.centre.z + d * Math.sin(a)) / 18) * 18, heading: 0 };
        const mid = { x: pose.x + 108, z: pose.z };
        if (Math.hypot(mid.x - A.centre.x, mid.z - A.centre.z) > 1400) continue;
        if (pieces.some((q) => Math.hypot(q.x - mid.x, q.z - mid.z) < 450) || ends.some((c) => Math.hypot(c.x - mid.x, c.z - mid.z) < 450)) continue;
        if (w.interaction.placement("kit-country-halt", false, pose, 0, -1).reason) continue;
        spot = pose;
      }
    return { joined: r.ok, A: { id: A.id, name: A.name }, B: { id: B.id, name: B.name }, spot, stA: st(A) };
  });
  check("setup: the line between the first two towns laid, and open ground near the first for a halt", setup.joined && !!setup.spot, JSON.stringify(setup));

  // 1. The first halt off the tray onto the open ground.
  await P.look(setup.spot.x + 108, setup.spot.z, 900);
  const was = await p.evaluate(() => [...window.woodrail.layout.pieceIds()]);
  const item = await P.trayItem("Industries", "Stations", "piece:kit-country-halt");
  check("1. the country halt is on the tray (Industries, Halts)", !!item);
  const dropAt = await P.screen(setup.spot.x + 108, 0, setup.spot.z);
  if (item) await P.drag(item, dropAt);
  await P.settle();
  const first = await p.evaluate((was) => [...window.woodrail.layout.pieceIds()].find((id) => !was.includes(id) && window.woodrail.layout.getPiece(id).type === "kit-country-halt") ?? null, was);
  check("1. dragged off the tray, it's put down on the open ground", first !== null, `said: ${(await P.said()).join(" | ")}`);
  // (The tray's next piece waits at its end: a tap on open ground puts that away.)
  await P.tap(30, 300);
  const h1 = first === null ? null : await haltState(p, first);
  check("1. it's a stop of Larkfield's, with a name of its own: the town and the side it's on", !!h1 && h1.town === setup.A.name && /^\S.* (North|East|South|West)$/.test(h1.name) && h1.name.startsWith(setup.A.name), JSON.stringify(h1));
  const c1 = first === null ? null : await P.tapHalt(first);
  check("1. tapped, its card has its name", !!c1 && c1.title === h1?.name, JSON.stringify(c1));
  check("1. …and says it serves no town yet, and why: it isn't joined to the track (in the warning ink)", !!c1 && c1.warn && c1.detail.includes("Serves no town yet: it isn't joined to the track") && c1.detail.includes(`${setup.A.name}'s stop`), JSON.stringify(c1));
  await P.shot("1-not-joined");

  // 2. Track laid from it to the first town's station (setup's player): now a stop of Larkfield's; a line calls there.
  const laid = await p.evaluate(async ({ first, stA }) => {
    const { play } = await import("/src/play/player.ts");
    const { rulesFor } = await import("/src/play/rules.ts");
    const { connectorRef } = await import("/src/track/layout.ts");
    const w = window.woodrail;
    for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      if (w.layout.joinedConnector(connectorRef(stA, b)) !== -1) continue;
      // (From the station's free end to the halt: the player's done once its target has an end joined, and the
      // station's other end already is.)
      const r = play(w.world.layout, w.editor(), connectorRef(stA, b), connectorRef(first, a), { blocked: rulesFor(w.world), maxPieces: 60, fiddle: 3 });
      if (r.ok && w.layout.joinedConnector(connectorRef(first, a)) !== -1) {
        w.invalidate();
        return { ok: true, end: a, stEnd: b, pieces: r.pieces?.length };
      }
    }
    return { ok: false };
  }, { first, stA: setup.stA });
  check("2. track laid from the halt to Larkfield's station", laid.ok, JSON.stringify(laid));
  const c2 = await P.tapHalt(first);
  check("2. its card now says it's a stop of Larkfield, passengers only", !!c2 && !c2.warn && c2.detail.includes(`a stop of ${setup.A.name}: passengers only`), JSON.stringify(c2));
  const run = await p.evaluate(async ({ first, stA }) => {
    const { createLine, joinLine, takeOffLine } = await import("/src/game/lines.ts");
    const { connectorRef } = await import("/src/track/layout.ts");
    const w = window.woodrail;
    const world = w.world;
    const e = world.economy;
    w.paused = true;
    const home = e.depotAtPiece(stA);
    const halt = e.depotAtPiece(first);
    // A coach train on the track just off the station's other end (the line to Elderwick), or the halt's.
    let placed = { kind: "none" };
    for (const ref of [connectorRef(stA, 1), connectorRef(stA, 0)]) {
      const next = Math.floor(world.layout.joinedConnector(ref) / 8);
      if (next < 0) continue;
      for (const s of [150, 100, 50]) {
        placed = world.sim.addTrain(["engine", "passenger"], { pieceId: next, pathIndex: 0, reversed: false, s });
        if (placed.kind === "placed") break;
      }
      if (placed.kind === "placed") break;
    }
    if (placed.kind !== "placed") return { placed: placed.kind };
    const engine = world.sim.getTrain(placed.trainId).cars.find((c) => c.kind === "engine").id;
    const line = createLine(e, [{ depotId: home.id, action: "both" }, { depotId: halt.id, action: "both" }]);
    joinLine(e, engine, line.id);
    world.sim.setLever(engine, 1);
    const train = () => world.sim.trainIds().map((id) => world.sim.getTrain(id)).find((t) => t.cars.some((c) => c.id === engine));
    let calls = 0;
    let wasAt = false;
    for (let k = 0; k < 120 * 60 * 10 && calls === 0; k++) {
      world.sim.tick();
      e.tick();
      const t = train();
      const at = !!t && Math.abs(t.speed) < 1 && t.bogies.some((b) => b.pieceId === first);
      if (at && !wasAt) calls++;
      wasAt = at;
    }
    // (Setup for what follows, not tested here: once it has called, the train is taken off its line (its card's Leave
    // line) and stood where it is, at the halt. Left running, it raced what follows over the same track: step 3's halt
    // dropped on a straight of its line ("A train is on that straight"), and, once step 3 adds the second halt to the
    // line, step 4's tap on that halt (the car's card, not the halt's). The line stays, for the Lines list.)
    if (calls > 0) {
      takeOffLine(e, engine);
      world.sim.setLever(engine, 0);
    }
    w.paused = false;
    w.invalidate();
    return { placed: "placed", calls, line: line.id, lineName: line.name };
  }, { first, stA: setup.stA });
  check("2. a line from Larkfield's station to the halt: its train calls at the halt", run.placed === "placed" && run.calls > 0, JSON.stringify(run));
  const lines2 = await P.linesList();
  check("2. the Lines list names the halt among the line's stops", lines2.some((s) => s?.includes(h1?.name)), JSON.stringify(lines2));

  // 3. The second halt off the tray onto the line between the towns, where both are nearly as near.
  const mid = await p.evaluate(async ({ A, B }) => {
    const w = window.woodrail;
    const [a, b] = [A, B].map((t) => w.landscape.towns.find((x) => x.id === t.id).centre);
    const m = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
    let best = null;
    for (const id of w.layout.pieceIds()) {
      const q = w.layout.getPiece(id);
      if (q.type !== "straight-216") continue;
      const c = { x: q.pose.x + 108 * Math.cos(q.pose.heading), z: q.pose.z + 108 * Math.sin(q.pose.heading) };
      const d = Math.hypot(c.x - m.x, c.z - m.z);
      if (!best || d < best.d) best = { id, d, ...c };
    }
    return best;
  }, setup);
  check("3. a straight of the line near the middle between the towns", !!mid && mid.d < 300, JSON.stringify(mid));
  await P.look(mid.x, mid.z, 900);
  const was3 = await p.evaluate(() => [...window.woodrail.layout.pieceIds()]);
  const item3 = await P.trayItem("Industries", "Stations", "piece:kit-country-halt");
  if (item3) await P.drag(item3, await P.screen(mid.x, 0, mid.z));
  await P.settle();
  const second = await p.evaluate((was) => [...window.woodrail.layout.pieceIds()].find((id) => !was.includes(id) && window.woodrail.layout.getPiece(id).type === "kit-country-halt") ?? null, was3);
  await P.tap(30, 300);
  const joined3 = second !== null && (await p.evaluate(async (id) => (await import("/src/game/halt-card.ts")).joinedToTrack(window.woodrail.layout, id), second));
  check("3. dragged onto the line between the towns, it's spliced in", second !== null && joined3, `said: ${(await P.said()).join(" | ")}`);
  const h3 = second === null ? null : await haltState(p, second);
  const other = h3?.townId === setup.A.id ? setup.B : setup.A;
  const c3 = second === null ? null : await P.tapHalt(second);
  check("3. its card names the town it serves", !!c3 && !!h3 && c3.title === h3.name && c3.detail.includes(`a stop of ${h3.town}`), JSON.stringify({ c3, h3 }));
  check("3. …and offers the other town, nearly as near", !!c3 && c3.chips.length === 1 && c3.chips[0] === `Serve ${other.name} instead`, JSON.stringify(c3));
  await P.shot("3-choice");
  await P.said();
  await P.tapEl(".piece-card .halt-town", "Serve");
  const h3b = second === null ? null : await haltState(p, second);
  const c3b = await P.card();
  const toast3 = await P.said();
  check("3. a tap on it: the halt is the other town's stop, named for it, the choice kept", !!h3b && h3b.townId === other.id && h3b.picked && h3b.name.startsWith(other.name) && h3b.placeName === h3b.name, JSON.stringify(h3b));
  check("3. …its card says so, offering the first town back", !!c3b && c3b.title === h3b?.name && c3b.detail.includes(`a stop of ${other.name}`) && c3b.chips[0] === `Serve ${h3?.town} instead`, JSON.stringify(c3b));
  check("3. …and a toast says it", toast3.some((t) => t === `${h3b?.name} is a stop of ${other.name} now`), JSON.stringify(toast3));
  // (The second halt on the first line now too: the line calls there, by its new name.)
  await p.evaluate(async ({ line, halt }) => {
    const { editLineById } = await import("/src/game/lines.ts");
    const e = window.woodrail.economy;
    const d = e.depotAtPiece(halt);
    if (d) editLineById(e, line, (stops) => stops.push({ depotId: d.id, action: "both" }));
  }, { line: run.line, halt: second });
  const lines3 = await P.linesList();
  check("3. the Lines list says its new name", lines3.some((s) => s?.includes(h3b?.name)), JSON.stringify(lines3));
  const boards = await p.evaluate(() => window.woodrail.haltBoards.count);
  check("3. each halt has its name board", boards === 2, `${boards}`);
  // (Its board, at the platform's start end: halt-boards.ts's spot for a country halt.)
  const boardAt = await p.evaluate((id) => {
    const q = window.woodrail.layout.getPiece(id).pose;
    const c = Math.cos(q.heading);
    const s = Math.sin(q.heading);
    return { x: q.x + c * 56 - s * 35, z: q.z + s * 56 + c * 35 };
  }, second);
  await P.look(boardAt.x, boardAt.z - 40, 380);
  await P.shot("3-board");

  // 4. A reload, then Continue: all of it kept.
  await p.reload();
  await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
  check("4. after a reload, the title's Continue", await P.tapEl(".title-card.mode-game .title-buttons .chip", "Continue"));
  await P.inGame();
  await P.settle();
  const h1r = await haltState(p, first);
  const h3r = await haltState(p, second);
  check("4. the first halt's name kept", h1r?.name === h1?.name && h1r?.placeName === h1?.name, JSON.stringify(h1r));
  check("4. the second's name and the town chosen for it kept", h3r?.name === h3b?.name && h3r?.townId === other.id && h3r?.picked, JSON.stringify(h3r));
  const c4 = await P.tapHalt(second);
  check("4. …its card says it's the chosen town's stop", !!c4 && c4.title === h3b?.name && c4.detail.includes(`a stop of ${other.name}`), JSON.stringify(c4));
  const lines4 = await P.linesList();
  check("4. the Lines list names both halts", lines4.some((s) => s?.includes(h1?.name) && s?.includes(h3b?.name)), JSON.stringify(lines4));
  check("4. their boards drawn again", (await p.evaluate(() => window.woodrail.haltBoards.count)) === 2);
  await P.ctx.close();
} catch (e) {
  failures++;
  console.log("FAIL new game:", e.stack ?? e.message);
}

// ---- 5. The player's own map ----
try {
  const P = await phone();
  const { p } = P;
  await p.goto(`${PAGE}#load=${encodeURIComponent(USER_MAP)}`);
  await P.inGame();
  await P.settle();
  await p.keyboard.press("Escape");
  await P.listen();
  const station = await p.evaluate(() => [...window.woodrail.layout.pieceIds()].find((id) => window.woodrail.layout.getPiece(id).type === "kit-two-platform-station" && !window.woodrail.economy.stationPieces.has(id)) ?? null);
  const s5 = station === null ? null : await haltState(p, station);
  check("5. the player's map: its two-platform station is Rookhurst's stop, named Rookhurst West", s5?.name === "Rookhurst West" && s5.town === "Rookhurst", JSON.stringify(s5));
  const c5 = station === null ? null : await P.tapHalt(station);
  check("5. …its card says so, that it isn't joined to the track, and offers Dimbleby (9.0 squares, Rookhurst 8.5)", !!c5 && c5.title === "Rookhurst West" && c5.detail.includes("isn't joined to the track") && c5.chips[0] === "Serve Dimbleby instead", JSON.stringify(c5));
  check("5. …and that its second road helps only once points join both ends", !!c5 && c5.help === "Its second road helps only once points join both its ends, making a passing loop", JSON.stringify(c5));
  await P.shot("5-user-map");
  await P.tapEl(".piece-card .halt-town", "Serve Dimbleby");
  const s5b = await haltState(p, station);
  check("5. a tap: Dimbleby's stop, named for it", s5b?.town === "Dimbleby" && s5b.picked && s5b.name === "Dimbleby East", JSON.stringify(s5b));
  await p.goto(PAGE);
  await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
  await P.tapEl(".title-card.mode-game .title-buttons .chip", "Continue");
  await P.inGame();
  await P.settle();
  const s5r = await haltState(p, station);
  check("5. …kept after a reload", s5r?.name === "Dimbleby East" && s5r.town === "Dimbleby" && s5r.picked, JSON.stringify(s5r));
  await P.ctx.close();
} catch (e) {
  failures++;
  console.log("FAIL player's map:", e.stack ?? e.message);
}

check("no page errors", errors.length === 0, errors.slice(0, 5).join(" | "));
await b.close();
await server.close();
console.log(failures === 0 ? `${checks}/${checks} passed` : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
