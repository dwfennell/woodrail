import { describe, expect, it } from "vitest";
import { CARGO, Economy } from "../economy";
import { Sim, SIM_DT, type CarKind } from "../sim";
import { chain as loopChain } from "../economy/loop-fixtures";
import { joinLine, startLine } from "./lines";
import { appendPiece, connectorRef, Layout, type PieceTypeId } from "../track";
import { oval } from "../routing/scenarios";
import { signal } from "../routing/harness";
import { blockerName, lineTrain, engineStatus, engineView, fullLineToast, headOnTip, trainState, trainsForReport, type Blocker } from "./engine-status";

function chain(types: PieceTypeId[]): { layout: Layout; ids: number[] };
function chain(types: PieceTypeId[], layout: Layout): number[];
function chain(types: PieceTypeId[], into?: Layout): { layout: Layout; ids: number[] } | number[] {
  const layout = into ?? new Layout();
  const ids = [layout.addPiece(types[0], { x: 0, z: 0, heading: 0 }, 0, false)];
  for (let i = 1; i < types.length; i++) ids.push(appendPiece(layout, types[i], false, connectorRef(ids[i - 1], 1)));
  return into ? ids : { layout, ids };
}

const run = (sim: Sim, seconds: number) => {
  for (let i = Math.round(seconds / SIM_DT); i > 0; i--) sim.tick();
};

describe("the engine card's status line", () => {
  it("at a red signal, says why: the train in the block ahead", () => {
    // ══ ══ signal ══ ══ ⊏, a train left standing beyond the signal: the one coming stops at its red.
    const { layout, ids } = chain(["straight-216", "straight-216", "signal", "straight-216", "straight-216", "buffer"]);
    const sim = new Sim(layout);
    const economy = new Economy(layout, sim);
    const put = (pieceId: number) => {
      const r = sim.addTrain(["engine"], { pieceId, pathIndex: 0, reversed: false, s: 60 });
      if (r.kind !== "placed") throw new Error();
      return sim.getTrain(r.trainId)!.cars[0].id;
    };
    put(ids[4]);
    const engine = put(ids[0]);
    sim.setLever(engine, 1);
    run(sim, 6);
    expect(engineStatus(sim, economy, engine, () => "Oakhollow")).toBe("Waiting at a red signal: a parked train is in the block ahead");
  });

  it("a train at the front of a waiting point, its move granted, isn't held at red for one behind it (a user's map)", async () => {
    // (A user's map, 2026-11-16, src/play/bugmaps/reports/: "why is Dandelion waiting at a red signal? I don't see what
    // that should be red." Dandelion (engine 88, Blue line 2) stood at the plain signal out of the sawmill's waiting
    // point, its move on granted, its block empty; engine 44 had followed it into the waiting point and waited on it.
    // Sections kept the signal's gate for 44, and a plain signal gated shows red to all: both stood for good.)
    const { readFileSync } = (await import(/* @vite-ignore */ "node:" + "fs")) as { readFileSync(path: URL, enc: "utf8"): string };
    const { loadBugMap } = await import("../play/bugmap");
    const { world } = await loadBugMap(readFileSync(new URL("../play/bugmaps/reports/2026-11-16-dandelion-red-signal.txt", import.meta.url), "utf8"));
    const { sim, economy } = world;
    const dandelion = 88;
    const said = new Set<string>();
    let left = -1;
    for (let k = 0; k < 30 * 120 && left < 0; k++) {
      sim.tick();
      economy.tick();
      const t = sim.findCar(dandelion)!.train;
      // (From its first look on: the tick it's loaded, before sections have looked at it, it has no leave past yet and
      // the signal is red for it (routing redesign §4.4), for that tick.)
      if (k % 60 === 0 && k > 0) said.add(engineStatus(sim, economy, dandelion, () => "?"));
      if (!t.bogies.some((b) => b.pieceId === 13 || b.pieceId === 299)) left = k / 120;
    }
    expect(left).toBeGreaterThanOrEqual(0);
    expect(left).toBeLessThan(10);
    expect([...said].filter((x) => x.startsWith("Waiting at a red signal"))).toEqual([]);
  }, 60_000);

  it("says what the train's doing: stopped, running, at a red signal, turning back at the end of the line", () => {
    const { layout, ids } = chain(["straight-216", "straight-216", "signal", "straight-216", "straight-216", "buffer"]);
    const sim = new Sim(layout);
    const economy = new Economy(layout, sim);
    const status = (car: number) => engineStatus(sim, economy, car, () => "Oakhollow");
    const r = sim.addTrain(["engine"], { pieceId: ids[0], pathIndex: 0, reversed: false, s: 120 });
    if (r.kind !== "placed") throw new Error();
    const engine = sim.getTrain(r.trainId)!.cars[0].id;
    expect(status(engine)).toBe("Stopped");
    sim.setLever(engine, 1);
    run(sim, 0.5);
    expect(status(engine)).toBe("Running");
    // Held at red: it waits at the signal.
    sim.toggleSwitch(ids[2]);
    run(sim, 5);
    expect(status(engine)).toBe("Waiting at a red signal");
    // Let go: it runs on to the buffer and turns back there.
    sim.toggleSwitch(ids[2]);
    let turning = false;
    for (let k = 0; k < 120 * 8 && !turning; k++) {
      sim.tick();
      const t = sim.findCar(engine)?.train;
      if (t && t.turnback >= 0) turning = status(engine) === "Turning back at the end of the line";
    }
    expect(turning).toBe(true);
  });

  it("names the next stop of the train's route", () => {
    const { layout, ids } = chain(["straight-216", "straight-216", "straight-216"]);
    const sim = new Sim(layout);
    const economy = new Economy(layout, sim);
    const r = sim.addTrain(["engine"], { pieceId: ids[1], pathIndex: 0, reversed: false, s: 120 });
    if (r.kind !== "placed") throw new Error();
    const engine = sim.getTrain(r.trainId)!.cars[0].id;
    const d = economy.addDepot("sawmill", ids[2]);
    economy.setRoute(engine, { stops: [{ depotId: d.id, action: "both" }], next: 0 });
    sim.setLever(engine, 1);
    run(sim, 0.3);
    expect(engineStatus(sim, economy, engine, (id) => (id === d.id ? "the sawmill" : "?"))).toBe("On its way to the sawmill");
  });

  it("says what a depot's crane does there: a forest yard only loads", () => {
    const layout = new Layout();
    const ids = (["straight-216", "straight-216", "depot-forest", "straight-216", "straight-216"] as const).map((t, i) => layout.addPiece(t, { x: i * 216, z: 0, heading: 0 }));
    const sim = new Sim(layout);
    const economy = new Economy(layout, sim);
    const d = economy.addDepot("forest", ids[2], 0);
    // Logs waiting on its pile.
    d.piles[CARGO.log.index] = 4;
    const r = sim.addTrain(["engine", "timber", "timber"], { pieceId: ids[1], pathIndex: 0, reversed: false, s: 150 });
    if (r.kind !== "placed") throw new Error();
    const engine = sim.getTrain(r.trainId)!.cars[0].id;
    sim.setLever(engine, 1);
    const seen = new Set<string>();
    for (let k = 0; k < 120 * 20; k++) {
      sim.tick();
      economy.tick();
      seen.add(engineStatus(sim, economy, engine, (id) => (id === d.id ? "the forest yard" : "?")));
    }
    expect(seen).toContain("Loading at the forest yard");
    expect([...seen].some((st) => st.startsWith("Loading and unloading"))).toBe(false);
  });

  /** A train of an engine and two timber wagons (logs on the first) running through a sawmill and on. */
  function sawmillRun(route: "none" | "drop" | "elsewhere") {
    const layout = new Layout();
    const ids = (["straight-216", "straight-216", "depot-sawmill", "straight-216", "depot-forest", "straight-216"] as const).map((t, i) => layout.addPiece(t, { x: i * 216, z: 0, heading: 0 }));
    const sim = new Sim(layout);
    const economy = new Economy(layout, sim);
    const mill = economy.addDepot("sawmill", ids[2], 0);
    const forest = economy.addDepot("forest", ids[4], 0);
    // Planks on the mill's pile, logs on the first wagon.
    mill.piles[CARGO.planks.index] = 6;
    const r = sim.addTrain(["engine", "timber", "timber"], { pieceId: ids[1], pathIndex: 0, reversed: false, s: 200 });
    if (r.kind !== "placed") throw new Error();
    const train = sim.getTrain(r.trainId)!;
    economy.setCargo(train.cars[1].id, "log", 3);
    const engine = train.cars[0].id;
    if (route === "drop") economy.setRoute(engine, { stops: [{ depotId: mill.id, action: "drop" }], next: 0 });
    if (route === "elsewhere") economy.setRoute(engine, { stops: [{ depotId: forest.id, action: "both" }], next: 0 });
    sim.setLever(engine, 1);
    const seen = new Set<string>();
    for (let k = 0; k < 120 * 12; k++) {
      sim.tick();
      economy.tick();
      seen.add(engineStatus(sim, economy, engine, (id) => (id === mill.id ? "the sawmill" : "the forest")));
    }
    return [...seen].filter((s) => /^(Loading|Unloading)/.test(s) && s.endsWith("the sawmill"));
  }

  it("leaving a stop, it's on its way to the next one at once (not still to the one it's leaving)", () => {
    const layout = new Layout();
    const ids = (["straight-216", "straight-216", "depot-forest", "straight-216", "straight-216", "depot-sawmill", "straight-216", "straight-216"] as const).map((t, i) => layout.addPiece(t, { x: i * 216, z: 0, heading: 0 }));
    const sim = new Sim(layout);
    const economy = new Economy(layout, sim);
    const forest = economy.addDepot("forest", ids[2], 0);
    const mill = economy.addDepot("sawmill", ids[5], 0);
    forest.piles[CARGO.log.index] = 6;
    const r = sim.addTrain(["engine", "timber"], { pieceId: ids[1], pathIndex: 0, reversed: false, s: 100 });
    if (r.kind !== "placed") throw new Error();
    const engine = sim.getTrain(r.trainId)!.cars[0].id;
    economy.setRoute(engine, { stops: [{ depotId: forest.id, action: "pick" }, { depotId: mill.id, action: "drop" }], next: 0 });
    sim.setLever(engine, 1);
    const said: string[] = [];
    for (let k = 0; k < 120 * 30; k++) {
      sim.tick();
      economy.tick();
      const st = engineStatus(sim, economy, engine, (id) => (id === forest.id ? "the forest" : "the sawmill"));
      if (said.at(-1) !== st) said.push(st);
    }
    const loaded = said.indexOf("Loading at the forest");
    expect(loaded).toBeGreaterThanOrEqual(0);
    // From the forest to the sawmill: never back to "the forest" on the way (nor on arriving at the sawmill).
    const leg = said.slice(loaded, said.indexOf("Unloading at the sawmill", loaded));
    expect(leg).not.toContain("On its way to the forest");
    expect(leg.slice(1)).toEqual(["On its way to the sawmill"]);
  });

  it("says what's being done for this train: just Unloading at a Drop stop, nothing at a depot not on its route", () => {
    expect(sawmillRun("none")).toContain("Loading and unloading at the sawmill");
    expect(sawmillRun("drop")).toEqual(["Unloading at the sawmill"]);
    // Passing a depot that isn't one of its stops: never "Loading" there.
    expect(sawmillRun("elsewhere")).toEqual([]);
  });
});

