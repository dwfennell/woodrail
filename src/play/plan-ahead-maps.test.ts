/**
 * Four trains on one main line, run from a plan with the train dispatcher on (`plan-ahead.ts`): own-08 (a branch between
 * two loops) and own-10 (two yards, two loops, a yard's lead too short to turn clear of its points). Without a plan the
 * dispatcher jammed on own-08 (11.7 jams in 30 min to off's 4) and was slow on own-10 (81 stops to off's 94).
 */
import { describe, expect, it } from "vitest";
import own08 from "./bugmaps/reference/own-08-branch.txt?raw";
import own10 from "./bugmaps/reference/own-10-depots.txt?raw";
import { loadBugMap } from "./bugmap";
import { runJams } from "./jams";

describe("four trains on one main line, the dispatcher on: all run from a plan, none jams", () => {
  // (`least`: stops in 10 min; 30 min make about 108 and 96. `from`: when at the latest its plan runs it (s): own-10's trains
  // are run by the dispatcher till all four stand where the plan's coarser places are, about 3 min.)
  for (const [name, text, least, from] of [["own-08", own08, 30, 60], ["own-10", own10, 26, 240]] as const)
    it(name, async () => {
      const { world } = await loadBugMap(text);
      world.economy.useDispatcher(true);
      const r = runJams(world, 600);
      const plan = world.economy.dispatcher!.planAhead!;
      expect(r.jams).toBe(0);
      expect(r.firstBreak).toBeNull();
      expect(plan.has.size).toBe(4);
      expect(plan.stats.seconds).toBeGreaterThan(600 - from);
      expect(plan.stats.graphStates).toBeLessThanOrEqual(24_000);
      expect(r.arrivals).toBeGreaterThanOrEqual(least);
    }, 120_000);
});
