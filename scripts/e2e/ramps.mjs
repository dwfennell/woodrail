// End-to-end: curved ramps on the player's path (`npm run e2e:ramps`). On a desktop Sandbox (#seed-24), three lines, each
// piece taken from the tray and clicked on at the free end before it, so each joins:
// - the S: a straight, the tight curve, its curved ramp flipped the other way (Flip), and a tight curve on top (QA: once
//   "Another piece is in the way");
// - the spiral: a straight, the curve, its curved ramp, and the curve on top: the ramp, and the curve on it, turning on
//   as the curve before each does, with no Flip (QA: it came unflipped, an S-bend; #8);
// - the wide: a straight, the wide curve flipped (Flip), and its curved ramp, which turns on that way too;
// - the drag (#8): a curve dragged out of the tray, then the next five waiting at its end tapped (turning on, not an
//   S-bend), and a seventh Flipped while it waits (an S, as the player chose).
// A ramp from the ground stands on its own support (no riser put under it). On each, an engine from the Trains tab on
// the straight, started with its card's Go, climbs to the top and runs on to the line's end there, where it stops, on
// the rails. Starts its own dev server on any free port. Chromium as for e2e:roads.
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { batterySaverIn, mouseMoves, steps as moveSteps, testClockIn } from "./lib/fast.mjs";
import { groups } from "./lib/groups.mjs";

const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const results = [];
const errors = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
};
// Groups (lib/groups.mjs: `-- --list`, E2E_ONLY, a killed run resumes): a lane each (wide, s, spiral) and the drag,
// each on the one page, cleared of what the one before laid, finding its own room on the map.
const suite = groups("ramps", { results, errors, check });
let server = null;
let b = null;
/** The page: opened by `boot` when the first group that runs needs it (`--list` and an all-cached run open nothing). */
let p = null;
/** The heading a piece from the tray goes down at (the view's), read once by `boot`. */
let HEADING = 0;
/** The pieces the map started with: `takeUp` leaves them. */
let START = [];

async function boot() {
  server = await createServer({ server: { port: 0, strictPort: false }, logLevel: "warn" });
  await server.listen();
  await server.warmupRequest("/src/main.ts");
  // (Seed 24: room on open ground for a wide curve and its ramp, either way round.)
  const URL = `${server.resolvedUrls.local[0].replace(/\/$/, "")}/#seed-24`;
  b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  // (The test clock: each engine's climb is game time, which at a 0.1 s step a slow frame crawled. lib/fast.mjs.)
  testClockIn(b);
  // (And the desktop page as Battery saver: its high tier's two effects cost seconds a frame under SwiftShader, and every
  // mouse move waits for a frame. Nothing here looks at pixels. lib/fast.mjs.)
  batterySaverIn(b);
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
  p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(String(e)));
  await p.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
  await p.goto(URL);
  await p.waitForFunction(() => !!window.woodrail && document.querySelector(".title-card.mode-sandbox .title-buttons .primary") !== null, null, { timeout: 180000 });
  await p.evaluate(() => document.querySelector(".title-card.mode-sandbox .title-buttons .primary").click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
  await p.waitForFunction(() => window.woodrail?.mode?.() === "sandbox" && !window.woodrail.title.shown && document.querySelector(".tray .scroller .tray-group") !== null, null, { timeout: 120000 });
  // The heading a piece from the tray goes down at: the game's own, for the view as it is (nothing here turns it).
  // (Once one put down where the view opened, then undone: refused there, a hill, it was taken as 0, not the -135° the
  // pieces then went down at, and every place was checked for a line turned another way from the one built.)
  [HEADING, START] = await p.evaluate(() => [window.woodrail.interaction.cameraHeading(), [...window.woodrail.layout.pieceIds()]]);
}

/**
 * The map as it started: this run's trains and pieces taken up (setup, not a player's path), and the tray's Flip, kept
 * from one piece to the next, put back by its button. Before each group and each new try, so what an earlier one laid
 * isn't in the way (the drag, after the lanes, found places only along the map's edge).
 */