describe("which way a stopped engine can go", () => {
  it("knows when its front, or its back, is up against a buffer", () => {
    const { layout, ids } = chain(["straight-216", "straight-216", "straight-216", "buffer"]);
    const sim = new Sim(layout);
    const r = sim.addTrain(["engine"], { pieceId: ids[1], pathIndex: 0, reversed: false, s: 120 });
    if (r.kind !== "placed") throw new Error();
    const engine = sim.getTrain(r.trainId)!.cars[0].id;
    expect(sim.engineBlocked(engine, 1)).toBe(false);
    sim.setLever(engine, 1);
    for (let k = 0; k < 120 * 8 && sim.findCar(engine)!.train.turnback < 0; k++) sim.tick();
    sim.setLever(engine, 0);
    // At the buffer: its front is blocked, its back is open.
    expect(sim.engineBlocked(engine, 1)).toBe(true);
    expect(sim.engineBlocked(engine, -1)).toBe(false);
    // Swapped end for end, the same holds for the other way round.
    sim.flipCar(engine);
    expect(sim.engineBlocked(engine, -1)).toBe(true);
    expect(sim.engineBlocked(engine, 1)).toBe(false);
  });
});

describe("why a train with its lever on isn't moving", () => {
  const line = () => {
    const { layout, ids } = chain(["straight-216", "straight-216", "signal", "straight-216", "straight-216", "straight-216"]);
    const sim = new Sim(layout);
    const economy = new Economy(layout, sim);
    const r = sim.addTrain(["engine", "hopper"], { pieceId: ids[1], pathIndex: 0, reversed: false, s: 200 });
    if (r.kind !== "placed") throw new Error();
    const train = sim.getTrain(r.trainId)!;
    return { layout, ids, sim, economy, train, engine: train.cars[0].id };
  };

  it("too heavy for its engine, or no power: says so, not just that something's in the way", () => {
    const { sim, economy, engine } = line();
    sim.setLever(engine, 1);
    // Game mode's engine rules: this one can't move at all.
    sim.topSpeed = () => 0;
    run(sim, 0.5);
    expect(engineStatus(sim, economy, engine, () => "?", () => "too-heavy")).toBe("Too heavy for its engine: take a car off, or add an engine");
    expect(engineStatus(sim, economy, engine, () => "?", () => "no-power")).toBe("No power: a power station needs coal");
    // Without the rules to ask (Sandbox), the plain reason.
    expect(engineStatus(sim, economy, engine, () => "?")).toBe("Waiting: something's in the way");
    // Lever off: just stopped, heavy or not.
    sim.setLever(engine, 0);
    expect(engineStatus(sim, economy, engine, () => "?", () => "too-heavy")).toBe("Stopped");
  });

  it("names the red signal it's held at", () => {
    const { ids, sim, economy, train, engine } = line();
    sim.toggleSwitch(ids[2]);
    sim.setLever(engine, 1);
    run(sim, 5);
    expect(trainState(sim, economy, train, 1)).toMatchObject({ kind: "red-signal", signalId: ids[2] });
    expect(sim.redSignalAhead(train.id)).toBe(ids[2]);
    // Held by hand (a tap): after STUCK_S standing there, its card says so, and how to let it go (signals spec §6).
    run(sim, 6);
    expect(trainState(sim, economy, train, 1)).toEqual({ kind: "red-signal", signalId: ids[2], holding: true });
    expect(engineStatus(sim, economy, engine, () => "?")).toBe("Waiting at a signal you're holding at red. Tap it, then Auto");
    sim.toggleSwitch(ids[2]);
    run(sim, 1);
    expect(trainState(sim, economy, train, 1).kind).toBe("running");
    expect(sim.redSignalAhead(train.id)).toBe(-1);
  });

  it("a report has each train: cars, levers, speed, top speed, the piece its front is on, and why it stands", () => {
    const { layout, ids, sim, economy, train, engine } = line();
    sim.toggleSwitch(ids[2]);
    sim.setLever(engine, 1);
    run(sim, 5);
    const [t] = trainsForReport(sim, economy, layout);
    expect(t).toMatchObject({ id: train.id, levers: [1], speed: 0, topSpeed: null, state: { kind: "red-signal", signalId: ids[2] } });
    expect(t.cars).toEqual([`${engine}:engine`, `${train.cars[1].id}:hopper`]);
    expect(t.piece).toMatchObject({ id: train.bogies[0].pieceId, type: layout.getPiece(train.bogies[0].pieceId)!.type });
    // JSON-able, as the report stores it.
    expect(JSON.parse(JSON.stringify(t))).toEqual(t);
  });
});

