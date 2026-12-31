import { describe, expect, it } from "vitest";
import { CARGO } from "../economy";
import { SURF_RIVER } from "../landscape";
import { BARGE_LOADS, BOAT_SPEED, DOCK_SECONDS, Fleet, landingWhy, MAX_BARGES, waterAt, waterPath } from "./boats";
import { tripDone } from "./boat-course";
import { siteWhy } from "./industries";
import { Progress } from "./progress";
import { buildStarterWorld, syncIndustries, type World } from "./world";

/**
 * A straight stretch of river along x (river squares from `x - 3` to `x + 3` squares, land both sides): its middle,
 * where landings can stand on either bank. Found on the starter map.
 */
function riverRun(w: World): { x: number; z: number }[] {
  const g = w.landscape.grid;
  const out: { x: number; z: number }[] = [];
  for (let i = 0; i < g.cellCount; i++) {
    if (g.surface[i] !== SURF_RIVER) continue;
    const c = g.colOf(i);
    const r = g.rowOf(i);
    const at = (dc: number, dr: number) => g.surface[g.index(c + dc, r + dr)] ?? -1;
    let run = true;
    for (let k = -4; k <= 4; k++) if (at(k, 0) !== SURF_RIVER || at(k, -2) === SURF_RIVER || at(k, 2) === SURF_RIVER) run = false;
    if (run) out.push({ x: g.centreX(c), z: g.centreZ(r) });
  }
  return out;
}

/** A landing on the −z bank of the river at `p` (its jetty out over the water), its economy depot's id. */
function landingAt(w: World, p: { x: number; z: number }, dx = 0): number {
  const pose = { x: p.x - 120 + dx, z: p.z - 100, heading: 0 };
  expect(landingWhy(w.landscape, pose), "the jetty over the water").toBeNull();
  const id = w.layout.addPiece("kit-landing", pose, 0);
  syncIndustries(w, true);
  return w.economy.depotAtPiece(id)!.id;
}

function setup() {
  const w = buildStarterWorld();
  const runs = riverRun(w);
  expect(runs.length, "a straight run of river on the starter map").toBeGreaterThan(0);
  // Two landings far apart on the same water.
  const a = runs[0];
  const b = runs.reduce((best, r) => (waterAt(w.landscape, r) === waterAt(w.landscape, a) && Math.hypot(r.x - a.x, r.z - a.z) > Math.hypot(best.x - a.x, best.z - a.z) ? r : best), a);
  const progress = new Progress();
  progress.coins = 500;
  const fleet = new Fleet(() => w);
  return { w, a, b, progress, fleet, A: landingAt(w, a), B: landingAt(w, b) };
}

describe("river landings", () => {
  it("stand on a bank with their jetty over the water, and say why not on dry land", () => {
    const w = buildStarterWorld();
    const [p] = riverRun(w);
    expect(siteWhy(w.landscape, "kit-landing", { x: p.x - 120, z: p.z - 100, heading: 0 })).toBeNull();
    expect(siteWhy(w.landscape, "kit-landing", { x: p.x - 120, z: p.z - 600, heading: 0 })).toMatch(/jetty out over the water/);
  });
});

