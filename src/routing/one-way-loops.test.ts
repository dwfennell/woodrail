/**
 * One-way signals at a passing loop, dispatcher off (issue #98; the user, 2026-12-05: "I would rather trains never went
 * the opposite way against a one-way switch"): with its own road taken, a routed train was sent by the loop's other road,
 * against the signal on it, when it had only to wait. By sections choosing a loop's road, and by the way out of a dead end
 * (`mouthWay`). Checked by where its front goes, and by `watchSignals` against the router's own plan.
 */
import { describe, expect, it } from "vitest";
import { chain, loopOn } from "../economy/loop-fixtures";
import { topologyOf } from "../economy/waiting-points";
import type { CarKind } from "../sim";
import { appendPiece, connectorRef, Layout, pieceOfRef } from "../track";
import { HarnessRun, INVARIANTS, type Report, type ScriptedEvent, type TrainSpec } from "./harness";
import { watchSignals, type SignalWatch } from "./plan-signal-watch";
import { fuzz } from "./scenarios";

const S = "straight-216";
const CARS: CarKind[] = ["engine", "timber", "timber"];

interface Line {
  a: number;
  b: number;
  west: number[];
  main: number[];
  side: number[];
  east: number[];
}

/** A ═ loop ═ B, on a new layout; `signals`: joint ends to lay one at. */
function lay(layout: Layout, signals: (l: Line) => number[]): Line {
  const west = chain(layout, ["station", S, S, S]);
  appendPiece(layout, "buffer-turnback", false, connectorRef(west[0], 0));
  const l = loopOn(layout, connectorRef(west[3], 1), [S, S], [S]);
  const east = chain(layout, [S, S, S, "station"], connectorRef(l.s2, 0));
  appendPiece(layout, "buffer-turnback", false, connectorRef(east[3], 1));
  const at: Line = { a: west[0], b: east[3], west, main: l.main, side: l.side, east };
  for (const ref of signals(at)) layout.addSignal(ref);
  return at;
}

/** Run it with the dispatcher off: its report, the signals passed, and which joints fronts crossed ("6>7"), when first. */
function run(signals: (l: Line) => number[], trains: (l: Line) => TrainSpec[], seconds: number): { r: Report; w: SignalWatch; l: Line; crossed: Map<string, number> } {
  const was = HarnessRun.dispatch;
  HarnessRun.dispatch = false;
  try {
    let l!: Line;
    const h = new HarnessRun(new Layout(), {
      name: "a loop with a one-way signal",
      seconds,
      build: (layout) => {
        l = lay(layout, signals);
        return { trains: trains(l) };
      },
    });
    const w = watchSignals(h);
    const crossed = new Map<string, number>();
    const front = new Map<number, number>();
    const watch = h.afterStep!;
    h.afterStep = (x) => {
      watch(x);
      for (const e of x.engines) {
        const t = x.sim.findCar(e)?.train;
        if (!t) continue;
        const p = (t.speed >= 0 ? t.bogies[0] : t.bogies[t.bogies.length - 1]).pieceId;
        const k = `${front.get(e)}>${p}`;
        if (front.get(e) !== p && !crossed.has(k)) crossed.set(k, x.tick / 120);
        front.set(e, p);
      }
    };
    return { r: h.run(seconds), w, l, crossed };
  } finally {
    HarnessRun.dispatch = was;
  }
}
const out = (p: number, c: number) => connectorRef(p, c);
const against = (w: SignalWatch) => w.wrong.filter((x) => x.includes("one-way"));
const broken = (r: Report) => INVARIANTS.filter((i) => r.broke[i].count > 0).map((i) => `${i}: ${r.broke[i].first[0]}`);
const shuttle = (l: Line): TrainSpec[] => [
  { pieceId: l.west[2], stops: [l.a, l.b], next: 1, line: 1, cars: CARS },
  { pieceId: l.east[1], reversed: true, stops: [l.a, l.b], next: 0, line: 1, cars: CARS },
];