describe("turning back where the track just stops", () => {
  it("says the track ends here while it waits (turning back), for a while as it runs back (turned back); then just running", () => {
    // No buffer: the line just stops (a gap the player can't see).
    // A long way back: it runs back a good while before the far end.
    const { layout, ids } = chain(Array<PieceTypeId>(16).fill("straight-216"));
    const sim = new Sim(layout);
    const economy = new Economy(layout, sim);
    const r = sim.addTrain(["engine"], { pieceId: ids[14], pathIndex: 0, reversed: false, s: 120 });
    if (r.kind !== "placed") throw new Error();
    const engine = sim.getTrain(r.trainId)!.cars[0].id;
    sim.setLever(engine, 1);
    const status = () => engineStatus(sim, economy, engine, () => "?");
    let waiting = false;
    for (let k = 0; k < 120 * 10 && !waiting; k++) {
      sim.tick();
      waiting = (sim.findCar(engine)?.train.turnback ?? -1) >= 0;
    }
    expect(waiting).toBe(true);
    expect(status()).toBe("Turning back: the track ends here");
    expect(sim.findCar(engine)!.train.lastTurn).toMatchObject({ cause: "open-end", pieceId: ids[15] });
    // Turned round and running back (the cars keep their ids): still says why for a few seconds.
    run(sim, 3);
    const t = sim.findCar(engine)!.train;
    expect(t.turnback).toBe(-1);
    expect(t.speed).toBeGreaterThan(1);
    expect(status()).toBe("Turned back: the track ends back there");
    run(sim, 6);
    expect(sim.findCar(engine)!.train.speed).toBeGreaterThan(1);
    expect(status()).toBe("Running");
  });

  it("a train on a route, running back from where the track just stops, says where it's going, not the track's end (QA 2026-11-03 #12)", () => {
    // forest ══ sawmill ══ … ══ (the track just stops); the train past the sawmill, heading for the end, its route the
    // forest and the sawmill.
    const types = Array<PieceTypeId>(16).fill("straight-216");
    types[0] = "depot-forest";
    types[2] = "depot-sawmill";
    const { layout, ids } = chain(types);
    const sim = new Sim(layout);
    const economy = new Economy(layout, sim);
    const forest = economy.addDepot("forest", ids[0], 0).id;
    const mill = economy.addDepot("sawmill", ids[2], 0).id;
    const r = sim.addTrain(["engine"], { pieceId: ids[14], pathIndex: 0, reversed: false, s: 120 });
    if (r.kind !== "placed") throw new Error();
    const engine = sim.getTrain(r.trainId)!.cars[0].id;
    startLine(economy, engine, [{ depotId: forest, action: "auto" }, { depotId: mill, action: "auto" }]);
    economy.setRoute(engine, { stops: economy.routeOf(engine)!.stops, next: 1 });
    sim.setLever(engine, 1);
    const status = () => engineStatus(sim, economy, engine, (id) => (id === mill ? "the sawmill" : "the forest"));
    let waiting = false;
    for (let k = 0; k < 120 * 10 && !waiting; k++) {
      sim.tick();
      economy.tick();
      waiting = (sim.findCar(engine)?.train.turnback ?? -1) >= 0;
    }
    expect(waiting).toBe(true);
    // Waiting there to turn: said (Continue is offered on the card).
    expect(status()).toBe("Turning back: the track ends here");
    // Turned round and running back down the line: on its way, at once.
    for (let k = 0; k < 120 * 3; k++) (sim.tick(), economy.tick());
    const t = sim.findCar(engine)!.train;
    expect(t.turnback).toBe(-1);
    expect(t.speed).toBeGreaterThan(1);
    expect(status()).toBe("On its way to the sawmill");
  });

  it("a buffer at the end of the line is the plain end of the line (the player's own choice)", () => {
    const { layout, ids } = chain(["straight-216", "straight-216", "straight-216", "buffer"]);
    const sim = new Sim(layout);
    const economy = new Economy(layout, sim);
    const r = sim.addTrain(["engine"], { pieceId: ids[1], pathIndex: 0, reversed: false, s: 120 });
    if (r.kind !== "placed") throw new Error();
    const engine = sim.getTrain(r.trainId)!.cars[0].id;
    sim.setLever(engine, 1);
    let said = "";
    for (let k = 0; k < 120 * 10 && !said; k++) {
      sim.tick();
      if ((sim.findCar(engine)?.train.turnback ?? -1) >= 0) said = engineStatus(sim, economy, engine, () => "?");
    }
    expect(said).toBe("Turning back at the end of the line");
    // Once it's running back from a buffer: just running.
    run(sim, 4);
    expect(engineStatus(sim, economy, engine, () => "?")).toBe("Running");
  });
});

