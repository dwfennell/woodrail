/**
 * Four trains on one main line, run from a plan with the train dispatcher on (`plan-ahead.ts`): own-08 (a branch between
 * two loops) and own-10 (two yards, two loops, a yard's lead too short to turn clear of its points). Without a plan the
 * dispatcher jammed on own-08 (11.7 jams in 30 min to off's 4) and was slow on own-10 (81 stops to off's 94).
 */
import { describe, expect, it } from "vitest";
import own03 from "./bugmaps/reference/own-03-terminus.txt?raw";
import own08 from "./bugmaps/reference/own-08-branch.txt?raw";
import own10 from "./bugmaps/reference/own-10-depots.txt?raw";
import { deserializeWorld, serializeWorld } from "../persist/save";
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

describe("the dispatcher turned on for a railway that's running, loaded with its trains mid-route", () => {
  it("own-03, saved at 610 s: the plan taking over a knot unties it, and is never given up", async () => {
    // (All four stood for good from 50 s on, and no card kept saying so: two of them stopped as their plan's place began,
    // their tails on the points the other two needed, and the plan was dropped and taken up again every 30 s.)
    const { mode, world } = await loadBugMap(own03);
    world.economy.useDispatcher(false);
    // (Its jams cleared, in the same three stretches as the measure that found it.)
    for (const seconds of [100, 230, 280]) runJams(world, seconds);
    const loaded = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(world))), { sandbox: mode === "sandbox" });
    if (!loaded.ok) throw new Error(loaded.error);
    loaded.value.economy.useDispatcher(true);
    const r = runJams(loaded.value, 300);
    const plan = loaded.value.economy.dispatcher!.planAhead!;
    expect(r.jams).toBe(0);
    expect(r.firstBreak).toBeNull();
    expect(r.arrivals).toBeGreaterThanOrEqual(10);
    expect([...plan.stats.dropped]).toEqual([]);
    expect(plan.has.size).toBe(4);
  }, 120_000);
});
