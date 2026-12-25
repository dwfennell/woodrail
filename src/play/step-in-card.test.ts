/**
 * The dispatcher stepping in on a train that has waited so long it's said stuck (`STARVED_S`), and that it can't free
 * either: its card goes on saying so, not quiet for two minutes more.
 */
import { describe, expect, it } from "vitest";
import own07 from "./bugmaps/reference/own-07-ring-opposite.txt?raw";
import { deserializeWorld, serializeWorld } from "../persist/save";
import { SIM_HZ } from "../sim";
import { loadBugMap } from "./bugmap";
import { runJams } from "./jams";

describe("the dispatcher steps in on a train kept waiting", () => {
  it("own-07, saved at 100 s: said stuck again within 15 s if it still stands", async () => {
    const { mode, world } = await loadBugMap(own07);
    world.economy.useDispatcher(false);
    runJams(world, 100);
    const r = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(world))), { sandbox: mode === "sandbox" });
    if (!r.ok) throw new Error(r.error);
    const { sim, economy } = r.value;
    economy.chooseDispatcher(true);
    let stepped = -1;
    let who: number[] = [];
    for (let i = 0; i < 160 * SIM_HZ; i++) {
      const stuck = [...economy.stalls.engines()];
      sim.tick();
      economy.tick();
      if (stepped < 0 && economy.dispatcher) {
        stepped = i;
        who = stuck.length ? stuck : [...economy.stalls.engines()];
      }
      if (stepped >= 0 && i === stepped + 15 * SIM_HZ) {
        expect(who.length).toBeGreaterThan(0);
        for (const e of who) if (sim.findCar(e)!.train.speed === 0) expect(economy.stalls.stuckOf(e)).not.toBeNull();
        expect(who.some((e) => sim.findCar(e)!.train.speed === 0)).toBe(true);
        return;
      }
    }
    expect.unreachable("it never stepped in");
  }, 120_000);
});
