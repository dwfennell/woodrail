import { describe, expect, it } from "vitest";
import { Sim, SIM_HZ, type CarKind, type Train } from "../sim";
import { Layout } from "../track";
import { CARGO } from "./cargo";
import { capAt, Economy, type DepotRole, type DepotState, type RouteStopDef } from "./economy";

/**
 * Stock levels (Keep stocked, spec docs/superpowers/specs/2026-11-30-stock-levels.md): a store set to keep N of a good
 * asks routed trains for it while it has fewer, as a stop that uses it would; at its level it stops asking; what's over
 * it is free for any train to carry on, to a stop that uses it or another store short of its own level.
 */

/**
 * A row of straights along +x: two to start on, then each depot's piece with a straight after it, then two more. A
 * train of the given cars stands on the first two, heading +x toward the depots. (Depots sit on plain straights: the
 * economy only needs a piece with a track.)
 */
function line(roles: DepotRole[], cars: CarKind[] = ["engine", "timber"]) {
  const layout = new Layout();
  const n = 2 + roles.length * 2 + 2;
  const ids = Array.from({ length: n }, (_, i) => layout.addPiece("straight-216", { x: i * 216, z: 0, heading: 0 }));
  const sim = new Sim(layout);
  const placed = sim.addTrain(cars, { pieceId: ids[1], pathIndex: 0, reversed: false, s: 200 });
  if (placed.kind !== "placed") throw new Error("no room");
  const economy = new Economy(layout, sim);
  const depots = roles.map((role, k) => economy.addDepot(role, ids[2 + 2 * k], role === "town" ? k : -1));
  // Nothing made while a test runs unless it says so (piles hold just what the test puts there).
  for (const d of depots) d.rate = 0;
  const train = () => sim.getTrain(sim.trainIds()[0])! as Train;
  const engine = train().cars[0].id;
  const wagons = () => train().cars.filter((c) => c.kind !== "engine").map((c) => c.id);
  const route = (stops: RouteStopDef[], next = 0) => economy.setRoute(engine, { stops, next });
  const auto = (...ds: DepotState[]): RouteStopDef[] => ds.map((d) => ({ depotId: d.id, action: "auto" }));
  /** Head for stop `k` of the route (as if it had left the ones before). */
  const at = (k: number) => (economy.routeOf(engine)!.next = k);
  const step = () => {
    sim.tick();
    economy.tick();
  };
  return { layout, sim, economy, depots, train, engine, wagons, route, auto, at, step };
}

const pile = (d: DepotState, kind: keyof typeof CARGO) => d.piles[CARGO[kind].index];

/**
 * Run a train (lever forward) for `seconds` (or until `until`), noting on each depot the fastest it went, its speed as
 * it left (its last tick there), whether it stopped, and how long it stood under the crane.
 */
function drive(w: ReturnType<typeof line>, seconds: number, until?: () => boolean) {
  w.sim.setLever(w.engine, 1);
  const fastest = new Map<number, number>();
  const leaving = new Map<number, number>();
  const stopped = new Map<number, boolean>();
  const held = new Map<number, number>();
  for (let i = 0; i < seconds * SIM_HZ && !until?.(); i++) {
    w.step();
    const t = w.train();
    for (const d of w.depots) {
      if (t.bogies.some((b) => b.pieceId === d.pieceId)) {
        fastest.set(d.id, Math.max(fastest.get(d.id) ?? 0, t.speed));
        leaving.set(d.id, t.speed);
        if (t.speed === 0) stopped.set(d.id, true);
      }
      if (w.economy.servicedCar(d.id) !== -1) held.set(d.id, (held.get(d.id) ?? 0) + 1 / SIM_HZ);
    }
  }
  return { fastest: (d: DepotState) => fastest.get(d.id) ?? 0, leaving: (d: DepotState) => leaving.get(d.id) ?? 0, stopped: (d: DepotState) => !!stopped.get(d.id), held: (d: DepotState) => held.get(d.id) ?? 0 };
}