describe("a train just told to go", () => {
  it("says Starting while it gets going (not Waiting), then Running", () => {
    const { layout, ids } = chain(["straight-216", "straight-216", "straight-216", "straight-216"]);
    const sim = new Sim(layout);
    const economy = new Economy(layout, sim);
    const r = sim.addTrain(["engine", "hopper"], { pieceId: ids[2], pathIndex: 0, reversed: false, s: 100 });
    if (r.kind !== "placed") throw new Error();
    const engine = sim.getTrain(r.trainId)!.cars[0].id;
    const status = () => engineStatus(sim, economy, engine, () => "?");
    sim.setLever(engine, 1);
    // Before the sim has moved it at all, and through its first ticks while it creeps up past 1 mm/s.
    const seen = new Set<string>([status()]);
    for (let k = 0; k < 120 && sim.findCar(engine)!.train.speed < 1; k++) {
      sim.tick();
      seen.add(status());
    }
    expect([...seen].filter((s) => s !== "Running")).toEqual(["Starting"]);
    run(sim, 0.3);
    expect(status()).toBe("Running");
  });

  it("one that can't move says why once the moment's past, not Starting", () => {
    const { layout, ids } = chain(["straight-216", "straight-216", "straight-216"]);
    const sim = new Sim(layout);
    const economy = new Economy(layout, sim);
    const r = sim.addTrain(["engine"], { pieceId: ids[1], pathIndex: 0, reversed: false, s: 120 });
    if (r.kind !== "placed") throw new Error();
    const engine = sim.getTrain(r.trainId)!.cars[0].id;
    sim.topSpeed = () => 0;
    sim.setLever(engine, 1);
    expect(engineStatus(sim, economy, engine, () => "?")).toBe("Starting");
    run(sim, 1);
    expect(engineStatus(sim, economy, engine, () => "?")).toBe("Waiting: something's in the way");
  });
});

describe("headOnTip", () => {
  it("points to Signals, or to what comes before them", () => {
    expect(headOnTip(new Set())).toBe("Trains met head on. Learn Switches, so they can pass on a loop");
    expect(headOnTip(new Set(["switches"]))).toBe("Trains met head on. A passing loop lets trains pass");
    expect(headOnTip(new Set(["switches", "signals"]))).toBe("Trains met head on. A passing loop lets trains pass");
    expect(headOnTip(null)).toBe("Trains met head on. A passing loop lets trains pass");
  });
});

describe("the full line's toast", () => {
  it("says what the line has room for, and what would run them all, short", () => {
    expect(fullLineToast(2, 3, 1)).toBe("This line has room for 2 trains. Lay another passing loop, or take one off the track.");
    expect(fullLineToast(1, 2, 1)).toBe("This line has room for 1 train. Lay a passing loop, or take one off the track.");
    expect(fullLineToast(2, 4, 2)).toBe("This line has room for 2 trains. Lay 2 more passing loops, or take one off the track.");
    // (Three lines at most on a 360 px phone: the toast wraps at 328 px, some 33 characters a line.)
    for (const t of [fullLineToast(2, 3, 1), fullLineToast(9, 12, 3)]) expect(t.length).toBeLessThanOrEqual(96);
  });
});

describe("waiting at points (routing step 5)", () => {
  it("a routed train behind, needing the other road, says who it waits for, then goes its way", () => {
    // A trunk into a switch: its straight road to a farm, its curve to a mill, buffers beyond each.
    const layout = new Layout();
    const trunk = chain(Array<PieceTypeId>(7).fill("straight-216"), layout);
    const sw = appendPiece(layout, "switch", false, connectorRef(trunk[trunk.length - 1], 1), 0);
    const x = loopChain(layout, ["straight-216", "depot-farm", "straight-216", "straight-216"], connectorRef(sw, 1));
    const p = loopChain(layout, ["curve-large", "straight-216", "depot-mill", "straight-216", "straight-216"], connectorRef(sw, 2), [true]);
    for (const end of [connectorRef(trunk[0], 0), connectorRef(x[3], 1), connectorRef(p[4], 1)]) appendPiece(layout, "buffer-turnback", false, end);
    const sim = new Sim(layout);
    const economy = new Economy(layout, sim);
    const farm = economy.addDepot("farm", x[1]);
    const mill = economy.addDepot("mill", p[2]);
    const place = (pieceId: number, s: number, cars: CarKind[]) => {
      const r = sim.addTrain(cars, { pieceId, pathIndex: 0, reversed: false, s });
      if (r.kind !== "placed") throw new Error("no room");
      return sim.getTrain(r.trainId)!.cars[0].id;
    };
    // (The first, long, for the farm; the second right behind it, for the mill.)
    const first = place(trunk[6], 200, ["engine", "hopper", "hopper", "hopper", "hopper"]);
    const second = place(trunk[4], 160, ["engine", "hopper"]);
    startLine(economy, first, [{ depotId: farm.id, action: "both" }]);
    startLine(economy, second, [{ depotId: mill.id, action: "both" }]);
    sim.setLever(first, 1);
    sim.setLever(second, 1);
    const said = new Set<string>();
    let onFarm = false;
    let atMill = false;
    for (let k = 0; k < 30 * 120 && !atMill; k++) {
      sim.tick();
      economy.tick();
      const t = sim.findCar(second)!.train;
      said.add(engineStatus(sim, economy, second, (id) => (id === mill.id ? "the mill" : "the farm")));
      onFarm ||= t.bogies.some((b) => x.includes(b.pieceId));
      atMill = t.bogies.some((b) => b.pieceId === p[2]);
    }
    const text = "Waiting for the train on the Red line to pass the points";
    expect([...said], [...said].join(" / ")).toContain(text);
    // (Two lines on a 360 px card: some 33 characters a line.)
    expect(text.length).toBeLessThanOrEqual(66);
    expect(atMill).toBe(true);
    expect(onFarm).toBe(false);
  });

  it("a red switch against its way: says to unpin it", () => {
    const layout = new Layout();
    const trunk = chain(["straight-216", "straight-216", "straight-216"], layout);
    const sw = appendPiece(layout, "switch", false, connectorRef(trunk[2], 1), 0);
    const x = loopChain(layout, ["straight-216", "depot-farm"], connectorRef(sw, 1));
    const p = loopChain(layout, ["curve-large", "depot-mill"], connectorRef(sw, 2), [true]);
    for (const end of [connectorRef(trunk[0], 0), connectorRef(x[1], 1), connectorRef(p[1], 1)]) appendPiece(layout, "buffer-turnback", false, end);
    layout.setPinned(sw, true);
    const sim = new Sim(layout);
    const economy = new Economy(layout, sim);
    const mill = economy.addDepot("mill", p[1]);
    const r = sim.addTrain(["engine"], { pieceId: trunk[1], pathIndex: 0, reversed: false, s: 100 });
    if (r.kind !== "placed") throw new Error("no room");
    const engine = sim.getTrain(r.trainId)!.cars[0].id;
    startLine(economy, engine, [{ depotId: mill.id, action: "both" }]);
    sim.setLever(engine, 1);
    for (let k = 0; k < 5 * 120; k++) {
      sim.tick();
      economy.tick();
    }
    const text = engineStatus(sim, economy, engine, () => "the mill");
    expect(text).toBe("A red switch is in the way. Tap and hold it to unpin");
    expect(text.length).toBeLessThanOrEqual(66);
    expect(sim.piecesUnder(r.trainId).has(sw)).toBe(false);
  });
});