const takeUp = async () => {
  await p.keyboard.press("Escape");
  await p.evaluate((start) => {
    const w = window.woodrail;
    w.interaction.clearSelection();
    w.hud.hideCards();
    for (const id of [...w.sim.trainIds()]) w.sim.removeTrain(id);
    const laid = [...w.layout.pieceIds()].filter((id) => !start.includes(id));
    if (laid.length) w.editor().removeGroup(laid);
  }, START);
  await tab("Track");
  if (await p.evaluate(() => window.woodrail.interaction.trayFlipped)) {
    const f = await flipButton();
    if (f) await p.mouse.click(f[0], f[1]);
  }
  await frames();
};

const frames = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const tab = async (label) => {
  await p.evaluate((label) => [...document.querySelectorAll(".tray .tabs .tab")].find((t) => t.textContent.trim() === label).click(), label);
  await frames();
};
const pressAt = async (sel, k = 0) => {
  const r = await p.evaluate(([sel, k]) => { const e = document.querySelectorAll(sel)[k]; if (!e) return null; e.scrollIntoView({ inline: "center" }); const q = e.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; }, [sel, k]);
  if (r) await p.mouse.click(r[0], r[1]);
  await frames();
  return !!r;
};
/** A tray item by its exact key, among the favourites or on a shelf (opened for it, as a player would). */
const item = async (key) => {
  const find = () => p.evaluate((key) => { const e = document.querySelector(`.scroller .tray-item[data-key="${key}"]`); if (!e) return null; e.scrollIntoView({ inline: "center" }); const q = e.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; }, key);
  const r0 = await find();
  if (r0) return r0;
  // Its shelf, by the tray's own catalogue: back to the shelves, then that one tapped, as a player goes straight to it.
  // (Each tap waits a frame or two, seconds under SwiftShader: trying shelf after shelf cost a lane a minute and more.)
  const shelf = await p.evaluate(async (key) => {
    const { trayTabs, trayKey } = await import("/src/ui/tray-catalogue.ts");
    for (const t of trayTabs(window.woodrail.mode())) for (const g of t.groups) if (g.items.some((i) => trayKey(i) === key)) return g.label;
    return null;
  }, key);
  if (shelf) {
    if (await p.evaluate(() => !!document.querySelector(".scroller .tray-back"))) await pressAt(".scroller .tray-back");
    const k = await p.evaluate((shelf) => [...document.querySelectorAll(".scroller .tray-group")].findIndex((e) => e.querySelector(".label")?.textContent === shelf), shelf);
    if (k >= 0) await pressAt(".scroller .tray-group", k);
  }
  // (Else, or not there after all: shelf after shelf, as before.)
  for (let k = 0; k < 16; k++) {
    const r = await find();
    if (r) return r;
    if (await p.evaluate(() => !!document.querySelector(".scroller .tray-back"))) await pressAt(".scroller .tray-back");
    if (!(await pressAt(".scroller .tray-group", k))) return null;
  }
  return null;
};
/** Where on screen a world point is. */
const screen = (x, y, z) =>
  p.evaluate(([x, y, z]) => {
    const w = window.woodrail;
    const v = new w.camera.position.constructor(x, y, z).project(w.camera);
    const r = w.canvas.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  }, [x, y, z]);
/** A piece's free end `c` in the world, a little back along the piece (so the click is on the end, not past it). */
const endOf = (id, c) =>
  p.evaluate(async ([id, c]) => {
    const w = window.woodrail;
    const { getPieceDef } = await import("/src/track/pieces.ts");
    const { transformPose } = await import("/src/track/math.ts");
    const q = w.layout.getPiece(id);
    const k = getPieceDef(q.type, q.flipped).connectors[c];
    const at = transformPose(q.pose, k.pose, { x: 0, z: 0, heading: 0 });
    return { x: at.x - 12 * Math.cos(at.heading), z: at.z - 12 * Math.sin(at.heading), y: q.y + k.y };
  }, [id, c]);
const piecesJoined = (a, bb) =>
  p.evaluate(async ([a, bb]) => {
    const { pieceOfRef } = await import("/src/track/layout.ts");
    return [...window.woodrail.layout.joints()].some((j) => (pieceOfRef(j.a) === a && pieceOfRef(j.b) === bb) || (pieceOfRef(j.a) === bb && pieceOfRef(j.b) === a));
  }, [a, bb]);
