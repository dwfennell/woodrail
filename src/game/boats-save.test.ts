import { describe, expect, it } from "vitest";
import { CARGO, capAt } from "../economy";
import { SURF_RIVER } from "../landscape";
import { DOCK_SECONDS, Fleet, landingWhy, waterAt } from "./boats";
import { deserializeWorld, serializeWorld } from "../persist/save";
import { buildStarterWorld, syncIndustries, type World } from "./world";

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
function landingAt(w: World, p: { x: number; z: number }, dx = 0): number {
  const pose = { x: p.x - 120 + dx, z: p.z - 100, heading: 0 };
  expect(landingWhy(w.landscape, pose)).toBeNull();
  const id = w.layout.addPiece("kit-landing", pose, 0);
  syncIndustries(w, true);
  return w.economy.depotAtPiece(id)!.id;
}
function setup() {
  const w = buildStarterWorld();
  const runs = riverRun(w);
  const a = runs[0];
  const b = runs.reduce((best, r) => (waterAt(w.landscape, r) === waterAt(w.landscape, a) && Math.hypot(r.x - a.x, r.z - a.z) > Math.hypot(best.x - a.x, best.z - a.z) ? r : best), a);
  const fleet = new Fleet(() => w);
  return { w, a, b, runs, fleet, A: landingAt(w, a), B: landingAt(w, b) };
}

/**
 * Goods on a boat when the game is saved are still a delivery when they're put down after it's loaded: where they came
 * aboard comes back with the boat. (It didn't: "Float goods down the river" missed a load carried across a save.)
 */
describe("a boat's goods across a save", () => {
  it("count as delivered when dropped after a load, as without one", () => {
    const { w, A, B, fleet } = setup();
    w.economy.depot(A)!.piles[CARGO.log.index] = 4;
    const boat = fleet.launch(A)!;
    fleet.addStop(boat.id, B);
    // (Tied up at A as it was launched: served there, it takes the logs aboard.)
    fleet.serve(boat, boat.stops[0]);
    for (let i = 0; i < DOCK_SECONDS + 4; i++) fleet.tick(1);
    expect([boat.docked, boat.load.log]).toEqual([false, 4]);
    const back = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))));
    if (!back.ok) throw new Error(back.error);
    const w2 = back.value;
    const fleet2 = new Fleet(() => w2);
    const [boat2] = [...w2.economy.boats.values()];
    expect(boat2.loadedAt).toEqual(boat.loadedAt);
    for (let n = 0; n < 3000 && !fleet2.tick(1).some((e) => e.kind === "docked"); n++);
    for (let n = 0; n < 3000 && !fleet.tick(1).some((e) => e.kind === "docked"); n++);
    expect(w.economy.boatDelivered).toBe(4);
    expect(w2.economy.boatDelivered).toBe(4);
  });
});

describe("a boat's goods part dropped before a save", () => {
  it("the rest still knows where it came aboard", () => {
    const { w, A, B, fleet } = setup();
    w.economy.depot(A)!.piles[CARGO.log.index] = 4;
    const boat = fleet.launch(A)!;
    fleet.addStop(boat.id, B);
    fleet.serve(boat, boat.stops[0]);
    const at = w.economy.depot(B)!;
    at.piles[CARGO.log.index] = capAt(at) - 1;
    fleet.serve(boat, boat.stops[1]);
    expect(boat.load.log).toBe(3);
    const back = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))));
    if (!back.ok) throw new Error(back.error);
    expect(back.value.economy.boats.get(boat.id)!.loadedAt).toEqual({ log: A });
  });
});

