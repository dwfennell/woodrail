import { describe, expect, it } from "vitest";
import { chain, loopOn } from "../economy/loop-fixtures";
import type { CarKind } from "../sim";
import { INVARIANTS } from "../sim/invariants";
import { trainLength } from "../sim/train-cars";
import { appendPiece, connectorRef, Layout } from "../track";
import { HarnessRun, type Scenario } from "./harness";
import { elemsOf } from "./oracle";
import { planGraph, runOut, type PlanGraph } from "./plan-graph";
import { PLAN_AHEAD } from "./plan-ahead";
import { watchSignals } from "./plan-signal-watch";
import { fuzz } from "./scenarios";

/**
 * Plan ahead with signals laid (docs/agents/reports/2026-12-22-plan-ahead-signals.md): the plan obeys them. What's
 * asked of each train at each signal is checked apart from the plan (`watchSignals`).
 */
function dispatched(scenario: Scenario): HarnessRun {
  const was = HarnessRun.dispatch;
  HarnessRun.dispatch = true;
  try {
    return new HarnessRun(new Layout(), scenario);
  } finally {
    HarnessRun.dispatch = was;
  }
}
const broken = (h: HarnessRun) => INVARIANTS.filter((i) => h.checks.broke[i].count > 0).map((i) => `${i}: ${h.checks.broke[i].first[0]}`);
const planned = (h: HarnessRun) => h.dispatcher!.planAhead!.has.size;

function graphOf(h: HarnessRun): PlanGraph | null {
  const trains = h.engines.map((e) => {
    const t = h.sim.findCar(e)!.train;
    const { stops, next } = h.routes.get(e)!;
    const as = new Map(stops.map((p) => [p, [p]]));
    return { key: e, elems: elemsOf(h.layout, t, 16), length: trainLength(t) + 7, stops: stops.map((p) => as.get(p)!), next };
  });
  return runOut(planGraph(h.layout, trains, 20_000, { speed: 120, turn: 2 }));
}

const S = "straight-216";
const CARS: CarKind[] = ["engine", "timber", "timber"];
interface Line {
  a: number;
  b: number;
  /** Plain track before the loop, its two roads, plain track after. */
  west: number[];
  main: number[];
  side: number[];
  east: number[];
}

/** A ═ loop ═ B, two trains A ⇄ B; `lay`: its signals, by joint ends. */
function line(lay: (layout: Layout, l: Line) => number[], got: (l: Line, signals: number[]) => void = () => {}): Scenario {
  return {
    name: "a line with one loop and signals",
    seconds: 300,
    build: (layout) => {
      const west = chain(layout, ["station", S, S, S]);
      appendPiece(layout, "buffer-turnback", false, connectorRef(west[0], 0));
      const l = loopOn(layout, connectorRef(west[3], 1), [S, S], [S]);
      const east = chain(layout, [S, S, S, "station"], connectorRef(l.s2, 0));
      appendPiece(layout, "buffer-turnback", false, connectorRef(east[3], 1));
      const at: Line = { a: west[0], b: east[3], west, main: l.main, side: l.side, east };
      got(at, lay(layout, at).map((ref) => layout.addSignal(ref)));
      const stops = [at.a, at.b];
      return {
        trains: [
          { pieceId: west[2], stops, next: 1, line: 1, cars: CARS },
          { pieceId: east[1], reversed: true, stops, next: 0, line: 1, cars: CARS },
        ],
      };
    },
  };
}
const out = (p: number, c: number) => connectorRef(p, c);