describe("boats", () => {
  it("are launched at a dock with one barge, waiting there, their route that one stop", () => {
    const { A, fleet } = setup();
    const b = fleet.launch(A)!;
    expect([b.barges, b.stops.map((s) => s.depotId), b.docked, b.home]).toEqual([1, [A], true, A]);
    expect(MAX_BARGES).toBe(3);
  });

  it("find their way by water between landings, and only to docks on the same water", () => {
    const { w, a, b, A, B, fleet } = setup();
    const way = waterPath(w.landscape, a, b)!;
    expect(way.length).toBeGreaterThan(2);
    for (const p of way.slice(1, -1)) expect(waterAt(w.landscape, p), "every point of the way on the water").not.toBe(-1);
    const boat = fleet.launch(A)!;
    expect(fleet.addStop(boat.id, B)).toBeNull();
    // A station is no dock.
    const station = w.economy.depotAtPiece(w.stations.get(w.landscape.towns[0].id)!)!.id;
    expect(fleet.addStop(boat.id, station)).toMatch(/landings and harbours/);
    expect(boat.stops.map((s) => s.depotId)).toEqual([A, B]);
  });

  it("carry logs down the river: picked up at one landing, dropped at the other, by the clock", () => {
    const { w, A, B, fleet } = setup();
    const from = w.economy.depot(A)!;
    const to = w.economy.depot(B)!;
    from.piles[CARGO.log.index] = 10;
    const boat = fleet.launch(A)!;
    boat.barges++;
    fleet.addStop(boat.id, B);
    expect(boat.stops.map((s) => s.action)).toEqual(["pick", "both"]);
    // (Picking up happens on arriving: it was bought there, so it takes its first load when it next calls. Serve it now
    // as its first call, as the game does when it's bought: see `Fleet.serve`.)
    fleet.serve(boat, boat.stops[0]);
    expect(boat.load.log).toBe(2 * BARGE_LOADS);
    expect(from.piles[CARGO.log.index]).toBe(10 - 2 * BARGE_LOADS);
    // Ties up for its time at the dock, then sails, and gets there after its way's length at its speed.
    const length = fleet.wayBetween(A, B).length;
    let ticks = 0;
    let docked = false;
    while (!docked && ticks < 2000) {
      docked = fleet.tick(1).some((e) => e.kind === "docked" && e.depotId === B);
      ticks++;
    }
    expect(docked).toBe(true);
    expect(ticks).toBeGreaterThanOrEqual(DOCK_SECONDS + Math.floor(length / BOAT_SPEED));
    expect(ticks).toBeLessThanOrEqual(DOCK_SECONDS + Math.ceil(length / BOAT_SPEED) + 1);
    expect(to.piles[CARGO.log.index]).toBe(2 * BARGE_LOADS);
    expect(boat.load.log ?? 0).toBe(0);
    expect(w.economy.boatDelivered).toBe(2 * BARGE_LOADS);
  });

  it("default a stop to Drop and pick up, and carry goods one way with two such stops (not back and forth)", () => {
    // The player's route (2026-11-26): the boatyard's stop taken off, the two landings tapped after it left. They were
    // Only drop, and the barge never loaded.
    const { w, A, B, fleet } = setup();
    const from = w.economy.depot(A)!;
    const to = w.economy.depot(B)!;
    from.piles[CARGO.log.index] = 10;
    const boat = fleet.launch(A)!;
    fleet.addStop(boat.id, B);
    fleet.addStop(boat.id, A);
    fleet.removeStop(boat.id, 0);
    expect(boat.stops.map((s) => [s.depotId, s.action])).toEqual([[B, "both"], [A, "both"]]);
    // At A: logs picked up (B takes them).
    fleet.serve(boat, boat.stops[1]);
    expect(boat.load.log).toBe(BARGE_LOADS);
    // At B: dropped, and not picked back up.
    fleet.serve(boat, boat.stops[0]);
    expect([boat.load.log ?? 0, to.piles[CARGO.log.index]]).toEqual([0, BARGE_LOADS]);
    // Back at A with nothing: A's own logs again, never dropped back where they came from.
    fleet.serve(boat, boat.stops[1]);
    expect([boat.load.log, from.piles[CARGO.log.index]]).toEqual([BARGE_LOADS, 10 - 2 * BARGE_LOADS]);
    fleet.serve(boat, boat.stops[1]);
    expect(boat.load.log).toBe(BARGE_LOADS);
  });

  it("carry any goods but the post: planks and stone go aboard, mail stays on the jetty", () => {
    const { w, A, fleet } = setup();
    const from = w.economy.depot(A)!;
    from.piles[CARGO.planks.index] = 2;
    from.piles[CARGO.stone.index] = 1;
    from.piles[CARGO.mail.index] = 3;
    const boat = fleet.launch(A)!;
    fleet.serve(boat, boat.stops[0]);
    expect(boat.load).toEqual({ planks: 2, stone: 1 });
    expect(from.piles[CARGO.mail.index]).toBe(3);
  });

  it("carry paint from a landing to a town's landing: Pick up there, Drop at the town's, and it's delivered", () => {
    const { w, A, B, fleet } = setup();
    const from = w.economy.depot(A)!;
    const to = w.economy.depot(B)!;
    from.piles[CARGO.paint.index] = 3;
    const boat = fleet.launch(A)!;
    fleet.addStop(boat.id, B);
    // (The player's chips: Pick up at the first landing, Only drop at the town's.)
    boat.stops[0].action = "pick";
    while (boat.stops[1].action !== "drop") fleet.cycleAction(boat.id, 1);
    fleet.serve(boat, boat.stops[0]);
    expect(boat.load).toEqual({ paint: 3 });
    expect(from.piles[CARGO.paint.index]).toBe(0);
    let docked = false;
    for (let i = 0; i < 2000 && !docked; i++) docked = fleet.tick(1).some((e) => e.kind === "docked" && e.depotId === B);
    expect(docked).toBe(true);
    expect(to.piles[CARGO.paint.index]).toBe(3);
    expect(boat.load.paint ?? 0).toBe(0);
    expect(w.economy.boatDelivered).toBe(3);
  });

  it("don't load straight back on what they just dropped (a Drop and pick up stop at a landing)", () => {
    const { w, A, B, fleet } = setup();
    w.economy.depot(A)!.piles[CARGO.paint.index] = 2;
    w.economy.depot(B)!.piles[CARGO.planks.index] = 1;
    const boat = fleet.launch(A)!;
    fleet.addStop(boat.id, B);
    // (Both stops Drop and pick up: B's planks are picked up, as A takes them; B's paint just dropped isn't.)
    boat.stops[0].action = "both";
    fleet.serve(boat, boat.stops[0]);
    const done = fleet.serve(boat, boat.stops[1]);
    expect(done).toEqual({ dropped: 2, picked: 1 });
    expect([boat.load.planks, boat.load.paint ?? 0]).toEqual([1, 0]);
    expect(w.economy.depot(B)!.piles[CARGO.paint.index]).toBe(2);
  });

  it("stop where they are when stopped, and hold still with no time passing (a paused game)", () => {
    const { A, B, fleet } = setup();
    const boat = fleet.launch(A)!;
    fleet.addStop(boat.id, B);
    for (let i = 0; i < DOCK_SECONDS + 5; i++) fleet.tick(1);
    expect(boat.docked).toBe(false);
    const at = fleet.where(boat)!;
    boat.going = false;
    for (let i = 0; i < 20; i++) fleet.tick(1);
    expect(fleet.where(boat)).toEqual(at);
    boat.going = true;
    fleet.tick(0);
    expect(fleet.where(boat)).toEqual(at);
  });

  it("drop a landing taken up from their route, and go when no dock is left", () => {
    const { w, A, B, fleet } = setup();
    const boat = fleet.launch(A)!;
    fleet.addStop(boat.id, B);
    w.layout.removePiece(w.economy.depot(B)!.pieceId);
    fleet.tick(1);
    expect(boat.stops.map((s) => s.depotId)).toEqual([A]);
    w.layout.removePiece(w.economy.depot(A)!.pieceId);
    fleet.tick(1);
    expect(w.economy.boats.size).toBe(0);
  });

  it("are scrapped from their card: gone, with what they carried", () => {
    const { w, A, fleet } = setup();
    const boat = fleet.launch(A)!;
    fleet.scrap(boat.id);
    expect(w.economy.boats.size).toBe(0);
  });
});