describe("stuck for good (stalls.ts; routing §16 Q3: nothing turns a train back)", () => {
  it("two lines head on along one line: both stand nose to nose; each card names the other's line and the fix, in two lines", () => {
    const layout = new Layout();
    const ids = loopChain(layout, ["depot-forest", ...Array<PieceTypeId>(6).fill("straight-216"), "depot-sawmill"]);
    appendPiece(layout, "buffer-turnback", false, connectorRef(ids[0], 0));
    appendPiece(layout, "buffer-turnback", false, connectorRef(ids[ids.length - 1], 1));
    const sim = new Sim(layout);
    const economy = new Economy(layout, sim);
    const forest = economy.addDepot("forest", ids[0]);
    const mill = economy.addDepot("sawmill", ids[ids.length - 1]);
    const place = (pieceId: number, reversed: boolean) => {
      const r = sim.addTrain(["engine", "timber"], { pieceId, pathIndex: 0, reversed, s: 100 });
      if (r.kind !== "placed") throw new Error("no room");
      return sim.getTrain(r.trainId)!.cars[0].id;
    };
    const red = place(ids[1], false);
    const blue = place(ids[ids.length - 2], true);
    startLine(economy, red, [{ depotId: mill.id, action: "both" }]);
    startLine(economy, blue, [{ depotId: forest.id, action: "both" }]);
    sim.setLever(red, 1);
    sim.setLever(blue, 1);
    const told: number[][] = [];
    economy.stalls.onStuck = (engines) => told.push([...engines]);
    for (let k = 0; k < 30 * 120; k++) {
      sim.tick();
      economy.tick();
    }
    const said = [red, blue].map((e) => engineStatus(sim, economy, e, () => "the stop"));
    expect(said).toEqual(["Stuck: the train on the Blue line is in the way. Move one of them", "Stuck: the train on the Red line is in the way. Move one of them"]);
    for (const e of [red, blue]) expect(sim.findCar(e)!.train.lastTurn).toBeUndefined();
    // (Told once, for both.)
    expect(told).toEqual([[red, blue].sort((a, b) => a - b)]);
  });

  it("two lines' trains head on, A to B both, no passing loop: they stand; each card says to add a loop (one lets them pass)", () => {
    const layout = new Layout();
    const ids = loopChain(layout, ["depot-forest", ...Array<PieceTypeId>(6).fill("straight-216"), "depot-sawmill"]);
    appendPiece(layout, "buffer-turnback", false, connectorRef(ids[0], 0));
    appendPiece(layout, "buffer-turnback", false, connectorRef(ids[ids.length - 1], 1));
    const sim = new Sim(layout);
    const economy = new Economy(layout, sim);
    const forest = economy.addDepot("forest", ids[0]);
    const mill = economy.addDepot("sawmill", ids[ids.length - 1]);
    const place = (pieceId: number, reversed: boolean) => {
      const r = sim.addTrain(["engine", "timber"], { pieceId, pathIndex: 0, reversed, s: 100 });
      if (r.kind !== "placed") throw new Error("no room");
      return sim.getTrain(r.trainId)!.cars[0].id;
    };
    const red = place(ids[2], false);
    const blue = place(ids[ids.length - 3], true);
    startLine(economy, red, [{ depotId: forest.id, action: "both" }, { depotId: mill.id, action: "both" }]);
    startLine(economy, blue, [{ depotId: forest.id, action: "both" }, { depotId: mill.id, action: "both" }]);
    economy.routeOf(red)!.next = 1;
    economy.routeOf(blue)!.next = 0;
    sim.setLever(red, 1);
    sim.setLever(blue, 1);
    for (let k = 0; k < 30 * 120; k++) {
      sim.tick();
      economy.tick();
    }
    const said = [red, blue].map((e) => engineStatus(sim, economy, e, () => "the stop"));
    expect(said).toEqual(["Stuck: the train on the Blue line is in the way. Add a passing loop here", "Stuck: the train on the Red line is in the way. Add a passing loop here"]);
    for (const e of [red, blue]) expect(sim.findCar(e)!.train.lastTurn).toBeUndefined();
  });
});

describe("a lever tap on points set for a train (routing §16 Q1)", () => {
  it("says they're set for that train and switch to the player's way after it passes, in three lines at most", async () => {
    const { pointsSetFor } = await import("./engine-status");
    const { layout, ids } = chain(["straight-216", "straight-216"]);
    const sim = new Sim(layout);
    const economy = new Economy(layout, sim);
    const r = sim.addTrain(["engine"], { pieceId: ids[1], pathIndex: 0, reversed: false, s: 120 });
    if (r.kind !== "placed") throw new Error();
    const engine = sim.getTrain(r.trainId)!.cars[0].id;
    expect(pointsSetFor(economy, engine)).toBe("Set for a train. They'll switch to your way after it passes");
    startLine(economy, engine, []);
    const text = pointsSetFor(economy, engine);
    expect(text).toBe("Set for the train on the Red line. They'll switch to your way after it passes");
    expect(text.length).toBeLessThanOrEqual(96);
  });
});