const risers = () => p.evaluate(() => [...window.woodrail.layout.pieceIds()].filter((id) => window.woodrail.layout.getPiece(id).type === "riser").length);
/** Which way (degrees) a train turns running through two joined pieces, from the first's free end to the second's. */
const turnThrough = (a, bb) =>
  p.evaluate(async ([a, bb]) => {
    const w = window.woodrail;
    const { connectorRef, pieceOfRef } = await import("/src/track/layout.ts");
    const { getPieceDef } = await import("/src/track/pieces.ts");
    const { transformPose } = await import("/src/track/math.ts");
    const free = (id, other) => {
      const q = w.layout.getPiece(id);
      const cs = getPieceDef(q.type, q.flipped).connectors;
      const i = cs.findIndex((_, k) => pieceOfRef(w.layout.joinedConnector(connectorRef(id, k))) !== other);
      return transformPose(q.pose, cs[i].pose, { x: 0, z: 0, heading: 0 }).heading;
    };
    const d = free(bb, a) - free(a, bb) - Math.PI;
    return Math.round((Math.atan2(Math.sin(d), Math.cos(d)) * 180) / Math.PI);
  }, [a, bb]);
/** The flip button showing (the HUD's ⇋ Flip). */
const flipButton = () => p.evaluate(() => { const e = [...document.querySelectorAll("button")].find((x) => x.offsetParent !== null && /Flip/.test(x.textContent)); if (!e) return null; const q = e.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; });
const ghostNow = () => p.evaluate(() => { const m = window.woodrail.interaction.preview; return m ? { visible: m.ghost.visible, snap: m.snap.kind, connector: m.snap.connector, y: m.snap.y, target: m.snap.target, blocked: m.blocked ?? null, hint: m.hint ?? null, flipped: m.flipped } : null; });
/**
 * Carry the tray item, click at the point (the free end shown there), put it away. `flip`: the way it should go
 * (mirrored or not: Flip pressed while held if it isn't), "none" to leave it as the game turns it (never Flip), or
 * undefined to take it as it comes (Flip only if the game says to flip it to fit). Returns the new piece's id or null, and how it came over the end before any Flip.
 */
const lay = async (key, at, flip) => {
  const before = await p.evaluate(() => window.woodrail.layout.pieceCount);
  const r = await item(key);
  if (!r) {
    console.log(`(no ${key} in the tray)`);
    return { id: null, came: null };
  }
  await p.mouse.click(r[0], r[1]);
  await frames();
  // (The same four moves, a few to a frame: lib/fast.mjs.)
  await mouseMoves(p, moveSteps(r, at, 4), { held: false });
  await frames();
  let seen = await ghostNow();
  const came = seen?.flipped ?? null;
  // Flipped as wanted, or as the game says it fits: its ⇋ Flip button, as a player would, then back over the end.
  if ((typeof flip === "boolean" && seen && seen.flipped !== flip) || (flip === undefined && /Flip it to fit/.test(seen?.hint ?? ""))) {
    const b = await flipButton();
    if (b) {
      await p.mouse.click(b[0], b[1]);
      await frames();
      await mouseMoves(p, [...moveSteps(at, [at[0] + 3, at[1] + 3], 3), ...moveSteps([at[0] + 3, at[1] + 3], at, 2)], { held: false });
      await frames();
      seen = await ghostNow();
    }
  }
  await p.mouse.click(at[0], at[1]);
  await frames();
  await p.keyboard.press("Escape");
  const after = await p.evaluate(() => window.woodrail.layout.pieceCount);
  if (after <= before) console.log(`(${new Date().toISOString().slice(11, 19)} ${key} at ${at.map(Math.round)}: ghost ${JSON.stringify(seen)}; said ${await p.evaluate(() => [...document.querySelectorAll(".toast")].map((t) => t.textContent).join(" | "))})`);
  // (The newest track piece: risers put under it come with it.)
  const id = after > before ? await p.evaluate(() => Math.max(...[...window.woodrail.layout.pieceIds()].filter((i) => window.woodrail.layout.getPiece(i).type !== "riser"))) : null;
  return { id, came };
};

