/**
 * Routing cases for hubs (spec docs/superpowers/specs/2026-11-30-stock-levels.md): stores with stock levels on a ring
 * a player lays, run by the game's own sim, sections and economy (no shortcut but the piles put there to start, and
 * nothing made or used while it runs). Judged on what the levels are for: the hub fills to its level from the producers
 * and stops asking, the stops that use the good are supplied from it, every train keeps running (no stall said, no
 * train standing for good), and nothing is shuttled between stores once it settles (no crane moves at all in the last
 * stretch, however long it runs).
 */
import { describe, expect, it } from "vitest";
import { connectorRef, Layout, type PieceTypeId } from "../../track";
import { Sim, SIM_HZ } from "../../sim";
import { chain } from "../../economy/loop-fixtures";
import { CARGO, Economy, type CargoKind, type DepotRole, type DepotState } from "../../economy";

const S: PieceTypeId = "straight-216";
const C: PieceTypeId = "curve-large";
const STOP: PieceTypeId = "depot-forest";

/**
 * An oval: two sides of six pieces, each a stop (its depot's role) or a straight, joined by half circles; a pair of
 * signals at the joint after each side's last straight and in its middle (four blocks), so trains the same way round
 * keep apart. Trains of the given lines (stops by side index: "t0".."t5", "b0".."b5"), each put down on its own
 * straight, all running the same way round.
 */
function hubRing(top: (DepotRole | null)[], bottom: (DepotRole | null)[], lines: string[][]) {
  const layout = new Layout();
  const types = [...top.map((r) => (r ? STOP : S)), C, C, C, C, ...bottom.map((r) => (r ? STOP : S)), C, C, C, C];
  const ids = chain(layout, types);
  if (layout.joinedConnector(connectorRef(ids[0], 0)) === -1) throw new Error("the ring doesn't close");
  const sim = new Sim(layout);
  const economy = new Economy(layout, sim);
  const at = new Map<string, DepotState>();
  const slots: { key: string; role: DepotRole | null; piece: number }[] = [
    ...top.map((role, k) => ({ key: `t${k}`, role, piece: ids[k] })),
    ...bottom.map((role, k) => ({ key: `b${k}`, role, piece: ids[top.length + 4 + k] })),
  ];
  for (const s of slots) {
    if (!s.role) continue;
    const d = economy.addDepot(s.role, s.piece, s.role === "town" ? at.size : -1);
    // (Nothing made or used while it runs: the piles hold what the case puts there.)
    d.rate = 0;
    at.set(s.key, d);
  }
  // Signals: a pair at a joint between two plain pieces in each side's middle and at its end (four blocks).
  const plain = slots.filter((s) => !s.role).map((s) => s.piece);
  for (const p of [plain[0], plain[Math.floor(plain.length / 4)], plain[Math.floor(plain.length / 2)], plain[Math.floor((3 * plain.length) / 4)]]) {
    const ref = connectorRef(p, 1);
    layout.addSignal(ref);
    const other = layout.joinedConnector(ref);
    if (other !== -1) layout.addSignal(other);
  }
  // Each line's train, put down on a straight of its own, spread round.
  const engines: number[] = [];
  lines.forEach((stops, k) => {
    const piece = plain[Math.floor(((k + 0.5) * plain.length) / lines.length)];
    const placed = sim.addTrain(["engine", "timber", "timber"], { pieceId: piece, pathIndex: 0, reversed: false, s: 100 });
    if (placed.kind !== "placed") throw new Error(`no room for line ${k}`);
    const engine = sim.getTrain(placed.trainId)!.cars[0].id;
    economy.setRoute(engine, { stops: stops.map((key) => ({ depotId: at.get(key)!.id, action: "auto" })), next: 0 });
    sim.setLever(engine, 1);
    engines.push(engine);
  });
  const step = () => {
    sim.tick();
    economy.tick();
  };
  return { layout, sim, economy, at, engines, step };
}

type W = ReturnType<typeof hubRing>;
const pile = (d: DepotState, kind: CargoKind) => d.piles[CARGO[kind].index];

/**
 * Run `seconds`; per train, the stops it came to (its route's `next` moving on) and the longest it stood still; and
 * whether a stall was said (a train held with a card, or its line said to be full).
 */
