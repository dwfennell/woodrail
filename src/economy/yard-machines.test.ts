import { describe, expect, it } from "vitest";
import { Sim, type CarKind } from "../sim";
import { connectorRef, createWorldConnector, KITS, Layout, type PieceTypeId } from "../track";
import { CARGO, CARGO_KINDS, CRANE_TICKS, Economy, type DepotRole } from ".";
import { CRATES, YARD_MACHINES, YARD_MACHINE_REACH } from "./yard-machines";
import { THING_RULES } from "../game/things";

/**
 * A straight line along +x: a turnback buffer, a straight (the train starts on it), `types` end to end, a straight and
 * a turnback buffer. The depot (`role`) on the piece `depotAt` of `types`; Game mode's yard machines on or off.
 */
function line(types: PieceTypeId[], depotAt: number, role: DepotRole, cars: CarKind[], machines = true) {
  const layout = new Layout();
  const c = createWorldConnector();
  layout.addPiece("buffer-turnback", { x: 0, z: 0, heading: Math.PI });
  let at = { x: 0, z: 0, heading: 0 };
  const ids: number[] = [];
  for (const type of ["straight-216", ...types, "straight-216", "straight-216"] as PieceTypeId[]) {
    const id = layout.addPiece(type, at);
    ids.push(id);
    layout.worldConnector(connectorRef(id, 1), c);
    at = { x: c.x, z: c.z, heading: c.heading };
  }
  layout.addPiece("buffer-turnback", at);
  const sim = new Sim(layout);
  const economy = new Economy(layout, sim);
  economy.yardMachines = machines;
  const depot = economy.addDepot(role, ids[1 + depotAt]);
  const placed = sim.addTrain(cars, { pieceId: ids[0], pathIndex: 0, reversed: false, s: 200 });
  if (placed.kind !== "placed") throw new Error("no room");
  const train = sim.getTrain(placed.trainId)!;
  sim.setLever(train.cars.find((x) => x.kind === "engine")!.id, 1);
  /** Ticks from the first unit moved till `done` (the train's wagons full, or emptied), at most `max`. */
  const timeTill = (done: () => boolean, max = 20_000): number => {
    let first = -1;
    for (let t = 0; t < max; t++) {
      sim.tick();
      economy.tick();
      if (first === -1 && economy.loadsMoved > 0) first = t;
      if (first !== -1 && done()) return t - first;
    }
    throw new Error("never done");
  };
  return { layout, sim, economy, depot, train, ids: ids.slice(1, 1 + types.length), timeTill };
}

const hopperFull = (e: Economy, train: { cars: readonly { id: number; kind: string }[] }) => train.cars.filter((c) => c.kind === "hopper").every((c) => e.cargoOf(c.id).count >= e.wagonCapacity);

/** Ticks to fill a train's two hoppers with coal at a mine, with `beside` laid after the mine's piece. */
function fillAtMine(beside: PieceTypeId, machines = true): number {
  const l = line(["depot-mine", beside], 0, "mine", ["engine", "hopper", "hopper"], machines);
  l.depot.piles[CARGO.coal.index] = 40;
  return l.timeTill(() => hopperFull(l.economy, l.train));
}

