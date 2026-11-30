import { describe, expect, it } from "vitest";
import { ENGINE_SPEED, Sim, SIM_HZ, type CarKind, type CarLook, type Train } from "../sim";
import { connectorRef, createWorldConnector, KITS, Layout, type PieceTypeId } from "../track";
import { ticks } from "./constants";
import { Economy } from "./economy";
import { engineStatus } from "../game/engine-status";
import { attachEngines, toppedUpLeft, topSpeed } from "../game/engines";
import { toppedUpWords, trainSummary } from "../game/train-summary";
import type { World } from "../game/world";
import { TOPPED_UP } from "./kit-stops";

const KIT = "kit-platform-furnished" as const;
const STOP = KITS[KIT].stop!;

/**
 * An oval: the platform kit and three straights along +x, a half circle of curves, four straights back, and a half
 * circle home. A train of `cars` stands on the first straight after the half circle home, heading round toward the
 * kit, and set going.
 */
function oval(cars: CarKind[]) {
  const layout = new Layout();
  const types: PieceTypeId[] = ["straight-216", KIT, "straight-216", "straight-216", ...Array<PieceTypeId>(4).fill("curve-large"), ...Array<PieceTypeId>(4).fill("straight-216"), ...Array<PieceTypeId>(4).fill("curve-large")];
  const c = createWorldConnector();
  let at = { x: 0, z: 0, heading: 0 };
  const ids: number[] = [];
  for (const type of types) {
    const id = layout.addPiece(type, at);
    ids.push(id);
    layout.worldConnector(connectorRef(id, 1), c);
    at = { x: c.x, z: c.z, heading: c.heading };
  }
  const sim = new Sim(layout);
  const economy = new Economy(layout, sim);
  // The front on the straight before the kit, its tail behind it on the curves: coming up to the platform.
  const placed = sim.addTrain(cars, { pieceId: ids[0], pathIndex: 0, reversed: false, s: 200 });
  if (placed.kind !== "placed") throw new Error("no room");
  const train = () => sim.getTrain(sim.trainIds()[0])! as Train;
  sim.setLever(train().cars.find((x) => x.kind === "engine")!.id, 1);
  const kit = ids[1];
  const step = () => {
    sim.tick();
    economy.tick();
  };
  return { layout, sim, economy, train, kit, step };
}

/** Run for `seconds`, noting each stop the train made on the kit: where its front stood, and for how many ticks. */
function run(w: ReturnType<typeof oval>, seconds: number) {
  const stops: { s: number; ticks: number; at: number }[] = [];
  let maxOnKit = 0;
  let still = 0;
  let prev = -1;
  let biggestDrop = 0;
  for (let i = 0; i < seconds * SIM_HZ; i++) {
    w.step();
    const t = w.train();
    const front = t.bogies[0];
    if (t.bogies.some((b) => b.pieceId === w.kit)) maxOnKit = Math.max(maxOnKit, t.speed);
    if (prev >= 0) biggestDrop = Math.max(biggestDrop, prev - t.speed);
    prev = t.speed;
    if (t.speed === 0 && front.pieceId === w.kit) {
      if (still === 0) stops.push({ s: front.s, ticks: 0, at: i });
      still++;
      stops[stops.length - 1].ticks = still;
    } else still = 0;
  }
  return { stops, maxOnKit, biggestDrop };
}

