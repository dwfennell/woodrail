// The tech tree's track pieces on a phone, by touch (e2e:touch groups `slips`, `double-three-way`, `split`, `turntable-taps`;
// docs/superpowers/specs/2026-10-31-tech-tree.md T3, T4, T5). Sandbox, 390×844, as touch.mjs opens it:
// - slips: a double slip dragged out of the Switch shelf, a leg laid off each end; its lever tapped, a train runs onto
//   its curve to the other line; tapped back, the train runs straight across; then a single slip the same way.
// - double-three-way: dragged out of the Switch shelf; each of its two levers tapped by touch sends the train its
//   branch's way (the right, then the left), the other lever put back.
// - turntable-taps: a tap on a road leading off a turntable turns the deck straight to it, carrying the engine on it
//   round; a tap on the deck by another road turns it there; a tap on its hub steps it; the engine drives off along
//   the road it was turned to.
// What's tested is by the player's path (tray drags, taps on levers and roads); setup that isn't (the legs, the train
// put down, the turntable laid) is a named harness shortcut, laid through the editor as dropping them would.

import { openShelf } from "./lib/shelf.mjs";

const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

/** A fixture's touch helpers: a stamped touch, settled, a tap at a screen point, the screen point of a world point. */
function helpers(ctx, p) {
  let cdp = null;
  const touch = async (type, x, y, timestamp) => {
    cdp ??= await ctx.newCDPSession(p);
    return cdp.send("Input.dispatchTouchEvent", { type, ...(timestamp ? { timestamp } : {}), touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
  };
  const settled = () => p.evaluate(() => Promise.race([window.woodrail.settled(), new Promise((r) => setTimeout(r, 60000))]));
  const tapAt = async ([x, y]) => {
    // (What a fingertip's tap there picks, and what's on top there if it isn't the map: for a failure's message.)
    tapAt.picked = await p.evaluate(([x, y]) => {
      const w = window.woodrail;
      const k = w.interaction.pick(x, y, true);
      const top = document.elementFromPoint(x, y);
      const under = top === w.canvas ? {} : { under: top ? `${top.tagName}#${top.id}.${top.className}` : "nothing" };
      return k ? { ...JSON.parse(JSON.stringify(k)), ...under } : top === w.canvas ? null : under;
    }, [x, y]);
    const t = Date.now() / 1000;
    await touch("touchStart", x, y, t);
    await touch("touchEnd", 0, 0, t + 0.05);
    await settled();
  };
  const screenOf = (x, y, z) =>
    p.evaluate(([x, y, z]) => {
      const w = window.woodrail;
      w.camera.updateMatrixWorld();
      const v = new w.camera.position.constructor(x, y, z).project(w.camera);
      const r = w.canvas.getBoundingClientRect();
      return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
    }, [x, y, z]);
  const still = () => p.waitForFunction(() => !window.woodrail.director.busy && window.woodrail.interaction.mode.kind === "idle", null, { timeout: 60000 });
  return { touch, settled, tapAt, screenOf, still };
}

/**
 * Open ground for piece `type` with a leg (`legTypes` off each end, from the piece outward) as the tray lays it facing
 * away from the camera (turned an eighth at a time till there's room), the view framed on it: { x, z, heading }.
 * `row`: that many straights in a line through the spot may be laid there too, by the game's own rule (the search's
 * points alone passed a line whose edge was over a river's bank: CI, 2026-12-27).
 */
async function roomFor(p, type, legTypes, frameMm = 640, row = 0) {
  const spot = await p.evaluate(
    async ([type, legTypes, frameMm, row]) => {
      const w = window.woodrail;
      const { frameDistance } = await import("/src/game/camera-director.ts");
      const { poseForCentre } = await import("/src/editor/editor.ts");
      const T = await import("/src/track/index.ts");
      const it = w.interaction;
      const footprint = (heading) => {
        const scratch = new T.Layout();
        const sw = scratch.addPiece(type, poseForCentre(type, false, 0, 0, heading), 0, false);
        for (let c = 0; c < T.getPieceDef(type, false).connectors.length; c++) {
          let ref = T.connectorRef(sw, c);
          for (const lt of legTypes) {
            const end = scratch.worldConnector(ref, { x: 0, z: 0, heading: 0, y: 0, kind: "peg" });
            const flipped = T.getPieceDef(lt, false).connectors.every((k) => k.kind === end.kind);
            const via = T.getPieceDef(lt, flipped).connectors.findIndex((k) => k.kind !== end.kind);
            const id = T.appendPiece(scratch, lt, flipped, ref, via);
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
      const off = new w.camera.position.constructor().subVectors(w.camera.position, w.controls.target);
      const theta0 = Math.atan2(off.x, off.z);
      const rowFits = (x, z, heading) =>
        Array.from({ length: row }, (_, k) => (k - row / 2) * 216).every((d) => !it.placeWhyIgnoring("straight-216", false, { x: x + d * Math.cos(heading), z: z + d * Math.sin(heading), heading }, 0, -1));
      let o = null;
      let theta = null;
      for (let k = 0; k < 8 && !o; k++) {
        const th = theta0 + (k * Math.PI) / 4;
        const along = Math.round(Math.atan2(-Math.cos(th), -Math.sin(th)) / (Math.PI / 4)) * (Math.PI / 4);
        o = await window.__openGround(footprint(along + (it.trayTurns * Math.PI) / 4), { pieceGap: 400, onMat: true, ok: (x, z) => rowFits(x, z, along) });
        if (o) (theta = k === 0 ? null : th), (o.heading = along);
      }
      if (!o) return null;
      w.director.glideTo(w.controls.target.clone().set(o.x, 0, o.z), frameDistance(frameMm, w.camera.fov, w.camera.aspect), { duration: 0.3, ...(theta === null ? {} : { theta }) });
      return o;
    },
    [type, legTypes, frameMm, row],
  );
  return spot;
}

/** Drag `key`'s tile out of the Switch shelf by touch onto world point (x, z), let go: the new piece of `type`, or −1. */
async function dragOut(f, h, key, type, spot) {
  const { p, tapOn } = f;
  await openShelf(p, tapOn, "Switch");
  await p.evaluate((key) => document.querySelector(`.scroller .tray-item[data-key="${key}"]`)?.scrollIntoView({ inline: "center" }), key);
  await frames(p);
  const from = await p.evaluate((key) => {
    const e = document.querySelector(`.scroller .tray-item[data-key="${key}"]`);
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  }, key);
  if (!from) throw new Error(`no ${key} on the Switch shelf`);
  // (On touch a held piece rides 56 px above the finger: the finger lifts that far below the spot.)
  const at = await h.screenOf(spot.x, 0, spot.z);
  const to = [at[0], at[1] + 56];
  const before = await p.evaluate(() => [...window.woodrail.layout.pieceIds()]);
  let t = Date.now() / 1000;
  await h.touch("touchStart", from[0], from[1], t);
  for (let k = 1; k <= 12; k++) await h.touch("touchMove", from[0] + ((to[0] - from[0]) * k) / 12, from[1] + ((to[1] - from[1]) * k) / 12, (t += 0.03));
  await h.touch("touchEnd", 0, 0, (t += 0.05));
  await h.settled();
  await p.keyboard.press("Escape");
  // (Back to the shelves, so the next drag finds them.)
  if (await p.evaluate(() => document.querySelector(".tray").classList.contains("in-group"))) await tapOn(".scroller .tray-back");
  return p.evaluate(([before, type]) => [...window.woodrail.layout.pieceIds()].find((i) => !before.includes(i) && window.woodrail.layout.getPiece(i).type === type) ?? -1, [before, type]);
}

/**
 * Harness shortcut (setup, not what's tested): a leg (`legTypes`) off each end of piece `id`, laid through the editor
 * as dropping them would (each seated on the end before, worked out on a copy). The first two pieces of each leg.
 */
function layLegs(p, id, legTypes) {
  return p.evaluate(
    async ([id, legTypes]) => {
      const w = window.woodrail;
      const T = await import("/src/track/index.ts");
      const q = w.layout.getPiece(id);
      const scratch = new T.Layout();
      const sw = scratch.addPiece(q.type, q.pose, q.y, q.flipped);
      const lay = (ref, type) => {
        const end = scratch.worldConnector(ref, { x: 0, z: 0, heading: 0, y: 0, kind: "peg" });
        for (const flipped of [false, true]) {
          const via = T.getPieceDef(type, flipped).connectors.findIndex((c) => c.kind !== end.kind);
          if (via !== -1) return { id: T.appendPiece(scratch, type, flipped, ref, via), via, flipped };
        }
        throw new Error(`no way to lay ${type}`);
      };
      const out = [];
      for (let c = 0; c < T.getPieceDef(q.type, q.flipped).connectors.length; c++) {
        const run = [];
        let ref = T.connectorRef(sw, c);
        for (const type of legTypes) {
          const l = lay(ref, type);
          const s = scratch.getPiece(l.id);
          run.push({ type, pose: s.pose, y: s.y, flipped: l.flipped });
          ref = T.connectorRef(l.id, 1 - l.via);
        }
        out.push(w.editor().placeRun(run));
      }
      w.invalidate();
      return out.map((ids) => ids.slice(0, 2));
    },
    [id, legTypes],
  );
}

/** Harness shortcut: an engine and a flatbed on the leg's second piece, stopped. Its engine's car id. */
function trainOn(p, pieceId) {
  return p.evaluate((pieceId) => {
    const w = window.woodrail;
    const r = w.sim.addTrain(["engine", "timber"], { pieceId, pathIndex: 0, s: 108, reversed: false });
    if (r.kind !== "placed") return -1;
    const e = w.sim.getTrain(r.trainId).cars[0].id;
    w.sim.setLever(e, 0);
    w.invalidate();
    return e;
  }, pieceId);
}

/**
 * The train run by hand (harness shortcut: its lever set in code, the sim and economy ticked ahead of SwiftShader's
 * few frames, as `Game.frame` runs them) until it stands wholly on leg `legs[until]`: the piece's paths its cars
 * took, and any move of the points under a car.
 */
function runTo(p, id, legs, engine, until, go = true) {
  return p.evaluate(
    ([id, legs, engine, until, go]) => {
      const w = window.woodrail;
      if (go) w.sim.setLever(engine, 1);
      const roads = [];
      let last = w.layout.switchState(id);
      let under = 0;
      let there = false;
      for (let i = 0; i < 120 * 120; i++) {
        w.sim.tick();
        w.economy.tick();
        const t = w.sim.findCar(engine).train;
        for (const b of t.bogies) if (b.pieceId === id && !roads.includes(b.pathIndex)) roads.push(b.pathIndex);
        const s = w.layout.switchState(id);
        if (s !== last && w.sim.pointsHeld(id)) under++;
        last = s;
        if (t.bogies.every((b) => legs[until].includes(b.pieceId))) {
          there = true;
          break;
        }
      }
      w.sim.setLever(engine, 0);
      w.invalidate();
      return { roads, under, there };
    },
    [id, legs, engine, until, go],
  );
}

/** The screen point of lever `k` of piece `id` (its knob), and what a fingertip's tap there picks. */
function leverAt(p, id, k) {
  return p.evaluate(
    ([id, k]) => {
      const w = window.woodrail;
      const lever = w.trackView.group.children.find((c) => c.userData.kind === "switch-lever" && c.userData.pieceId === id && (c.userData.corner ?? 0) === k);
      if (!lever) return null;
      lever.updateMatrixWorld(true);
      w.camera.updateMatrixWorld();
      const v = new w.camera.position.constructor(0, 14, 0).applyMatrix4(lever.matrixWorld).project(w.camera);
      const r = w.canvas.getBoundingClientRect();
      const at = [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
      const pick = w.interaction.pick(at[0], at[1], true);
      return { at, pick: pick ? { kind: pick.kind, pieceId: pick.pieceId, corner: pick.corner ?? 0 } : null };
    },
    [id, k],
  );
}

const state = (p, id) => p.evaluate((id) => window.woodrail.layout.switchState(id), id);

/** Tap lever `k` of piece `id` by touch (the view framed on `spot`, still): its state before and after. */
async function tapLever(f, h, id, k, spot) {
  const { p } = f;
  await p.evaluate(({ x, z }) => {
    const w = window.woodrail;
    if (Math.hypot(w.controls.target.x - x, w.controls.target.z - z) > 60) w.director.glideTo(w.controls.target.clone().set(x, 0, z), w.camera.position.distanceTo(w.controls.target), { duration: 0.2 });
  }, spot);
  await h.still();
  await h.settled();
  // (Tapped once a fingertip there picks this lever: the view as the groups before left it can be too far out or too
  // flat for that (a double three-way's two levers, ~19 px apart, both picked as its first: the gate of 2026-11-05).
  // Framed closer and more from above, a few steps, till it does. The check is on the tap's pick as before.)
  let l = await leverAt(p, id, k);
  const mine = (l) => l?.pick?.kind === "lever" && l.pick.pieceId === id && l.pick.corner === k;
  for (const [mm, phi] of [[480, 0.75], [360, 0.6], [260, 0.45]]) {
    if (mine(l)) break;
    await p.evaluate(
      async ({ x, z, mm, phi }) => {
        const w = window.woodrail;
        const { frameDistance } = await import("/src/game/camera-director.ts");
        w.director.glideTo(w.controls.target.clone().set(x, 0, z), frameDistance(mm, w.camera.fov, w.camera.aspect), { phi, duration: 0.2 });
      },
      { ...spot, mm, phi },
    );
    await h.still();
    await h.settled();
    l = await leverAt(p, id, k);
  }
  const was = await state(p, id);
  if (!l) return { was, now: was, l };
  await h.tapAt(l.at);
  return { was, now: await state(p, id), l };
}

/** A slip (`type`) laid from the Switch shelf by touch, its lever tapped, a train sent through it both ways. */
async function oneSlip(f, check, type) {
  const { p } = f;
  const h = helpers(f.ctx, p);
  const name = type === "slip-double" ? "double slip" : "single slip";
  await p.keyboard.press("Escape");
  const LEG = ["straight-216", "straight-216", "buffer-turnback"];
  const spot = await roomFor(p, type, LEG);
  if (!spot) throw new Error(`${name}: no open ground for it and its legs`);
  await h.still();
  await h.settled();
  const id = await dragOut(f, h, `piece:${type}`, type, spot);
  check(`slips: dragged out of the Switch shelf by touch, a ${name} is laid`, id >= 0);
  if (id < 0) return;
  const legs = await layLegs(p, id, LEG);
  const joined = await p.evaluate((id) => [0, 1, 2, 3].every((c) => window.woodrail.layout.joinedConnector(id * 8 + c) !== -1), id);
  check(`slips: a leg joined off each of the ${name}'s four ends`, joined, JSON.stringify(legs));
  if (!joined) return;
  const engine = await trainOn(p, legs[0][1]);
  if (engine < 0) throw new Error(`${name}: no room for a train`);
  // Its one lever tapped by touch: set to turn.
  const t1 = await tapLever(f, h, id, 0, spot);
  check(`slips: a touch tap on the ${name}'s lever sets it to turn`, t1.was === 0 && t1.now === 1, JSON.stringify(t1));
  await p.screenshot({ path: `${process.env.E2E_SHOTS ?? "e2e-out/touch"}/slips-${type}-set.png` }).catch(() => {});
  // The payoff: the train runs from end 0 along the curve onto the other line (path 2), to leg 3.
  const turned = await runTo(p, id, legs, engine, 3);
  check(`slips: the train runs onto the ${name}'s curve, to the other line`, turned.there && turned.roads.includes(2) && turned.under === 0, JSON.stringify(turned));
  // Tapped back: straight across. From leg 3 the train runs over the other line, to leg 2.
  const t0 = await tapLever(f, h, id, 0, spot);
  check(`slips: tapped again, the ${name} is set straight across`, t0.was === 1 && t0.now === 0, JSON.stringify(t0));
  const across = await runTo(p, id, legs, engine, 2);
  check(`slips: set across, the train runs straight over the ${name}, to the other line's far end`, across.there && across.roads.includes(1) && !across.roads.includes(2) && across.under === 0, JSON.stringify(across));
  if (type === "slip-double") {
    // The double's other curve: set to turn, from leg 2 onto the first line (path 3), to leg 1.
    await tapLever(f, h, id, 0, spot);
    const other = await runTo(p, id, legs, engine, 1);
    check("slips: the double slip's other curve takes the train back onto the first line", other.there && other.roads.includes(3) && other.under === 0, JSON.stringify(other));
  }
}

/** Group `slips`. */
export async function slipsGroup(f, check) {
  const { mkdirSync } = await import("node:fs");
  mkdirSync(process.env.E2E_SHOTS ?? "e2e-out/touch", { recursive: true });
  const before = await f.p.evaluate(() => [...window.woodrail.layout.pieceIds()]);
  await oneSlip(f, check, "slip-double");
  // (The double's track taken up before the single's, so the small map has room: as touch.mjs's `step` does after a
  // group. Harness shortcut, setup only.)
  await f.p.evaluate((before) => {
    const w = window.woodrail;
    const ids = [...w.layout.pieceIds()].filter((i) => !before.includes(i)).reverse();
    for (const id of w.sim.trainIds()) if (w.sim.getTrain(id).bogies.some((b) => ids.includes(b.pieceId))) w.sim.removeTrain(id);
    w.economy.prune();
    for (let pass = 0; pass < 4; pass++) for (const id of ids) if (w.layout.getPiece(id)) w.editor().remove(id);
    w.invalidate();
  }, before);
  await oneSlip(f, check, "slip-single");
}

/** Group `double-three-way`. */
export async function doubleThreeWayGroup(f, check) {
  const { p } = f;
  const h = helpers(f.ctx, p);
  await p.keyboard.press("Escape");
  const LEG = ["straight-216", "straight-216", "buffer-turnback"];
  const type = "switch-3way-double";
  const spot = await roomFor(p, type, LEG);
  if (!spot) throw new Error("double three-way: no open ground for it and its legs");
  await h.still();
  await h.settled();
  const id = await dragOut(f, h, `piece:${type}`, type, spot);
  check("double-three-way: dragged out of the Switch shelf by touch, a double three-way is laid", id >= 0);
  if (id < 0) return;
  const legs = await layLegs(p, id, LEG);
  const levers = await p.evaluate((id) => window.woodrail.trackView.group.children.filter((c) => c.userData.kind === "switch-lever" && c.userData.pieceId === id).length, id);
  check("double-three-way: it has two levers", levers === 2, String(levers));
  const engine = await trainOn(p, legs[0][1]);
  if (engine < 0) throw new Error("double three-way: no room for a train");
  // The right branch's lever (lever 1, branch end 3, road 2).
  const right = await tapLever(f, h, id, 1, spot);
  check("double-three-way: a touch tap on the right lever sets the right branch", right.was === 0 && right.now === 2 && right.l?.pick?.corner === 1, JSON.stringify(right));
  await p.screenshot({ path: `${process.env.E2E_SHOTS ?? "e2e-out/touch"}/double-three-way-right.png` }).catch(() => {});
  const toRight = await runTo(p, id, legs, engine, 3);
  check("double-three-way: the train runs from the trunk to the right branch", toRight.there && toRight.roads.includes(2) && toRight.under === 0, JSON.stringify(toRight));
  // The left lever: the left branch set, the right lever put back.
  const left = await tapLever(f, h, id, 0, spot);
  check("double-three-way: a touch tap on the left lever sets the left branch (the right lever back)", left.was === 2 && left.now === 1, JSON.stringify(left));
  // From the right branch back to the trunk (turned back at its buffer), then on to the left branch.
  const back = await runTo(p, id, legs, engine, 0);
  const toLeft = await runTo(p, id, legs, engine, 2);
  check("double-three-way: …and the train, back on the trunk, then runs to the left branch", back.there && toLeft.there && toLeft.roads.includes(1) && toLeft.under === 0, JSON.stringify({ back, toLeft }));
  // The left lever again: straight on.
  const straight = await tapLever(f, h, id, 0, spot);
  check("double-three-way: the left lever tapped again sets it straight on", straight.was === 1 && straight.now === 0, JSON.stringify(straight));
}

/**
 * Group `split`: a split (one line in, two out a double track's width apart) dragged out of the Switch shelf by touch;
 * a leg off its single end, and a double straight laid against its two-track end that joins both its lines at once,
 * with a leg off each; its lever tapped by touch sends a train onto the other line and back through the single end,
 * tapped back, onto the straight line and back; then 0 frames drawn while it stands idle. Pictures (E2E_SHOTS, or
 * `SPLIT_SHOTS` for docs/agents/shots): the tile, the piece laid, a train on each branch.
 */
/**
 * Group `splice-points` (2026-11-16): points dropped onto a line from the tray take a straight's place, as a depot
 * does. Setup (a shortcut, not what's tested): a straight line of five straights on open ground, laid by the editor.
 * Then by touch: a Split dragged from the Switch shelf over the line's middle straight (turned as held) splices in
 * there, its line joined through it, its link off to the side open; the straight back in the box; a pointer move while
 * held over the line costs a few ms; Undo puts the straight back. A Switch the same way (half a straight, a 72 filling
 * the rest).
 */
export async function splicePointsGroup(f, check) {
  const { p } = f;
  const h = helpers(f.ctx, p);
  const { dragPointsOnto } = await import("./lib/points-onto-line.mjs");
  await p.keyboard.press("Escape");
  const spot = await roomFor(p, "straight-216", ["straight-216", "straight-216"], 900, 5);
  if (!spot) throw new Error("splice-points: no open ground for a line");
  await h.still().catch(() => {});
  await h.settled();
  const line = await p.evaluate((o) => {
    const w = window.woodrail;
    w.learn?.("junctions");
    const c = Math.cos(o.heading);
    const sn = Math.sin(o.heading);
    const pieces = [0, 1, 2, 3, 4].map((k) => ({ type: "straight-216", pose: { x: o.x + (-540 + 216 * k) * c, z: o.z + (-540 + 216 * k) * sn, heading: o.heading }, y: 0, flipped: false }));
    const why = pieces.map((q) => w.interaction.placeWhyIgnoring(q.type, q.flipped, q.pose, q.y, -1)).filter(Boolean);
    if (why.length > 0) return { why };
    const ids = w.editor().placeRun(pieces);
    w.invalidate();
    return { ids, mid: pieces[2].pose };
  }, spot);
  check("splice-points: setup: a line of five straights", !!line.ids, JSON.stringify(line));
  if (!line.ids) return;
  const count = (type) => p.evaluate((type) => [...window.woodrail.layout.pieceIds()].filter((id) => window.woodrail.layout.getPiece(id).type === type).length, type);
  const straights0 = await count("straight-216");
  const cdp = await f.ctx.newCDPSession(p);
  const r = await dragPointsOnto(p, cdp, h.screenOf, { type: "split", pose: line.mid, flipped: false });
  console.log(`(splice-points: a Split held over the line, a pointer move ${r.cost.toFixed(2)} ms median)`);
  check("splice-points: a Split dragged from the Switch shelf onto a line's middle straight takes its place", r.id !== -1 && r.why === null, JSON.stringify(r));
  const ends = await p.evaluate((id) => (window.woodrail.layout.getPiece(id) ? [0, 1, 2].map((i) => window.woodrail.layout.joinedConnector(id * 8 + i) !== -1) : null), r.id);
  check("splice-points: …the line joined through it, its link to the side open", JSON.stringify(ends) === JSON.stringify([true, true, false]), JSON.stringify(ends));
  check("splice-points: …the straight it took the place of back in the box", (await count("straight-216")) === straights0 - 1, `${await count("straight-216")} of ${straights0}`);
  check("splice-points: …a pointer move while held over the line costs a few ms", r.cost < 8, `${r.cost.toFixed(2)} ms`);
  await h.settled();
  await p.screenshot({ path: `${process.env.E2E_SHOTS ?? "e2e-out/touch"}/splice-points-split.jpg`, type: "jpeg", quality: 85 }).catch(() => {});
  await p.waitForTimeout(800);
  await f.tapOn('button[aria-label="Undo (Ctrl+Z)"]');
  await h.settled();
  const undone = { split: await count("split"), straights: await count("straight-216") };
  check("splice-points: Undo takes the Split up and puts the straight back", undone.split === 0 && undone.straights === straights0, JSON.stringify(undone));
  // A switch on the line's second straight: half of it, a 72 laid for the rest.
  const second = await p.evaluate((ids) => ({ ...window.woodrail.layout.getPiece(ids[1]).pose }), line.ids);
  const sw = await dragPointsOnto(p, cdp, h.screenOf, { type: "switch", pose: second, flipped: false });
  check("splice-points: a Switch the same way, a short straight filling the rest", sw.id !== -1 && sw.why === null && (await count("straight-72")) === 1, JSON.stringify(sw));
}

export async function splitGroup(f, check) {
  const { p } = f;
  const h = helpers(f.ctx, p);
  const { mkdirSync } = await import("node:fs");
  const out = process.env.E2E_SHOTS ?? "e2e-out/touch";
  mkdirSync(out, { recursive: true });
  // (For a picture: the view framed close on the piece, from a little above, as a player would look at it.)
  const frameClose = async (mm = 260) => {
    await p.evaluate(
      async ({ x, z, mm }) => {
        const w = window.woodrail;
        const { frameDistance } = await import("/src/game/camera-director.ts");
        w.director.glideTo(w.controls.target.clone().set(x, 0, z), frameDistance(mm, w.camera.fov, w.camera.aspect), { phi: 0.8, duration: 0.2 });
      },
      { ...spot, mm },
    );
    await h.still();
    await h.settled();
  };
  const shot = (name, opts = {}) => p.screenshot({ path: `${out}/split-${name}.jpg`, type: "jpeg", quality: 85, ...opts }).catch(() => {});
  await p.keyboard.press("Escape");
  const type = "split";
  const LEG = ["straight-216", "straight-216", "buffer-turnback"];
  const spot = await roomFor(p, type, ["double-straight", "straight-216", "buffer-turnback"]);
  if (!spot) throw new Error("split: no open ground for it and its legs");
  await h.still();
  await h.settled();
  // The tile on its shelf: its real picture, its name, not locked (Sandbox).
  await openShelf(p, f.tapOn, "Switch");
  await p.evaluate(() => document.querySelector('.scroller .tray-item[data-key="piece:split"]')?.scrollIntoView({ inline: "center" }));
  // (Its picture is drawn in the background: the drawn icon stands in for it till then.)
  await p.waitForFunction(() => { const e = document.querySelector('.scroller .tray-item[data-key="piece:split"]'); return e && e.querySelector("img") && !e.querySelector(".thumb-icon"); }, null, { timeout: 120000, polling: 500 }).catch(() => {});
  const tile = await p.evaluate(() => {
    const e = document.querySelector('.scroller .tray-item[data-key="piece:split"]');
    return e ? { label: e.querySelector(".label")?.textContent ?? "", picture: !!e.querySelector("img") && !e.querySelector(".thumb-icon"), locked: e.classList.contains("locked") } : null;
  });
  check("split: the Switch shelf has the Split, its real picture, not locked", !!tile && tile.label === "Split" && tile.picture && !tile.locked, JSON.stringify(tile));
  await frames(p);
  await shot("tile", { clip: await p.evaluate(() => { const r = document.querySelector(".tray").getBoundingClientRect(); return { x: 0, y: Math.max(0, r.y - 8), width: window.innerWidth, height: Math.min(window.innerHeight - Math.max(0, r.y - 8), r.height + 16) }; }) });
  await p.keyboard.press("Escape");
  if (await p.evaluate(() => document.querySelector(".tray").classList.contains("in-group"))) await f.tapOn(".scroller .tray-back");
  const id = await dragOut(f, h, `piece:${type}`, type, spot);
  check("split: dragged out of the Switch shelf by touch, a split is laid", id >= 0);
  if (id < 0) return;
  const kinds = await p.evaluate((id) => {
    const w = window.woodrail;
    return [0, 1, 2].map((c) => w.layout.worldConnector(id * 8 + c, { x: 0, z: 0, heading: 0, y: 0, kind: "peg" }).kind);
  }, id);
  check("split: one hole at its single end, two pegs at its two-track end", JSON.stringify(kinds) === JSON.stringify(["socket", "peg", "peg"]), JSON.stringify(kinds));
  await frameClose(180);
  await shot("laid");
  // Harness shortcut (setup): a leg off the single end; a double straight against the two-track end (one piece meeting
  // both its lines), a leg off each of its far ends. Laid through the editor as dropping them would.
  const [leg0] = await layLegsFrom(p, id, [0], LEG);
  const dbl = await p.evaluate(
    async ([id]) => {
      const w = window.woodrail;
      const T = await import("/src/track/index.ts");
      const q = w.layout.getPiece(id);
      const scratch = new T.Layout();
      const sw = scratch.addPiece(q.type, q.pose, q.y, q.flipped);
      // (Flipped, its other line is to the right: the double straight's first line then meets that one.)
      const d = T.appendPiece(scratch, "double-straight", false, T.connectorRef(sw, q.flipped ? 2 : 1), 0);
      const s = scratch.getPiece(d);
      const [placed] = w.editor().placeRun([{ type: "double-straight", pose: s.pose, y: s.y, flipped: false }]);
      w.invalidate();
      return placed;
    },
    [id],
  );
  const farLegs = await layLegsFrom(p, dbl, [1, 3], ["straight-216", "buffer-turnback"]);
  const joins = await p.evaluate(([id, dbl]) => {
    const l = window.woodrail.layout;
    return { split: [0, 1, 2].map((c) => l.joinedConnector(id * 8 + c) !== -1), double: [0, 1, 2, 3].map((c) => l.joinedConnector(dbl * 8 + c) !== -1) };
  }, [id, dbl]);
  check("split: joined at both ends (its single end, and both its lines to one double straight)", joins.split.every(Boolean) && joins.double.every(Boolean), JSON.stringify(joins));
  if (!joins.split.every(Boolean)) return;
  // The legs the train is run to: the single end's, and each branch's (the double straight and the leg past its line;
  // which line it came onto is the split's road it took, checked with it).
  const flipped = await p.evaluate((id) => window.woodrail.layout.getPiece(id).flipped, id);
  const straightLine = [dbl, ...(flipped ? farLegs[1] : farLegs[0])];
  const otherLine = [dbl, ...(flipped ? farLegs[0] : farLegs[1])];
  const legs = [leg0, straightLine, otherLine];
  const engine = await trainOn(p, leg0[1]);
  if (engine < 0) throw new Error("split: no room for a train");
  // Its lever tapped by touch: over to the other line.
  const t1 = await tapLever(f, h, id, 0, spot);
  check("split: a touch tap on its lever sets it over to the other line", t1.was === 0 && t1.now === 1, JSON.stringify(t1));
  const over = await runTo(p, id, legs, engine, 2);
  check("split: the train runs from the single end onto the other line", over.there && over.roads.includes(1) && !over.roads.includes(0) && over.under === 0, JSON.stringify(over));
  await frameClose();
  await shot("branch-over");
  const back1 = await runTo(p, id, legs, engine, 0);
  check("split: …and back from the other line through the single end", back1.there && back1.roads.includes(1) && back1.under === 0, JSON.stringify(back1));
  // Tapped back: straight on.
  const t0 = await tapLever(f, h, id, 0, spot);
  check("split: tapped again, it is set straight on", t0.was === 1 && t0.now === 0, JSON.stringify(t0));
  const ahead = await runTo(p, id, legs, engine, 1);
  check("split: the train runs from the single end straight on", ahead.there && ahead.roads.includes(0) && !ahead.roads.includes(1) && ahead.under === 0, JSON.stringify(ahead));
  await frameClose();
  await shot("branch-straight");
  const back0 = await runTo(p, id, legs, engine, 0);
  check("split: …and back from the straight line through the single end", back0.there && back0.roads.includes(0) && back0.under === 0, JSON.stringify(back0));
  // Idle: nothing drawn while it all stands still.
  await p.evaluate(() => Promise.race([window.woodrail.settled(30), new Promise((r) => setTimeout(r, 60000))]));
  const idle = await p.evaluate(async () => {
    const w = window.woodrail;
    const n = w.framesDrawn;
    await new Promise((r) => setTimeout(r, 3000));
    return w.framesDrawn - n;
  });
  check("split: 0 frames drawn while it stands idle", idle === 0, `${idle} frames in 3 s`);
}

/**
 * Harness shortcut (setup, as `layLegs`): a leg (`legTypes`) off each of `ends` of piece `id`, laid through the editor
 * as dropping them would. The first two pieces of each leg.
 */
function layLegsFrom(p, id, ends, legTypes) {
  return p.evaluate(
    async ([id, ends, legTypes]) => {
      const w = window.woodrail;
      const T = await import("/src/track/index.ts");
      const q = w.layout.getPiece(id);
      const scratch = new T.Layout();
      const sw = scratch.addPiece(q.type, q.pose, q.y, q.flipped);
      const lay = (ref, type) => {
        const end = scratch.worldConnector(ref, { x: 0, z: 0, heading: 0, y: 0, kind: "peg" });
        for (const flipped of [false, true]) {
          const via = T.getPieceDef(type, flipped).connectors.findIndex((c) => c.kind !== end.kind);
          if (via !== -1) return { id: T.appendPiece(scratch, type, flipped, ref, via), via, flipped };
        }
        throw new Error(`no way to lay ${type}`);
      };
      const out = [];
      for (const c of ends) {
        const run = [];
        let ref = T.connectorRef(sw, c);
        for (const type of legTypes) {
          const l = lay(ref, type);
          const s = scratch.getPiece(l.id);
          run.push({ type, pose: s.pose, y: s.y, flipped: l.flipped });
          ref = T.connectorRef(l.id, 1 - l.via);
        }
        out.push(w.editor().placeRun(run).slice(0, 2));
      }
      w.invalidate();
      return out;
    },
    [id, ends, legTypes],
  );
}

/** Group `turntable-taps`. */
export async function turntableGroup(f, check) {
  const { p } = f;
  const h = helpers(f.ctx, p);
  await p.keyboard.press("Escape");
  const LEG = ["straight-216", "buffer-turnback"];
  const spot = await roomFor(p, "kit-turntable", LEG, 700);
  if (!spot) throw new Error("turntable: no open ground for it and its roads");
  await h.still();
  await h.settled();
  // Harness shortcut (setup, not what's tested: the turntable from the Kits tab is e2e:kits'): a turntable laid
  // through the editor, a road (a straight and a turnback buffer) off ends 0, 2 and 3.
  const laid = await p.evaluate(async ({ x, z, heading }) => {
    const w = window.woodrail;
    const T = await import("/src/track/index.ts");
    const { poseForCentre } = await import("/src/editor/editor.ts");
    const pose = poseForCentre("kit-turntable", false, x, z, heading);
    const [deck] = w.editor().placeRun([{ type: "kit-turntable", pose, y: 0, flipped: false }]);
    const roads = {};
    for (const k of [0, 2, 3]) {
      const end = w.layout.worldConnector(T.connectorRef(deck, k), { x: 0, z: 0, heading: 0, y: 0, kind: "peg" });
      const [s] = w.editor().placeRun([{ type: "straight-216", pose: { x: end.x, z: end.z, heading: end.heading }, y: 0, flipped: false }]);
      const e2 = w.layout.worldConnector(T.connectorRef(s, 1), { x: 0, z: 0, heading: 0, y: 0, kind: "peg" });
      w.editor().placeRun([{ type: "buffer-turnback", pose: { x: e2.x, z: e2.z, heading: e2.heading }, y: 0, flipped: false }]);
      roads[k] = s;
    }
    // An engine standing still across the deck.
    const r = w.sim.addTrain(["engine"], { pieceId: deck, pathIndex: 0, reversed: false, s: 122 });
    if (r.kind !== "placed") return null;
    const engine = w.sim.getTrain(r.trainId).cars[0].id;
    w.sim.setLever(engine, 0);
    w.invalidate();
    return { deck, roads, engine };
  }, spot);
  if (!laid) throw new Error("turntable: couldn't lay it and an engine on it");
  const { deck, roads, engine } = laid;
  const deckState = () => state(p, deck);
  /** Let the glide finish (the sim ticked ahead, as `Game.frame` runs it). */
  const glide = () => p.evaluate(() => { for (let i = 0; i < 90; i++) window.woodrail.sim.tick(); window.woodrail.invalidate(); });
  /** The screen point `along` mm along piece `id`'s first path. */
  const alongPiece = (id, along) =>
    p.evaluate(
      async ([id, along]) => {
        const w = window.woodrail;
        const T = await import("/src/track/index.ts");
        const q = w.layout.getPiece(id);
        const s = T.createSample();
        T.samplePath(T.getPieceDef(q.type, q.flipped).paths[0].geom, along, s);
        const c = Math.cos(q.pose.heading), sn = Math.sin(q.pose.heading);
        return [q.pose.x + s.x * c - s.z * sn, q.y, q.pose.z + s.x * sn + s.z * c];
      },
      [id, along],
    );
  // 1. A tap on road 2 (its straight's middle): the deck turns straight to it, the engine on it carried round.
  await h.still();
  await h.settled();
  const r2 = await alongPiece(roads[2], 108);
  await h.tapAt(await h.screenOf(...r2));
  const after2 = await deckState();
  check("turntable-taps: a touch tap on a road leading off it turns the deck straight to that road", after2 % 4 === 2, JSON.stringify({ after2, picked: h.tapAt.picked, road: roads[2], deck }));
  await glide();
  const on2 = await p.evaluate(([e, deck]) => window.woodrail.sim.findCar(e).train.bogies.every((b) => b.pieceId === deck && b.pathIndex === 2), [engine, deck]);
  check("turntable-taps: …the engine standing on it carried round onto that road", on2);
  await h.settled();
  await p.screenshot({ path: `${process.env.E2E_SHOTS ?? "e2e-out/touch"}/turntable-road-tap.png` }).catch(() => {});
  // 2. A tap on the deck's pit by end 3 (its road's end, a little in): turned there.
  const end3 = await p.evaluate(async ([deck]) => {
    const w = window.woodrail;
    const T = await import("/src/track/index.ts");
    const e = w.layout.worldConnector(T.connectorRef(deck, 3), { x: 0, z: 0, heading: 0, y: 0, kind: "peg" });
    return [e.x - Math.cos(e.heading) * 18, 6, e.z - Math.sin(e.heading) * 18];
  }, [deck]);
  await h.tapAt(await h.screenOf(...end3));
  await glide();
  check("turntable-taps: a touch tap on the deck by another road turns it there", (await deckState()) % 4 === 3, JSON.stringify({ state: await deckState(), picked: h.tapAt.picked }));
  // 3. A tap on the road it lies along already: nothing turns (the road's piece is taken, as any tap takes it).
  const r3 = await alongPiece(roads[3], 108);
  const was = await deckState();
  await h.tapAt(await h.screenOf(...r3));
  await p.keyboard.press("Escape");
  check("turntable-taps: a tap on the road it lies along doesn't turn it", (await deckState()) === was, String(await deckState()));
  // 4. The payoff: turned back to road 2 by a tap there, the engine drives off along it.
  await h.tapAt(await h.screenOf(...r2));
  await glide();
  const off = await p.evaluate(([e, road]) => {
    const w = window.woodrail;
    w.sim.setLever(e, 1);
    let reached = false;
    for (let i = 0; i < 120 * 30 && !reached; i++) {
      w.sim.tick();
      reached = w.sim.findCar(e).train.bogies.some((b) => b.pieceId === road);
    }
    w.sim.setLever(e, 0);
    w.invalidate();
    return reached;
  }, [engine, roads[2]]);
  check("turntable-taps: the engine, turned to road 2 by taps, drives off the deck along it", off);
}