function run(w: W, seconds: number, each?: () => void) {
  const came = w.engines.map(() => 0);
  const still = w.engines.map(() => 0);
  const longest = w.engines.map(() => 0);
  const next = w.engines.map((e) => w.economy.routeOf(e)!.next);
  for (let i = 0; i < seconds * SIM_HZ; i++) {
    w.step();
    each?.();
    w.engines.forEach((e, k) => {
      const n = w.economy.routeOf(e)!.next;
      if (n !== next[k]) came[k]++;
      next[k] = n;
      const t = w.sim.findCar(e)!.train;
      still[k] = t.speed === 0 ? still[k] + 1 : 0;
      longest[k] = Math.max(longest[k], still[k] / SIM_HZ);
    });
  }
  return { came, longest };
}

describe("routing cases: hubs with stock levels", () => {
  it("a hub fed by two producers, keeping 8 logs, supplies two sawmills; it fills to its level and stops asking", () => {
    // Top: Forest 1, Forest 2 (the producers' line). Bottom: the hub, Sawmill 1, Sawmill 2 (the towns' line).
    const w = hubRing(["forest", null, "forest", null, null, null], ["warehouse", null, null, "sawmill", null, "sawmill"], [
      ["t0", "t2", "b0"],
      ["b0", "b3", "b5"],
    ]);
    const [f1, f2, hub, s1, s2] = ["t0", "t2", "b0", "b3", "b5"].map((k) => w.at.get(k)!);
    f1.piles[CARGO.log.index] = 12;
    f2.piles[CARGO.log.index] = 12;
    // (The sawmills have room for 12 between them: the hub keeps 8 of the rest, and 4 are left at the forests.)
    s1.piles[CARGO.log.index] = 6;
    s2.piles[CARGO.log.index] = 6;
    w.economy.setStock(hub.id, "log", 8);
    let most = 0;
    let fed = false;
    const first = run(w, 600, () => {
      most = Math.max(most, pile(hub, "log"));
      fed ||= pile(s1, "log") > 0 && pile(s2, "log") > 0;
    });
    // Both sawmills supplied from the hub (the only way logs reach them), both producers drawn on.
    expect(fed).toBe(true);
    expect(pile(f1, "log")).toBeLessThan(12);
    expect(pile(f2, "log")).toBeLessThan(12);
    // Every log is somewhere: the forests, the hub, the sawmills, or a wagon.
    const aboard = [...w.sim.trains()].flatMap((t) => t.cars).reduce((n, c) => n + w.economy.cargoOf(c.id).count, 0);
    expect(pile(f1, "log") + pile(f2, "log") + pile(hub, "log") + pile(s1, "log") + pile(s2, "log") + aboard).toBe(36);
    // The hub filled to its level at most (and a wagon's leftovers: a train back from full sawmills leaves them).
    expect(most).toBeGreaterThanOrEqual(8);
    expect(most).toBeLessThanOrEqual(8 + 2 * w.economy.wagonCapacity);
    // Both trains kept running: each came to its stops, none stood for good.
    for (const n of first.came) expect(n).toBeGreaterThan(6);
    // The sawmills full, the hub at its level, the rest left at the forests: the producers' line stops at the level.
    expect([pile(s1, "log"), pile(s2, "log"), pile(hub, "log"), pile(f1, "log") + pile(f2, "log"), aboard]).toEqual([12, 12, 8, 4, 0]);
    // Settled: no crane moves at all over the next five minutes (nothing handed back and forth).
    const moved = w.economy.loadsMoved;
    run(w, 300);
    expect(w.economy.loadsMoved).toBe(moved);
    expect(pile(hub, "log")).toBeLessThanOrEqual(8 + 2 * w.economy.wagonCapacity);
  }, 60_000);

  it("the same hub with nothing used downstream fills to exactly its level, the rest left at the producers", () => {
    const w = hubRing(["forest", null, "forest", null, null, null], ["warehouse", null, null, null, null, null], [["t0", "t2", "b0"]]);
    const [f1, f2, hub] = ["t0", "t2", "b0"].map((k) => w.at.get(k)!);
    f1.piles[CARGO.log.index] = 12;
    f2.piles[CARGO.log.index] = 12;
    w.economy.setStock(hub.id, "log", 10);
    run(w, 600);
    expect(pile(hub, "log")).toBe(10);
    expect(pile(f1, "log") + pile(f2, "log")).toBe(14);
    const moved = w.economy.loadsMoved;
    const r = run(w, 300);
    expect(w.economy.loadsMoved).toBe(moved);
    // (It still runs its line: nothing to do, it runs through.)
    expect(r.came[0]).toBeGreaterThan(2);
  }, 60_000);

  it("two hubs on one line, each keeping 6: only the first's extra goes to the second, and nothing comes back", () => {
    const w = hubRing(["warehouse", null, null, null, null, null], ["warehouse", null, null, null, null, null], [
      ["t0", "b0"],
      ["b0", "t0"],
    ]);
    const [a, b] = ["t0", "b0"].map((k) => w.at.get(k)!);
    a.piles[CARGO.log.index] = 10;
    w.economy.setStock(a.id, "log", 6);
    w.economy.setStock(b.id, "log", 6);
    const r = run(w, 600);
    expect([pile(a, "log"), pile(b, "log")]).toEqual([6, 4]);
    for (const n of r.came) expect(n).toBeGreaterThan(4);
    const moved = w.economy.loadsMoved;
    run(w, 600);
    expect(w.economy.loadsMoved).toBe(moved);
    expect([pile(a, "log"), pile(b, "log")]).toEqual([6, 4]);
  }, 60_000);

  it("a plain warehouse fed by a producer, a hub keeping 4 fed from it, a sawmill fed from the hub: one way only", () => {
    // Forest → Warehouse (no level: it takes all); Warehouse → Hub (keeps 4: the warehouse's stock is all extra);
    // Hub → Sawmill (a hub below its level still supplies a stop that uses the good).
    const w = hubRing(["forest", null, "warehouse", null, null, null], ["warehouse", null, null, "sawmill", null, null], [
      ["t0", "t2"],
      ["t2", "b0"],
      ["b0", "b3"],
    ]);
    const [forest, a, b, saw] = ["t0", "t2", "b0", "b3"].map((k) => w.at.get(k)!);
    forest.piles[CARGO.log.index] = 12;
    w.economy.setStock(b.id, "log", 4);
    // Once the forest is empty, the plain warehouse only ever goes down: nothing is brought back to it.
    let low = Infinity;
    let rose = false;
    const r = run(w, 900, () => {
      // (The forest's train still bringing its last logs: A goes up with them.)
      if (pile(forest, "log") > 0 || w.sim.findCar(w.engines[0])!.train.cars.some((c) => w.economy.cargoOf(c.id).count > 0)) return;
      rose ||= pile(a, "log") > low;
      low = Math.min(low, pile(a, "log"));
    });
    expect(rose).toBe(false);
    for (const n of r.came) expect(n).toBeGreaterThan(2);
    expect([pile(forest, "log"), pile(a, "log"), pile(b, "log"), pile(saw, "log")]).toEqual([0, 0, 0, 12]);
    const moved = w.economy.loadsMoved;
    run(w, 600);
    expect(w.economy.loadsMoved).toBe(moved);
  }, 60_000);

  it("two hubs with levels, a producer feeding the first: the first keeps its level, and the second gets only its extra", () => {
    // Forest → Hub A (keeps 6); Hub A → Hub B (keeps 4). A is at its level, never over it: B gets none, and the rest
    // stays at the forest (a level is what a store asks for, not a pipe on to the next).
    const w = hubRing(["forest", null, "warehouse", null, null, null], ["warehouse", null, null, null, null, null], [
      ["t0", "t2"],
      ["t2", "b0"],
    ]);
    const [forest, a, b] = ["t0", "t2", "b0"].map((k) => w.at.get(k)!);
    forest.piles[CARGO.log.index] = 12;
    w.economy.setStock(a.id, "log", 6);
    w.economy.setStock(b.id, "log", 4);
    run(w, 600);
    expect([pile(forest, "log"), pile(a, "log"), pile(b, "log")]).toEqual([6, 6, 0]);
    // Raise A's stock over its level (as a train from elsewhere might): just the extra goes on to B.
    a.piles[CARGO.log.index] = 9;
    run(w, 600);
    expect([pile(a, "log"), pile(b, "log")]).toEqual([6, 3]);
    const moved = w.economy.loadsMoved;
    run(w, 600);
    expect(w.economy.loadsMoved).toBe(moved);
  }, 60_000);
});