describe("kit stops (the furnished platform)", () => {
  it("a passenger train eases in, halts with its front at the stop point for the dwell, then goes on", () => {
    const w = oval(["engine", "passenger", "passenger"]);
    const r = run(w, 14);
    expect(r.stops.length).toBe(1);
    // Its front at the stop point, along the kit from the end it came in by.
    expect(Math.abs(r.stops[0].s - STOP.at)).toBeLessThan(1);
    // The dwell, in sim ticks (within the tick it set off again).
    expect(Math.abs(r.stops[0].ticks - ticks(STOP.seconds))).toBeLessThanOrEqual(2);
    // Eased in: no faster than the sim's own easing (2 mm/s a tick), but for the last creep to a stand.
    expect(r.biggestDrop).toBeLessThan(7);
    // And on its way again.
    expect(w.train().speed).toBeGreaterThan(0);
    expect(w.economy.kitStops.dwelling(w.train().id)).toBe(false);
  });

  it("stops once a lap: not again on the same visit, again the next time round", () => {
    const w = oval(["engine", "passenger"]);
    // The oval is about 2.6 m round: at 120 mm/s, 22 s a lap (and 4 s at the platform).
    const r = run(w, 40);
    expect(r.stops.length).toBe(2);
    for (const s of r.stops) expect(Math.abs(s.s - STOP.at)).toBeLessThan(1);
    // A lap apart: none again as it set off.
    expect((r.stops[1].at - r.stops[0].at) / SIM_HZ).toBeGreaterThan(20);
  });

  it("a goods train runs through at full speed", () => {
    const w = oval(["engine", "hopper", "hopper"]);
    const r = run(w, 14);
    expect(r.stops).toEqual([]);
    expect(r.maxOnKit).toBe(ENGINE_SPEED);
  });

  it("the dwell waits while the lever is off, and reversing the lever sends the train on", () => {
    const w = oval(["engine", "passenger"]);
    const engine = () => w.train().cars.find((c) => c.kind === "engine")!;
    let i = 0;
    while (!w.economy.kitStops.dwelling(w.train().id) && i++ < 20 * SIM_HZ) w.step();
    expect(w.economy.kitStops.dwelling(w.train().id)).toBe(true);
    expect(engineStatus(w.sim, w.economy, engine().id, () => "")).toBe("Calling at the platform");
    // Lever off: it stands, and its dwell doesn't count down.
    w.sim.setLever(engine().id, 0);
    for (let k = 0; k < ticks(STOP.seconds) + 10; k++) w.step();
    expect(w.economy.kitStops.dwelling(w.train().id)).toBe(true);
    // Reversed: it backs away, not held.
    w.sim.setLever(engine().id, engine().facing === 1 ? -1 : 1);
    for (let k = 0; k < SIM_HZ; k++) w.step();
    expect(w.train().speed).toBeGreaterThan(0);
  });
});

/**
 * A kit at the origin, heading +x, and a straight leading into its road `road` (which starts at l = 72 × road), the
 * end of the line behind it (a turnback buffer). A train of `cars` on the straight, heading for the kit.
 */
function lineInto(kit: PieceTypeId, road: number, cars: CarKind[], looks?: (n: number) => CarLook) {
  const layout = new Layout();
  const kitId = layout.addPiece(kit, { x: 0, z: 0, heading: 0 });
  const l = 72 * road;
  const lead = layout.addPiece("straight-216", { x: -216, z: l, heading: 0 });
  layout.addPiece("buffer-turnback", { x: -216, z: l, heading: Math.PI });
  const sim = new Sim(layout);
  const economy = new Economy(layout, sim);
  const placed = sim.addTrain(cars, { pieceId: lead, pathIndex: 0, reversed: false, s: 200 });
  if (placed.kind !== "placed") throw new Error("no room");
  const train = () => sim.getTrain(sim.trainIds()[0])! as Train;
  if (looks) train().cars.forEach((c, i) => sim.setLook(c.id, looks(i)));
  sim.setLever(train().cars.find((x) => x.kind === "engine")!.id, 1);
  const step = () => {
    sim.tick();
    economy.tick();
  };
  return { layout, sim, economy, train, kit: kitId, lead, step };
}

