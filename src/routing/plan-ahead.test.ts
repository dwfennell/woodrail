import { describe, expect, it } from "vitest";
import { INVARIANTS } from "../sim/invariants";
import type { CarKind } from "../sim";
import { trainLength } from "../sim/train-cars";
import { appendPiece, connectorRef, Layout } from "../track";
import { chain, loopOn } from "../economy/loop-fixtures";
import { HarnessRun, type Scenario } from "./harness";
import { elemsOf, oracle } from "./oracle";
import { oTrains } from "./cases/train-view";
import { planGraph, runOut, type PlanAheadTrain } from "./plan-graph";
import { idealTimes, timedPlan } from "./plan-timed";
import { fuzz, ringLinesBothWays } from "./scenarios";

/**
 * Plan ahead (docs/superpowers/specs/2026-12-22-plan-ahead-small-railways.md): small networks run, with the dispatcher
 * on, from a plan every train keeps delivering in.
 */
const TIMES = { speed: 120, turn: 2, dwell: () => 0 };
const CASES: [string, Scenario, number][] = [
  // (Each: the fewest stops any of its trains makes in 5 min.)
  ["the ring with two loops", ringLinesBothWays, 14],
  ["fuzz 22", fuzz(22, 600), 4],
  ["fuzz 37", fuzz(37, 600), 6],
  ["fuzz 125", fuzz(125, 600), 5],
];

/** A run with the dispatcher on, whatever the environment says. */
function dispatched(scenario: Scenario): HarnessRun {
  const was = HarnessRun.dispatch;
  HarnessRun.dispatch = true;
  try {
    return new HarnessRun(new Layout(), scenario);
  } finally {
    HarnessRun.dispatch = was;
  }
}

function trainsOf(h: HarnessRun): PlanAheadTrain[] {
  return h.engines.map((e) => {
    const t = h.sim.findCar(e)!.train;
    const stops = h.routes.get(e)!.stops;
    const as = new Map(stops.map((p) => [p, [p]]));
    return { key: e, elems: elemsOf(h.layout, t, 16), length: trainLength(t), stops: stops.map((p) => as.get(p)!), next: h.routes.get(e)!.next };
  });
}
const broken = (h: HarnessRun) => INVARIANTS.filter((i) => h.checks.broke[i].count > 0).map((i) => `${i}: ${h.checks.broke[i].first[0]}`);

describe("the plan-ahead graph", () => {
  for (const [name, sc] of CASES)
    it(`${name}: finds every train delivering, as the oracle does`, () => {
      const h = new HarnessRun(new Layout(), sc);
      const g = runOut(planGraph(h.layout, trainsOf(h), 20_000, TIMES));
      expect(g).not.toBeNull();
      const o = oracle(h.layout, oTrains(h), "spare", 20_000, false, false, true, true);
      expect(o.best).toBe(h.engines.length);
    }, 30_000);

  it("a plan's moves, in order, each leave them where they can all still deliver, and none runs onto another", () => {
    for (const [name, sc] of CASES) {
      const h = new HarnessRun(new Layout(), sc);
      const g = runOut(planGraph(h.layout, trainsOf(h), 20_000, TIMES))!;
      const at = h.engines.map(() => 0);
      const p = runOut(timedPlan(g, runOut(idealTimes(g, TIMES)), TIMES, { at: at.slice(), ready: at.slice(), came: at.slice(), next: h.engines.map((e) => h.routes.get(e)!.next), stood: at.slice(), unserved: at.slice() }, { horizon: 60, beam: 24, fair: 1, clear: 0.5, long: 0.05, due: 1 }))!;
      expect(p.moves.length, name).toBeGreaterThan(10);
      for (const m of p.moves) {
        expect(at[m.k]).toBe(m.from);
        const mv = g.places[m.k][m.from].moves[m.move];
        const others = new Set(at.flatMap((q, j) => (j === m.k ? [] : g.places[j][q].elems.map((e) => e.p))));
        for (const q of mv.path) if (q !== mv.part) expect(others.has(q), `${name}: piece ${q}`).toBe(false);
        at[m.k] = mv.to;
        expect(g.safe(g.code(at))).toBeGreaterThanOrEqual(0);
      }
    }
  }, 60_000);
});

describe("where a planned train may turn (the user's rule A1)", () => {
  // A (end) ═ loop ═ B ═ points ═ C (end), an industry's siding off the points. Red runs A ⇄ B: from B it can only come
  // back by turning at C's end, Blue's, as its routed way does. The siding is an end too, but not on its way.
  let siding: number[] = [];
  let end = -1;
  const sc: Scenario = {
    name: "a train that turns past another's stop, an industry's siding beside its way",
    seconds: 300,
    build: (layout) => {
      const S = "straight-216";
      const [a, , w] = chain(layout, ["station", S, S]);
      appendPiece(layout, "buffer-turnback", false, connectorRef(a, 0));
      const l = loopOn(layout, connectorRef(w, 1), [S, S], [S]);
      const [, b, m] = chain(layout, [S, "station", S], connectorRef(l.s2, 0));
      const sw = appendPiece(layout, "switch", false, connectorRef(m, 1), 0);
      const [, , c] = chain(layout, [S, S, "station"], connectorRef(sw, 1));
      appendPiece(layout, "buffer-turnback", false, connectorRef(c, 1));
      siding = chain(layout, ["curve-large", S, S, S, "depot-sawmill"], connectorRef(sw, 2));
      appendPiece(layout, "buffer-turnback", false, connectorRef(siding[4], 1));
      end = c;
      const cars: CarKind[] = ["engine", "timber", "timber"];
      return {
        trains: [
          { pieceId: w, stops: [a, b], next: 1, line: 1, cars },
          { pieceId: l.main[1], stops: [a, c], next: 1, line: 2, cars },
        ],
      };
    },
  };

  it("turns where its routed way does, and has no place in the siding", () => {
    const h = new HarnessRun(new Layout(), sc);
    const g = runOut(planGraph(h.layout, trainsOf(h), 20_000, TIMES));
    expect(g).not.toBeNull();
    const on = (k: number, p: number) => g!.places[k].some((x) => x.elems.some((e) => e.p === p));
    const turnsAt = new Set(g!.places[0].flatMap((x) => x.moves.filter((m) => m.turn).map((m) => m.end)));
    expect(turnsAt.has(end)).toBe(true);
    expect(turnsAt.has(siding[4])).toBe(false);
    for (const k of [0, 1]) expect(on(k, siding[4]), `train ${k}`).toBe(false);
  });

  it("run from the plan: both deliver, and none is ever in the siding", () => {
    const h = dispatched(sc);
    let into = 0;
    h.afterStep = (run) => {
      for (const t of run.sim.trains()) if (t.bogies.some((b) => siding.includes(b.pieceId))) into++;
    };
    const r = h.run(300);
    expect(h.dispatcher!.planAhead!.stats.seconds).toBeGreaterThan(280);
    expect(into).toBe(0);
    expect(Math.min(...r.arrivals), r.arrivals.join("/")).toBeGreaterThanOrEqual(4);
    expect(broken(h)).toEqual([]);
  }, 60_000);
});