describe("who's in the way (the card's Show: blockerOf, blockerName)", () => {
  it("names a blocker by its line, else by where it is and how it stands; never by an id", () => {
    const b = (how: Blocker["how"], line = "") => ({ car: 7, points: -1, how, line });
    expect(blockerName(b("line", "Blue line"), "Elder")).toBe("the train on the Blue line");
    expect(blockerName(b("line"), "")).toBe("another train");
    expect(blockerName(b("running"), "Elder")).toBe("the train by Elder");
    expect(blockerName(b("running"), "")).toBe("a train with no route");
    expect(blockerName(b("stopped"), "the sawmill")).toBe("the train stopped by the sawmill");
    expect(blockerName(b("stopped"), "")).toBe("a stopped train");
    // (Left with its lever off: parked, whatever line it's on.)
    expect(blockerName(b("parked", "Blue line"), "Elder")).toBe("the train parked by Elder");
    expect(blockerName(b("parked"), "")).toBe("a parked train");
    for (const how of ["line", "running", "stopped", "parked"] as const) expect(blockerName(b(how, "Blue line"), "Elder")).not.toMatch(/\d/);
  });

  // A line's train (Red, forest to sawmill) and an engine on no line on its single track ahead.
  const world = (looseAway = false) => {
    const layout = new Layout();
    const ids = loopChain(layout, ["depot-forest", ...Array<PieceTypeId>(6).fill("straight-216"), "depot-sawmill"]);
    appendPiece(layout, "buffer-turnback", false, connectorRef(ids[0], 0));
    appendPiece(layout, "buffer-turnback", false, connectorRef(ids[ids.length - 1], 1));
    const sim = new Sim(layout);
    const economy = new Economy(layout, sim);
    const forest = economy.addDepot("forest", ids[0]);
    const mill = economy.addDepot("sawmill", ids[ids.length - 1]);
    const place = (kinds: CarKind[], pieceId: number, reversed: boolean) => {
      const r = sim.addTrain(kinds, { pieceId, pathIndex: 0, reversed, s: 100 });
      if (r.kind !== "placed") throw new Error("no room");
      return sim.getTrain(r.trainId)!.cars[0].id;
    };
    const red = place(["engine", "timber"], ids[1], false);
    const loose = place(["engine"], ids[looseAway ? 3 : 5], !looseAway);
    startLine(economy, red, [{ depotId: mill.id, action: "both" }, { depotId: forest.id, action: "both" }]);
    const tick = (s: number) => {
      for (let k = Math.round(s / SIM_DT); k > 0; k--) {
        sim.tick();
        economy.tick();
      }
    };
    return { sim, economy, red, loose, tick };
  };
  const view = (w: ReturnType<typeof world>, place = "Elder") => engineView(w.sim, w.economy, w.red, () => "the stop", null, () => place);

  it("a line's train behind an engine on no line left standing: the card names it (parked, by where it is) and Show has it", () => {
    const w = world();
    w.sim.setLever(w.red, 1);
    const said = new Set<string>();
    for (let k = 0; k < 40; k++) {
      w.tick(0.5);
      said.add(view(w).status);
    }
    expect([...said]).toContain("Waiting: the train parked by Elder is in the way. Move it");
    const v = view(w);
    expect(w.sim.findCar(w.red)!.train.speed).toBeLessThan(1);
    expect(v.blocker).toMatchObject({ car: w.loose, how: "parked", points: -1 });
    expect(v.status).toMatch(/the train parked by Elder is in the way\. Move it$/);
    // (Nowhere near anything: plainly a parked train.)
    expect(view(w, "").status).toMatch(/a parked train is in the way\. Move it$/);
    expect(v.status).not.toMatch(/\d/);
  });

  it("an engine on no line nose to nose with it, its lever on: said standing in the way (Move it), then stuck in a ring", () => {
    const w = world();
    w.sim.setLever(w.red, 1);
    w.sim.setLever(w.loose, 1);
    const said = new Set<string>();
    for (let k = 0; k < 60; k++) {
      w.tick(0.5);
      const v = view(w);
      if (v.blocker) expect(v.blocker.car).toBe(w.loose);
      said.add(v.status);
    }
    expect(said).toContain("Waiting: the train stopped by Elder is in the way. Move it");
    // (In a ring it waits on this one too: the fix is a loop, as for two lines' trains.)
    expect(said).toContain("Stuck: the train by Elder is in the way. Add a passing loop here");
  });

  it("an engine on no line running ahead of it (lever on, under way): named by where it is, with no route", () => {
    // (Facing the same way as Red, ahead of it: Red follows it up the single track.)
    const w = world(true);
    w.sim.setLever(w.loose, 1);
    w.sim.setLever(w.red, 1);
    const said = new Set<string>();
    // (10 s: it runs to the end, turns back, and runs back to Red; then it waits on Red too, and is said stopped.)
    for (let k = 0; k < 40; k++) {
      w.tick(0.25);
      const v = view(w);
      if (v.blocker) expect(v.blocker).toMatchObject({ car: w.loose, how: "running" });
      said.add(v.status);
    }
    // (Even as it turns back at the end of the track: under way, not "stopped".)
    expect([...said].filter((x) => x.startsWith("Waiting"))).toEqual(["Waiting: the train by Elder is in the way. It has no route"]);
  });
});

describe("the engine card at a ring of signals (signals audit, 2026-11-06)", () => {
  it("every train standing at a red that won't clear says it's stuck, and what to do, not just \"Waiting at a red signal\"", () => {
    // (An oval with 2 signals and 3 trains: each stands at a red for the train in the block ahead. Stalls said all three
    // stuck, but the card checked "at a red" first, so two of them only ever said "Waiting at a red signal".)
    const layout = new Layout();
    const o = oval(layout);
    signal(layout, o.ids[2], 1);
    signal(layout, o.ids[9], 1);
    const sim = new Sim(layout);
    const economy = new Economy(layout, sim);
    const engines: number[] = [];
    for (const p of [o.ids[1], o.ids[5], o.ids[11]]) {
      const r = sim.addTrain(["engine", "timber"], { pieceId: p, pathIndex: 0, reversed: false, s: 50 });
      if (r.kind !== "placed") throw new Error(r.kind);
      const e = sim.getTrain(r.trainId)!.cars[0].id;
      sim.setLever(e, 1);
      engines.push(e);
    }
    for (let i = 0; i < 120 * 90; i++) {
      sim.tick();
      economy.tick();
    }
    expect(engines.filter((e) => sim.atRedSignal(sim.findCar(e)!.train.id)).length).toBeGreaterThan(0);
    for (const e of engines) expect(engineStatus(sim, economy, e, () => "Oakhollow")).toBe("Stuck: too many trains for these signals. Add a signal");
  });
});

