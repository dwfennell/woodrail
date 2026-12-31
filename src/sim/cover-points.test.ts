/**
 * The pieces under a train (`Sim.piecesUnder`) follow the road its axles took over points it straddles, not the road
 * the points lie for: a train put down across points set the other way isn't over the other road's first piece.
 */
import { expect, test } from "vitest";
import { appendPiece, connectorRef, Layout } from "../track";
import { Sim, UnderCache } from ".";

test("a train straddling points on the road they aren't set for covers its own road only", () => {
  const layout = new Layout();
  const sw = layout.addPiece("switch", { x: 0, z: 0, heading: 0 });
  const trunk = appendPiece(layout, "straight-144", false, connectorRef(sw, 0), 1);
  appendPiece(layout, "straight-144", false, connectorRef(trunk, 0), 1);
  const straightRoad = appendPiece(layout, "straight-144", false, connectorRef(sw, 1));
  const branch = appendPiece(layout, "straight-144", false, connectorRef(sw, 2));
  appendPiece(layout, "straight-144", false, connectorRef(branch, 1));
  const sim = new Sim(layout);
  // (Its front out along the branch, its back on the trunk; the points lie for the straight road.)
  expect(layout.switchState(sw)).toBe(0);
  const r = sim.addTrain(["engine", "timber", "timber", "timber", "timber"], { pieceId: branch, pathIndex: 0, reversed: false, s: 130 });
  if (r.kind !== "placed") throw new Error("no room");
  const t = sim.getTrain(r.trainId)!;
  const under = [...sim.piecesUnder(t.id)].sort((a, b) => a - b);
  expect(under).not.toContain(straightRoad);
  expect(sim.pieceOccupied(straightRoad)).toBe(false);
  expect(under).toEqual(expect.arrayContaining([sw, trunk, branch]));
  // (As the routing's own answer has it, less the overhangs past the end axles.)
  const byEnds = new Set(new UnderCache().of(layout, t).keys());
  for (const p of under) expect(byEnds.has(p)).toBe(true);
});