/**
 * The lines. Each step: a tray piece, and the way it goes: as the piece before it ("same") or the other way
 * ("other"), by Flip if need be; or "auto": not touched, the game turning it on as the curve it meets.
 */
const LANES = [
  // (The widest first, while the map has the most room.)
  { name: "the wide", steps: [["straight-216"], ["curve-wide", true], ["ramp-curve-wide", "auto"]] },
  { name: "the S", steps: [["straight-216"], ["curve-small", false], ["ramp-curve-small", "other"], ["curve-small"]] },
  // (Two straights first: with one, the line's start is under its top on screen, and a click there can take it.)
  // (The curve on top left to itself too: a flat curve turns on as the ramp it meets does, #8. A second curved ramp
  // on that curve's raised end doesn't snap to a click there, even a little ahead of it: an open item, sandbox.md.)
  // (Its curve taken as it comes, either way round: the rest turn on with it, and the place has room for the line
  // either way. Asked for unmirrored, it could seat by its far end, turning the other way, off the place checked.)
  { name: "the spiral", steps: [["straight-216"], ["straight-216"], ["curve-large"], ["ramp-curve", "auto"], ["curve-large", "auto"]] },
];

/**
 * Places to try a line: where the game's own placement check (`checkPlacement`) clears each of its pieces, the way
 * it's meant to go or all mirrored (the game may say to flip one), at `heading`, away from other track (a setup
 * shortcut: where to build, not the building, which goes through the tray). Each with the line's ends, to check they
 * show on screen once the view's there. `bothEnds`: the first piece goes down as it is, never mirrored, and the rest run
 * on from either of its ends (the next waits at whichever is in view), so it's those two lines that are cleared.
 */
const spotsFor = (steps, heading, bothEnds = false) =>
  p.evaluate(
    async ([steps, heading, bothEnds]) => {
      const w = window.woodrail;
      const { checkPlacement } = await import("/src/landscape/clearance.ts");
      const { getPieceDef } = await import("/src/track/pieces.ts");
      const { transformPose } = await import("/src/track/math.ts");
      const { Layout, findOverlap, findLowCrossing } = await import("/src/track/index.ts");
      const land = w.world.landscape;
      const track = [...w.layout.pieceIds()].map((id) => w.layout.getPiece(id).pose);
      const chain = (start, mirror) => {
        let at = start;
        let y = 0;
        let prev = false;
        const ends = [start];
        // (The line so far, to check each piece clears it and the track already there, with headroom over it.)
        const line = new Layout();
        for (const [type, how] of steps) {
          const f = (how === "other" ? !prev : how === "same" || how === "auto" ? prev : how === true) !== mirror;
          if (checkPlacement(land, type, f, at, y).kind !== "clear") return null;
          const before = line.pieceCount > 0 ? Math.max(...line.pieceIds()) : -1;
          for (const lay of [line, w.layout]) if (findOverlap(lay, type, f, at, y, before) !== -1 || findLowCrossing(lay, type, f, at, y, before) !== -1) return null;
          line.addPiece(type, at, y, f);
          const k = getPieceDef(type, f).connectors[1];
          at = transformPose(at, k.pose, { x: 0, z: 0, heading: 0 });
          y += k.y;
          prev = f !== mirror;
          ends.push(at);
        }
        return ends;
      };
      // The line's two ways from `start`: as meant and mirrored, or (`bothEnds`) from the first piece's one end and its other.
      const both = (start) => {
        const one = chain(start, false);
        if (!one) return null;
        const far = { x: one[1].x, z: one[1].z, heading: one[1].heading + Math.PI };
        const two = chain(bothEnds ? far : start, true);
        return two && (bothEnds ? [...one, ...two] : one);
      };
      const out = [];
      for (let x = -12000; x <= 12000; x += 240)
        for (let z = -12000; z <= 12000; z += 240) {
          const start = { x, z, heading };
          const ends = both(start);
          if (!ends) continue;
          // (With room to spare: a piece goes down on the fine grid, a few mm from where it's clicked.)
          if (![[24, 0], [-24, 0], [0, 24], [0, -24]].every(([dx, dz]) => both({ x: x + dx, z: z + dz, heading }))) continue;
          if (track.some((q) => ends.some((e) => Math.hypot(q.x - e.x, q.z - e.z) < 500))) continue;
          const mx = ends.reduce((n, e) => n + e.x, 0) / ends.length;
          const mz = ends.reduce((n, e) => n + e.z, 0) / ends.length;
          out.push({ x, z, mid: { x: mx, z: mz }, ends });
        }
      // Nearest the middle of all the places first (well in from the map's edges).
      const cx = out.reduce((n, q) => n + q.x, 0) / Math.max(1, out.length);
      const cz = out.reduce((n, q) => n + q.z, 0) / Math.max(1, out.length);
      return out.sort((a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz));
    },
    [steps, heading, bothEnds],
  );