describe("a loop with a one-way signal on one road (dispatcher off)", { timeout: 60_000 }, () => {
  // A ═ loop ═ loop ═ B. The second loop's main road is for trains going west. A train in the first loop is bound for B,
  // its own way the second loop's side road, which is taken: before, it was sent by the main road, against the signal.
  const twoLoops = (others: (a: number, far: { side: number[] }, east: number[]) => TrainSpec[], events: ScriptedEvent[] = []) => {
    const was = HarnessRun.dispatch;
    HarnessRun.dispatch = false;
    try {
      let near!: number[];
      let far!: { main: number[]; side: number[] };
      const h = new HarnessRun(new Layout(), {
        name: "two loops, a one-way signal on a road of the second",
        seconds: 200,
        build: (layout) => {
          const west = chain(layout, ["station", S, S, S]);
          appendPiece(layout, "buffer-turnback", false, connectorRef(west[0], 0));
          const l1 = loopOn(layout, connectorRef(west[3], 1), [S, S], [S]);
          const mid = chain(layout, [S, S], connectorRef(l1.s2, 0));
          const l2 = loopOn(layout, connectorRef(mid[1], 1), [S, S], [S]);
          const east = chain(layout, [S, S, S, "station"], connectorRef(l2.s2, 0));
          appendPiece(layout, "buffer-turnback", false, connectorRef(east[3], 1));
          layout.addSignal(out(l2.main[1], 0));
          near = l1.main;
          far = l2;
          return { trains: [{ pieceId: near[0], stops: [west[0], east[3]], next: 1, line: 1, cars: CARS }, ...others(west[0], far, east)], events };
        },
      });
      const w = watchSignals(h);
      const watch = h.afterStep!;
      const first = h.engines[0];
      const seen = { wrongRoad: false, waited: 0, turned: 0, wentAt: -1 };
      h.afterStep = (x) => {
        watch(x);
        const t = x.sim.findCar(first)!.train;
        // (Held for its road, it never turns back: a train turns only where the track ends.)
        for (const e of x.engines) {
          const turn = x.sim.findCar(e)?.train.lastTurn;
          if (turn) expect(turn.cause).toBe("buffer");
        }
        if (seen.wentAt < 0 && t.lastTurn) seen.turned++;
        const on = (ps: number[]) => t.bogies.some((b) => ps.includes(b.pieceId));
        if (seen.wentAt >= 0) return;
        if (t.speed === 0 && on(near)) seen.waited++;
        if (on(far.main)) seen.wrongRoad = true;
        if (on(far.side)) seen.wentAt = x.tick / 120;
      };
      const r = h.run(200);
      expect(seen.wrongRoad).toBe(false);
      expect(seen.waited).toBeGreaterThan(0);
      expect(seen.turned).toBe(0);
      expect(against(w)).toEqual([]);
      expect(broken(r)).toEqual([]);
      return { r, wentAt: seen.wentAt };
    } finally {
      HarnessRun.dispatch = was;
    }
  };

  it("its own road merely busy, with a train coming the other way: it waits in the loop before, then goes by its own road", () => {
    // (That one has a stop on the side road.)
    const { r, wentAt } = twoLoops((a, far, east) => [{ pieceId: east[0], reversed: true, stops: [far.side[1], a], next: 0, line: 1, cars: CARS }]);
    expect(wentAt).toBeGreaterThan(0);
    expect(r.stalls.begun).toBe(0);
    expect(Math.min(...r.arrivals), r.arrivals.join("/")).toBeGreaterThanOrEqual(3);
  });

  it("a train put down on its own road, on no line: it waits for it to be taken away, then goes by its own road", () => {
    const { r, wentAt } = twoLoops((a, far, east) => [
      { pieceId: a, reversed: true, stops: [a, east[3]], next: 1, line: 1, cars: CARS },
      { pieceId: far.side[1], lever: 0, cars: ["engine"] },
    ], [{ at: 40, do: (h) => h.putAway(2) }]);
    expect(wentAt).toBeGreaterThan(40);
    expect(Math.min(r.arrivals[0], r.arrivals[1]), r.arrivals.join("/")).toBeGreaterThanOrEqual(3);
  });

  it("two trains each way: each keeps to its own road and they pass, none against the signal, both delivering", () => {
    for (const road of ["main", "side"] as const) {
      const { r, w, l, crossed } = run((x) => [out(x[road][1], 0)], shuttle, 300);
      expect(crossed.has(`${l[road][0]}>${l[road][1]}`), road).toBe(false);
      expect(against(w), road).toEqual([]);
      expect(r.stalls.begun, road).toBe(0);
      expect(Math.min(...r.arrivals), `${road}: ${r.arrivals.join("/")}`).toBeGreaterThanOrEqual(6);
      expect(broken(r), road).toEqual([]);
    }
  });

  it("a closed ring of waits: each stands for the other's place, so one crosses against the signal, once, and both run", () => {
    // (Each road one way. A train put down on the road for trains going west faces east, for B; the one standing at B wants
    // that road. Neither can ever go unless one takes the other road, against its signal.)
    const { r, w } = run(
      (x) => [out(x.main[1], 0), out(x.side[1], 1)],
      (x) => [
        { pieceId: x.main[1], stops: [x.a, x.b], next: 1, line: 1, cars: CARS },
        { pieceId: x.east[2], reversed: true, stops: [x.a, x.b], next: 0, line: 1, cars: CARS },
      ],
      300,
    );
    expect(w.against).toBe(1);
    expect(r.stalls.begun).toBe(0);
    expect(Math.min(...r.arrivals), r.arrivals.join("/")).toBeGreaterThanOrEqual(6);
    expect(broken(r)).toEqual([]);
  });

  it("a hand-run train among them: the two pass, neither ever stands for good", () => {
    // (The points at A's end lie for the main road, signed against it: thrown for it.)
    const { r } = run((x) => [out(x.main[1], 0)], (x) => [{ pieceId: x.west[1], cars: CARS }, shuttle(x)[1]], 240);
    expect(r.stalls.begun).toBe(0);
    expect(r.turns[0].buffer).toBeGreaterThan(3);
    expect(r.arrivals[1]).toBeGreaterThan(3);
    expect(broken(r)).toEqual([]);
  });

  it("no other way: a lone signal on the single line, or one on each road the same way, is still run against", () => {
    for (const signals of [(x: Line) => [out(x.west[2], 1)], (x: Line) => [out(x.main[1], 0), out(x.side[1], 0)]]) {
      const { r, w } = run(signals, shuttle, 300);
      expect(w.against).toBeGreaterThan(2);
      expect(against(w)).toEqual([]);
      expect(r.stalls.begun).toBe(0);
      expect(Math.min(...r.arrivals), r.arrivals.join("/")).toBeGreaterThanOrEqual(6);
    }
  });

  // (Out of a line end (`mouthWay`): 10, 32, 186; into a loop: 5, 113, 194. 170: a train at its stop on the road the other
  // is kept to, which waits for it: the other goes by the free road, no signal against it. Each: the fewest stops a train makes.)
  for (const [seed, least] of [[5, 7], [10, 7], [32, 6], [113, 3], [170, 7], [186, 4], [194, 4]] as const)
    it(`fuzz ${seed} with signals: none against a one-way signal another way avoids, and every train keeps coming to its stops`, () => {
      const was = HarnessRun.dispatch;
      HarnessRun.dispatch = false;
      try {
        const h = new HarnessRun(new Layout(), fuzz(seed, 600, true));
        const w = watchSignals(h);
        const r = h.run(200);
        expect(against(w)).toEqual([]);
        expect(r.stalls.begun).toBe(0);
        expect(Math.min(...r.arrivals), r.arrivals.join("/")).toBeGreaterThanOrEqual(least);
        expect(broken(r)).toEqual([]);
      } finally {
        HarnessRun.dispatch = was;
      }
    });
});