describe("stepping aside into a spare platform (the user's A1)", () => {
  it("a train held for one coming at it head on goes into the spare platform off the wye, its card says whom it lets by, and both run", () => {
    // ⊐ Forest ══ ══ ══ wye, its legs: ══ Sawmill ══ ══ ⊏ (the line's) and ══ ══ ══ ══ ⊏ (spare: no industry, no stop).
    const layout = new Layout();
    const trunk = loopChain(layout, ["depot-forest", "straight-216", "straight-216", "straight-216"]);
    appendPiece(layout, "buffer-turnback", false, connectorRef(trunk[0], 0));
    const wye = appendPiece(layout, "wye", false, connectorRef(trunk[3], 1), 0);
    const leg = loopChain(layout, ["straight-216", "depot-sawmill", "straight-216", "straight-216"], connectorRef(wye, 1));
    appendPiece(layout, "buffer-turnback", false, connectorRef(leg[3], 1));
    const spare = loopChain(layout, ["straight-216", "straight-216", "straight-216", "straight-216"], connectorRef(wye, 2));
    appendPiece(layout, "buffer-turnback", false, connectorRef(spare[3], 1));
    const sim = new Sim(layout);
    const economy = new Economy(layout, sim);
    const forest = economy.addDepot("forest", trunk[0], 0).id;
    const mill = economy.addDepot("sawmill", leg[1], 0).id;
    const put = (pieceId: number, reversed: boolean) => {
      const r = sim.addTrain(["engine", "timber"], { pieceId, pathIndex: 0, reversed, s: 100 });
      if (r.kind !== "placed") throw new Error();
      return sim.getTrain(r.trainId)!.cars[0].id;
    };
    const a = put(trunk[2], false);
    const b = put(leg[2], true);
    const line = startLine(economy, a, [{ depotId: forest, action: "auto" }, { depotId: mill, action: "auto" }]);
    joinLine(economy, b, line.id);
    economy.setRoute(a, { stops: line.stops, next: 1 });
    economy.setRoute(b, { stops: line.stops, next: 0 });
    sim.setLever(a, 1);
    sim.setLever(b, 1);
    const said = new Set<string>();
    const onSpare = new Set(spare);
    let aside = false;
    const visits = { a: new Set<number>(), b: new Set<number>() };
    for (let k = 0; k < 120 * 240; k++) {
      sim.tick();
      economy.tick();
      for (const [e, v] of [[a, visits.a], [b, visits.b]] as const) {
        const t = sim.findCar(e)!.train;
        if (t.bogies.some((x) => onSpare.has(x.pieceId))) aside = true;
        if (t.bogies.some((x) => x.pieceId === trunk[0])) v.add(trunk[0]);
        if (t.bogies.some((x) => x.pieceId === leg[1])) v.add(leg[1]);
        if (k % 60 === 0) said.add(engineStatus(sim, economy, e, () => "?"));
      }
    }
    expect(aside).toBe(true);
    expect([...said]).toContain(`Letting the ${line.name} train by`);
    // (Both come to both their stops: neither stands for good.)
    expect([...visits.a].sort()).toEqual([trunk[0], leg[1]].sort());
    expect([...visits.b].sort()).toEqual([trunk[0], leg[1]].sort());
  });

  it("a train kept waiting on a long single track lines share says so, where it runs, and that a passing loop helps (a user's map)", async () => {
    // (A user's map, 2026-11-16, src/play/bugmaps/reports/ (map1): engine 100 (line 13) waits at a waiting point for
    // the single track on from there, 83 pieces through sixteen waiting points and no passing place, which five lines
    // use; line 11's whole route lies on it, and some train is always coming at it there. No turn rule helps (one let
    // on from the other end is already on it): the card says why, and what to lay.)
    const { readFileSync } = (await import(/* @vite-ignore */ "node:" + "fs")) as { readFileSync(path: URL, enc: "utf8"): string };
    const { loadBugMap } = await import("../play/bugmap");
    const { world } = await loadBugMap(readFileSync(new URL("../play/bugmaps/reports/2026-11-16-rowan-dead-end.txt", import.meta.url), "utf8"));
    const { sim, economy } = world;
    const waiting = 100;
    const name = (id: number) => `D${id}`;
    const early = new Set<string>();
    let view: ReturnType<typeof engineView> | null = null;
    for (let k = 0; k < 270 * 120 && !view; k++) {
      sim.tick();
      economy.tick();
      if (k % 120 !== 0) continue;
      const v = engineView(sim, economy, waiting, name);
      // (Not said till it has waited `STARVED_S` on trains under way: ordinary meets never are.)
      if (k < 120 * 120) early.add(v.status);
      else if (v.status.startsWith("Waiting for the single track")) view = v;
    }
    expect([...early].filter((x) => x.includes("single track"))).toEqual([]);
    expect(view?.status).toMatch(/^Waiting for the single track from D\d+ to D\d+: 5 lines use it and it has no passing place\. A passing loop in the middle lets trains pass$/);
    // (The train it waits for now is named for the card's Show, as for any train in the way.)
    expect(view?.blocker?.car).toBeGreaterThanOrEqual(0);
  }, 120_000);

  it("a train too long to turn in a line end and take the other road goes on to a stop it can reach, and says why (the long goals play-through)", async () => {
    // (The long goals play-through, 2026-11-16, minute 324, src/play/bugmaps/reports/: a goods train of eight cars (776
    // mm) runs into the mine's line end (720 mm from its points) on one road; its next stop is up the other. Turned at
    // the buffer, its tail is over the points: it can only come out the way it went in. Planned out the other way, it went
    // round and came back to turn there again, for good: 2 stops in 600 s, and a wrong road at those points each lap.)
    const { readFileSync } = (await import(/* @vite-ignore */ "node:" + "fs")) as { readFileSync(path: URL, enc: "utf8"): string };
    const { loadBugMap, replayBugMap } = await import("../play/bugmap");
    const { world } = await loadBugMap(readFileSync(new URL("../play/bugmaps/reports/2026-11-16-short-line-end.txt", import.meta.url), "utf8"));
    const { sim, economy } = world;
    const goods = 27;
    const name = (id: number) => `D${id}`;
    const said = new Set<string>();
    const r = replayBugMap(world, { seconds: 300, onTick: () => {
      if (sim.ticks % 60 === 0) said.add(engineStatus(sim, economy, goods, name));
    } });
    expect(r.first, "no invariant broken (no wrong road at the line end's points)").toBeNull();
    expect(r.arrivals.get(goods) ?? 0, "stops in 300 s").toBeGreaterThanOrEqual(10);
    const mine = economy.depotAtPiece(91727)!.id;
    expect([...said].filter((x) => x.startsWith("Can't reach"))).toContain(`Can't reach D${economy.depotAtPiece(7812)!.id}: the line end at D${mine} is too short for it to turn and take the other road. Lengthen it, or take a car off`);
  }, 120_000);

  it("after a reload, a train standing aside in a spare dead end still says whom it lets by (a save keeps no step-aside)", async () => {
    // (A user's map, 2026-11-16, src/play/bugmaps/reports/: "This Rowan train on the Red line keeps on going into this
    // dead-end track, unclear why." Rowan (engine 30) was saved standing in the ring's one spare dead end (the spur off
    // the double slip at piece 301), stepped aside for engine 70 (line 7) coming round; loaded, its card said only
    // "Waiting for the … train". Sections' step-aside isn't saved: the card now works it out from where it stands.)
    const { readFileSync } = (await import(/* @vite-ignore */ "node:" + "fs")) as { readFileSync(path: URL, enc: "utf8"): string };
    const { loadBugMap } = await import("../play/bugmap");
    const { world } = await loadBugMap(readFileSync(new URL("../play/bugmaps/reports/2026-11-16-rowan-dead-end.txt", import.meta.url), "utf8"));
    const { sim, economy } = world;
    const rowan = 30;
    const spur = new Set([302, 303, 304, 400, 401, 402]);
    const lineOf70 = economy.lines.get(economy.lineIdOf.get(70)!)!.name;
    const said = new Set<string>();
    for (let k = 0; k < 20 * 120; k++) {
      sim.tick();
      economy.tick();
      const t = sim.findCar(rowan)!.train;
      if (k % 30 === 29 && t.speed < 1 && t.bogies.every((x) => spur.has(x.pieceId))) said.add(engineStatus(sim, economy, rowan, () => "?"));
    }
    expect([...said]).toEqual([`Letting the ${lineOf70} train by`]);
  });
});