/** The view onto `at`, framing `span` mm. */
const glide = async (at, span) => {
  await p.evaluate(async ([at, span]) => {
    const w = window.woodrail;
    const { frameDistance } = await import("/src/game/camera-director.ts");
    w.director.glideTo(new w.camera.position.constructor(at.x, 0, at.z), frameDistance(span, w.camera.fov, w.camera.aspect), { duration: 0.2 });
  }, [at, span]);
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 });
};
/** Is this screen point in the clear part of the view (not under the top bar, the tray, or off the edge)? */
const clearOnScreen = ([x, y]) => x > 60 && x < 1220 && y > 110 && y < 580;
const pieceOf = (id) => p.evaluate((id) => window.woodrail.layout.getPiece(id), id);

/** A lane: its pieces laid from the tray, their checks, and an engine run up it. */
async function lane({ name, steps }) {
  const T0 = Date.now();
  const SPOTS = await spotsFor(steps, HEADING);
  let ids = [];
  let came = [];
  let r0 = 0;
  let rRamp = null;
  let tried = 0;
  for (const spot of SPOTS) {
    if (ids.length === steps.length || tried >= 8) break;
    const span = Math.max(...spot.ends.map((e) => Math.hypot(e.x - spot.mid.x, e.z - spot.mid.z))) * 2;
    await glide(spot.mid, Math.max(900, span * 1.8));
    // Only where the whole line shows in the clear (a view near the map's edge can't centre on it).
    const shown = [];
    for (const e of spot.ends) shown.push(await screen(e.x, 0, e.z));
    if (!shown.every(clearOnScreen)) continue;
    if (tried++ > 0) await takeUp();
    await tab("Track");
    r0 = await risers();
    ids = [];
    came = [];
    // (A click puts a piece's middle where it's clicked: the straight's, 108 mm along it. Then each at the free end.)
    const s0 = spot.ends[0];
    let at = await screen(s0.x + 108 * Math.cos(HEADING), 0, s0.z + 108 * Math.sin(HEADING));
    rRamp = null;
    for (const [type, how] of steps) {
      const prev = ids.length > 0 ? (await pieceOf(ids.at(-1))).flipped : false;
      const want = how === "other" ? !prev : how === "same" ? prev : typeof how === "boolean" ? how : how === "auto" ? "none" : undefined;
      const r = await lay(`piece:${type}`, at, want);
      if (r.id === null) break;
      ids.push(r.id);
      came.push(r.came);
      if (rRamp === null && type.startsWith("ramp")) rRamp = await risers();
      if (process.env.DEBUG) console.log(`(${type}: wanted ${want}, came ${r.came}, went ${(await pieceOf(r.id)).flipped})`);
      const e = await endOf(r.id, 1);
      at = await screen(e.x, e.y, e.z);
    }
    if (ids.length === 1 && (await pieceOf(ids[0])).y !== 0) ids = [];
  }
  if (process.env.DEBUG) console.log(`(${name}: ${SPOTS.length} places, ${tried} tried; ${((Date.now() - T0) / 1000).toFixed(0)} s)`);
  const pieces = [];
  for (const id of ids) pieces.push(await pieceOf(id));
  let joined = ids.length === steps.length;
  for (let i = 1; i < ids.length && joined; i++) joined = await piecesJoined(ids[i - 1], ids[i]);
  const top = joined ? await endOf(ids.at(-1), 1) : null;
  const levels = steps.filter(([t]) => t.startsWith("ramp")).length;
  const say = `${pieces.map((q) => `${q.type}${q.flipped ? "'" : ""}@${q.y}`).join(" → ")}; top at ${top?.y}; risers ${r0} → ${await risers()}`;
  check(`${name}: laid from the tray, each piece joined to the one before, up ${levels} level${levels > 1 ? "s" : ""}`, joined && Math.abs(top.y - 48 * levels) < 0.5, say);
  if (!joined) return;
  // The first ramp, from the ground: on its own support.
  const firstRamp = steps.findIndex(([t]) => t.startsWith("ramp"));
  if (name === "the wide" || name === "the S") check(`${name}: the curved ramp stands on its own support (no riser put under it)`, rRamp === r0, `${say}; risers by the ramp ${r0} → ${rRamp}`);
  // Each curved ramp left to itself came turning on as the curve before it (a spiral, not an S-bend).
  const autos = steps.map(([, how], i) => (how === "auto" ? i : -1)).filter((i) => i >= 0);
  // (By the turn through the two: a flat curve mirrored and seated by its other end is the same curve.)
  const autoTurns = [];
  for (const i of autos) autoTurns.push(await turnThrough(ids[i - 1], ids[i]));
  if (autos.length > 0) check(`${name}: each curve or curved ramp after a curve came turning on the same way, with no Flip (QA, #8: an S-bend)`, autoTurns.every((d) => Math.abs(d) > 45), `${say}; came ${JSON.stringify(came)}; turns through each with the one before ${JSON.stringify(autoTurns)}`);
  if (name === "the S") check("the S: the ramp flipped the other way (an S-bend), and a tight curve goes on its top (QA: “Another piece is in the way”)", pieces[firstRamp].flipped !== pieces[firstRamp - 1].flipped && pieces.at(-1).y === 48, say);

  // An engine on the straight, started from its card.
  await tab("Trains");
  const eng = await item("train:Engine");
  const straight = ids[0];
  const last = ids.at(-1);
  const mid = await p.evaluate((id) => { const q = window.woodrail.layout.getPiece(id); return { x: q.pose.x + 108 * Math.cos(q.pose.heading), z: q.pose.z + 108 * Math.sin(q.pose.heading), y: q.y }; }, straight);
  const onLine = await screen(mid.x, mid.y + 10, mid.z);
  const n0 = await p.evaluate(() => window.woodrail.sim.trainIds().length);
  if (eng) {
    await p.mouse.click(eng[0], eng[1]);
    await p.mouse.move(onLine[0], onLine[1], { steps: 4 });
    await p.mouse.click(onLine[0], onLine[1]);
    await frames();
    await p.keyboard.press("Escape");
  }
  // The one on this line: not the newest id. (An engine on a line before this one turns round at its end as a new
  // train, the newest id; one that did just now was watched instead, and turning at its other end it was gone: read
  // as off the rails, 1 run in 2 on a loaded machine.)
  const train = await p.evaluate(({ n0, ids }) => {
    const sim = window.woodrail.sim;
    if (sim.trainIds().length <= n0) return null;
    return sim.trainIds().find((id) => sim.getTrain(id).bogies.some((bg) => ids.includes(bg.pieceId))) ?? null;
  }, { n0, ids });
  if (train === null) {
    check(`${name}: an engine goes on the line`, false, `trains ${n0}; at ${onLine}`);
    return;
  }
  // Its card: a click on it, then Go.
  await p.mouse.click(onLine[0], onLine[1]);
  await frames();
  // As a finger would: once Go has been drawn and has stood in place longer than the card tap guard's window
  // (`CARD_MOVED_MS`). Shown in the DOM isn't drawn: under SwiftShader the next frame may be seconds away, and a click
  // sent before it lands just after the frame that first lays Go out, which the guard rightly drops (#19).
  await frames();
  await p.waitForTimeout(250);
  const go = await p.evaluate(() => { const e = [...document.querySelectorAll("button.go")].find((x) => x.offsetParent !== null && x.textContent.trim() === "Go"); if (!e) return null; const q = e.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; });
  if (go) await p.mouse.click(go[0], go[1]);
  // Watch it up to the top and on to the line's end there, where it stops (as at any open end), on the rails.
  const ride = await p.evaluate(
    ({ train, last }) =>
      new Promise((resolve) => {
        const w = window.woodrail;
        let topY = -Infinity;
        const t0 = performance.now();
        const sim0 = w.simSeconds;
        const step = () => {
          const t = w.sim.getTrain(train);
          // (Gone isn't off the rails: say which. A train turned round at an end is a new train, the old one gone.)
          if (!t || t.derailed) return resolve({ derailed: !!t, gone: !t, topY });
          for (const c of t.world ?? []) if (typeof c?.y === "number") topY = Math.max(topY, c.y);
          // At the line's end: turned at the last piece's open end (the payoff). Else, out of time: by the game's own
          // clock (a slow machine runs it slowly), with a long wall-clock bound too.
          const atEnd = t.lastTurn?.cause === "open-end" && t.lastTurn.pieceId === last;
          if (atEnd || w.simSeconds - sim0 > 300 || performance.now() - t0 > 1200000) {
            // (Standing at the top a while: it stays on. Five seconds of the game's clock, which keeps up with real time on the
            // test clock; before it, 30 s of the wall's was about three of the game's.)
            const s1 = w.simSeconds;
            const until = performance.now() + 30000;
            const stood = () => (w.simSeconds - s1 >= 5 || performance.now() > until ? report() : setTimeout(stood, 200));
            const report = () => resolve({ derailed: !!w.sim.getTrain(train)?.derailed, topY: Math.max(topY, ...t.world.map((c) => c.y)), speed: t.speed, lastTurn: t.lastTurn, simSeconds: Math.round(w.simSeconds - sim0), bogies: t.bogies.map((bg) => `${bg.pieceId}${bg.reversed ? "r" : ""}@${bg.s.toFixed(0)}`).join(",") });
            return stood();
          }
          requestAnimationFrame(step);
        };
        step();
      }),
    { train, last },
  );
  check(
    `${name}: an engine started on the straight (its card's Go) climbs to the top, ${48 * levels} mm up, and runs on to the line's end there, on the rails`,
    !ride.derailed && !ride.gone && ride.topY > 48 * levels - 2 && ride.lastTurn?.cause === "open-end" && ride.lastTurn.pieceId === last,
    `${JSON.stringify(ride)}; last piece ${last}; Go ${go ? "pressed" : "not shown"}`,
  );
  // (It stands at the end of its own line, out of the next one's way.)
}
for (const [group, name] of [["wide", "the wide"], ["s", "the S"], ["spiral", "the spiral"]]) suite.add(group, () => lane(LANES.find((l) => l.name === name)), { about: `${name}: laid from the tray, an engine run up it` });