describe("a tow under way", () => {
  /** Every hull's pose, `HZ` times a second, over two round trips between two landings. */
  const HZ = 15;
  function sail(barges: number) {
    const { w, A, B, fleet } = setup();
    const boat = fleet.launch(A)!;
    boat.barges = barges;
    fleet.addStop(boat.id, B);
    const frames: { docked: boolean; poses: { x: number; z: number; heading: number }[] }[] = [];
    let calls = 0;
    while (calls < 4) {
      for (let k = 0; k < HZ; k++) frames.push({ docked: boat.docked, poses: fleet.poses(boat, boat.docked ? 0 : k / HZ) });
      calls += fleet.tick(1).filter((e) => e.kind === "docked").length;
    }
    return { w, frames };
  }
  const turned = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));

  it("turns steadily through bends and round at its docks, no hull snapping round or jumping (they turned 27° at a corner, and the tow leapt across the dock)", () => {
    const { frames } = sail(MAX_BARGES);
    let turn = 0;
    let jump = 0;
    for (let k = 1; k < frames.length; k++) {
      frames[k].poses.forEach((p, i) => {
        const q = frames[k - 1].poses[i];
        turn = Math.max(turn, (turned(q.heading, p.heading) * 180) / Math.PI);
        jump = Math.max(jump, Math.hypot(p.x - q.x, p.z - q.z));
      });
    }
    expect(turn, "degrees a frame (15 a second)").toBeLessThan(7);
    expect(jump, "mm a frame").toBeLessThan((BOAT_SPEED * 1.3) / HZ);
  });

  it("keeps each barge behind the one ahead, and lies along its landing tied up", () => {
    const { w, frames } = sail(2);
    const at = frames.find((f, k) => f.docked && k > 0 && !frames[k - 1].docked)!;
    // (The landings lie along x.)
    expect(Math.abs(Math.sin(at.poses[0].heading))).toBeLessThan(0.02);
    for (const f of frames) for (let i = 1; i < f.poses.length; i++) expect(Math.hypot(f.poses[i].x - f.poses[i - 1].x, f.poses[i].z - f.poses[i - 1].z)).toBeLessThan(96);
    let wet = 0;
    for (const f of frames) if (waterAt(w.landscape, f.poses[0]) !== -1) wet++;
    expect(wet / frames.length).toBeGreaterThan(0.98);
  });

  /** The most any hull moves (mm) and turns (degrees) between two frames, every pose a real place. */
  function worst(frames: { x: number; z: number; heading: number }[][]): { jump: number; turn: number } {
    let jump = 0;
    let turn = 0;
    frames.forEach((f, k) => {
      f.forEach((p, i) => {
        expect(Number.isFinite(p.x + p.z + p.heading), `frame ${k}, hull ${i}`).toBe(true);
        const q = frames[k - 1]?.[i];
        if (!q) return;
        jump = Math.max(jump, Math.hypot(p.x - q.x, p.z - q.z));
        turn = Math.max(turn, (turned(q.heading, p.heading) * 180) / Math.PI);
      });
    });
    return { jump, turn };
  }

  it("stays put on a route whose last stop is its first, and sails on from there (its tow vanished: NaN)", () => {
    const { A, B, fleet } = setup();
    const boat = fleet.launch(A)!;
    boat.barges = MAX_BARGES;
    fleet.addStop(boat.id, B);
    fleet.addStop(boat.id, A);
    expect(boat.stops.map((s) => s.depotId)).toEqual([A, B, A]);
    const frames = [];
    for (let calls = 0; calls < 7; ) {
      for (let k = 0; k < HZ; k++) frames.push(fleet.poses(boat, boat.docked ? 0 : k / HZ));
      calls += fleet.tick(1).filter((e) => e.kind === "docked").length;
    }
    const { jump, turn } = worst(frames);
    expect(jump).toBeLessThan((BOAT_SPEED * 1.3) / HZ);
    expect(turn).toBeLessThan(7);
    // Loaded again tied up there, not having been seen to sail in: still somewhere.
    boat.docked = true;
    boat.from = 2;
    worst([new Fleet((fleet as unknown as { world: () => World }).world).poses(boat)]);
  });

  it("two landings facing each other over one mooring, or a little way apart: the tow is there, and ties up without a leap", () => {
    for (const apart of [0, 10, 60, 100, 150, 200, 300]) {
      const { w, a, fleet, A } = setup();
      const id = w.layout.addPiece("kit-landing", { x: a.x + 120 + apart, z: a.z + 100, heading: Math.PI }, 0);
      syncIndustries(w, true);
      const boat = fleet.launch(A)!;
      boat.barges = MAX_BARGES;
      fleet.addStop(boat.id, w.economy.depotAtPiece(id)!.id);
      const frames = [];
      for (let s = 0; s < 80; s++) {
        for (let k = 0; k < HZ; k++) frames.push(fleet.poses(boat, boat.docked ? 0 : k / HZ));
        fleet.tick(1);
      }
      const { jump, turn } = worst(frames);
      // (A hop of a second or two, a turn round in it, is quick; it leapt up to 552 mm and 180 degrees.)
      expect(jump, `${apart} mm apart`).toBeLessThan(25);
      expect(turn, `${apart} mm apart`).toBeLessThan(40);
    }
  });

  it("sails on as it was when a stop is added to its route on the way", () => {
    const { w, a, A, B, fleet } = setup();
    const boat = fleet.launch(A)!;
    boat.barges = MAX_BARGES;
    fleet.addStop(boat.id, B);
    const C = landingAt(w, riverRun(w).find((r) => waterAt(w.landscape, r) === waterAt(w.landscape, a) && Math.hypot(r.x - a.x, r.z - a.z) > 700)!);
    for (let i = 0; i < DOCK_SECONDS + 4; i++) {
      fleet.tick(1);
      fleet.poses(boat);
    }
    const was = fleet.poses(boat);
    expect(boat.docked).toBe(false);
    expect(fleet.addStop(boat.id, C)).toBeNull();
    expect(fleet.poses(boat)).toEqual(was);
  });

  it("takes as long over a trip as it did, slowing to its dock and getting going from it", () => {
    expect([tripDone(0, 60), tripDone(60, 60), tripDone(90, 60)]).toEqual([0, 1, 1]);
    expect(tripDone(30, 60)).toBeCloseTo(0.5, 9);
    for (const total of [2, 9, 60]) for (let t = 0.05; t <= total; t += 0.05) expect(tripDone(t, total)).toBeGreaterThan(tripDone(t - 0.05, total));
    expect(tripDone(0.5, 60)).toBeLessThan(0.5 / 60 / 2);
    expect(1 - tripDone(59.5, 60)).toBeLessThan(0.5 / 60 / 2);
  });
});

