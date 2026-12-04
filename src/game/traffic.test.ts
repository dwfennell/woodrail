import { describe, expect, it } from "vitest";
import { chain } from "../economy/loop-fixtures";
import { Sim } from "../sim";
import { connectorRef, Layout, type PieceTypeId } from "../track";
import { jointPoints } from "./signal-place";
import { TrafficLog } from "./traffic";

const S: PieceTypeId = "straight-216";

describe("which way trains run over each joint", () => {
  it("notes the joint ends a train crosses, one way only, and says so", () => {
    const layout = new Layout();
    const ids = chain(layout, Array(8).fill(S));
    const sim = new Sim(layout);
    const r = sim.addTrain(["engine", "timber"], { pieceId: ids[2], pathIndex: 0, reversed: false, s: 120 });
    if (r.kind !== "placed") throw new Error("not placed");
    sim.setLever(sim.getTrain(r.trainId)!.cars[0].id, 1);
    const log = new TrafficLog();
    for (let i = 0; i < 120 * 6; i++) {
      sim.tick();
      log.observe(sim, layout);
    }
    // (From piece 3 into 4: trains cross the joint from 3's end, connector 1, never from 4's start.)
    const a = connectorRef(ids[3], 1);
    const b = connectorRef(ids[4], 0);
    expect(log.wayAt(a, b)).toBe(a);
    expect(log.wayAt(b, a)).toBe(a);
    // (Behind the train: never crossed.)
    expect(log.wayAt(connectorRef(ids[0], 1), connectorRef(ids[1], 0))).toBe(-1);
    // Crossed back the other way too: either way, so no way.
    log.note(b);
    expect(log.wayAt(a, b)).toBe(-1);
  });

  it("keeps every joint's place, built again only when the track changes", () => {
    const layout = new Layout();
    const ids = chain(layout, [S, S, S]);
    const first = jointPoints(layout);
    expect(first.count).toBe(2);
    expect(jointPoints(layout)).toBe(first);
    chain(layout, [S], connectorRef(ids[2], 1));
    const again = jointPoints(layout);
    expect(again).not.toBe(first);
    expect(again.count).toBe(3);
    // (Each joint where its pieces meet: 216 mm apart along the line.)
    expect(Math.abs(again.xyz[3] - again.xyz[0])).toBeCloseTo(216, 0);
  });
});