// #8, the drag: a curve dragged out of the tray onto open ground; the next waits at its free end, ready (as after any
// drag), and a tap on it puts it down: it turns on as the curve it joins (round, not an S-bend), and so on, five. Then Flip pressed while the next waits: it's shown again mirrored, and a tap puts down what's shown (an S, as
// the player chose).
suite.add("drag", async () => {
  const waiting = () => p.evaluate(() => { const i = window.woodrail.interaction; const m = i.preview; if (!m?.ghost.visible || !i.previewAt) return null; const v = i.previewAt.clone().project(window.woodrail.camera); const r = window.woodrail.canvas.getBoundingClientRect(); return { flipped: m.flipped, snap: m.snap.kind, at: [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height] }; });
  const tapWaiting = async () => {
    const before = await p.evaluate(() => window.woodrail.layout.pieceCount);
    const wt = await waiting();
    if (!wt) return { id: null, shown: null };
    await p.mouse.click(wt.at[0], wt.at[1]);
    await frames();
    const after = await p.evaluate(() => window.woodrail.layout.pieceCount);
    const id = after > before ? await p.evaluate(() => Math.max(...[...window.woodrail.layout.pieceIds()].filter((i) => window.woodrail.layout.getPiece(i).type !== "riser"))) : null;
    return { id, shown: wt.flipped };
  };
  await tab("Track");
  // (Six round: three-quarters of a circle, so some wait well turned from the tray's heading, where they came backwards.)
  const steps = [["curve-large", false], ...Array(5).fill(["curve-large", "same"]), ["curve-large", "other"]];
  const SPOTS = await spotsFor(steps, HEADING, true);
  let ids = [];
  let shown = [];
  let flipSeen = null;
  let tried = 0;
  for (const spot of SPOTS) {
    if (tried >= 6) break;
    await glide(spot.mid, 1400);
    // Only where the whole line shows in the clear, as the lanes do: the next is tapped where it waits.
    const inView = [];
    for (const e of spot.ends) inView.push(await screen(e.x, 0, e.z));
    if (!inView.every(clearOnScreen)) continue;
    if (tried++ > 0) await takeUp();
    const e0 = spot.ends[0];
    const e1 = spot.ends[1];
    const drop = await screen((e0.x + e1.x) / 2, 0, (e0.z + e1.z) / 2);
    // Dragged out of the tray as a player would: pressed on it, moved over the map, let go.
    const r = await item("piece:curve-large");
    if (!r) break;
    const before = await p.evaluate(() => window.woodrail.layout.pieceCount);
    await p.mouse.move(r[0], r[1]);
    await p.mouse.down();
    // (The same twelve moves, a few to a frame: lib/fast.mjs.)
    await mouseMoves(p, moveSteps(r, drop, 12));
    await frames();
    await p.mouse.up();
    await frames();
    if ((await p.evaluate(() => window.woodrail.layout.pieceCount)) <= before) continue;
    ids = [await p.evaluate(() => Math.max(...[...window.woodrail.layout.pieceIds()].filter((i) => window.woodrail.layout.getPiece(i).type !== "riser")))];
    shown = [];
    // The next five: as they come, tapped where they wait.
    for (let k = 0; k < 5; k++) {
      const t = await tapWaiting();
      if (t.id === null) break;
      ids.push(t.id);
      shown.push(t.shown);
    }
    if (ids.length < 6) continue;
    // The seventh: Flip pressed while it waits (the tray's ⇋ Flip), then tapped.
    const w0 = await waiting();
    const fb = await flipButton();
    if (fb) {
      await p.mouse.click(fb[0], fb[1]);
      await frames();
    }
    const w1 = await waiting();
    flipSeen = { before: w0?.flipped, after: w1?.flipped };
    const t = await tapWaiting();
    if (t.id !== null) {
      ids.push(t.id);
      shown.push(t.shown);
    }
    break;
  }
  await p.keyboard.press("Escape");
  const pieces = [];
  for (const id of ids) pieces.push(await pieceOf(id));
  const turns = [];
  for (let i = 1; i < ids.length; i++) turns.push((await piecesJoined(ids[i - 1], ids[i])) ? await turnThrough(ids[i - 1], ids[i]) : null);
  const say = `${SPOTS.length} places, ${tried} tried; ${pieces.map((q) => `${q.type}${q.flipped ? "'" : ""}`).join(" → ")}; turns through each two ${JSON.stringify(turns)}; shown ${JSON.stringify(shown)}; flip ${JSON.stringify(flipSeen)}`;
  check("the drag: a curve dragged out of the tray, the next five waiting at its end and tapped: each joins, turning on the same way (a quarter turn through each two, not an S-bend: #8)", ids.length >= 6 && turns.slice(0, 5).every((d) => d !== null && Math.abs(Math.abs(d) - 90) <= 1 && Math.sign(d) === Math.sign(turns[0])), say);
  check("the drag: Flip pressed while the next waits shows it mirrored, and the tap puts down what's shown: an S-bend, as the player chose", ids.length === 7 && flipSeen.before !== flipSeen.after && shown[5] === pieces[6].flipped && turns[5] !== null && Math.abs(turns[5]) <= 1, say);
});

await suite.run(async (g, go) => {
  if (!p) await boot();
  await takeUp();
  await go();
});
if (p) {
  check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  await b.close();
  await server.close();
}
suite.finish();