describe("a store's stock level", () => {
  it("Forest ↔ Warehouse, keep 6 logs: it fills to 6 and stops (none set: it takes all 12)", () => {
    for (const level of [6, 0]) {
      const w = line(["forest", "warehouse"], ["engine", "timber", "timber"]);
      const [forest, store] = w.depots;
      forest.piles[CARGO.log.index] = 12;
      w.economy.setStock(store.id, "log", level);
      w.route(w.auto(forest, store));
      drive(w, 240);
      expect(pile(store, "log")).toBe(level || 12);
      expect(pile(forest, "log")).toBe(level ? 6 : 0);
      for (const car of w.wagons()) expect(w.economy.cargoOf(car).count).toBe(0);
    }
  });

  it("Forest → Warehouse → Sawmill, keep 6 logs: the warehouse fills first, then the logs ride on to the sawmill", () => {
    const w = line(["forest", "warehouse", "sawmill"], ["engine", "timber", "timber"]);
    const [forest, store, saw] = w.depots;
    forest.piles[CARGO.log.index] = 12;
    w.economy.setStock(store.id, "log", 6);
    w.route(w.auto(forest, store, saw));
    drive(w, 120, () => pile(saw, "log") >= 6);
    expect(pile(store, "log")).toBe(6);
    expect(pile(saw, "log")).toBe(6);
    // A line that brings logs in itself doesn't take back what it left for the level (no churn on one visit).
    w.at(1);
    const [car] = w.wagons();
    expect(w.economy.needsService(store, car)).toBe(false);
  });

  it("Warehouse → Sawmill: a store below its level still supplies a stop that uses the good", () => {
    const w = line(["warehouse", "sawmill"], ["engine", "timber", "timber"]);
    const [store, saw] = w.depots;
    store.piles[CARGO.log.index] = 6;
    w.economy.setStock(store.id, "log", 12);
    w.route(w.auto(store, saw));
    drive(w, 120, () => pile(saw, "log") >= 6);
    expect(pile(saw, "log")).toBe(6);
    expect(pile(store, "log")).toBe(0);
  });

  it("a hub: two producers fill it to its level, and it supplies a stop that uses the good", () => {
    const w = line(["forest", "forest", "warehouse", "sawmill"], ["engine", "timber", "timber"]);
    const [f1, f2, store, saw] = w.depots;
    f1.piles[CARGO.log.index] = 6;
    f2.piles[CARGO.log.index] = 6;
    w.economy.setStock(store.id, "log", 9);
    w.route(w.auto(f1, f2, store));
    drive(w, 240);
    expect(pile(store, "log")).toBe(9);
    expect(pile(f1, "log") + pile(f2, "log")).toBe(3);
    // The town line: Warehouse → Sawmill takes from it (below the level too).
    w.route(w.auto(store, saw));
    drive(w, 120, () => pile(saw, "log") >= 9);
    expect(pile(saw, "log")).toBe(9);
  });

  it("two stores: only the stock over one's level goes, only to one short of its own, and nothing comes back", () => {
    const w = line(["warehouse", "warehouse"], ["engine", "timber", "timber"]);
    const [a, b] = w.depots;
    a.piles[CARGO.log.index] = 10;
    w.economy.setStock(a.id, "log", 4);
    w.economy.setStock(b.id, "log", 4);
    w.route(w.auto(a, b));
    drive(w, 240);
    expect(pile(a, "log")).toBe(6);
    expect(pile(b, "log")).toBe(4);
    for (const car of w.wagons()) expect(w.economy.cargoOf(car).count).toBe(0);
    // Settled: no more loads move, however long it runs.
    const moved = w.economy.loadsMoved;
    drive(w, 240);
    expect(w.economy.loadsMoved).toBe(moved);
    expect([pile(a, "log"), pile(b, "log")]).toEqual([6, 4]);
  });

  it("two stores both at or under their levels hand nothing either way", () => {
    const w = line(["warehouse", "warehouse"], ["engine", "timber"]);
    const [a, b] = w.depots;
    a.piles[CARGO.log.index] = 4;
    b.piles[CARGO.log.index] = 2;
    w.economy.setStock(a.id, "log", 4);
    w.economy.setStock(b.id, "log", 6);
    w.route(w.auto(a, b));
    const [car] = w.wagons();
    expect(w.economy.needsService(a, car)).toBe(false);
    w.at(1);
    expect(w.economy.needsService(b, car)).toBe(false);
  });

  it("a store with no level gives to a store short of its own; never the other way", () => {
    const w = line(["warehouse", "warehouse"], ["engine", "timber", "timber"]);
    const [a, b] = w.depots;
    a.piles[CARGO.log.index] = 10;
    w.economy.setStock(b.id, "log", 6);
    w.route(w.auto(a, b));
    drive(w, 240);
    expect([pile(a, "log"), pile(b, "log")]).toEqual([4, 6]);
  });

  it("the plan says so: dropped at a store with a level on a line that brings it, given on only from one that doesn't", () => {
    const w = line(["forest", "warehouse", "sawmill"]);
    const [forest, store, saw] = w.depots;
    w.economy.setStock(store.id, "log", 6);
    const plan = w.economy.routePlan(w.auto(forest, store, saw));
    expect(plan[0].picks).toContain("log");
    expect(plan[1].drops).toContain("log");
    store.piles[CARGO.log.index] = 3;
    expect(w.economy.routePlan(w.auto(forest, store, saw))[1].picks).not.toContain("log");
    expect(w.economy.routePlan(w.auto(store, saw))[0].picks).toContain("log");
  });

  it("a producer's train not loading for a store at its level says so: the store has all it keeps stocked", () => {
    const w = line(["forest", "warehouse"], ["engine", "timber"]);
    const [forest, store] = w.depots;
    forest.piles[CARGO.log.index] = 12;
    store.piles[CARGO.log.index] = 6;
    w.economy.setStock(store.id, "log", 6);
    w.route(w.auto(forest, store));
    const not = w.economy.notLoadingAt(w.train().id);
    expect(not && { depot: not.depot.id, kind: not.kind, why: not.why, taker: not.taker?.id, room: not.takerRoom }).toEqual({ depot: forest.id, kind: "log", why: "no-room", taker: store.id, room: "stocked" });
  });

  it("setStock: stores only, up to the pile's cap, lists the good, and taking it off the list clears it", () => {
    const w = line(["warehouse", "sawmill"]);
    const [store, saw] = w.depots;
    const v = w.economy.plansVersion;
    w.economy.setStock(store.id, "bricks", 999);
    expect(store.stock[CARGO.bricks.index]).toBe(capAt(store));
    expect(store.modes[CARGO.bricks.index]).toBe("both");
    expect(w.economy.plansVersion).not.toBe(v);
    w.economy.setStock(saw.id, "log", 6);
    expect(saw.stock[CARGO.log.index]).toBe(0);
    w.economy.unlistStore(store.id, "bricks");
    expect(store.stock[CARGO.bricks.index]).toBe(0);
    // A store set to let a good out only asks for none of it.
    w.economy.setStock(store.id, "log", 6);
    w.economy.setStoreMode(store.id, "log", "out");
    expect(w.economy.stockShort(store, "log")).toBe(0);
  });
});