describe("Yard machines (Game mode: docs/superpowers/specs/2026-11-29-yard-machines.md)", () => {
  it("every Big cranes and Loading kits machine has a row, Big cranes' at 2× and Loading kits' at 1.5×", () => {
    for (const [id, rule] of Object.entries(THING_RULES)) {
      if (!rule || (rule.tech !== "big-cranes" && rule.tech !== "loading-kits")) continue;
      const m = YARD_MACHINES[id.replace("piece:", "") as PieceTypeId];
      expect(m, id).toBeDefined();
      expect(m!.factor, id).toBe(rule.tech === "big-cranes" ? 2 : 1.5);
      expect(m!.goods.length, id).toBeGreaterThan(0);
      // (Every one is a kit that splices into a line, and moves while a train stands at it.)
      const kit = KITS[id.replace("piece:", "") as keyof typeof KITS];
      expect(kit?.splices, id).toBe(true);
      expect(kit?.moves, id).toBe("stopped");
    }
    expect(Object.keys(YARD_MACHINES)).toHaveLength(10);
    expect(CRATES).toEqual(expect.arrayContaining(["furniture", "tools", "bread", "toys"]));
    expect(CRATES).not.toContain("coal");
    for (const k of CRATES) expect(CARGO_KINDS).toContain(k);
  });

  it("a coal chute next to a mine's yard loads its hoppers twice as fast; it makes no coal", () => {
    const plain = fillAtMine("straight-108");
    const chute = fillAtMine("kit-coal-chute");
    // (Each unit's move, and the crane's run along the train to its wagon, half as long.)
    expect(chute).toBeLessThan(plain * 0.62);
    expect(chute).toBeGreaterThan(plain * 0.4);
    // Throughput, not goods: the mine's pile went down by what the hoppers hold.
    const l = line(["depot-mine", "kit-coal-chute"], 0, "mine", ["engine", "hopper", "hopper"]);
    l.depot.piles[CARGO.coal.index] = 40;
    l.timeTill(() => hopperFull(l.economy, l.train));
    const aboard = l.train.cars.reduce((n, c) => n + l.economy.cargoOf(c.id).count, 0);
    expect(l.depot.piles[CARGO.coal.index] + aboard).toBeLessThanOrEqual(40 + l.economy.made[CARGO.coal.index]);
  });

  it("the machine moves (its look) while its yard's crane works a good it suits, and only then", () => {
    const standing = (beside: PieceTypeId) => {
      const l = line(["depot-mine", beside], 0, "mine", ["engine", "hopper", "hopper"]);
      l.depot.piles[CARGO.coal.index] = 40;
      let ticks = 0;
      l.timeTill(() => {
        if (l.economy.standingAt(l.ids[1])) ticks++;
        return hopperFull(l.economy, l.train);
      });
      return ticks;
    };
    expect(standing("kit-coal-chute")).toBeGreaterThan(30);
    expect(standing("kit-log-loader")).toBe(0);
  });

  it("in Sandbox (machines off), the chute speeds nothing", () => {
    expect(fillAtMine("kit-coal-chute", false)).toBe(fillAtMine("straight-108", false));
  });

  it("a machine for other goods speeds nothing there; a Loading kit's is 1.5×; they don't stack", () => {
    const plain = fillAtMine("straight-108");
    expect(fillAtMine("kit-log-loader")).toBe(plain);
    const hopper = fillAtMine("kit-drop-hopper");
    expect(hopper).toBeLessThan(plain * 0.8);
    expect(hopper).toBeGreaterThan(plain * 0.6);
    // A chute and a drop hopper: the chute's 2× counts, not 3×.
    const l = line(["depot-mine", "kit-drop-hopper", "kit-coal-chute"], 0, "mine", ["engine", "hopper", "hopper"]);
    expect(l.economy.yardBoost(l.depot.id)![CARGO.coal.index]).toBe(2);
    expect(l.economy.yardBoost(l.depot.id)![CARGO.log.index]).toBe(1);
  });

  it("joined: next to the yard or within reach of plain track; not past points, not further, not unjoined", () => {
    const at = (types: PieceTypeId[]) => {
      const l = line(types, types.indexOf("depot-mine"), "mine", ["engine", "hopper"]);
      return { l, f: l.economy.yardBoost(l.depot.id)?.[CARGO.coal.index] ?? 1 };
    };
    expect(at(["depot-mine", "kit-coal-chute"]).f).toBe(2);
    expect(at(["depot-mine", "straight-108", "kit-coal-chute"]).f).toBe(2);
    expect(YARD_MACHINE_REACH).toBe(2);
    expect(at(["depot-mine", "straight-108", "straight-108", "kit-coal-chute"]).f).toBe(1);
    // Before the yard, on the train's side, too.
    expect(at(["kit-coal-chute", "depot-mine"]).f).toBe(2);
    // The machine's card: the yard it's joined to and what it speeds there, or why nothing.
    const { l } = at(["depot-mine", "kit-coal-chute"]);
    const chute = l.ids[1];
    expect(l.economy.yardBoosts().yardsOf.get(chute)).toEqual([expect.objectContaining({ depotId: l.depot.id, goods: ["coal", "ore"] })]);
    const far = at(["depot-mine", "straight-108", "straight-108", "kit-coal-chute"]).l;
    expect(far.economy.yardBoosts().yardsOf.get(far.ids[3])).toBeUndefined();
    // A log loader at the mine: joined, but nothing there it suits.
    const logs = at(["depot-mine", "kit-log-loader"]).l;
    expect(logs.economy.yardBoosts().yardsOf.get(logs.ids[1])).toEqual([expect.objectContaining({ goods: [] })]);
  });

  it("speeds unloading too: a wagon tipper at a foundry empties hoppers of coal twice as fast", () => {
    const empty = (beside: PieceTypeId) => {
      const l = line(["depot-foundry", beside], 0, "foundry", ["engine", "hopper", "hopper"]);
      for (const c of l.train.cars) if (c.kind === "hopper") l.economy.setCargo(c.id, "coal", l.economy.wagonCapacity);
      return l.timeTill(() => l.train.cars.every((c) => l.economy.cargoOf(c.id).count === 0));
    };
    const plain = empty("straight-108");
    const tipper = empty("kit-tipping-dump");
    expect(tipper).toBeLessThan(plain * 0.62);
  });

  it("the harbour crane speeds only a harbour's or landing's crane", () => {
    const l = line(["depot-mine", "kit-harbour-crane"], 0, "mine", ["engine", "hopper"]);
    expect(l.economy.yardBoost(l.depot.id)).toBeNull();
    expect(l.economy.yardBoosts().yardsOf.get(l.ids[1])).toEqual([expect.objectContaining({ goods: [] })]);
  });

  it("is worked out once per layout change, not per tick", () => {
    const l = line(["depot-mine", "kit-coal-chute"], 0, "mine", ["engine", "hopper"]);
    const a = l.economy.yardBoosts();
    for (let i = 0; i < 30; i++) {
      l.sim.tick();
      l.economy.tick();
    }
    expect(l.economy.yardBoosts()).toBe(a);
    l.layout.removePiece(l.ids[1]);
    expect(l.economy.yardBoosts()).not.toBe(a);
    expect(l.economy.yardBoost(l.depot.id)).toBeNull();
    expect(CRANE_TICKS).toBeGreaterThan(1);
  });
});

