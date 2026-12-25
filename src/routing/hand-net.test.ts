/**
 * A small network with a hand-run train among routed ones, the dispatcher on (`HAND_NET`): sections run all of it, from
 * its first look, as with the dispatcher off (docs/agents/reports/2026-12-24-dispatcher-default-ready.md).
 */
import { describe, expect, it } from "vitest";
import { INVARIANTS } from "../sim/invariants";
import { Layout } from "../track";
import { HarnessRun } from "./harness";
import { fuzz } from "./scenarios";

function make(seed: number, signals: boolean, on: boolean): HarnessRun {
  const was = HarnessRun.dispatch;
  HarnessRun.dispatch = on;
  try {
    return new HarnessRun(new Layout(), fuzz(seed, 600, signals));
  } finally {
    HarnessRun.dispatch = was;
  }
}

describe("a small network with a hand-run train, the dispatcher on", () => {
  // (Each stalled with the dispatcher on and not off: 92 without signals, 148 with. 66 with signals: aside-one-way.test.ts.)
  for (const [seed, signals] of [[92, false], [66, false], [148, true]] as const)
    it(`fuzz ${seed}${signals ? " with signals" : ""}: the same run as with it off`, () => {
      const off = make(seed, signals, false).run(600);
      const h = make(seed, signals, true);
      const on = h.run(600);
      expect(on.stalls.begun).toBe(0);
      expect(on.arrivals).toEqual(off.arrivals);
      expect(on.trajectory).toBe(off.trajectory);
      expect(INVARIANTS.filter((i) => on.broke[i].count > 0)).toEqual([]);
      expect([...h.dispatcher!.heldEngines()]).toEqual([]);
    }, 60_000);

  it("the hand-run train put away: the routed ones are the dispatcher's again, and never both's", () => {
    const h = make(92, false, true);
    h.run(60);
    const routed = h.engines.slice(1);
    for (const e of routed) expect(h.dispatcher!.released(e)).toBe(true);
    const before = h.run(0).arrivals.slice();
    h.putAway(0);
    h.run(5);
    for (const e of routed) expect(h.dispatcher!.released(e)).toBe(false);
    const r = h.run(240);
    for (const k of [1, 2]) expect(r.arrivals[k] - before[k]).toBeGreaterThanOrEqual(5);
    expect(r.broke.twoOwners.count).toBe(0);
    expect(INVARIANTS.filter((i) => r.broke[i].count > 0)).toEqual([]);
  }, 60_000);

  it("all routed: not sections'", () => {
    const h = make(22, false, true);
    h.run(30);
    for (const e of h.engines) expect(h.dispatcher!.released(e)).toBe(false);
  }, 60_000);
});