describe("kit stops on kits of several roads", () => {
  it("the two-platform station stops a passenger train on whichever road it's on", () => {
    for (const road of [0, 1]) {
      const w = lineInto("kit-two-platform-station", road, ["engine", "passenger"]);
      let halted: { path: number; s: number } | null = null;
      for (let i = 0; i < 6 * SIM_HZ && !halted; i++) {
        w.step();
        const t = w.train();
        if (w.economy.kitStops.dwelling(t.id)) halted = { path: t.bogies[0].pathIndex, s: t.bogies[0].s };
      }
      expect(halted, `road ${road}`).not.toBeNull();
      expect(halted!.path).toBe(road);
      expect(Math.abs(halted!.s - KITS["kit-two-platform-station"].stop!.at)).toBeLessThan(1);
      expect(w.economy.standingAt(w.kit)).toBe(true);
    }
  });

  it("a terminus road stops a train short of its buffer, which then turns back there and runs out without stopping again", () => {
    const w = lineInto("kit-grand-terminus", 1, ["engine", "passenger"]);
    const stop = KITS["kit-grand-terminus"].stop!;
    const halts: { s: number; path: number; reversed: boolean }[] = [];
    let wasDwelling = false;
    let turned = false;
    let outAgain = false;
    for (let i = 0; i < 30 * SIM_HZ && !outAgain; i++) {
      w.step();
      const t = w.train();
      const dwelling = w.economy.kitStops.dwelling(t.id);
      if (dwelling && !wasDwelling) halts.push({ s: t.bogies[0].s, path: t.bogies[0].pathIndex, reversed: t.bogies[0].reversed });
      wasDwelling = dwelling;
      if (t.bogies[0].pieceId === w.kit && t.bogies[0].reversed) turned = true;
      if (turned && t.bogies.every((b) => b.pieceId !== w.kit)) outAgain = true;
    }
    // One stop, on the middle road, its front at the stop point (short of the road's end at 216).
    expect(halts.length).toBe(1);
    expect(halts[0].path).toBe(1);
    expect(halts[0].reversed).toBe(false);
    expect(Math.abs(halts[0].s - stop.at)).toBeLessThan(1);
    // Then on to the buffer, turned round, and out of the terminus again without a second stop.
    expect(turned).toBe(true);
    expect(outAgain).toBe(true);
  });

  it("a goods train runs into the terminus without stopping, and turns back at the buffer", () => {
    const w = lineInto("kit-grand-terminus", 2, ["engine", "hopper"]);
    let dwelt = false;
    let turned = false;
    for (let i = 0; i < 12 * SIM_HZ; i++) {
      w.step();
      const t = w.train();
      if (w.economy.kitStops.dwelling(t.id)) dwelt = true;
      if (t.bogies[0].pieceId === w.kit && t.bogies[0].reversed) turned = true;
    }
    expect(dwelt).toBe(false);
    expect(turned).toBe(true);
  });
});

/**
 * A straight line along +x: a turnback buffer, a straight (the train starts on it), then `types` end to end, then a
 * straight and a turnback buffer. Its engine set going toward them.
 */
function line(types: PieceTypeId[], cars: CarKind[], look: CarLook = "classic") {
  const layout = new Layout();
  const c = createWorldConnector();
  layout.addPiece("buffer-turnback", { x: 0, z: 0, heading: Math.PI });
  let at = { x: 0, z: 0, heading: 0 };
  const ids: number[] = [];
  for (const type of ["straight-216", ...types, "straight-216"] as PieceTypeId[]) {
    const id = layout.addPiece(type, at);
    ids.push(id);
    layout.worldConnector(connectorRef(id, 1), c);
    at = { x: c.x, z: c.z, heading: c.heading };
  }
  layout.addPiece("buffer-turnback", at);
  const sim = new Sim(layout);
  const economy = new Economy(layout, sim);
  const placed = sim.addTrain(cars, { pieceId: ids[0], pathIndex: 0, reversed: false, s: 200 });
  if (placed.kind !== "placed") throw new Error("no room");
  const train = () => sim.getTrain(sim.trainIds()[0])! as Train;
  for (const car of train().cars) if (car.kind === "engine") sim.setLook(car.id, look);
  sim.setLever(train().cars.find((x) => x.kind === "engine")!.id, 1);
  const step = () => {
    sim.tick();
    economy.tick();
  };
  /** Run until the train's front has passed the piece at `index` of `types` (or `seconds` are up): the kits it halted at. */
  const runPast = (index: number, seconds = 20, each?: () => void) => {
    const halted: number[] = [];
    const target = ids[index + 1];
    for (let i = 0; i < seconds * SIM_HZ; i++) {
      step();
      each?.();
      const at = economy.kitStops.dwellingAt(train().id);
      if (at !== -1 && !halted.includes(at)) halted.push(at);
      if (train().bogies.every((b) => b.pieceId !== target) && ids.indexOf(train().bogies.at(-1)!.pieceId) > index + 1) break;
    }
    return halted;
  };
  return { layout, sim, economy, train, ids: ids.slice(1, -1), step, runPast };
}

