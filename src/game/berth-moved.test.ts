/**
 * A boat's berth is clear of track where track is now: a piece dragged across it (moved, not added or taken away)
 * is in a hull's way at once, not at the next piece laid.
 */
import { expect, test } from "vitest";
import { Layout } from "../track";
import { hullClearOfTrack } from "./berth";

test("track moved under a hull is in its way at once", () => {
  const layout = new Layout();
  const id = layout.addPiece("straight-216", { x: 5000, z: 5000, heading: 0 });
  const hull = { len: 80, beam: 30 };
  expect(hullClearOfTrack(layout, { x: 0, z: 0 }, 0, hull)).toBe(true);
  const pieces = layout.piecesVersion;
  layout.movePiece(id, { x: -108, z: 0, heading: 0 }, 0);
  expect(layout.piecesVersion).toBe(pieces);
  expect(hullClearOfTrack(layout, { x: 0, z: 0 }, 0, hull)).toBe(false);
});

test("track held by the finger leaves what's worked out from it alone till it's put down", () => {
  const layout = new Layout();
  const id = layout.addPiece("straight-216", { x: 5000, z: 5000, heading: 0 });
  const [track, settled] = [layout.revision, layout.settledRevision];
  layout.nudgePieces(new Map([[id, { x: 5010, z: 5000, heading: 0 }]]), true);
  expect([layout.revision - track, layout.settledRevision - settled]).toEqual([1, 0]);
  layout.nudgePieces(new Map([[id, { x: 5000, z: 5000, heading: 0 }]]));
  expect(layout.settledRevision - settled).toBe(1);
});
