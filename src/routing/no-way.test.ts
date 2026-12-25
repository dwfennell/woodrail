/**
 * A routed train at facing points where no way on leads to its stop (`planWay` −1; on own-12-big, a train of a line
 * sections don't manage, its stop out of reach that way round): it goes on over them as they lie, and asks for them so,
 * as a hand-run train's way is booked. Before, the router's walk asked for nothing there, and the train ran onto points
 * still locked for the train ahead (own-12-big's `lockRun` at points 79, 2026-12-11 routing step 9 report).
 *
 * The layout: a trunk into a switch lying straight, on to depot A; its curve to depot B. A hand-run train stands on the
 * straight beyond the switch, lever off. A routed train for A closes up behind it and stands with its last axle just off
 * the switch, its last car still over it (its lock holds them till the car is off). Behind it a routed train whose stop
 * is on track joined to none of this: no way leads there.
 */
import { describe, expect, it } from "vitest";
import { Sim, SIM_HZ } from "../sim";
import { appendPiece, connectorRef, getPieceDef, Layout, type PieceTypeId } from "../track";
import { Economy } from "../economy/economy";
import { economyChecks } from "../game/dev-checks";

function lay(layout: Layout, ref: number, type: PieceTypeId): number {
  const end = layout.worldConnector(ref, { x: 0, z: 0, heading: 0, y: 0, kind: "peg" });
  const via = getPieceDef(type, false).connectors.findIndex((c) => c.kind !== end.kind);
  return appendPiece(layout, type, false, ref, via);
}
const otherEnd = (layout: Layout, id: number) => [0, 1].map((k) => connectorRef(id, k)).find((r) => layout.joinedConnector(r) === -1)!;

function run(seconds: number) {
  const layout = new Layout();
  const t0 = layout.addPiece("straight-216", { x: 0, z: 0, heading: 0 });
  const t1 = lay(layout, connectorRef(t0, 1), "straight-216");
  const t2 = lay(layout, otherEnd(layout, t1), "straight-216");
  const sw = lay(layout, otherEnd(layout, t2), "switch");
  let at = lay(layout, connectorRef(sw, 1), "straight-216");
  const a1 = at;
  const a2 = (at = lay(layout, otherEnd(layout, at), "straight-216"));
  for (let i = 0; i < 2; i++) at = lay(layout, otherEnd(layout, at), "straight-216");
  const a = lay(layout, otherEnd(layout, at), "depot-farm");
  const b1 = lay(layout, connectorRef(sw, 2), "straight-216");
  const b = lay(layout, otherEnd(layout, b1), "depot-mill");
  // (Its stop: a depot joined to nothing.)
  const far = layout.addPiece("depot-mill", { x: 5000, z: 5000, heading: 0 });
  const sim = new Sim(layout);
  const hand = sim.addTrain(["engine", "hopper"], { pieceId: a2, pathIndex: 0, reversed: false, s: 200 });
  const lead = sim.addTrain(["engine", "hopper", "hopper"], { pieceId: t2, pathIndex: 0, reversed: false, s: 200 });
  const lost = sim.addTrain(["engine", "hopper"], { pieceId: t1, pathIndex: 0, reversed: false, s: 100 });
  if (hand.kind !== "placed" || lead.kind !== "placed" || lost.kind !== "placed") throw new Error("no room");
  const economy = new Economy(layout, sim);
  const depotA = economy.addDepot("farm", a);
  economy.addDepot("mill", b);
  const depotFar = economy.addDepot("mill", far);
  const engineOf = (id: number) => sim.getTrain(id)!.cars[0].id;
  const eLead = engineOf(lead.trainId);
  const eLost = engineOf(lost.trainId);
  economy.setRoute(eLead, { stops: [{ depotId: depotA.id, action: "both" }], next: 0 });
  economy.setRoute(eLost, { stops: [{ depotId: depotFar.id, action: "both" }], next: 0 });
  sim.setLever(eLead, 1);
  sim.setLever(eLost, 1);
  const checks = economyChecks(economy, { every: 1 });
  let shared = false;
  let onPoints = false;
  for (let k = 0; k < seconds * SIM_HZ; k++) {
    sim.tick();
    economy.tick();
    const holders = economy.router.holdersOf(sw);
    if (holders.has(eLead) && holders.has(eLost)) shared = true;
    if (sim.getTrain(lost.trainId)!.bogies[0].pieceId === sw) onPoints = true;
  }
  checks.off();
  const broke = Object.entries(checks.broke).filter(([, x]) => x.count > 0).map(([k, x]) => `${k}: ${x.first[0]}`);
  const front = sim.getTrain(lost.trainId)!.bogies[0].pieceId;
  return { broke, shared, onPoints, front, sw, a1, layout };
}

describe("a routed train with no way on to its stop", () => {
  it("asks for facing points as they lie: it shares the lock of the train ahead on that road, never runs onto them locked for it", () => {
    const r = run(20);
    expect(r.broke).toEqual([]);
    expect(r.shared, "its way over the points booked with the lead's").toBe(true);
    // (The payoff: it still runs on as they lie, over the switch and onto the straight beyond, not stood short.)
    expect(r.onPoints).toBe(true);
    expect([r.sw, r.a1]).toContain(r.front);
  }, 60_000);
});
