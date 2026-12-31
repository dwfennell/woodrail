/**
 * The dispatcher's code comes after the first download (dispatcher-load.ts): a game that turns it on before the code
 * is there goes on as with it off, and has it once it's fetched; a fetch that fails is tried again, not for ever.
 */
import { afterEach, describe, expect, it } from "vitest";
import own07 from "../play/bugmaps/reference/own-07-ring-opposite.txt?raw";
import { loadBugMap } from "../play/bugmap";
import { runJams } from "../play/jams";
import { SIM_HZ } from "../sim";
import { dispatcherModule, forgetDispatcherForTest, loadDispatcher, restoreDispatcherForTest } from "./dispatcher-load";

const real = dispatcherModule();
afterEach(() => restoreDispatcherForTest(real));

describe("the dispatcher's code, loaded after the first download", () => {
  it("is there in a test from the setup", () => {
    expect(real).not.toBeNull();
  });

  it("useDispatcher(true) before the code is here: off till it's fetched, then on; off again meanwhile stays off", async () => {
    const { world } = await loadBugMap(own07);
    forgetDispatcherForTest();
    world.economy.useDispatcher(true);
    expect(world.economy.dispatcher).toBeNull();
    // (Trains run on meanwhile, sections holding them.)
    runJams(world, 2);
    await loadDispatcher();
    await Promise.resolve();
    expect(world.economy.dispatcher).not.toBeNull();

    const other = (await loadBugMap(own07)).world;
    forgetDispatcherForTest();
    other.economy.useDispatcher(true);
    other.economy.useDispatcher(false);
    await loadDispatcher();
    await Promise.resolve();
    expect(other.economy.dispatcher).toBeNull();
  }, 60_000);

  it("stepping in waits for the code: a stuck train is taken the tick after it's here", async () => {
    const { world } = await loadBugMap(own07);
    const { sim, economy } = world;
    economy.useDispatcher(false);
    forgetDispatcherForTest();
    // (A fetch that hangs till the test lets it through.)
    let arrive!: () => void;
    const fetched = new Promise<NonNullable<typeof real>>((r) => (arrive = () => r(real!)));
    void loadDispatcher(() => fetched);
    economy.chooseDispatcher(true);
    // own-07's trains stand nose to nose within a few minutes: stuck, and nothing steps in.
    let stuckAt = -1;
    for (let i = 0; i < 400 * SIM_HZ && stuckAt < 0; i++) {
      sim.tick();
      economy.tick();
      if (economy.stalls.count > 0) stuckAt = i;
    }
    expect(stuckAt).toBeGreaterThan(0);
    for (let i = 0; i < 5 * SIM_HZ; i++) (sim.tick(), economy.tick());
    expect(economy.dispatcher).toBeNull();
    expect(economy.stalls.count).toBeGreaterThan(0);
    arrive();
    await loadDispatcher();
    for (let i = 0; i < 30 * SIM_HZ && !economy.dispatcher; i++) (sim.tick(), economy.tick());
    expect(economy.dispatcher).not.toBeNull();
  }, 120_000);

  it("a fetch that fails is retried, then left alone for a while, then asked for again", async () => {
    forgetDispatcherForTest();
    let calls = 0;
    let clock = 1000;
    const failing = () => {
      calls++;
      return Promise.reject(new Error("offline"));
    };
    await expect(loadDispatcher(failing, 1, () => clock)).rejects.toThrow("offline");
    expect(calls).toBe(4);
    // (Asked again at once, as a stuck train does every tick: the same answer, no fetch.)
    await expect(loadDispatcher(failing, 1, () => clock)).rejects.toThrow("offline");
    expect(calls).toBe(4);
    expect(dispatcherModule()).toBeNull();
    clock += 31_000;
    await loadDispatcher(() => Promise.resolve(real!), 1, () => clock);
    expect(dispatcherModule()).toBe(real);
  });
});