describe("engine services (water, coal, fuel)", () => {
  it("a steam engine stops for 3 s at a water tower, the spout working while it stands there", () => {
    const w = line(["kit-water-tower"], ["engine", "hopper"]);
    let dwelt = 0;
    let standing = 0;
    const halted = w.runPast(0, 20, () => {
      if (w.economy.kitStops.dwelling(w.train().id)) dwelt++;
      if (w.economy.standingAt(w.ids[0])) standing++;
    });
    expect(halted).toEqual([w.ids[0]]);
    expect(Math.abs(dwelt - ticks(3))).toBeLessThanOrEqual(2);
    expect(standing).toBe(dwelt);
  });

  it("a diesel runs through a water tower and coal stage, but stops at the fuel station", () => {
    const w = line(["kit-water-tower", "kit-coal-stage", "kit-fuel-station"], ["engine"], "diesel");
    expect(w.runPast(2, 30)).toEqual([w.ids[2]]);
  });

  it("a steam engine runs through the fuel station: it's for diesels (tech-tree R3)", () => {
    const w = line(["kit-water-tower", "straight-216", "kit-fuel-station"], ["engine", "hopper"]);
    expect(w.runPast(2, 30)).toEqual([w.ids[0]]);
  });

  it("an engine that took a service in the last minute runs through the next; after a minute it stops again", () => {
    const w = line(["kit-water-tower", "straight-216", "kit-coal-stage"], ["engine", "passenger"]);
    // Water, then straight on through the coal stage (served under a minute ago).
    expect(w.runPast(2, 30)).toEqual([w.ids[0]]);
    const engine = w.train().cars.find((c) => c.kind === "engine")!.id;
    expect(w.economy.kitStops.servedAt(engine)).toBeDefined();

    // Again, but with more than a minute gone by between them: it stops at both.
    const v = line(["kit-water-tower", "straight-216", "kit-coal-stage"], ["engine", "passenger"]);
    let skipped = false;
    const halted = v.runPast(2, 30, () => {
      // Once it's off the water tower, a minute and a bit of game time passes.
      if (!skipped && v.economy.kitStops.servedAt(v.train().cars[0].id) !== undefined && v.train().bogies.every((b) => b.pieceId !== v.ids[0])) {
        v.sim.ticks += ticks(61);
        skipped = true;
      }
    });
    expect(halted).toEqual([v.ids[0], v.ids[2]]);
  });
});

