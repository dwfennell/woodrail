import { describe, expect, it } from "vitest";
import { appendPiece, connectorRef, Layout } from "../track";
import { Sim, SIM_HZ } from "./sim";
import { Economy } from "../economy/economy";
import { chain } from "../economy/loop-fixtures";
import { economyChecks, economyWorld } from "../game/dev-checks";
import { Invariants } from "./invariants";

/** Straights, a switch (its branch a spur), straights: no trains. */
function world() {
  const L = new Layout();
  const ids = chain(L, ["straight-216", "straight-216", "switch", "straight-216", "buffer-turnback"]);
  appendPiece(L, "buffer-turnback", false, connectorRef(ids[0], 0));
  chain(L, ["straight-216", "buffer-turnback"], connectorRef(ids[2], 2));
  const sim = new Sim(L);
  const economy = new Economy(L, sim);
  return { L, sim, economy, sw: ids[2] };
}

describe("the invariants on an economy (src/sim/invariants.ts, src/game/dev-checks.ts)", () => {
  it("pinned: a lever tap on pinned points is the player's (a pin keeps routes off them), not a break; any other throw is", () => {
    const w = world();
    const checks = economyChecks(w.economy);
    w.L.setPinned(w.sw, true);
    for (let i = 0; i < 60; i++) {
      w.sim.tick();
      w.economy.tick();
    }
    expect("ok" in w.economy.router.lever(w.sw)).toBe(true);
    for (let i = 0; i < 60; i++) {
      w.sim.tick();
      w.economy.tick();
    }
    expect(checks.summary()).toBe("");
    w.L.setSwitchState(w.sw, w.L.switchState(w.sw) === 0 ? 1 : 0);
    expect(checks.broke.pinned.count).toBe(1);
    expect(checks.broke.pinned.first[0]).toMatch(new RegExp(`pinned points ${w.sw} thrown to`));
    checks.off();
  });

  it("checks nothing once off, and the layout's own setSwitchState is back", () => {
    const w = world();
    const own = w.L.setSwitchState;
    const checks = economyChecks(w.economy);
    expect(w.L.setSwitchState).not.toBe(own);
    checks.off();
    expect(w.L.setSwitchState).toBe(own);
    expect(w.economy.checker).toBeNull();
  });
});

describe("wrongRoad", () => {
  /**
   * Points whose stem runs on `stem` to a buffer trains turn back at; a train on the branch heading for the stem, or on
   * the stem heading out. Its way is always the main road.
   */
  function run(from: "stem" | "branch", stem: "straight-54" | "straight-216", seconds: number) {
    const L = new Layout();
    const sw = L.addPiece("switch", { x: 0, z: 0, heading: 0 });
    const main = appendPiece(L, "straight-216", false, connectorRef(sw, 1));
    const [branch] = chain(L, ["straight-216", "straight-216", "straight-216"], connectorRef(sw, 2));
    const end = appendPiece(L, stem, false, connectorRef(sw, 0));
    appendPiece(L, "buffer-turnback", false, connectorRef(end, 1));
    L.setSwitchState(sw, 1);
    const sim = new Sim(L);
    const economy = new Economy(L, sim);
    // (Both chains are laid outward from the points: toward them is back along their pieces.)
    const placed = sim.addTrain(["engine", "timber"], { pieceId: from === "stem" ? end : branch, pathIndex: 0, reversed: true, s: 180 });
    if (placed.kind !== "placed") throw new Error("no room");
    const train = () => sim.getTrain(sim.trainIds()[0])!;
    const engine = train().cars[0].id;
    sim.setLever(engine, 1);
    const checks = new Invariants({ ...economyWorld(economy), routed: () => true, target: () => main, steerHint: () => ({ aim: main, follow: (p: number, path: number) => p === sw && path === 0 }) as never });
    let turnedOnPoints = false;
    for (let i = 0; i < seconds * SIM_HZ && !turnedOnPoints; i++) {
      sim.tick();
      checks.check();
      turnedOnPoints = checks.turns.lineEnd > 0 && train().bogies[0].pieceId === sw;
    }
    return { checks, turnedOnPoints };
  }

  it("a train that turns round at a buffer with its tail on points hasn't taken a road there", () => {
    const { checks, turnedOnPoints } = run("branch", "straight-54", 20);
    expect(turnedOnPoints).toBe(true);
    expect(checks.broke.wrongRoad.first).toEqual([]);
  });

  it("a train that runs onto points and takes the road that isn't its way has", () => {
    const { checks } = run("stem", "straight-216", 5);
    expect(checks.broke.wrongRoad.count).toBe(1);
  });
});