describe("plan ahead with signals: fuzz seeds that stalled with them", () => {
  // (Each: the fewest stops any of its trains makes in 5 min. 30 and 198: too many states with a place at every piece
  // (`coarse`), so they're searched for twice and found a little later; 136: a train called on past a signal behind one at the line's end. 22: turns close behind another; 60: signals within a turned
  // train's own length; 89: a stop it can only leave against a one-way signal; 186: tied up while the plan was made.)
  for (const [seed, least] of [[22, 4], [30, 4], [60, 8], [89, 8], [136, 6], [186, 6], [198, 5]] as const)
    it(`fuzz ${seed}: every train keeps coming to its stops, the signals obeyed, nothing broken`, () => {
      const h = dispatched(fuzz(seed, 600, true));
      const w = watchSignals(h);
      const r = h.run(300);
      expect(Math.min(...r.arrivals), r.arrivals.join("/")).toBeGreaterThanOrEqual(least);
      expect(r.stalls.begun).toBe(0);
      expect(broken(h)).toEqual([]);
      expect(w.passed).toBeGreaterThan(5);
      expect(w.wrong).toEqual([]);
      expect(h.dispatcher!.planAhead!.stats.seconds).toBeGreaterThan(seed === 30 || seed === 198 ? 250 : 280);
      expect([...h.dispatcher!.planAhead!.stats.dropped]).toEqual([]);
    }, 60_000);
});

describe("plan ahead with signals: turning behind a train at its own stop", () => {
  it("fuzz 146: the plan isn't dropped as a train runs up behind one on the piece it's bound for", () => {
    // (Counted as come to its stop there, the plan was dropped, and the next one took the train back against a one-way signal.)
    const h = dispatched(fuzz(146, 600, true));
    const w = watchSignals(h);
    const r = h.run(400);
    expect([...h.dispatcher!.planAhead!.stats.dropped]).toEqual([]);
    expect(w.wrong).toEqual([]);
    expect(broken(h)).toEqual([]);
    expect(Math.min(...r.arrivals), r.arrivals.join("/")).toBeGreaterThanOrEqual(12);
  }, 60_000);
});

describe("plan ahead with signals: one-way", () => {
  it("a lone signal on the single line is passed both ways (there's no other way)", () => {
    const h = dispatched(line((_, l) => [out(l.west[1], 1)]));
    const w = watchSignals(h);
    const r = h.run(240);
    expect(planned(h)).toBe(2);
    expect(Math.min(...r.arrivals)).toBeGreaterThanOrEqual(5);
    expect(w.wrong).toEqual([]);
    expect(broken(h)).toEqual([]);
  }, 60_000);

  it("a loop road signed one-way is never run the other way, while the other road is there", () => {
    let l!: Line;
    // (The side road, eastward only; a set each end would guard both ways.)
    const h = dispatched(line((_, x) => [out(x.side[1], 1)], (x) => (l = x)));
    let west = 0;
    let east = 0;
    const front = new Map<number, number>();
    h.afterStep = (run) => {
      for (const e of run.engines) {
        const t = run.sim.findCar(e)!.train;
        const p = (t.speed >= 0 ? t.bogies[0] : t.bogies[t.bogies.length - 1]).pieceId;
        const was = front.get(e);
        if (was === l.side[1] && p === l.side[2]) east++;
        if (was === l.side[2] && p === l.side[1]) west++;
        front.set(e, p);
      }
    };
    const r = h.run(240);
    expect(planned(h)).toBe(2);
    expect(Math.min(...r.arrivals)).toBeGreaterThanOrEqual(5);
    expect(east).toBeGreaterThan(3);
    expect(west).toBe(0);
  }, 60_000);

  it("both roads signed against each other: no plan (one would have to run against a signal with another way there)", () => {
    // (A lone signal facing each way on the main road shuts it both ways: the side road is all there is, and none can pass.)
    const h = new HarnessRun(new Layout(), line((_, l) => [out(l.main[0], 1), out(l.main[0], 0)]));
    expect(graphOf(h)).toBeNull();
    const plain = new HarnessRun(new Layout(), line(() => []));
    expect(graphOf(plain)).not.toBeNull();
  });
});