describe("a head-on between signals: who faces whom, and who waits behind", () => {
  // (The user's complex map, saved twice jammed, 2026-11-18 (src/play/bugmaps/reports/): a train queued behind a
  // head-on, going the same way, was told the train ahead "faces it". Now the two nose to nose say so of each other, and
  // one behind them names them both.)
  const cards = async (file: string): Promise<Map<number, string>> => {
    const { readFileSync } = (await import(/* @vite-ignore */ "node:" + "fs")) as { readFileSync(path: URL, enc: "utf8"): string };
    const { loadBugMap } = await import("../play/bugmap");
    const { world } = await loadBugMap(readFileSync(new URL(`../play/bugmaps/reports/${file}`, import.meta.url), "utf8"));
    const { sim, economy } = world;
    for (let k = 0; k < 10 * 120; k++) {
      sim.tick();
      economy.tick();
    }
    return new Map([7, 10, 18].map((e) => [e, engineStatus(sim, economy, e, (id) => `D${id}`)]));
  };
  // (The two nose to nose, of two lines: the track they share, named by the first place past each on the other's way, and
  // the lasting fix (HEAD_ON_FIX). D3: the town west of the triangle; D10: the mill east of it.)
  it("saved jammed at the triangle of points: Blue and Purple face each other; Passengers waits behind Blue", async () => {
    const c = await cards("2026-11-18-complex-jams.txt");
    expect(c.get(7)).toBe("Stuck: two lines use the track from D10 to D3 and it has no passing place long enough. A longer loop lets them pass");
    expect(c.get(18)).toBe("Stuck: two lines use the track from D3 to D10 and it has no passing place long enough. A longer loop lets them pass");
    expect(c.get(10)).toBe("Stuck behind the train on the Blue line, which faces the train on the Purple line between the signals. Move one of them");
  });
  it("saved jammed at the town: Blue and Passengers face each other; Purple waits behind Passengers", async () => {
    const c = await cards("2026-11-18-complex-jams-2.txt");
    expect(c.get(7)).toBe("Stuck: two lines use the track from D2 to D1 and it has no passing place long enough. A longer loop lets them pass");
    expect(c.get(10)).toBe("Stuck: two lines use the track from D1 to D2 and it has no passing place long enough. A longer loop lets them pass");
    expect(c.get(18)).toBe("Stuck behind the Passengers line's train, which faces the train on the Blue line between the signals. Move one of them");
  });
});

describe("a line's train by the line's name as the player wrote it (lineTrain)", () => {
  it("a name that says it's a line: the train on it; any other: that line's train", () => {
    expect(lineTrain("Blue line")).toBe("the train on the Blue line");
    expect(lineTrain("Coast Line")).toBe("the train on the Coast Line");
    expect(lineTrain("Passengers")).toBe("the Passengers line's train");
    expect(lineTrain("Mainline")).toBe("the Mainline line's train");
  });
});

describe("a wait others go first in: said steadily, with how many (goneFirst)", () => {
  it("Wren's map: Wren, held for the line to Teasel End as one train after another went first, says how many, not each by name", async () => {
    // (The user's report, 2026-11-18 (src/play/bugmaps/reports/2026-11-18-wren-stuck.txt): Wren's card named Juniper,
    // then Pickle, then Poppy … as each held it, flicking between them. Now the first is named; once one has gone first
    // the card says "Waiting for the line to …: N trains have gone first", the one in the way under Show.)
    const { readFileSync } = (await import(/* @vite-ignore */ "node:" + "fs")) as { readFileSync(path: URL, enc: "utf8"): string };
    const { loadBugMap } = await import("../play/bugmap");
    const { world } = await loadBugMap(readFileSync(new URL("../play/bugmaps/reports/2026-11-18-wren-stuck.txt", import.meta.url), "utf8"));
    const { sim, economy } = world;
    const wren = 18;
    const said: string[] = [];
    for (let k = 0; k < 90 * 120; k++) {
      sim.tick();
      economy.tick();
      if (k % 120 !== 119) continue;
      const c = engineStatus(sim, economy, wren, (id) => `D${id}`);
      if (said[said.length - 1] !== c) said.push(c);
    }
    expect(said[0]).toMatch(/^Waiting for Juniper \(passenger train\) to clear the line to D5$/);
    expect(said).toContain("Waiting for the line to D5: 2 trains have gone first");
    // (Steady: its waiting words change only as the count goes up, and no train is named after the first. Stalls'
    // "Stuck" comes and goes between them, a matter of its own.)
    const waits = said.filter((c) => !c.startsWith("Stuck"));
    expect(waits.filter((c, i) => c !== waits[i - 1])).toEqual(["Waiting for Juniper (passenger train) to clear the line to D5", "Waiting for the line to D5: 1 train has gone first", "Waiting for the line to D5: 2 trains have gone first"]);
  }, 120_000);
});
