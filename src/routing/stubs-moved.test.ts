/**
 * The dead ends too short for a train (`stubRule`) are worked out again when track is moved, not only when a piece is
 * added or taken away: a siding shortened by dragging its end pieces off kept its old length, and a train longer than
 * what was left was planned out of it by the other road again, its tail over the points.
 */
import { expect, test } from "vitest";
import { appendPiece, connectorRef, Layout } from "../track";
import { stubRule } from "./stubs";

test("a dead end shortened by moving its last pieces away is short at once", () => {
  const layout = new Layout();
  const sw = layout.addPiece("switch", { x: 0, z: 0, heading: 0 });
  // (The trunk: a dead end of 5 straights, 720 mm. Long roads off the points' other two ends.)
  let at = connectorRef(sw, 0);
  const dead: number[] = [];
  for (let i = 0; i < 5; i++) {
    const id = appendPiece(layout, "straight-144", false, at, 1);
    dead.push(id);
    at = connectorRef(id, 0);
  }
  for (const c of [1, 2]) {
    let b = connectorRef(sw, c);
    for (let i = 0; i < 40; i++) b = connectorRef(appendPiece(layout, "straight-144", false, b), 1);
  }
  const short = () => [...(stubRule(layout, 600)?.turns.keys() ?? [])].map((k) => Math.floor(k / 8));
  expect(short()).toEqual([]);
  const pieces = layout.piecesVersion;
  for (const id of dead.slice(3)) layout.movePiece(id, { x: 3000 + id * 200, z: 3000, heading: 0 }, 0);
  expect(layout.piecesVersion).toBe(pieces);
  // (432 mm left, ending on the third straight: too short for a 600 mm train.)
  expect(short()).toContain(dead[2]);
});
