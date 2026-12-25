/**
 * Fuzz seeds whose invariant breaks with the dispatcher on were fixed by the dispatcher clean-up
 * (docs/agents/reports/2026-12-12-dispatcher-clean.md), each run on the routing harness with the dispatcher on, every
 * invariant checked (heldFree too), past the time its first break came on main:
 *
 * - **4, 37 (`DEAD_COME`, the move ending mid-line):** refused at a line's mouth for the train turning in the far dead
 *   end, while its own turn, in the near one, was free: on to that later place (`onPast`).
 * - **21, 34 (`DEAD_COME`, a loop's other road):** held short of a loop for the train coming back from the line end
 *   beyond, its way planned by the road this one took, the other road free (`backMeets`); 21 also a merge at points read
 *   as head on.
 * - **19 (`DEAD_COME` past a turn):** three dead ends off one set of points; the far train's way back walked on past its
 *   own next turn, into the stub both needed to turn in.
 * - **18 (a stale grant):** a hand-run train held by sections for the routed train's grant through points it had left
 *   behind (`grantedWay` from its front on).
 * - **22 (the loop knot):** a loop's last road kept for the train coming the other way (`lastRoadBy`).
 * - **79 (`DEAD_BACK` behind):** two trains on a line with no points; the one in front held for the one behind (it now
 *   stalls, as it must: two routed trains, no passing place, the user's decision 4).
 * - **89 (head on both ways):** two trains bound for one stop in a loop's road from either side, each refused for the
 *   other.
 * - **171 (sections reading a stale move):** a hand-run train held a minute by sections for a dead end they took as
 *   claimed by the routed train's long-gone move (`moveOn`, `slotUser`).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Layout } from "../track";
import { HarnessRun, INVARIANTS } from "./harness";
import { fuzz } from "./scenarios";

const SEEDS: { seed: number; seconds: number }[] = [
  { seed: 4, seconds: 60 },
  { seed: 18, seconds: 60 },
  { seed: 19, seconds: 60 },
  { seed: 21, seconds: 90 },
  { seed: 22, seconds: 90 },
  { seed: 34, seconds: 60 },
  { seed: 37, seconds: 60 },
  { seed: 79, seconds: 60 },
  { seed: 89, seconds: 90 },
  { seed: 171, seconds: 120 },
];

describe("dispatcher on: fuzz seeds the clean-up fixed", { timeout: 120_000 }, () => {
  let was: typeof HarnessRun.dispatch = false;
  beforeEach(() => {
    was = HarnessRun.dispatch;
    HarnessRun.dispatch = true;
  });
  afterEach(() => {
    HarnessRun.dispatch = was;
  });

  for (const { seed, seconds } of SEEDS)
    it(`seed ${seed}: no invariant broken in ${seconds} s`, () => {
      const r = new HarnessRun(new Layout(), { ...fuzz(seed, seconds), heldFree: true }).run(seconds);
      const broke = INVARIANTS.filter((k) => r.broke[k].count > 0).map((k) => `${k}: ${r.broke[k].first[0]}`);
      expect(broke).toEqual([]);
    });

  it("seed 89: both trains bound for the loop's stop get there (no stand-off)", () => {
    const r = new HarnessRun(new Layout(), { ...fuzz(89, 300), heldFree: true }).run(300);
    expect(Math.min(...r.arrivals)).toBeGreaterThanOrEqual(5);
  });

  it("seed 22, 600 s: no stall (the loop knot)", () => {
    const r = new HarnessRun(new Layout(), { ...fuzz(22, 600), heldFree: true }).run(600);
    expect(r.stalls.begun).toBe(0);
    expect(Math.min(...r.arrivals)).toBeGreaterThanOrEqual(5);
  });
});
