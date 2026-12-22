import { describe, expect, it } from "vitest";
import { INVARIANTS } from "../sim/invariants";
import { trainLength } from "../sim/train-cars";
import { Layout } from "../track";
import { HarnessRun, signal, type Scenario } from "./harness";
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
    return { key: e, elems: elemsOf(h.layout, t, 16), length: trainLength(t), stops: stops.map((p) => as.get(p)!) };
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
      const p = runOut(timedPlan(g, runOut(idealTimes(g, TIMES)), TIMES, { at: at.slice(), ready: at.slice(), next: h.engines.map((e) => h.routes.get(e)!.next), stood: at.slice(), unserved: at.slice() }, { horizon: 60, beam: 24, fair: 1, clear: 0.5, long: 0.05, due: 1 }))!;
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

  it("a signal on it: the dispatcher's, as before", () => {
    const h = dispatched({
      ...ringLinesBothWays,
      build: (layout) => {
        const b = ringLinesBothWays.build(layout);
        signal(layout, b.trains[0].pieceId, 1);
        return b;
      },
    });
    h.run(20);
    expect(h.dispatcher!.planAhead!.has.size).toBe(0);
  }, 60_000);
});