describe("topped up at an engine service (feature audit 2026-11-29)", () => {
  /** The line, with Game mode's engines on its sim (`attachEngines`), as main.ts puts them on a Game-mode world. */
  const gameLine = (...a: Parameters<typeof line>) => {
    const w = line(...a);
    const world = { layout: w.layout, sim: w.sim, economy: w.economy } as unknown as World;
    attachEngines(world);
    return { ...w, world };
  };

  it("water tops a steam engine up: it runs 1.1× for 2 minutes, then at its own speed again", () => {
    const w = gameLine(["kit-water-tower", ...Array<PieceTypeId>(6).fill("straight-216")], ["engine", "hopper"]);
    const engine = w.train().cars[0].id;
    expect(topSpeed(w.world, w.train())).toBe(ENGINE_SPEED);
    let fastest = 0;
    expect(w.runPast(6, 40, () => (fastest = Math.max(fastest, w.train().speed)))).toEqual([w.ids[0]]);
    // The payoff: on the sim, past the tower, it really goes faster than an engine can untopped.
    expect(fastest).toBeGreaterThan(ENGINE_SPEED * 1.05);
    expect(fastest).toBeLessThanOrEqual(ENGINE_SPEED * TOPPED_UP.bonus + 1e-6);
    expect(topSpeed(w.world, w.train())).toBeCloseTo(ENGINE_SPEED * TOPPED_UP.bonus);
    const left = w.economy.kitStops.toppedUpFor(engine);
    expect(left).toBeGreaterThan(TOPPED_UP.seconds - 40);
    expect(toppedUpLeft(w.world, w.train().cars)).toBe(left);
    // Two minutes on: back to its own speed, and the card no longer says it.
    w.sim.ticks += ticks(TOPPED_UP.seconds);
    expect(w.economy.kitStops.toppedUpFor(engine)).toBe(0);
    expect(topSpeed(w.world, w.train())).toBe(ENGINE_SPEED);
    expect(toppedUpLeft(w.world, w.train().cars)).toBe(0);
  });

  it("fuel tops a diesel up; a steam engine at the fuel station, and a diesel at water, aren't", () => {
    const d = gameLine(["kit-fuel-station", "straight-216"], ["engine"], "diesel");
    d.runPast(1, 30);
    expect(topSpeed(d.world, d.train())).toBeCloseTo(ENGINE_SPEED * 1.2 * TOPPED_UP.bonus);
    const s = gameLine(["kit-fuel-station", "straight-216"], ["engine", "hopper"]);
    s.runPast(1, 30);
    expect(s.economy.kitStops.toppedUpFor(s.train().cars[0].id)).toBe(0);
    const dw = gameLine(["kit-water-tower", "straight-216"], ["engine"], "diesel");
    dw.runPast(1, 30);
    expect(dw.economy.kitStops.toppedUpFor(dw.train().cars[0].id)).toBe(0);
    expect(topSpeed(dw.world, dw.train())).toBeCloseTo(ENGINE_SPEED * 1.2);
  });

  it("double-headed, only the engine the service is for is topped up; the card says it only when the train goes faster", () => {
    // A steam engine and a diesel: water tops the steam one up (1.1×), still under the diesel's 1.2×: the train is
    // faster (the steam one held it back), and the card says so.
    const w = gameLine(["kit-water-tower", "straight-216"], ["engine", "engine", "hopper"]);
    const [steam, diesel] = w.train().cars.filter((c) => c.kind === "engine");
    w.sim.setLook(diesel.id, "diesel");
    w.runPast(1, 30);
    expect(w.economy.kitStops.toppedUpFor(steam.id)).toBeGreaterThan(0);
    expect(w.economy.kitStops.toppedUpFor(diesel.id)).toBe(0);
    expect(topSpeed(w.world, w.train())).toBeCloseTo(ENGINE_SPEED * TOPPED_UP.bonus);
    expect(toppedUpLeft(w.world, w.train().cars)).toBeGreaterThan(0);
    // An express (1.5×) with a goods engine (0.8×) topped up: the goods one sets the pace, 0.88×; the express, not
    // topped, isn't the slowest, so the card says it too. A fast one topped up beside a slow one untopped: not said.
    const x = gameLine(["kit-water-tower", "straight-216"], ["engine", "engine", "hopper"]);
    const [a, b] = x.train().cars.filter((c) => c.kind === "engine");
    x.sim.setLook(a.id, "express");
    x.sim.setLook(b.id, "diesel");
    x.runPast(1, 30);
    expect(x.economy.kitStops.toppedUpFor(a.id)).toBeGreaterThan(0);
    expect(topSpeed(x.world, x.train())).toBeCloseTo(ENGINE_SPEED * 1.2);
    expect(toppedUpLeft(x.world, x.train().cars)).toBe(0);
  });

  it("the engine card's words: the boost and its minutes left, rounded up", () => {
    expect(toppedUpWords(119)).toBe("topped up 1.1× (2 min)");
    expect(toppedUpWords(30)).toBe("topped up 1.1× (1 min)");
    const cars = [{ kind: "engine" as const }, { kind: "wagon" as const, cargo: null, count: 0 }];
    expect(trainSummary(cars, 1, "", "", 90).about).toBe("1 car · steady · topped up 1.1× (2 min)");
    expect(trainSummary(cars, 1, "", "", 0).about).toBe("1 car · steady");
  });
});

