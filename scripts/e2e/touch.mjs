// End-to-end touch tests on a phone (`npm run e2e:touch`): real touch taps (hasTouch, touchscreen.tap) at 390×844.
// A tap's click lands 10–20 ms after the finger lifts, wherever the finger was: on touch, on whatever a tap's pointerup
// put there (a tray shelf's Back, a card's Delete or Remove). The click shield (src/ui/click-shield.ts) drops it. Starts its own dev server on any free port. Chromium as for e2e:roads.
import { openShelf } from "./lib/shelf.mjs";
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { FEEDBACK_URL, feedbackFlow } from "./feedback-flow.mjs";
import { pinClocksIn, stillIndustriesIn } from "./pin-clocks.mjs";
import { groups } from "./lib/groups.mjs";
import { quiet, shot } from "./lib/shot.mjs";
import { printEvents, watchBrowser, watchServer } from "./lib/page-watch.mjs";
import { doubleThreeWayGroup, slipsGroup, splicePointsGroup, splitGroup, turntableGroup } from "./track-pieces.mjs";

// "Report a bug or give feedback" sends here (Playwright answers for it: see feedback-flow.mjs).
process.env.VITE_FEEDBACK_URL = FEEDBACK_URL;
// (Started only when a group will run: `--list`, and a run whose groups all passed already, need no browser.)
let server = null;
let URL = "";
let b = null;
async function boot() {
  if (b) return;
  server = await createServer({ server: { port: 0, strictPort: false }, logLevel: "warn" });
  await server.listen();
  // Have the dev server find and pre-bundle the game's dependencies now, so it doesn't reload the page mid-test.
  await server.warmupRequest("/src/main.ts");
  URL = `${server.resolvedUrls.local[0].replace(/\/$/, "")}/#seed-7`;
  b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  // (Clocks held still: this counts idle frames, and a clock in view draws one at each minute; e2e:station-clock tests that.)
  pinClocksIn(b);
  // (Its pages' crashes, navigations and console errors, and the dev server's reloads: printed when a group fails.)
  watchBrowser(b);
  watchServer(server);
  // (Industries' axes and saws held still: none of this tests them, and in view they kept `settled()` waiting its 60 s.)
  stillIndustriesIn(b);
}
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
};
const errors = [];

/** Two frames from now (a layout and a paint): what a tap did has been drawn. */
const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

/**
 * Do `act` (a tap), then wait for that tap's own click to have been dispatched (counted before any game code sees it,
 * so a click the shield drops counts too), and a frame after it. No fixed waits: under load the click can lag seconds.
 */
async function tapped(page, act) {
  const before = await page.evaluate(() => window.__allClicks);
  await act();
  await page.waitForFunction((n) => window.__allClicks > n, before, { timeout: 60000 });
  await frames(page);
}

/** Taps on the map that open a card under the finger: the card's buttons mustn't take the tap's click. */
async function mapTaps(p) {
  await p.keyboard.press("Escape");
  // Close in on open ground in the middle of the screen.
  await p.evaluate(async () => {
    const w = window.woodrail;
    const { frameDistance } = await import("/src/game/camera-director.ts");
    const g = w.interaction.groundAt(195, 420);
    w.director.glideTo(g, frameDistance(320, w.camera.fov, w.camera.aspect), { duration: 0.3 });
  });
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
  /** Put a long straight down (across the screen) with its middle under screen point (sx, sy). */
  const placeAt = (sx, sy) =>
    p.evaluate(async ([sx, sy]) => {
      const w = window.woodrail;
      const { poseForCentre } = await import("/src/editor/editor.ts");
      const g = w.interaction.groundAt(sx, sy);
      return w.editor().place("straight-216", poseForCentre("straight-216", false, g.x, g.z, 0), 0, false);
    }, [sx, sy]);
  const visible = (sel) => p.evaluate((sel) => { const e = document.querySelector(sel); return !!e && !e.hidden && e.getBoundingClientRect().height > 0; }, sel);
  const rectOf = (sel) => p.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, sel);
  const settle = () => frames(p);

  // 1. A piece: where does its card put Delete? Then a piece right there, tapped.
  await placeAt(195, 300);
  await tapped(p, () => p.touchscreen.tap(195, 300));
  await p.waitForFunction(() => !document.querySelector(".piece-card").hidden, null, { timeout: 60000 });
  const [dx, dy] = await rectOf(".piece-card .danger");
  await p.keyboard.press("Escape");
  await placeAt(dx, dy);
  const before = await p.evaluate(() => window.woodrail.layout.pieceCount);
  await tapped(p, () => p.touchscreen.tap(dx, dy));
  const after = await p.evaluate(() => window.woodrail.layout.pieceCount);
  check("a tap on a piece where its card's Delete opens doesn't delete it", after === before, `${before} → ${after} pieces`);
  check("…and its card is open", await visible(".piece-card"));
  await p.keyboard.press("Escape");
  // (That card opened over the piece, so the view may have glided to keep it clear (Interaction.keepClearOfCard), after
  // a pause that a loaded machine stretches: let it finish, then lay track where the engine goes, wherever it is now.)
  await new Promise((r) => setTimeout(r, 300));
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
  await placeAt(195, 300);

  // 2. An engine: where does its card put Go (the button a stray click would press: it'd start the engine)? Then an
  // engine right there, tapped.
  const addEngineAt = (sx, sy) =>
    p.evaluate(async ([sx, sy]) => {
      const w = window.woodrail;
      const { nearestCursor } = await import("/src/sim/nearest.ts");
      const g = w.interaction.groundAt(sx, sy);
      const near = nearestCursor(w.layout, g.x, g.z, 60, 0);
      const r = near && w.sim.addTrainAround(["engine"], near.cursor);
      w.invalidate();
      return r?.kind ?? "no track";
    }, [sx, sy]);
  // (The view still first: a glide under way (keeping the piece's card clear of it, on a timer a loaded page runs late)
  // would carry the engine away from under the finger.)
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
  await settle();
  check("an engine goes on the track", (await addEngineAt(195, 300)) === "placed");
  await settle();
  await tapped(p, () => p.touchscreen.tap(195, 300));
  await p.waitForFunction(() => !document.querySelector(".engine-card").hidden, null, { timeout: 60000 }).catch(async (e) => {
    // (What the tap met instead: the game's pick there now, the cards open, the camera.)
    const why = await p.evaluate(() => {
      const w = window.woodrail;
      const k = w.interaction.pick(195, 300, true);
      const t = w.controls.target;
      return { pick: k && { kind: k.kind, carId: k.carId, pieceId: k.pieceId }, cards: [...document.querySelectorAll(".hud .card")].filter((c) => !c.hidden).map((c) => c.className.split(" ").slice(0, 2).join(".")), busy: w.director.busy, target: [Math.round(t.x), Math.round(t.z)], mode: w.interaction.mode?.kind };
    });
    throw new Error(`${e.message.split("\n")[0]} ${JSON.stringify(why)}`);
  });
  const [rx, ry] = await rectOf(".engine-card .go");
  await p.keyboard.press("Escape");
  await placeAt(rx, ry);
  check("a second engine goes under where Go opens", (await addEngineAt(rx, ry)) === "placed");
  await settle();
  const trains = () => p.evaluate(() => window.woodrail.sim.trainIds().map((id) => window.woodrail.sim.getTrain(id).cars.map((c) => c.lever).join("")).join("|"));
  const t0 = await trains();
  await tapped(p, () => p.touchscreen.tap(rx, ry));
  const t1 = await trains();
  check("a tap on an engine where its card's Go opens neither starts nor removes it", t1 === t0, `${t0} → ${t1}`);
  check("…and its card is open", await visible(".engine-card"));
}

/**
 * Panning over the map never moves things by accident: a one-finger drag that starts on a piece (or a train) that isn't
 * selected pans the view and leaves it be; tap it first (selected), and then a drag moves it.
 */
async function selectThenDrag(ctx, p) {
  const cdp = await ctx.newCDPSession(p);
  const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
  /**
   * A one-finger drag from (x, y), `dx` px across, in small steps; then the scene is let settle. Returns what the
   * interaction was doing halfway (a drag of a piece or train, or "idle": the camera has the gesture).
   */
  // (Each event stamped with when it happens, 16 ms apart: a quick drag. A loaded machine delivers them late, and
  // unstamped, a quick drag would look like a finger resting first, which picks the piece up: QA saw it flake.)
  const at = (type, x, y, t) => cdp.send("Input.dispatchTouchEvent", { type, timestamp: t, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
  const drag = async (x, y, dx) => {
    const t0 = Date.now() / 1000;
    await at("touchStart", x, y, t0);
    let mid = "";
    for (let k = 1; k <= 12; k++) {
      await at("touchMove", x + (dx * k) / 12, y, t0 + k * 0.016);
      if (k === 6) mid = await p.evaluate(() => window.woodrail.interaction.mode.kind);
    }
    // (Still a moment before lifting, as a finger that means to stop does: no fling carries the view on.)
    await at("touchMove", x + dx, y, t0 + 12 * 0.016 + 0.15);
    await at("touchEnd", 0, 0, t0 + 12 * 0.016 + 0.16);
    await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
    return mid;
  };
  await p.keyboard.press("Escape");
  // A long straight across the middle of the screen, on open ground: clear of the track and the trains the steps
  // before put down (and of models), wherever they and the opening view left things. The view goes there first.
  const id = await p.evaluate(async () => {
    const w = window.woodrail;
    const { poseForCentre } = await import("/src/editor/editor.ts");
    const { frameDistance } = await import("/src/game/camera-director.ts");
    const t = w.controls.target;
    // (Flat, within the view's bounds, clear of pieces and models: window.__clearAt.)
    const clear = (x, z) => window.__clearAt(x, z);
    for (let r = 0; r <= 9000; r += 216)
      for (let a = 0; a < (r === 0 ? 1 : Math.max(8, Math.round((2 * Math.PI * r) / 216))); a++) {
        const x = Math.round(t.x + r * Math.cos((a * 2 * Math.PI) / Math.max(8, Math.round((2 * Math.PI * r) / 216))));
        const z = Math.round(t.z + r * Math.sin((a * 2 * Math.PI) / Math.max(8, Math.round((2 * Math.PI * r) / 216))));
        if (!(await clear(x, z))) continue;
        const id = w.editor().place("straight-216", poseForCentre("straight-216", false, x, z, 0), 0, false);
        if (typeof id !== "number" || id < 0) continue;
        // (Close enough that the piece is a good size on screen: zoomed out, its middle is near enough an end that a
        // press there, drawing, draws from the end. And within reach to take hold of it (`withinReach`): as close as
        // map-taps leaves the view in a full run, so this runs the same alone, from the opening view, which isn't.)
        w.director.glideTo(t.clone().set(x, 0, z), Math.min(w.camera.position.distanceTo(t), frameDistance(320, w.camera.fov, w.camera.aspect)), { duration: 0.3 });
        return id;
      }
    throw new Error("no open ground for the straight");
  });
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
  await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  const where = () =>
    p.evaluate((id) => {
      const w = window.woodrail;
      const piece = w.layout.getPiece(id);
      const t = w.controls.target;
      return { piece: piece ? [Math.round(piece.pose.x), Math.round(piece.pose.z)] : null, view: [Math.round(t.x), Math.round(t.z)] };
    }, id);
  const onScreen = () =>
    p.evaluate((id) => {
      const w = window.woodrail;
      const piece = w.layout.getPiece(id);
      const { x, z } = piece.pose;
      const c = new w.camera.position.constructor(x + Math.cos(piece.pose.heading) * 108, piece.y, z + Math.sin(piece.pose.heading) * 108).project(w.camera);
      const r = w.canvas.getBoundingClientRect();
      return [r.left + ((c.x + 1) / 2) * r.width, r.top + ((1 - c.y) / 2) * r.height];
    }, id);
  const onPiece = () =>
    p.evaluate((id) => {
      const w = window.woodrail;
      const piece = w.layout.getPiece(id);
      const r = w.canvas.getBoundingClientRect();
      let first = null;
      for (const f of [0.5, 0.35, 0.65, 0.2, 0.8]) {
        const d = 216 * f;
        const c = new w.camera.position.constructor(piece.pose.x + Math.cos(piece.pose.heading) * d, piece.y, piece.pose.z + Math.sin(piece.pose.heading) * d).project(w.camera);
        const xy = [r.left + ((c.x + 1) / 2) * r.width, r.top + ((1 - c.y) / 2) * r.height];
        first ??= xy;
        const hit = w.interaction.pick(xy[0], xy[1], true);
        if (hit?.kind === "piece" && hit.pieceId === id) return xy;
      }
      return first;
    }, id);
  // 1. Not selected: the drag pans, the piece stays.
  const a0 = await where();
  let [sx, sy] = await onScreen();
  const aMid = await drag(sx, sy, -120);
  const a1 = await where();
  check("a drag that starts on an unselected piece pans the view", aMid === "idle" && (a1.view[0] !== a0.view[0] || a1.view[1] !== a0.view[1]), `mid-drag ${aMid}, view ${a0.view} → ${a1.view}`);
  check("…and leaves the piece where it was", JSON.stringify(a1.piece) === JSON.stringify(a0.piece), `piece ${a0.piece} → ${a1.piece}`);
  // 2. Tapped (selected), then dragged: it moves.
  // (Where a tap takes the piece: its middle, or along it if a tree or a house stands in front of its middle there,
  // as one may once the view's been panned: then the tap selects that, rightly.)
  [sx, sy] = await onPiece();
  await p.touchscreen.tap(sx, sy);
  await p.waitForFunction(() => !document.querySelector(".piece-card").hidden, null, { timeout: 60000 });
  // (A short drag along the piece's own line, so it lands where it can go.)
  const bMid = await drag(sx, sy, -40);
  check("tap a piece to select it, then a drag picks it up and moves it", bMid === "drag-piece", `mid-drag ${bMid}; tapped ${await p.evaluate(([x, y]) => JSON.stringify(window.woodrail.interaction.pick(x, y, true)), [sx, sy])}`);
  await p.keyboard.press("Escape");
  // 2b. Long-press to pick up: let go of it first (nothing selected), then a finger resting on it picks it up into a drag.
  await p.keyboard.press("Escape");
  await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  /** Touch down at (x, y), rest `ms` (with a 3 px wobble), maybe put a second finger down, then report the mode. */
  // (The mode is read in the page, `ms` after the finger came down by the page's own clock: a slow machine's round
  // trips mustn't stretch a short press into a long one.)
  // (Its events stamped with when they were sent: on a loaded machine one delivered late would otherwise come after the
  // hold's time, its nudge then a finger leaving after a pickup.)
  let holdWhy = "";
  const holdAt = async (x, y, ms, second = false, [nx, ny] = [3, 2]) => {
    await p.evaluate(() => window.addEventListener("pointerdown", () => (window.__downAt = performance.now()), { capture: true, once: true }));
    const t0 = Date.now() / 1000;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", timestamp: t0, touchPoints: [{ x, y, id: 1 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", timestamp: t0 + 0.03, touchPoints: [{ x: x + nx, y: y + ny, id: 1 }] });
    if (second) await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", timestamp: t0 + 0.05, touchPoints: [{ x: x + nx, y: y + ny, id: 1 }, { x: x + 80, y: y + 40, id: 2 }] });
    // (A hold is taken up a frame after its time, and on a loaded machine its timer and that frame run late: past its
    // time, what it became once it's no longer a press (or, if it stays one, 3 s on), unless checking that a short
    // press isn't one.)
    const kind = await p.evaluate(([ms, hold]) => new Promise((r) => setTimeout(() => {
      const kind = () => window.woodrail.interaction.mode.kind;
      if (!hold) return r(kind());
      const until = performance.now() + 3000;
      const wait = () => (kind() !== "press" || performance.now() > until ? r(kind()) : requestAnimationFrame(wait));
      requestAnimationFrame(() => requestAnimationFrame(wait));
    }, Math.max(0, window.__downAt + ms - performance.now()))), [ms, ms >= 250]);
    // What the hold was at the end (its state, the touches, the mode), for a failing check to say why.
    holdWhy = await p.evaluate(() => {
      const i = window.woodrail.interaction;
      const m = i.mode;
      const h = m.hold;
      return JSON.stringify({ mode: m.kind, press: m.press?.kind, branch: m.branch ?? null, hold: h ? { strayedAt: h.strayedAt, armed: !!h.armed, since: Math.round(performance.now() - h.t) } : null, touches: i.touches?.size, drawing: i.drawing, downAgo: Math.round(performance.now() - window.__downAt) });
    });
    return kind;
  };
  const lift = async () => {
    await touch("touchEnd", 0, 0);
    await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  };
  const c0 = await where();
  [sx, sy] = await onScreen();
  const held = await holdAt(sx, sy, 520);
  await lift();
  const c1 = await where();
  check("a long press on an unselected piece picks it up", held === "drag-piece", `after 520 ms: ${held} ${holdWhy}`);
  check("…and letting go without moving puts it back where it was (and selects it)", JSON.stringify(c1.piece) === JSON.stringify(c0.piece) && (await p.evaluate(() => !document.querySelector(".piece-card").hidden)), `${c0.piece} → ${c1.piece}`);
  await p.keyboard.press("Escape");
  // (Stamped with when it happened, as the slow-phone cases below: a busy machine delivers the lift late.)
  [sx, sy] = await onScreen();
  {
    const c = Date.now() / 1000;
    const before = await where();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", timestamp: c, touchPoints: [{ x: sx, y: sy, id: 1 }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", timestamp: c + 0.2, touchPoints: [] });
    await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
    const short = await p.evaluate(() => window.woodrail.interaction.mode.kind);
    const after = await where();
    check("a short press (200 ms) doesn't pick it up (it's a tap: selected)", short === "idle" && JSON.stringify(after.piece) === JSON.stringify(before.piece) && (await p.evaluate(() => !document.querySelector(".piece-card").hidden)), `mode ${short}; piece ${before.piece} → ${after.piece}`);
  }
  const stamped = (type, x, y, t) => cdp.send("Input.dispatchTouchEvent", { type, timestamp: t, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
  // 2b-quick. How quick the pickup is, and that a pan starting on the piece still pans (the hold was 380 ms, too slow:
  // it's HOLD_MS, 250). Decided by the events' own times, so these are exact however loaded the machine: a finger that
  // rests 300 ms, then moves, has picked the piece up (at 380 it was a pan); one that moves off at 200 ms pans.
  const restThenMove = async (restMs) => {
    await p.keyboard.press("Escape");
    [sx, sy] = await onScreen();
    const before = await where();
    const s = Date.now() / 1000;
    await stamped("touchStart", sx, sy, s);
    for (let k = 1; k <= 6; k++) await stamped("touchMove", sx - 4 * k, sy, s + restMs / 1000 + 0.016 * k);
    const mode = await p.evaluate(() => window.woodrail.interaction.mode.kind);
    await stamped("touchEnd", 0, 0, Math.max(Date.now() / 1000, s + restMs / 1000 + 0.2));
    await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
    return { mode, before, after: await where() };
  };
  const rested = await restThenMove(300);
  check("quick pickup: a finger that rests 300 ms on a piece, then moves, has picked it up (at the old 380 ms it panned)", rested.mode === "drag-piece", `mode ${rested.mode} ${JSON.stringify(rested.before)} → ${JSON.stringify(rested.after)}`);
  const early = await restThenMove(200);
  check("…one that moves off after 200 ms pans, and leaves the piece where it was", early.mode !== "drag-piece" && JSON.stringify(early.after.piece) === JSON.stringify(early.before.piece), `mode ${early.mode}; piece ${early.before.piece} → ${early.after.piece}`);
  // By the timer (the finger rests and doesn't move): how long from the finger down to the piece in the hand, by the
  // page's clock. On a loaded machine a timer and a frame run late, so it's checked only against the hold's time and
  // reported; on a phone it's the hold's 250 ms and a frame.
  {
    await p.keyboard.press("Escape");
    [sx, sy] = await onScreen();
    const waitPickup = p.evaluate(() => new Promise((r) => {
      window.addEventListener("pointerdown", (e) => {
        const t = e.timeStamp;
        const until = t + 5000;
        const tick = () => {
          const k = window.woodrail.interaction.mode.kind;
          if (k !== "press" || performance.now() > until) r({ kind: k, ms: Math.round(performance.now() - t) });
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }, { capture: true, once: true });
    }));
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
    await stamped("touchStart", sx, sy, Date.now() / 1000);
    const took = await waitPickup;
    await lift();
    check("quick pickup: a finger resting on a piece picks it up by itself, no sooner than the hold's 250 ms", took.kind === "drag-piece" && took.ms >= 240, `${took.kind} after ${took.ms} ms (was 380 ms and a frame)`);
  }
  // A pan that starts on the piece and gets going slowly (1 px a frame for its first frames, crossing the 10 px slop at
  // about 145 ms, then 10 px a frame): still a pan, never picked up, the piece left where it was and the view moved.
  {
    await p.keyboard.press("Escape");
    [sx, sy] = await onScreen();
    const before = await where();
    const s = Date.now() / 1000;
    await stamped("touchStart", sx, sy, s);
    // (Stamped at the finger's own pace, sent without waiting on the page: a round trip a move would stretch it into a
    // finger resting first.)
    let x = sx;
    let tk = s;
    for (let k = 1; k <= 24; k++) {
      x -= k <= 9 ? 1.2 : 10;
      tk = s + 0.016 * k;
      await stamped("touchMove", x, sy, tk);
    }
    const lifted = await p.evaluate(() => window.woodrail.interaction.mode.kind);
    await stamped("touchMove", x, sy, tk + 0.15);
    await stamped("touchEnd", 0, 0, tk + 0.16);
    await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
    const after = await where();
    // (A loaded machine may run the hold's timer before it delivers the pan's moves: then the late moves put the piece
    // back, so what counts is where it is at the end, and the mode once the moves are in.)
    const mode = await p.evaluate(() => window.woodrail.interaction.mode.kind);
    check("a slow-starting pan from a piece pans the view and doesn't pick the piece up", mode !== "drag-piece" && JSON.stringify(after.piece) === JSON.stringify(before.piece) && (after.view[0] !== before.view[0] || after.view[1] !== before.view[1]), `mode ${mode} (after the moves: ${lifted}); piece ${before.piece} → ${after.piece}; view ${before.view} → ${after.view}`);
  }
  await p.keyboard.press("Escape");
  [sx, sy] = await onScreen();
  const two = await holdAt(sx, sy, 520, true);
  check("a second finger during the hold cancels it (two fingers move the view)", two === "idle", `after 520 ms with two fingers: ${two}`);
  await lift();
  await p.keyboard.press("Escape");
  // Held, then dragged: it moves.
  // (Stamped with when they were sent, no earlier than the finger's own pace: late, the moves would read as faster.)
  // (The piece in the middle of the view first: the steps before may have left it by an edge, where a drag pans the
  // view at the edge rather than holding the piece over the finger, and the slow-phone holds after start in the band.)
  await p.evaluate((id) => {
    const w = window.woodrail;
    const q = w.layout.getPiece(id);
    const t = w.controls.target;
    w.director.glideTo(t.clone().set(q.pose.x + Math.cos(q.pose.heading) * 108, q.y, q.pose.z + Math.sin(q.pose.heading) * 108), w.camera.position.distanceTo(t), { duration: 0.2 });
  }, id);
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
  [sx, sy] = await onScreen();
  const hs = Date.now() / 1000;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", timestamp: hs, touchPoints: [{ x: sx, y: sy, id: 1 }] });
  await new Promise((r) => setTimeout(r, 520));
  let hMid = "";
  for (let k = 1; k <= 12; k++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", timestamp: Math.max(Date.now() / 1000, hs + 0.52 + k * 0.016), touchPoints: [{ x: sx - (40 * k) / 12, y: sy, id: 1 }] });
    if (k === 6) hMid = await p.evaluate(() => window.woodrail.interaction.mode.kind);
  }
  // Where it's held (QA I5): its middle just above the fingertip, by a set amount, however it was taken hold of.
  // (Read once it has caught up with the last move: on a loaded machine a frame can take most of a second, so wait
  // until it's stood still three frames running, 10 s at most.)
  const off = await p.evaluate(([fx, fy]) => new Promise((done) => {
    const read = () => {
      const w = window.woodrail;
      const m = w.interaction.mode;
      if (m.kind !== "drag-piece") return null;
      m.ghost.geometry.computeBoundingBox();
      const c = m.ghost.geometry.boundingBox.getCenter(new w.camera.position.constructor());
      m.ghost.updateMatrixWorld();
      m.ghost.localToWorld(c);
      // (Loose, a piece steps on an 18 mm grid: it can be up to half a step off where it's aimed, on screen this much.)
      const px = (v) => { const q = v.clone().project(w.camera); return [((q.x + 1) / 2) * innerWidth, ((1 - q.y) / 2) * innerHeight]; };
      const [cx, cy] = px(c);
      const step = Math.max(...[[18, 0], [0, 18]].map(([dx, dz]) => { const [x, y] = px(c.clone().add(new c.constructor(dx, 0, dz))); return Math.hypot(x - cx, y - cy); }));
      return [Math.round(cx - fx), Math.round(cy - fy), m.snap.kind, Math.round(step / 2)];
    };
    const until = performance.now() + 10000;
    let last = "", same = 0;
    const tick = () => {
      const o = read();
      same = JSON.stringify(o) === last ? same + 1 : 0;
      last = JSON.stringify(o);
      if (same >= 3 || performance.now() > until) done(o);
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }), [sx - 40, sy]);
  await lift();
  check("held, then dragged: it moves with the finger", hMid === "drag-piece", `mid-drag ${hMid}`);
  check("…its middle held just above the fingertip (QA I5)", !!off && (off[2] === "snapped" || (Math.abs(off[0]) <= 20 + off[3] && off[1] <= -40 + off[3] && off[1] >= -80 - off[3])), off ? `dx ${off[0]}, dy ${off[1]} (${off[2]}; grid ±${off[3]} px)` : "not held");
  await p.keyboard.press("Escape");
  // 2b'. A slow phone (QA): the hold is decided by when things happened (the events' own times), not by which arrives
  // first. The touches are stamped with the times they happened at, then delivered late.
  // A pan whose moves (stamped 30–80 ms in) are only delivered after the hold's time is up: still a pan, put back.
  await p.keyboard.press("Escape");
  [sx, sy] = await onScreen();
  const before = await where();
  // (The ground under the finger as it comes down, by the gestures' own reckoning: where the pan should keep it.)
  const pressedGround = await p.evaluate(([x, y]) => {
    const w = window.woodrail;
    const r = w.canvas.getBoundingClientRect();
    const g = w.touchCamera.gestures.groundAt({ x: x - r.left, y: y - r.top }, { width: w.canvas.clientWidth, height: w.canvas.clientHeight }, new w.camera.position.constructor());
    return g ? [g.x, g.y, g.z] : [0, 0, 0];
  }, [sx, sy]);
  let s0 = Date.now() / 1000;
  await stamped("touchStart", sx, sy, s0);
  await new Promise((r) => setTimeout(r, 900));
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  for (let k = 1; k <= 6; k++) await stamped("touchMove", sx + 6 * k, sy, s0 + 0.03 + 0.01 * k);
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const lateMoves = await p.evaluate(() => window.woodrail.interaction.mode.kind);
  // …and the view takes the whole pan up, from where the finger came down: the ground pressed is under the finger now
  // (it used to follow only from the move after the put-back, lagging the finger by what it had moved till then).
  const slip = await p.evaluate(([[x, y, z], fx, fy]) => {
    const w = window.woodrail;
    const r = w.canvas.getBoundingClientRect();
    w.camera.updateMatrixWorld();
    const q = new w.camera.position.constructor(x, y, z).project(w.camera);
    return Math.round(Math.hypot(r.left + ((q.x + 1) / 2) * r.width - fx, r.top + ((1 - q.y) / 2) * r.height - fy));
  }, [pressedGround, sx + 36, sy]);
  await stamped("touchEnd", 0, 0, Date.now() / 1000);
  await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  const after = await where();
  check("slow phone: a pan's moves delivered after the hold's time is up stay a pan (put back)", lateMoves !== "drag-piece" && JSON.stringify(after.piece) === JSON.stringify(before.piece), `mode ${lateMoves}; piece ${before.piece} → ${after.piece}; view ${before.view} → ${after.view}`);
  check("…and the view takes the whole pan up: the ground pressed is under the finger", slip !== null && slip <= 4, `${slip} px off the finger`);
  // A real hold whose timer is late: the drag's first moves, stamped 450 ms in, arrive first: picked up.
  await p.keyboard.press("Escape");
  [sx, sy] = await onScreen();
  s0 = Date.now() / 1000;
  await stamped("touchStart", sx, sy, s0);
  for (let k = 1; k <= 4; k++) await stamped("touchMove", sx - 8 * k, sy, s0 + 0.45 + 0.01 * k);
  const lateTimer = await p.evaluate(() => window.woodrail.interaction.mode.kind);
  await stamped("touchEnd", 0, 0, Date.now() / 1000);
  await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  check("slow phone: a real hold whose timer runs late still picks it up", lateTimer === "drag-piece", `mode ${lateTimer}`);
  await p.keyboard.press("Escape");
  // 2b''. Turn with a second finger while the first holds the piece (QA): it turns, still held (a browser sends no click
  // for a second finger). (Turn and Flip show while a shelf is open: shown here for the test.)
  await p.keyboard.press("Escape");
  await p.evaluate(() => (document.querySelector(".tray-orient").style.display = "flex"));
  [sx, sy] = await onScreen();
  const ts = Date.now() / 1000;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", timestamp: ts, touchPoints: [{ x: sx, y: sy, id: 1 }] });
  await new Promise((r) => setTimeout(r, 520));
  for (let k = 1; k <= 4; k++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", timestamp: Math.max(Date.now() / 1000, ts + 0.52 + k * 0.016), touchPoints: [{ x: sx - 6 * k, y: sy, id: 1 }] });
  const turn = await p.evaluate(() => { const b = [...document.querySelectorAll(".tray-orient .chip")].find((e) => /Turn/.test(e.textContent)); const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
  const h0 = await p.evaluate(() => window.woodrail.interaction.mode.heading);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: sx - 24, y: sy, id: 1 }, { x: turn[0], y: turn[1], id: 2 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [{ x: turn[0], y: turn[1], id: 2 }] });
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const [kind2, h1] = await p.evaluate(() => [window.woodrail.interaction.mode.kind, window.woodrail.interaction.mode.heading]);
  await lift();
  await p.evaluate(() => (document.querySelector(".tray-orient").style.display = ""));
  const turned = typeof h0 === "number" && typeof h1 === "number" && Math.abs(Math.abs(h1 - h0) - Math.PI / 4) < 0.01;
  check("a second finger on Turn turns the piece in hand, still held (QA)", kind2 === "drag-piece" && turned, `mode ${kind2}; heading ${h0?.toFixed?.(2)} → ${h1?.toFixed?.(2)}`);
  await p.keyboard.press("Escape");
  // 2c. Drawing on, a press on a line's body (Draw N1): edged across the line (past BRANCH_SLOP, 7 px) before the hold's
  // time, it's a branch setting off: no pickup, and nothing drawn till it goes on. Resting still, it picks the piece up.
  await p.evaluate(() => window.woodrail.interaction.setDrawing(true));
  [sx, sy] = await onScreen();
  // (8.5 px across the line as it lies on screen, rounded to whole pixels: past BRANCH_SLOP (7), short of HOLD_SLOP (10).)
  const across = await p.evaluate((id) => {
    const w = window.woodrail;
    const piece = w.layout.getPiece(id);
    const r = w.canvas.getBoundingClientRect();
    const px = (d) => { const c = new w.camera.position.constructor(piece.pose.x + Math.cos(piece.pose.heading) * d, piece.y, piece.pose.z + Math.sin(piece.pose.heading) * d).project(w.camera); return [r.left + ((c.x + 1) / 2) * r.width, r.top + ((1 - c.y) / 2) * r.height]; };
    const [a, b] = [px(58), px(158)];
    const n = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [Math.round((-(b[1] - a[1]) / n) * 8.5), Math.round(((b[0] - a[0]) / n) * 8.5)];
  }, id);
  const pieces0 = await p.evaluate(() => window.woodrail.layout.pieceCount);
  const drawHold = await holdAt(sx, sy, 520, false, across);
  await lift();
  const pieces1 = await p.evaluate(() => window.woodrail.layout.pieceCount);
  check("drawing on: a press on a line's body edged across it doesn't pick it up or draw (Draw N1)", drawHold !== "drag-piece" && pieces1 === pieces0, `nudged ${across}; after 520 ms: ${drawHold}; pieces ${pieces0} → ${pieces1}`);
  await p.keyboard.press("Escape");
  [sx, sy] = await onScreen();
  const c2 = await where();
  const stillHold = await holdAt(sx, sy, 520, false, [0, 0]);
  await lift();
  const c3 = await where();
  check("…resting still there, it picks the piece up (put back where it was)", stillHold === "drag-piece" && JSON.stringify(c3.piece) === JSON.stringify(c2.piece), `after 520 ms: ${stillHold}; ${c2.piece} → ${c3.piece} ${holdWhy}`);
  await p.evaluate(() => window.woodrail.interaction.setDrawing(false));
  await p.keyboard.press("Escape");
  // 2d. A placed industry (one the player may move: the playthrough's workshop) is picked up with a hold too.
  const shop = await p.evaluate(async () => {
    const w = window.woodrail;
    const { poseForCentre } = await import("/src/editor/editor.ts");
    const { syncIndustries } = await import("/src/game/world.ts");
    for (const [fx, fy] of [[0.5, 0.3], [0.3, 0.25], [0.7, 0.25], [0.5, 0.2]]) {
      const g = w.interaction.groundAt(innerWidth * fx, innerHeight * fy);
      const r = w.editor().place("depot-workshop", poseForCentre("depot-workshop", false, g.x, g.z, 0), 0, false);
      const id = typeof r === "number" ? r : r?.id ?? -1;
      if (id < 0) continue;
      syncIndustries(w);
      w.invalidate();
      // (A point a finger there takes the workshop: across its yard, as pick finds it, not just where its piece starts.)
      const depot = w.economy.depotAtPiece(id)?.id;
      const piece = w.layout.getPiece(id);
      const V = w.camera.position.constructor;
      const c = Math.cos(piece.pose.heading), s = Math.sin(piece.pose.heading);
      for (const [t, l] of [[108, 72], [108, 40], [60, 72], [160, 72], [108, 0], [0, 0]]) {
        const v = new V(piece.pose.x + c * t - s * l, piece.y + 10, piece.pose.z + s * t + c * l).project(w.camera);
        const x = ((v.x + 1) / 2) * innerWidth, y = ((1 - v.y) / 2) * innerHeight;
        const hit = w.interaction.pick(x, y, true);
        if ((hit?.kind === "depot" && hit.depotId === depot) || (hit?.kind === "piece" && hit.pieceId === id)) return { id, x, y };
      }
      const v = new V(piece.pose.x, piece.y + 10, piece.pose.z).project(w.camera);
      return { id, x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight };
    }
    return null;
  });
  await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  if (shop) {
    const shopHold = await holdAt(shop.x, shop.y, 520);
    await lift();
    check("a long press on a placed workshop picks it up", shopHold === "drag-piece", `after 520 ms: ${shopHold} ${holdWhy}`);
  } else check("a workshop goes down for the hold check", false, "nowhere to put it");
  await p.keyboard.press("Escape");
  // 3. A train, not selected: the drag pans, the train stays.
  const placed = await p.evaluate(async (id) => {
    const w = window.woodrail;
    const { nearestCursor } = await import("/src/sim/nearest.ts");
    const piece = w.layout.getPiece(id);
    const near = nearestCursor(w.layout, piece.pose.x + Math.cos(piece.pose.heading) * 108, piece.pose.z + Math.sin(piece.pose.heading) * 108, 60, piece.pose.heading);
    const r = near && w.sim.addTrainAround(["engine"], near.cursor);
    w.invalidate();
    return r?.kind === "placed";
  }, id);
  await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  const trains = () => p.evaluate(() => JSON.stringify(window.woodrail.sim.trainIds().map((t) => window.woodrail.sim.getTrain(t).cars.map((c) => c.id))));
  const t0 = await trains();
  [sx, sy] = await onScreen();
  const vMid = await drag(sx, sy, 120);
  check("a drag that starts on an unselected engine pans (the camera has it) and leaves the train", placed && vMid === "idle" && (await trains()) === t0, `placed ${placed}, mid-drag ${vMid}`);
  // Held and let go without moving, a running train stays the same train at the same speed (QA): it's only selected.
  await p.keyboard.press("Escape");
  const run0 = await p.evaluate(() => {
    const w = window.woodrail;
    const id = w.sim.trainIds().at(-1);
    const engine = w.sim.getTrain(id).cars.find((c) => c.kind === "engine");
    engine.lever = 1;
    return id;
  });
  // (Running: under way, by the sim's own clock, not after a set time (a loaded machine steps it slower).)
  await p.waitForFunction((id) => (window.woodrail.sim.getTrain(id)?.speed ?? 0) > 20, run0, { timeout: 60000 }).catch(() => {});
  const speedBefore = await p.evaluate((id) => window.woodrail.sim.getTrain(id)?.speed ?? -1, run0);
  [sx, sy] = await p.evaluate((id) => {
    const w = window.woodrail;
    const car = w.sim.getTrain(id).cars[0];
    const v = new w.camera.position.constructor();
    w.trainView.carObject(car.id).getWorldPosition(v);
    v.y += 10;
    v.project(w.camera);
    return [((v.x + 1) / 2) * innerWidth, ((1 - v.y) / 2) * innerHeight];
  }, run0);
  const trainHold = await holdAt(sx, sy, 520);
  await lift();
  const after2 = await p.evaluate((id) => { const t = window.woodrail.sim.getTrain(id); return t ? t.cars.find((c) => c.kind === "engine").lever : null; }, run0);
  check("held and let go, a running train stays the same train, still running", after2 === 1, `train ${run0}: lever after ${after2} (it was 1; speed then ${Math.round(speedBefore)}; hold mode ${trainHold})`);
  await p.evaluate((id) => { const t = window.woodrail.sim.getTrain(id); if (t) for (const c of t.cars) c.lever = 0; }, run0);
}

/**
 * A control drawn afresh while the finger is down (the workshop's + and −, redrawn as it crafts): the tap's click on
 * the new one counts. A different control drawn there instead: it doesn't.
 */
async function redrawnControl(ctx, p) {
  const cdp = await ctx.newCDPSession(p);
  const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
  for (const [what, same] of [["the same control", true], ["a different control", false]]) {
    await p.evaluate(() => {
      window.__hits = 0;
      const b = document.createElement("button");
      b.className = "chip test-redraw";
      b.dataset.recipe = "rail";
      b.textContent = "+";
      Object.assign(b.style, { position: "fixed", left: "150px", top: "200px", width: "90px", height: "60px", zIndex: 99 });
      b.addEventListener("click", () => window.__hits++);
      document.body.appendChild(b);
    });
    await frames(p);
    await touch("touchStart", 195, 230);
    // Drawn afresh under the finger.
    await p.evaluate((same) => {
      const old = document.querySelector(".test-redraw");
      const b = old.cloneNode(true);
      if (!same) b.dataset.recipe = "wheel";
      b.addEventListener("click", () => window.__hits++);
      old.replaceWith(b);
    }, same);
    const before = await p.evaluate(() => window.__allClicks);
    await touch("touchEnd", 0, 0);
    await p.waitForFunction((n) => window.__allClicks > n, before, { timeout: 60000 });
    await frames(p);
    const clicks = await p.evaluate(() => window.__hits);
    check(`a tap on a control redrawn under the finger as ${what}: ${same ? "counts" : "is dropped"}`, clicks === (same ? 1 : 0), `${clicks} clicks`);
    await p.evaluate(() => document.querySelector(".test-redraw")?.remove());
  }
}

/**
 * A flick out of the tray (QA): one move between the finger coming down on a piece and lifting, the browser running a
 * fast swipe's moves into it. The piece is put down where the finger lifted, or refused with a word why, never dropped
 * back in the box without a word.
 */
async function flickOut(ctx, p, tapOn) {
  const cdp = await ctx.newCDPSession(p);
  const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
  await p.keyboard.press("Escape");
  await openShelf(p, tapOn, "Straight");
  const item = await p.evaluate(() => { const e = document.querySelector(".scroller .tray-item:not(.tray-back):not(.tray-group)"); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
  await p.evaluate(() => {
    const h = window.woodrail.hud;
    window.__said = [];
    const toast = h.toast.bind(h);
    h.toast = (m, ...a) => (window.__said.push(m), toast(m, ...a));
    const refuse = h.setRefusal.bind(h);
    h.setRefusal = (m, ...a) => (m && window.__said.push(m), refuse(m, ...a));
  });
  const before = await p.evaluate(() => window.woodrail.layout.pieceCount);
  await touch("touchStart", item[0], item[1]);
  await touch("touchMove", 195, 380);
  await touch("touchEnd", 0, 0);
  await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  await frames(p);
  const after = await p.evaluate(() => ({ pieces: window.woodrail.layout.pieceCount, mode: window.woodrail.interaction.mode.kind, said: window.__said }));
  check("a flick out of the tray (one move, then lift) puts the piece down, or says why not", after.mode === "idle" && (after.pieces === before + 1 || after.said.length > 0), `pieces ${before} → ${after.pieces}; said ${JSON.stringify(after.said)}`);
}

/**
 * A switch's lever (Clearer switches): a tap flips it, the lever swinging over and its chevrons sliding across, and once
 * that's settled nothing more is drawn; a long press pins it (a red peg; the first time ever, a toast says what that
 * means), or unpins it; a tap still flips a pinned switch. A long press on the switch piece itself still picks it up.
 */
async function leverPins(ctx, p) {
  const cdp = await ctx.newCDPSession(p);
  const touch = (type, x, y, timestamp) => cdp.send("Input.dispatchTouchEvent", { type, ...(timestamp ? { timestamp } : {}), touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
  const settled = () => p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  await p.keyboard.press("Escape");
  // A switch on open ground (clear of the track and trains the steps before put down, and of models, wherever they left
  // the view), framed close.
  const id = await p.evaluate(async () => {
    const w = window.woodrail;
    const { poseForCentre } = await import("/src/editor/editor.ts");
    const { frameDistance } = await import("/src/game/camera-director.ts");
    const t = w.controls.target;
    // (Flat, within the view's bounds, clear of pieces and models: window.__clearAt.)
    const clear = (x, z) => window.__clearAt(x, z);
    let r = -1;
    let g = null;
    for (let d = 0; d <= 9000 && r === -1; d += 216) {
      const n = d === 0 ? 1 : Math.max(8, Math.round((2 * Math.PI * d) / 216));
      for (let a = 0; a < n && r === -1; a++) {
        const x = Math.round(t.x + d * Math.cos((a * 2 * Math.PI) / n));
        const z = Math.round(t.z + d * Math.sin((a * 2 * Math.PI) / n));
        if (!(await clear(x, z))) continue;
        const placed = w.editor().place("switch", poseForCentre("switch", false, x, z, 0), 0, false);
        const pid = typeof placed === "number" ? placed : (placed?.id ?? -1);
        if (pid >= 0) {
          r = pid;
          g = t.clone().set(x, 0, z);
        }
      }
    }
    if (g) w.director.glideTo(g, frameDistance(200, w.camera.fov, w.camera.aspect), { duration: 0.3 });
    // (Its own list: an earlier check's spy may still be wrapped round the toast, and says each toast too.)
    window.__pinSaid = [];
    // (What the pin hints did, for a failure's message.)
    window.__pinDiag = [];
    const it = w.interaction;
    const tp = it.togglePin.bind(it);
    it.togglePin = (...a) => (window.__pinDiag.push(`pin ${a[0]} @${Math.round(performance.now())}`), tp(...a));
    const hp = it.hintPinHow.bind(it);
    it.hintPinHow = () => (window.__pinDiag.push(`hint ${JSON.stringify(it.pinHint)} @${Math.round(performance.now())}`), hp());
    const tl = it.throwLever.bind(it);
    it.throwLever = (...a) => (window.__pinDiag.push(`throw ${a[0]} @${Math.round(performance.now())}`), tl(...a));
    const h = w.hud;
    const toast = h.toast.bind(h);
    h.toast = (m, ...a) => (window.__pinSaid.push(m), toast(m, ...a));
    // (A toast taken back, a pin undone when a late lift showed it was a tap, wasn't said: off the list too.)
    const withdraw = h.withdrawToast.bind(h);
    h.withdrawToast = (m) => {
      const i = window.__pinSaid.lastIndexOf(m);
      if (i >= 0) window.__pinSaid.splice(i, 1);
      window.__pinDiag.push(`withdrawn ${m.slice(0, 12)} @${Math.round(performance.now())}`);
      return withdraw(m);
    };
    window.__pinAt = g ? [g.x, g.z] : null;
    return r;
  });
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
  await settled();
  // (Framed on it, by where the view is and the lever's on screen, not by the glide having ended: under load a gesture
  // left from the checks before can cut the glide short or move the view after, and every tap missed the lever.)
  for (let tries = 0; id >= 0 && tries < 5; tries++) {
    const framed = await p.evaluate((id) => {
      const w = window.woodrail;
      const [x, z] = window.__pinAt;
      const lever = w.trackView.group.children.find((c) => c.userData.kind === "switch-lever" && c.userData.pieceId === id);
      if (!lever) return false;
      lever.updateMatrixWorld(true);
      const v = new w.camera.position.constructor(0, 14, 0).applyMatrix4(lever.matrixWorld).project(w.camera);
      return Math.hypot(w.controls.target.x - x, w.controls.target.z - z) < 60 && Math.abs(v.x) < 0.8 && Math.abs(v.y) < 0.8 && w.interaction.mode.kind === "idle";
    }, id);
    if (framed) break;
    await p.keyboard.press("Escape");
    await p.evaluate(async () => {
      const w = window.woodrail;
      const { frameDistance } = await import("/src/game/camera-director.ts");
      const [x, z] = window.__pinAt;
      w.director.glideTo(w.controls.target.clone().set(x, 0, z), frameDistance(200, w.camera.fov, w.camera.aspect), { duration: 0.3 });
    });
    await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
    await settled();
  }
  if (id < 0) {
    check("a switch goes down for the lever checks", false);
    return;
  }
  /** Where on screen: the lever's stick, or a point on the piece away from it. */
  const screenOf = (what) =>
    p.evaluate(([id, what]) => {
      const w = window.woodrail;
      const V = w.camera.position.constructor;
      let at;
      if (what === "lever") {
        const lever = w.trackView.group.children.find((c) => c.userData.kind === "switch-lever" && c.userData.pieceId === id);
        lever.updateMatrixWorld(true);
        at = new V(0, 14, 0).applyMatrix4(lever.matrixWorld);
      } else {
        const piece = w.layout.getPiece(id);
        at = new V(piece.pose.x + Math.cos(piece.pose.heading) * 110, piece.y + 12, piece.pose.z + Math.sin(piece.pose.heading) * 110);
      }
      const v = at.project(w.camera);
      return [((v.x + 1) / 2) * innerWidth, ((1 - v.y) / 2) * innerHeight];
    }, [id, what]);
  const state = () => p.evaluate((id) => ({ way: window.woodrail.layout.switchState(id), pinned: window.woodrail.layout.isPinned(id), peg: window.woodrail.trackView.pinShown(id) }), id);
  /** A press on (x, y) resting `ms` (by the page's clock), then let go. */
  const press = async (x, y, ms) => {
    const t = Date.now() / 1000;
    await touch("touchStart", x, y, t);
    await new Promise((r) => setTimeout(r, ms));
    // (The pin's frame comes a frame after its time.)
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await touch("touchEnd", 0, 0, Date.now() / 1000);
    await settled();
  };
  /**
   * A quick tap at (x, y), its touches stamped 50 ms apart (QA: an unstamped start and end, delivered late on a loaded
   * machine, can land more than the pin's 450 ms apart and pin instead of throwing).
   */
  const quickTap = async (x, y) => {
    const t = Date.now() / 1000;
    await touch("touchStart", x, y, t);
    await touch("touchEnd", 0, 0, t + 0.05);
    await frames(p);
  };
  // (Where the lever is: found afresh before each press, since it leans the other way once flipped.)
  let [lx, ly] = await screenOf("lever");
  // (The pin hints as on a device that's never pinned, nor been told how, from here: how to pin is said at the first
  // lever tap. Set once the gestures before are done: under load an earlier one could still pin, or a train throw a
  // switch in view, and either uses the hint up: QA, 58/59 once in three runs.)
  await p.waitForFunction(() => window.woodrail.interaction.mode.kind === "idle", null, { timeout: 60000 });
  await p.evaluate(() => {
    Object.assign(window.woodrail.interaction.pinHint, { seen: false, howSeen: false });
    window.__pinSaid.length = 0;
    window.__pinDiag.push(`hints reset @${Math.round(performance.now())}`);
  });
  // 1. A tap flips it: drawn while it swings, then nothing once it's settled. (Boats held still, as in e2e:draw.)
  const s0 = await state();
  const f0 = await p.evaluate(() => window.woodrail.framesDrawn);
  await quickTap(lx, ly);
  const swung = await p.evaluate(() => window.woodrail.trackView.swinging || window.woodrail.flourishes.count > 0);
  await settled();
  const s1 = await state();
  const [during, idle] = await p.evaluate(async (f0) => {
    const w = window.woodrail;
    const during = w.framesDrawn - f0;
    const sail = w.boats.update;
    w.boats.update = () => false;
    await new Promise((r) => setTimeout(r, 1500));
    const f1 = w.framesDrawn;
    await new Promise((r) => setTimeout(r, 2000));
    const idle = w.framesDrawn - f1;
    w.boats.update = sail;
    return [during, idle];
  }, f0);
  check("a tap on a lever flips the switch", s1.way !== s0.way && !s1.pinned, `way ${s0.way} → ${s1.way}${swung ? " (swinging)" : ""}`);
  check("…drawn while it swings, then no frames once it's settled", during > 0 && idle === 0, `${during} frames for the flip, then ${idle} in 2 s`);
  [lx, ly] = await screenOf("lever");
  // 2. A long press pins it (its peg shows; the first time, a toast says what pinning means), and doesn't flip it.
  await press(lx, ly, 650);
  const s2 = await state();
  const said = await p.evaluate(() => window.__pinSaid.slice());
  check("a long press on a lever pins the switch (and leaves it set as it was)", s2.pinned && s2.peg && s2.way === s1.way, JSON.stringify(s2));
  check("…and the first time, a toast says what a pin does", said.filter((m) => /^Pinned: trains on a route/.test(m)).length === 1, JSON.stringify(said));
  [lx, ly] = await screenOf("lever");
  // 3. A tap still flips a pinned switch by hand.
  await quickTap(lx, ly);
  await settled();
  const s3 = await state();
  check("a tap still flips a pinned switch (it stays pinned)", s3.way !== s2.way && s3.pinned && s3.peg, JSON.stringify(s3));
  [lx, ly] = await screenOf("lever");
  // 4. Held again: unpinned. And pinned once more: the toast isn't said again.
  await press(lx, ly, 650);
  const s4 = await state();
  await press(lx, ly, 650);
  const s5 = await state();
  const said2 = await p.evaluate(() => window.__pinSaid.filter((m) => /^Pinned: trains on a route/.test(m)).length);
  check("held again, it's unpinned (its peg goes); and pinned once more", !s4.pinned && !s4.peg && s5.pinned && s4.way === s3.way && s5.way === s3.way, `${JSON.stringify(s4)} then ${JSON.stringify(s5)}`);
  check("…the pin's toast is only said the first time", said2 === 1, `${said2} times`);
  {
    const words = await p.evaluate(() => window.__pinSaid.slice());
    check("an unpin says so (QA N3)", words.includes("Unpinned"), JSON.stringify(words));
    const diag = await p.evaluate(() => window.__pinDiag);
    check("…and how to pin was said once, at the first tap on a lever, before the first pin (QA N3)", words.filter((m) => /^Hold a switch's lever to pin it/.test(m)).length === 1 && words.findIndex((m) => /^Hold a switch's lever/.test(m)) < words.findIndex((m) => /^Pinned: trains/.test(m)), JSON.stringify(words) + " DIAG " + JSON.stringify(diag));
  }
  [lx, ly] = await screenOf("lever");
  // 5. A slow phone: a short press (200 ms by its own times) delivered late is a tap, a flip, not a pin.
  {
    const t = Date.now() / 1000;
    await touch("touchStart", lx, ly, t);
    await new Promise((r) => setTimeout(r, 700));
    await touch("touchEnd", 0, 0, t + 0.2);
    await settled();
    const s6 = await state();
    check("slow phone: a short press delivered late flips the switch, doesn't unpin it", s6.way !== s5.way && s6.pinned, JSON.stringify(s6));
  }
  // 5b. A fingertip's slack (QA N2): a tap on the floor 14 px out from the lever (away from the track) throws it.
  {
    const s7 = await state();
    // A spot on the bare floor 12–16 px from the lever and its semaphore (neither nearer), that a fingertip's slack
    // gives the lever: found by looking round the lever on screen.
    const [tx, ty, near] = await p.evaluate((id) => {
      const it = window.woodrail.interaction;
      // (On screen, each post is by its index in leverPosts(): a wye has three, #15.)
      const all = window.woodrail.trackView.leverPosts();
      const posts = it.leversOnScreen(all).filter((q) => all[q.id].pieceId === id);
      const seg = (q, x, y) => {
        const dx = q.bx - q.ax, dy = q.by - q.ay, L = dx * dx + dy * dy;
        const t = Math.max(0, Math.min(1, ((x - q.ax) * dx + (y - q.ay) * dy) / L));
        return Math.hypot(q.ax + t * dx - x, q.ay + t * dy - y);
      };
      const l = posts[0];
      for (let a = 0; a < 64; a++)
        for (const r of [17, 16, 18, 15, 19]) {
          const x = (l.ax + l.bx) / 2 + Math.cos((a / 64) * 2 * Math.PI) * r;
          const y = (l.ay + l.by) / 2 + Math.sin((a / 64) * 2 * Math.PI) * r;
          const d = Math.min(...posts.map((q) => seg(q, x, y)));
          if (d >= 12 && d <= 16 && it.pickExact(x, y) === null && it.pick(x, y, true)?.kind === "lever") return [x, y, Math.round(d)];
        }
      return [-1, -1, -1];
    }, id);
    const exact = tx < 0 ? "no spot" : await p.evaluate(([x, y]) => window.woodrail.interaction.pickExact(x, y)?.kind ?? null, [tx, ty]);
    await quickTap(tx, ty);
    await settled();
    const s8 = await state();
    check("a tap on the floor a fingertip from a lever throws it (QA N2)", exact === null && s8.way !== s7.way, `${near} px off, exactly under: ${exact}; way ${s7.way} → ${s8.way}`);
    // A finger resting there 700 ms (a slow-starting pan) doesn't pin it: the slack is for taps.
    await press(tx, ty, 700);
    const s9 = await state();
    check("a finger resting on the floor a fingertip from a lever doesn't pin it", s9.pinned === s8.pinned && s9.way === s8.way, `${JSON.stringify(s8)} → ${JSON.stringify(s9)}`);
    // A double tap there zooms, as on bare floor; the lever is thrown by its first tap at most (QA: it was thrown twice
    // and the zoom swallowed).
    const view = () => p.evaluate(() => { const w = window.woodrail; const t = w.controls.target; return [Math.round(w.camera.position.distanceTo(t)), Math.round(t.x), Math.round(t.z)]; });
    const d0 = await view();
    const t = Date.now() / 1000;
    await touch("touchStart", tx, ty, t);
    await touch("touchEnd", 0, 0, t + 0.05);
    await touch("touchStart", tx, ty, t + 0.15);
    await touch("touchEnd", 0, 0, t + 0.2);
    await p.waitForFunction(() => window.woodrail.director.busy, null, { timeout: 5000 }).catch(() => {});
    await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
    await settled();
    const d1 = await view();
    const s10 = await state();
    const throws = s10.way !== s9.way ? 1 : 0;
    check("a double tap on the floor by a lever focuses the view there (its second tap isn't the lever's)", JSON.stringify(d1) !== JSON.stringify(d0) && throws === 1, `view (distance, target) ${d0} → ${d1}; lever thrown ${throws} time(s) (way ${s9.way} → ${s10.way})`);
  }
  // 5c. A lever behind a hill (QA, sc3): a tap right on it, its ray meeting it through the hill (the hills aren't
  // raycast), neither picks nor throws it. The hill is the ground raised on every square but the switch's own, for the
  // pick's look along the line only (nothing is redrawn); put back after.
  {
    // (Looked at from a slant, high enough over the land first: from where the steps before leave the view, a real hill
    // may already hide it; looked straight down at, the made hill below couldn't come between, its ray through the
    // lever's own square.)
    await p.evaluate((id) => {
      const w = window.woodrail;
      const lever = w.trackView.leverPosts().find((q) => q.pieceId === id);
      const t = w.controls.target;
      w.director.glideTo(t.clone().set(lever.x, 0, lever.z), w.camera.position.distanceTo(t), { phi: 0.8, duration: 0.3 });
    }, id);
    await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
    await settled();
    [lx, ly] = await screenOf("lever");
    const s0 = await state();
    const seen = await p.evaluate(([x, y]) => window.woodrail.interaction.pickExact(x, y)?.kind ?? null, [lx, ly]);
    const hidden = await p.evaluate(async ([id, x, y]) => {
      const w = window.woodrail;
      const grid = w.landscape.grid;
      const { MAX_HEIGHT } = await import("/src/landscape/grid.ts");
      const { RISER_HEIGHT } = await import("/src/track/index.ts");
      const piece = w.layout.getPiece(id);
      const own = grid.cellAtWorld(piece.pose.x, piece.pose.z);
      const lever = w.trackView.leverPosts().find((q) => q.pieceId === id);
      const leverCell = grid.cellAtWorld(lever.x, lever.z);
      grid.groundY = (i) => (i === own || i === leverCell ? grid.height[i] * RISER_HEIGHT : MAX_HEIGHT * RISER_HEIGHT);
      return { exact: w.interaction.pickExact(x, y)?.kind ?? null, touch: w.interaction.pick(x, y, true)?.kind ?? null };
    }, [id, lx, ly]);
    await quickTap(lx, ly);
    await settled();
    const s1 = await state();
    await p.evaluate(() => delete window.woodrail.landscape.grid.groundY);
    await p.keyboard.press("Escape");
    check("a tap right on a lever hidden behind a hill doesn't throw it (QA sc3)", seen === "lever" && hidden.exact !== "lever" && hidden.touch !== "lever" && s1.way === s0.way, `seen: ${seen}; hidden: exact ${hidden.exact}, touch ${hidden.touch}; way ${s0.way} → ${s1.way}`);
  }
  // 6. A long press on the switch piece itself (not its lever) still picks the piece up.
  await p.evaluate((id) => window.woodrail.layout.setPinned(id, false), id);
  const [bx, by] = await screenOf("piece");
  await p.evaluate(() => window.addEventListener("pointerdown", () => (window.__downAt = performance.now()), { capture: true, once: true }));
  await touch("touchStart", bx, by);
  const held = await p.evaluate(() => new Promise((r) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => r(window.woodrail.interaction.mode.kind))), Math.max(0, window.__downAt + 520 - performance.now()))));
  await touch("touchEnd", 0, 0);
  await settled();
  check("a long press on the switch piece itself still picks it up", held === "drag-piece", `after 520 ms: ${held}`);
  await p.keyboard.press("Escape");
}

/**
 * A 36 mm piece between an engine's two axles (56 mm apart): neither wheel on it, but it's under the car. A long press
 * on it must not pick it up (QA: it counted as free, and came up from under the train).
 */
async function shortUnderCar(ctx, p) {
  const cdp = await ctx.newCDPSession(p);
  const touch = (type, x, y, timestamp) => cdp.send("Input.dispatchTouchEvent", { type, ...(timestamp ? { timestamp } : {}), touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
  const settled = () => p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  await p.keyboard.press("Escape");
  const ids = await p.evaluate(async () => {
    const w = window.woodrail;
    const { frameDistance } = await import("/src/game/camera-director.ts");
    // (A run of its own on open ground, found outward from the view's target, whatever earlier checks left there or
    // wherever they left the view: a glide cut short by a touch stops nearer where it set off.)
    const t = w.controls.target;
    const o = await window.__openGround(window.__runFootprint(480));
    const g = o && t.clone().set(o.x, 0, o.z);
    if (!g) throw new Error(`no open ground for the run ${JSON.stringify(window.__openGroundLast ?? null)}`);
    const x0 = g.x;
    const run = w.editor().placeRun([
      { type: "straight-216", pose: { x: x0, z: g.z, heading: 0 }, y: 0, flipped: false },
      { type: "straight-36", pose: { x: x0 + 216, z: g.z, heading: 0 }, y: 0, flipped: false },
      { type: "straight-216", pose: { x: x0 + 252, z: g.z, heading: 0 }, y: 0, flipped: false },
    ]);
    const placed = w.sim.addTrain(["engine"], { pieceId: run[2], pathIndex: 0, s: 15, reversed: false });
    const at = g.clone();
    at.x = x0 + 234;
    w.director.glideTo(at, frameDistance(160, w.camera.fov, w.camera.aspect), { duration: 0.3 });
    window.__underSaid = [];
    const h = w.hud;
    const toast = h.toast.bind(h);
    h.toast = (m, ...a) => (window.__underSaid.push(m), toast(m, ...a));
    return { run, placed: placed.kind, occupied: w.sim.pieceOccupied(run[1]), wheels: placed.kind === "placed" ? w.sim.getTrain(placed.trainId).bogies.map((b) => b.pieceId) : [] };
  });
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
  await settled();
  check("a 36 between an engine's axles counts as under the train", ids.placed === "placed" && ids.occupied && !ids.wheels.includes(ids.run[1]), JSON.stringify(ids));
  // (On the piece beside the car's body: the track's edge, clear of the car, so the press is the piece's.)
  const [x, y] = await p.evaluate((id) => {
    const w = window.woodrail;
    const V = w.camera.position.constructor;
    const piece = w.layout.getPiece(id);
    const v = new V(piece.pose.x + 18, piece.y + 4, piece.pose.z + 18).project(w.camera);
    return [((v.x + 1) / 2) * innerWidth, ((1 - v.y) / 2) * innerHeight];
  }, ids.run[1]);
  const what = await p.evaluate(([x, y]) => window.woodrail.interaction.pick(x, y, true)?.kind ?? null, [x, y]);
  await p.evaluate(() => window.addEventListener("pointerdown", () => (window.__downAt = performance.now()), { capture: true, once: true }));
  await touch("touchStart", x, y, Date.now() / 1000);
  const held = await p.evaluate(() => new Promise((r) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => {
    const m = window.woodrail.interaction.mode;
    r(m.kind === "drag-piece" ? `drag-piece ${JSON.stringify([...(m.ids ?? m.pieces ?? []), m.pieceId, m.press?.pieceId].filter((x) => x !== undefined))}` : m.kind);
  })), Math.max(0, window.__downAt + 700 - performance.now()))));
  await touch("touchEnd", 0, 0);
  await settled();
  const after = await p.evaluate((id) => ({ there: !!window.woodrail.layout.getPiece(id), said: window.__underSaid }), ids.run[1]);
  check("a long press on it doesn't pick it up, and says a train is on it", !held.startsWith("drag-piece") && after.there && after.said.includes("A train is on that track"), `mode ${held}; pressed ${what}; ${JSON.stringify(after)}`);
  await p.keyboard.press("Escape");

  // The piece under the engine's wheels, selected (its card up): the card's Rotate and Delete are refused, and said so
  // (QA N1: Delete took it up, derailing the engine; Rotate turned it under it).
  const under = ids.run[2];
  const pose = () => p.evaluate((id) => { const q = window.woodrail.layout.getPiece(id); return q ? JSON.stringify([q.pose, q.flipped]) : null; }, under);
  const was = await pose();
  await p.evaluate((id) => {
    window.__underSaid.length = 0;
    window.woodrail.interaction.selectPiece(id);
  }, under);
  await frames(p);
  const pressCard = (label) =>
    p.evaluate((label) => {
      const b = [...document.querySelectorAll(".piece-card button")].find((b) => b.textContent.trim() === label && b.offsetParent !== null);
      if (!b) return false;
      b.click();
      return true;
    }, label);
  const rotated = await pressCard("Rotate");
  await settled();
  const afterRotate = await pose();
  const deleted = await pressCard("Delete");
  await settled();
  const end = await p.evaluate(({ id, run }) => {
    const w = window.woodrail;
    const t = [...w.sim.trainIds()].map((i) => w.sim.getTrain(i)).find((t) => t.bogies.some((b) => run.includes(b.pieceId)));
    return { there: !!w.layout.getPiece(id), derailed: t?.derailed ?? null, said: [...window.__underSaid], card: !document.querySelector(".piece-card")?.hidden };
  }, { id: under, run: ids.run });
  check(
    "the card's Rotate and Delete on the piece under an engine are refused: “A train is on that track”, the engine still on the rails",
    rotated && deleted && afterRotate === was && (await pose()) === was && end.there && end.derailed === false && end.said.filter((m) => m === "A train is on that track").length === 2,
    `pressed rotate ${rotated}, delete ${deleted}; ${was} → ${afterRotate} → ${await pose()}; ${JSON.stringify(end)}`,
  );
  // Select more from it: picking starts, without it (said so), as a group with it couldn't move or be taken up.
  await p.evaluate(() => (window.__underSaid.length = 0));
  const more = await pressCard("Select more");
  await frames(p);
  const picking = await p.evaluate(() => ({ picking: window.woodrail.interaction.picking, picked: [...window.woodrail.interaction.picked], said: [...window.__underSaid] }));
  check("Select more from the piece under an engine leaves it out, and says why", more && picking.picking && picking.picked.length === 0 && picking.said.includes("A train is on that track"), JSON.stringify({ more, ...picking }));
  await p.keyboard.press("Escape");
}

/**
 * The wye's three levers (#15), by the player's path: a wye dragged out of the Switch shelf by touch onto open ground,
 * a leg of track off each corner; each corner's lever tapped by touch (each throws its own corner only), and a train run
 * by hand through the wye takes each of its three ways: A → C from the trunk, C → B across, B → C across the other way,
 * then (corner 1's lever tapped back) B → A to the trunk. The points never move under it. Then all is still: 0 frames.
 */
async function wyeLevers(ctx, p, tapOn) {
  const cdp = await ctx.newCDPSession(p);
  const touch = (type, x, y, timestamp) => cdp.send("Input.dispatchTouchEvent", { type, ...(timestamp ? { timestamp } : {}), touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
  const settled = () => p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  await p.keyboard.press("Escape");
  // Open ground for the wye and its legs as they'll lie (the tray puts a piece down at the view's heading and its own
  // turns): the pieces laid on a copy round (0, 0), and room asked for every point along them. Framed on it.
  const spot = await p.evaluate(async () => {
    const w = window.woodrail;
    const { frameDistance } = await import("/src/game/camera-director.ts");
    const { poseForCentre } = await import("/src/editor/editor.ts");
    const T = await import("/src/track/index.ts");
    const it = w.interaction;
    // The footprint for a wye laid facing `heading`.
    const footprint = (heading) => {
      const scratch = new T.Layout();
      const sw = scratch.addPiece("wye", poseForCentre("wye", false, 0, 0, heading), 0, false);
      for (const c of [0, 1, 2]) {
        let ref = T.connectorRef(sw, c);
        for (const type of ["straight-216", "straight-216", "buffer-turnback"]) {
          const end = scratch.worldConnector(ref, { x: 0, z: 0, heading: 0, y: 0, kind: "peg" });
          const flipped = T.getPieceDef(type, false).connectors.every((k) => k.kind === end.kind);
          const via = T.getPieceDef(type, flipped).connectors.findIndex((k) => k.kind !== end.kind);
          const id = T.appendPiece(scratch, type, flipped, ref, via);
          ref = T.connectorRef(id, 1 - via);
        }
      }
      const points = [];
      const smp = T.createSample();
      for (const id of scratch.pieceIds()) {
        const q = scratch.getPiece(id);
        for (const path of T.getPieceDef(q.type, q.flipped).paths) {
          const len = T.pathLength(path.geom);
          for (let d = 0; d <= len; d += 100) {
            T.samplePath(path.geom, d, smp);
            const c = Math.cos(q.pose.heading), sn = Math.sin(q.pose.heading);
            points.push([q.pose.x + smp.x * c - smp.z * sn, q.pose.z + smp.x * sn + smp.z * c]);
          }
        }
      }
      return points;
    };
    // The view as it is first; else turned an eighth at a time, as a player turns the view to find room (the tray lays
    // a piece facing away from the camera, so the land the steps before leave may fit the wye only turned).
    // (On the mat: the wye comes from the tray, and the game won't put it down past the map's edge.)
    const off = new w.camera.position.constructor().subVectors(w.camera.position, w.controls.target);
    const theta0 = Math.atan2(off.x, off.z);
    let o = null;
    let theta = null;
    for (let k = 0; k < 8 && !o; k++) {
      const th = theta0 + (k * Math.PI) / 4;
      // (Facing away from the camera, to the nearest eighth, as `cameraHeading` rounds it.)
      const along = Math.round(Math.atan2(-Math.cos(th), -Math.sin(th)) / (Math.PI / 4)) * (Math.PI / 4);
      o = await window.__openGround(footprint(along + (it.trayTurns * Math.PI) / 4), { pieceGap: 400, onMat: true });
      if (o) (theta = k === 0 ? null : th), (o.heading = along);
    }
    if (!o) {
      const points = footprint(it.cameraHeading() + (it.trayTurns * Math.PI) / 4);
      window.__wyeWhy = { pieces: w.layout.pieceCount, noPieceGap: !!(await window.__openGround(points, { pieceGap: 0, onMat: true })), noGaps: !!(await window.__openGround(points, { pieceGap: 0, propGap: 0, margin: 0, onMat: true })), bounds: w.director.bounds };
      return null;
    }
    w.director.glideTo(w.controls.target.clone().set(o.x, 0, o.z), frameDistance(560, w.camera.fov, w.camera.aspect), { duration: 0.3, ...(theta === null ? {} : { theta }) });
    o.turned = theta !== null;
    return o;
  });
  if (!spot) throw new Error(`wye: no open ground for the wye and its legs ${JSON.stringify(await p.evaluate(() => window.__wyeWhy))}`);
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
  await settled();
  // (Turned to the heading the room was found for.)
  const facing = await p.evaluate(() => window.woodrail.interaction.cameraHeading());
  if (Math.abs(Math.sin((facing - spot.heading) / 2)) > 0.01) throw new Error(`wye: the view faces ${facing}, not ${spot.heading} as the room was found for`);
  // 1. Laid from the tray: the Switch shelf opened, the Wye dragged out onto the spot (stamped touches), let go there.
  await openShelf(p, tapOn, "Switch");
  await p.evaluate(() => document.querySelector('.scroller .tray-item[data-key="piece:wye"]')?.scrollIntoView({ inline: "center" }));
  await frames(p);
  const from = await p.evaluate(() => { const e = document.querySelector('.scroller .tray-item[data-key="piece:wye"]'); if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
  if (!from) throw new Error("wye: no Wye in the Switch shelf");
  const to = await p.evaluate(({ x, z }) => {
    const w = window.woodrail;
    const v = new w.camera.position.constructor(x, 0, z).project(w.camera);
    const r = w.canvas.getBoundingClientRect();
    // (On touch a held piece rides TOUCH_LIFT_PX, 56 px, above the finger: the finger lifts that far below the spot,
    // so the wye goes down on it, as a player puts it where they see it.)
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height + 56];
  }, spot);
  const before = await p.evaluate(() => [...window.woodrail.layout.pieceIds()]);
  // (What was said, and what the finger held before it lifted: for a failure's message.)
  await p.evaluate(() => {
    const h = window.woodrail.hud;
    window.__wyeSaid = [];
    if (!h.__wyeSpy) {
      h.__wyeSpy = true;
      const toast = h.toast.bind(h);
      h.toast = (m, ...a) => (window.__wyeSaid?.push(m), toast(m, ...a));
      const refuse = h.setRefusal.bind(h);
      h.setRefusal = (m, ...a) => (m && window.__wyeSaid?.push(m), refuse(m, ...a));
    }
  });
  let t = Date.now() / 1000;
  await touch("touchStart", from[0], from[1], t);
  for (let k = 1; k <= 12; k++) await touch("touchMove", from[0] + ((to[0] - from[0]) * k) / 12, from[1] + ((to[1] - from[1]) * k) / 12, (t += 0.03));
  const held = await p.evaluate(() => { const m = window.woodrail.interaction.mode; return m.kind === "drag-piece" ? { kind: m.kind, visible: m.ghost.visible, blocked: m.blocked ?? null, hint: m.hint ?? null } : { kind: m.kind }; });
  await touch("touchEnd", 0, 0, (t += 0.05));
  await settled();
  await p.keyboard.press("Escape");
  const wye = await p.evaluate((before) => {
    const w = window.woodrail;
    const id = [...w.layout.pieceIds()].find((i) => !before.includes(i) && w.layout.getPiece(i).type === "wye");
    return id ?? -1;
  }, before);
  check("wye: dragged out of the Switch shelf by touch, a wye is laid", wye >= 0, JSON.stringify({ from, to, spot, held, said: await p.evaluate(() => window.__wyeSaid), mode: await p.evaluate(() => window.woodrail.interaction.mode.kind) }));
  if (wye < 0) return;
  // Harness shortcut (setup, not what's tested): a leg of two straights and a turn-back buffer off each corner, laid
  // through the editor as dropping them would (each seated on the end before, worked out on a copy of the wye).
  const legs = await p.evaluate(async (wye) => {
    const w = window.woodrail;
    const T = await import("/src/track/index.ts");
    const q = w.layout.getPiece(wye);
    const scratch = new T.Layout();
    const sw = scratch.addPiece("wye", q.pose, q.y, false);
    const lay = (ref, type) => {
      const end = scratch.worldConnector(ref, { x: 0, z: 0, heading: 0, y: 0, kind: "peg" });
      for (const flipped of [false, true]) {
        const via = T.getPieceDef(type, flipped).connectors.findIndex((c) => c.kind !== end.kind);
        if (via !== -1) return { id: T.appendPiece(scratch, type, flipped, ref, via), via, flipped };
      }
      throw new Error(`no way to lay ${type}`);
    };
    const out = [];
    for (const c of [0, 1, 2]) {
      const run = [];
      let ref = T.connectorRef(sw, c);
      for (const type of ["straight-216", "straight-216", "buffer-turnback"]) {
        const l = lay(ref, type);
        const s = scratch.getPiece(l.id);
        run.push({ type, pose: s.pose, y: s.y, flipped: l.flipped });
        if (type !== "buffer-turnback") ref = T.connectorRef(l.id, 1 - l.via);
      }
      out.push(w.editor().placeRun(run));
    }
    w.invalidate();
    return out.map((ids) => ids.slice(0, 2));
  }, wye);
  const joined = await p.evaluate(([wye, legs]) => [0, 1, 2].every((c) => window.woodrail.layout.joinedConnector(wye * 8 + c) !== -1) && legs.every((l) => l.length === 2), [wye, legs]);
  check("wye: a leg laid off each of its corners", joined, JSON.stringify(legs));
  if (!joined) return;
  // A train on leg A (the trunk's), stopped (harness shortcut: put down in code, as the tray would).
  const engine = await p.evaluate(([legs]) => {
    const w = window.woodrail;
    const r = w.sim.addTrain(["engine", "timber"], { pieceId: legs[0][1], pathIndex: 0, s: 108, reversed: false });
    if (r.kind !== "placed") return -1;
    const e = w.sim.getTrain(r.trainId).cars[0].id;
    w.sim.setLever(e, 0);
    w.invalidate();
    return e;
  }, [legs]);
  if (engine < 0) throw new Error("wye: no room for a train");
  // 2. Each corner's lever tapped by touch (stamped 50 ms apart: a tap, never a pin's hold): 1, then 0, then 2. Each
  // throws only its own corner.
  const leverAt = (corner) =>
    p.evaluate(([wye, corner]) => {
      const w = window.woodrail;
      const lever = w.trackView.group.children.find((c) => c.userData.kind === "switch-lever" && c.userData.pieceId === wye && (c.userData.corner ?? 0) === corner);
      if (!lever) return null;
      lever.updateMatrixWorld(true);
      const v = new w.camera.position.constructor(0, 14, 0).applyMatrix4(lever.matrixWorld).project(w.camera);
      const r = w.canvas.getBoundingClientRect();
      const at = [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
      const pick = w.interaction.pick(at[0], at[1], true);
      return { at, pick: pick ? { kind: pick.kind, pieceId: pick.pieceId, corner: pick.corner ?? 0 } : null };
    }, [wye, corner]);
  const state = () => p.evaluate((wye) => window.woodrail.layout.switchState(wye), wye);
  const tapLever = async (corner) => {
    // (Framed on the wye, the view still: a gesture left from before can move it.)
    await p.evaluate(({ x, z }) => {
      const w = window.woodrail;
      if (Math.hypot(w.controls.target.x - x, w.controls.target.z - z) > 60) w.director.glideTo(w.controls.target.clone().set(x, 0, z), w.camera.position.distanceTo(w.controls.target), { duration: 0.2 });
    }, spot);
    await p.waitForFunction(() => !window.woodrail.director.busy && window.woodrail.interaction.mode.kind === "idle", null, { timeout: 60000 });
    await settled();
    const l = await leverAt(corner);
    const was = await state();
    if (!l) return { was, now: was, l };
    const t = Date.now() / 1000;
    await touch("touchStart", l.at[0], l.at[1], t);
    await touch("touchEnd", 0, 0, t + 0.05);
    await settled();
    return { was, now: await state(), l };
  };
  const taps = [];
  for (const corner of [1, 0, 2]) {
    const r = await tapLever(corner);
    taps.push({ corner, ...r });
    check(`wye: a tap on corner ${corner}'s lever throws that corner only`, (r.was ^ r.now) === 1 << corner, JSON.stringify(r));
  }
  // 3. The train run by hand (harness shortcut: its lever set in code, and the game's own sim and economy ticks run
  // ahead of SwiftShader's few frames, as `Game.frame` runs them): the wye's road its front takes each time onto it,
  // until it's wholly on leg `until`; and any move of the points with a car on them.
  const run = (until, go) =>
    p.evaluate(([wye, legs, engine, until, go]) => {
      const w = window.woodrail;
      if (go) w.sim.setLever(engine, 1);
      const roads = [];
      let on = false;
      let last = w.layout.switchState(wye);
      let under = 0;
      for (let i = 0; i < 120 * 120; i++) {
        w.sim.tick();
        w.economy.tick();
        const t = w.sim.findCar(engine).train;
        const front = t.bogies[0].pieceId === wye ? t.bogies[0] : t.bogies[t.bogies.length - 1].pieceId === wye ? t.bogies[t.bogies.length - 1] : null;
        if (front && !on) roads.push(front.pathIndex);
        on = !!front;
        const s = w.layout.switchState(wye);
        if (s !== last && w.sim.pointsHeld(wye)) under++;
        last = s;
        if (t.bogies.every((b) => legs[until].includes(b.pieceId))) break;
      }
      w.invalidate();
      return { roads, under, ticks: w.sim.ticks, on: [...w.sim.piecesUnder(w.sim.findCar(engine).train.id)] };
    }, [wye, legs, engine, until, go]);
  // (Paths: 0 trunk–corner 1, 1 trunk–corner 2, 2 across. Legs: 0 the trunk's (A), 1 corner 1's (B), 2 corner 2's (C).)
  const toC = await run(2, true);
  check("wye: from the trunk, corner 0's lever sends the train right, to leg C", toC.roads.includes(1) && !toC.roads.includes(0) && toC.under === 0, JSON.stringify(toC));
  const toB = await run(1, false);
  check("wye: from leg C, corner 2's lever sends it across, to leg B", toB.roads.includes(2) && toB.under === 0, JSON.stringify(toB));
  const backToC = await run(2, false);
  check("wye: from leg B, corner 1's lever sends it across, back to leg C", backToC.roads.includes(2) && !backToC.roads.includes(0) && backToC.under === 0, JSON.stringify(backToC));
  // Corner 1's lever tapped back to the trunk while the train is on leg C, then by B and on to the trunk.
  await p.evaluate((e) => window.woodrail.sim.setLever(e, 0), engine);
  const back = await tapLever(1);
  check("wye: corner 1's lever tapped back throws corner 1 only", (back.was ^ back.now) === 0b010, JSON.stringify(back));
  const viaB = await run(1, true);
  const toA = await run(0, false);
  check("wye: from leg B, corner 1's lever set back sends it to the trunk, leg A: every way through the wye run", toA.roads.includes(0) && viaB.under === 0 && toA.under === 0, JSON.stringify({ viaB, toA }));
  // 4. Stopped, nothing is drawn once all is still (with no other train running).
  await p.evaluate((e) => window.woodrail.sim.setLever(e, 0), engine);
  await p.evaluate(() => { for (let i = 0; i < 600; i++) window.woodrail.sim.tick(); window.woodrail.invalidate(); });
  await settled();
  await p.waitForTimeout(1000);
  await settled();
  const f0 = await p.evaluate(() => window.woodrail.framesDrawn);
  await p.waitForTimeout(3000);
  const idle = await p.evaluate(() => ({ f: window.woodrail.framesDrawn, moving: [...window.woodrail.sim.trainIds()].filter((i) => window.woodrail.sim.getTrain(i).speed > 0).length }));
  check("wye: no frames drawn once settled (with no train moving)", idle.moving > 0 || idle.f === f0, JSON.stringify({ f0, ...idle }));
}

// (Groups, for E2E_ONLY (one or a comma list, run in the full run's order; `-- --list` lists them): sandbox-shelves and
// game-shelves (a touch tap on each shelf and Back, in each mode), and Sandbox's checks by name: map-taps, select-drag, redrawn,
// flick, lever-pins, under-car, toast-through, trap (the train-too-many trap), dead-end (Continue), routes (two trains'
// routes), defaults (a lever's default kept through a reload), restore (a route setting points and putting them back),
// wait (a train waiting at points set for another), wye (a wye's three levers, #15), slips, double-three-way, split, splice-points (points dropped onto a line from the tray take a straight's place) and turntable-taps (the tech tree's track pieces, track-pieces.mjs), stuck (two trains of a line head
// on, the loop laid from the tray), stuck-lines (the same, two lines' trains), forward (a route round a wye's loop
// rather than into a dead-end spur, routing step 6), hand-wait (a hand-run train waits at points set for a routed one,
// routing step 7), via (a route by taps with a via point on the top of two ways: the train keeps to it), follow (a
// follower keeps a gap behind a moving train and pulls up close behind one the player stopped, #6), route-keep (two
// lines' routes kept through track laid at a stop, undo and redo, the stop taken up), blocker (a card's Show and Put
// it away for an engine left in a line train's way), place-facing (an engine dragged right or left along the track by
// touch faces that way), front-join (a wagon dropped on the front of an engine at a line end coupled on behind), tabs-reach (Sandbox's tabs at 390 px: the strip's fade and ›, every tab reached by taps), feedback (☰ Report a bug or give feedback: the sheet, a failed send's Copy instead, a send to
// a mocked Worker whose map loads as the same railway), route-ux (the route card's UX fixes, F1–F7,
// by taps at 360 px), route-ux-more (the roadmap's phases B and C: a route from a place's card, a stop put in the
// middle, the ribbon's edge and arrows, tools in view on a phone on its side, the Lines view's actions, a line sent
// another way), route-reorder (a stop held by its grip in the line sheet and dragged to another place in the order, Undo, the train running
// the new order; a shuttle's legs as two lanes), route-share (☰ Lines: Copy a line for a free train, the two drawn
// side by side, Reverse and Undo, the copy's train on the oval turned round and running its stops the other way round),
// route-ring (Reverse on a ring whose train can't be turned round: why, under the line, and Turn round once it can).)
let openContext = null;

/**
 * Open ground, in the page (window.__clearAt, window.__openGround). The Sandbox seed's land (its mat) is about
 * 4.2 × 3.2 m, most of it hills, a town and its own track: its open ground has no room for the longer runs (the trap's
 * line, restore's and wait's, 2 to 2.6 m). So a spot's points may each be on the land where the game's own rule
 * (`checkPlacement`) would take a straight there, either way round (no hill, road, river, town, field or site), or
 * past the land's edge on the flat table (harness shortcut, setup only: a player can't lay track there, but it's flat
 * and nothing hides it), and inside the view's bounds (where the view can go). (Refused for every group, ten groups
 * found no ground: the land has no room for their runs. A group whose checks frame the view over its run keeps it on
 * the land itself, with `ok` or `onLand`: the view can't frame what's on the table.) Each point clear of every piece and
 * model. Searched over all of it, outward from the view's target (where the steps before left it): null if there's
 * none anywhere.
 */
function openGroundScript() {
  let checkPlacement = null;
  const ready = () => (checkPlacement ? Promise.resolve() : import("/src/landscape/clearance.ts").then((m) => void (checkPlacement = m.checkPlacement)));
  // (`onMat`: only where a player may build, for pieces laid from the tray. Without it, past the land's edge on the
  // flat table too: a named harness shortcut, for runs the harness lays itself.)
  const groundOk = (x, z, onMat) => {
    const w = window.woodrail;
    if (w.landscape.grid.cellAtWorld(x, z) === -1) return !onMat;
    return [0, Math.PI / 2].every((h) => {
      const c = checkPlacement(w.landscape, "straight-216", false, { x: x - 108 * Math.cos(h), z: z - 108 * Math.sin(h), heading: h }, 0);
      return c.kind === "clear" || (!onMat && c.reason === "off-mat");
    });
  };
  // (On the land, on the mat: a straight there is clear either way round, not just past the mat's edge.)
  const onLand = (x, z) => {
    const w = window.woodrail;
    if (w.landscape.grid.cellAtWorld(x, z) === -1) return false;
    return [0, Math.PI / 2].some((h) => checkPlacement(w.landscape, "straight-216", false, { x: x - 108 * Math.cos(h), z: z - 108 * Math.sin(h), heading: h }, 0).kind === "clear");
  };
  window.__clearAt = async (x, z, opts) => (await ready(), clearAt(x, z, opts));
  const clearAt = (x, z, { pieceGap = 700, propGap = 400, margin = 250, onMat = false } = {}) => {
    const w = window.woodrail;
    const b = w.director.bounds;
    if (!(x > b.x0 + margin && x < b.x1 - margin && z > b.z0 + margin && z < b.z1 - margin)) return false;
    for (const i of w.layout.pieceIds()) { const q = w.layout.getPiece(i).pose; if (Math.hypot(q.x - x, q.z - z) <= pieceGap) return false; }
    for (const q of w.props.all()) if (Math.hypot(q.x - x, q.z - z) <= propGap) return false;
    return groundOk(x, z, onMat);
  };
  // `points`: the footprint, as [dx, dz] from the spot (no more than 216 mm apart along a run, so a hill between two
  // can't be missed). The first spot, outward from the view's target, where all are clear.
  // (`from`: where to search outward from, instead of the view's target: a group that mustn't hang on where the steps
  // before left the view.)
  window.__openGround = async (points, opts = {}) => {
    await ready();
    const w = window.woodrail;
    const t = opts.from ?? w.controls.target;
    const b = w.director.bounds;
    const reach = Math.max(...[[b.x0, b.z0], [b.x0, b.z1], [b.x1, b.z0], [b.x1, b.z1]].map(([x, z]) => Math.hypot(x - t.x, z - t.z)));
    // (What the search had, for a failure to say: CI once found none at once, restore after dead-end, 2026-12-09.)
    window.__openGroundLast = { from: [t.x, t.z].map(Math.round), bounds: [b.x0, b.x1, b.z0, b.z1].map(Math.round), reach: Math.round(reach), points: points.length };
    for (let d = 0; d <= Math.min(reach, 40000); d += 54) {
      const n = d === 0 ? 1 : Math.max(8, Math.round((2 * Math.PI * d) / 54));
      for (let a = 0; a < n; a++) {
        const x = Math.round(t.x + d * Math.cos((a * 2 * Math.PI) / n));
        const z = Math.round(t.z + d * Math.sin((a * 2 * Math.PI) / n));
        // (`onLand`: points that must be on the land itself, not the table past its edge: where the player lays track.)
        if (points.every(([dx, dz]) => clearAt(x + dx, z + dz, opts)) && (opts.onLand ?? []).every(([dx, dz]) => onLand(x + dx, z + dz)) && (!opts.ok || opts.ok(x, z))) return { x, z };
      }
    }
    return null;
  };
  // A run's footprint: points every 108 mm from (0, 0) to (length, 0), on each of the rows `dz`.
  window.__runFootprint = (length, rows = [0]) => rows.flatMap((dz) => Array.from({ length: Math.floor(length / 108) + 1 }, (_, k) => [k * 108, dz]));
}

/**
 * The engine card shows all its controls when a train is tapped (the user: "I would rather see all these controls by
 * default"): Swap ends, Decouple and Remove, no ⋯ before them, a finger's size, on the card and on the screen, with no
 * sideways scroll, on a 360×640 phone upright and on its side, the train tapped not left under the card. Then each
 * does its job, tapped as a player would: the engine runs round to the other end, comes off its wagon, and is put away.
 * (Setup only, not what's tested: the track and the train are put down in code.)
 */
async function trainCardAll(p) {
  const { tapOn, tapButton, onScreen, still } = mapHelpers(p);
  const size = p.viewportSize();
  try {
    const engine = await p.evaluate(async () => {
      const w = window.woodrail;
      const { poseForCentre } = await import("/src/editor/editor.ts");
      const { nearestCursor } = await import("/src/sim/nearest.ts");
      const g = w.controls.target.clone();
      // Three straights end to end: room for the engine to run round its wagon.
      for (const dx of [-216, 0, 216]) w.editor().place("straight-216", poseForCentre("straight-216", false, g.x + dx, g.z, 0), 0, false);
      const near = nearestCursor(w.layout, g.x, g.z, 60, 0);
      const r = near && w.sim.addTrainAround(["engine", "hopper"], near.cursor);
      w.invalidate();
      if (r?.kind !== "placed") return null;
      const t = w.sim.getTrain(w.sim.trainIds().at(-1));
      return t.cars[0].kind === "engine" ? t.cars[0].id : null;
    });
    check("train-card: an engine and a wagon go on the track", engine !== null);
    if (engine === null) return;
    const look = (W, H) => p.evaluate(([W, H]) => {
      const c = document.querySelector(".engine-card");
      const cr = c.getBoundingClientRect();
      const tray = document.querySelector(".tray").getBoundingClientRect();
      const btn = (sel) => {
        const b = c.querySelector(sel);
        if (!b || b.offsetParent === null) return null;
        const r = b.getBoundingClientRect();
        // In the card's visible part (not scrolled out of it) and on the screen.
        const shown = r.top >= cr.top && r.bottom <= cr.bottom + 1 && r.left >= cr.left && r.right <= cr.right && r.left >= 0 && r.right <= W && r.top >= 0 && r.bottom <= H;
        return { w: Math.round(r.width), h: Math.round(r.height), shown };
      };
      return {
        open: !c.hidden,
        more: !!c.querySelector(".corner.more"),
        go: btn(".go"), swap: btn(".swap-ends"), decouple: btn(".decouple"), remove: btn(".remove"),
        card: [cr.left, cr.top, cr.right, cr.bottom].map(Math.round),
        sideways: document.documentElement.scrollWidth > innerWidth || c.scrollWidth > c.clientWidth,
        scrolls: c.scrollHeight > c.clientHeight + 1,
        overTray: cr.bottom > tray.top + 1,
      };
    }, [W, H]);
    for (const [W, H] of [[360, 640], [640, 360]]) {
      await p.keyboard.press("Escape");
      await p.setViewportSize({ width: W, height: H });
      await frames(p);
      await tapOn({ engine });
      await p.waitForFunction(() => window.woodrail.hud.engineCardOpen, null, { timeout: 20000 }).catch(() => {});
      // (Once the card's settled and the view's moved the train clear of it.)
      await p.waitForTimeout(600);
      await still();
      const v = await look(W, H);
      const [ex, ey] = await onScreen({ engine });
      const covered = ex > v.card[0] && ex < v.card[2] && ey > v.card[1] && ey < v.card[3];
      const big = (b) => !!b && b.shown && b.w >= 44 && b.h >= 44;
      check(`train-card ${W}×${H}: a tap on the train shows Swap ends, Decouple and Remove at once (no ⋯), a finger's size, on screen`, v.open && !v.more && big(v.go) && big(v.swap) && big(v.decouple) && big(v.remove), JSON.stringify(v));
      check(`train-card ${W}×${H}: no sideways scroll, no scroll in the card, the train not under it`, !v.sideways && !v.scrolls && !covered, JSON.stringify({ ...v, engine: [Math.round(ex), Math.round(ey)] }));
      // Upright, the card stays above the tray, as every card does.
      if (H > W) check(`train-card ${W}×${H}: the card sits above the tray`, !v.overTray, JSON.stringify(v.card));
    }
    // Moving, Swap ends and Decouple would only be refused: greyed, saying why, and a tap does nothing; stopped, back.
    const refusal = () => p.evaluate((e) => {
      const c = document.querySelector(".engine-card");
      const st = (sel) => {
        const b = c.querySelector(sel);
        const cs = getComputedStyle(b);
        return { off: b.getAttribute("aria-disabled") === "true", title: b.title, opacity: cs.opacity, color: cs.color };
      };
      const f = window.woodrail.sim.findCar(e);
      return { speed: f?.train.speed ?? -1, trains: window.woodrail.sim.trainIds().length, swap: st(".swap-ends"), decouple: st(".decouple"), remove: st(".remove") };
    }, engine);
    const r0 = await refusal();
    check("train-card: standing, Swap ends and Decouple are on", !r0.swap.off && !r0.decouple.off, JSON.stringify(r0));
    await tapButton(".engine-card .go");
    await p.waitForFunction((e) => (window.woodrail.sim.findCar(e)?.train.speed ?? 0) > 0, engine, { timeout: 10000 }).catch(() => {});
    await frames(p);
    const r1 = await refusal();
    check("train-card: moving, Swap ends and Decouple are greyed (aria-disabled, solid wood), saying to stop first; Remove isn't",
      r1.speed > 0 && r1.swap.off && r1.decouple.off && r1.swap.title === "Stop the train first" && r1.decouple.title === "Stop the train first" && !r1.remove.off && r1.swap.opacity === "1",
      JSON.stringify(r1));
    await tapButton(".engine-card .decouple");
    await frames(p);
    const r2 = await refusal();
    check("train-card: a tap on the greyed Decouple does nothing (no split)", r2.trains === r1.trains, JSON.stringify(r2));
    await tapButton(".engine-card .go");
    await p.waitForFunction((e) => window.woodrail.sim.findCar(e)?.train.speed === 0, engine, { timeout: 15000 }).catch(() => {});
    await frames(p);
    const r3 = await refusal();
    check("train-card: stopped again, Swap ends and Decouple are back on", r3.speed === 0 && !r3.swap.off && !r3.decouple.off && r3.swap.title !== "Stop the train first", JSON.stringify(r3));
    // What each is for, tapped as a player would (on its side, the card's room smallest).
    const at = () => p.evaluate((e) => { const f = window.woodrail.sim.findCar(e); return f ? { index: f.index, cars: f.train.cars.length, trains: window.woodrail.sim.trainIds().length } : null; }, engine);
    const a0 = await at();
    await tapButton(".engine-card .swap-ends");
    await p.waitForFunction((e) => window.woodrail.sim.findCar(e)?.index > 0, engine, { timeout: 10000 }).catch(() => {});
    const a1 = await at();
    check("train-card: Swap ends runs the engine round to the other end of its train", a0?.index === 0 && a1?.index === a0.cars - 1, JSON.stringify([a0, a1]));
    await tapButton(".engine-card .decouple");
    await p.waitForFunction((n) => window.woodrail.sim.trainIds().length > n, a1?.trains ?? 0, { timeout: 10000 }).catch(() => {});
    const a2 = await at();
    check("train-card: Decouple takes the engine off its wagon", a2?.cars === 1 && a2.trains === (a1?.trains ?? 0) + 1, JSON.stringify([a1, a2]));
    if (!(await p.evaluate(() => window.woodrail.hud.engineCardOpen))) await tapOn({ engine });
    await tapButton(".engine-card .remove");
    await p.waitForFunction((e) => !window.woodrail.sim.findCar(e), engine, { timeout: 10000 }).catch(() => {});
    check("train-card: Remove puts the engine away", !(await at()));
  } finally {
    await p.setViewportSize(size);
    await frames(p);
  }
}

/**
 * Taps on things on the map, as a player makes them: where an engine or a place is on screen, the view panned to it
 * first (the steps before may have left it off screen), and a tap on a card's button once it's there and still.
 */
function mapHelpers(p) {
  // Where a thing is in the world: an engine (between its bogies), a place (its piece's middle).
  const worldAt = (what) => p.evaluate((what) => {
    const w = window.woodrail;
    if (what.engine !== undefined) {
      const t = w.sim.findCar(what.engine).train;
      const [a, b] = [t.world[0], t.world[1]];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 };
    }
    // (A piece's pose is at its start: its middle is half its 216 mm on. `piece`: a straight-216 of track itself.)
    const piece = w.layout.getPiece(what.piece ?? w.economy.depot(what.depot).pieceId);
    const q = piece.pose;
    return { x: q.x + Math.cos(q.heading) * 108, y: piece.y, z: q.z + Math.sin(q.heading) * 108 };
  }, what);
  const onScreen = async (what) => {
    const v = await worldAt(what);
    const at = await p.evaluate((v) => {
      const w = window.woodrail;
      const c = new w.camera.position.constructor(v.x, v.y, v.z).project(w.camera);
      return [((c.x + 1) / 2) * innerWidth, ((1 - c.y) / 2) * innerHeight];
    }, v);
    if (what.engine === undefined) return at;
    // An engine is tapped where it's seen, as a player does: its middle at rail height unless something stands in front
    // of it there (a depot's shed it waits under: the game gives the tap to the shed, so its card opened, not the
    // engine's), then along its length and up its body, the first point the game's own pick says is this engine.
    return p.evaluate(([e, at]) => {
      const w = window.woodrail;
      const mine = (x, y) => { const k = w.interaction.pick(x, y, true); return k?.kind === "car" && k.carId === e; };
      if (mine(at[0], at[1])) return at;
      const t = w.sim.findCar(e)?.train;
      if (!t) return at;
      const [a, b] = [t.world[0], t.world[1]];
      for (const f of [0.5, 0.35, 0.65, 0.2, 0.8]) for (const up of [0, 15, 30, 45]) {
        const c = new w.camera.position.constructor(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f + up, a.z + (b.z - a.z) * f).project(w.camera);
        const xy = [((c.x + 1) / 2) * innerWidth, ((1 - c.y) / 2) * innerHeight];
        if (mine(xy[0], xy[1])) return xy;
      }
      return at;
    }, [what.engine, at]);
  };
  const still = async () => {
    await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
    await frames(p);
  };
  // A thing tapped as a player does: the view panned to it first (the steps before, and planning's own framing, may
  // have left it off screen), then a tap where it's seen.
  const showing = async (what) => {
    // (First the game's own answer to what was just done: a card or line sheet whose subject changed frames it, seen a
    // frame on and glided to the frame after (main's keepCardSubjectInView). Frames are seconds apart on a loaded
    // runner, so that glide used to come after this one, the place tapped then off screen (CI: route-ux-more, a tap
    // at x 529 on a 360 px page). Two frames for it to start, then till it's done, as a player's eye waits for it.)
    await frames(p);
    await still();
    const v = await worldAt(what);
    // (Planning, in the map's room above the line sheet: centred, a place could sit under it.)
    await p.evaluate((v) => window.woodrail.director.glideTo(new window.woodrail.controls.target.constructor(v.x, v.y, v.z), 1500, { duration: 0.2, inRoom: !!document.querySelector(".line-sheet:not([hidden])") }), v);
    await still();
  };
  const tapOn = async (what) => {
    // (Every glide while it's tapped, and who asked: said if the tap makes no click.)
    await p.evaluate(() => {
      const d = window.woodrail.director;
      if (d.__tapGlide) return;
      d.__tapGlide = d.glideTo;
      d.glideTo = function (target, distance, opts) {
        (window.__tapGlides ??= []).push({ to: [Math.round(target.x), Math.round(target.z)], d: Math.round(distance), by: (new Error().stack ?? "").split("\n").slice(2, 5).map((l) => l.trim().replace(/\(.*\//, "(")).join(" < ") });
        if (window.__tapGlides.length > 12) window.__tapGlides.shift();
        return d.__tapGlide.call(this, target, distance, opts);
      };
    });
    // (Framed, then looked at: the game can glide once more after `still()` saw it at rest (the line sheet framing the
    // planning again, `frameInRoom`), leaving the place off the page: a tap at 529,82 on a 360-wide page, under load,
    // 2026-12-09. Framed again till it's on the map, as a player would look again.)
    let x = 0;
    let y = 0;
    for (let k = 0; k < 3; k++) {
      await showing(what);
      [x, y] = await onScreen(what);
      const onMap = await p.evaluate(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight && document.elementFromPoint(x, y)?.tagName === "CANVAS", [x, y]);
      if (onMap) break;
      console.log(`(tapOn ${JSON.stringify(what)}: ${Math.round(x)},${Math.round(y)} isn't on the map; framed again)`);
    }
    try {
      await tapped(p, () => p.touchscreen.tap(x, y));
    } catch (e) {
      // (A tap that made no click: what was under it, and what was open, said.)
      const under = await p.evaluate(([x, y, what]) => {
        const el = document.elementFromPoint(x, y);
        const open = [...document.querySelectorAll(".hud .card, .line-sheet, .lines-view, .menu")].filter((c) => !c.hidden && c.getBoundingClientRect().height > 0).map((c) => c.className.split(" ").slice(0, 2).join("."));
        const w = window.woodrail;
        const t = w.controls.target;
        const f = what.engine !== undefined ? w.sim.findCar(what.engine)?.train.world[0] : null;
        return { touches: w.interaction.touches?.size, mode: w.interaction.mode?.kind, eng: f && [Math.round(f.x), Math.round(f.z)], glides: window.__tapGlides, at: [Math.round(x), Math.round(y)], size: [innerWidth, innerHeight], el: el ? `${el.tagName}.${String(el.className).split(" ").join(".")}` : null, open, planning: document.querySelector(".hud")?.classList.contains("planning"), following: w.following, busy: w.director.busy, target: [Math.round(t.x), Math.round(t.z)], distance: Math.round(w.camera.position.distanceTo(t)), bounds: w.director.bounds && [w.director.bounds.x0, w.director.bounds.x1, w.director.bounds.z0, w.director.bounds.z1].map(Math.round) };
      }, [x, y, what]);
      throw new Error(`${e.message.split("\n")[0]} ${JSON.stringify({ what, ...under })}`);
    }
  };
  // (`tag`: run before each look for it, to mark it again: a row the Lines list built again (its line or trains
  // changed: CI, route-share, 2026-12-09) has lost the mark put on the old one.)
  const tapButton = async (sel, tag = async () => {}) => {
    await tag();
    await p.waitForFunction((sel) => { const b = document.querySelector(sel); return !!b && b.offsetParent !== null; }, sel, { timeout: 30000 });
    // (A stop's chip scrolled out of the strip (it shows whole chips from the start of the one in view) is swiped into
    // view first, as a player does.)
    // (So is a row scrolled out of the line sheet's list or the Lines list.)
    await p.evaluate((sel) => { const b = document.querySelector(sel); if (b.closest(".route-stops, .ls-body, .lines-list")) b.scrollIntoView({ block: "nearest", inline: "nearest" }); }, sel);
    await frames(p);
    await p.waitForTimeout(250);
    // (Where it is now: built again meanwhile, marked again and looked for again, a few frames at most.)
    let at = null;
    for (let k = 0; k < 10 && !at; k++) {
      await tag();
      at = await p.evaluate((sel) => { const b = document.querySelector(sel); if (!b || b.offsetParent === null) return null; const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, sel);
      if (!at) await frames(p);
    }
    if (!at) throw new Error(`tapButton: ${sel} gone`);
    const [x, y] = at;
    await tapped(p, () => p.touchscreen.tap(x, y));
  };
  return { worldAt, onScreen, still, showing, tapOn, tapButton };
}

/**
 * Two routes (#4), by the player's path: two trains, each given its own route with real taps (its engine, "Plan a
 * route", its two places on the map, Done). Then a finger rests on the first train and lets go where it stands (a hold
 * picks a train up: the slow tap a phone often makes, or a drag on the train whose card is open). Both keep their own
 * lines, show them on their cards, deliver on them, and keep them after a reload.
 */
async function twoRoutes(ctx, p) {
  await p.keyboard.press("Escape");
  const cdp = await ctx.newCDPSession(p);
  const setup = await p.evaluate(async () => {
    const w = window.woodrail;
    // (Open, flat ground for two runs side by side, anywhere the view can go: window.__openGround.)
    const o = await window.__openGround(window.__runFootprint(1080, [0, 500]));
    const g = o;
    if (!g) throw new Error(`no open ground for the runs ${JSON.stringify(window.__openGroundLast ?? null)}`);
    // Harness shortcut (setup, not what's tested): two runs laid through the editor, as dropping the pieces would, a
    // forest at one end and a sawmill at the other, and a train on each put down in code, as the tray would.
    const types = ["depot-sawmill", "straight-216", "straight-216", "straight-216", "depot-forest"];
    const runs = [0, 500].map((dz) => w.editor().placeRun(types.map((type, i) => ({ type, pose: { x: g.x + i * 216, z: g.z + dz, heading: 0 }, y: 0, flipped: false }))));
    const depot = (id, role) => w.economy.depotAtPiece(id) ?? w.economy.addDepot(role, id);
    const places = runs.map((run) => [depot(run[4], "forest").id, depot(run[0], "sawmill").id]);
    const engines = runs.map((run) => {
      const r = w.sim.addTrain(["engine", "timber"], { pieceId: run[2], pathIndex: 0, s: 150, reversed: false });
      if (r.kind !== "placed") throw new Error("no room for a train");
      const e = w.sim.getTrain(r.trainId).cars[0].id;
      w.sim.setLever(e, 1);
      return e;
    });
    // Harness shortcut: the game's own sim and economy ticks (as `Game.frame` runs them), run ahead of SwiftShader's
    // few frames a second; the forests kept stocked (their logs aren't what's tested). Counts goods unloaded at each
    // run's sawmill (only that run's train can reach it).
    const { PILE_CAP } = await import("/src/economy/constants.ts");
    const { CARGO } = await import("/src/economy/cargo.ts");
    window.__run2 = (secs, mills) => {
      const goods = mills.map(() => 0);
      for (let i = 0; i < secs * 120; i++) {
        if (i % 120 === 0) for (const d of w.economy.allDepots()) if (d.role === "forest") d.piles[CARGO.log.index] = PILE_CAP;
        w.sim.tick();
        w.economy.tick();
        for (const ev of w.economy.drainEvents()) if (ev.kind === "unloaded") mills.forEach((m, k) => { if (ev.depotId === m) goods[k]++; });
      }
      w.invalidate();
      return goods;
    };
    return { engines, places };
  });
  const { onScreen, showing, tapOn, tapButton } = mapHelpers(p);
  const lineText = () => p.evaluate(() => document.querySelector(".engine-extra .route-line-text")?.textContent ?? null);
  // Each train's route, as a player plans it: its engine tapped, Plan a route, its forest then its sawmill, Done.
  const planned = [];
  for (const [k, e] of setup.engines.entries()) {
    await tapOn({ engine: e });
    const open = await p.evaluate(() => window.woodrail.interaction.openEngineCarId);
    await tapButton(".engine-extra .route-plan");
    for (const d of setup.places[k]) await tapOn({ depot: d });
    await tapButton(".line-sheet .route-plan.on");
    planned.push({ open, line: await lineText(), stops: await p.evaluate((e) => window.woodrail.economy.routeOf(e)?.stops.map((s) => s.depotId) ?? null, e) });
    await p.keyboard.press("Escape");
  }
  const ownStops = (k) => JSON.stringify(planned[k].stops) === JSON.stringify(setup.places[k]);
  check("routes: each train's route planned by taps on its card and the map", planned.every((x, k) => x.open === setup.engines[k] && ownStops(k)) && planned[0].line !== planned[1].line, JSON.stringify(planned));
  // A finger rests on the first train (a pickup's hold), moves it a little along its track, and lets go there: the
  // train moved, as a player does to make room or tidy up (or, on a slow tap, by accident).
  await showing({ engine: setup.engines[0] });
  const [hx, hy] = await onScreen({ engine: setup.engines[0] });
  // (Along its track: toward its sawmill, at the run's far end from where it's heading.)
  const [ax, ay] = await onScreen({ depot: setup.places[0][1] });
  const toward = Math.hypot(ax - hx, ay - hy) || 1;
  const ts = Date.now() / 1000;
  // (What the finger came down on, for a failure's message.)
  const pressed = { under: await p.evaluate(([x, y]) => window.woodrail.interaction.pick(x, y, true)?.kind ?? null, [hx, hy]) };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", timestamp: ts, touchPoints: [{ x: hx, y: hy, id: 1 }] });
  // (Past the hold's time by the page's clock, and its frame: then the moves lift it.)
  await p.waitForFunction(() => window.woodrail.interaction.mode.hold?.armed === true, null, { timeout: 10000 }).catch(() => {});
  Object.assign(pressed, await p.evaluate(() => { const m = window.woodrail.interaction.mode; return { mode: m.kind, press: m.press?.kind ?? null, armed: m.hold?.armed ?? null }; }));
  // (40 px, in 12 moves; each stamped after the last, the finger's lift too.)
  let last = ts;
  for (let k = 1; k <= 12; k++) {
    const f = ((k / 12) * 40) / toward;
    last = Math.max(Date.now() / 1000, ts + 0.52 + k * 0.016, last + 0.016);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", timestamp: last, touchPoints: [{ x: hx + (ax - hx) * f, y: hy + (ay - hy) * f, id: 1 }] });
  }
  // (Read once the moves have caught up: on a loaded machine a frame can take most of a second.)
  await p.waitForFunction(() => window.woodrail.interaction.mode.kind === "drag-train", null, { timeout: 10000 }).catch(() => {});
  const lifted = await p.evaluate(() => window.woodrail.interaction.mode.kind);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", timestamp: Math.max(Date.now() / 1000, last + 0.016), touchPoints: [] });
  await frames(p);
  await p.waitForFunction(() => window.woodrail.interaction.mode.kind === "idle", null, { timeout: 10000 }).catch(() => {});
  const moved = await p.evaluate((e) => !!window.woodrail.sim.findCar(e), setup.engines[0]);
  const lines = () => p.evaluate((E) => E.map((e) => { const w = window.woodrail; const id = w.economy.lineIdOf.get(e); return { line: id === undefined ? null : w.economy.lines.get(id)?.name ?? null, stops: w.economy.routeOf(e)?.stops.map((s) => s.depotId) ?? null }; }), setup.engines);
  const afterHold = await lines();
  check("routes: a train picked up and moved keeps its route, and the other keeps its own (#4)", lifted === "drag-train" && moved && afterHold.every((x, k) => JSON.stringify(x.stops) === JSON.stringify(setup.places[k])) && afterHold[0].line === planned[0].line && afterHold[1].line === planned[1].line, JSON.stringify({ lifted, moved, afterHold, pressed }));
  // Each card shows its own line: the card a tap on each engine opens is that engine's (not left closed, its line read
  // from the last card's hidden row), and its line is the one planned for it.
  const cards = [];
  for (const e of setup.engines) {
    await tapOn({ engine: e });
    await frames(p);
    cards.push({ open: await p.evaluate(() => window.woodrail.interaction.openEngineCarId), line: await lineText() });
    await p.keyboard.press("Escape");
  }
  check("routes: each train's card shows its own line", cards.every((c, k) => c.open === setup.engines[k] && c.line === planned[k].line), JSON.stringify({ cards, engines: setup.engines }));
  // The payoff: each train runs its own route, logs from its forest to its sawmill.
  const goods = await p.evaluate((mills) => window.__run2(90, mills), setup.places.map((pl) => pl[1]));
  check("routes: both trains deliver on their own routes (goods at each one's sawmill in 90 s)", goods.every((n) => n >= 2), JSON.stringify(goods));
  // A reload: both lines back, each on its own train (found by where it stands: car ids change on load).
  const where = await p.evaluate((E) => E.map((e) => { const t = window.woodrail.sim.findCar(e).train; return { x: t.world[0].x, z: t.world[0].z }; }), setup.engines);
  await p.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await p.waitForTimeout(1500);
  await p.reload();
  await p.waitForFunction(() => !!window.woodrail && document.querySelector(".title-card.mode-sandbox .title-buttons .primary") !== null, null, { timeout: 180000 });
  await p.evaluate(() => document.querySelector(".title-card.mode-sandbox .title-buttons .primary").click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
  await p.waitForFunction(() => document.querySelector(".tray .scroller .tray-group") !== null, null, { timeout: 60000 });
  const reloaded = await p.evaluate((where) => {
    const w = window.woodrail;
    return where.map((at) => {
      let best = null;
      for (const id of w.sim.trainIds()) {
        const t = w.sim.getTrain(id);
        const d = Math.hypot(t.world[0].x - at.x, t.world[0].z - at.z);
        if (d < 400 && (!best || d < best.d)) best = { d, e: t.cars.find((c) => c.kind === "engine")?.id };
      }
      const id = best ? w.economy.lineIdOf.get(best.e) : undefined;
      const line = id === undefined ? null : w.economy.lines.get(id);
      return { line: line?.name ?? null, places: line ? line.stops.map((s) => w.economy.depot(s.depotId)?.pieceId) : null };
    });
  }, where);
  check("routes: after a reload each train still runs its own line", reloaded[0].line === planned[0].line && reloaded[1].line === planned[1].line && JSON.stringify(reloaded[0].places) !== JSON.stringify(reloaded[1].places) && reloaded.every((r) => r.places?.length === 2), JSON.stringify(reloaded));
  await p.keyboard.press("Escape");
}

/**
 * A lever tap sets the points' default (routing spec §3.4: the way routes put them back to), and it's kept through a
 * save and reload. By the player's path: points laid, a tap on their lever, then they're thrown by something that isn't
 * the player (as a route will from routing step 4), the game saved as it is on leaving the page, and reloaded. The
 * default must be the tap's, not how the points lie at the save.
 */
async function leverDefault(ctx, p) {
  const cdp = await ctx.newCDPSession(p);
  const touch = (type, x, y, timestamp) => cdp.send("Input.dispatchTouchEvent", { type, ...(timestamp ? { timestamp } : {}), touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
  const settled = () => p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  await p.keyboard.press("Escape");
  // Points on open, flat ground (clear of what the checks before put down), framed close: found outward from the view's
  // target. (Flat for 500 mm round: a hill's square beside them would bury their lever in its block, unseen and not
  // to be tapped, as a player would see. The full run once found such a spot, from where the steps before left the view.)
  const id = await p.evaluate(async () => {
    const w = window.woodrail;
    const { poseForCentre } = await import("/src/editor/editor.ts");
    const t = w.controls.target;
    const bounds = w.director.bounds;
    const grid = w.landscape.grid;
    const ground = (x, z) => { const i = grid.cellAtWorld(x, z); return i === -1 ? 0 : grid.groundY(i); };
    const flat = (x, z) => { for (let dx = -500; dx <= 500; dx += 100) for (let dz = -500; dz <= 500; dz += 100) if (ground(x + dx, z + dz) !== 0) return false; return true; };
    const clear = (x, z) =>
      x > bounds.x0 + 500 && x < bounds.x1 - 500 && z > bounds.z0 + 500 && z < bounds.z1 - 500 && flat(x, z) &&
      [...w.layout.pieceIds()].every((i) => { const q = w.layout.getPiece(i).pose; return Math.hypot(q.x - x, q.z - z) > 700; }) &&
      [...w.props.all()].every((q) => Math.hypot(q.x - x, q.z - z) > 400);
    for (let d = 0; d <= 8000; d += 216) {
      const n = d === 0 ? 1 : Math.max(8, Math.round((2 * Math.PI * d) / 216));
      for (let a = 0; a < n; a++) {
        const x = Math.round(t.x + d * Math.cos((a * 2 * Math.PI) / n));
        const z = Math.round(t.z + d * Math.sin((a * 2 * Math.PI) / n));
        if (!clear(x, z)) continue;
        const placed = w.editor().place("switch", poseForCentre("switch", false, x, z, 0), 0, false);
        const pid = typeof placed === "number" ? placed : (placed?.id ?? -1);
        if (pid >= 0) {
          window.__defaultAt = [x, z];
          return pid;
        }
      }
    }
    return -1;
  });
  if (id < 0) {
    check("defaults: points go down for the lever-default check", false);
    return;
  }
  /**
   * Framed on the points, the view still, the lever on screen, nothing in hand, and the lever what a tap there picks (as
   * a player taps what they see): where its lever is on screen (null: not yet). Seen but not to be picked (a hill
   * between, from this side), the view turns a quarter round, as a player would turn it.
   */
  const frame = (turn) =>
    p.evaluate(async ([id, turn]) => {
      const w = window.woodrail;
      const { frameDistance } = await import("/src/game/camera-director.ts");
      const [x, z] = window.__defaultAt;
      const lever = w.trackView.group.children.find((c) => c.userData.kind === "switch-lever" && c.userData.pieceId === id);
      if (lever) {
        lever.updateMatrixWorld(true);
        const v = new w.camera.position.constructor(0, 14, 0).applyMatrix4(lever.matrixWorld).project(w.camera);
        // (On the canvas as the game reads a tap: from its own box.)
        const r = w.canvas.getBoundingClientRect();
        const at = [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
        const framed = Math.hypot(w.controls.target.x - x, w.controls.target.z - z) < 60 && Math.abs(v.x) < 0.8 && Math.abs(v.y) < 0.8 && !w.director.busy && w.interaction.mode.kind === "idle";
        const picked = framed ? w.interaction.pick(at[0], at[1], true) : null;
        if (picked?.kind === "lever" && picked.pieceId === id) return at;
        window.__defaultWhy = { lever: true, framed, picked: picked?.kind ?? null, hidden: w.trackView.leverPosts().filter((q) => q.pieceId === id).every((q) => w.interaction.picker.hiddenFromEye({ x: q.x, y: q.y + q.height / 2, z: q.z })) };
      } else window.__defaultWhy = { lever: false };
      const theta = turn ? new w.camera.position.constructor().subVectors(w.camera.position, w.controls.target) : null;
      w.director.glideTo(w.controls.target.clone().set(x, 0, z), frameDistance(200, w.camera.fov, w.camera.aspect), { duration: 0.3, ...(theta ? { theta: Math.atan2(theta.x, theta.z) + Math.PI / 2 } : {}) });
      Object.assign(window.__defaultWhy, { off: Math.round(Math.hypot(w.controls.target.x - x, w.controls.target.z - z)), mode: w.interaction.mode.kind });
      return null;
    }, [id, turn]);
  let at = null;
  // (Escape first: pressed after, it would cut the glide short.)
  for (let tries = 0; tries < 6 && !at; tries++) {
    await p.keyboard.press("Escape");
    // (Turned only once framed on the points: a hill between, from this side.)
    at = await frame(tries > 0 && (await p.evaluate(() => window.__defaultWhy.framed === true)));
    if (at) break;
    await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
    await settled();
  }
  const state = () => p.evaluate((id) => ({ way: window.woodrail.layout.switchState(id), def: window.woodrail.economy.router.defaultOf(id), pinned: window.woodrail.layout.isPinned(id) }), id);
  const s0 = await state();
  check("defaults: points as laid default to the way they're laid", s0.def === s0.way, JSON.stringify(s0));
  if (!at) {
    check("defaults: the lever is framed on screen for a tap", false, JSON.stringify(await p.evaluate(() => window.__defaultWhy)));
    return;
  }
  // A tap on the lever (its touches stamped 50 ms apart: a tap, never a pin's hold). What's under the finger, and what
  // was said, for a failure's message.
  const under = await p.evaluate(([[x, y], id]) => {
    const w = window.woodrail;
    return { pick: w.interaction.pick(x, y, true)?.kind ?? null, mode: w.interaction.mode.kind, hidden: w.trackView.leverPosts().filter((q) => q.pieceId === id).every((q) => w.interaction.picker.hiddenFromEye({ x: q.x, y: q.y + q.height / 2, z: q.z })) };
  }, [at, id]);
  await p.evaluate(() => {
    window.__defaultSaid = [];
    const h = window.woodrail.hud;
    const toast = h.toast.bind(h);
    h.toast = (m, ...a) => (window.__defaultSaid.push(m), toast(m, ...a));
  });
  const tap = async () => {
    const t = Date.now() / 1000;
    await touch("touchStart", at[0], at[1], t);
    await touch("touchEnd", 0, 0, t + 0.05);
    await settled();
  };
  await tap();
  let s1 = await state();
  // (Once, late in the full run under load, a tap here didn't throw: then a second real tap, the first one's result in
  // the message. A pin a late lift left (a hold, as a slow phone reads one) is taken off first: setup, not what's tested.)
  let missed = null;
  if (s1.way === s0.way) {
    missed = { ...s1, said: await p.evaluate(() => window.__defaultSaid.slice()) };
    await p.evaluate((id) => window.woodrail.layout.setPinned(id, false), id);
    await tap();
    s1 = await state();
  }
  const said = await p.evaluate(() => window.__defaultSaid);
  const tapped = s1.way !== s0.way;
  check("defaults: a tap on the lever throws the points, and that's their default", tapped && s1.def === s1.way, `${JSON.stringify(s0)} → ${JSON.stringify(s1)}; under the finger ${JSON.stringify(under)} at ${at.map(Math.round)}; said ${JSON.stringify(said)}${missed ? `; first tap missed: ${JSON.stringify(missed)}` : ""}`);
  if (!tapped) return;
  // Harness shortcut (not what's tested): the points thrown as a route will throw them (routing step 4), not by the player.
  await p.evaluate((id) => { window.woodrail.sim.toggleSwitch(id); window.woodrail.invalidate(); }, id);
  const s2 = await state();
  check("defaults: points thrown by something else keep the player's default", s2.way !== s1.way && s2.def === s1.way, JSON.stringify(s2));
  // Saved as on leaving the page, then reloaded (piece ids are kept by a save; car ids aren't, and none is used).
  await p.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await p.waitForTimeout(1500);
  await p.reload();
  await p.waitForFunction(() => !!window.woodrail && document.querySelector(".title-card.mode-sandbox .title-buttons .primary") !== null, null, { timeout: 180000 });
  await p.evaluate(() => document.querySelector(".title-card.mode-sandbox .title-buttons .primary").click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
  await p.waitForFunction(() => document.querySelector(".tray .scroller .tray-group") !== null, null, { timeout: 60000 });
  // (And loaded and settled, as a page `openMode` opens is, before the groups after this one use the page: its tray came
  // before the loading screen went, and on CI turntable-taps' first tap, next, landed on that screen, the deck not turned.)
  await p.waitForFunction(() => !!document.querySelector("#loading.done"), null, { timeout: 180000 }).catch(() => {});
  await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  await frames(p);
  const s3 = await p.evaluate((id) => ({ there: !!window.woodrail.layout.getPiece(id), way: window.woodrail.layout.switchState(id), def: window.woodrail.economy.router.defaultOf(id) }), id);
  // (Since routing step 4, points off their default that no train holds go back to it at routing's first look after a
  // load: lying as saved, or already back to the tap's way.)
  check("defaults: after a reload the points lie as saved (or are back to their default), and their default is still the lever tap's", s3.there && (s3.way === s2.way || s3.way === s1.way) && s3.def === s1.way, JSON.stringify(s3));
  await p.keyboard.press("Escape");
}

/**
 * Routes set points and put them back (#5, routing step 4), by the player's path: a run from a forest through points
 * to a sawmill, the points' lever thrown by hand for their curve (an open end: the hand-set way), then a train given
 * the route Forest, Sawmill with real taps. On its way to the sawmill its route throws the points to their straight
 * road just before it, it runs over them, and once its last car is off them the lever swings back to the curve the
 * player set, with its soft click. Its logs reach the sawmill.
 */
async function routeRestore(ctx, p) {
  await p.keyboard.press("Escape");
  const setup = await p.evaluate(async () => {
    const w = window.woodrail;
    // (Open, flat ground for the run, anywhere the view can go: window.__openGround.)
    const o = await window.__openGround(window.__runFootprint(1656, [0, 400]));
    const g = o;
    if (!g) throw new Error(`no open ground for the run ${JSON.stringify(window.__openGroundLast ?? null)}`);
    // Harness shortcut (setup, not what's tested): the run laid through the editor, as dropping the pieces would:
    // forest, three straights, points (their straight road on to the sawmill, their curve left open), two straights,
    // sawmill; a train put down in code on the first straights, as the tray would.
    const types = [["depot-forest", 216], ["straight-216", 216], ["straight-216", 216], ["straight-216", 216], ["switch", 144], ["straight-216", 216], ["straight-216", 216], ["depot-sawmill", 216]];
    let x = g.x;
    const run = w.editor().placeRun(types.map(([type, len]) => ({ type, pose: { x: (x += len) - len, z: g.z, heading: 0 }, y: 0, flipped: false })));
    const points = run[4];
    window.__restoreRun = run[0];
    if (w.layout.joinedConnector(points * 8 + 1) === -1 || w.layout.joinedConnector(points * 8) === -1) throw new Error("the points didn't join");
    const depot = (id, role) => w.economy.depotAtPiece(id) ?? w.economy.addDepot(role, id);
    const places = [depot(run[0], "forest").id, depot(run[7], "sawmill").id];
    const r = w.sim.addTrain(["engine", "timber"], { pieceId: run[2], pathIndex: 0, s: 150, reversed: true });
    if (r.kind !== "placed") throw new Error("no room for a train");
    const engine = w.sim.getTrain(r.trainId).cars[0].id;
    // (Lever off while the route's planned: it starts once it has one.)
    w.sim.setLever(engine, 0);
    w.invalidate();
    return { engine, places, points, run };
  });
  // Harness shortcut (setup): the points' lever thrown for the curve as a tap does (the game's own lever path: the
  // router's gate, the swing and the clunk); a tap on a lever by touch is `defaults`' check. That's their default now.
  const handSet = await p.evaluate((id) => {
    const w = window.woodrail;
    w.interaction.throwLever(id);
    return { way: w.layout.switchState(id), def: w.economy.router.defaultOf(id) };
  }, setup.points);
  check("restore: the points' lever thrown by hand for their curve, their default", handSet.way === 1 && handSet.def === 1, JSON.stringify(handSet));
  // The route, as a player plans it: the engine tapped, Plan a route, the forest then the sawmill, Done; then Go.
  const { tapOn, tapButton, showing, onScreen } = mapHelpers(p);
  // (Which tap a timeout came in, for its message.)
  let stage = "the engine";
  try {
    // (Once in the full run a tap on the engine brought no click, the view still and nothing else under it: then a
    // second tap, the first one's miss in the message if that fails too.)
    await tapOn({ engine: setup.engine }).catch(async () => {
      stage = "the engine, a second time";
      await tapOn({ engine: setup.engine });
    });
    stage = "Plan a route";
    await tapButton(".engine-extra .route-plan");
    for (const d of setup.places) {
      stage = `place ${d}`;
      await tapOn({ depot: d });
    }
    stage = "Done";
    await tapButton(".line-sheet .route-plan.on");
  } catch (e) {
    const at = await onScreen({ engine: setup.engine });
    const why = await p.evaluate((at) => ({ at: at.map(Math.round), pick: window.woodrail.interaction.pick(at[0], at[1], true)?.kind ?? null, mode: window.woodrail.interaction.mode.kind, card: window.woodrail.interaction.openEngineCarId, busy: window.woodrail.director.busy, target: [Math.round(window.woodrail.controls.target.x), Math.round(window.woodrail.controls.target.z)], run: (({ x, z }) => [Math.round(x), Math.round(z)])(window.woodrail.layout.getPiece(window.__restoreRun).pose), bounds: window.woodrail.director.bounds }), at);
    throw new Error(`restore: tapping ${stage}: ${String(e?.message ?? e).split("\n")[0]} ${JSON.stringify(why)}`);
  }
  const stops = await p.evaluate((e) => window.woodrail.economy.routeOf(e)?.stops.map((s) => s.depotId) ?? null, setup.engine);
  check("restore: the train's route planned by taps (Forest, Sawmill)", JSON.stringify(stops) === JSON.stringify(setup.places), JSON.stringify(stops));
  await p.keyboard.press("Escape");
  // The points in view (their lever's swing and click are shown only there), the view still.
  await p.evaluate((id) => {
    const w = window.woodrail;
    const q = w.layout.getPiece(id).pose;
    w.director.glideTo(new w.controls.target.constructor(q.x + 72, 0, q.z), 1500, { duration: 0.2 });
  }, setup.points);
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
  await frames(p);
  // Harness shortcut: the game's own sim and economy ticks (as `Game.frame` runs them), run ahead of SwiftShader's few
  // frames a second, the forest kept stocked (its logs aren't what's tested). Each move of the points: their way, whether
  // a car is on them, where on the run the train's axles are; each soft click (the routed throw's sound) and lever
  // swing noted.
  const seen = await p.evaluate(async ({ id, engine, places, run }) => {
    const w = window.woodrail;
    const { PILE_CAP } = await import("/src/economy/constants.ts");
    const { CARGO } = await import("/src/economy/cargo.ts");
    const clicks = [];
    const click = w.audio.softSwitchClunk.bind(w.audio);
    w.audio.softSwitchClunk = (...a) => (clicks.push(w.sim.ticks), click(...a));
    // (A lever told to swing over: `Game.switchesChanged`'s `swing` says so for these points.)
    const swings = [];
    const changed = w.switchesChanged.bind(w);
    w.switchesChanged = (swing) => (swing?.(id) && swings.push(w.sim.ticks), changed(swing));
    w.sim.setLever(engine, 1);
    const log = [];
    let goods = 0;
    let under = 0;
    let last = w.layout.switchState(id);
    for (let i = 0; i < 90 * 120; i++) {
      if (i % 120 === 0) for (const d of w.economy.allDepots()) if (d.role === "forest") d.piles[CARGO.log.index] = PILE_CAP;
      w.sim.tick();
      w.economy.tick();
      for (const ev of w.economy.drainEvents()) if (ev.kind === "unloaded" && ev.depotId === places[1]) goods++;
      const way = w.layout.switchState(id);
      const held = w.sim.pointsHeld(id);
      const t = w.sim.findCar(engine).train;
      if (way !== last) {
        // (Thrown with a car on them: the train would split.)
        if (held) under++;
        log.push({ tick: w.sim.ticks, way, onIt: held, at: t.bogies.map((b) => run.indexOf(b.pieceId)) });
        last = way;
      }
      if (held && log.length > 0 && !log[log.length - 1].crossed) log[log.length - 1].crossed = w.sim.ticks;
    }
    w.audio.softSwitchClunk = click;
    w.switchesChanged = changed;
    w.invalidate();
    return { log, goods, under, clicks, swings, way: w.layout.switchState(id), def: w.economy.router.defaultOf(id), locked: w.economy.router.locked(id) };
  }, { ...setup, id: setup.points });
  const [set, back] = seen.log;
  // Set for the train: to their straight road, with no car on them, before it came onto them (its front short of them).
  check("restore: the route throws the points for the train before it reaches them", !!set && set.way === 0 && !set.onIt && set.at.every((k) => k < 4) && !!set.crossed, JSON.stringify(seen.log));
  // Back once the train's off them: to the curve the player set, with the lever's swing and its soft click both times.
  const clicked = (t) => seen.clicks.includes(t) && seen.swings.includes(t);
  check(
    "restore: once the train is by, the lever swings back to the hand-set way, with its click",
    !!back && back.way === 1 && !back.onIt && back.tick > set.crossed && clicked(set.tick) && clicked(back.tick) && seen.under === 0,
    JSON.stringify({ log: seen.log, clicks: seen.clicks, swings: seen.swings, under: seen.under }),
  );
  check("restore: the train delivers (logs at the sawmill in 90 s), and the points end as the player set them", seen.goods >= 2 && (seen.locked || seen.way === seen.def) && seen.def === 1, JSON.stringify({ goods: seen.goods, way: seen.way, def: seen.def, locked: seen.locked, moves: seen.log.length }));
  // Nothing drawn once all is still: the train stopped, the frames stop (a restore is a swing, not a per-frame cost). (A
  // train stopped lets go the points it held ahead, and they go back: one redraw, so that's waited for first.)
  await p.evaluate((e) => window.woodrail.sim.setLever(e, 0), setup.engine);
  await showing({ engine: setup.engine });
  await p.waitForFunction((id) => !window.woodrail.economy.router.locked(id), setup.points, { timeout: 30000 }).catch(() => {});
  await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  await p.waitForTimeout(1000);
  await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  const was = await p.evaluate(() => {
    const w = window.woodrail;
    const r = w.economy.router;
    window.__idleSwitch = [];
    const on = r.onSwitch;
    r.onSwitch = (id) => (window.__idleSwitch.push(id), on?.(id));
    window.__idleOn = on;
    return { f: w.framesDrawn, granted: r.granted, restored: r.restored };
  });
  await p.waitForTimeout(3000);
  const now = await p.evaluate(() => {
    const w = window.woodrail;
    const r = w.economy.router;
    r.onSwitch = window.__idleOn;
    return { f: w.framesDrawn, granted: r.granted, restored: r.restored, switched: window.__idleSwitch, moving: [...w.sim.trainIds()].map((i) => w.sim.getTrain(i).speed).filter((v) => v > 0).length, ticks: w.sim.ticks };
  });
  check("restore: once the train has stopped, routing moves nothing (no points set or put back)", now.switched.length === 0 && now.granted === was.granted && now.restored === was.restored, JSON.stringify({ was, now }));
  // (In the full run other checks' trains are still running: frames are drawn for them, so 0 frames is asked only when
  // no train moves; the check above shows routing did nothing either way.)
  check("restore: no frames drawn once settled (with no train moving)", now.moving > 0 || now.f === was.f, JSON.stringify({ was, now }));
  await p.keyboard.press("Escape");
}

/**
 * Routing step 6 (#7, forward costs), by the player's path: a line from a forest (buffers behind it) past a sawmill to
 * points: their straight road on to a wye whose two corners a loop of track joins (a way round), their curve a short
 * dead-end spur. The route planned with real taps (its engine, Plan a route, the forest then the sawmill, Done). From the
 * sawmill the train must turn to go back: it goes round the wye's loop, engine first, never into the spur, and turns
 * only at the forest's buffers (the end of the line, by the flip). The way drawn from its front goes round too. By
 * piece counts (step 5) it took the spur and reversed there.
 */
async function forwardRoute(ctx, p) {
  await p.keyboard.press("Escape");
  const setup = await p.evaluate(async () => {
    const w = window.woodrail;
    // Harness shortcut (setup, not what's tested): the layout of the routing harness's `wyeOverSpur` (laid there at
    // the origin), moved to open, flat ground and put down through the editor as dropping its pieces would.
    const { Layout } = await import("/src/track/index.ts");
    const S = await import("/src/routing/scenarios.ts");
    const scratch = new Layout();
    const built = S.wyeOverSpur.build(scratch);
    const ids = [...scratch.pieceIds()];
    const local = ids.map((i) => scratch.getPiece(i).pose);
    const g = await window.__openGround(local.map((q) => [q.x, q.z]), { pieceGap: 500 });
    if (!g) throw new Error(`no open ground for the run ${JSON.stringify(window.__openGroundLast ?? null)}`);
    const t = built.trains[0];
    // (The harness's stops are all forest depots' pieces, plain track to it: the second is a sawmill's here.)
    const placed = w.editor().placeRun(ids.map((i) => {
      const q = scratch.getPiece(i);
      return { type: i === t.stops[1] ? "depot-sawmill" : q.type, pose: { x: q.pose.x + g.x, z: q.pose.z + g.z, heading: q.pose.heading }, y: 0, flipped: q.flipped };
    }));
    const at = (i) => placed[ids.indexOf(i)];
    const [forest, sawmill] = [at(t.stops[0]), at(t.stops[1])];
    const spur = built.watch.map(at);
    const wye = placed.find((i) => w.layout.getPiece(i).type === "wye");
    if (w.layout.joinedConnector(wye * 8 + 2) === -1 || w.layout.joinedConnector(wye * 8) === -1) throw new Error("the wye's loop didn't join");
    const depot = (id, role) => w.economy.depotAtPiece(id) ?? w.economy.addDepot(role, id);
    const places = [depot(forest, "forest").id, depot(sawmill, "sawmill").id];
    // A train put down in code (as the tray would) between the forest and the sawmill, heading for the sawmill.
    const r = w.sim.addTrain(["engine", "timber"], { pieceId: at(t.pieceId), pathIndex: 0, s: 150, reversed: false });
    if (r.kind !== "placed") throw new Error("no room for a train");
    const engine = w.sim.getTrain(r.trainId).cars[0].id;
    // (Lever off while the route's planned: it starts once it has one.)
    w.sim.setLever(engine, 0);
    w.invalidate();
    return { engine, places, forest, sawmill, spur, wye, run: placed, roles: places.map((d) => w.economy.depot(d).role) };
  });
  const { tapOn, tapButton } = mapHelpers(p);
  await tapOn({ engine: setup.engine });
  await tapButton(".engine-extra .route-plan");
  for (const d of setup.places) await tapOn({ depot: d });
  await tapButton(".line-sheet .route-plan.on");
  const stops = await p.evaluate((e) => window.woodrail.economy.routeOf(e)?.stops.map((s) => s.depotId) ?? null, setup.engine);
  check("forward: the train's route planned by taps (Forest, Sawmill)", JSON.stringify(stops) === JSON.stringify(setup.places), JSON.stringify(stops));
  await p.keyboard.press("Escape");
  // Harness shortcut: the game's own sim and economy ticks (as `Game.frame` runs them), run ahead of SwiftShader's few
  // frames a second, the forest kept stocked (its logs aren't what's tested). Each arrival at a stop (whether the engine
  // leads), each turn (where), the spur and the wye's loop entered, and the way drawn from the train's front as it
  // leaves the sawmill.
  const seen = await p.evaluate(async (o) => {
    const w = window.woodrail;
    const { PILE_CAP } = await import("/src/economy/constants.ts");
    const { CARGO } = await import("/src/economy/cargo.ts");
    const { legFromCursor } = await import("/src/game/route-path.ts");
    const loop = new Set(o.run.filter((i) => w.layout.getPiece(i).type === "curve-large" && !o.spur.includes(i)));
    // (The buffers behind the forest: the end of the line. Connector refs are piece × 8 + connector.)
    const forestBuffer = Math.floor(w.layout.joinedConnector(o.forest * 8) / 8);
    w.sim.setLever(o.engine, 1);
    const arrivals = [];
    const turns = [];
    let goods = 0;
    let loaded = 0;
    let onSpur = 0;
    let round = 0;
    let drawn = null;
    let lastTurn = null;
    let at = null;
    for (let i = 0; i < 240 * 120; i++) {
      if (i % 120 === 0) for (const d of w.economy.allDepots()) if (d.role === "forest") d.piles[CARGO.log.index] = PILE_CAP;
      w.sim.tick();
      w.economy.tick();
      for (const ev of w.economy.drainEvents()) {
        if (ev.kind === "unloaded" && ev.depotId === o.places[1]) goods++;
        if (ev.kind === "loaded") loaded++;
      }
      const t = w.sim.findCar(o.engine).train;
      const on = t.bogies.map((b) => b.pieceId);
      if (on.some((id) => o.spur.includes(id))) onSpur++;
      if (on.some((id) => loop.has(id))) round++;
      if (t.lastTurn && t.lastTurn.tick !== lastTurn) {
        lastTurn = t.lastTurn.tick;
        turns.push(t.lastTurn.pieceId === o.forest || t.lastTurn.pieceId === forestBuffer ? "forest" : t.lastTurn.pieceId);
      }
      const stop = on.includes(o.forest) ? "forest" : on.includes(o.sawmill) ? "sawmill" : null;
      if (stop && stop !== at) {
        let net = 0;
        for (const c of t.cars) if (c.kind === "engine") net += c.lever * c.facing;
        arrivals.push({ stop, engineFirst: t.cars[net >= 0 ? 0 : t.cars.length - 1].kind === "engine" });
      }
      // (Off the sawmill again, heading on: the way drawn from its front, once.)
      if (!stop && at === "sawmill" && !drawn) {
        const leg = legFromCursor(w.layout, t.bogies[0], o.forest) ?? [];
        drawn = { spur: leg.filter((r) => o.spur.includes(r.pieceId)).length, round: leg.filter((r) => loop.has(r.pieceId)).length, wye: leg.filter((r) => r.pieceId === o.wye).length };
      }
      at = stop;
    }
    w.invalidate();
    return { arrivals, turns, goods, loaded, onSpur, round, drawn };
  }, { ...setup });
  check("forward: the train delivers (logs at the sawmill in 4 min)", seen.goods >= 2, JSON.stringify({ goods: seen.goods, loaded: seen.loaded, arrivals: seen.arrivals.length, roles: setup.roles }));
  check("forward: round the wye's loop, never into the dead-end spur", seen.round > 0 && seen.onSpur === 0, JSON.stringify({ round: seen.round, onSpur: seen.onSpur }));
  check("forward: turns only at the end of the line (the forest's buffers)", seen.turns.length > 0 && seen.turns.every((t) => t === "forest"), JSON.stringify(seen.turns));
  check("forward: engine first at every stop", seen.arrivals.length >= 3 && seen.arrivals.every((a) => a.engineFirst), JSON.stringify(seen.arrivals));
  check("forward: the way drawn from the sawmill goes round the wye, not into the spur", !!seen.drawn && seen.drawn.spur === 0 && seen.drawn.round > 0 && seen.drawn.wye > 0, JSON.stringify(seen.drawn));
  // The line drawn on the map with its card open (the user, 2026-10-31: "why is it not using the loop?"): the leg
  // from the sawmill runs on round the wye's loop, as the train does, not straight back to the forest (as it was drawn
  // when each leg left its stop by the shorter end).
  await tapOn({ engine: setup.engine });
  await p.waitForTimeout(500);
  const line = await p.evaluate((o) => {
    const w = window.woodrail;
    const loop = new Set(o.run.filter((i) => w.layout.getPiece(i).type === "curve-large" && !o.spur.includes(i)));
    const legs = w.routeShown().filter((r) => !r.dotted && r.runs.length > 0);
    const fromMill = legs.filter((r) => r.runs[0].pieceId === o.sawmill && r.runs[r.runs.length - 1].pieceId === o.forest);
    return { legs: legs.length, fromMill: fromMill.map((r) => ({ round: r.runs.filter((x) => loop.has(x.pieceId)).length, spur: r.runs.filter((x) => o.spur.includes(x.pieceId)).length })) };
  }, { ...setup });
  check("forward: the line drawn on the map goes from the sawmill round the wye's loop, as the train does", line.fromMill.length > 0 && line.fromMill.every((l) => l.round > 0 && l.spur === 0), JSON.stringify(line));
  await p.keyboard.press("Escape");
}

/**
 * Via points (the user, 2026-10-31: "I wanted the quarry train to mainly stay on the top"), by the player's path: the
 * routing harness's two ways between a forest and a sawmill (a loop's roads: the bottom straight and shorter, the top
 * round by curves). A train's route planned by taps: its engine, Plan a route, the forest, the top road's track (a via
 * point), the sawmill, the top road again (for the way back), Done. The card shows two "via" chips, the map a via disc
 * and a line by the top road; the train runs the top road every lap, never the bottom, and delivers.
 */
async function viaRoute(ctx, p) {
  await p.keyboard.press("Escape");
  const setup = await p.evaluate(async () => {
    const w = window.woodrail;
    // Harness shortcut (setup, not what's tested): the harness's `twoWays` layout, moved to open, flat ground and put
    // down through the editor as dropping its pieces would.
    const { Layout } = await import("/src/track/index.ts");
    const S = await import("/src/routing/scenarios.ts");
    const scratch = new Layout();
    const { scenario } = S.twoWays(false, true);
    const built = scenario.build(scratch);
    const ids = [...scratch.pieceIds()];
    const g = await window.__openGround(ids.map((i) => [scratch.getPiece(i).pose.x, scratch.getPiece(i).pose.z]), { pieceGap: 500 });
    if (!g) throw new Error(`no open ground for the run ${JSON.stringify(window.__openGroundLast ?? null)}`);
    const t = built.trains[0];
    const placed = w.editor().placeRun(ids.map((i) => {
      const q = scratch.getPiece(i);
      return { type: i === t.stops[1] ? "depot-sawmill" : q.type, pose: { x: q.pose.x + g.x, z: q.pose.z + g.z, heading: q.pose.heading }, y: 0, flipped: q.flipped };
    }));
    const at = (i) => placed[ids.indexOf(i)];
    // (The loop's roads, as `twoWays` lays them: its switches are the run's two "switch" pieces; the top road is the
    // straight between the two curves off them, the bottom the two straights between them.)
    const run = placed;
    const sw = run.filter((i) => w.layout.getPiece(i).type === "switch");
    const curves = run.filter((i) => w.layout.getPiece(i).type === "curve-large");
    const between = run.slice(run.indexOf(sw[0]) + 1, run.indexOf(sw[1]));
    const top = between.filter((i) => !curves.includes(i) && w.layout.getPiece(i).type === "straight-216").find((i) => {
      // (The straight joined to a curve at each end: the top road's.)
      const ends = [w.layout.joinedConnector(i * 8), w.layout.joinedConnector(i * 8 + 1)].map((c) => Math.floor(c / 8));
      return ends.every((e) => curves.includes(e));
    });
    const bottom = between.filter((i) => w.layout.getPiece(i).type === "straight-216" && i !== top);
    const depot = (id, role) => w.economy.depotAtPiece(id) ?? w.economy.addDepot(role, id);
    const places = [depot(at(t.stops[0]), "forest").id, depot(at(t.stops[1]), "sawmill").id];
    const r = w.sim.addTrain(["engine", "timber"], { pieceId: at(t.pieceId), pathIndex: 0, s: 150, reversed: !!t.reversed });
    if (r.kind !== "placed") throw new Error("no room for a train");
    const engine = w.sim.getTrain(r.trainId).cars[0].id;
    w.sim.setLever(engine, 0);
    w.invalidate();
    return { engine, places, top, bottom, side: [curves[0], top, curves[1]], forest: at(t.stops[0]), sawmill: at(t.stops[1]) };
  });
  if (!setup.top || setup.bottom.length !== 2) check("via: the two ways laid", false, JSON.stringify(setup));
  const { tapOn, tapButton } = mapHelpers(p);
  // (Planned on the smallest phone the cards are made for.)
  await p.setViewportSize({ width: 360, height: 740 });
  await tapOn({ engine: setup.engine });
  await tapButton(".engine-extra .route-plan");
  await tapOn({ depot: setup.places[0] });
  await tapOn({ piece: setup.top });
  await tapOn({ depot: setup.places[1] });
  await tapOn({ piece: setup.top });
  // (The line sheet: via points are "Passes by" rows between its stops.)
  const card = await p.evaluate(() => {
    const box = document.querySelector(".line-sheet");
    const r = box.getBoundingClientRect();
    return { vias: [...box.querySelectorAll(".ls-via .ls-stop-main")].map((b) => ({ text: b.textContent, h: b.getBoundingClientRect().height })), inside: r.left >= 0 && r.right <= innerWidth };
  });
  if (process.env.E2E_SHOTS) await shot(p, `${process.env.E2E_SHOTS}/via-planning.png`);
  check('via: the sheet shows two "Passes by" rows, 44 px tall or more, inside the screen at 360 px', card.vias.length === 2 && card.vias.every((v) => v.text.startsWith("Passes by") && v.h >= 44) && card.inside, JSON.stringify(card));
  // A via row tapped: its tools (Take off), 44 px or more.
  await tapButton(".line-sheet .ls-via .ls-stop-main");
  const tools = await p.evaluate(() => [...document.querySelectorAll(".line-sheet .ls-via.open .ls-acts button")].map((b) => ({ text: b.textContent, h: Math.round(b.getBoundingClientRect().height), w: Math.round(b.getBoundingClientRect().width) })));
  if (process.env.E2E_SHOTS) await shot(p, `${process.env.E2E_SHOTS}/via-picked.png`);
  check("via: a via row tapped shows Take off, 44 px or more", tools.some((t) => t.text === "Take off") && tools.every((t) => t.h >= 44 && t.w >= 44), JSON.stringify(tools));
  await tapButton(".line-sheet .ls-via.open .ls-stop-main");
  await tapButton(".line-sheet .route-plan.on");
  await p.setViewportSize({ width: 390, height: 844 });
  const stops = await p.evaluate((e) => window.woodrail.economy.routeOf(e)?.stops.map((s) => ({ d: s.depotId, via: s.via ?? [] })) ?? null, setup.engine);
  check("via: the route planned by taps (Forest via the top road, Sawmill via the top road)", JSON.stringify(stops) === JSON.stringify([{ d: setup.places[0], via: [setup.top] }, { d: setup.places[1], via: [setup.top] }]), JSON.stringify(stops));
  await p.keyboard.press("Escape");
  // Harness shortcut: the game's own sim and economy ticks, run ahead of SwiftShader's frames, the forest kept stocked.
  const seen = await p.evaluate(async (o) => {
    const w = window.woodrail;
    const { PILE_CAP } = await import("/src/economy/constants.ts");
    const { CARGO } = await import("/src/economy/cargo.ts");
    w.sim.setLever(o.engine, 1);
    const side = new Set(o.side);
    const bottom = new Set(o.bottom);
    let goods = 0;
    let tops = 0;
    let bottoms = 0;
    let arrivals = 0;
    let was = -1;
    let at = null;
    for (let i = 0; i < 300 * 120; i++) {
      if (i % 120 === 0) for (const d of w.economy.allDepots()) if (d.role === "forest") d.piles[CARGO.log.index] = PILE_CAP;
      w.sim.tick();
      w.economy.tick();
      for (const ev of w.economy.drainEvents()) if (ev.kind === "unloaded" && ev.depotId === o.places[1]) goods++;
      const t = w.sim.findCar(o.engine).train;
      let net = 0;
      for (const c of t.cars) if (c.kind === "engine") net += c.lever * c.facing;
      const front = (net >= 0 ? t.bogies[0] : t.bogies[t.bogies.length - 1]).pieceId;
      if (front !== was) {
        if (side.has(front) && !side.has(was)) tops++;
        if (bottom.has(front) && !bottom.has(was)) bottoms++;
        was = front;
      }
      const on = t.bogies.map((b) => b.pieceId);
      const stop = on.includes(o.forest) ? "forest" : on.includes(o.sawmill) ? "sawmill" : null;
      if (stop && stop !== at) arrivals++;
      at = stop;
    }
    w.invalidate();
    return { goods, tops, bottoms, arrivals };
  }, { ...setup });
  check("via: the train delivers (logs at the sawmill in 5 min)", seen.goods >= 2, JSON.stringify(seen));
  check("via: it runs the top road every lap, never the bottom", seen.bottoms === 0 && seen.tops >= seen.arrivals - 1 && seen.arrivals >= 4, JSON.stringify(seen));
  // The map and the card agree with the train: the line drawn goes by the top road, with a via disc on it.
  await tapOn({ engine: setup.engine });
  await p.waitForTimeout(500);
  const line = await p.evaluate((o) => {
    const w = window.woodrail;
    const legs = w.routeShown().filter((r) => !r.dotted && r.runs.length > 0);
    const runs = legs.flatMap((r) => r.runs.map((x) => x.pieceId));
    const route = w.scene.getObjectByName("route-stop")?.parent;
    const viaDiscs = route ? route.children.filter((c) => c.userData?.kind === "route-via" && c.name === "route-stop").length : 0;
    return { legs: legs.length, top: runs.filter((id) => id === o.top).length, bottom: runs.filter((id) => o.bottom.includes(id)).length, viaDiscs };
  }, { ...setup });
  check("via: the line drawn goes by the top road (never the bottom), with a via disc on it", line.top > 0 && line.bottom === 0 && line.viaDiscs >= 1, JSON.stringify(line));
  await p.keyboard.press("Escape");
}

/**
 * A train waits at points set for another (#3 follow-up, routing step 5), by the player's path: a trunk from a forest
 * into points, their straight road to one sawmill, their curve to another. Two trains of logs on the trunk, the second
 * close behind the first; each given its route with real taps (its engine, Plan a route, its sawmill then the forest,
 * Done): the first to the straight road's sawmill, the second to the curve's. The points are set for the first; the
 * second stops a little short of them, its card saying who it waits for, and goes once the first is by and they're
 * set for it. Both deliver, neither takes the other's road, and the points never move under a train.
 */
async function routeWait(ctx, p) {
  await p.keyboard.press("Escape");
  const setup = await p.evaluate(async () => {
    const w = window.woodrail;
    const { Layout, appendPiece, connectorRef } = await import("/src/track/index.ts");
    // The run, laid first on a scratch layout from (0, 0) heading +x (to read each piece's pose): the forest, six
    // straights, the points; on their straight road a straight, a sawmill, a straight; on their curve a curve the other
    // way, a straight, a sawmill, a straight.
    const s = new Layout();
    const types = ["depot-forest", ...Array(6).fill("straight-216")];
    const trunk = [s.addPiece(types[0], { x: 0, z: 0, heading: 0 }, 0, false)];
    for (const t of types.slice(1)) trunk.push(appendPiece(s, t, false, connectorRef(trunk[trunk.length - 1], 1)));
    const points = appendPiece(s, "switch", false, connectorRef(trunk[trunk.length - 1], 1), 0);
    const road = (from, list) => {
      const ids = [];
      for (const [t, flip] of list) ids.push(appendPiece(s, t, flip, ids.length ? connectorRef(ids[ids.length - 1], 1) : from));
      return ids;
    };
    const a = road(connectorRef(points, 1), [["straight-216", false], ["depot-sawmill", false], ["straight-216", false]]);
    const b = road(connectorRef(points, 2), [["curve-large", true], ["straight-216", false], ["depot-sawmill", false], ["straight-216", false]]);
    const order = [...trunk, points, ...a, ...b];
    const poses = order.map((id) => s.getPiece(id));
    // (Open, flat ground for the run, anywhere the view can go: window.__openGround.)
    const o = await window.__openGround(poses.flatMap((q) => [0, 108, 216].map((d) => [q.pose.x + d * Math.cos(q.pose.heading), q.pose.z + d * Math.sin(q.pose.heading)])));
    const g = o;
    if (!g) throw new Error(`no open ground for the run ${JSON.stringify(window.__openGroundLast ?? null)}`);
    // Harness shortcut (setup, not what's tested): the run laid through the editor, as dropping the pieces would; two
    // trains put down in code on the trunk, as the tray would, their timber wagons full of logs (as from the forest).
    const ids = w.editor().placeRun(poses.map((q) => ({ type: q.type, pose: { x: g.x + q.pose.x, z: g.z + q.pose.z, heading: q.pose.heading }, y: 0, flipped: q.flipped })));
    const at = (id) => ids[order.indexOf(id)];
    const sw = at(points);
    for (const c of [0, 1, 2]) if (w.layout.joinedConnector(sw * 8 + c) === -1) throw new Error(`the points didn't join at ${c}`);
    window.__waitRun = at(trunk[0]);
    const depot = (id, role) => w.economy.depotAtPiece(id) ?? w.economy.addDepot(role, id);
    const forest = depot(at(trunk[0]), "forest").id;
    const millA = depot(at(a[1]), "sawmill").id;
    const millB = depot(at(b[2]), "sawmill").id;
    const put = (cars, places) => {
      for (const [k, s0] of places) {
        const r = w.sim.addTrain(cars, { pieceId: at(trunk[k]), pathIndex: 0, s: s0, reversed: false });
        if (r.kind !== "placed") continue;
        const tr = w.sim.getTrain(r.trainId);
        for (const c of tr.cars) if (c.kind === "timber") w.economy.setCargo(c.id, "log", 5);
        // (Lever off while its route's planned.)
        w.sim.setLever(tr.cars[0].id, 0);
        return tr.cars[0].id;
      }
      throw new Error("no room for a train");
    };
    // (The first five wagons long: it holds the points while it crosses them, so the second, keeping its follow gap (#6)
    // behind it, comes up to them while they're held and stands there.)
    const first = put(["engine", "timber", "timber", "timber", "timber", "timber"], [[6, 200]]);
    const second = put(["engine", "timber"], [[4, 200], [4, 150], [4, 100], [3, 200], [3, 100]]);
    w.invalidate();
    return { first, second, forest, millA, millB, points: sw, roadA: a.map(at), roadB: b.map(at) };
  });
  const { tapOn, tapButton, showing } = mapHelpers(p);
  // Each route, as a player plans it: the engine tapped, Plan a route, its sawmill then the forest, Done.
  const plan = async (engine, mill) => {
    let stage = "the engine";
    try {
      await tapOn({ engine }).catch(async () => {
        stage = "the engine, a second time";
        await tapOn({ engine });
      });
      stage = "Plan a route";
      await tapButton(".engine-extra .route-plan");
      for (const d of [mill, setup.forest]) {
        stage = `place ${d}`;
        await tapOn({ depot: d });
      }
      stage = "Done";
      await tapButton(".line-sheet .route-plan.on");
    } catch (e) {
      throw new Error(`wait: tapping ${stage}: ${String(e?.message ?? e).split("\n")[0]}`);
    }
    await p.keyboard.press("Escape");
    return p.evaluate((e) => window.woodrail.economy.routeOf(e)?.stops.map((s) => s.depotId) ?? null, engine);
  };
  const r1 = await plan(setup.first, setup.millA);
  const r2 = await plan(setup.second, setup.millB);
  check("wait: two routes planned by taps (each its own sawmill, then the forest)", JSON.stringify(r1) === JSON.stringify([setup.millA, setup.forest]) && JSON.stringify(r2) === JSON.stringify([setup.millB, setup.forest]), JSON.stringify({ r1, r2 }));
  // Harness shortcut: the game's own sim and economy ticks (as `Game.frame` runs them), run ahead of SwiftShader's few
  // frames a second; both told to go as the card's Go does (both start together, the second close behind). Run till the
  // second stands waiting at the points (or 60 s), watching every move of the points and every axle on the roads.
  const watch = `(() => {
    const w = window.woodrail;
    const s = window.__wait;
    for (const ev of w.economy.drainEvents()) if (ev.kind === "unloaded") s.goods[ev.depotId] = (s.goods[ev.depotId] ?? 0) + 1;
    const way = w.layout.switchState(s.points);
    if (way !== s.last) {
      if (w.sim.pointsHeld(s.points)) s.under++;
      s.moves.push({ tick: w.sim.ticks, way });
      s.last = way;
    }
    const on = (e, road) => w.sim.findCar(e).train.bogies.some((b) => road.includes(b.pieceId));
    if (on(s.first, s.roadB)) s.wrong.push("first on B");
    if (on(s.second, s.roadA)) s.wrong.push("second on A");
    if (s.goneAt < 0 && on(s.second, s.roadB)) s.goneAt = w.sim.ticks;
  })`;
  const waited = await p.evaluate(({ setup, watch }) => {
    const w = window.woodrail;
    window.__wait = { ...setup, goods: {}, moves: [], under: 0, wrong: [], last: w.layout.switchState(setup.points), stood: 0, near: Infinity, far: -Infinity, goneAt: -1, held: 0 };
    window.__waitWatch = (0, eval)(watch);
    w.sim.setLever(setup.first, 1);
    w.sim.setLever(setup.second, 1);
    const s = window.__wait;
    // (Till it has stood there a tenth of a second: load in place, the first no longer creeps over the points into its
    // sawmill but pulls up past them, so the wait is short; the run stops while it still waits, for its card.)
    for (let i = 0; i < 60 * 120 && s.stood < 12; i++) {
      w.sim.tick();
      w.economy.tick();
      window.__waitWatch();
      const t = w.sim.findCar(setup.second).train;
      const wt = w.economy.router.waitOf(setup.second);
      if (wt?.kind === "points" && t.speed === 0) {
        s.stood++;
        const gap = w.economy.router.gapTo(t);
        s.near = Math.min(s.near, gap);
        s.far = Math.max(s.far, gap);
        s.by = wt.by;
      }
      // (Or, the two lines working the single track together (sections shared by the lines on one network), held by
      // sections at its slot's end, short of the points, while the first holds the junction's section.)
      const sw = w.economy.sections.waitOf(setup.second);
      if (sw && "engine" in sw && t.speed === 0 && !w.sim.piecesUnder(t.id).has(setup.points)) {
        s.held++;
        s.by = sw.engine;
        if (s.held >= 12) s.stood = Math.max(s.stood, s.held);
      }
    }
    // (Paused while its card is opened and read: the game's own frames would run the sim on meanwhile, and the first
    // train be by, before SwiftShader's slow frames have shown the card.)
    w.paused = true;
    w.invalidate();
    // (Which wait holds it as its card is opened: the router's (short of the points) or sections' (at its slot's end).)
    const routerWait = w.economy.router.waitOf(setup.second)?.kind ?? null;
    const sectionsWait = w.economy.sections.waitOf(setup.second)?.kind ?? null;
    return { stood: s.stood, held: s.held, routerWait, sectionsWait, near: s.near, far: s.far, by: s.by, onPoints: w.sim.piecesUnder(w.sim.findCar(setup.second).train.id).has(setup.points), way: w.layout.switchState(setup.points) };
  }, { setup, watch });
  // (Short of the points by the router (its nose 30–40 mm short), or held by sections at its slot's end, which is
  // where two lines' trains sharing the track now wait: the first holds the section with the points.)
  const shortOf = waited.held >= 12 || (waited.near >= 30 && waited.far <= 40);
  check("wait: the second train stops short of the points while the first has them (standing there, never on them)", waited.stood >= 12 && shortOf && !waited.onPoints && waited.by === setup.first && waited.way === 0, JSON.stringify(waited));
  // Its card, opened by a tap on it while it waits, says who for.
  await tapOn({ engine: setup.second });
  await p.waitForFunction(() => !!document.querySelector(".engine-status")?.textContent, null, { timeout: 30000 }).catch(() => {});
  const said = await p.evaluate(() => document.querySelector(".engine-status")?.textContent ?? "");
  const lineName = await p.evaluate((e) => window.woodrail.economy.lines.get(window.woodrail.economy.lineIdOf.get(e))?.name, setup.first);
  // (Which wait it is says which words: short of the points by the router's word, the points wording, as it says what
  // it waits for. Held by sections at its slot's end (the two lines share the single track, and the first holds the
  // junction's section; `trainState` reads the router's wait first, so a points wait would win), the sections wait,
  // which names the first train by its line, as every wait card now names who's in the way.)
  const sectionsHeld = waited.routerWait === null && waited.sectionsWait !== null;
  const waitWords = sectionsHeld ? `Waiting: the train on the ${lineName} is in the way` : `Waiting for the train on the ${lineName} to pass the points`;
  check("wait: its card says it's waiting for the first train", said === waitWords, JSON.stringify({ said, lineName, routerWait: waited.routerWait, sectionsWait: waited.sectionsWait }));
  await p.keyboard.press("Escape");
  // The first by, the points are set for the second (it goes on). Before it's on them, two taps on their lever (§16 Q1,
  // as changed at step 5): they stay set for it, a toast says so, and the second tap's way (their curve, as set for
  // it) is their default from now on. (Harness shortcut: the lever thrown as a tap throws it, the game's own lever
  // path, its gate and its toast; a lever tapped by touch is `defaults`' check.)
  const locked = await p.evaluate(({ setup }) => {
    const w = window.woodrail;
    const r = w.economy.router;
    // (Its move granted by sections too: held at its slot's end, the points' lock is still the first's.)
    for (let i = 0; i < 60 * 120 && !(r.locked(setup.points) && !r.waitOf(setup.second) && !w.economy.sections.waitOf(setup.second) && !w.sim.pointsHeld(setup.points)); i++) {
      w.sim.tick();
      w.economy.tick();
      window.__waitWatch();
    }
    const said = [];
    const toast = w.hud.toast.bind(w.hud);
    w.hud.toast = (m, ...a) => (said.push(m), toast(m, ...a));
    const before = { way: w.layout.switchState(setup.points), def: r.defaultOf(setup.points) };
    w.interaction.throwLever(setup.points);
    const once = { way: w.layout.switchState(setup.points), def: r.defaultOf(setup.points) };
    w.interaction.throwLever(setup.points);
    const twice = { way: w.layout.switchState(setup.points), def: r.defaultOf(setup.points), locked: r.locked(setup.points) };
    w.hud.toast = toast;
    w.invalidate();
    return { before, once, twice, said, line: w.economy.lines.get(w.economy.lineIdOf.get(setup.second))?.name };
  }, { setup });
  check(
    "wait: a lever tap on points set for the second train leaves them set for it, and says so",
    locked.before.way === 1 && locked.once.way === 1 && locked.twice.way === 1 && locked.twice.locked && locked.once.def === 0 && locked.twice.def === 1 && locked.said.length === 2 && locked.said.every((m) => m === `Set for the train on the ${locked.line}. They'll switch to your way after it passes`),
    JSON.stringify(locked),
  );
  // On: it goes its way, the points set for it; both deliver, each on its own road.
  const after = await p.evaluate(({ setup }) => {
    const w = window.woodrail;
    const s = window.__wait;
    w.paused = false;
    for (let i = 0; i < 120 * 120 && !((s.goods[setup.millA] ?? 0) >= 2 && (s.goods[setup.millB] ?? 0) >= 1); i++) {
      w.sim.tick();
      w.economy.tick();
      window.__waitWatch();
    }
    const goneAt = s.goneAt;
    w.invalidate();
    const r = w.economy.router;
    return { goods: s.goods, moves: s.moves, under: s.under, wrong: s.wrong.slice(0, 3), goneAt, way: w.layout.switchState(setup.points), def: r.defaultOf(setup.points), locked: r.locked(setup.points) };
  }, { setup });
  check("wait: then it goes its own way and delivers, as does the first (logs at both sawmills)", after.goneAt > 0 && (after.goods[setup.millA] ?? 0) >= 2 && (after.goods[setup.millB] ?? 0) >= 1, JSON.stringify(after));
  // (The points moved once, for the second, to their curve: the tapped default, so not put back after it.)
  check("wait: no wrong-road moves, and the points never moved under a train", after.wrong.length === 0 && after.under === 0 && after.moves.length >= 1 && after.moves[0].way === 1, JSON.stringify(after));
  check("wait: the tapped way is the points' default, where they lie once no train holds them", after.def === 1 && (after.locked || after.way === 1), JSON.stringify(after));
  // Nothing drawn once all is still (both stopped, and done at their depots: the sim run on 30 s, a harness shortcut, so
  // a crane still unloading the second at its sawmill has finished).
  await p.evaluate((s) => {
    const w = window.woodrail;
    w.sim.setLever(s.first, 0);
    w.sim.setLever(s.second, 0);
    for (let i = 0; i < 30 * 120; i++) {
      w.sim.tick();
      w.economy.tick();
    }
    w.economy.drainEvents();
    w.invalidate();
  }, setup);
  await showing({ engine: setup.second });
  await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  await p.waitForTimeout(1000);
  await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  // (A station clock in view moves its hands as the game's minute turns, and a sawmill in view saws the logs it was
  // given: frames for those are counted, not routing's, a pile that changed asking for its frame (`invalidate`) too.
  // Routing's own part is watched too: no points set or put back.)
  const f0 = await p.evaluate(() => {
    const w = window.woodrail;
    const r = w.economy.router;
    window.__waitIdle = { clock: 0, switched: 0, granted: r.granted, restored: r.restored };
    const tick = w.clockView.tick.bind(w.clockView);
    window.__waitClock = tick;
    w.clockView.tick = (...a) => { const t = tick(...a); if (t) window.__waitIdle.clock++; return t; };
    const on = r.onSwitch;
    window.__waitOn = on;
    r.onSwitch = (id) => (window.__waitIdle.switched++, on?.(id));
    // (What asked for a frame, for a failure's message.)
    window.__waitIdle.why = [];
    const inv = w.invalidate.bind(w);
    window.__waitInv = inv;
    w.invalidate = () => (window.__waitIdle.why.length < 3 && window.__waitIdle.why.push(new Error().stack.split("\n").slice(2, 5).map((l) => l.trim().replace(/\(.*\/src\//, "(")).join(" < ")), inv());
    window.__waitDepots = [];
    const dv = w.depotView.update.bind(w.depotView);
    window.__waitDv = dv;
    w.depotView.update = (...a) => { const r = dv(...a); if (r !== "still") window.__waitDepots.push(r); return r; };
    return w.framesDrawn;
  });
  await p.waitForTimeout(3000);
  const idle = await p.evaluate(() => {
    const w = window.woodrail;
    const r = w.economy.router;
    w.clockView.tick = window.__waitClock;
    r.onSwitch = window.__waitOn;
    w.invalidate = window.__waitInv;
    w.depotView.update = window.__waitDv;
    const i = window.__waitIdle;
    return { f: w.framesDrawn, why: i.why, depots: window.__waitDepots.length, clock: i.clock, switched: i.switched, granted: r.granted - i.granted, restored: r.restored - i.restored, moving: [...w.sim.trainIds()].map((k) => w.sim.getTrain(k).speed).filter((v) => v > 0).length };
  });
  check("wait: no frames drawn once settled (no train moving), but for a working depot or a clock; routing moves nothing", idle.moving > 0 || (idle.f - f0 <= idle.clock + idle.depots && idle.why.length <= idle.depots && idle.switched === 0 && idle.granted === 0 && idle.restored === 0), JSON.stringify({ f0, ...idle }));
  await p.keyboard.press("Escape");
}

/**
 * A hand-run train meets points set for a routed train (routing step 7), by the player's path: a trunk from a forest into
 * points, their straight road on past a sawmill, their curve to another sawmill. A routed train of logs on the trunk,
 * its route planned by taps (its engine, Plan a route, the curve's sawmill then the forest, Done); an engine on the
 * straight road just past the points, facing them, started by a tap on Go on its card (hand-run: no route). The points
 * are set for the routed train's curve; the hand-run engine stands short of them (never on them while they're set for
 * the curve), its card saying who it waits for; once the routed train is by and they're back on the straight, it goes on
 * up the trunk. The routed train delivers its logs.
 */
async function handWait(ctx, p) {
  await p.keyboard.press("Escape");
  const setup = await p.evaluate(async () => {
    const w = window.woodrail;
    const { Layout, appendPiece, connectorRef } = await import("/src/track/index.ts");
    // The run, laid first on a scratch layout (as `wait`'s): the forest, six straights, the points; on their straight
    // road a straight, a sawmill, a straight; on their curve a curve the other way, a straight, a sawmill, a straight.
    const s = new Layout();
    const trunk = [s.addPiece("depot-forest", { x: 0, z: 0, heading: 0 }, 0, false)];
    for (let k = 0; k < 6; k++) trunk.push(appendPiece(s, "straight-216", false, connectorRef(trunk[trunk.length - 1], 1)));
    const points = appendPiece(s, "switch", false, connectorRef(trunk[trunk.length - 1], 1), 0);
    const road = (from, list) => {
      const ids = [];
      for (const [t, flip] of list) ids.push(appendPiece(s, t, flip, ids.length ? connectorRef(ids[ids.length - 1], 1) : from));
      return ids;
    };
    const a = road(connectorRef(points, 1), [["straight-216", false], ["depot-sawmill", false], ["straight-216", false]]);
    const b = road(connectorRef(points, 2), [["curve-large", true], ["straight-216", false], ["depot-sawmill", false], ["straight-216", false]]);
    const order = [...trunk, points, ...a, ...b];
    const poses = order.map((id) => s.getPiece(id));
    const g = await window.__openGround(poses.flatMap((q) => [0, 108, 216].map((d) => [q.pose.x + d * Math.cos(q.pose.heading), q.pose.z + d * Math.sin(q.pose.heading)])));
    if (!g) throw new Error(`no open ground for the run ${JSON.stringify(window.__openGroundLast ?? null)}`);
    // Harness shortcut (setup, not what's tested): the run laid through the editor, as dropping the pieces would; the
    // trains put down in code, as the tray would, the routed one's timber wagons full of logs (as from the forest).
    const ids = w.editor().placeRun(poses.map((q) => ({ type: q.type, pose: { x: g.x + q.pose.x, z: g.z + q.pose.z, heading: q.pose.heading }, y: 0, flipped: q.flipped })));
    const at = (id) => ids[order.indexOf(id)];
    const sw = at(points);
    for (const c of [0, 1, 2]) if (w.layout.joinedConnector(sw * 8 + c) === -1) throw new Error(`the points didn't join at ${c}`);
    const depot = (id, role) => w.economy.depotAtPiece(id) ?? w.economy.addDepot(role, id);
    const forest = depot(at(trunk[0]), "forest").id;
    depot(at(a[1]), "sawmill");
    const mill = depot(at(b[2]), "sawmill").id;
    const put = (cars, pieceId, s0, reversed) => {
      const r = w.sim.addTrain(cars, { pieceId, pathIndex: 0, s: s0, reversed });
      if (r.kind !== "placed") throw new Error("no room for a train");
      const tr = w.sim.getTrain(r.trainId);
      for (const c of tr.cars) if (c.kind === "timber") w.economy.setCargo(c.id, "log", 5);
      w.sim.setLever(tr.cars[0].id, 0);
      return tr.cars[0].id;
    };
    // (The routed train with its front just short of the points; the engine on the straight road beyond, facing them.)
    const routed = put(["engine", "timber", "timber", "timber"], at(trunk[6]), 200, false);
    const hand = put(["engine"], at(a[0]), 150, true);
    // (Paused while the route's planned and Go tapped: the game's own frames would run the sim on meanwhile, at
    // SwiftShader's pace; both start below, the routed one first.)
    w.paused = true;
    w.invalidate();
    return { routed, hand, forest, mill, points: sw, trunk: trunk.map(at), def: w.economy.router.defaultOf(sw) };
  });
  const { tapOn, tapButton } = mapHelpers(p);
  // The routed train's route, as a player plans it.
  await tapOn({ engine: setup.routed });
  await tapButton(".engine-extra .route-plan");
  for (const d of [setup.mill, setup.forest]) await tapOn({ depot: d });
  await tapButton(".line-sheet .route-plan.on");
  await p.keyboard.press("Escape");
  const route = await p.evaluate((e) => window.woodrail.economy.routeOf(e)?.stops.map((s) => s.depotId) ?? null, setup.routed);
  check("hand-wait: the routed train's route planned by taps (the curve's sawmill, then the forest)", JSON.stringify(route) === JSON.stringify([setup.mill, setup.forest]), JSON.stringify(route));
  // The hand-run engine started by a tap on Go on its card (the game still paused).
  await tapOn({ engine: setup.hand });
  await tapButton(".engine-card .go");
  await p.keyboard.press("Escape");
  const go = await p.evaluate((e) => ({ lever: window.woodrail.sim.findCar(e).train.cars[0].lever, route: window.woodrail.economy.routeOf(e) ?? null }), setup.hand);
  check("hand-wait: the engine started by Go on its card, with no route (hand-run)", go.lever !== 0 && go.route === null, JSON.stringify(go));
  // Harness shortcut: the game's own sim and economy ticks (as `Game.frame` runs them), run ahead of SwiftShader's few
  // frames a second; the routed train told to go as its card's Go does. Run till the hand-run one has stood waiting at
  // the points a second, watching the points and its axles on them.
  const waited = await p.evaluate((o) => {
    const w = window.woodrail;
    const s = (window.__hand = { goods: 0, overSet: 0, stood: 0, near: Infinity, by: null, wentAt: -1, moves: 0, last: w.layout.switchState(o.points) });
    window.__handWatch = () => {
      for (const ev of w.economy.drainEvents()) if (ev.kind === "unloaded" && ev.depotId === o.mill) s.goods++;
      const way = w.layout.switchState(o.points);
      if (way !== s.last) (s.moves++, (s.last = way));
      const t = w.sim.findCar(o.hand).train;
      if (t.bogies.some((b) => b.pieceId === o.points) && way !== o.def) s.overSet++;
      if (s.wentAt < 0 && o.trunk.includes(t.bogies[0].pieceId)) s.wentAt = w.sim.ticks;
    };
    // (The routed train first, the hand-run one close behind (its lever, set by Go on its card, back on 16 ticks later):
    // started on the same tick, whichever the router looks at first takes the points, as its routed and hand-run looks
    // each come round every 8 ticks on counters of their own, their phase left by whatever ran before. The hand-run one
    // first, it takes them as they lie and runs up the trunk into the routed one, head on: stuck, rightly, and not what
    // this checks (that a hand-run train keeps off points set for a routed one).)
    const HAND_AFTER = 16;
    const handLever = w.sim.findCar(o.hand).train.cars[0].lever;
    w.sim.setLever(o.hand, 0);
    w.sim.setLever(o.routed, 1);
    for (let i = 0; i < 30 * 120 && s.stood < 120; i++) {
      if (i === HAND_AFTER) w.sim.setLever(o.hand, handLever);
      w.sim.tick();
      w.economy.tick();
      window.__handWatch();
      const t = w.sim.findCar(o.hand).train;
      const wt = w.economy.router.waitOf(o.hand);
      if (wt?.kind === "points" && wt.pieceId === o.points && t.speed === 0) {
        s.stood++;
        s.near = Math.min(s.near, w.economy.router.gapTo(t));
        s.by = wt.by;
      }
    }
    w.invalidate();
    const state = (e) => {
      const t = w.sim.findCar(e).train;
      return { at: t.bogies.map((b) => b.pieceId).join(","), v: Math.round(t.speed), lever: t.cars.map((c) => c.lever).join(""), sections: w.economy.sections.waitOf(e), stuck: w.economy.stalls.stuckOf(e), held: w.sim.heldHow(t.id) };
    };
    return { stood: s.stood, near: s.near, by: s.by, overSet: s.overSet, way: w.layout.switchState(o.points), def: o.def, routed: state(o.routed), hand: state(o.hand), points: o.points };
  }, setup);
  check("hand-wait: the hand-run engine stands short of the points set for the routed train (a second or more, never on them)", waited.stood >= 120 && waited.near >= 30 && waited.overSet === 0 && waited.by === setup.routed && waited.way !== waited.def, JSON.stringify(waited));
  // Its card, opened by a tap on it while it waits (still paused), says who for.
  await tapOn({ engine: setup.hand });
  await p.waitForFunction(() => !!document.querySelector(".engine-status")?.textContent, null, { timeout: 30000 }).catch(() => {});
  const said = await p.evaluate(() => document.querySelector(".engine-status")?.textContent ?? "");
  const lineName = await p.evaluate((e) => window.woodrail.economy.lines.get(window.woodrail.economy.lineIdOf.get(e))?.name, setup.routed);
  check("hand-wait: its card says it's waiting for the routed train to pass the points", said === `Waiting for the train on the ${lineName} to pass the points`, JSON.stringify({ said, lineName }));
  await p.keyboard.press("Escape");
  // On: once the routed train is by and the points back as the player left them, it goes up the trunk; the routed
  // train delivers its logs.
  const after = await p.evaluate((o) => {
    const w = window.woodrail;
    const s = window.__hand;
    for (let i = 0; i < 90 * 120 && !(s.goods >= 1 && s.wentAt > 0); i++) {
      w.sim.tick();
      w.economy.tick();
      window.__handWatch();
    }
    // (Both stopped, for the steps after.)
    w.sim.setLever(o.routed, 0);
    w.sim.setLever(o.hand, 0);
    w.paused = false;
    w.invalidate();
    return { goods: s.goods, wentAt: s.wentAt, overSet: s.overSet, moves: s.moves };
  }, setup);
  check("hand-wait: then it goes on as the points lie, never over them set for the other; the routed train delivers its logs", after.wentAt > 0 && after.overSet === 0 && after.goods >= 1, JSON.stringify(after));
  await p.keyboard.press("Escape");
}

/**
 * Leave now (the engine card): a hand-run train waiting under the forest's crane for a full load (the forest set to
 * wait for one) goes on with what it has at a tap, a 44 px button or more; it isn't an undo step; and it's this visit
 * only: come back to the forest (it turns back at the end of the line), it waits to fill again.
 */
async function leaveNowWait(ctx, p) {
  await p.keyboard.press("Escape");
  const setup = await p.evaluate(async () => {
    const w = window.woodrail;
    const { Layout, appendPiece, connectorRef } = await import("/src/track/index.ts");
    // Three straights, the forest, three straights, laid first on a scratch layout from (0, 0) heading +x.
    const s = new Layout();
    const ids0 = [s.addPiece("straight-216", { x: 0, z: 0, heading: 0 }, 0, false)];
    for (const t of ["straight-216", "straight-216", "depot-forest", "straight-216", "straight-216", "straight-216"]) ids0.push(appendPiece(s, t, false, connectorRef(ids0[ids0.length - 1], 1)));
    const poses = ids0.map((id) => s.getPiece(id));
    const run = poses.flatMap((q) => [0, 108, 216].map((d) => [q.pose.x + d * Math.cos(q.pose.heading), q.pose.z + d * Math.sin(q.pose.heading)]));
    // (The forest's reach on squares of the land (its yard's middle and 240 mm round it on the yard's side): past the
    // land's edge, on the table, there are none for trees, and it never works. After earlier groups the open ground
    // found was past the edge: its rate 0, trees planted or not.)
    const { yardMiddle } = await import("/src/game/industries.ts");
    const ym0 = yardMiddle(poses[3].pose);
    const reach = [[0, 0], [0, 120], [0, 240], [-240, 0], [240, 0], [-170, 170], [170, 170]].map(([dx, dz]) => [ym0.x + dx, ym0.z + dz]);
    const squares = (x, z) => reach.every(([dx, dz]) => w.landscape.grid.cellAtWorld(x + dx, z + dz) !== -1);
    const g = await window.__openGround(run, { ok: squares });
    if (!g) throw new Error(`no open ground for the run ${JSON.stringify(window.__openGroundLast ?? null)}`);
    // Harness shortcut (setup, not what's tested): the run laid through the editor, as dropping the pieces would; the
    // train put down in code, as the tray would; the forest set to wait for a full load (its card's switch; e2e:touch
    // "wait" tests that).
    const ids = w.editor().placeRun(poses.map((q) => ({ type: q.type, pose: { x: g.x + q.pose.x, z: g.z + q.pose.z, heading: q.pose.heading }, y: 0, flipped: q.flipped })));
    const forest = w.economy.depotAtPiece(ids[3]) ?? w.economy.addDepot("forest", ids[3]);
    // (Trees planted round its yard, as from Nature › Trees, on 12 squares of the 10 it needs: a harvester works as fast
    // as the trees around it allow, and the open ground the run lands on is wherever earlier groups left room, with
    // none there or a few: at rate 0 it gave nothing and the train ran on by; at 0.1 to 0.5 it made no log in the time.
    // One to a square, the squares in its reach (`resourceAt`'s, 250 mm of its yard's middle) past the yard's far side
    // first, then beyond its ends.)
    const fp = w.layout.getPiece(ids[3]).pose;
    const ym = yardMiddle(fp);
    const [c, sn] = [Math.cos(fp.heading), Math.sin(fp.heading)];
    const grid = w.landscape.grid;
    const cells = [];
    for (let dr = -4; dr <= 4; dr++)
      for (let dc = -4; dc <= 4; dc++) {
        const col = grid.colAt(ym.x) + dc;
        const row = grid.rowAt(ym.z) + dr;
        if (grid.index(col, row) === -1) continue;
        const x = grid.centreX(col);
        const z = grid.centreZ(row);
        if (Math.hypot(x - ym.x, z - ym.z) > 240) continue;
        // (In the depot's frame: t along it from its start, l across, its yard's side +l.)
        const t = c * (x - fp.x) + sn * (z - fp.z);
        const l = -sn * (x - fp.x) + c * (z - fp.z);
        const rank = l >= 130 ? 0 : l >= 40 && (t < -20 || t > 236) ? 1 : -1;
        if (rank >= 0) cells.push({ x, z, rank });
      }
    const spots = cells.sort((a, b) => a.rank - b.rank).slice(0, 12).map(({ x, z }) => ({ x, z, heading: 0, y: 0 }));
    if (spots.length < 10) throw new Error(`only ${spots.length} squares round the forest for its trees`);
    // (Through the editor's props step, as a tree dropped from the tray is: the game recounts industries' speeds then.)
    const trees = [];
    w.editor().editProps({
      do: () => trees.splice(0, trees.length, ...spots.map((at) => w.props.add("scene-lollipop-tree", at).id)),
      undo: () => { for (const id of trees) w.props.remove(id); },
    });
    w.economy.setWaitFull(forest.id, true);
    forest.piles.fill(0);
    const r = w.sim.addTrain(["engine", "timber", "timber"], { pieceId: ids[2], pathIndex: 0, s: 150, reversed: false });
    if (r.kind !== "placed") throw new Error("no room for a train");
    const engine = w.sim.getTrain(r.trainId).cars[0].id;
    w.sim.setLever(engine, 0);
    w.paused = true;
    w.invalidate();
    return { engine, forest: forest.id, forestPiece: ids[3], trees };
  });
  const { tapOn, tapButton } = mapHelpers(p);
  // Go on its card, a tap; then (harness shortcut: the game's own ticks, run ahead of SwiftShader's frames) on till it
  // stands under the crane waiting to fill.
  // (The trees counted: the game recounts industries' speeds on a frame after the land or its props change.)
  const rate = await p
    .waitForFunction((id) => window.woodrail.economy.depot(id).rate >= 1, setup.forest, { timeout: 10000 })
    .then(() => true, () => false)
    .then(() => p.evaluate((id) => window.woodrail.economy.depot(id).rate, setup.forest));
  await tapOn({ engine: setup.engine });
  await tapButton(".engine-card .go");
  // (The Go taken: its lever set, before the game's ticks are run. Under load the tap's click came in but its lever
  // wasn't set yet when they ran, and the train never moved: {"at":null,"loads":[0,0]}.)
  const going = await p
    .waitForFunction((e) => { const f = window.woodrail.sim.findCar(e); return !!f && f.train.cars[f.index].lever !== 0; }, setup.engine, { timeout: 60000 })
    .then(() => true, () => false);
  const waiting = await p.evaluate((o) => {
    const w = window.woodrail;
    const t = () => w.sim.findCar(o.engine).train;
    let i = 0;
    while (!w.economy.waitingToFill(t().id) && i++ < 60 * 120) (w.sim.tick(), w.economy.tick());
    // (Some seconds more: the forest makes a log (one each 15 s), the wagon takes it, and it's still waiting for more.)
    for (let k = 0; k < 18 * 120; k++) (w.sim.tick(), w.economy.tick());
    w.invalidate();
    const d = w.economy.waitingToFill(t().id);
    return { at: d?.id ?? null, loads: t().cars.filter((c) => c.kind === "timber").map((c) => w.economy.cargoOf(c.id).count) };
  }, setup);
  check("leave-now: the hand-run train stands under the forest's crane waiting for a full load, a log or more on", waiting.at === setup.forest && waiting.loads[0] >= 1, JSON.stringify({ ...waiting, going, rate }));
  const shown = await p.waitForFunction(() => { const b = document.querySelector(".engine-card .leave-now"); return !!b && !b.hidden && b.offsetParent !== null; }, null, { timeout: 30000 }).then(() => true, () => false);
  const box = await p.evaluate(() => { const r = document.querySelector(".engine-card .leave-now")?.getBoundingClientRect(); return r ? { w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right) } : null; });
  check("leave-now: its card shows Leave now, 44 px or more and inside the phone's width", shown && box && box.h >= 44 && box.w >= 44 && box.right <= 390, JSON.stringify({ shown, box }));
  if (process.env.E2E_SHOTS) await shot(p, `${process.env.E2E_SHOTS}/leave-now.png`);
  const undoBefore = await p.evaluate(() => window.woodrail.editor().canUndo);
  await tapButton(".engine-card .leave-now");
  const after = await p.evaluate((o) => {
    const w = window.woodrail;
    const t = () => w.sim.findCar(o.engine).train;
    const hidden = document.querySelector(".engine-card .leave-now").hidden;
    let left = -1;
    for (let i = 0; i < 20 * 120 && left < 0; i++) {
      w.sim.tick();
      w.economy.tick();
      if (!t().bogies.some((b) => b.pieceId === o.forestPiece)) left = i;
    }
    const loads = t().cars.filter((c) => c.kind === "timber").map((c) => w.economy.cargoOf(c.id).count);
    // Back again (it turns back at the end of the line): it waits to fill there again.
    let again = false;
    for (let i = 0; i < 90 * 120 && !again; i++) {
      w.sim.tick();
      w.economy.tick();
      again = w.economy.waitingToFill(t().id)?.id === o.forest;
    }
    w.sim.setLever(o.engine, 0);
    w.paused = false;
    w.invalidate();
    return { hidden, left, loads, cap: w.economy.wagonCapacity, again, undo: w.editor().canUndo };
  }, setup);
  check("leave-now: a tap sends it on with what it has (not full), the button goes, and it's no undo step", after.hidden && after.left >= 0 && after.loads[0] >= 1 && after.loads.some((n) => n < after.cap) && after.undo === undoBefore, JSON.stringify({ ...after, undoBefore }));
  check("leave-now: this visit only: back at the forest it waits to fill again", after.again, JSON.stringify(after));
  await p.keyboard.press("Escape");
  // (The trees taken up again, as the group's track is after it: later groups look for open ground.)
  await p.evaluate((ids) => {
    const w = window.woodrail;
    const at = ids.map((id) => w.props.get(id)).filter(Boolean).map((q) => ({ x: q.x, z: q.z, heading: q.heading, y: q.y }));
    w.editor().editProps({ do: () => { for (const id of ids) w.props.remove(id); }, undo: () => { for (const q of at) w.props.add("scene-lollipop-tree", q); } });
    w.invalidate();
  }, setup.trees);
}

/**
 * A toast up over the map: a tap on it dismisses it, but while the map takes taps (picking pieces, drawing) it goes
 * through to the map (QA: picking, a tap on a piece under the toast hit the toast, twice).
 */
async function toastTapsThrough(p) {
  await p.keyboard.press("Escape");
  const r = await p.evaluate(async () => {
    const w = window.woodrail;
    const t = document.querySelector(".toast");
    const at = () => {
      const q = t.getBoundingClientRect();
      const e = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
      return e === t || t.contains(e) ? "toast" : e?.tagName === "CANVAS" ? "CANVAS" : `${e?.tagName ?? "nothing"}.${String(e?.className ?? "").slice(0, 40)} toast ${Math.round(q.top)}-${Math.round(q.bottom)} it ${e ? Math.round(e.getBoundingClientRect().top) + "-" + Math.round(e.getBoundingClientRect().bottom) : ""}`;
    };
    w.hud.toast("A toast over the map, for the test", false, 60000);
    // (Up: shown, its slide in done, by what it is, not after a set time.)
    for (let i = 0; i < 600 && !(t.classList.contains("show") && getComputedStyle(t).transform.endsWith(", 0)")); i++) await new Promise((r) => setTimeout(r, 50));
    const idle = at();
    // (Each a couple of frames on, as a finger comes: a card that opens with the mode (picking's) has had its resize
    // seen, and the toast put clear of it.)
    const later = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    w.interaction.setDrawing(true);
    await later();
    const drawing = at();
    w.interaction.setDrawing(false);
    w.interaction.selectMore();
    await later();
    const picking = at();
    w.interaction.doneSelecting();
    await later();
    const after = at();
    w.hud.toasts.dismiss();
    return { idle, drawing, picking, after };
  });
  check("a toast takes a tap, but lets it through to the map (the canvas) while picking pieces or drawing (QA)", r.idle === "toast" && r.drawing === "CANVAS" && r.picking === "CANVAS" && r.after === "toast", JSON.stringify(r));
}

/**
 * A routed train held at a forest where the track just stops (waiting to fill, with no logs, set so once it got to the
 * end): its card offers
 * Continue, and a touch tap on it turns the train round, engine first, and sends it back to its next stop.
 */
async function deadEndContinue(p) {
  await p.keyboard.press("Escape");
  const setup = await p.evaluate(async () => {
    const w = window.woodrail;
    const { frameDistance } = await import("/src/game/camera-director.ts");
    // (A run of its own on open ground, found outward from the view's target.)
    const t = w.controls.target;
    const o = await window.__openGround(window.__runFootprint(1600));
    const g = o && t.clone().set(o.x, 0, o.z);
    if (!g) throw new Error(`no open ground for the run ${JSON.stringify(window.__openGroundLast ?? null)}`);
    // Harness shortcuts, for setup only (not what's tested): the track laid and the route set straight through the
    // editor and economy, as dropping pieces and planning the route on the card would.
    const types = ["depot-sawmill", "straight-216", "straight-216", "straight-216", "straight-216", "depot-forest"];
    const run = w.editor().placeRun(types.map((type, i) => ({ type, pose: { x: g.x + i * 216, z: g.z, heading: 0 }, y: 0, flipped: false })));
    const depot = (id, role) => w.economy.depotAtPiece(id) ?? w.economy.addDepot(role, id);
    const sawmill = depot(run[0], "sawmill");
    const forest = depot(run[5], "forest");
    const placed = w.sim.addTrain(["engine", "timber"], { pieceId: run[3], pathIndex: 0, s: 150, reversed: false });
    if (placed.kind !== "placed") throw new Error("no room for the train");
    const engine = w.sim.getTrain(placed.trainId).cars[0].id;
    // (Load in place: a train waiting to fill pulls up short of the track's end. So it runs to the end first, its
    // stop not waiting, and is set to wait there: its crane holds it at the end, turning back.)
    w.economy.setRoute(engine, { stops: [{ depotId: forest.id, action: "both" }, { depotId: sawmill.id, action: "both" }], next: 0 });
    w.sim.setLever(engine, 1);
    for (let i = 0; i < 120 * 60 && w.sim.findCar(engine).train.turnback < 0; i++) {
      w.sim.tick();
      w.economy.tick();
    }
    w.economy.setRoute(engine, { stops: [{ depotId: forest.id, action: "both", waitFill: true }, { depotId: sawmill.id, action: "both" }], next: 0 });
    // Harness shortcut: the game's own sim and economy ticks (as `Game.frame` runs them), run ahead of the frames, which
    // SwiftShader draws only a few a second: to the forest, and a while held there.
    let held = 0;
    for (let i = 0; i < 120 * 60 && held < 120 * 3; i++) {
      w.sim.tick();
      w.economy.tick();
      const tr = w.sim.findCar(engine).train;
      if (tr.turnback >= 0 && tr.lastTurn?.cause === "open-end") held++;
    }
    const at = g.clone();
    at.x = g.x + 4 * 216;
    w.director.glideTo(at, frameDistance(900, w.camera.fov, w.camera.aspect), { duration: 0.3 });
    w.interaction.openEngineCard(engine);
    w.invalidate();
    return { engine, run };
  });
  // Up to the forest at the end of the track, held there: Continue shows.
  const shown = await p.waitForFunction(() => { const b = document.querySelector(".engine-card .continue"); return !!b && !b.hidden && b.offsetParent !== null; }, null, { timeout: 120000 }).then(() => true, () => false);
  const card = await p.evaluate(() => {
    const c = document.querySelector(".engine-card");
    const s = c.querySelector(".engine-status");
    const b = c.querySelector(".continue").getBoundingClientRect();
    // (Two lines at most: under 2.8 of its font's size tall.)
    const two = s.getBoundingClientRect().height < 2.8 * parseFloat(getComputedStyle(s).fontSize);
    return { status: s.textContent, two, w: Math.round(c.getBoundingClientRect().width), bw: Math.round(b.width), bh: Math.round(b.height) };
  });
  check("dead end: a routed train held where the track ends shows Continue", shown && card.status === "Turning back: the track ends here", JSON.stringify(card));
  check("dead end: Continue is a thumb's size, the card fits the phone (its status in 2 lines)", card.bh >= 44 && card.bw >= 120 && card.w <= 390 - 32 && card.two, JSON.stringify(card));
  if (!shown) return;
  // As a finger would: once Continue has been drawn, and has stood in place longer than the card tap guard's window
  // (`CARD_MOVED_MS`). Shown in the DOM isn't drawn: SwiftShader may take seconds to the next frame, and a tap sent
  // before it lands just after the frame that first lays the button out, which the guard rightly drops (#19).
  await frames(p);
  await p.waitForTimeout(250);
  const [x, y] = await p.evaluate(() => { const r = document.querySelector(".engine-card .continue").getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await tapped(p, () => p.touchscreen.tap(x, y));
  const after = await p.evaluate(({ engine }) => {
    const t = window.woodrail.sim.findCar(engine).train;
    return { first: t.cars[0].kind, turnback: t.turnback, hidden: document.querySelector(".engine-card .continue").hidden };
  }, setup);
  check("dead end: a tap on Continue turns the train round, engine first", after.first === "engine" && after.turnback === -1 && after.hidden, JSON.stringify(after));
  // The payoff: off back down the line, engine leading all the way, to the sawmill (its next stop). (Ticked ahead as
  // above: the same ticks the game runs.)
  const reached = await p.evaluate(({ engine, run }) => {
    const w = window.woodrail;
    for (let i = 0; i < 120 * 60; i++) {
      w.sim.tick();
      w.economy.tick();
      const t = w.sim.findCar(engine)?.train;
      if (!t || t.cars[0].kind !== "engine") return false;
      if (t.bogies.some((b) => b.pieceId === run[0])) return true;
    }
    return false;
  }, setup);
  const end = await p.evaluate(({ engine }) => {
    const t = window.woodrail.sim.findCar(engine)?.train;
    return { first: t?.cars[0].kind, next: window.woodrail.economy.routeOf(engine)?.next };
  }, setup);
  check("dead end: …and it runs back to its next stop with the engine leading", reached && end.next === 1, JSON.stringify(end));
  await p.keyboard.press("Escape");
}

/**
 * The train-too-many trap, by the player's path: a line with one passing loop and four trains (room for three: the loop
 * and the line's two ends; it was three trains before the room counted the ends). The fourth is held (the newest), the
 * player's told once (the real toast, at 360 px), and its card says what to do (no "Put away" button: the user,
 * 2026-11-01): a touch tap on its own Remove takes it off, and the other three deliver. A reload keeps the same train
 * held, and says nothing again.
 */
async function putAwayButton(p) {
  await p.keyboard.press("Escape");
  await p.setViewportSize({ width: 360, height: 740 });
  await frames(p);
  const setup = await p.evaluate(async () => {
    const w = window.woodrail;
    const { Layout, appendPiece, connectorRef } = await import("/src/track/index.ts");
    const { loopOn } = await import("/src/economy/loop-fixtures.ts");
    const { editLine, joinLine } = await import("/src/game/lines.ts");
    const { frameDistance } = await import("/src/game/camera-director.ts");
    // (Open, flat ground for the line, anywhere the view can go: window.__openGround.)
    const o = await window.__openGround(window.__runFootprint(2916, [0, 300]).map(([x, z]) => [x - 216, z]), { pieceGap: 900, propGap: 500 });
    const g = o;
    if (!g) throw new Error("no open ground for the line");
    // Harness shortcut (setup, not what's tested): QA's N1 line (a forest, two straights, one passing loop, two
    // straights, a sawmill, a turnback buffer at each end) worked out on a scratch layout and laid in one go, as the
    // player's pieces would be.
    const L = new Layout();
    const a = L.addPiece("depot-forest", { x: g.x, z: g.z, heading: 0 });
    appendPiece(L, "buffer-turnback", false, connectorRef(a, 0));
    const chain = (n, from) => { const ids = []; for (let k = 0; k < n; k++) { ids.push(appendPiece(L, "straight-216", false, from)); from = connectorRef(ids[k], 1); } return ids; };
    const west = chain(2, connectorRef(a, 1));
    const loop = loopOn(L, connectorRef(west[1], 1), ["straight-216", "straight-216"], ["straight-216"]);
    const east = chain(2, connectorRef(loop.s2, 0));
    const b = appendPiece(L, "depot-sawmill", false, connectorRef(east[1], 1));
    appendPiece(L, "buffer-turnback", false, connectorRef(b, 1));
    const scratch = [...L.pieceIds()];
    const run = w.editor().placeRun(scratch.map((id) => { const q = L.getPiece(id); return { type: q.type, pose: { ...q.pose }, y: 0, flipped: q.flipped }; }));
    const real = (id) => run[scratch.indexOf(id)];
    const depot = (id, role) => w.economy.depotAtPiece(id) ?? w.economy.addDepot(role, id);
    const forest = depot(real(a), "forest");
    const sawmill = depot(real(b), "sawmill");
    // Harness shortcut (setup): the trains put down and joined to one line in code, as the tray and the card's line
    // would; the fourth comes on a moment later, as the player adds it.
    const put = (piece, s, next, lineId, soft = false) => {
      const r = w.sim.addTrain(["engine", "timber", "timber"], { pieceId: real(piece), pathIndex: 0, reversed: false, s });
      if (r.kind !== "placed" && soft) return null;
      if (r.kind !== "placed") throw new Error(`no room for a train on ${real(piece)} at ${s}: ${JSON.stringify(r)}; the trains stand on ${JSON.stringify(w.sim.trainIds().map((id) => [...w.sim.piecesUnder(id)]))}; the line's pieces ${JSON.stringify({ forest: real(a), west: west.map(real), main: loop.main.map(real), side: loop.side.map(real), east: east.map(real), sawmill: real(b) })}`);
      const e = w.sim.getTrain(r.trainId).cars[0].id;
      w.sim.setLever(e, 1);
      const line = lineId === undefined ? editLine(w.economy, e, (st) => st.push({ depotId: forest.id, action: "auto" }, { depotId: sawmill.id, action: "auto" })) : joinLine(w.economy, e, lineId);
      w.economy.routeOf(e).next = next;
      return { e, lineId: line.id };
    };
    const first = put(west[0], 200, 1);
    const second = put(east[0], 200, 0, first.lineId);
    const third = put(loop.main[0], 100, 0, first.lineId);
    // Harness shortcut: the game's own sim and economy ticks (as `Game.frame` runs them), run ahead of SwiftShader's
    // few frames a second; the forest kept stocked (its logs aren't what's tested). Counts goods unloaded at the sawmill.
    window.__run = (secs) => {
      const { PILE_CAP } = window.__consts;
      let goods = 0;
      for (let i = 0; i < secs * 120; i++) {
        const f = w.economy.depot(forest.id);
        if (f && i % 120 === 0) f.piles[window.__logIndex] = PILE_CAP;
        w.sim.tick();
        w.economy.tick();
        for (const ev of w.economy.drainEvents()) if (ev.kind === "unloaded" && ev.depotId === sawmill.id) goods++;
      }
      w.invalidate();
      return goods;
    };
    const { PILE_CAP } = await import("/src/economy/constants.ts");
    const { CARGO } = await import("/src/economy/cargo.ts");
    window.__consts = { PILE_CAP };
    window.__logIndex = CARGO.log.index;
    // What the player's told (the real toasts, recorded on their way).
    window.__trapSaid = [];
    const toast = w.hud.toast.bind(w.hud);
    w.hud.toast = (m, ...rest) => (window.__trapSaid.push(m), toast(m, ...rest));
    window.__run(30);
    // (The fourth goes on the west straights, behind the forest's end, where a player drops it: on track no train covers.
    // The train waiting at the forest stands with its tail on west[0] as far as it happened to stop (the game's own frames
    // tick the sim while setup awaits its imports, so not the same each run): one put at a fixed spot found no room now
    // and then. The first spot that fits, nearest the loop first; none (a train passing), a second more, as a player waits.)
    const spots = [[west[1], 200], [west[1], 150], [west[1], 100], [west[0], 200]];
    const putFourth = () => spots.reduce((got, [piece, s]) => got ?? put(piece, s, 1, first.lineId, true), null);
    let fourth = putFourth();
    for (let k = 0; k < 20 && !fourth; k++) (window.__run(1), (fourth = putFourth()));
    fourth ??= put(west[1], 100, 1, first.lineId);
    window.__run(1);
    const at = { x: g.x + 1200, z: g.z };
    w.director.glideTo(w.controls.target.clone().set(at.x, 0, at.z), frameDistance(1600, w.camera.fov, w.camera.aspect), { duration: 0.3 });
    // (Where the two places stand: a reload gives out depot ids afresh, as it does car ids.)
    const standsAt = (d) => { const q = w.layout.getPiece(d.pieceId).pose; return [q.x, q.z]; };
    return { E: [first.e, second.e, third.e, fourth.e], forest: forest.id, sawmill: sawmill.id, forestAt: standsAt(forest), sawmillAt: standsAt(sawmill), lineId: first.lineId };
  });
  // The toast, said as the fourth came on: once, in the line's numbers, and it fits a 360 px phone.
  await p.waitForFunction(() => document.querySelector(".toast")?.classList.contains("show"), null, { timeout: 60000 }).catch(() => {});
  const toast = await p.evaluate(() => {
    const t = document.querySelector(".toast");
    const r = t.getBoundingClientRect();
    const cs = getComputedStyle(t);
    // (Lines counted by its own line's height: a one-line toast of the same style, measured as laid out. Not the font
    // size × 1.25 (Nunito's line, "normal", is about 1.36 once the web font has loaded), nor the box on screen (tilted
    // and sliding in).)
    const one = t.cloneNode(false);
    one.textContent = "Line";
    Object.assign(one.style, { visibility: "hidden" });
    t.after(one);
    const lh = one.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    one.remove();
    return { said: window.__trapSaid.filter((m) => /^This line has room/.test(m)), shown: t.textContent, left: r.left, right: r.right, lines: Math.round((t.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)) / lh), lh, font: document.fonts.check(`${cs.fontWeight} ${cs.fontSize} Nunito`), vw: innerWidth };
  });
  check("trap: a fourth train on a 1-loop line: the player's told once, how to fix it", toast.said.length === 1 && toast.said[0] === "This line has room for 3 trains. Lay another passing loop, or take one off the track.", JSON.stringify(toast.said));
  check("trap: the line's toast fits a 360 px phone (three lines at most)", toast.left >= 0 && toast.right <= toast.vw && toast.lines <= 3, JSON.stringify(toast));
  // The newest is held; the line delivers nothing while it is (the trap).
  const trapped = await p.evaluate(({ E }) => {
    const s = window.woodrail.economy.sections;
    return { held: E.map((e) => (s.heldForRoom(e) ? "held" : "room")).join("/"), goods: window.__run(90) };
  }, setup);
  check("trap: the newest train is the one held, and the line delivers nothing", trapped.held === "room/room/room/held" && trapped.goods === 0, JSON.stringify(trapped));
  // Reloaded (saved as the page goes): the same train is held, and the player isn't told again.
  const before = await p.evaluate(({ E }) => E.map((e) => { const q = window.woodrail.sim.findCar(e).train.world[0]; return [q.x, q.z]; }), setup);
  await p.reload();
  await p.waitForFunction(() => !!window.woodrail && document.querySelector(".title-card.mode-sandbox .title-buttons .primary") !== null, null, { timeout: 180000 });
  await p.evaluate(() => {
    window.__trapSaid = [];
    const h = window.woodrail.hud;
    const toast = h.toast.bind(h);
    h.toast = (m, ...rest) => (window.__trapSaid.push(m), toast(m, ...rest));
    document.querySelector(".title-card.mode-sandbox .title-buttons .primary").click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click());
  });
  await p.waitForFunction(() => document.querySelector(".tray .scroller .tray-group") !== null, null, { timeout: 60000 });
  await frames(p);
  const reloaded = await p.evaluate(({ before }) => {
    const w = window.woodrail;
    // The same trains, found where they stood (car ids are given out afresh on loading; running ones went on a little
    // before the page saved).
    const E = before.map(([x, z]) => {
      let best = -1;
      let d = 400;
      for (const id of w.sim.trainIds()) {
        const t = w.sim.getTrain(id);
        const q = t.world[0];
        const k = Math.hypot(q.x - x, q.z - z);
        if (k < d && t.cars[0].kind === "engine") [best, d] = [t.cars[0].id, k];
      }
      return best;
    });
    w.sim.tick();
    w.economy.tick();
    const s = w.economy.sections;
    return { E, held: E.map((e) => (e < 0 ? "?" : s.heldForRoom(e) ? "held" : "room")).join("/"), said: window.__trapSaid.filter((m) => /^This line has room/.test(m)) };
  }, { before });
  check("trap: after a reload the same train is held, and the player isn't told again", reloaded.held === "room/room/room/held" && reloaded.said.length === 0, JSON.stringify(reloaded));
  const E = reloaded.E;
  // Harness shortcut: the run-ahead helper again (the page was reloaded); it's the same as above.
  await p.evaluate(async ({ forestAt, sawmillAt }) => {
    const w = window.woodrail;
    const { PILE_CAP } = await import("/src/economy/constants.ts");
    // (The two places found where they stand: their ids were given out afresh on loading.)
    const placeAt = ([x, z]) => {
      for (const id of w.layout.pieceIds()) { const q = w.layout.getPiece(id).pose; if (Math.hypot(q.x - x, q.z - z) < 1) return w.economy.depotAtPiece(id)?.id ?? -1; }
      return -1;
    };
    const forest = placeAt(forestAt);
    const sawmill = placeAt(sawmillAt);
    const { CARGO } = await import("/src/economy/cargo.ts");
    window.__run = (secs) => {
      let goods = 0;
      for (let i = 0; i < secs * 120; i++) {
        const f = w.economy.depot(forest);
        if (f && i % 120 === 0) f.piles[CARGO.log.index] = PILE_CAP;
        w.sim.tick();
        w.economy.tick();
        for (const ev of w.economy.drainEvents()) if (ev.kind === "unloaded" && ev.depotId === sawmill) goods++;
      }
      w.invalidate();
      return goods;
    };
  }, setup);
  // The held train's card (opened in code: opening a card is tested above): no "Put away" of its own any more (beside
  // Remove it read as the other train's, the user, 2026-11-01); its status says what to do, in two lines at 360 px.
  await p.evaluate((e) => window.woodrail.interaction.openEngineCard(e), E[3]);
  await p.waitForFunction(() => { const c = document.querySelector(".engine-card"); return !!c && !c.hidden && document.querySelector(".engine-card .engine-status")?.textContent; }, null, { timeout: 60000 });
  const fit = await p.evaluate(() => {
    const s = document.querySelector(".engine-card .engine-status");
    const putAway = [...document.querySelectorAll(".engine-card button")].filter((b) => /put( it)? away/i.test(b.textContent) && b.offsetParent !== null).length;
    return { putAway, status: s.textContent, statusLines: Math.round(s.getBoundingClientRect().height / (1.25 * parseFloat(getComputedStyle(s).fontSize))) };
  });
  check("trap: the held train's card says what to do in two lines at 360 px, with no Put away button", fit.putAway === 0 && fit.statusLines <= 2 && /loop/.test(fit.status), JSON.stringify(fit));
  // The player's fix: the held train off the track, by its own card's Remove (a touch tap); the other three deliver.
  await p.waitForFunction(() => new Promise((r) => {
    const at = () => JSON.stringify(document.querySelector(".engine-card .remove")?.getBoundingClientRect());
    const a = at();
    let n = 0;
    const step = () => (++n < 4 ? requestAnimationFrame(step) : r(at() === a && !!document.querySelector(".engine-card .remove")?.offsetParent));
    requestAnimationFrame(step);
  }), null, { timeout: 60000, polling: 100 });
  const box = await (await p.$(".engine-card .remove")).boundingBox();
  await tapped(p, () => p.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2));
  const gone = await p.evaluate((E) => ({ on: E.map((e) => !!window.woodrail.sim.findCar(e)), card: !document.querySelector(".engine-card").hidden }), E);
  check("trap: a tap on the held train's Remove takes it off the track", JSON.stringify(gone.on) === "[true,true,true,false]" && !gone.card, JSON.stringify(gone));
  // The payoff: the other three deliver (QA's plain 2-train run: 24 goods in 150 s).
  const goods = await p.evaluate(() => window.__run(150));
  check("trap: taken off, the other three deliver", goods >= 12, `${goods} goods in 150 s`);
  await p.setViewportSize({ width: 390, height: 844 });
  await frames(p);
}

/**
 * Who's in the way, shown (the user's "I don't quite get why the train is stuck"). A line's train (forest to sawmill,
 * timber) comes up behind an engine on no line left standing on its single track, its lever off: a train the player
 * forgot about. Its card, opened by a tap on it, names the blocker plainly (parked, by where it is, never an id), in two
 * lines at 360 px, with Show (44 px or more) and no "Put it away" (beside Remove it read as this train's: the user,
 * 2026-11-01). A tap on Show glides the camera to the parked engine, which flashes; the flash ends by itself and nothing
 * is drawn after. The player taps the parked engine and its own card's Remove, and the line's train runs on and
 * delivers logs to the sawmill (the payoff).
 */
/**
 * A train faces the way the finger brought it along the track: an engine dragged out of the Trains tab by touch,
 * onto a straight running across the screen, moving right along it then let go, is put down facing right (as its ghost
 * showed); the same moving left, facing left. (The straight is laid by the harness: setup, not what's tested.)
 */
async function placeFacing(ctx, p, tapSel) {
  await p.keyboard.press("Escape");
  const cdp = await ctx.newCDPSession(p);
  let stamp = Date.now() / 1000;
  const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }], timestamp: (stamp += 0.016) });
  // A long straight across the screen (at right angles to the way the view looks), on open ground; the view on it.
  const spot = await p.evaluate(async () => {
    const w = window.woodrail;
    const h = w.interaction.cameraHeading() + Math.PI / 2;
    const pts = [-108, 0, 108].map((d) => [d * Math.cos(h), d * Math.sin(h)]);
    const o = await window.__openGround(pts, { pieceGap: 400 });
    if (!o) return null;
    const { poseForCentre } = await import("/src/editor/editor.ts");
    const { frameDistance } = await import("/src/game/camera-director.ts");
    const id = w.editor().place("straight-216", poseForCentre("straight-216", false, o.x, o.z, h), 0, false);
    w.director.glideTo(w.controls.target.clone().set(o.x, 0, o.z), frameDistance(420, w.camera.fov, w.camera.aspect), { duration: 0.2 });
    return { ...o, h, id };
  });
  if (!spot) throw new Error("place-facing: no open ground for a straight");
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
  await frames(p);
  // The Trains tab, and the Engine in it (in a shelf, if not among the favourites).
  await tapSel('.tray .tab[data-tab="trains"]');
  const engineItem = () => p.evaluate(() => { const e = document.querySelector('.scroller .tray-item[data-key^="train:Engine"]'); if (!e) return null; e.scrollIntoView({ inline: "center" }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
  for (let k = 0; k < 6 && !(await engineItem()); k++) {
    if (await p.evaluate(() => !!document.querySelector(".scroller .tray-back"))) await tapSel(".scroller .tray-back");
    const name = await p.evaluate((k) => document.querySelectorAll(".scroller .tray-group")[k]?.dataset.shelf, k);
    if (!name) break;
    await openShelf(p, tapSel, name);
  }
  await frames(p);
  const item = await engineItem();
  if (!item) throw new Error("place-facing: no Engine in the Trains tab");
  // The straight's middle and its way on screen (unit px). The finger goes TOUCH_LIFT_PX (56 px) below where the
  // train's middle is to be, as a held train rides above the finger.
  const screen = await p.evaluate(({ x, z, h }) => {
    const w = window.woodrail;
    const V = w.camera.position.constructor;
    // (A held train's middle, about 34 mm up on the track, is what rides over the finger.)
    const a = new V(x, 34, z).project(w.camera);
    const b = new V(x + 30 * Math.cos(h), 34, z + 30 * Math.sin(h)).project(w.camera);
    const dx = ((b.x - a.x) * innerWidth) / 2;
    const dy = (-(b.y - a.y) * innerHeight) / 2;
    const l = Math.hypot(dx, dy);
    return { mid: [((a.x + 1) / 2) * innerWidth, ((1 - a.y) / 2) * innerHeight + 56], along: [dx / l, dy / l] };
  }, spot);
  const { mid, along } = screen;
  for (const [name, dir] of [["right", 1], ["left", -1]]) {
    // (The straight's way on screen points right, or near it: "right" is along it, "left" back.)
    const from = [mid[0] - dir * 90 * along[0], mid[1] - dir * 90 * along[1]];
    const trains0 = await p.evaluate(() => [...window.woodrail.sim.trainIds()]);
    await touch("touchStart", item[0], item[1]);
    for (let k = 1; k <= 12; k++) await touch("touchMove", item[0] + ((from[0] - item[0]) * k) / 12, item[1] + ((from[1] - item[1]) * k) / 12);
    for (let k = 1; k <= 10; k++) await touch("touchMove", from[0] + ((mid[0] - from[0]) * k) / 10, from[1] + ((mid[1] - from[1]) * k) / 10);
    await frames(p);
    const ghost = await p.evaluate(() => { const m = window.woodrail.interaction.mode; return m.kind === "drag-train" ? { lead: -m.ghost.rotation.y, onTrack: !!m.target, said: m.facing !== null, arrow: !!m.ghost.getObjectByName("facing-arrow") } : { kind: m.kind }; });
    await touch("touchEnd", 0, 0);
    await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 30000))]));
    const placed = await p.evaluate(async (before) => {
      const w = window.woodrail;
      const { cursorWorld, createWorldSample } = await import("/src/sim/index.ts");
      const id = [...w.sim.trainIds()].find((i) => !before.includes(i));
      if (id === undefined) return null;
      const t = w.sim.getTrain(id);
      const e = t.cars.find((c) => c.kind === "engine");
      const a = cursorWorld(w.layout, t.bogies[0], createWorldSample());
      const b = cursorWorld(w.layout, t.bogies[t.bogies.length - 1], createWorldSample());
      const V = w.camera.position.constructor;
      const pa = new V(a.x, a.y, a.z).project(w.camera);
      const pb = new V(b.x, b.y, b.z).project(w.camera);
      const dx = ((pa.x - pb.x) * innerWidth) / 2;
      const dy = (-(pa.y - pb.y) * innerHeight) / 2;
      const l = Math.hypot(dx, dy);
      return { id, facing: e.facing, x: (dx / l) * e.facing, y: (dy / l) * e.facing, lead: a.heading };
    }, trains0);
    const dot = placed ? placed.x * dir * along[0] + placed.y * dir * along[1] : 0;
    const turn = placed && ghost.lead !== undefined ? Math.abs(Math.atan2(Math.sin(ghost.lead - placed.lead), Math.cos(ghost.lead - placed.lead))) : 9;
    check(`place-facing: an engine dragged ${name} along the track by touch is put down facing ${name}, as its ghost (with its arrow) showed`, !!placed && ghost.onTrack && ghost.said && ghost.arrow && dot > 0.9 && turn < 0.1, JSON.stringify({ along, ghost, placed, dot, turn }));
    // (Taken off again for the next: harness shortcut, between the two drags.)
    if (placed) await p.evaluate((id) => { const w = window.woodrail; w.sim.removeTrain(id); w.economy.prune(); w.invalidate(); }, placed.id);
  }
  // (The Track tab back, as the checks before found the tray.)
  await tapSel(".tray .tab[data-tab]");
}

/**
 * A wagon dropped on the front of an engine standing at the end of the line is coupled on behind it (QA 2026-11-03:
 * it said "Not enough track there", as only the engine's nearer end was tried). A straight is laid and an engine put
 * on it with its front at the straight's end (harness setup, not what's tested); then a Flatbed wagon is dragged out of
 * the Trains tab by touch and let go over the engine's front half. The payoff: one train, the engine and the flatbed.
 */
async function frontJoin(ctx, p, tapSel) {
  await p.keyboard.press("Escape");
  const cdp = await ctx.newCDPSession(p);
  let stamp = Date.now() / 1000;
  const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }], timestamp: (stamp += 0.016) });
  const spot = await p.evaluate(async () => {
    const w = window.woodrail;
    const h = w.interaction.cameraHeading() + Math.PI / 2;
    const pts = [-108, 0, 108].map((d) => [d * Math.cos(h), d * Math.sin(h)]);
    const o = await window.__openGround(pts, { pieceGap: 400 });
    if (!o) return null;
    const { poseForCentre } = await import("/src/editor/editor.ts");
    const { frameDistance } = await import("/src/game/camera-director.ts");
    const sim = await import("/src/sim/index.ts");
    w.editor().place("straight-216", poseForCentre("straight-216", false, o.x, o.z, h), 0, false);
    // An engine with its front at the straight's end: no room ahead of it.
    for (const d of [-80, -60, -40, 40, 60, 80]) {
      const near = sim.nearestCursor(w.layout, o.x + d * Math.cos(h), o.z + d * Math.sin(h), 30, 0);
      const r = near && w.sim.addTrainAround(["engine"], near.cursor);
      if (r?.kind !== "placed") continue;
      const t = w.sim.getTrain(r.trainId);
      const ahead = { ...t.bogies[0] };
      if (sim.advanceCursor(w.layout, ahead, 40, null, sim.createAdvance()).status !== sim.ADV_OK) {
        w.director.glideTo(w.controls.target.clone().set(o.x, 0, o.z), frameDistance(420, w.camera.fov, w.camera.aspect), { duration: 0.2 });
        w.invalidate();
        return { id: r.trainId };
      }
      w.sim.removeTrain(r.trainId);
    }
    return null;
  });
  if (!spot) throw new Error("front-join: no engine at a line's end");
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
  await frames(p);
  await tapSel('.tray .tab[data-tab="trains"]');
  const wagonItem = () => p.evaluate(() => { const e = document.querySelector('.scroller .tray-item[data-key="train:Flatbed wagon"]'); if (!e) return null; e.scrollIntoView({ inline: "center" }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
  for (let k = 0; k < 8 && !(await wagonItem()); k++) {
    if (await p.evaluate(() => !!document.querySelector(".scroller .tray-back"))) await tapSel(".scroller .tray-back");
    const name = await p.evaluate((k) => document.querySelectorAll(".scroller .tray-group")[k]?.dataset.shelf, k);
    if (!name) break;
    await openShelf(p, tapSel, name);
  }
  await frames(p);
  const item = await wagonItem();
  if (!item) throw new Error("front-join: no Flatbed wagon in the Trains tab");
  // The engine's front half on screen: its lead axle, a held wagon riding 56 px above the finger.
  const front = await p.evaluate(async (id) => {
    const w = window.woodrail;
    const { cursorWorld, createWorldSample } = await import("/src/sim/index.ts");
    const t = w.sim.getTrain(id);
    const a = cursorWorld(w.layout, t.bogies[0], createWorldSample());
    const v = new (w.camera.position.constructor)(a.x, 34, a.z).project(w.camera);
    return [((v.x + 1) / 2) * innerWidth, ((1 - v.y) / 2) * innerHeight + 56];
  }, spot.id);
  const trains0 = await p.evaluate(() => window.woodrail.sim.trainIds().length);
  await touch("touchStart", item[0], item[1]);
  for (let k = 1; k <= 16; k++) await touch("touchMove", item[0] + ((front[0] - item[0]) * k) / 16, item[1] + ((front[1] - item[1]) * k) / 16);
  await frames(p);
  await touch("touchMove", front[0], front[1]);
  await frames(p);
  await touch("touchEnd", 0, 0);
  await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 30000))]));
  const after = await p.evaluate(() => {
    const w = window.woodrail;
    const joined = [...w.sim.trainIds()].map((i) => w.sim.getTrain(i).cars.map((c) => c.kind).join("+")).find((k) => k === "engine+timber" || k === "timber+engine");
    return { trains: w.sim.trainIds().length, joined, said: [...document.querySelectorAll(".toast")].map((t) => t.textContent).join(" | ") };
  });
  check("front-join: a Flatbed wagon dropped on the front of an engine at the line's end is coupled on behind it", after.joined === "engine+timber" && after.trains === trains0 && !/Not enough track/.test(after.said), JSON.stringify({ trains0, ...after }));
  await tapSel(".tray .tab[data-tab]");
}

/**
 * Sandbox's tray tabs on a 390 px phone (QA 2026-11-03: ten tabs in a 246 px strip, half out of sight with no hint):
 * the strip fades at its edge with more beyond and a › past it; by taps on the › alone (no swipe) every tab comes into
 * full view, uncovered, and a tap on it opens it; at the end the button turns to ‹ and goes back to the first.
 */
async function tabsReach(p) {
  await p.keyboard.press("Escape");
  const strip = () => p.evaluate(() => {
    const t = document.querySelector(".tray .tabs");
    const r = t.getBoundingClientRect();
    const m = document.querySelector(".tray .tabs-more");
    const tabs = [...t.querySelectorAll(".tab")].map((x) => {
      const b = x.getBoundingClientRect();
      const at = [b.left + b.width / 2, b.top + b.height / 2];
      return { id: x.dataset.tab, whole: b.left >= r.left - 1 && b.right <= r.right + 1, at, top: x.contains(document.elementFromPoint(at[0], at[1])) };
    });
    const mb = m && !m.hidden ? m.getBoundingClientRect() : null;
    return { cls: t.className, more: mb ? { text: m.textContent, at: [mb.left + mb.width / 2, mb.top + mb.height / 2], top: m.contains(document.elementFromPoint(mb.left + mb.width / 2, mb.top + mb.height / 2)) } : null, tabs };
  });
  // (The › scrolls smoothly: measured once the strip has stopped.)
  const settledStrip = async () => {
    await frames(p);
    await p.evaluate(() => { window.__stripAt = NaN; });
    await settledOnce();
  };
  const settledOnce = () => p.waitForFunction(() => {
    const t = document.querySelector(".tray .tabs");
    const was = window.__stripAt;
    window.__stripAt = t.scrollLeft;
    return was === t.scrollLeft;
  }, null, { polling: 250, timeout: 20000 });
  await p.evaluate(() => { const t = document.querySelector(".tray .tabs"); t.scrollLeft = 0; });
  await frames(p);
  await settledStrip();
  const s0 = await strip();
  check("tabs-reach: Sandbox's tabs don't fit 390 px: the strip fades at its right and a › shows past it", s0.tabs.length >= 8 && /\bmore-right\b/.test(s0.cls) && s0.more?.text === "›" && s0.more.top, JSON.stringify({ cls: s0.cls, more: s0.more, n: s0.tabs.length }));
  const opened = [];
  for (const id of s0.tabs.map((t) => t.id)) {
    for (let k = 0; k < 8; k++) {
      const s = await strip();
      const t = s.tabs.find((x) => x.id === id);
      if (t.whole && t.top) break;
      if (!s.more) break;
      await tapped(p, () => p.touchscreen.tap(s.more.at[0], s.more.at[1]));
      await settledStrip();
    }
    const t = (await strip()).tabs.find((x) => x.id === id);
    if (!t.whole || !t.top) {
      console.log(`(tabs-reach: ${id} not reached: ${JSON.stringify(t)})`);
      continue;
    }
    await tapped(p, () => p.touchscreen.tap(t.at[0], t.at[1]));
    await settledStrip();
    if (await p.evaluate((id) => document.querySelector(`.tray .tab[data-tab="${id}"]`)?.classList.contains("active"), id)) opened.push(id);
    else console.log(`(tabs-reach: ${id} tapped at ${t.at} but not opened: ${await p.evaluate(() => document.querySelector(".tray .tab.active")?.dataset.tab)})`);
  }
  check("tabs-reach: by taps on › alone every tab comes into full view and opens with a tap", opened.length === s0.tabs.length, JSON.stringify({ opened, all: s0.tabs.map((t) => t.id) }));
  await p.evaluate(() => { document.querySelector(".tray .tabs").scrollLeft = 1e5; });
  await frames(p);
  await p.waitForTimeout(300);
  const s1 = await strip();
  if (s1.more) await tapped(p, () => p.touchscreen.tap(s1.more.at[0], s1.more.at[1]));
  await settledStrip();
  const s2 = await strip();
  check("tabs-reach: at the end it's ‹, the strip fades at its left, and ‹ goes back", s1.more?.text === "‹" && /\bmore-left\b/.test(s1.cls) && !/\bmore-right\b/.test(s1.cls) && /\bmore-right\b/.test(s2.cls), JSON.stringify({ s1: { cls: s1.cls, more: s1.more?.text }, s2: s2.cls }));
  // (The Track tab back, as the checks before found the tray.)
  await p.evaluate(() => { document.querySelector(".tray .tabs").scrollLeft = 0; });
  await frames(p);
  const track = (await strip()).tabs[0];
  await tapped(p, () => p.touchscreen.tap(track.at[0], track.at[1]));
}

async function showBlocker(ctx, p) {
  await p.keyboard.press("Escape");
  await p.setViewportSize({ width: 360, height: 740 });
  await frames(p);
  const settled = () => p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  const setup = await p.evaluate(async () => {
    const w = window.woodrail;
    const { Layout, appendPiece, connectorRef } = await import("/src/track/index.ts");
    const { editLine } = await import("/src/game/lines.ts");
    const { frameDistance } = await import("/src/game/camera-director.ts");
    const { checkPlacement } = await import("/src/landscape/clearance.ts");
    // Harness shortcut (setup, not what's tested): a forest, eight straights and a sawmill, a turnback buffer at each
    // end, worked out on a scratch layout and laid in one go on open ground, as the player's pieces would be.
    const L = new Layout();
    const a = L.addPiece("depot-forest", { x: 0, z: 0, heading: 0 });
    appendPiece(L, "buffer-turnback", false, connectorRef(a, 0));
    const run = [];
    let from = connectorRef(a, 1);
    for (let k = 0; k < 8; k++) {
      run.push(appendPiece(L, "straight-216", false, from));
      from = connectorRef(run[k], 1);
    }
    const b = appendPiece(L, "depot-sawmill", false, from);
    appendPiece(L, "buffer-turnback", false, connectorRef(b, 1));
    const ids = [...L.pieceIds()];
    const pts = ids.flatMap((id) => { const q = L.getPiece(id).pose; return [0, 54, 108, 162, 216].map((d) => [q.x + d * Math.cos(q.heading), q.z + d * Math.sin(q.heading)]); });
    const ok = (x, z) => ids.every((id) => { const q = L.getPiece(id); const c = checkPlacement(w.landscape, q.type, q.flipped, { x: x + q.pose.x, z: z + q.pose.z, heading: q.pose.heading }, 0); return c.kind === "clear" || c.reason === "off-mat"; });
    const g = await window.__openGround(pts, { pieceGap: 450, propGap: 350, ok });
    if (!g) throw new Error("no open ground for the line");
    const placed = w.editor().placeRun(ids.map((id) => { const q = L.getPiece(id); return { type: q.type, pose: { x: g.x + q.pose.x, z: g.z + q.pose.z, heading: q.pose.heading }, y: 0, flipped: q.flipped }; }));
    const real = (id) => placed[ids.indexOf(id)];
    const depot = (id, role) => w.economy.depotAtPiece(id) ?? w.economy.addDepot(role, id);
    const forest = depot(real(a), "forest");
    const sawmill = depot(real(b), "sawmill");
    // Harness shortcut (setup): the trains put down in code, as the tray would. The line's (Red, forest to sawmill) at
    // the forest end; an engine on no line, its lever off, left on the single track ahead of it.
    const put = (kinds, piece) => {
      const r = w.sim.addTrain(kinds, { pieceId: real(piece), pathIndex: 0, reversed: false, s: 100 });
      if (r.kind !== "placed") throw new Error("no room for a train");
      return w.sim.getTrain(r.trainId).cars[0].id;
    };
    const red = put(["engine", "timber", "timber"], run[0]);
    const parked = put(["engine"], run[5]);
    editLine(w.economy, red, (st) => st.push({ depotId: forest.id, action: "auto" }, { depotId: sawmill.id, action: "auto" }));
    w.sim.setLever(red, 1);
    // Harness shortcut: the game's own sim and economy ticks (as `Game.frame` runs them), run ahead of SwiftShader's few
    // frames a second; the forest kept stocked (its logs aren't what's tested). Counts logs unloaded at the sawmill.
    const { PILE_CAP } = await import("/src/economy/constants.ts");
    const { CARGO } = await import("/src/economy/cargo.ts");
    window.__blockRun = (secs) => {
      let goods = 0;
      for (let i = 0; i < secs * 120; i++) {
        const f = w.economy.depot(forest.id);
        if (f && i % 120 === 0) f.piles[CARGO.log.index] = PILE_CAP;
        w.sim.tick();
        w.economy.tick();
        for (const ev of w.economy.drainEvents()) if (ev.kind === "unloaded" && ev.depotId === sawmill.id) goods++;
      }
      w.invalidate();
      return goods;
    };
    window.__blockRun(60);
    // Framed on the line's train, close enough to tap it, the parked engine well off to the side of the view.
    const r = w.sim.findCar(red).train.world[0];
    w.director.glideTo(w.controls.target.clone().set(r.x, 0, r.z), frameDistance(260, w.camera.fov, w.camera.aspect), { duration: 0.3 });
    return { red, parked, sawmill: sawmill.id, speed: Math.round(w.sim.findCar(red).train.speed) };
  });
  check("blocker: the line's train stands behind the engine left on its track", setup.speed === 0, JSON.stringify(setup));
  await p.evaluate(() => {
    window.woodrail.paused = true;
    window.woodrail.invalidate();
  });
  await settled();
  const { tapOn, tapButton } = mapHelpers(p);
  await tapOn({ engine: setup.red });
  await p.waitForFunction(() => !document.querySelector(".engine-card .engine-blocker")?.hidden && /in the way/.test(document.querySelector(".engine-card .engine-status")?.textContent ?? ""), null, { timeout: 30000 }).catch(() => {});
  // (Measured once the card has popped in: `card-in` scales it from 0.96, and under SwiftShader's slow frames a box
  // read mid-way is 0.96 of its size, 42 px for a 44 px button.)
  await p.waitForFunction(() => document.querySelector(".engine-card")?.getAnimations().every((a) => a.playState === "finished") ?? false, null, { timeout: 30000 }).catch(() => {});
  const card = await p.evaluate(() => {
    const s = document.querySelector(".engine-card .engine-status");
    const one = s.cloneNode(false);
    one.textContent = "Line";
    one.style.visibility = "hidden";
    s.after(one);
    const lh = one.getBoundingClientRect().height;
    one.remove();
    const r = s.getBoundingClientRect();
    const box = (sel) => { const e = document.querySelector(sel); if (!e || getComputedStyle(e).display === "none" || e.hidden) return null; const q = e.getBoundingClientRect(); return { w: Math.round(q.width), h: Math.round(q.height), right: q.right, laidW: e.offsetWidth, laidH: e.offsetHeight }; };
    return { said: s.textContent, lines: Math.round(r.height / lh), left: r.left, right: r.right, vw: innerWidth, show: box(".engine-card .show-blocker"), putAway: [...document.querySelectorAll(".engine-card button")].filter((b) => /put( it)? away/i.test(b.textContent) && b.offsetParent !== null).length };
  });
  check("blocker: the card names the engine left in the way, plainly (parked, by where it is; no id) and the fix, in two lines at 360 px", /^(Waiting|Stuck): (the train parked by [A-Za-z ]+( \d)?|a parked train) is in the way\. Move it$/.test(card.said) && !/\d\d/.test(card.said) && card.lines <= 2 && card.left >= 0 && card.right <= card.vw, JSON.stringify(card));
  check("blocker: Show on the card, 44 px or more, and no Put it away", !!card.show && card.show.h >= 44 && card.show.w >= 44 && card.show.laidH >= 44 && card.show.right <= card.vw && card.putAway === 0, JSON.stringify(card));
  // Show, tapped as a finger would once it's been drawn and stood still past the card tap guard's window.
  const before = await p.evaluate(({ parked }) => {
    const w = window.woodrail;
    // (Where the camera is: Show aims the blocker into the room above the card (`inRoom`), not at the target.)
    const c = w.camera.position;
    return { cam: [Math.round(c.x), Math.round(c.y), Math.round(c.z)] };
  }, setup);
  await tapButton(".engine-card .show-blocker");
  const flashing = await p.evaluate(({ parked }) => {
    const w = window.woodrail;
    const ids = w.sim.findCar(parked).train.cars.map((c) => c.id);
    // (Its shells' look: 3, flashed; TS-private, read here as the frame loop sets it.)
    return new Promise((done) => {
      const t0 = performance.now();
      const look = () => {
        const shown = ids.map((id) => w.trainView.cars.get(id)?.shown ?? -1);
        if (shown.every((v) => v === 3) || performance.now() - t0 > 20000) done({ shown, flourishes: w.flourishes.count });
        else requestAnimationFrame(look);
      };
      look();
    });
  }, setup);
  check("blocker: a tap on Show flashes the engine in the way", flashing.shown.every((v) => v === 3) && flashing.flourishes > 0, JSON.stringify(flashing));
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 }).catch(() => {});
  const there = await p.evaluate(({ parked }) => {
    const w = window.woodrail;
    const q = w.sim.findCar(parked).train.world[0];
    const v = new w.camera.position.constructor(q.x, q.y, q.z).project(w.camera);
    const card = document.querySelector(".engine-card").getBoundingClientRect();
    const sx = ((v.x + 1) / 2) * innerWidth;
    const sy = ((1 - v.y) / 2) * innerHeight;
    const c = w.camera.position;
    return { cam: [Math.round(c.x), Math.round(c.y), Math.round(c.z)], sx: Math.round(sx), sy: Math.round(sy), cardTop: Math.round(card.top), vw: innerWidth, open: !document.querySelector(".engine-card").hidden };
  }, setup);
  check("blocker: the camera glides to the engine in the way: on screen, above the card (still open)", Math.hypot(...there.cam.map((v, i) => v - before.cam[i])) > 20 && Math.abs(there.sx - there.vw / 2) < there.vw / 4 && there.sy > 0 && there.sy < there.cardTop && there.open, JSON.stringify({ before, there }));
  // The flash ends by itself: then nothing more is drawn.
  await p.waitForFunction(() => window.woodrail.flourishes.count === 0, null, { timeout: 60000 }).catch(() => {});
  await settled();
  await p.waitForTimeout(1000);
  await settled();
  const idle = await p.evaluate(async ({ parked }) => {
    const w = window.woodrail;
    const f0 = w.framesDrawn;
    await new Promise((r) => setTimeout(r, 5000));
    const ids = w.sim.findCar(parked).train.cars.map((c) => c.id);
    return { frames: w.framesDrawn - f0, shown: ids.map((id) => w.trainView.cars.get(id)?.shown ?? -1), flourishes: w.flourishes.count };
  }, setup);
  check("blocker: the flash ends by itself, and then 0 frames are drawn (paused, all still)", idle.frames === 0 && idle.shown.every((v) => v === 0) && idle.flourishes === 0, JSON.stringify(idle));
  // The fix, as the card says: the player taps the parked engine (shown above the card now) and its own Remove; the
  // line's train runs on and delivers.
  // (The Red train's card closed first: at 360 × 740 it covers the middle of the screen, where the engine is panned to.)
  await p.keyboard.press("Escape");
  await frames(p);
  await tapOn({ engine: setup.parked });
  const opened = await p.waitForFunction((parked) => window.woodrail.interaction.openEngineCarId === parked && !document.querySelector(".engine-card").hidden, setup.parked, { timeout: 30000 }).then(() => true, () => false);
  check("blocker: a tap on the parked engine opens its own card", opened, JSON.stringify(await p.evaluate(() => window.woodrail.interaction.openEngineCarId)));
  if (!opened) return;
  await p.waitForFunction(() => document.querySelector(".engine-card")?.getAnimations().every((a) => a.playState === "finished") ?? false, null, { timeout: 30000 }).catch(() => {});
  await tapButton(".engine-card .remove");
  const after = await p.evaluate(({ red, parked }) => {
    const w = window.woodrail;
    w.paused = false;
    const gone = !w.sim.findCar(parked);
    const goods = window.__blockRun(120);
    return { gone, goods, redOn: !!w.sim.findCar(red) };
  }, setup);
  check("blocker: the parked engine's own Remove takes it off; the line's train runs on and delivers logs to the sawmill", after.gone && after.redOn && after.goods >= 2, JSON.stringify(after));
}

/**
 * Issue #6: a train following another on one line keeps a visible gap while that one moves, about a wagon's length
 * (70 mm), and once it stops pulls up close behind it (the stop-short margin, 10 mm: the user's call). A straight run
 * with a buffer at each end; two trains on it running the same way, the first at half speed, the second catching it up
 * and following at the gap. The player taps the first and its card's Stop: the second eases in and stands about 10 mm
 * behind, held by it (not touching, not coupled), on the game's own sim.
 */
async function followGap(ctx, p, tapSel) {
  await p.keyboard.press("Escape");
  await p.setViewportSize({ width: 360, height: 740 });
  await frames(p);
  const setup = await p.evaluate(async () => {
    const w = window.woodrail;
    const { Layout, appendPiece, connectorRef } = await import("/src/track/index.ts");
    const { checkPlacement } = await import("/src/landscape/clearance.ts");
    // Harness shortcut (setup, not what's tested): the run worked out on a scratch layout and laid in one go, as the
    // player's pieces would be.
    const L = new Layout();
    const first = L.addPiece("straight-216", { x: 0, z: 0, heading: 0 });
    appendPiece(L, "buffer-turnback", false, connectorRef(first, 0));
    const ids = [first];
    for (let k = 1; k < 7; k++) ids.push(appendPiece(L, "straight-216", false, connectorRef(ids[k - 1], 1)));
    appendPiece(L, "buffer-turnback", false, connectorRef(ids[6], 1));
    let g = null;
    let turn = 0;
    const turned = (q, th) => ({ x: q.x * Math.cos(th) - q.z * Math.sin(th), z: q.x * Math.sin(th) + q.z * Math.cos(th), heading: q.heading + th });
    for (let k = 0; k < 4 && !g; k++) {
      turn = (k * Math.PI) / 2;
      const pts = (id) => { const q = turned(L.getPiece(id).pose, turn); return [0, 54, 108, 162, 216].map((d) => [q.x + d * Math.cos(q.heading), q.z + d * Math.sin(q.heading)]); };
      const ok = (x, z) =>
        [...L.pieceIds()].every((id) => {
          const q = L.getPiece(id);
          const t = turned(q.pose, turn);
          const c = checkPlacement(w.landscape, q.type, q.flipped, { x: x + t.x, z: z + t.z, heading: t.heading }, 0);
          return c.kind === "clear" || c.reason === "off-mat";
        });
      g = await window.__openGround([...L.pieceIds()].flatMap(pts), { pieceGap: 450, propGap: 350, ok });
    }
    if (!g) throw new Error(`no open ground for the run ${JSON.stringify(window.__openGroundLast ?? null)}`);
    const scratch = [...L.pieceIds()];
    const at = (q) => { const t = turned(q, turn); return { x: g.x + t.x, z: g.z + t.z, heading: t.heading }; };
    const run = w.editor().placeRun(scratch.map((id) => { const q = L.getPiece(id); return { type: q.type, pose: at(q.pose), y: 0, flipped: q.flipped }; }));
    const real = (id) => run[scratch.indexOf(id)];
    // Harness shortcut (setup): the trains put down in code, as the tray would, levers on.
    const put = (piece, s) => {
      const r = w.sim.addTrain(["engine", "timber", "timber"], { pieceId: real(piece), pathIndex: 0, reversed: false, s });
      if (r.kind !== "placed") throw new Error("no room for a train");
      const e = w.sim.getTrain(r.trainId).cars[0].id;
      w.sim.setLever(e, 1);
      return e;
    };
    const lead = put(ids[3], 200);
    const follower = put(ids[1], 100);
    // Harness shortcut (setup): the first runs at half speed, so the second catches it up (put back after the check).
    const top = w.sim.topSpeed;
    const leadTrain = w.sim.findCar(lead).train.id;
    window.__followTop = top;
    w.sim.topSpeed = (t) => (t.id === leadTrain ? 60 : top ? top(t) : 120);
    // Harness shortcut: the game's own sim ticks (as `Game.frame` runs them), run ahead of SwiftShader's few frames a
    // second. Notes the closest the follower's front came to the lead's back (their end faces, as the sim measures),
    // while the lead moved and in all.
    window.__followRun = (secs) => {
      const f = { x: 0, y: 0, z: 0 };
      const r = { x: 0, y: 0, z: 0 };
      let least = Infinity;
      let leastMoving = Infinity;
      for (let i = 0; i < secs * 120; i++) {
        w.sim.tick();
        w.sim.endFace(w.sim.findCar(follower).train, true, f);
        w.sim.endFace(w.sim.findCar(lead).train, false, r);
        const d = Math.hypot(f.x - r.x, f.z - r.z);
        least = Math.min(least, d);
        if (w.sim.findCar(lead).train.speed > 0) leastMoving = Math.min(leastMoving, d);
      }
      w.invalidate();
      const ft = w.sim.findCar(follower).train;
      const k = (x) => Math.round(x * 10) / 10;
      return { least: k(least), leastMoving: k(leastMoving), gap: k(Math.hypot(f.x - r.x, f.z - r.z)), speeds: [lead, follower].map((e) => Math.round(w.sim.findCar(e).train.speed)), held: w.sim.heldHow(ft.id), trains: w.sim.trainCount };
    };
    // (Both running: the follower catches up and follows.)
    const following = window.__followRun(8);
    w.paused = true;
    w.invalidate();
    return { lead, follower, following };
  });
  check("follow (#6): following a moving train, the follower keeps a visible gap (66–74 mm, never closer)", setup.following.leastMoving >= 66 && setup.following.gap >= 66 && setup.following.gap <= 74 && setup.following.speeds.every((v) => v === 60), JSON.stringify(setup.following));
  // The player taps the first train, and its card's Stop. (Paused while tapping: the game's frames would run it on.)
  const { tapOn, tapButton } = mapHelpers(p);
  await tapOn({ engine: setup.lead });
  await p.waitForFunction(() => !document.querySelector(".engine-card").hidden, null, { timeout: 30000 }).catch(() => {});
  const goSaid = await p.evaluate(() => document.querySelector(".engine-card .go")?.title ?? null);
  await tapButton(".engine-card .go");
  const lever = await p.evaluate((e) => { const f = window.woodrail.sim.findCar(e); return f.train.cars[f.index].lever; }, setup.lead);
  check("follow: the lead's card Stop turns its lever off", goSaid === "Stop" && lever === 0, JSON.stringify({ goSaid, lever }));
  // Ten seconds on: the lead has stopped; the follower pulled up close behind and stands there, held by it.
  const after = await p.evaluate(() => {
    const r = window.__followRun(10);
    window.woodrail.sim.topSpeed = window.__followTop;
    return r;
  });
  check("follow (#6): once the train ahead stops, the follower pulls up close behind it (8–14 mm, never touching), held by it, not coupled", after.speeds.every((v) => v === 0) && after.gap >= 8 && after.gap <= 14 && after.least >= 8 && after.held === "follow" && after.trains >= 2, JSON.stringify(after));
  await p.keyboard.press("Escape");
}

/**
 * Stuck, and the player's fix (routing §16 Q3: nothing turns a train back short of the end of the track). Two trains on
 * one line head on along single track: a passing loop laid in the middle but for one straight of its side road, so no
 * loop yet. The line has room for one: the second is held at its end, the first comes up to it and stands. Neither
 * turns back: both stand, and the first's card says it's stuck and what to do ("… Add a passing loop"), in two
 * lines on a 360 px phone. The player drags the missing straight out of the tray into the gap: the loop is whole, both
 * are let run, they pass at the loop and deliver logs to the sawmill.
 *
 * `lines`: the same, the two trains on two lines (single-line working across lines, sections.ts): neither is held (each
 * line has room for its one train), each waits at its end of the line for the other's, both stuck in each other's way;
 * the first's card says so and that a passing loop lets them pass ("… Add a passing loop here"). The player lays the
 * loop's missing straight from the tray, and the two lines' trains meet at the loop, pass, and both deliver.
 */
/**
 * The view the stuck groups look at the gap from: the heading and tilt the suite's own view has when they run alone,
 * where the tray's straight seats in the gap. Run after `routes` (the whole suite, as at the gate) the view kept the
 * heading and tilt that group left it at, and the straight dragged in didn't seat (2026-11-05: 43/47).
 */
const STUCK_VIEW = { theta: -1.166, phi: 0.95 };

async function stuckHeadOn(ctx, p, tapSel, lines = false) {
  const tag = lines ? "stuck-lines" : "stuck";
  await p.keyboard.press("Escape");
  await p.setViewportSize({ width: 360, height: 740 });
  await frames(p);
  const setup = await p.evaluate(async ([two, view]) => {
    const w = window.woodrail;
    const { Layout, appendPiece, connectorRef } = await import("/src/track/index.ts");
    const { loopOn } = await import("/src/economy/loop-fixtures.ts");
    const { editLine, joinLine } = await import("/src/game/lines.ts");
    const { frameDistance } = await import("/src/game/camera-director.ts");
    // Harness shortcut (setup, not what's tested): QA's N1 line (a forest, two straights, a passing loop, two straights,
    // a sawmill, a turnback buffer at each end) worked out on a scratch layout and laid in one go, as the player's
    // pieces would be; all but the loop's side straight, which the player lays below.
    const { checkPlacement } = await import("/src/landscape/clearance.ts");
    const L = new Layout();
    const a = L.addPiece("depot-forest", { x: 0, z: 0, heading: 0 });
    appendPiece(L, "buffer-turnback", false, connectorRef(a, 0));
    const chain = (n, from) => { const ids = []; for (let k = 0; k < n; k++) { ids.push(appendPiece(L, "straight-216", false, from)); from = connectorRef(ids[k], 1); } return ids; };
    const west = chain(2, connectorRef(a, 1));
    const loop = loopOn(L, connectorRef(west[1], 1), ["straight-216", "straight-216"], ["straight-216"]);
    const east = chain(2, connectorRef(loop.s2, 0));
    const b = appendPiece(L, "depot-sawmill", false, connectorRef(east[1], 1));
    appendPiece(L, "buffer-turnback", false, connectorRef(b, 1));
    const gap = loop.side[1];
    // (Open, flat ground for the line, anywhere the view can go (`__openGround`), the run turned any of four ways; the
    // gap on the land itself, where the player can lay track: the table past the land's edge may take the rest.)
    const scratch = [...L.pieceIds()].filter((id) => id !== gap);
    let g = null;
    let turn = 0;
    // (Searched from the middle of where the view can go, not from wherever the groups before left the view: run after
    // `routes`, the view elsewhere, the line went to the land's edge and the tray's straight didn't snap there, 2026-11-05.)
    const bounds = w.director.bounds;
    const from = { x: (bounds.x0 + bounds.x1) / 2, z: (bounds.z0 + bounds.z1) / 2 };
    const turned = (q, th) => ({ x: q.x * Math.cos(th) - q.z * Math.sin(th), z: q.x * Math.sin(th) + q.z * Math.cos(th), heading: q.heading + th });
    for (let k = 0; k < 4 && !g; k++) {
      turn = (k * Math.PI) / 2;
      const pts = (id) => { const q = turned(L.getPiece(id).pose, turn); return [0, 54, 108, 162, 216].map((d) => [q.x + d * Math.cos(q.heading), q.z + d * Math.sin(q.heading)]); };
      // (Each piece where it'd go clear, or past the mat's edge (the table); the gap's straight clear, on the land.)
      const ok = (x, z) =>
        [...L.pieceIds()].every((id) => {
          const q = L.getPiece(id);
          const t = turned(q.pose, turn);
          const c = checkPlacement(w.landscape, q.type, q.flipped, { x: x + t.x, z: z + t.z, heading: t.heading }, 0);
          return c.kind === "clear" || (id !== gap && c.reason === "off-mat");
        });
      g = await window.__openGround([...L.pieceIds()].flatMap(pts), { pieceGap: 450, propGap: 350, onLand: pts(gap), ok, from });
    }
    if (!g) throw new Error("no open ground for the line, its gap on the land");
    const at = (q) => { const t = turned(q, turn); return { x: g.x + t.x, z: g.z + t.z, heading: t.heading }; };
    const gapPiece = { pose: at(L.getPiece(gap).pose) };
    const run = w.editor().placeRun(scratch.map((id) => { const q = L.getPiece(id); return { type: q.type, pose: at(q.pose), y: 0, flipped: q.flipped }; }));
    const real = (id) => run[scratch.indexOf(id)];
    const depot = (id, role) => w.economy.depotAtPiece(id) ?? w.economy.addDepot(role, id);
    const forest = depot(real(a), "forest");
    const sawmill = depot(real(b), "sawmill");
    // Harness shortcut (setup): the trains put down and joined to one line in code, as the tray and the card's line
    // would; the second comes on a moment after the first, so it's the newest (the one held).
    const put = (piece, s, reversed, next, lineId) => {
      const r = w.sim.addTrain(["engine", "timber", "timber"], { pieceId: real(piece), pathIndex: 0, reversed, s });
      if (r.kind !== "placed") throw new Error("no room for a train");
      const e = w.sim.getTrain(r.trainId).cars[0].id;
      w.sim.setLever(e, 1);
      const line = lineId === undefined ? editLine(w.economy, e, (st) => st.push({ depotId: forest.id, action: "auto" }, { depotId: sawmill.id, action: "auto" })) : joinLine(w.economy, e, lineId);
      w.economy.routeOf(e).next = next;
      return { e, lineId: line.id };
    };
    const first = put(west[0], 200, false, 1);
    // Harness shortcut: the game's own sim and economy ticks (as `Game.frame` runs them), run ahead of SwiftShader's
    // few frames a second; the forest kept stocked (its logs aren't what's tested). Counts logs unloaded at the sawmill,
    // and each train's arrivals there.
    const { PILE_CAP } = await import("/src/economy/constants.ts");
    const { CARGO } = await import("/src/economy/cargo.ts");
    window.__stuckRun = (secs, E) => {
      let goods = 0;
      const at = {};
      const was = {};
      for (let i = 0; i < secs * 120; i++) {
        const f = w.economy.depot(forest.id);
        if (f && i % 120 === 0) f.piles[CARGO.log.index] = PILE_CAP;
        w.sim.tick();
        w.economy.tick();
        for (const ev of w.economy.drainEvents()) if (ev.kind === "unloaded" && ev.depotId === sawmill.id) goods++;
        for (const e of E ?? []) {
          const r = w.economy.routeOf(e);
          const here = !!r?.at && r.stops[r.next % r.stops.length]?.depotId === sawmill.id;
          if (here && !was[e]) at[e] = (at[e] ?? 0) + 1;
          was[e] = here;
        }
      }
      w.invalidate();
      return { goods, at };
    };
    window.__stuckRun(1);
    const second = put(east[0], 200, true, 0, two ? undefined : first.lineId);
    // (What the player's told: the real toasts, recorded on their way.)
    window.__stuckSaid = [];
    // (Wrapped once: a second run's wrapper round the first's would count each toast twice.)
    if (!w.hud.__stuckSaid) {
      const toast = w.hud.toast.bind(w.hud);
      w.hud.toast = (m, ...rest) => (window.__stuckSaid.push(m), toast(m, ...rest));
      w.hud.__stuckSaid = true;
    }
    // Where the gap is: its straight's middle, on the ground.
    const q = gapPiece.pose;
    const mid = { x: q.x + Math.cos(q.heading) * 108, z: q.z + Math.sin(q.heading) * 108, heading: q.heading };
    w.director.glideTo(w.controls.target.clone().set(mid.x, 0, mid.z), frameDistance(1400, w.camera.fov, w.camera.aspect), { duration: 0.3, theta: view.theta, phi: view.phi });
    return { E: [first.e, second.e], mid, c1: real(loop.side[0]), c2: real(loop.side[2]), sawmill: sawmill.id };
  }, [lines, STUCK_VIEW]);
  // A minute on: the second is held for room, the first stands short of it; neither turned back; stalls say so.
  const stood = await p.evaluate(({ E }) => {
    const w = window.woodrail;
    const run = window.__stuckRun(60, E);
    return {
      run,
      speeds: E.map((e) => Math.round(w.sim.findCar(e).train.speed)),
      turns: E.map((e) => w.sim.findCar(e).train.lastTurn?.cause ?? null),
      held: E.map((e) => w.economy.sections.heldForRoom(e)),
      stuck: E.map((e) => w.economy.stalls.stuckOf(e)?.kind ?? null),
    };
  }, setup);
  if (lines) check("stuck-lines: two lines' trains head on, no loop: both stand, neither turns back nor is held, each stuck in the other's way", stood.speeds.every((v) => v === 0) && stood.turns.every((c) => c === null || c === "buffer") && stood.held.every((h) => !h) && stood.stuck.every((k) => k === "in-way") && stood.run.goods === 0, JSON.stringify(stood));
  else check("stuck: two trains head on, one line, no loop: both stand, neither turns back (the second held, the first stuck: too many trains)", stood.speeds.every((v) => v === 0) && stood.turns.every((c) => c === null || c === "buffer") && stood.held[1] && !stood.held[0] && stood.stuck[0] === "too-many" && stood.run.goods === 0, JSON.stringify(stood));
  // Its card, opened by a tap on it: stuck, and what to do, in two lines at 360 px. (Paused while it's read: the game's
  // own frames would run the sim on meanwhile.)
  await p.evaluate(() => {
    window.woodrail.paused = true;
    window.woodrail.invalidate();
  });
  const { tapOn } = mapHelpers(p);
  await tapOn({ engine: setup.E[0] });
  await p.waitForFunction(() => /^Stuck/.test(document.querySelector(".engine-card .engine-status")?.textContent ?? ""), null, { timeout: 30000 }).catch(() => {});
  // (Measured once the card has popped in: `card-in` scales it from 0.96, and under SwiftShader's slow frames a box
  // read mid-way is 0.96 of its size, 42 px for a 44 px button.)
  await p.waitForFunction(() => document.querySelector(".engine-card")?.getAnimations().every((a) => a.playState === "finished") ?? false, null, { timeout: 30000 }).catch(() => {});
  const card = await p.evaluate(() => {
    const s = document.querySelector(".engine-card .engine-status");
    const one = s.cloneNode(false);
    one.textContent = "Line";
    one.style.visibility = "hidden";
    s.after(one);
    const lh = one.getBoundingClientRect().height;
    one.remove();
    const r = s.getBoundingClientRect();
    return { said: s.textContent, lines: Math.round(r.height / lh), left: r.left, right: r.right, vw: innerWidth };
  });
  const fixSaid = lines ? /^Stuck: (the train on the [A-Za-z]+ line|another train) is in the way\. Add a passing loop here$/.test(card.said) : card.said === "Stuck: this line has a train too many. Add a passing loop, or remove a train";
  check(`${tag}: the first's card says it's stuck and the fix, in two lines at 360 px`, fixSaid && card.lines <= 2 && card.left >= 0 && card.right <= card.vw, JSON.stringify(card));
  // (The once-ever head-on tip, if it came with this stall: what works, a passing loop; no signals needed.)
  if (lines) {
    const tips = await p.evaluate(() => window.__stuckSaid.filter((m) => /^Trains met head on/.test(m)));
    check("stuck-lines: the head-on tip, if told, says a passing loop lets trains pass", tips.every((m) => m === "Trains met head on. A passing loop lets trains pass"), JSON.stringify(tips));
  }
  await p.keyboard.press("Escape");
  await p.evaluate(() => {
    window.woodrail.paused = false;
  });
  // The player's fix: the loop's missing straight, dragged out of the tray (the Straight shelf) by touch and let go
  // over the gap, the piece held its lift above the finger (`TOUCH_LIFT_PX`, 56 px). Every CDP event stamped after the
  // last, the touchEnd too.
  const cdp = await ctx.newCDPSession(p);
  let stamp = Date.now() / 1000;
  const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }], timestamp: (stamp += 0.016) });
  // (The Straight shelf, unless it's open already: left open by the run before, stuck then stuck-lines.)
  if (!(await p.evaluate(() => !!document.querySelector('.scroller .tray-item[data-key="piece:straight-216"]')))) {
    // (Another shelf left open by the run before, the wye's Switch shelf: openShelf goes Back to the shelves first.)
    await openShelf(p, tapSel, "Straight");
  }
  const item = await p.evaluate(() => {
    const e = document.querySelector('.scroller .tray-item[data-key="piece:straight-216"]');
    if (!e) return null;
    e.scrollIntoView({ inline: "center" });
    const r = e.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  });
  if (!item) throw new Error("no straight-216 in the Straight shelf");
  // (The view back on the gap, a little above the middle of the screen: opening the card panned to the engine, and a
  // drag near the screen's edge pans the view.)
  await p.evaluate(([m, v]) => {
    const w = window.woodrail;
    w.director.glideTo(w.controls.target.clone().set(m.x, 0, m.z), 1200, { duration: 0.2, theta: v.theta, phi: v.phi });
  }, [setup.mid, STUCK_VIEW]);
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
  await frames(p);
  const target = await p.evaluate((m) => {
    const w = window.woodrail;
    const c = new w.camera.position.constructor(m.x, 0, m.z).project(w.camera);
    return [((c.x + 1) / 2) * innerWidth, ((1 - c.y) / 2) * innerHeight + 56];
  }, setup.mid);
  const before = await p.evaluate(() => {
    const h = window.woodrail.hud;
    window.__dropSaid = [];
    const refuse = h.setRefusal.bind(h);
    h.setRefusal = (m, ...a) => (m && window.__dropSaid.push(m), refuse(m, ...a));
    return window.woodrail.layout.pieceCount;
  });
  await touch("touchStart", item[0], item[1]);
  for (let k = 1; k <= 20; k++) await touch("touchMove", item[0] + ((target[0] - item[0]) * k) / 20, item[1] + ((target[1] - item[1]) * k) / 20);
  // (Held over the gap, the finger nudged as a player's would, by what's seen: the ghost's middle onto the gap's, till
  // it seats there, joined at both ends.)
  let finger = [...target];
  let holding = null;
  for (let k = 0; k < 10; k++) {
    await touch("touchMove", finger[0], finger[1]);
    await frames(p);
    holding = await p.evaluate((m) => {
      const w = window.woodrail;
      const mode = w.interaction.mode;
      if (!mode.pose) return { mode: mode.kind };
      const q = mode.pose;
      const c = { x: q.x + 108 * Math.cos(q.heading), z: q.z + 108 * Math.sin(q.heading) };
      const px = (v) => { const r = new w.camera.position.constructor(v.x, 0, v.z).project(w.camera); return [((r.x + 1) / 2) * innerWidth, ((1 - r.y) / 2) * innerHeight]; };
      return { mode: mode.kind, snap: mode.snap?.kind ?? null, off: Math.hypot(c.x - m.x, c.z - m.z), ghost: px(c), gap: px(m) };
    }, setup.mid);
    if (!holding.ghost) break;
    if (holding.snap === "snapped" && holding.off < 5) break;
    finger = [finger[0] + holding.gap[0] - holding.ghost[0], finger[1] + holding.gap[1] - holding.ghost[1]];
  }
  await touch("touchEnd", 0, 0);
  await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  await frames(p);
  const laid = await p.evaluate(({ c1, c2 }) => {
    const w = window.woodrail;
    // (The loop whole: the curves either side of the gap each joined at both ends.)
    const joined = (id) => [0, 1].every((c) => w.layout.joinedConnector(id * 8 + c) !== -1);
    return { pieces: w.layout.pieceCount, whole: joined(c1) && joined(c2), said: window.__dropSaid };
  }, setup);
  check(`${tag}: the missing straight dragged from the tray closes the loop`, laid.pieces === before + 1 && laid.whole, JSON.stringify({ before, ...laid, holding, item, target, mid: setup.mid }));
  // With the loop whole the line has room for both: they're let run, pass at the loop and deliver.
  const after = await p.evaluate(({ E }) => {
    const w = window.woodrail;
    const run = window.__stuckRun(240, E);
    return { run, held: E.map((e) => w.economy.sections.heldForRoom(e)), stuck: w.economy.stalls.count, turns: E.map((e) => w.sim.findCar(e).train.lastTurn?.cause ?? null) };
  }, setup);
  check(`${tag}: loop laid, both run, pass at the loop and deliver logs to the sawmill (none stuck)`, after.run.goods >= 4 && setup.E.every((e) => (after.run.at[e] ?? 0) >= 1) && after.held.every((h) => !h) && after.stuck === 0, JSON.stringify(after));
}

/**
 * Tight curves round (the user: "auto-place for tight curves seems broken": the next tight curve waited at a station
 * curve's open end loose, unjoined, turned as the camera faces). A tight curve dragged out of the Curve shelf by touch
 * and dropped on open ground; then the next waits at its free end, seated there, and each tap on it puts one down
 * joined, turning on round: eight close a ring, every joint joined. Each hand (the tray's Flip for the second ring).
 */
async function tightCurves(ctx, p, tapSel) {
  await p.keyboard.press("Escape");
  await frames(p);
  const cdp = await ctx.newCDPSession(p);
  let stamp = Date.now() / 1000;
  const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }], timestamp: (stamp = Math.max(stamp + 0.016, Date.now() / 1000)) });
  const screenOf = (v) => p.evaluate((v) => { const w = window.woodrail; const c = new w.camera.position.constructor(v.x, v.y ?? 0, v.z).project(w.camera); return [((c.x + 1) / 2) * innerWidth, ((1 - c.y) / 2) * innerHeight]; }, v);
  const settled = () => p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 30000))]));
  for (const hand of ["left", "right"]) {
    // (The Curve shelf, unless it's open already.)
    if (!(await p.evaluate(() => !!document.querySelector('.scroller .tray-item[data-key="piece:curve-small"]')))) {
      await openShelf(p, tapSel, "Curve");
    }
    // The second ring mirrored: the tray's Flip, tapped.
    if ((hand === "right") !== (await p.evaluate(() => window.woodrail.interaction.trayFlipped))) await tapSel(".tray-flip");
    // Open ground for a ring (radius 90 mm about its middle), clear of track and models; the view on it, close.
    const spot = await p.evaluate(async () => {
      const ring = [];
      // (The ring lies within 200 mm of the first curve, whichever way it turns.)
      for (const r of [100, 200, 260]) for (let a = 0; a < 16; a++) ring.push([Math.round(r * Math.cos((a * Math.PI) / 8)), Math.round(r * Math.sin((a * Math.PI) / 8))]);
      return window.__openGround([[0, 0], ...ring], { pieceGap: 400, propGap: 300, onMat: true });
    });
    if (!spot) throw new Error("no open ground for a ring of tight curves");
    await p.evaluate((s) => { const w = window.woodrail; w.director.glideTo(w.controls.target.clone().set(s.x, 0, s.z), 700, { duration: 0.2 }); }, spot);
    await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
    await frames(p);
    const item = await p.evaluate(() => {
      const e = document.querySelector('.scroller .tray-item[data-key="piece:curve-small"]');
      if (!e) return null;
      e.scrollIntoView({ inline: "center" });
      const r = e.getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    });
    if (!item) throw new Error("no tight curve in the Curve shelf");
    const before = await p.evaluate(() => [...window.woodrail.layout.pieceIds()]);
    // The first, dragged out by touch and let go on the open ground (the piece held its lift above the finger).
    const target = await screenOf({ x: spot.x, z: spot.z });
    await touch("touchStart", item[0], item[1]);
    for (let k = 1; k <= 16; k++) await touch("touchMove", item[0] + ((target[0] - item[0]) * k) / 16, item[1] + ((target[1] + 56 - item[1]) * k) / 16);
    await frames(p);
    await touch("touchEnd", 0, 0);
    await settled();
    await frames(p);
    const laid = () => p.evaluate((before) => {
      const w = window.woodrail;
      const ids = [...w.layout.pieceIds()].filter((i) => !before.includes(i) && w.layout.getPiece(i).type === "curve-small");
      return { ids, open: ids.flatMap((id) => [0, 1].filter((c) => w.layout.joinedConnector(id * 8 + c) === -1).map((c) => `${id}.${c}`)) };
    }, before);
    const first = await laid();
    check(`tight-curves (${hand}): a tight curve dragged out by touch goes down on open ground`, first.ids.length === 1, JSON.stringify({ first, item, target }));
    if (first.ids.length !== 1) continue;
    // Then the next waits at its free end, seated there: a tap on it puts it down, joined. Seven more close the ring.
    const waits = [];
    for (let k = 0; k < 7; k++) {
      // (The view on where it waits, as a player pans to it: the ring runs out of view.)
      await p.evaluate(() => { const w = window.woodrail; const a = w.interaction.previewAt; if (a) w.director.glideTo(w.controls.target.clone().set(a.x, 0, a.z), w.camera.position.distanceTo(w.controls.target), { duration: 0.1 }); });
      await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
      await frames(p);
      const g = await p.evaluate(() => {
        const w = window.woodrail;
        const m = w.interaction.preview;
        if (!m || !w.interaction.previewAt) return null;
        const v = w.interaction.previewAt.clone().project(w.camera);
        const at = [((v.x + 1) / 2) * innerWidth, ((1 - v.y) / 2) * innerHeight];
        const e = document.elementFromPoint(at[0], at[1]);
        return { visible: m.ghost.visible, snap: m.snap.kind, blocked: m.blocked ?? null, at, under: e === w.canvas ? "map" : e ? `${e.tagName}.${e.className}` : null };
      });
      if (!g?.visible) {
        waits.push(g && { snap: g.snap, blocked: g.blocked });
        break;
      }
      const n0 = (await laid()).ids.length;
      // (A tap: lifted 0.1 s on, by its own stamp. Stamped as sent, the lift could read as a 1.2 s press on software GL,
      // where the frame drawn on the touch holds up the next event: the ghost then went down on every other tap.)
      await touch("touchStart", g.at[0], g.at[1]);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: (stamp += 0.1) });
      await settled();
      await frames(p);
      waits.push({ snap: g.snap, blocked: g.blocked, at: g.at.map(Math.round), under: g.under, added: (await laid()).ids.length - n0 });
    }
    const ring = await laid();
    check(`tight-curves (${hand}): the next tight curve waits at the free end seated there (not loose), and each tap on it puts one down`, waits.length === 7 && waits.every((g) => g?.snap === "snapped" && !g.blocked && g.added === 1), JSON.stringify(waits));
    check(`tight-curves (${hand}): seven taps on it close a ring of eight tight curves, every joint joined`, ring.ids.length === 8 && ring.open.length === 0, JSON.stringify(ring));
    await p.keyboard.press("Escape");
    // (This ring taken up for the next: the step's own clean-up takes what's left.)
    await p.evaluate((ids) => { const w = window.woodrail; for (const id of ids) if (w.layout.getPiece(id)) w.editor().remove(id); w.invalidate(); }, ring.ids);
  }
  // (Back to the hand pieces came out with.)
  if (await p.evaluate(() => window.woodrail.interaction.trayFlipped)) await tapSel(".tray-flip");
}

/**
 * Route keep (the user: a planks train found with no route after a loop was laid at the end of its line, two routed
 * lines sharing the track). Two lines' trains, Red and Blue, both forest → sawmill over one passing loop, the sawmill
 * at the line's open end. The player lays a straight on at the sawmill's end from the tray (by touch), then taps Undo,
 * then redoes it (Ctrl+Shift+Z: Redo is a wide-screen button): both trains keep their lines and both stops. The
 * sawmill taken up, its train's card says so by name ("Sawmill was taken up, so it's off the route"), never a "?";
 * Undo brings it back. Payoff: both trains go on delivering logs to the sawmill.
 */
async function routeKeep(ctx, p, tapSel) {
  await p.keyboard.press("Escape");
  await p.setViewportSize({ width: 360, height: 740 });
  await frames(p);
  // (The view it drags in is the stuck groups' (`STUCK_VIEW`): left as earlier groups had it, the straight from the tray
  // didn't seat by the sawmill in the full run (2026-11-05, claude/dead-end-block: 75/78; 5/5 alone).)
  const setup = await p.evaluate(async (view) => {
    const w = window.woodrail;
    const { Layout, appendPiece, connectorRef } = await import("/src/track/index.ts");
    const { loopOn } = await import("/src/economy/loop-fixtures.ts");
    const { editLine } = await import("/src/game/lines.ts");
    const { frameDistance } = await import("/src/game/camera-director.ts");
    const { checkPlacement } = await import("/src/landscape/clearance.ts");
    // Harness shortcut (setup, not what's tested): the line worked out on a scratch layout and laid in one go, as the
    // player's pieces would be; the straight past the sawmill (`more`) is the one the player lays below.
    // (The straight the player lays (`more`) is on the loop's other road, next to the sawmill there: as in stuck's
    // run, the line lies mostly past the land's edge with that road on the land.)
    const L = new Layout();
    const a = L.addPiece("depot-forest", { x: 0, z: 0, heading: 0 });
    appendPiece(L, "buffer-turnback", false, connectorRef(a, 0));
    const chain = (n, from) => { const ids = []; for (let k = 0; k < n; k++) { ids.push(appendPiece(L, "straight-216", false, from)); from = connectorRef(ids[k], 1); } return ids; };
    const west = chain(2, connectorRef(a, 1));
    const loop = loopOn(L, connectorRef(west[1], 1), ["straight-216", "straight-216", "straight-216"], ["straight-216", "depot-sawmill"]);
    const east = chain(2, connectorRef(loop.s2, 0));
    appendPiece(L, "buffer-turnback", false, connectorRef(east[1], 1));
    const more = loop.side[1];
    const b = loop.side[2];
    let g = null;
    let turn = 0;
    // (Searched from the middle of where the view can go, and framed at the suite's own heading and tilt, not wherever
    // the groups before left the view: as the stuck groups (STUCK_VIEW). Run after them, the tray's straight dropped
    // beside the sawmill laid nothing, 2026-11-05.)
    const bounds = w.director.bounds;
    const from = { x: (bounds.x0 + bounds.x1) / 2, z: (bounds.z0 + bounds.z1) / 2 };
    const turned = (q, th) => ({ x: q.x * Math.cos(th) - q.z * Math.sin(th), z: q.x * Math.sin(th) + q.z * Math.cos(th), heading: q.heading + th });
    for (let k = 0; k < 4 && !g; k++) {
      turn = (k * Math.PI) / 2;
      const pts = (id) => { const q = turned(L.getPiece(id).pose, turn); return [0, 54, 108, 162, 216].map((d) => [q.x + d * Math.cos(q.heading), q.z + d * Math.sin(q.heading)]); };
      const ok = (x, z) =>
        [...L.pieceIds()].every((id) => {
          const q = L.getPiece(id);
          const t = turned(q.pose, turn);
          const c = checkPlacement(w.landscape, q.type, q.flipped, { x: x + t.x, z: z + t.z, heading: t.heading }, 0);
          return c.kind === "clear" || (id !== more && c.reason === "off-mat");
        });
      g = await window.__openGround([...L.pieceIds()].flatMap(pts), { pieceGap: 450, propGap: 350, onLand: pts(more), ok, from });
    }
    if (!g) {
      // (Why not, for the record: with only the clear points, then the land too.)
      const pts = (id) => { const q = L.getPiece(id).pose; return [0, 54, 108, 162, 216].map((d) => [q.x + d * Math.cos(q.heading), q.z + d * Math.sin(q.heading)]); };
      const a1 = await window.__openGround([...L.pieceIds()].flatMap(pts), { pieceGap: 450, propGap: 350 });
      const a2 = await window.__openGround([...L.pieceIds()].flatMap(pts), { pieceGap: 450, propGap: 350, onLand: pts(more) });
      throw new Error(`no open ground for the line, its piece by the sawmill on the land (${JSON.stringify({ a1, a2, bounds: w.director.bounds })})`);
    }
    const scratch = [...L.pieceIds()].filter((id) => id !== more);
    const at = (q) => { const t = turned(q, turn); return { x: g.x + t.x, z: g.z + t.z, heading: t.heading }; };
    const run = w.editor().placeRun(scratch.map((id) => { const q = L.getPiece(id); return { type: q.type, pose: at(q.pose), y: 0, flipped: q.flipped }; }));
    const real = (id) => run[scratch.indexOf(id)];
    const depot = (id, role) => w.economy.depotAtPiece(id) ?? w.economy.addDepot(role, id);
    const forest = depot(real(a), "forest");
    const sawmill = depot(real(b), "sawmill");
    // Harness shortcut (setup): the two trains put down and each given its line in code, as the tray and "Plan a
    // route" would (the routes check taps that path).
    const put = (piece, s, reversed, next) => {
      const r = w.sim.addTrain(["engine", "timber", "timber"], { pieceId: real(piece), pathIndex: 0, reversed, s });
      if (r.kind !== "placed") throw new Error("no room for a train");
      const e = w.sim.getTrain(r.trainId).cars[0].id;
      w.sim.setLever(e, 1);
      editLine(w.economy, e, (st) => st.push({ depotId: forest.id, action: "auto" }, { depotId: sawmill.id, action: "auto" }));
      w.economy.routeOf(e).next = next;
      return e;
    };
    // (One each end of the line: the sawmill is reached from the east end till the loop is whole, then either way.)
    const E = [put(west[0], 200, false, 1), put(east[0], 200, true, 0)];
    // Harness shortcut: the game's own sim and economy ticks (as `Game.frame` runs them), run ahead of SwiftShader's
    // few frames a second; the forest kept stocked (its logs aren't what's tested).
    const { PILE_CAP } = await import("/src/economy/constants.ts");
    const { CARGO } = await import("/src/economy/cargo.ts");
    window.__keepRun = (secs) => {
      let goods = 0;
      const came = {};
      const was = {};
      for (let i = 0; i < secs * 120; i++) {
        const f = w.economy.depot(forest.id);
        if (f && i % 120 === 0) f.piles[CARGO.log.index] = PILE_CAP;
        w.sim.tick();
        w.economy.tick();
        for (const ev of w.economy.drainEvents()) if (ev.kind === "unloaded" && ev.depotId === sawmill.id) goods++;
        for (const e of E) {
          const r = w.economy.routeOf(e);
          const here = !!r?.at && r.stops[r.next % r.stops.length]?.depotId === sawmill.id;
          if (here && !was[e]) came[e] = (came[e] ?? 0) + 1;
          was[e] = here;
        }
      }
      w.invalidate();
      return { goods, came };
    };
    // Both trains on their lines, each with both its stops.
    // (A line's name and its stop count, "Blue line:2". Lines stand alone, so a full run's earlier groups leave their
    // trainless lines on this shared page and these get the next free names, "Blue line 2".)
    window.__keepLines = () => E.map((e) => { const id = w.economy.lineIdOf.get(e); const l = w.economy.lines.get(id); return `${l?.name ?? "none"}:${w.economy.routeOf(e)?.stops.length ?? 0}`; });
    window.__keepRun(20);
    const q = at(L.getPiece(more).pose);
    const mid = { x: q.x + Math.cos(q.heading) * 108, z: q.z + Math.sin(q.heading) * 108 };
    w.director.glideTo(w.controls.target.clone().set(mid.x, 0, mid.z), frameDistance(1400, w.camera.fov, w.camera.aspect), { duration: 0.3, theta: view.theta, phi: view.phi });
    return { E, mid, sawmill: sawmill.id, sawmillPiece: real(b) };
  }, STUCK_VIEW);
  const lines0 = await p.evaluate(() => window.__keepLines());
  // The player lays the straight on at the sawmill's open end: dragged out of the Straight shelf by touch (as stuck's
  // missing straight), held its lift above the finger, nudged by what's seen till it seats there.
  const cdp = await ctx.newCDPSession(p);
  let stamp = Date.now() / 1000;
  const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }], timestamp: (stamp += 0.016) });
  if (!(await p.evaluate(() => !!document.querySelector('.scroller .tray-item[data-key="piece:straight-216"]')))) {
    await openShelf(p, tapSel, "Straight");
  }
  const item = await p.evaluate(() => {
    const e = document.querySelector('.scroller .tray-item[data-key="piece:straight-216"]');
    if (!e) return null;
    e.scrollIntoView({ inline: "center" });
    const r = e.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  });
  if (!item) throw new Error("no straight-216 in the Straight shelf");
  await p.evaluate(([m, v]) => {
    const w = window.woodrail;
    w.paused = true;
    w.director.glideTo(w.controls.target.clone().set(m.x, 0, m.z), 1200, { duration: 0.2, theta: v.theta, phi: v.phi });
  }, [setup.mid, STUCK_VIEW]);
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
  await frames(p);
  const target = await p.evaluate((m) => {
    const w = window.woodrail;
    const c = new w.camera.position.constructor(m.x, 0, m.z).project(w.camera);
    return [((c.x + 1) / 2) * innerWidth, ((1 - c.y) / 2) * innerHeight + 56];
  }, setup.mid);
  const before = await p.evaluate(() => window.woodrail.layout.pieceCount);
  await touch("touchStart", item[0], item[1]);
  for (let k = 1; k <= 20; k++) await touch("touchMove", item[0] + ((target[0] - item[0]) * k) / 20, item[1] + ((target[1] - item[1]) * k) / 20);
  let finger = [...target];
  for (let k = 0; k < 10; k++) {
    await touch("touchMove", finger[0], finger[1]);
    await frames(p);
    const holding = await p.evaluate((m) => {
      const w = window.woodrail;
      const mode = w.interaction.mode;
      if (!mode.pose) return { mode: mode.kind };
      const q = mode.pose;
      const c = { x: q.x + 108 * Math.cos(q.heading), z: q.z + 108 * Math.sin(q.heading) };
      const px = (v) => { const r = new w.camera.position.constructor(v.x, 0, v.z).project(w.camera); return [((r.x + 1) / 2) * innerWidth, ((1 - r.y) / 2) * innerHeight]; };
      return { snap: mode.snap?.kind ?? null, off: Math.hypot(c.x - m.x, c.z - m.z), ghost: px(c), gap: px(m) };
    }, setup.mid);
    if (!holding.ghost) break;
    if (holding.snap === "snapped" && holding.off < 5) break;
    finger = [finger[0] + holding.gap[0] - holding.ghost[0], finger[1] + holding.gap[1] - holding.ghost[1]];
  }
  await touch("touchEnd", 0, 0);
  await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  await frames(p);
  const laid = await p.evaluate(({ sawmillPiece }) => ({ pieces: window.woodrail.layout.pieceCount, joined: [0, 1].every((c) => window.woodrail.layout.joinedConnector(sawmillPiece * 8 + c) !== -1), lines: window.__keepLines() }), setup);
  check("route-keep: a straight laid from the tray next to the sawmill (the line's stop, its way in): both trains keep their lines and stops", laid.pieces === before + 1 && laid.joined && JSON.stringify(laid.lines) === JSON.stringify(lines0) && lines0.every((l) => /line( \d+)?:2$/.test(l)), JSON.stringify({ before, lines0, ...laid }));
  // Undo (the HUD's button, tapped), then redo (Ctrl+Shift+Z).
  const { tapButton, tapOn } = mapHelpers(p);
  await tapButton('button[aria-label="Undo (Ctrl+Z)"]');
  await frames(p);
  const undone = await p.evaluate(() => ({ pieces: window.woodrail.layout.pieceCount, lines: window.__keepLines() }));
  await p.keyboard.press("Control+Shift+z");
  await frames(p);
  const redone = await p.evaluate(() => ({ pieces: window.woodrail.layout.pieceCount, lines: window.__keepLines() }));
  check("route-keep: undone and redone, both trains keep their lines and stops", undone.pieces === before && redone.pieces === before + 1 && [undone.lines, redone.lines].every((l) => JSON.stringify(l) === JSON.stringify(lines0)), JSON.stringify({ undone, redone, lines0 }));
  // The sawmill taken up (harness shortcut: the eraser's own command, `Editor.remove`, once no train is on it): its
  // stop stays on the line, and the card says so by name; Undo (tapped) brings it back.
  const off = await p.evaluate(({ sawmillPiece }) => {
    const w = window.woodrail;
    for (let k = 0; k < 120 && w.sim.pieceOccupied(sawmillPiece); k++) window.__keepRun(0.5);
    return w.editor().remove(sawmillPiece);
  }, setup);
  await tapOn({ engine: setup.E[0] });
  await p.waitForFunction(() => !!document.querySelector(".engine-card .route-lost"), null, { timeout: 30000 }).catch(() => {});
  const card = await p.evaluate(() => ({
    lost: [...document.querySelectorAll(".engine-card .route-lost")].map((e) => e.textContent),
    chips: [...document.querySelectorAll(".engine-card .route-chip")].map((e) => e.textContent),
    lines: window.__keepLines(),
  }));
  check("route-keep: the sawmill taken up, the card says so by name, the stop kept (no \"?\")", off && card.lost.length === 1 && card.lost[0] === "Sawmill was taken up, so it's off the route" && card.chips.length === 2 && card.chips.every((c) => !c.includes("?")) && JSON.stringify(card.lines) === JSON.stringify(lines0), JSON.stringify({ off, ...card }));
  await p.keyboard.press("Escape");
  await tapButton('button[aria-label="Undo (Ctrl+Z)"]');
  await frames(p);
  const after = await p.evaluate(({ sawmillPiece }) => {
    const w = window.woodrail;
    w.paused = false;
    const back = !!w.layout.getPiece(sawmillPiece);
    const run = window.__keepRun(240);
    return { back, run, lines: window.__keepLines() };
  }, setup);
  check("route-keep: Undo brings the sawmill back; both trains run on, both lines delivering logs to the sawmill", after.back && after.run.goods >= 4 && setup.E.every((e) => (after.run.came[e] ?? 0) >= 1) && JSON.stringify(after.lines) === JSON.stringify(lines0), JSON.stringify(after));
  // (Tidy up, not what's tested: the Straight shelf closed by its Back, so the tray shows its shelves again for the
  // groups after (slips and double-three-way look for the Switch shelf there), and the piece it left ready put away.)
  await p.evaluate(() => window.woodrail.interaction.arm?.(null));
  if (await p.evaluate(() => !document.querySelector(".scroller .tray-group") && !!document.querySelector(".scroller .tray-back"))) {
    await tapSel(".scroller .tray-back");
    await p.waitForFunction(() => document.querySelector(".scroller .tray-group") !== null, null, { timeout: 10000 });
  }
}

/**
 * The route card's UX fixes (docs/design/2026-11-02-route-ux, F1–F7), by the player's path on a 360×740 phone: an oval
 * with a forest, a sawmill and a second forest, its train's route planned by taps (its engine, Plan a route, the
 * places, Done). Checked: the planning hint and "+ via" (F6); the whole route framed above the bar after the third stop
 * and above the card after Done (F5); Undo enabled while planning, a stop added undone and the train heading where it
 * did (F1); a tap just beside the sawmill adds it as a stop, not a via point (F6); a via chip picked shows its via on
 * the map (F6); the stop's three modes side by side, tapped many times, never take the stop off (F2), and Only drop at
 * the sawmill delivers there and loads nothing; the chips keep their numbers, the next filled, and ← → move a stop
 * (F7); Pass by makes it a via point, and Undo brings the stop back; Leave asks before it forgets the line, and Undo
 * brings the line back (F3, F1). (Setup only, not what's tested: the oval and the train put down in code; the run
 * that delivers is the game's own sim and economy ticks, run ahead of SwiftShader's frames.)
 */
async function routeUx(ctx, p) {
  await p.keyboard.press("Escape");
  const setup = await p.evaluate(async () => {
    const w = window.woodrail;
    const { Layout } = await import("/src/track/index.ts");
    const S = await import("/src/routing/scenarios.ts");
    const scratch = new Layout();
    const o = S.oval(scratch);
    const ids = o.ids;
    // (On squares of the land, as a player lays it: past its edge, on the table, the view can't go far enough out over
    // it to frame the route above the card (the director keeps what it looks at over the land, half a plot past its
    // edge). After earlier groups the open ground found was past the edge: F5 failed, a glide's goal 713 mm past it.)
    const land = (x, z) => ids.every((i) => { const q = scratch.getPiece(i).pose; return [0, 108, 216].every((d) => w.landscape.grid.cellAtWorld(x + q.x + d * Math.cos(q.heading), z + q.z + d * Math.sin(q.heading)) !== -1); });
    const g = await window.__openGround(ids.map((i) => [scratch.getPiece(i).pose.x, scratch.getPiece(i).pose.z]), { pieceGap: 500, ok: land });
    if (!g) throw new Error("no open ground for the oval");
    const types = { 0: "depot-forest", 7: "depot-sawmill", 9: "depot-forest" };
    const placed = w.editor().placeRun(ids.map((i, k) => {
      const q = scratch.getPiece(i);
      return { type: types[k] ?? q.type, pose: { x: q.pose.x + g.x, z: q.pose.z + g.z, heading: q.pose.heading }, y: 0, flipped: q.flipped };
    }));
    const depot = (id, role) => w.economy.depotAtPiece(id) ?? w.economy.addDepot(role, id);
    const places = [depot(placed[0], "forest").id, depot(placed[7], "sawmill").id, depot(placed[9], "forest").id];
    const r = w.sim.addTrain(["engine", "timber"], { pieceId: placed[2], pathIndex: 0, s: 150, reversed: false });
    if (r.kind !== "placed") throw new Error("no room for a train");
    const engine = w.sim.getTrain(r.trainId).cars[0].id;
    w.sim.setLever(engine, 0);
    w.invalidate();
    // (`track`: a straight clear of the train, which stands on the third piece, and over 100 mm from any place's track.)
    return { engine, places, pieces: [placed[0], placed[7], placed[9]], track: placed[8] };
  });
  const { tapOn, tapButton, still, showing } = mapHelpers(p);
  await p.setViewportSize({ width: 360, height: 740 });
  const route = () => p.evaluate((e) => {
    const w = window.woodrail;
    const r = w.economy.routeOf(e);
    return { stops: r?.stops.map((s) => ({ d: s.depotId, a: s.action, via: s.via ?? [] })) ?? [], next: r?.next ?? -1, lines: w.economy.lines.size };
  }, setup.engine);
  const texts = (sel) => p.evaluate((sel) => [...document.querySelectorAll(sel)].map((e) => e.textContent), sel);
  const undoOn = () => p.evaluate(() => !document.querySelector('button[aria-label="Undo (Ctrl+Z)"]').disabled);
  const tapUndo = async () => {
    await tapButton('button[aria-label="Undo (Ctrl+Z)"]');
    await frames(p);
  };
  // Every point (each place's middle and its disc, the train, and `extra` pieces) inside the map's room: on screen,
  // below the top bar and goals, above the card (or the planning bar).
  const inRoom = (extra = []) => p.evaluate(({ o, extra }) => {
    const w = window.woodrail;
    const V = w.camera.position.constructor;
    const mid = (id) => { const q = w.layout.getPiece(id); return q && new V(q.pose.x + Math.cos(q.pose.heading) * 108, q.y, q.pose.z + Math.sin(q.pose.heading) * 108); };
    const pts = [...o.pieces.flatMap((id) => [mid(id), mid(id).clone().setY(70)]), ...extra.map(mid)];
    const t = w.sim.findCar(o.engine).train.world[0];
    pts.push(new V(t.x, t.y, t.z));
    const shown = (e) => e && getComputedStyle(e).display !== "none" && getComputedStyle(e).visibility !== "hidden" && e.getBoundingClientRect().height > 0;
    const top = Math.max(0, ...[...document.querySelectorAll(".hud .actions, .hud .brand, .hud .goals")].filter(shown).map((e) => e.getBoundingClientRect().bottom));
    // (Above the line sheet while planning, else the engine card.)
    const sheet = document.querySelector(".line-sheet");
    const card = shown(sheet) ? sheet : document.querySelector(".engine-card");
    const bottom = shown(card) ? card.getBoundingClientRect().top : innerHeight;
    const r = w.canvas.getBoundingClientRect();
    const out = pts.map((v) => { const c = v.clone().project(w.camera); return [Math.round(r.left + ((c.x + 1) / 2) * r.width), Math.round(r.top + ((1 - c.y) / 2) * r.height)]; }).filter(([x, y]) => !(x >= 0 && x <= innerWidth && y >= top && y <= bottom));
    return { ok: out.length === 0, out, top: Math.round(top), bottom: Math.round(bottom) };
  }, { o: setup, extra });

  // (Not following a train: a check before this one may have left Follow on, and a followed train's view isn't
  // reframed for its route, by design. Reset here, as the state asserted on.)
  await p.evaluate(() => window.woodrail.follow(-1));
  // Planning by taps: the engine, Plan a route, the first forest.
  await tapOn({ engine: setup.engine });
  await tapButton(".engine-extra .route-plan");
  const empty = await texts(".line-sheet .ls-hint");
  check("route-ux: planning, no stops yet: the line sheet says \"Tap places on the map …, in the order to visit them\"", empty.some((t) => t.startsWith("Tap places on the map") && t.endsWith("in the order to visit them")), JSON.stringify(empty));
  await tapOn({ depot: setup.places[0] });
  const one = await p.evaluate(() => ({ hint: document.querySelector(".line-sheet .ls-hint")?.textContent, via: document.querySelector(".line-sheet .ls-add-via")?.getBoundingClientRect().height ?? 0 }));
  check("route-ux (F6): with a stop, the hint says what a tap (or its +) adds, and a \"+ Pass by…\" button 44 px or more", /^Tap \+ or a place on the map to add the next stop/.test(one.hint ?? "") && one.via >= 44, JSON.stringify(one));
  await tapOn({ depot: setup.places[1] });
  const two = await route();
  // F5: the view close in on the second forest, then it's tapped: the whole route is framed above the bar.
  await p.evaluate((id) => {
    const w = window.woodrail;
    const q = w.layout.getPiece(id).pose;
    w.director.glideTo(new w.controls.target.constructor(q.x + Math.cos(q.heading) * 108, 0, q.z + Math.sin(q.heading) * 108), 380, { duration: 0.2 });
  }, setup.pieces[2]);
  await still();
  const closeIn = await inRoom();
  const third = await p.evaluate((id) => {
    const w = window.woodrail;
    const q = w.layout.getPiece(id);
    const c = new w.camera.position.constructor(q.pose.x + Math.cos(q.pose.heading) * 108, q.y, q.pose.z + Math.sin(q.pose.heading) * 108).project(w.camera);
    return [((c.x + 1) / 2) * innerWidth, ((1 - c.y) / 2) * innerHeight];
  }, setup.pieces[2]);
  await tapped(p, () => p.touchscreen.tap(third[0], third[1]));
  await frames(p);
  await still();
  const framed = await inRoom();
  const three = await route();
  check("route-ux (F5): close in on the third place and tapped, the whole route is framed above the planning bar", !closeIn.ok && three.stops.length === 3 && framed.ok, JSON.stringify({ closeIn, framed, stops: three.stops.length }));
  // F1: Undo while planning takes the stop off, and the train heads where it did.
  check("route-ux (F1): Undo is enabled while planning", await undoOn());
  await tapUndo();
  const undone = await route();
  check("route-ux (F1): Undo after adding a stop puts the route back, the train heading where it did", undone.stops.length === 2 && JSON.stringify(undone) === JSON.stringify(two), JSON.stringify({ undone, two }));
  await tapOn({ depot: setup.places[2] });
  await still();
  check("route-ux: the third stop tapped again", (await route()).stops.length === 3);
  // F6: a tap on the track just past the sawmill's end (about 20 mm on) adds the sawmill, not a via point there. (The
  // view only panned there, not tapped: a tap would add it.)
  await showing({ depot: setup.places[1] });
  const beside = await p.evaluate((id) => {
    const w = window.woodrail;
    const q = w.layout.getPiece(id);
    const c = new w.camera.position.constructor(q.pose.x + Math.cos(q.pose.heading) * 236, q.y, q.pose.z + Math.sin(q.pose.heading) * 236).project(w.camera);
    return [((c.x + 1) / 2) * innerWidth, ((1 - c.y) / 2) * innerHeight];
  }, setup.pieces[1]);
  await tapped(p, () => p.touchscreen.tap(beside[0], beside[1]));
  await frames(p);
  const stray = await route();
  check("route-ux (F6): a tap on the track just beside the sawmill adds the sawmill as a stop, not a via point", stray.stops.length === 4 && stray.stops[3].d === setup.places[1] && stray.stops.every((s) => s.via.length === 0), JSON.stringify(stray));
  await tapUndo();
  check("route-ux (F1): …and Undo takes it off again", (await route()).stops.length === 3);
  // F6: "+ via", then a tap on the track: a via point.
  await tapButton(".line-sheet .ls-add-via");
  const asked = await p.evaluate(() => ({ hint: document.querySelector(".line-sheet .ls-hint")?.textContent, on: document.querySelector(".line-sheet .ls-add-via")?.getAttribute("aria-pressed") }));
  check("route-ux (F6): \"+ Pass by…\" tapped: \"Now tap the track or place to pass by\"", asked.hint === "Now tap the track or place to pass by" && asked.on === "true", JSON.stringify(asked));
  await tapOn({ piece: setup.track });
  const withVia = await route();
  check("route-ux (F6): the track tapped: a via point after the last stop", withVia.stops[2].via.includes(setup.track), JSON.stringify(withVia));
  // F6: its chip picked with the view elsewhere: the view goes to it.
  await p.evaluate((id) => {
    const w = window.woodrail;
    const q = w.layout.getPiece(id).pose;
    w.director.glideTo(new w.controls.target.constructor(q.x + Math.cos(q.heading) * 108, 0, q.z + Math.sin(q.heading) * 108), 300, { duration: 0.2 });
  }, setup.pieces[1]);
  await still();
  const viaOff = await p.evaluate((id) => {
    const w = window.woodrail;
    const q = w.layout.getPiece(id).pose;
    const c = new w.camera.position.constructor(q.x + Math.cos(q.heading) * 108, 0, q.z + Math.sin(q.heading) * 108).project(w.camera);
    const y = ((1 - c.y) / 2) * innerHeight;
    const bar = document.querySelector(".line-sheet").getBoundingClientRect().top;
    return !(c.x > -1 && c.x < 1 && y > 0 && y < bar);
  }, setup.track);
  await tapButton(".line-sheet .ls-via .ls-stop-main");
  await frames(p);
  await still();
  const viaShown = await p.evaluate((id) => {
    const w = window.woodrail;
    const q = w.layout.getPiece(id).pose;
    const c = new w.camera.position.constructor(q.x + Math.cos(q.heading) * 108, 0, q.z + Math.sin(q.heading) * 108).project(w.camera);
    const y = ((1 - c.y) / 2) * innerHeight;
    const bar = document.querySelector(".line-sheet").getBoundingClientRect().top;
    return { on: c.x > -1 && c.x < 1 && y > 0 && y < bar, picked: !!document.querySelector(".line-sheet .ls-via.open") };
  }, setup.track);
  check("route-ux (F6): a Passes by row opened with its via off screen: the view goes to it", viaOff && viaShown.on && viaShown.picked, JSON.stringify({ viaOff, ...viaShown }));
  // The via off again (its Take off): the route the delivery check runs.
  await tapButton(".line-sheet .ls-via.open .ls-via-remove");
  // F5: Done, the card back at full height: the route shown above it.
  await p.evaluate((id) => {
    const w = window.woodrail;
    const q = w.layout.getPiece(id).pose;
    w.director.glideTo(new w.controls.target.constructor(q.x, 0, q.z), 380, { duration: 0.2 });
  }, setup.pieces[2]);
  await still();
  // (What moves the view after Done, for the check's words if it fails: each glide's goal, distance, the room then,
  // and who asked. Only read, never changed.)
  await p.evaluate(() => {
    const d = window.woodrail.director;
    const glide = d.glideTo;
    window.__glides = [];
    d.glideTo = function (target, distance, opts) {
      const room = d.roomOf?.();
      window.__glides.push({ at: Math.round(performance.now()), target: [Math.round(target.x), Math.round(target.z)], distance: Math.round(distance), room: room && [room.top, room.bottom].map(Math.round), card: Math.round(document.querySelector(".engine-card")?.getBoundingClientRect().top ?? -1), by: (new Error().stack ?? "").split("\n").slice(2, 4).map((l) => l.trim().replace(/\(.*\//, "(")).join(" < ") });
      return glide.call(this, target, distance, opts);
    };
    d.__glide = glide;
  });
  await tapButton(".line-sheet .route-plan.on");
  const doneAt = await p.evaluate(() => Math.round(performance.now()));
  await frames(p);
  await p.waitForTimeout(300);
  await still();
  // (Done looks again every 300 ms for 3 s while the card settles at its full height (main.ts donePlanning), and glides
  // again if the route's slipped under it: the check is of where that leaves the view, so it waits out those 3 s and
  // the last glide. QA: the card grew 9 px a second after Done, the game's look at 1.2 s glided to it, and the check,
  // made at 1 s, caught the view mid-glide 9 px short.)
  await p.waitForFunction((t) => performance.now() > t + 3200, doneAt, { timeout: 10000 });
  await still();
  const glides = await p.evaluate(() => { const d = window.woodrail.director; d.glideTo = d.__glide; delete d.__glide; return window.__glides; });
  // (Upright at 360×740 the full card covers two thirds of the screen: where the route can't fit above it however far
  // out, the view is as far out as it goes, with the route's middle above the card.)
  const done = {
    ...(await inRoom()),
    ...(await p.evaluate((o) => {
      const w = window.woodrail;
      const mids = o.pieces.map((id) => w.layout.getPiece(id).pose);
      const c = new w.camera.position.constructor(mids.reduce((a, q) => a + q.x, 0) / mids.length, 0, mids.reduce((a, q) => a + q.z, 0) / mids.length).project(w.camera);
      const room = w.director.roomOf?.();
      const cards = [...document.querySelectorAll(".hud .card, .hud .tray")].filter((e) => e.getBoundingClientRect().height > 0).map((e) => { const r = e.getBoundingClientRect(); return `${e.className.split(" ").slice(0, 2).join(".")}@${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}`; });
      return { following: w.following, distance: Math.round(w.camera.position.distanceTo(w.controls.target)), max: Math.round(w.controls.maxDistance), middleY: Math.round(((1 - c.y) / 2) * innerHeight), room: room && [room.left, room.top, room.right, room.bottom].map(Math.round), cards };
    }, setup)),
  };
  if (process.env.E2E_SHOTS) await shot(p, `${process.env.E2E_SHOTS}/route-ux-done.png`);
  const asFarAsItGoes = done.distance >= done.max - 2 && done.middleY > done.top && done.middleY < done.bottom;
  check("route-ux (F5): after Done, the whole route shows above the card (or the view is as far out as it goes, the route's middle above it)", (done.ok || asFarAsItGoes) && (await route()).stops.every((s) => s.via.length === 0), JSON.stringify({ ...done, doneAt, glides }));

  // F7: the chips keep their numbers; the next stop's filled; no ▶ anywhere on the card.
  const chips = await p.evaluate(() => ({
    nums: [...document.querySelectorAll(".engine-extra .route-chip .route-num")].map((e) => e.textContent),
    next: [...document.querySelectorAll(".engine-extra .route-chip.next")].map((e) => e.getAttribute("aria-current")),
    arrows: document.querySelector(".engine-extra").textContent.includes("▶"),
  }));
  check("route-ux (F7): the chips show 1 2 3, the next one marked (aria-current), no ▶", JSON.stringify(chips.nums) === '["1","2","3"]' && chips.next.length === 1 && chips.next[0] === "step" && !chips.arrows, JSON.stringify(chips));
  // F2 (the line sheet, 2026-11-06): the sawmill's chip opens the sheet at its stop: two ticks (Drop, Pick up), both on,
  // a finger's size, inside the sheet at 360 px; its grip to move it; both pegs out to pass by.
  await tapButton('.engine-extra .route-chip[data-stop="1"]');
  const modes = await p.evaluate(() => {
    const sheet = document.querySelector(".line-sheet").getBoundingClientRect();
    const open = document.querySelector(".ls-stop.open");
    return {
      stop: open?.dataset.stop,
      ticks: [...(open?.querySelectorAll(".ls-ticks .ls-tick") ?? [])].map((b) => { const r = b.getBoundingClientRect(); return { t: b.textContent, on: b.getAttribute("aria-pressed"), h: Math.round(r.height), w: Math.round(r.width), inside: r.left >= sheet.left && r.right <= sheet.right + 0.5, clipped: b.scrollWidth > b.clientWidth + 1 }; }),
      moves: [...(open?.querySelectorAll(".route-move") ?? [])].map((b) => b.textContent),
      grip: !!open?.querySelector(".ls-handle"),
      pass: [...(open?.querySelectorAll(".ls-note") ?? [])].map((n) => n.textContent).join(" | "),
    };
  });
  check("route-ux (F2): a stop's chip opens the sheet at it: Drop and Pick up ticked, Wait to fill, 44 px or more, inside the sheet at 360 px, and how to pass by", modes.stop === "1" && modes.ticks.slice(0, 2).map((m) => `${m.t}:${m.on}`).join(",") === "Drop:true,Pick up:true" && modes.ticks.every((m) => m.h >= 44 && m.w >= 44 && m.inside && !m.clipped) && /passes by/.test(modes.pass), JSON.stringify(modes));
  // (Lines UI redesign 2026-11-16: ↑ ↓ gave way to the grip, and ← → with a keyboard; they fell below the foot.)
  check("route-ux (F7): it moves by its grip, no ↑ ↓", modes.moves.length === 0 && modes.grip, JSON.stringify(modes));
  // Ticked on and off, round and round, one at a time: the stop never leaves the route.
  for (const t of ["pick", "pick", "drop", "drop", "pick"]) await tapButton(`.ls-stop.open .ls-${t}`);
  const after = await route();
  const tag = await texts('.ls-stop[data-stop="1"] .ls-tag');
  check("route-ux (F2): the ticks tapped one at a time never take the stop off (3 stops, no via points); Pick up off says \"drop only\" on its row", after.stops.length === 3 && after.stops.every((s) => s.via.length === 0) && after.stops[1].a === "drop" && tag.includes("drop only"), JSON.stringify({ after, tag }));
  await tapButton(".line-sheet .route-plan.on");
  // The payoff: Only drop at the sawmill delivers logs there and loads nothing there.
  await p.keyboard.press("Escape");
  const run = await p.evaluate(async (o) => {
    const w = window.woodrail;
    const { PILE_CAP } = await import("/src/economy/constants.ts");
    const { CARGO } = await import("/src/economy/cargo.ts");
    w.sim.setLever(o.engine, 1);
    let dropped = 0;
    let loaded = 0;
    for (let i = 0; i < 240 * 120; i++) {
      if (i % 120 === 0) for (const d of w.economy.allDepots()) if (d.role === "forest") d.piles[CARGO.log.index] = PILE_CAP;
      w.sim.tick();
      w.economy.tick();
      for (const ev of w.economy.drainEvents()) {
        if (ev.depotId !== o.places[1]) continue;
        if (ev.kind === "unloaded") dropped++;
        if (ev.kind === "loaded") loaded++;
      }
    }
    w.sim.setLever(o.engine, 0);
    for (let i = 0; i < 20 * 120; i++) (w.sim.tick(), w.economy.tick(), w.economy.drainEvents());
    w.invalidate();
    return { dropped, loaded };
  }, setup);
  check("route-ux (F2): Only drop at the sawmill: logs delivered there, nothing loaded there", run.dropped >= 2 && run.loaded === 0, JSON.stringify(run));
  // Pass by, on its own button: the sawmill becomes a via point (said); Undo brings the stop back as it was.
  await tapOn({ engine: setup.engine });
  await tapButton('.engine-extra .route-chip[data-stop="1"]');
  // (Drop only: Drop unticked too, so neither: it passes by.)
  await tapButton(".ls-stop.open .ls-drop");
  const passed = await route();
  check("route-ux (F2): both unticked, the sawmill is passed by: a via point on the way, a Passes by row", passed.stops.length === 2 && passed.stops[0].via.includes(setup.pieces[1]) && (await texts(".line-sheet .ls-via .ls-tag")).includes("Passes by"), JSON.stringify(passed));
  await tapUndo();
  const back = await route();
  check("route-ux (F1): Undo brings the sawmill back as a stop, Only drop", back.stops.length === 3 && back.stops[1].d === setup.places[1] && back.stops[1].a === "drop" && back.stops.every((s) => s.via.length === 0), JSON.stringify(back));
  // F3 (lines stand alone, 2026-11-06): Take off line, on its train's row on the sheet's spine, takes the train off its
  // line and keeps the line (run by no train now: the Lines list shows it); Undo puts the train back on it.
  await tapButton(".line-sheet .ls-train-main");
  // (Lines from the groups before stand on the map too: counted against this.)
  const lines0 = (await route()).lines;
  await tapButton(".line-sheet .ls-train-off");
  const gone = await route();
  check("route-ux (F3): Take off: the train runs no line, the line is kept", gone.stops.length === 0 && gone.lines === lines0, JSON.stringify({ gone, lines0 }));
  await tapUndo();
  const restored = await route();
  check("route-ux (F1): Undo puts the train back on the line, its three stops, the sawmill Only drop", restored.lines === lines0 && restored.stops.length === 3 && restored.stops[1].a === "drop", JSON.stringify(restored));
  await tapButton(".line-sheet .route-plan.on").catch(() => {});
  await p.keyboard.press("Escape");
  await p.setViewportSize({ width: 390, height: 844 });
}

/**
 * The route UX roadmap's phases B and C (docs/superpowers/specs/2026-11-02-route-ux.md), by the player's path on a phone:
 * a route started from a place's card ("New route from here", C1); a stop put in the middle by picking its neighbour
 * while planning (B8); the ribbon's dark edge and its arrows on the map (B3, B4); on its side (844×390) a picked stop's
 * tools in view without a scroll (B9); the Lines view's discs and arrows, "+ Train", "Edit stops" and "+ New line"
 * (B5, C2); and a track edit that sends the line another way: the card says so, and the flash ends (B6). (Setup only,
 * not what's tested: the oval, the trains, and for B6 the two ways and their route, put down in code; the top road
 * taken up by the editor's own command, as the eraser does.)
 */
async function routeUxMore(ctx, p) {
  await p.keyboard.press("Escape");
  const setup = await p.evaluate(async () => {
    const w = window.woodrail;
    const { Layout } = await import("/src/track/index.ts");
    const S = await import("/src/routing/scenarios.ts");
    const scratch = new Layout();
    const o = S.oval(scratch);
    const ids = o.ids;
    const g = await window.__openGround(ids.map((i) => [scratch.getPiece(i).pose.x, scratch.getPiece(i).pose.z]), { pieceGap: 500 });
    if (!g) throw new Error("no open ground for the oval");
    const types = { 0: "depot-forest", 7: "depot-sawmill", 9: "depot-forest" };
    const placed = w.editor().placeRun(ids.map((i, k) => {
      const q = scratch.getPiece(i);
      return { type: types[k] ?? q.type, pose: { x: q.pose.x + g.x, z: q.pose.z + g.z, heading: q.pose.heading }, y: 0, flipped: q.flipped };
    }));
    const depot = (id, role) => w.economy.depotAtPiece(id) ?? w.economy.addDepot(role, id);
    const places = [depot(placed[0], "forest").id, depot(placed[7], "sawmill").id, depot(placed[9], "forest").id];
    const engines = [placed[2], placed[5], placed[12]].map((pieceId) => {
      const r = w.sim.addTrain(["engine", "timber"], { pieceId, pathIndex: 0, s: 100, reversed: false });
      if (r.kind !== "placed") throw new Error("no room for a train");
      const e = w.sim.getTrain(r.trainId).cars[0].id;
      w.sim.setLever(e, 0);
      return e;
    });
    w.invalidate();
    return { engines, places, pieces: [placed[0], placed[7], placed[9]] };
  });
  const { tapOn, tapButton, still } = mapHelpers(p);
  await p.setViewportSize({ width: 360, height: 740 });
  const stopsOf = (e) => p.evaluate((e) => window.woodrail.economy.routeOf(e)?.stops.map((s) => s.depotId) ?? [], e);
  // C1: the forest's card, "New route from here": the nearest free train (the first) plans, the forest its stop 1.
  await tapOn({ depot: setup.places[0] });
  await tapButton(".depot-routes .route-new-here");
  await p.waitForFunction(() => !!document.querySelector(".line-sheet .route-plan.on"), null, { timeout: 30000 }).catch(() => {});
  const started = await p.evaluate(() => ({ open: window.woodrail.interaction.openEngineCarId, planning: !!document.querySelector(".line-sheet .route-plan.on") }));
  // (The free train nearest the forest, of the three.)
  const first = started.open;
  check("route-ux-more (C1): a forest's card, New route from here: the nearest free train plans, the forest its first stop", started.planning && setup.engines.includes(first) && JSON.stringify(await stopsOf(first)) === JSON.stringify([setup.places[0]]), JSON.stringify({ started, stops: await stopsOf(first) }));
  // B8: the sawmill, then the first stop's chip picked and the second forest tapped: it goes in after the first.
  await tapOn({ depot: setup.places[1] });
  await tapButton('.line-sheet .ls-stop[data-stop="0"] .ls-stop-main');
  const hint = await p.evaluate(() => document.querySelector(".line-sheet .ls-hint")?.textContent);
  await tapOn({ depot: setup.places[2] });
  const order = await stopsOf(first);
  check("route-ux-more (B8): planning with stop 1 picked, a place tapped goes in after it (said)", JSON.stringify(order) === JSON.stringify([setup.places[0], setup.places[2], setup.places[1]]) && /^Places you tap now go after /.test(hint ?? ""), JSON.stringify({ order, hint }));
  await tapButton(".line-sheet .route-plan.on");
  await still();
  // B3, B4: the line on the map has its dark edge and its arrows.
  const map = await p.evaluate(() => {
    const g = window.woodrail.scene.getObjectByName("route");
    const named = (n) => g?.children.find((c) => c.name === n);
    return { edge: !!named("route-edge"), arrows: named("route-chevrons")?.geometry.getAttribute("position").count ?? 0 };
  });
  check("route-ux-more (B3, B4): the ribbon has its dark edge and arrows along it", map.edge && map.arrows >= 9, JSON.stringify(map));
  // B9: on its side, a stop's chip tapped: the sheet (docked at the side) opens at it, its ticks in view, no scroll by
  // the player.
  await p.setViewportSize({ width: 844, height: 390 });
  await frames(p);
  await tapButton('.engine-extra .route-chip[data-stop="2"]');
  await frames(p);
  await p.waitForTimeout(300);
  const fold = await p.evaluate(() => {
    const card = document.querySelector(".line-sheet .ls-body").getBoundingClientRect();
    const tools = document.querySelector(".ls-stop.open .ls-ticks")?.getBoundingClientRect();
    return { card: [Math.round(card.top), Math.round(card.bottom)], tools: tools && [Math.round(tools.top), Math.round(tools.bottom)], inside: !!tools && tools.top >= card.top - 1 && tools.bottom <= card.bottom + 1 && tools.bottom <= innerHeight };
  });
  check("route-ux-more (B9): at 844×390 a stop picked opens the sheet at it, its ticks in view", fold.inside, JSON.stringify(fold));
  await p.setViewportSize({ width: 360, height: 740 });
  await tapButton(".line-sheet .route-plan.on");
  await p.keyboard.press("Escape");
  // B5, C2: ☰ → Lines: discs and arrows on every line's ribbon; + Train puts the nearest free train on it.
  const openLinesView = async () => {
    // (Each step waited for, and on a timeout what the page shows said: the menu, its Lines item, the view, a card.)
    const state = () => p.evaluate(() => ({ menu: document.querySelector(".menu")?.hidden, item: document.querySelector(".menu button[title^='Every line']")?.hidden, view: document.querySelector(".lines-view")?.hidden, engine: window.woodrail.interaction.openEngineCarId, cards: [...document.querySelectorAll(".card")].filter((c) => !c.hidden).map((c) => c.className), menus: [...document.querySelectorAll(".menu")].map((m) => [m.hidden, [...m.querySelectorAll("button")].map((b) => `${b.textContent}${b.hidden ? "(hidden)" : ""}`).join("|")]) }));
    try {
      await p.waitForFunction(() => window.woodrail.interaction.openEngineCarId === -1, null, { timeout: 10000 });
      await tapButton('button[aria-label="Menu"]');
      // (By its words: the tooltip takes a button's title once it has shown it.)
      await p.evaluate(() => [...document.querySelectorAll(".menu button")].find((b) => b.textContent === "Lines")?.setAttribute("data-e2e", "lines"));
      await tapButton(".menu button[data-e2e='lines']");
      await p.waitForFunction(() => { const v = document.querySelector(".lines-view"); return v && !v.hidden; }, null, { timeout: 30000 });
    } catch {
      throw new Error(`Lines didn't open: ${JSON.stringify(await state())}`);
    }
    await frames(p);
  };
  await openLinesView();
  await still();
  const all = await p.evaluate(() => {
    const g = window.woodrail.scene.getObjectByName("all-lines");
    return { discs: g?.children.filter((c) => c.isSprite).length ?? 0, arrows: !!g?.children.find((c) => c.name === "route-chevrons"), rows: [...document.querySelectorAll(".lines-row")].map((b) => ({ t: b.querySelector(".lines-name")?.textContent, h: Math.round(b.getBoundingClientRect().height) })) };
  });
  // (Lines from the groups before stand in the list too: this one's row by its name.)
  const mine = await p.evaluate((e) => window.woodrail.economy.lines.get(window.woodrail.economy.lineIdOf.get(e))?.name, first);
  check("route-ux-more (B5, C2): the Lines view draws each line's stops and arrows, and lists it as a row to tap (44 px or more)", all.discs >= 3 && all.arrows && all.rows.some((r) => r.t === mine) && all.rows.every((a) => a.h >= 44), JSON.stringify({ all, mine }));
  // (A train added from the line's sheet: its row, Add a train under its spine, the free train nearest the line.)
  await p.evaluate((n) => [...document.querySelectorAll(".lines-row")].find((r) => r.querySelector(".lines-name")?.textContent === n)?.setAttribute("data-e2e-row", "1"), mine);
  await tapButton(".lines-row[data-e2e-row='1']");
  await p.waitForFunction(() => !!document.querySelector(".ls-add-train"), null, { timeout: 30000 }).catch(() => {});
  await tapButton(".ls-add-train");
  const joined = await p.evaluate((es) => {
    const w = window.woodrail;
    const on = es.engines.filter((e) => w.economy.lineIdOf.get(e) === w.economy.lineIdOf.get(es.first));
    return { on, rows: document.querySelectorAll(".ls-train").length };
  }, { engines: setup.engines, first });
  const added = joined.on.find((e) => e !== first);
  check("route-ux-more (C2): + Add under the line's spine puts a free train on the line, riding it there", joined.on.length === 2 && joined.rows === 2, JSON.stringify(joined));
  await tapButton(".line-sheet .route-plan.on");
  // C2 (2026-11-06): + New line: the sheet with no line and no train, planning.
  await tapButton(".lines-head .lines-new");
  await p.waitForFunction(() => !!document.querySelector(".line-sheet .route-plan.on"), null, { timeout: 30000 }).catch(() => {});
  const fresh = await p.evaluate(() => ({ open: window.woodrail.interaction.openEngineCarId, planning: !!document.querySelector(".line-sheet .route-plan.on"), title: document.querySelector(".line-sheet .ls-name-text")?.textContent }));
  check("route-ux-more (C2): + New line opens the sheet on a new line, no train's card", fresh.planning && fresh.open === -1 && fresh.title === "New line", JSON.stringify({ fresh, added }));
  await tapButton(".line-sheet .route-plan.on");
  await tapButton(".lines-view .lines-close").catch(() => {});
  await p.keyboard.press("Escape");
  // B6: a line on two ways (the harness's `twoWays`), the top road taken up: the card says it goes another way now,
  // the flash ends by itself.
  const two = await p.evaluate(async () => {
    const w = window.woodrail;
    const { Layout } = await import("/src/track/index.ts");
    const S = await import("/src/routing/scenarios.ts");
    const { editLine } = await import("/src/game/lines.ts");
    const scratch = new Layout();
    const { scenario } = S.twoWays(false, true);
    const built = scenario.build(scratch);
    const ids = [...scratch.pieceIds()];
    const g = await window.__openGround(ids.map((i) => [scratch.getPiece(i).pose.x, scratch.getPiece(i).pose.z]), { pieceGap: 500 });
    if (!g) throw new Error("no open ground for the two ways");
    const t = built.trains[0];
    const placed = w.editor().placeRun(ids.map((i) => {
      const q = scratch.getPiece(i);
      return { type: i === t.stops[1] ? "depot-sawmill" : q.type, pose: { x: q.pose.x + g.x, z: q.pose.z + g.z, heading: q.pose.heading }, y: 0, flipped: q.flipped };
    }));
    const at = (i) => placed[ids.indexOf(i)];
    const depot = (id, role) => w.economy.depotAtPiece(id) ?? w.economy.addDepot(role, id);
    const places = [depot(at(t.stops[0]), "forest").id, depot(at(t.stops[1]), "sawmill").id];
    const r = w.sim.addTrain(["engine", "timber"], { pieceId: at(t.pieceId), pathIndex: 0, s: 150, reversed: !!t.reversed });
    if (r.kind !== "placed") throw new Error("no room for a train");
    const engine = w.sim.getTrain(r.trainId).cars[0].id;
    w.sim.setLever(engine, 0);
    editLine(w.economy, engine, (l) => l.push({ depotId: places[0], action: "auto" }, { depotId: places[1], action: "auto" }));
    const sw = placed.filter((i) => w.layout.getPiece(i).type === "switch");
    const curves = placed.filter((i) => w.layout.getPiece(i).type === "curve-large");
    const between = placed.slice(placed.indexOf(sw[0]) + 1, placed.indexOf(sw[1]));
    w.invalidate();
    return { engine, top: between.filter((i) => w.layout.getPiece(i).type === "straight-216"), curves };
  });
  await tapOn({ engine: two.engine });
  await still();
  const runs = () => p.evaluate(() => window.woodrail.routeShown().flatMap((r) => r.runs.map((x) => x.pieceId)));
  const before = await runs();
  // (The road the line is drawn by, of the two, taken up: a straight between the switches it runs over.)
  const road = two.top.find((i) => before.includes(i));
  const f0 = await p.evaluate(() => window.woodrail.framesDrawn);
  const gone = await p.evaluate((id) => window.woodrail.editor().remove(id), road);
  await p.waitForFunction(() => !!document.querySelector(".engine-extra .route-way-changed"), null, { timeout: 30000 }).catch(() => {});
  const said = await p.evaluate(() => document.querySelector(".engine-extra .route-way-changed")?.textContent);
  const after = await runs();
  check("route-ux-more (B6): the road its line ran by taken up, the card says it goes another way now (and it does)", gone && said === "Goes another way now: the track changed" && !after.includes(road) && after.length > 0, JSON.stringify({ road, gone, said, before: before.length, after: after.length }));
  await p.waitForFunction(() => !document.querySelector(".engine-extra .route-way-changed"), null, { timeout: 30000 }).catch(() => {});
  // (Counted paused: other trains on the shared Sandbox map may still be running. The flash runs on real time.)
  await p.evaluate(() => (window.woodrail.paused = true));
  // (Counted once the page is still by its own say (its tray pictures drawn, nothing moving: `quiet`), not after a fixed
  // 300 ms: on a loaded machine the page's last frames came later than that and were counted as drawn at rest.)
  await quiet(p, 20000);
  const fA = await p.evaluate(() => window.woodrail.framesDrawn);
  await p.waitForTimeout(1500);
  const fB = await p.evaluate(() => window.woodrail.framesDrawn);
  await p.evaluate(() => (window.woodrail.paused = false));
  check("route-ux-more (B6): the note goes after a few seconds, and the flash ends (no frames after)", !(await p.evaluate(() => !!document.querySelector(".engine-extra .route-way-changed"))) && fB - fA <= 1 && fA > f0, JSON.stringify({ f0, fA, fB }));
  await p.keyboard.press("Escape");
}

/**
 * Drag to reorder a route's stops, and two-way legs drawn as two lanes (the route UX audit's leftovers: heuristic 7,
 * F8), by the player's path on a 390×844 phone. An oval with a forest, a sawmill and a second forest, its train's route
 * planned by taps (its engine, Plan a route, the places, Done): a finger held on stop 3's chip lifts it, a bar shows
 * where it goes, and let go before stop 1 it's first; the train heads where it did, and Undo puts the order back. A
 * swipe (no hold) only scrolls. Dragged again: the train runs the stops in the new order (the payoff). Then a shuttle
 * planned by taps draws its legs as two lanes (the oval's, one way round, none), and nothing is drawn at rest. (Setup
 * only, not what's tested: the track and the trains put down in code; the run is the game's own sim and economy ticks,
 * ahead of SwiftShader's frames.)
 */
async function routeReorder(ctx, p) {
  await p.keyboard.press("Escape");
  const cdp = await ctx.newCDPSession(p);
  const build = (shape) => p.evaluate(async (shape) => {
    const w = window.woodrail;
    const { Layout } = await import("/src/track/index.ts");
    const S = await import("/src/routing/scenarios.ts");
    const scratch = new Layout();
    const ids = shape === "oval" ? S.oval(scratch).ids : S.shuttleLine(scratch, 4);
    const all = [...scratch.pieceIds()];
    const g = await window.__openGround(all.map((i) => [scratch.getPiece(i).pose.x, scratch.getPiece(i).pose.z]), { pieceGap: 500 });
    if (!g) throw new Error(`no open ground for the ${shape}`);
    const types = shape === "oval" ? { [ids[0]]: "depot-forest", [ids[7]]: "depot-sawmill", [ids[9]]: "depot-forest" } : { [ids[0]]: "depot-forest", [ids[ids.length - 1]]: "depot-sawmill" };
    const placed = w.editor().placeRun(all.map((i) => {
      const q = scratch.getPiece(i);
      return { type: types[i] ?? q.type, pose: { x: q.pose.x + g.x, z: q.pose.z + g.z, heading: q.pose.heading }, y: 0, flipped: q.flipped };
    }));
    const at = (i) => placed[all.indexOf(i)];
    const depot = (id, role) => w.economy.depotAtPiece(id) ?? w.economy.addDepot(role, id);
    const places = shape === "oval" ? [depot(at(ids[0]), "forest").id, depot(at(ids[7]), "sawmill").id, depot(at(ids[9]), "forest").id] : [depot(at(ids[0]), "forest").id, depot(at(ids[ids.length - 1]), "sawmill").id];
    const r = w.sim.addTrain(["engine", "timber"], { pieceId: at(ids[2]), pathIndex: 0, s: 150, reversed: false });
    if (r.kind !== "placed") throw new Error("no room for a train");
    const engine = w.sim.getTrain(r.trainId).cars[0].id;
    w.sim.setLever(engine, 0);
    w.invalidate();
    return { engine, places };
  }, shape);
  const setup = await build("oval");
  const { tapOn, tapButton, still } = mapHelpers(p);
  await p.setViewportSize({ width: 390, height: 844 });
  await p.evaluate(() => window.woodrail.follow(-1));
  const route = () => p.evaluate((e) => {
    const r = window.woodrail.economy.routeOf(e);
    return { stops: r?.stops.map((s) => s.depotId) ?? [], heading: r ? r.stops[r.next].depotId : -1 };
  }, setup.engine);
  const plan = async (o) => {
    await tapOn({ engine: o.engine });
    await tapButton(".engine-extra .route-plan");
    for (const d of o.places) await tapOn({ depot: d });
    await tapButton(".line-sheet .route-plan.on");
    await still();
  };
  await plan(setup);
  const planned = await route();
  check("route-reorder: a three-stop route planned by taps", JSON.stringify(planned.stops) === JSON.stringify(setup.places), JSON.stringify(planned));
  const lanesOval = await p.evaluate(() => window.woodrail.routeLanes());
  // (Lines UI redesign 2026-11-16: the card's line is read only, its pegs open the sheet; stops are reordered there, by
  // the grip at a row's end.)
  const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, timestamp: Date.now() / 1000, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
  const openSheet = async () => {
    await tapOn({ engine: setup.engine });
    await tapButton(".engine-extra .route-plan");
    await p.waitForSelector(".line-sheet:not([hidden]) .ls-stop", { timeout: 15000 });
    // (The sheet slides up as it opens: its rows measured once it's still.)
    await p.waitForTimeout(700);
    await frames(p);
  };
  /** Stop `from`'s grip held and dragged to the top of stop `to`'s row; `mid` runs before it lifts. */
  const dragRow = async (from, to, mid) => {
    const pts = await p.evaluate(([from, to]) => {
      const row = (k) => document.querySelector(`.ls-stop[data-stop='${k}']`);
      row(from).scrollIntoView({ block: "nearest" });
      const h = row(from).querySelector(".ls-handle").getBoundingClientRect();
      const t = row(to).getBoundingClientRect();
      return { x: h.x + h.width / 2, y: h.y + h.height / 2, ty: to < from ? t.top + 6 : t.bottom - 6, h: h.height, w: h.width };
    }, [from, to]);
    await touch("touchStart", pts.x, pts.y);
    for (let k = 1; k <= 12; k++) {
      await touch("touchMove", pts.x, pts.y + ((pts.ty - pts.y) * k) / 12);
      await p.waitForTimeout(25);
    }
    await frames(p);
    const seen = mid ? await mid() : null;
    await touch("touchEnd", 0, 0);
    await p.waitForTimeout(500);
    await frames(p);
    return { pts, seen };
  };
  await openSheet();
  if (process.env.E2E_SHOTS) await shot(p, `${process.env.E2E_SHOTS}/route-reorder-hint.jpg`, { type: "jpeg", quality: 80 });
  // Held by its grip, stop 3 lifts; dragged above stop 1, the bar shows there; let go, it's first.
  const { pts, seen: mid } = await dragRow(2, 0, async () => {
    if (process.env.E2E_SHOTS) await shot(p, `${process.env.E2E_SHOTS}/route-reorder-drag.jpg`, { type: "jpeg", quality: 80 });
    return p.evaluate(() => ({ lifted: document.querySelector(".ls-stop.lifted")?.dataset.stop, bar: !!document.querySelector(".ls-drop-bar") }));
  });
  check("route-reorder: a stop's grip in the sheet is a finger high (44 px)", pts.h >= 44, JSON.stringify(pts));
  const moved = await route();
  check("route-reorder: held by its grip, stop 3 lifts and a bar shows where it goes", mid.lifted === "2" && mid.bar, JSON.stringify(mid));
  check("route-reorder: let go above stop 1, it's stop 1 now, and the train heads where it did", JSON.stringify(moved.stops) === JSON.stringify([setup.places[2], setup.places[0], setup.places[1]]) && moved.heading === planned.heading, JSON.stringify({ moved, planned }));
  await tapButton(".line-sheet .route-plan.on");
  await still();
  const chips = await p.evaluate(() => [...document.querySelectorAll(".engine-extra .route-chip[data-stop]")].map((c) => c.querySelector(".route-num").textContent));
  check("route-reorder: back on the card, its line's pegs read 1 2 3", JSON.stringify(chips) === '["1","2","3"]', JSON.stringify(chips));
  await tapButton('button[aria-label="Undo (Ctrl+Z)"]');
  await frames(p);
  const undone = await route();
  check("route-reorder: Undo puts the order back, the train heading where it did", JSON.stringify(undone.stops) === JSON.stringify(setup.places) && undone.heading === planned.heading, JSON.stringify(undone));
  // Again, and the payoff: the train runs the stops in the new order.
  await openSheet();
  await dragRow(2, 0);
  await tapButton(".line-sheet .route-plan.on");
  await still();
  const order = (await route()).stops;
  await p.keyboard.press("Escape");
  const run = await p.evaluate((o) => {
    const w = window.woodrail;
    w.sim.setLever(o.engine, 1);
    const came = [];
    let was = w.economy.routeOf(o.engine).next;
    for (let i = 0; i < 300 * 120 && came.length < 5; i++) {
      w.sim.tick();
      w.economy.tick();
      w.economy.drainEvents();
      const r = w.economy.routeOf(o.engine);
      if (r.next !== was) came.push(r.stops[was].depotId);
      was = r.next;
    }
    w.sim.setLever(o.engine, 0);
    for (let i = 0; i < 20 * 120; i++) (w.sim.tick(), w.economy.tick(), w.economy.drainEvents());
    w.invalidate();
    return came;
  }, setup);
  const k0 = order.indexOf(run[0]);
  const inOrder = run.length >= 4 && k0 !== -1 && run.every((d, i) => d === order[(k0 + i) % order.length]);
  check("route-reorder: the train comes to its stops in the new order", inOrder, JSON.stringify({ order, run }));
  // Two lanes: a shuttle's legs (there and back over the same track) drawn as two lanes; the oval's, one way, aren't.
  const shuttle = await build("shuttle");
  await plan(shuttle);
  const lanes = await p.evaluate(() => window.woodrail.routeLanes());
  if (process.env.E2E_SHOTS) {
    await p.evaluate(async (e) => {
      const w = window.woodrail;
      const t = w.sim.findCar(e).train.world[0];
      w.director.glideTo(new w.controls.target.constructor(t.x, t.y, t.z), 700, { duration: 0.2 });
    }, shuttle.engine);
    await still();
    await shot(p, `${process.env.E2E_SHOTS}/route-reorder-lanes.jpg`, { type: "jpeg", quality: 80 });
  }
  check("route-reorder (F8): a shuttle's legs are two lanes between its stops; the oval's one-way legs, at most a turn at a stop", lanes >= 2 * 4 * 216 * 0.9 && lanesOval <= 2 * 216, JSON.stringify({ lanes, lanesOval }));
  await p.evaluate(() => (window.woodrail.paused = true));
  // (Counted once the page is still by its own say, as route-ux-more's: a fixed 300 ms counted a loaded machine's late frames.)
  await quiet(p, 20000);
  const fA = await p.evaluate(() => window.woodrail.framesDrawn);
  await p.waitForTimeout(1200);
  const fB = await p.evaluate(() => window.woodrail.framesDrawn);
  await p.evaluate(() => (window.woodrail.paused = false));
  check("route-reorder (F8): nothing drawn at rest with the lanes shown", fB - fA <= 1, JSON.stringify({ fA, fB }));
  await p.keyboard.press("Escape");
}

/**
 * Copying and reversing a line, and lines sharing track drawn side by side (the route UX audit's heuristic 7 and F9),
 * by the player's path on a 390×844 phone. An oval with a forest, a sawmill and a second forest, and two free trains:
 * the first's line planned by taps. ☰ → Lines → Copy: a new line with the same stops, the second train on it, its card
 * open; the Lines view draws the two side by side where they share track. Reverse on the copy: its stops the other way
 * round (said), and on this ring its train turned round (said; it points the other way); Undo puts them back and turns
 * it again; reversed again, and the first line too, both trains run the other way round the oval, the copy's coming to
 * its stops in the reversed order, each the next one round (the payoff: not the long way round to each).
 * (Setup only, not what's tested: the track and the trains put down in code; the run is the game's own sim and
 * economy ticks.)
 */
async function routeShare(ctx, p) {
  await p.keyboard.press("Escape");
  const setup = await p.evaluate(async () => {
    const w = window.woodrail;
    const { Layout } = await import("/src/track/index.ts");
    const S = await import("/src/routing/scenarios.ts");
    const scratch = new Layout();
    const ids = S.oval(scratch).ids;
    const g = await window.__openGround(ids.map((i) => [scratch.getPiece(i).pose.x, scratch.getPiece(i).pose.z]), { pieceGap: 500 });
    if (!g) throw new Error("no open ground for the oval");
    const types = { 0: "depot-forest", 7: "depot-sawmill", 9: "depot-forest" };
    const placed = w.editor().placeRun(ids.map((i, k) => {
      const q = scratch.getPiece(i);
      return { type: types[k] ?? q.type, pose: { x: q.pose.x + g.x, z: q.pose.z + g.z, heading: q.pose.heading }, y: 0, flipped: q.flipped };
    }));
    const depot = (id, role) => w.economy.depotAtPiece(id) ?? w.economy.addDepot(role, id);
    const places = [depot(placed[0], "forest").id, depot(placed[7], "sawmill").id, depot(placed[9], "forest").id];
    const engines = [placed[2], placed[12]].map((pieceId) => {
      const r = w.sim.addTrain(["engine", "timber"], { pieceId, pathIndex: 0, s: 100, reversed: false });
      if (r.kind !== "placed") throw new Error("no room for a train");
      const e = w.sim.getTrain(r.trainId).cars[0].id;
      w.sim.setLever(e, 0);
      return e;
    });
    // (The copy's train is the free train nearest the line's places that can reach it: this oval's second.)
    w.invalidate();
    return { engines, places };
  });
  const { tapOn, tapButton, still } = mapHelpers(p);
  await p.setViewportSize({ width: 390, height: 844 });
  await p.evaluate(() => window.woodrail.follow(-1));
  const lineOf = (e) => p.evaluate((e) => {
    const w = window.woodrail;
    const id = w.economy.lineIdOf.get(e);
    const l = id === undefined ? undefined : w.economy.lines.get(id);
    return l ? { id: l.id, name: l.name, colour: l.colour, stops: l.stops.map((s) => s.depotId) } : null;
  }, e);
  // The first train's line, by taps.
  await tapOn({ engine: setup.engines[0] });
  await tapButton(".engine-extra .route-plan");
  for (const d of setup.places) await tapOn({ depot: d });
  await tapButton(".line-sheet .route-plan.on");
  await still();
  const first = await lineOf(setup.engines[0]);
  check("route-share: a line planned by taps", JSON.stringify(first?.stops) === JSON.stringify(setup.places), JSON.stringify(first));
  await p.keyboard.press("Escape");
  const openLinesView = async () => {
    await p.waitForFunction(() => window.woodrail.interaction.openEngineCarId === -1, null, { timeout: 10000 });
    await tapButton('button[aria-label="Menu"]');
    await p.evaluate(() => [...document.querySelectorAll(".menu button")].find((b) => b.textContent === "Lines")?.setAttribute("data-e2e", "lines"));
    await tapButton(".menu button[data-e2e='lines']");
    await p.waitForFunction(() => { const v = document.querySelector(".lines-view"); return v && !v.hidden; }, null, { timeout: 30000 });
    await frames(p);
  };
  // A line's action, by its words: its row tapped in the Lines list (the row by the line's name), then the sheet's ⋯.
  // (Reverse: the sheet then Done, back to the list.)
  const tapAction = async (lineName, words) => {
    const tag = () =>
      p.evaluate((n) => {
        const row = [...document.querySelectorAll(".lines-row")].find((r) => r.querySelector(".lines-name")?.textContent === n);
        if (row?.getAttribute("data-e2e-act") === "1") return;
        document.querySelectorAll("[data-e2e-act]").forEach((b) => b.removeAttribute("data-e2e-act"));
        row?.setAttribute("data-e2e-act", "1");
      }, lineName);
    await tapButton("[data-e2e-act='1']", tag);
    await tapButton(".line-sheet .ls-more");
    await tapButton(words === "Copy" ? ".line-sheet .ls-copy" : ".line-sheet .ls-reverse");
    if (words === "Reverse") await tapButton(".line-sheet .route-plan.on");
  };
  await openLinesView();
  // (Its own row, by name: lines from the groups before stand in the list too.)
  await p.evaluate((n) => [...document.querySelectorAll(".lines-row")].find((r) => r.querySelector(".lines-name")?.textContent === n)?.setAttribute("data-e2e-row", "1"), first.name);
  await tapButton(".lines-row[data-e2e-row='1']");
  await tapButton(".line-sheet .ls-more");
  const acts = await p.evaluate(() => {
    const v = document.querySelector(".line-sheet").getBoundingClientRect();
    return [...document.querySelectorAll(".line-sheet .ls-menu button")].map((b) => { const r = b.getBoundingClientRect(); return { t: b.textContent, h: Math.round(r.height), w: Math.round(r.width), inside: r.left >= v.left && r.right <= v.right + 0.5, clipped: b.scrollWidth > b.clientWidth + 1 }; });
  });
  check("route-share: a line's sheet's ⋯ offers Copy, Reverse, Show and Delete, 44 px or more, inside the sheet at 390 px", acts.map((a) => a.t).join(",") === "Copy,Reverse,Show,Delete" && acts.every((a) => a.h >= 44 && a.w >= 44 && a.inside && !a.clipped), JSON.stringify(acts));
  await tapButton(".line-sheet .route-plan.on");
  await tapAction(first.name, "Copy");
  // (A copy has no train yet: on its Trains tab, the free train put on it.)
  await p.waitForFunction((e) => !!document.querySelector(`.ls-add-train[data-engine='${e}']`), setup.engines[1], { timeout: 30000 }).catch(() => {});
  await tapButton(`.ls-add-train[data-engine='${setup.engines[1]}']`);
  const copy = await lineOf(setup.engines[1]);
  check("route-share: Copy makes a new line with the same stops, in another colour; on its Trains tab the free train is put on it", !!copy && copy.id !== first.id && copy.colour !== first.colour && JSON.stringify(copy.stops) === JSON.stringify(first.stops) && JSON.stringify((await lineOf(setup.engines[0]))?.stops) === JSON.stringify(first.stops), JSON.stringify({ copy, first }));
  await tapButton(".line-sheet .route-plan.on");
  await tapButton(".lines-view .lines-close");
  // F9: in the Lines view, the two lines over the same track side by side.
  await openLinesView();
  await still();
  const shared = await p.evaluate(() => window.woodrail.linesShared());
  if (process.env.E2E_SHOTS) {
    await shot(p, `${process.env.E2E_SHOTS}/route-share-lines.jpg`, { type: "jpeg", quality: 80 });
    await p.evaluate(async (e) => {
      const w = window.woodrail;
      const t = w.sim.findCar(e).train.world[0];
      w.director.glideTo(new w.controls.target.constructor(t.x, t.y, t.z), 900, { duration: 0.2 });
    }, setup.engines[0]);
    await still();
    await shot(p, `${process.env.E2E_SHOTS}/route-share-close.jpg`, { type: "jpeg", quality: 80 });
  }
  check("route-share (F9): the two lines over the same track are drawn side by side in the Lines view", shared >= 2000, JSON.stringify({ shared }));
  // Reverse on the copy: said; its stops the other way round, the first line's not; on this ring (an oval) its train
  // turned round, pointing the other way. Undo puts the stops back and turns it again.
  // (Which way an engine points round the oval: + one way, − the other; its front axle from its rear, by its facing,
  // crossed with where it is from the oval's middle.)
  const roundWay = (e) => p.evaluate(([e, places]) => {
    const w = window.woodrail;
    const f = w.sim.findCar(e);
    const [a, b] = [f.train.world[2 * f.index], f.train.world[2 * f.index + 1]];
    const s = f.train.cars[f.index].facing;
    const ps = places.map((d) => w.layout.getPiece(w.economy.depot(d).pieceId).pose);
    const mid = { x: ps.reduce((t, q) => t + q.x, 0) / ps.length, z: ps.reduce((t, q) => t + q.z, 0) / ps.length };
    const at = { x: (a.x + b.x) / 2 - mid.x, z: (a.z + b.z) / 2 - mid.z };
    return Math.sign(at.x * (a.z - b.z) * s - at.z * (a.x - b.x) * s);
  }, [e, setup.places]);
  const way0 = await roundWay(setup.engines[1]);
  await tapAction(copy.name, "Reverse");
  await frames(p);
  const reversed = await lineOf(setup.engines[1]);
  const said = await p.evaluate(() => [...document.querySelectorAll(".toast")].map((t) => t.textContent).join(" | "));
  const way1 = await roundWay(setup.engines[1]);
  check("route-share: Reverse runs the copy's stops the other way round (said), the first line as it was", JSON.stringify(reversed?.stops) === JSON.stringify([...first.stops].reverse()) && JSON.stringify((await lineOf(setup.engines[0]))?.stops) === JSON.stringify(first.stops) && said.includes("runs the other way round now"), JSON.stringify({ reversed, said }));
  check("route-share (ring): on the oval, Reverse turns the copy's train round (said): it points the other way round", way0 !== 0 && way1 === -way0 && said.includes("its train turned round"), JSON.stringify({ way0, way1, said }));
  if (process.env.E2E_SHOTS) await p.screenshot({ path: `${process.env.E2E_SHOTS}/route-ring-reversed.jpg`, type: "jpeg", quality: 80 });
  await tapButton('button[aria-label="Undo (Ctrl+Z)"]');
  await frames(p);
  const back = await lineOf(setup.engines[1]);
  const wayBack = await roundWay(setup.engines[1]);
  check("route-share: Undo puts the copy's stops back, and its train turned the way it ran", JSON.stringify(back?.stops) === JSON.stringify(first.stops) && wayBack === way0, JSON.stringify({ back, wayBack, way0 }));
  await tapAction(copy.name, "Reverse");
  await frames(p);
  // (The first line reversed too: both trains then run the same way round, not head on along one track.)
  await tapAction(first.name, "Reverse");
  await frames(p);
  await tapButton(".lines-view .lines-close");
  // The payoff: the copy's train comes to its stops in the reversed order, running the other way round the oval, each
  // the next one round: three stops in about a lap (gone the long way round to each, it would be two or more).
  const order = (await lineOf(setup.engines[1])).stops;
  // (Both lines' trains run: the first, stood on the same oval, would otherwise hold the copy's up behind it.)
  const run = await p.evaluate(([e, other]) => {
    const w = window.woodrail;
    w.sim.setLever(e, 1);
    w.sim.setLever(other, 1);
    const came = [];
    // (How far it runs between its first stop and its third: the lap it takes, against the oval's own length.)
    let moved = 0;
    let last = null;
    let was = w.economy.routeOf(e).next;
    for (let i = 0; i < 400 * 120 && came.length < 4; i++) {
      w.sim.tick();
      w.economy.tick();
      w.economy.drainEvents();
      const t = w.sim.findCar(e).train.world[0];
      if (came.length >= 1 && last) moved += Math.hypot(t.x - last.x, t.z - last.z);
      last = { x: t.x, z: t.z };
      const r = w.economy.routeOf(e);
      if (r.next !== was) came.push({ d: r.stops[was].depotId, moved });
      was = r.next;
    }
    w.sim.setLever(e, 0);
    w.sim.setLever(other, 0);
    for (let i = 0; i < 20 * 120; i++) (w.sim.tick(), w.economy.tick(), w.economy.drainEvents());
    w.invalidate();
    return { came };
  }, [setup.engines[1], setup.engines[0]]);
  const visits = run.came.map((c) => c.d);
  const k0 = order.indexOf(visits[0]);
  const wayRun = await roundWay(setup.engines[1]);
  check("route-share: the reversed copy's train comes to its stops in that order", visits.length >= 3 && k0 !== -1 && visits.every((d, i) => d === order[(k0 + i) % order.length]), JSON.stringify({ order, run }));
  // (Its first to its third stop: two of its three legs, well under a lap of the oval's 14 pieces of track; the long
  // way round, each leg nearly a lap, it was well over one.)
  const lapMm = 14 * 216 * 1.3;
  check("route-share (ring): it runs the other way round the oval, each stop the next one round (its first to its third stop in under a lap)", wayRun === -way0 && run.came.length >= 3 && run.came[2].moved < lapMm, JSON.stringify({ way0, wayRun, came: run.came, lapMm }));
  // (E2E_SHOTS: the copy's card as it runs, its ribbon on the map: where it's going, and which way round.)
  if (process.env.E2E_SHOTS) {
    await p.evaluate((e) => {
      const w = window.woodrail;
      w.sim.setLever(e, 1);
      for (let i = 0; i < 4 * 120; i++) (w.sim.tick(), w.economy.tick(), w.economy.drainEvents());
    }, setup.engines[1]);
    await tapOn({ engine: setup.engines[1] });
    await p.evaluate(() => (window.woodrail.paused = true));
    await still();
    await p.waitForTimeout(800);
    await p.screenshot({ path: `${process.env.E2E_SHOTS}/route-ring-card.jpg`, type: "jpeg", quality: 80 });
    await p.evaluate((e) => ((window.woodrail.paused = false), window.woodrail.sim.setLever(e, 0)), setup.engines[1]);
  }
  await p.keyboard.press("Escape");
}

/**
 * Reverse on a ring line whose train can't be turned round (another train close behind it), on a 390×844 phone: the
 * Lines view says why under the line, with Turn round to try again (44 px); the train in the way taken off (its card's
 * Remove), Turn round turns it, the note goes, and it runs the line's new way round. (Setup only: the oval and the two
 * trains, nose to tail, put down in code; the line planned by taps and the second train put on it by + Train.)
 */
async function routeRing(ctx, p) {
  await p.keyboard.press("Escape");
  const setup = await p.evaluate(async () => {
    const w = window.woodrail;
    const { Layout } = await import("/src/track/index.ts");
    const S = await import("/src/routing/scenarios.ts");
    const scratch = new Layout();
    const ids = S.oval(scratch).ids;
    const g = await window.__openGround(ids.map((i) => [scratch.getPiece(i).pose.x, scratch.getPiece(i).pose.z]), { pieceGap: 500 });
    if (!g) throw new Error("no open ground for the oval");
    const types = { 0: "depot-forest", 7: "depot-sawmill", 9: "depot-forest" };
    const placed = w.editor().placeRun(ids.map((i, k) => {
      const q = scratch.getPiece(i);
      return { type: types[k] ?? q.type, pose: { x: q.pose.x + g.x, z: q.pose.z + g.z, heading: q.pose.heading }, y: 0, flipped: q.flipped };
    }));
    const depot = (id, role) => w.economy.depotAtPiece(id) ?? w.economy.addDepot(role, id);
    const places = [depot(placed[0], "forest").id, depot(placed[7], "sawmill").id, depot(placed[9], "forest").id];
    // Nose to tail: the front one on the second straight, the other as close behind it as a train can be put.
    const { advanceCursor, createAdvance, flipCursor } = await import("/src/sim/index.ts");
    const r0 = w.sim.addTrain(["engine", "timber"], { pieceId: placed[2], pathIndex: 0, s: 100, reversed: false });
    if (r0.kind !== "placed") throw new Error("no room for a train");
    const ft = w.sim.getTrain(r0.trainId);
    let r1 = null;
    for (let d = 0; d < 400 && r1?.kind !== "placed"; d += 2) {
      const c = { ...ft.bogies[ft.bogies.length - 1] };
      flipCursor(w.layout, c);
      advanceCursor(w.layout, c, d, null, createAdvance());
      flipCursor(w.layout, c);
      r1 = w.sim.addTrain(["engine", "timber"], c);
    }
    if (r1?.kind !== "placed") throw new Error("no room behind it");
    const engines = [r0.trainId, r1.trainId].map((id) => {
      const e = w.sim.getTrain(id).cars[0].id;
      w.sim.setLever(e, 0);
      return e;
    });
    w.invalidate();
    return { engines, places };
  });
  const { tapOn, tapButton, still } = mapHelpers(p);
  await p.setViewportSize({ width: 390, height: 844 });
  await p.evaluate(() => window.woodrail.follow(-1));
  const [front, behind] = setup.engines;
  const lineOf = (e) => p.evaluate((e) => {
    const w = window.woodrail;
    const id = w.economy.lineIdOf.get(e);
    const l = id === undefined ? undefined : w.economy.lines.get(id);
    return l ? { id: l.id, name: l.name, stops: l.stops.map((s) => s.depotId) } : null;
  }, e);
  const facing = (e) => p.evaluate((e) => {
    const w = window.woodrail;
    const f = w.sim.findCar(e);
    const [a, b] = [f.train.world[2 * f.index], f.train.world[2 * f.index + 1]];
    const s = f.train.cars[f.index].facing;
    return { x: (a.x - b.x) * s, z: (a.z - b.z) * s };
  }, e);
  const dot = (u, v) => u.x * v.x + u.z * v.z;
  await tapOn({ engine: front });
  await tapButton(".engine-extra .route-plan");
  for (const d of setup.places) await tapOn({ depot: d });
  await tapButton(".line-sheet .route-plan.on");
  await still();
  const line = await lineOf(front);
  await p.keyboard.press("Escape");
  await p.waitForFunction(() => window.woodrail.interaction.openEngineCarId === -1, null, { timeout: 10000 });
  const openLinesView = async () => {
    await tapButton('button[aria-label="Menu"]');
    await p.evaluate(() => [...document.querySelectorAll(".menu button")].find((b) => b.textContent === "Lines")?.setAttribute("data-e2e", "lines"));
    await tapButton(".menu button[data-e2e='lines']");
    await p.waitForFunction(() => { const v = document.querySelector(".lines-view"); return v && !v.hidden; }, null, { timeout: 30000 });
    await frames(p);
  };
  // (The line's actions are in its sheet, from its row: + Add a train on its Trains tab; Reverse behind ⋯, then Done,
  // back to the list. Turn round is under the row in the list.)
  const tapAction = async (words) => {
    if (words === "Turn round") {
      await p.evaluate(() => [...document.querySelectorAll(".lines-note button")].find((b) => b.textContent === "Turn round")?.setAttribute("data-e2e-act", "1"));
      await tapButton("[data-e2e-act='1']");
      await p.evaluate(() => document.querySelectorAll("[data-e2e-act]").forEach((b) => b.removeAttribute("data-e2e-act")));
      return;
    }
    // (Its own row, by name: lines from the groups before stand in the list too.)
    await p.evaluate((n) => {
      document.querySelectorAll("[data-e2e-row]").forEach((r) => r.removeAttribute("data-e2e-row"));
      [...document.querySelectorAll(".lines-row")].find((r) => r.querySelector(".lines-name")?.textContent === n)?.setAttribute("data-e2e-row", "1");
    }, line.name);
    await tapButton(".lines-row[data-e2e-row='1']");
    if (words === "+ Train") {
      await p.waitForFunction(() => !!document.querySelector(".ls-add-train"), null, { timeout: 30000 }).catch(() => {});
      await tapButton(".ls-add-train");
    } else {
      await tapButton(".line-sheet .ls-more");
      await tapButton(".line-sheet .ls-reverse");
    }
    await tapButton(".line-sheet .route-plan.on");
  };
  // The train behind put on the line from Add a train in its sheet (the nearest free train that can reach it).
  await openLinesView();
  await tapAction("+ Train");
  const joined = await lineOf(behind);
  check("route-ring: a line planned by taps on an oval, the train behind put on it from its sheet's Trains tab", JSON.stringify(line?.stops) === JSON.stringify(setup.places) && joined?.id === line.id, JSON.stringify({ line, joined }));
  await tapButton(".lines-view .lines-close");
  await p.waitForFunction(() => window.woodrail.interaction.openEngineCarId === -1, null, { timeout: 10000 });
  const f0 = await facing(front);
  await openLinesView();
  await tapAction("Reverse");
  await frames(p);
  const note = await p.evaluate(() => {
    const n = document.querySelector(".lines-note");
    const v = document.querySelector(".lines-view").getBoundingClientRect();
    const btn = n?.querySelector("button");
    const r = btn?.getBoundingClientRect();
    return { text: n?.textContent ?? "", button: btn?.textContent ?? "", h: r ? Math.round(r.height) : 0, inside: !!r && r.left >= v.left && r.right <= v.right + 0.5, toast: [...document.querySelectorAll(".toast")].map((t) => t.textContent).join(" | ") };
  });
  const names = await p.evaluate(([a, b]) => [window.woodrail.sim.nameOf(a), window.woodrail.sim.nameOf(b)], [front, behind]);
  check("route-ring: Reverse with a train too close behind the front one: the Lines view says which and why, the long way round, with Turn round (44 px, in the sheet)", (note.text.includes(`${names[0]} has ${names[1]} too close behind to turn round`) || note.text.includes(`${names[0]} has no room to turn round`)) && note.text.includes("long way round") && note.button === "Turn round" && note.h >= 44 && note.inside && note.toast.includes("couldn't be turned round"), JSON.stringify({ note, names }));
  if (process.env.E2E_SHOTS) await p.screenshot({ path: `${process.env.E2E_SHOTS}/route-ring-stuck.jpg`, type: "jpeg", quality: 80 });
  await tapButton(".lines-view .lines-close");
  // The train in the way taken off, by its card's Remove.
  await tapOn({ engine: behind });
  await p.evaluate(() => [...document.querySelectorAll(".card button")].find((b) => b.textContent === "Remove" && b.offsetParent)?.setAttribute("data-e2e", "remove"));
  await tapButton("button[data-e2e='remove']");
  await p.waitForFunction((e) => !window.woodrail.sim.findCar(e), behind, { timeout: 30000 }).catch(() => {});
  await p.keyboard.press("Escape");
  await p.waitForFunction(() => window.woodrail.interaction.openEngineCarId === -1, null, { timeout: 10000 });
  await openLinesView();
  await tapAction("Turn round");
  await frames(p);
  const f1 = await facing(front);
  const gone = await p.evaluate(() => !document.querySelector(".lines-note"));
  check("route-ring: the train in the way removed, Turn round turns the front train (it points the other way), the note gone", gone && dot(f0, f1) < 0, JSON.stringify({ gone, f0, f1 }));
  await tapButton(".lines-view .lines-close");
  // The payoff: it comes to its stops in the reversed order.
  const order = (await lineOf(front)).stops;
  const came = await p.evaluate((e) => {
    const w = window.woodrail;
    w.sim.setLever(e, 1);
    const came = [];
    let was = w.economy.routeOf(e).next;
    for (let i = 0; i < 300 * 120 && came.length < 3; i++) {
      w.sim.tick();
      w.economy.tick();
      w.economy.drainEvents();
      const r = w.economy.routeOf(e);
      if (r.next !== was) came.push(r.stops[was].depotId);
      was = r.next;
    }
    w.sim.setLever(e, 0);
    for (let i = 0; i < 20 * 120; i++) (w.sim.tick(), w.economy.tick(), w.economy.drainEvents());
    w.invalidate();
    return came;
  }, front);
  const k0 = order.indexOf(came[0]);
  check("route-ring: turned round, it comes to its stops in the reversed order", came.length >= 3 && k0 !== -1 && came.every((d, i) => d === order[(k0 + i) % order.length]), JSON.stringify({ order, came }));
  await p.keyboard.press("Escape");
}

/** A phone's page in `mode`, on the map past the title and the first visit's help: what every group starts from. */
async function openMode(mode, { settle = false } = {}) {
  await boot();
  // (At a device scale of 1, not 2: nothing here looks at pixels, the layout is in CSS pixels either way, and a frame at
  // 2 costs SwiftShader half as much again. E2E_PHONE_DPR=2: as before. Not the game's test clock or moves a few to a
  // frame (lib/fast.mjs): checks here hold and pick up running trains by a finger, and at real-time game speed the
  // train moved on from under it; and a tray drag's moves batched lost a drop in a full run.)
  const ctx = (openContext = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: Number(process.env.E2E_PHONE_DPR ?? 1), isMobile: true, hasTouch: true }));
  // No favourites: the shelves start in the tray's first slot, where Back appears when one opens (under the finger).
  await ctx.addInitScript(() => localStorage.setItem("woodrail.favourites", "[]"));
  // Every click, counted before the game's own listeners (the click shield's included) see it.
  await ctx.addInitScript(() => {
    window.__allClicks = 0;
    window.addEventListener("click", () => window.__allClicks++, { capture: true });
  });
  await ctx.addInitScript(openGroundScript);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(URL);
  // The mode's card on the title screen: its main button (Continue, or the fresh start without a save).
  await p.waitForFunction((m) => !!window.woodrail && document.querySelector(`.title-card.mode-${m} .title-buttons .primary`) !== null, mode, { timeout: 180000 });
  await p.evaluate((m) => document.querySelector(`.title-card.mode-${m} .title-buttons .primary`).click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()), mode);
  await p.waitForFunction(() => document.querySelector(".tray .scroller .tray-group") !== null, null, { timeout: 60000 });
  // A first visit shows the camera tutorial (or, before it, the help over everything): close it as a player would.
  await p.evaluate(() => {
    const help = document.querySelector(".help");
    if (help && !help.hidden) help.querySelector("button.primary, .help-card button:last-of-type")?.click();
    document.querySelector(".coach:not([hidden]) .coach-skip")?.click();
  });
  await p.waitForFunction(() => { const h = document.querySelector(".help"); return !h || h.hidden || getComputedStyle(h).display === "none"; }, null, { timeout: 60000 });
  // A group other than the shelves first on the page (alone, or with E2E_FRESH): let the new page settle first (its
  // first frames compile shaders and build the map, a second or more each on SwiftShader), or it taps a piece before it
  // can be picked, or glides the view while the opening glide is under way. (In a full run the shelves' taps come
  // first, as ever: not settled, as the full run always was, so its views are where they always were.)
  if (settle) {
    await p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
    await frames(p);
  }
  const tapOn = async (selector) => {
    // (On a phone the favourites come first: a shelf may be scrolled out of view.)
    await p.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ inline: "center" }), selector);
    await frames(p);
    if (!(await p.$(selector))) throw new Error(`no ${selector}`);
    // (Tapped where it's the element itself the finger hits: its middle, once nothing's over it there. A tap that lands
    // on something else (the map, under a card) makes no click, and `tapped` waited its 60 s for one: e2e:touch's
    // feedback group, the gate of 2026-11-05, ☰'s Report a bug never tapped. Now what's on top is said, in 15 s.)
    const hit = await p
      .waitForFunction((sel) => {
        const e = document.querySelector(sel);
        const r = e?.getBoundingClientRect();
        if (!r || r.width === 0) return null;
        const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
        const top = document.elementFromPoint(x, y);
        return top && (e === top || e.contains(top)) ? [x, y] : null;
      }, selector, { timeout: 15000 })
      .then((h) => h.jsonValue(), () => null);
    if (!hit) {
      const over = await p.evaluate((sel) => {
        const r = document.querySelector(sel)?.getBoundingClientRect();
        const top = r && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        const say = (e) => (e ? `${e.tagName.toLowerCase()}.${[...e.classList].join(".")}` : "nothing");
        const v = window.visualViewport;
        const view = `viewport ${innerWidth}×${innerHeight}, visual ${Math.round(v.width)}×${Math.round(v.height)} at ${Math.round(v.offsetLeft)},${Math.round(v.offsetTop)} ×${v.scale.toFixed(2)}, scrolled ${scrollX},${scrollY}`;
        return r ? `${say(top)} (in ${say(top?.parentElement)}) at ${Math.round(r.left + r.width / 2)},${Math.round(r.top + r.height / 2)}; ${view}` : `no box; ${view}`;
      }, selector);
      throw new Error(`${selector} isn't what a tap on it would hit: ${over}`);
    }
    await tapped(p, () => p.touchscreen.tap(hit[0], hit[1]));
  };
  return { mode, ctx, p, tapOn };
}

/** A touch tap on each shelf opens it, and on Back goes back (each stays). */
async function shelves({ mode, p, tapOn }) {
  const inGroup = () => p.evaluate(() => document.querySelector(".tray").classList.contains("in-group"));
  for (const shelf of ["Straight", "Curve", "Switch"]) {
    await tapOn(`.scroller .tray-group[data-shelf="${shelf}"]`);
    // (`tapOn` waited for the tap's click: the shelf must still be open after it.)
    check(`${mode}: a touch tap on the ${shelf} shelf opens it (and it stays open)`, await inGroup());
    if (!(await inGroup())) continue;
    await tapOn(".scroller .tray-back");
    check(`${mode}: a touch tap on Back goes back to the shelves (and stays there)`, !(await inGroup()));
  }
}

/**
 * Each Sandbox check on its own: one that can't set up, or throws, fails only itself ("<name>: ran to the end") and the
 * run goes on. Then what it laid is taken up (harness shortcut, setup only: the trains on it, then its pieces, places
 * with them), so the small Sandbox map has room for the next, whatever the checks before did.
 */
/** The Sandbox page's phone, as `openMode` opens it. */
const PHONE = { width: 390, height: 844 };
async function step(name, p, fn) {
  // (Pieces by type and where they lie: a reload, as some checks make, gives out piece and car ids afresh.)
  const pieceKeys = () => p.evaluate(() => [...window.woodrail.layout.pieceIds()].map((i) => { const q = window.woodrail.layout.getPiece(i); return `${q.type}@${Math.round(q.pose.x)},${Math.round(q.pose.z)}`; }));
  const before = await pieceKeys();
  // (The phone a fresh page has, as when the group runs alone: groups that try a 360×740 phone left it so, and the
  // gate's feedback group then tapped ☰'s Report a bug at y 754, below a 740 px page: no click, a 60 s wait.)
  const size = p.viewportSize();
  if (size.width !== PHONE.width || size.height !== PHONE.height) {
    await p.setViewportSize(PHONE);
    await frames(p);
  }
  try {
    await fn();
  } catch (e) {
    // (With the line of this script it stopped at: a wait that timed out says which.)
    const at = String(e?.stack ?? "").split("\n").filter((l) => l.includes("touch.mjs")).slice(0, 3).map((l) => l.trim().replace(/\(.*touch\.mjs:/, "(touch.mjs:")).join(" < ");
    check(`${name}: ran to the end`, false, `${String(e?.message ?? e).split("\n")[0]} ${at}`);
  }
  await p.keyboard.press("Escape");
  const left = await p.evaluate((before) => {
    const w = window.woodrail;
    w.paused = false;
    const key = (i) => { const q = w.layout.getPiece(i); return `${q.type}@${Math.round(q.pose.x)},${Math.round(q.pose.z)}`; };
    const ids = [...w.layout.pieceIds()].filter((i) => !before.includes(key(i))).reverse();
    // Trains standing on what's taken up go first (a train put down on the seed's own track stays).
    for (const id of w.sim.trainIds()) if (w.sim.getTrain(id).bogies.some((b) => ids.includes(b.pieceId))) w.sim.removeTrain(id);
    w.economy.prune();
    // (A piece may hold up another, as points hold their roads: taken up over a few passes.)
    for (let pass = 0; pass < 4; pass++) for (const id of ids) if (w.layout.getPiece(id)) w.editor().remove(id);
    w.invalidate();
    return ids.filter((id) => w.layout.getPiece(id)).length;
  }, before);
  if (left) check(`${name}: what it laid is taken up after`, false, `${left} pieces left`);
}

// The groups, in the full run's order: Sandbox's shelves and checks on one page, then Game's shelves on another.
// (E2E_FRESH=1: each group on a page of its own, as when it runs alone.)
const suite = groups("touch", { results, errors, check });
const SANDBOX = {
  "map-taps": (f) => mapTaps(f.p),
  "select-drag": (f) => selectThenDrag(f.ctx, f.p),
  redrawn: (f) => redrawnControl(f.ctx, f.p),
  flick: (f) => flickOut(f.ctx, f.p, f.tapOn),
  "lever-pins": (f) => leverPins(f.ctx, f.p),
  "under-car": (f) => shortUnderCar(f.ctx, f.p),
  "toast-through": (f) => toastTapsThrough(f.p),
  trap: (f) => putAwayButton(f.p),
  "dead-end": (f) => deadEndContinue(f.p),
  routes: (f) => twoRoutes(f.ctx, f.p),
  defaults: (f) => leverDefault(f.ctx, f.p),
  restore: (f) => routeRestore(f.ctx, f.p),
  wait: (f) => routeWait(f.ctx, f.p),
  wye: (f) => wyeLevers(f.ctx, f.p, f.tapOn),
  stuck: (f) => stuckHeadOn(f.ctx, f.p, f.tapOn),
  "stuck-lines": (f) => stuckHeadOn(f.ctx, f.p, f.tapOn, true),
  forward: (f) => forwardRoute(f.ctx, f.p),
  "hand-wait": (f) => handWait(f.ctx, f.p),
  "leave-now": (f) => leaveNowWait(f.ctx, f.p),
  via: (f) => viaRoute(f.ctx, f.p),
  follow: (f) => followGap(f.ctx, f.p, f.tapOn),
  "route-keep": (f) => routeKeep(f.ctx, f.p, f.tapOn),
  "tight-curves": (f) => tightCurves(f.ctx, f.p, f.tapOn),
  blocker: (f) => showBlocker(f.ctx, f.p),
  "train-card": (f) => trainCardAll(f.p),
  "place-facing": (f) => placeFacing(f.ctx, f.p, f.tapOn),
  "front-join": (f) => frontJoin(f.ctx, f.p, f.tapOn),
  "tabs-reach": (f) => tabsReach(f.p),
  feedback: (f) => feedbackFlow(f.p, { press: f.tapOn, check, label: "feedback" }),
  "route-ux": (f) => routeUx(f.ctx, f.p),
  "route-ux-more": (f) => routeUxMore(f.ctx, f.p),
  "route-reorder": (f) => routeReorder(f.ctx, f.p),
  "route-share": (f) => routeShare(f.ctx, f.p),
  "route-ring": (f) => routeRing(f.ctx, f.p),
  // The tech tree's track pieces (track-pieces.mjs): slips, the double three-way, a turntable turned by a tap on a road.
  slips: (f) => slipsGroup(f, check),
  "double-three-way": (f) => doubleThreeWayGroup(f, check),
  split: (f) => splitGroup(f, check),
  "splice-points": (f) => splicePointsGroup(f, check),
  "turntable-taps": (f) => turntableGroup(f, check),
};
let fixture = null;
const FRESH = process.env.E2E_FRESH === "1";
const closeFixture = async () => {
  // (A mode that threw leaves its page running, a sim and a renderer the next mode's load would share the CPU with.)
  await openContext?.close().catch(() => {});
  openContext = null;
  fixture = null;
};
const inMode = (mode, fn, { settle = true } = {}) => async () => {
  if (!fixture || fixture.mode !== mode || FRESH) {
    await closeFixture();
    const opening = Date.now();
    try {
      fixture = await openMode(mode, { settle });
    } catch (e) {
      // (As before the groups: a page that can't open fails "<mode>: ran to the end". What the page and the dev server
      // did meanwhile, printed after it: a crash, a navigation, a reload.)
      check(`${mode}: ran to the end`, false, String(e?.message ?? e).split("\n")[0]);
      printEvents(opening, `${mode}: page and server events while it opened`);
      await closeFixture();
      return;
    }
  } else {
    // (A group before may have ended on a page it reloaded (`routes`, `defaults`): past its loading screen and settled
    // before this one's first tap. turntable-taps' taps after `routes` did nothing on CI, 2026-12-27: the likely
    // cause, not reproduced; `tapAt.picked` now says what was over the map.)
    await fixture.p.waitForFunction(() => !!document.querySelector("#loading.done"), null, { timeout: 180000 }).catch(() => {});
    await fixture.p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  }
  await fn(fixture);
};
suite.add("sandbox-shelves", inMode("sandbox", (f) => shelves(f), { settle: false }));
for (const [name, fn] of Object.entries(SANDBOX)) suite.add(name, inMode("sandbox", (f) => step(name, f.p, () => fn(f))));
suite.add("game-shelves", inMode("game", (f) => shelves(f), { settle: false }));
await suite.run();
await closeFixture();
check("no page errors", errors.length === 0, errors.join(" | "));
await b?.close();
await server?.close();
suite.finish();