describe("a loop's roads by its one-way signals (`topologyOf`)", () => {
  const loopOf = (signals: (l: Line) => number[]) => {
    const layout = new Layout();
    const l = lay(layout, signals);
    const t = topologyOf(layout, 268);
    const main = t.slotOf.get(l.main[0]);
    const name = (r: number) => (r === -1 ? "-" : r === main ? "main" : "side");
    // (From A's end first.)
    const flip = t.loops[0] && pieceOfRef(layout.joinedConnector(connectorRef(l.west[3], 1))) !== t.loops[0].a;
    const lp = t.loops[0];
    if (!lp) return null;
    const both = [lp.into.map((x) => x.map(name).sort()), lp.left.map(name)] as const;
    return flip ? { into: [...both[0]].reverse(), left: [...both[1]].reverse() } : { into: both[0], left: both[1] };
  };
  it("each end its own road, wherever on the road the signal stands", () => {
    for (const s of [(l: Line) => out(l.main[0], 0), (l: Line) => out(l.main[1], 0)]) expect(loopOf((l) => [s(l)])).toEqual({ into: [["side"], ["main"]], left: ["-", "side"] });
  });
  it("no signals, a pair, or both roads the same way: either road, as before", () => {
    const either = { into: [["main", "side"], ["main", "side"]], left: ["-", "-"] };
    expect(loopOf(() => [])).toEqual(either);
    expect(loopOf((l) => [out(l.main[0], 1), out(l.main[1], 0)])).toEqual(either);
    expect(loopOf((l) => [out(l.main[1], 0), out(l.side[1], 0)])).toEqual(either);
  });
  it("one road shut both ways: no passing place", () => {
    expect(loopOf((l) => [out(l.main[0], 0), out(l.main[1], 1)])).toBeNull();
  });
});