describe("with the dispatcher on, a small network is run from a plan", () => {
  for (const [name, sc, least] of CASES)
    it(`${name}: every train keeps coming to its stops, none stuck, nothing broken`, () => {
      const h = dispatched(sc);
      const r = h.run(300);
      expect(Math.min(...r.arrivals), r.arrivals.join("/")).toBeGreaterThanOrEqual(least);
      expect(r.stalls.begun).toBe(0);
      expect(broken(h)).toEqual([]);
      const s = h.dispatcher!.planAhead!.stats;
      // (From the start (the search takes a few seconds, the dispatcher running them meanwhile), and never given up.)
      expect(s.seconds).toBeGreaterThan(280);
      expect([...s.dropped]).toEqual([]);
    }, 60_000);

  it("a train taken off ends the plan, and those left go on", () => {
    const h = dispatched(ringLinesBothWays);
    h.run(60);
    expect(h.dispatcher!.planAhead!.has.size).toBe(3);
    h.putAway(2);
    h.putAway(1);
    h.run(2);
    expect(h.dispatcher!.planAhead!.has.size).toBe(0);
    const before = h.run(0).arrivals[0];
    expect(h.run(120).arrivals[0] - before).toBeGreaterThanOrEqual(5);
    expect(broken(h)).toEqual([]);
  }, 60_000);

  it("a train lifted off at any moment of the search or the plan: no harm", () => {
    for (let k = 0; k < 24; k++) {
      const h = dispatched(ringLinesBothWays);
      for (let i = 0; i < k * 29 + 1; i++) h.step();
      h.putAway(k % 3);
      for (let i = 0; i < 240; i++) h.step();
      expect(broken(h), `after ${k * 29 + 1} ticks`).toEqual([]);
    }
  }, 60_000);

  it("points pinned on the way: planned again round them", () => {
    const h = dispatched(ringLinesBothWays);
    h.run(60);
    const taken = h.dispatcher!.planAhead!.stats.taken;
    const sw = h.layout.pieceIds();
    for (const p of sw)
      if (h.layout.getPiece(p)!.type === "switch") {
        h.layout.setPinned(p, true);
        break;
      }
    h.run(60);
    expect(h.dispatcher!.planAhead!.stats.dropped.get("changed")).toBe(1);
    expect(taken).toBe(1);
    expect(h.checks.broke.pinned.count).toBe(0);
  }, 60_000);
});

describe("a plan whose trains all stand is given up, whatever the cause", () => {
  it("the network is the dispatcher's again and stays its trains go on", () => {
    const h = dispatched(fuzz(22, 600));
    const d = h.dispatcher!;
    const plan = d.planAhead!;
    h.run(60);
    expect(plan.has.size).toBe(h.engines.length);
    // (A plan that grants nothing: the cause isn't the point.)
    const p = plan as unknown as { grant: () => void };
    p.grant = () => {};
    const stands = () => h.engines.every((e) => h.sim.findCar(e)!.train.speed === 0);
    let s = 0;
    while (plan.stats.dropped.size === 0 && s < 90) h.run(1), s++;
    expect([...plan.stats.dropped.keys()]).toEqual(["all stood"]);
    expect(plan.has.size).toBe(0);
    // (Nothing keeps the dispatcher from its own tools for a jam meanwhile: `awaited`.)
    if (stands()) expect(h.engines.some((e) => plan.awaited(e))).toBe(false);
    while (stands() && s < 120) h.run(1), s++;
    expect(stands()).toBe(false);
  }, 60_000);

  it("a jam no tool can clear stays the dispatcher's, and isn't taken up again", () => {
    const h = dispatched(fuzz(22, 600));
    const plan = h.dispatcher!.planAhead!;
    h.run(60);
    // (Neither the plan nor the dispatcher grants anything more.)
    (plan as unknown as { grant: () => void }).grant = () => {};
    (h.dispatcher as unknown as { decide: () => void }).decide = () => {};
    // (Handed back, a train may run on to another piece and the plan be tried once more; then none moves, and it isn't.)
    h.run(120);
    expect(plan.stats.dropped.get("all stood")).toBeLessThanOrEqual(2);
    expect(plan.has.size).toBe(0);
    const taken = plan.stats.taken;
    h.run(180);
    expect(plan.stats.taken).toBe(taken);
    expect(plan.has.size).toBe(0);
  }, 60_000);
});