describe("Yard machines' words (their card, the depot's card)", () => {
  it("say the yard and goods sped, or why none", async () => {
    const { machineNote, depotMachineLines } = await import("../game/yard-machine-words");
    const words = (types: PieceTypeId[], role: DepotRole = "mine") => {
      const l = line(types, types.findIndex((t) => t.startsWith("depot-")), role, ["engine", "hopper"]);
      const w = { economy: l.economy, layout: l.layout, landscape: { towns: [] } } as never;
      return { note: (i: number) => machineNote(w, l.ids[i]), lines: depotMachineLines(w, l.depot.id) };
    };
    const chute = words(["depot-mine", "kit-coal-chute"]);
    expect(chute.note(1)).toBe("Coal and ore 2× as fast at Mine");
    expect(chute.lines).toEqual(["Coal chute: coal and ore 2× as fast"]);
    expect(chute.note(0)).toBeNull();
    const far = words(["depot-mine", "straight-216", "straight-216", "kit-coal-chute"]);
    expect(far.note(3)).toBe("Not joined to a yard: lay it next to one for coal and ore 2×");
    expect(far.lines).toEqual([]);
    expect(words(["depot-mine", "kit-log-loader"]).note(1)).toBe("Nothing at Mine it suits: it speeds logs");
    expect(words(["depot-mine", "kit-harbour-crane"]).note(1)).toBe("Speeds only a harbour's or landing's crane");
    // A gantry at a sawmill: only the goods it handles there.
    expect(words(["depot-sawmill", "kit-gantry-crane"], "sawmill").note(1)).toBe("Planks 2× as fast at Sawmill");
    expect(words(["depot-sawmill", "kit-goods-shed"], "sawmill").lines).toEqual([]);
    // Every line short enough for the card's two lines (DETAIL_MAX), with a short place name.
    for (const n of [chute.note(1), far.note(3)]) expect(n!.length).toBeLessThanOrEqual(64);
  });
});
