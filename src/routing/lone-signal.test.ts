/**
 * One lone signal (the tray's One way: a single mark facing one way) on a ring. Its block is the whole ring, so a train
 * running round has its own tail in the block ahead of it. The sim let it on past (`Sim.ownBlock`), but showed the
 * signal red to it, and the invariants called each lap a red run (`redRun`) and the train its own second train in the
 * block (`blockOne`). Now a plain block that only the train coming to its signal is in shows green for it (any other
 * train coming to it is still held), and a train's own tail isn't another train in its block.
 *
 * The payoff: the train keeps lapping, its stops served, every invariant holding, the signal passed green; two trains
 * on a ring with one signal (one block) get the stuck card, as a ring with one pair of signals does; and a train put
 * down facing against the signal, with a branch's end to turn at, turns there and never runs against it. Run with
 * sections and with the dispatcher. Seen in the routing cases too (cases.ts, `oneway1`).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Layout } from "../track";
import { TrafficLog } from "../game/traffic";
import { HarnessRun, INVARIANTS } from "./harness";
import { scenarioOf, type Case } from "./cases/cases";

const base = { family: "ring", dir: "same", lines: "one", stops: "ends", place: "spread", length: "normal", signals: "oneway1" } as const;
const lone = (c: Partial<Case> & { topo: string; n: number }): Case => ({ ...base, id: `${c.topo} ${c.n}`, ...c }) as Case;

function run(c: Case, seconds: number) {
  const { scenario, cuts } = scenarioOf(c);
  const r = new HarnessRun(new Layout(), { ...scenario, seconds });
  const traffic = new TrafficLog();
  // (The joint the signal stands on, crossed with it (out of its piece the main way) or against it.)
  let with_ = 0;
  let against = 0;
  let seen = { a: -1, b: -1 };
  r.afterStep = (h) => {
    traffic.observe(h.sim, h.layout);
    const cut = cuts()[0];
    const back = h.layout.joinedConnector(cut);
    const crossed = (traffic as unknown as { crossed: Map<number, number> }).crossed;
    const a = crossed.get(cut) ?? -1;
    const b = crossed.get(back) ?? -1;
    if (a !== seen.a) with_++;
    if (b !== seen.b) against++;
    seen = { a, b };
  };
  const report = r.run(seconds);
  const broke = INVARIANTS.filter((k) => k !== "heldFree" && report.broke[k].count > 0).map((k) => `${k}: ${report.broke[k].first[0]}`);
  // (Each joint crossing is seen twice: front axle and back.)
  return { report, broke, with: Math.floor(with_ / 2), against: Math.floor(against / 2), signalPasses: report.signalPasses };
}

for (const dispatcher of [false, true]) {
  describe(`one lone signal on a ring${dispatcher ? ", the dispatcher on" : ""}`, { timeout: 120_000 }, () => {
    beforeAll(() => {
      HarnessRun.dispatch = dispatcher;
    });
    afterAll(() => {
      HarnessRun.dispatch = false;
    });

    it("one train running with it keeps lapping, through it at green, every invariant holding", () => {
      const r = run(lone({ topo: "ring0", n: 1 }), 300);
      expect(r.broke).toEqual([]);
      expect(r.report.stalls.begun).toBe(0);
      // (A lap is about 22 s: round a dozen times and more in 300 s, a stop at each station every lap.)
      expect(r.with).toBeGreaterThanOrEqual(10);
      expect(r.against).toBe(0);
      expect(r.report.arrivals[0]).toBeGreaterThanOrEqual(2 * 10);
      expect(r.signalPasses).toBeGreaterThanOrEqual(10);
    });

    it("hand-run, the same", () => {
      const r = run(lone({ topo: "ring0", n: 1, lines: "hand" }), 300);
      expect(r.broke).toEqual([]);
      expect(r.with).toBeGreaterThanOrEqual(10);
    });

    it("two trains on it (one block): neither runs a red or shares the block, and they're said stuck for the signals", () => {
      for (const dir of ["same", "opposed"] as const) {
        const r = run(lone({ topo: "ring0", n: 2, dir }), 200);
        expect(r.broke, dir).toEqual([]);
        expect(r.report.stalls.begun, dir).toBeGreaterThan(0);
      }
    });

    it("a ring with a branch, one signal on the ring (a path signal: points in its block): one train and two keep running", () => {
      for (const n of [1, 2]) {
        const r = run(lone({ topo: "branch", n }), 300);
        expect(r.broke, `${n}`).toEqual([]);
        expect(r.report.stalls.begun, `${n}`).toBe(0);
        for (const a of r.report.arrivals) expect(a, `${n}`).toBeGreaterThanOrEqual(8);
      }
    });

    it("a train put down facing against it, a branch's end to turn at: it turns there and only ever runs with the signal", () => {
      const r = run(lone({ topo: "branch", n: 1, stops: "far", place: "against" }), 300);
      expect(r.broke).toEqual([]);
      expect(r.against).toBe(0);
      expect(r.with).toBeGreaterThanOrEqual(5);
      expect(r.report.arrivals[0]).toBeGreaterThanOrEqual(8);
    });
  });
}