describe("plan ahead with signals: a spare branch with a lone signal at its mouth", () => {
  /** A ═ loop ═ points ═ B, a spare branch off the points; `lay`: a signal at its mouth, facing in or out (or none). */
  let branch: number[] = [];
  const spare = (lay: "in" | "out" | null): Scenario => ({
    name: `a spare branch, its signal facing ${lay}`,
    seconds: 300,
    build: (layout) => {
      const west = chain(layout, ["station", S, S, S]);
      appendPiece(layout, "buffer-turnback", false, connectorRef(west[0], 0));
      const l = loopOn(layout, connectorRef(west[3], 1), [S, S], [S]);
      const [, mid] = chain(layout, [S, S], connectorRef(l.s2, 0));
      const sw = appendPiece(layout, "switch", false, connectorRef(mid, 1), 0);
      const east = chain(layout, [S, S, "station"], connectorRef(sw, 1));
      appendPiece(layout, "buffer-turnback", false, connectorRef(east[2], 1));
      branch = chain(layout, ["curve-large", S, S, S], connectorRef(sw, 2));
      appendPiece(layout, "buffer-turnback", false, connectorRef(branch[3], 1));
      const mouth = connectorRef(branch[0], 1);
      if (lay) layout.addSignal(lay === "in" ? mouth : layout.joinedConnector(mouth));
      const stops = [west[0], east[2]];
      return {
        trains: [
          { pieceId: west[2], stops, next: 1, line: 1, cars: CARS },
          { pieceId: l.main[1], stops, next: 1, line: 1, cars: CARS },
          { pieceId: east[1], reversed: true, stops, next: 0, line: 1, cars: CARS },
        ],
      };
    },
  });
  const inside = (g: PlanGraph) => g.places.some((ps) => ps.some((p) => p.moves.some((m) => m.path.includes(branch[1]))));

  it("with none, the branch is one to step aside into", () => {
    expect(inside(graphOf(new HarnessRun(new Layout(), spare(null)))!)).toBe(true);
  });

  for (const way of ["in", "out"] as const)
    it(`facing ${way}: no planned train goes against it just to step aside`, () => {
      const g = graphOf(new HarnessRun(new Layout(), spare(way)));
      if (g) expect(g.places.flatMap((ps) => ps.flatMap((p) => p.moves.map((m) => m.against))).filter((n) => n > 0)).toEqual([]);
      const h = dispatched(spare(way));
      const w = watchSignals(h, (e) => h.dispatcher!.planAhead!.has.has(e));
      let aside = 0;
      h.afterStep = ((was) => (run) => {
        was?.(run);
        for (const e of h.dispatcher!.planAhead!.has) if (run.sim.findCar(e)!.train.bogies.some((b) => branch.slice(1).includes(b.pieceId))) aside++;
      })(h.afterStep);
      h.run(240);
      expect(aside).toBe(0);
      expect(w.wrong).toEqual([]);
      expect(w.against).toBe(0);
    }, 60_000);
});

describe("plan ahead with signals: the player building elsewhere", () => {
  it("a piece laid every 2 s for a minute: the trains keep coming to their stops, about as often as without a plan", () => {
    const stops = (plan: boolean): number => {
      const was = PLAN_AHEAD.on;
      PLAN_AHEAD.on = plan;
      try {
        const h = dispatched(line((layout, l) => [out(l.west[1], 1), layout.joinedConnector(out(l.west[1], 1))]));
        const before = h.run(10).arrivals.reduce((a, b) => a + b, 0);
        for (let i = 0; i < 30; i++) {
          h.layout.addPiece(S, { x: 6000 + 300 * i, z: 6000, heading: 0 });
          h.run(2);
        }
        return h.run(0).arrivals.reduce((a, b) => a + b, 0) - before;
      } finally {
        PLAN_AHEAD.on = was;
      }
    };
    const without = stops(false);
    expect(without).toBeGreaterThan(3);
    expect(stops(true)).toBeGreaterThanOrEqual(without - 1);
  }, 60_000);
});

