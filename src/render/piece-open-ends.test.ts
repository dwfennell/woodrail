import { describe, expect, it } from "vitest";
import { ARCH_CROWN_DROP, BRIDGE_LENGTH, getPieceDef, OPEN_END, OPEN_START, RISER_HEIGHT } from "../track";
import { buildPieceGeometry } from "./piece-carve";
import { GIRDER_FLOORS } from "./track-geometry";

/** Of a carved piece's corners, those within the end pier's stretch (x from each end) below the arch's crown. */
function pierCorners(type: "bridge" | "bridge-curve", levels: number, openEnds: number, floors: readonly number[] | null = null): [number, number] {
  const g = buildPieceGeometry(getPieceDef(type, false), levels, floors, 0, openEnds);
  const pos = g.attributes.position;
  const below = -ARCH_CROWN_DROP - 2;
  let start = 0;
  let end = 0;
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) > below) continue;
    if (pos.getX(i) < 18) start++;
    if (pos.getX(i) > BRIDGE_LENGTH - 18) end++;
  }
  g.dispose();
  return [start, end];
}

describe("a bridge's end piers left out", () => {
  it("stands on both end piers as it comes", () => {
    const [s, e] = pierCorners("bridge", 2, 0);
    expect(s).toBeGreaterThan(0);
    expect(e).toBeGreaterThan(0);
  });

  it("has nothing below its arch's crown at an open end, and keeps the other pier", () => {
    const [s, e] = pierCorners("bridge", 2, OPEN_END);
    expect(s).toBeGreaterThan(0);
    expect(e).toBe(0);
    const [s2, e2] = pierCorners("bridge", 2, OPEN_START | OPEN_END);
    expect(s2 + e2).toBe(0);
  });

  it("drops a girder span's pier at an open end", () => {
    const [s, e] = pierCorners("bridge", 1, OPEN_START, GIRDER_FLOORS);
    expect(s).toBe(0);
    expect(e).toBeGreaterThan(0);
  });

  it("is still a closed solid deck over the open end (its top at the deck)", () => {
    const g = buildPieceGeometry(getPieceDef("bridge", false), 2, null, 0, OPEN_END);
    g.computeBoundingBox();
    expect(g.boundingBox!.min.y).toBeCloseTo(-2 * RISER_HEIGHT - 1, 0);
    expect(g.boundingBox!.max.x).toBeGreaterThan(BRIDGE_LENGTH - 1);
    g.dispose();
  });
});