describe("a boat's route changed while it sails", () => {
  /** Another landing on the same river, `min` to `max` mm from the first. */
  const third = (w: World, a: { x: number; z: number }, min: number, max: number) =>
    landingAt(w, riverRun(w).find((r) => waterAt(w.landscape, r) === waterAt(w.landscape, a) && Math.hypot(r.x - a.x, r.z - a.z) > min && Math.hypot(r.x - a.x, r.z - a.z) < max)!);

  it("a stop added on its way back to the first: it sails there from the dock it left, not there at once", () => {
    const { w, a, A, B, fleet } = setup();
    const boat = fleet.launch(A)!;
    fleet.addStop(boat.id, B);
    const C = third(w, a, 700, 1e9);
    let n = 0;
    while (!(boat.from === 1 && !boat.docked && boat.t > 20) && n++ < 5000) fleet.tick(1);
    expect([boat.from, boat.docked]).toEqual([1, false]);
    boat.load.log = 4;
    fleet.addStop(boat.id, C);
    expect([boat.docked, boat.t, boat.stops[boat.from].depotId]).toEqual([true, 0, B]);
    expect(fleet.tick(1)).toEqual([]);
    expect(boat.load.log).toBe(4);
  });

  it("the stop it left taken off (by hand, or its landing taken up): the one it was going to is still next, and served", () => {
    for (const how of ["route", "landing"]) {
      const { w, a, A, B, fleet } = setup();
      const boat = fleet.launch(A)!;
      fleet.addStop(boat.id, B);
      fleet.addStop(boat.id, third(w, a, 700, 1e9));
      for (let i = 0; i < DOCK_SECONDS + 20; i++) fleet.tick(1);
      expect([boat.from, boat.docked]).toEqual([0, false]);
      boat.load.log = 4;
      boat.loadedAt.log = A;
      if (how === "route") fleet.removeStop(boat.id, 0);
      else w.layout.removePiece(w.economy.depot(A)!.pieceId);
      for (let n = 0; n < 5000 && !fleet.tick(1).some((e) => e.kind === "docked"); n++);
      expect([how, boat.stops[boat.from].depotId, w.economy.depot(B)!.piles[CARGO.log.index]]).toEqual([how, B, 4]);
    }
  });

  it("a stop taken off that isn't on its leg leaves it sailing where it is", () => {
    const { w, a, A, B, fleet } = setup();
    const boat = fleet.launch(A)!;
    fleet.addStop(boat.id, B);
    const C = landingAt(w, riverRun(w).find((r) => waterAt(w.landscape, r) === waterAt(w.landscape, a) && Math.hypot(r.x - a.x, r.z - a.z) > 700)!);
    fleet.addStop(boat.id, C);
    for (let i = 0; i < DOCK_SECONDS + 20; i++) fleet.tick(1);
    expect(boat.docked).toBe(false);
    const was = fleet.where(boat)!;
    fleet.removeStop(boat.id, 2);
    const now = fleet.where(boat)!;
    expect([boat.docked, Math.round(Math.hypot(now.x - was.x, now.z - was.z))]).toEqual([false, 0]);
    // (The stop it's going to taken off: it ties up again at the one it left.)
    fleet.addStop(boat.id, C);
    fleet.removeStop(boat.id, 1);
    expect([boat.docked, boat.t, boat.stops[boat.from].depotId]).toEqual([true, 0, A]);
  });

  it("its next stop's landing taken up, one stop left: tied up there, and a stop added later is sailed to, not arrived at", () => {
    const { w, a, A, B, fleet } = setup();
    const boat = fleet.launch(A)!;
    w.economy.depot(A)!.piles[CARGO.log.index] = 4;
    fleet.addStop(boat.id, B);
    fleet.serve(boat, boat.stops[0]);
    for (let i = 0; i < DOCK_SECONDS + 20; i++) fleet.tick(1);
    expect(boat.docked).toBe(false);
    w.layout.removePiece(w.economy.depot(B)!.pieceId);
    for (let i = 0; i < 30; i++) fleet.tick(1);
    expect([boat.docked, boat.stops.length]).toEqual([true, 1]);
    const near = riverRun(w).find((r) => waterAt(w.landscape, r) === waterAt(w.landscape, a) && Math.hypot(r.x - a.x, r.z - a.z) > 300 && Math.hypot(r.x - a.x, r.z - a.z) < 900)!;
    const C = landingAt(w, near);
    const before = fleet.where(boat)!;
    expect(fleet.addStop(boat.id, C)).toBeNull();
    const after = fleet.where(boat)!;
    expect(Math.round(Math.hypot(after.x - before.x, after.z - before.z))).toBe(0);
    expect(fleet.tick(1).filter((e) => e.kind === "docked")).toEqual([]);
    expect(w.economy.depot(C)!.piles[CARGO.log.index]).toBe(0);
  });
});
