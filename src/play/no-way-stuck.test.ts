/**
 * A train standing where no track leads on to its next stop, the train dispatcher on (`TrainIntent.noWay`): said to be
 * stuck, as any other that stands for good, and so are the trains waiting on it (own-12, where a line's train is put down
 * past its stop, facing away). Before, its card only said it waited, and it stood 30 min unsaid (`standstill`, 3 seeds of 3).
 */
import { describe, expect, it } from "vitest";
import { engineStatus } from "../game/engine-status";
import own12 from "./bugmaps/reference/own-12-big.txt?raw";
import { loadBugMap } from "./bugmap";

async function at(seconds: number, on: boolean) {
  const { world } = await loadBugMap(own12);
  world.economy.useDispatcher(on);
  for (let i = 0; i < seconds * 120; i++) {
    world.sim.tick();
    world.economy.tick();
  }
  const { sim, economy } = world;
  const engines = [...sim.trains()].map((t) => t.cars.find((c) => c.kind === "engine")!.id);
  return { sim, economy, lost: engines.filter((e) => economy.traffic.intentOf(e).noWay), engines };
}

describe("a train with no track on to its stop, the dispatcher on", () => {
  it("is said stuck, naming the stop, within seconds; a train behind it is stuck in its way", async () => {
    const { sim, economy, lost, engines } = await at(45, true);
    expect(lost.length).toBeGreaterThan(0);
    for (const e of lost) {
      expect(economy.stalls.stuckOf(e)).toEqual({ kind: "no-way" });
      expect(engineStatus(sim, economy, e, (d) => `depot ${d}`)).toMatch(/^Stuck: no track it can take leads to .+ from here$/);
    }
    const behind = engines.filter((e) => {
      const why = economy.stalls.stuckOf(e);
      return why?.kind === "in-way" && lost.includes(why.by);
    });
    expect(behind.length).toBeGreaterThan(0);
  }, 60_000);

  it("off, none is: it runs on as the points lie", async () => {
    const { economy, engines, lost } = await at(45, false);
    expect(lost).toEqual([]);
    expect(engines.some((e) => economy.stalls.stuckOf(e)?.kind === "no-way")).toBe(false);
  }, 60_000);
});