/**
 * Every kit with a stop, on an oval of straights, driven round it both ways: a train coming in by the kit's far end
 * (connector 1: its cursor reversed on the kit) stops there just as one coming in by its first end does.
 */
function ovalWith(kit: PieceTypeId, cars: CarKind[], backward: boolean) {
  const layout = new Layout();
  const types: PieceTypeId[] = ["straight-216", "straight-216", kit, "straight-216", "straight-216", ...Array<PieceTypeId>(4).fill("curve-large"), ...Array<PieceTypeId>(5).fill("straight-216"), ...Array<PieceTypeId>(4).fill("curve-large")];
  const c = createWorldConnector();
  let at = { x: 0, z: 0, heading: 0 };
  const ids: number[] = [];
  for (const type of types) {
    const id = layout.addPiece(type, at);
    ids.push(id);
    layout.worldConnector(connectorRef(id, 1), c);
    at = { x: c.x, z: c.z, heading: c.heading };
  }
  const sim = new Sim(layout);
  const economy = new Economy(layout, sim);
  // Forward: the front on the straight before the kit. Backward: on the one after it, heading back toward it.
  const placed = backward
    ? sim.addTrain(cars, { pieceId: ids[3], pathIndex: 0, reversed: true, s: 200 })
    : sim.addTrain(cars, { pieceId: ids[1], pathIndex: 0, reversed: false, s: 200 });
  if (placed.kind !== "placed") throw new Error("no room");
  const train = () => sim.getTrain(sim.trainIds()[0])! as Train;
  sim.setLever(train().cars.find((x) => x.kind === "engine")!.id, 1);
  return { layout, sim, economy, train, kit: ids[2], step: () => (sim.tick(), economy.tick()) };
}

describe("kit stops work both ways through a kit", () => {
  // Kits a train runs through (not the buffer-ended roads of a terminus or shed: those are entered one way only).
  const through = (Object.keys(KITS) as PieceTypeId[]).filter((t) => {
    const k = KITS[t as keyof typeof KITS];
    return k.stop && k.track.paths.every((p) => p.to !== null);
  });
  it("there are stop kits to check", () => expect(through.length).toBeGreaterThan(3));
  for (const type of through) {
    const who = KITS[type as keyof typeof KITS].stop!.who;
    const cars: CarKind[] = who === "passengers" ? ["engine", "passenger"] : ["engine", "hopper"];
    for (const backward of [false, true]) {
      it(`${type}: a ${who === "passengers" ? "passenger" : who === "diesel" ? "diesel" : "steam"} train coming in ${backward ? "by its far end" : "by its first end"} stops`, () => {
        const w = ovalWith(type, cars, backward);
        if (who === "diesel") w.sim.setLook(w.train().cars.find((x) => x.kind === "engine")!.id, "diesel");
        let halted = false;
        let haltedS = -1;
        for (let i = 0; i < 6 * SIM_HZ && !halted; i++) {
          w.step();
          const t = w.train();
          if (t.speed === 0 && t.bogies[0].pieceId === w.kit && w.economy.kitStops.dwelling(t.id)) {
            halted = true;
            haltedS = t.bogies[0].s;
          }
        }
        expect(halted).toBe(true);
        // Its front stands at the stop point, counted from the end it came in by.
        expect(Math.abs(haltedS - KITS[type as keyof typeof KITS].stop!.at)).toBeLessThan(1);
      });
    }
  }
});
