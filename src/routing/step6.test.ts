import { describe, expect, it } from "vitest";
import { Layout } from "../track";
import { deadEndsOf } from "./dead-ends";
import { HarnessRun } from "./harness";
import { fuzz, heldOnPoints, ringLeverReversed, ringRoutedAmongHandRun, ringTwoHandRun, twoFollowing } from "./scenarios";
import { INVARIANTS } from "../sim/invariants";

/**
 * Routing redesign step 6 (docs/superpowers/specs/2026-11-07-routing-redesign.md §4.6): one train per line end in a
 * dead end that branches, closer following on single track, and the declared one-way cover (rule 3).
 */
const broken = (h: { checks: { broke: Record<string, { count: number; first: string[] }> } }) => INVARIANTS.filter((i) => h.checks.broke[i].count > 0).map((i) => `${i}: ${h.checks.broke[i].first[0]}`);

describe("step 6: a dead end that branches takes a train per line end (§3.9 changed)", () => {
  it("fuzz seed 22: a train turns in the free line end while another stands in the other; more stops, nothing broken", () => {
    const layout = new Layout();
    const h = new HarnessRun(layout, { ...fuzz(22, 600), heldFree: true });
    const ends = deadEndsOf(layout);
    // (Ticks with two trains in one dead end at once, in different line ends.)
    let both = 0;
    h.afterStep = (run) => {
      if (run.tick % 60) return;
      const by = new Map<number, number>();
      for (const id of run.sim.trainIds()) {
        const t = run.sim.getTrain(id)!;
        const r = ends.regionOf.get(t.bogies[0].pieceId);
        if (r !== undefined && t.bogies.every((x) => ends.regionOf.get(x.pieceId) === r)) by.set(r, (by.get(r) ?? 0) + 1);
      }
      if ([...by.values()].some((n) => n >= 2)) both++;
    };
    const report = h.run(600);
    expect(both).toBeGreaterThan(0);
    expect(broken(h)).toEqual([]);
    // (Main, one train in the whole dead end: 16/9/17 = 42 stops.)
    const stops = report.arrivals.reduce((x, y) => x + y, 0);
    expect(stops).toBeGreaterThanOrEqual(48);
  }, 120_000);
});


describe("step 6: two trains of a line going the same way on two-way single track", () => {
  // (Following on two-way track was tried (FOLLOW2, behind a train going on past the way): a loop holds two trains only
  // to pass, so the one behind still waited for the next loop, and on rowan-1 it let a train into a signal's block with
  // one in it (blockOne). Two-way single track stays slot to slot: §3.3.)
  it("both run, nothing broken", () => {
    const h = new HarnessRun(new Layout(), twoFollowing);
    const r = h.run(300);
    expect(broken(h)).toEqual([]);
    expect(r.arrivals.every((n) => n >= 3), r.arrivals.join("/")).toBe(true);
  }, 120_000);
});

describe("step 6: a held train steps clear of the points under it (§6 F5)", () => {
  it("put down with its tail over a loop's points, held for a parked train, it steps on clear of them", () => {
    const h = new HarnessRun(new Layout(), heldOnPoints);
    h.run(30);
    const first = h.sim.getTrain(h.sim.findCar(h.engines[0])!.train.id)!;
    const points = (id: number) => h.layout.getPiece(id)!.type === "switch";
    expect(first.bogies.some((b) => points(b.pieceId))).toBe(false);
    expect(h.sections.clearedPoints).toBeGreaterThan(0);
    expect(broken(h)).toEqual([]);
  });
});

/** Each train's front pieces come onto, over a run (how far it got round). */
function frontMoves(h: HarnessRun): number[] {
  const last = new Map<number, number>();
  const moves = h.engines.map(() => 0);
  h.afterStep = (run) => {
    run.engines.forEach((e, k) => {
      const t = run.sim.findCar(e)?.train;
      if (!t) return;
      const p = t.bogies[0].pieceId;
      if (last.get(e) !== p) moves[k]++;
      last.set(e, p);
    });
  };
  return moves;
}

for (const dispatch of [false, true])
  describe(`step 6: hand-run trains on a ring keep circling (the points as they lie are their way), dispatcher ${dispatch ? "on" : "off"}`, () => {
    const run = (sc: typeof ringTwoHandRun, seconds: number) => {
      const was = HarnessRun.dispatch;
      HarnessRun.dispatch = dispatch;
      try {
        const h = new HarnessRun(new Layout(), sc);
        const moves = frontMoves(h);
        const r = h.run(seconds);
        return { h, r, moves };
      } finally {
        HarnessRun.dispatch = was;
      }
    };
    it("two hand-run trains round a ring with one loop: both go round, never stuck", () => {
      const { h, r, moves } = run(ringTwoHandRun, 300);
      // (The ring is 19 pieces: 3 laps or more each in 5 minutes.)
      for (const m of moves) expect(m).toBeGreaterThan(3 * 19);
      expect(r.stalls.begun).toBe(0);
      expect(broken(h)).toEqual([]);
    }, 60_000);
    it("a routed train among hand-run ones: all go round", () => {
      const { h, moves } = run(ringRoutedAmongHandRun, 300);
      for (const m of moves) expect(m).toBeGreaterThan(3 * 19);
      expect(broken(h)).toEqual([]);
    }, 60_000);
    it("a hand-run train's lever reversed while trains follow it: nothing runs into anything", () => {
      const { h } = run(ringLeverReversed, 300);
      // (The player's reversal mid-ring is theirs: the trains may stand, said stuck. Never two on one piece, or a
      // train let go into one standing nose to nose with it.)
      const b = broken(h).filter((x) => !x.startsWith("deadlock") && !x.startsWith("midTurn"));
      expect(b).toEqual([]);
    }, 60_000);
  });
