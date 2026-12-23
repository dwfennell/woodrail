/**
 * A train standing with its tail over points it trailed through, and the next train on its road (own-12, points 33,
 * the dispatcher off: one stood at a red signal with its last car over the points, the next ran on up to its tail, onto
 * them, and `oneOwner` said two trains on points 33). The router let it: another train's car on the road it takes
 * over them was "the sim's business", and the sim pulls a follower up close behind. Points are never a place to wait:
 * now a train standing over them on that road refuses the ask, and the follower waits short of them, naming it.
 *
 * Here the one standing is parked (its lever off) with its tail over trailing points; a routed train comes up behind
 * it for the stop beyond. It waits short of the points while the parked one stands; sent on, that one runs off to its
 * own stop, the follower follows it through and reaches its stop, and no invariant breaks.
 */
import { describe, expect, it } from "vitest";
import { Sim, SIM_HZ, type Train } from "../sim";
import { appendPiece, connectorRef, getPieceDef, Layout, type PieceTypeId } from "../track";
import { Economy } from "../economy/economy";
import { economyChecks } from "../game/dev-checks";
import type { Break } from "../sim/invariants";

function lay(layout: Layout, ref: number, type: PieceTypeId): number {
  const end = layout.worldConnector(ref, { x: 0, z: 0, heading: 0, y: 0, kind: "peg" });
  const via = getPieceDef(type, false).connectors.findIndex((c) => c.kind !== end.kind);
  return appendPiece(layout, type, false, ref, via);
}
const otherEnd = (layout: Layout, id: number) => [0, 1].map((k) => connectorRef(id, k)).find((r) => layout.joinedConnector(r) === -1)!;

/**
 * a3 – a2 – a1 – switch (in by its straight, out by its stem) – t1 – depot F – t2..t5 – depot M; a spur off the curve.
 * The parked train's front on t1, its tail over the switch; the routed one on a3/a2, for F.
 */
function layout() {
  const layout = new Layout();
  const sw = layout.addPiece("switch", { x: 0, z: 0, heading: 0 });
  const a1 = lay(layout, connectorRef(sw, 1), "straight-216");
  const a2 = lay(layout, otherEnd(layout, a1), "straight-216");
  lay(layout, otherEnd(layout, a2), "straight-216");
  const t1 = lay(layout, connectorRef(sw, 0), "straight-216");
  const f = lay(layout, otherEnd(layout, t1), "depot-farm");
  let e = f;
  for (let i = 0; i < 4; i++) e = lay(layout, otherEnd(layout, e), "straight-216");
  const m = lay(layout, otherEnd(layout, e), "depot-mill");
  lay(layout, connectorRef(sw, 2), "straight-216");
  const sim = new Sim(layout);
  // (Reversed on these pieces, a train's front faces away from the switch: its cars trail back toward a3.)
  const add = (pieceId: number, s: number): Train => {
    const r = sim.addTrain(["engine", "hopper"], { pieceId, pathIndex: 0, reversed: true, s });
    if (r.kind !== "placed") throw new Error("no room");
    return sim.getTrain(sim.trainIds()[sim.trainIds().length - 1])!;
  };
  const parked = add(t1, 60);
  const routed = add(a2, 100);
  const economy = new Economy(layout, sim);
  const farm = economy.addDepot("farm", f);
  const mill = economy.addDepot("mill", m);
  const engine = (t: Train) => sim.getTrain(t.id)!.cars.find((c) => c.kind === "engine")!.id;
  return { layout, sim, economy, sw, a1, f, farm, mill, parked, routed, engine };
}

describe("a train standing with its tail over points it trailed through", () => {
  it("the next train on its road waits short of them, then follows it through to its stop", () => {
    const w = layout();
    const { sim, economy, sw } = w;
    const parked = w.engine(w.parked);
    const routed = w.engine(w.routed);
    expect([...sim.piecesUnder(w.parked.id)]).toContain(sw);
    expect([...sim.piecesUnder(w.routed.id)]).not.toContain(sw);
    const breaks: Break[] = [];
    const checks = economyChecks(economy, { every: 1, onBreak: (b) => breaks.push(b) });
    try {
      economy.setRoute(routed, { stops: [{ depotId: w.farm.id, action: "both" }], next: 0 });
      sim.setLever(routed, 1);
      // (The parked one stands 20 s: the routed one comes up behind it and waits short of the points, never on them.)
      let onPoints = 0;
      let moved = 0;
      for (let i = 0; i < 20 * SIM_HZ; i++) {
        sim.tick();
        economy.tick();
        if ([...sim.piecesUnder(w.routed.id)].includes(sw)) onPoints++;
        if (sim.getTrain(w.routed.id)!.speed > 0) moved++;
      }
      expect(moved).toBeGreaterThan(0);
      expect(onPoints).toBe(0);
      expect(economy.router.waitOf(routed)).toEqual({ kind: "points", pieceId: sw, by: parked });
      expect(sim.getTrain(w.routed.id)!.speed).toBe(0);
      // (Sent on to the mill: it runs off past the farm, and the routed one follows it through to the farm.)
      economy.setRoute(parked, { stops: [{ depotId: w.mill.id, action: "both" }], next: 0 });
      sim.setLever(parked, 1);
      let arrived = false;
      for (let i = 0; i < 40 * SIM_HZ && !arrived; i++) {
        sim.tick();
        economy.tick();
        arrived = !!economy.routeOf(routed)?.at;
      }
      expect(arrived).toBe(true);
      expect(breaks.map((b) => `${b.invariant}: ${b.what}`)).toEqual([]);
    } finally {
      checks.off();
    }
  });
});