describe("plan ahead with signals: blocks", () => {
  it("past a signal into a plain block only with no other train in it", () => {
    // (A set at the first joint of the far single line: its block runs from there to the buffer.)
    let l!: Line;
    const h = new HarnessRun(new Layout(), line((layout, x) => [out(x.east[0], 1), layout.joinedConnector(out(x.east[0], 1))], (x) => (l = x)));
    const g = graphOf(h)!;
    expect(g).not.toBeNull();
    let asks = 0;
    for (const p of g.places[0])
      for (const m of p.moves) {
        const way = [p.elems[p.elems.length - 1].p, ...m.path];
        if (way.some((q, i) => q === l.east[0] && way[i + 1] === l.east[1])) {
          asks++;
          for (const q of [l.east[1], l.east[2], l.east[3]]) expect(m.clear).toContain(q);
        }
      }
    expect(asks).toBeGreaterThan(0);
  });
});

describe("plan ahead with signals: set by hand", () => {
  it("held at red: no train passes it, and let go they run from a plan again", () => {
    let id = -1;
    const h = dispatched(line((layout, l) => [out(l.west[1], 1), layout.joinedConnector(out(l.west[1], 1))], (_, s) => (id = s[0])));
    const w = watchSignals(h);
    h.run(30);
    expect(planned(h)).toBe(2);
    h.sim.setMarkMode(id, "red");
    h.run(2);
    expect(h.dispatcher!.planAhead!.stats.dropped.get("changed")).toBe(1);
    h.run(60);
    expect(planned(h)).toBe(0);
    expect(w.wrong).toEqual([]);
    h.sim.setMarkMode(id, "auto");
    const before = h.run(0).arrivals.slice();
    const r = h.run(120);
    expect(planned(h)).toBe(2);
    r.arrivals.forEach((n, k) => expect(n - before[k]).toBeGreaterThanOrEqual(2));
    expect(w.wrong).toEqual([]);
  }, 60_000);

  it("turned round, taken up or put down, or set Always green: planned again; a change of its looks, not", () => {
    let id = -1;
    const h = dispatched(line((_, l) => [out(l.west[1], 1)], (_, s) => (id = s[0])));
    const ends = () => h.dispatcher!.planAhead!.stats.dropped.get("changed") ?? 0;
    h.run(20);
    h.layout.setSignalStyle(id, "semaphore");
    h.run(5);
    expect(ends()).toBe(0);
    let n = 0;
    for (const change of [() => h.layout.turnSignal(id), () => h.sim.setMarkMode(id, "green"), () => h.layout.removeSignal(id)]) {
      change();
      h.run(20);
      expect(ends()).toBe(++n);
      expect(planned(h)).toBe(2);
    }
    expect(broken(h)).toEqual([]);
  }, 60_000);
});

describe("plan ahead with signals: called on", () => {
  it("a signal guarding a line's end lets a train in behind one standing at the end, at red, to turn behind it; no other", () => {
    // (The user's yes, 2026-11-14, as sections' `callOnAt`.)
    const h = dispatched(fuzz(136, 600, true));
    const d = h.dispatcher!;
    let called = 0;
    const was = new Map<number, number>();
    h.afterStep = (run) => {
      for (const s of run.layout.signals())
        for (const t of run.sim.trains()) {
          const key = s.at * 100 + t.id;
          const on = d.calledOn(s.at, t.id);
          if (on && !was.get(key)) {
            called++;
            // (Granted up behind a train right at the line's end; the signal doesn't show clear for it.)
            const mine = d.planAhead!.has.has(t.cars.find((c) => c.kind === "engine")!.id);
            expect(mine).toBe(true);
            expect(d.aspect(s.at)).not.toBe(true);
          }
          was.set(key, on ? 1 : 0);
        }
    };
    h.run(120);
    expect(called).toBeGreaterThan(0);
    expect(broken(h)).toEqual([]);
  }, 60_000);
});