describe("a boat's history", () => {
  it("logs picked up at one landing meant for the other, dropped there from the first with the time they rode, kept in a save", async () => {
    const { deserializeWorld, serializeWorld } = await import("../persist/save");
    const { w, A, B, fleet } = setup();
    let now = 0;
    w.economy.history.clock = () => now;
    w.economy.depot(A)!.piles[CARGO.log.index] = 10;
    const boat = fleet.launch(A)!;
    fleet.addStop(boat.id, B);
    fleet.serve(boat, boat.stops[0]);
    let docked = false;
    for (let i = 0; i < 2000 && !docked; i++) {
      now = i + 1;
      docked = fleet.tick(1).some((e) => e.kind === "docked" && e.depotId === B);
    }
    const log = w.economy.history.boats.get(boat.id)!;
    const [drop, pick] = log.visits();
    expect(pick).toMatchObject({ depotId: A, lines: [{ drop: false, good: CARGO.log.index, n: BARGE_LOADS, place: B }] });
    expect(drop).toMatchObject({ depotId: B, lines: [{ drop: true, good: CARGO.log.index, n: BARGE_LOADS, place: A, coins: 0 }] });
    expect(drop.lines[0].rode / BARGE_LOADS).toBe(now);
    const data = JSON.parse(JSON.stringify(serializeWorld(w)));
    const back = deserializeWorld(data);
    if (!back.ok) throw new Error(back.error);
    const [b2] = [...back.value.economy.boats.values()];
    const ids = (id: number) => back.value.economy.allDepots().findIndex((d) => d.pieceId === w.economy.depot(id)!.pieceId);
    expect(back.value.economy.history.boats.get(b2.id)!.visits().map((v) => [v.depotId, v.lines[0].place])).toEqual([
      [ids(B), ids(A)],
      [ids(A), ids(B)],
    ]);
  });
});

describe("boats in a save", () => {
  it("come back where they were: their route, barges, load and how far they'd sailed", async () => {
    const { deserializeWorld, serializeWorld } = await import("../persist/save");
    const { w, A, B, fleet } = setup();
    w.economy.depot(A)!.piles[CARGO.coal.index] = 3;
    const boat = fleet.launch(A)!;
    boat.barges++;
    fleet.addStop(boat.id, B);
    fleet.serve(boat, boat.stops[0]);
    for (let i = 0; i < DOCK_SECONDS + 4; i++) fleet.tick(1);
    expect(boat.docked).toBe(false);
    const data = JSON.parse(JSON.stringify(serializeWorld(w)));
    const back = deserializeWorld(data);
    expect(back.ok).toBe(true);
    const w2 = back.ok ? back.value : w;
    const [b2] = [...w2.economy.boats.values()];
    expect({ name: b2.name, barges: b2.barges, load: b2.load, stops: b2.stops, docked: b2.docked, t: b2.t }).toEqual({ name: boat.name, barges: 2, load: { coal: 3 }, stops: boat.stops, docked: false, t: boat.t });
    expect(new Fleet(() => w2).where(b2)).toEqual(fleet.where(boat));
  });
});
