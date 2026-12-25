import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { appendPiece, connectorRef, createSample, getPieceDef, Layout, pathLength, PIECE_TYPES, samplePath } from "../track";
import { loadBugMap } from "../play/bugmap";
import { createWorldSample, cursorWorld } from "./cursor";
import { nearestCursor } from "./nearest";

describe("nearestCursor", () => {
  it("projects onto a straight", () => {
    const l = new Layout();
    const a = l.addPiece("straight-216", { x: 0, z: 0, heading: 0 });
    const r = nearestCursor(l, 100, 12, 40, 0);
    expect(r).not.toBeNull();
    expect(r!.cursor.pieceId).toBe(a);
    expect(r!.cursor.s).toBeCloseTo(100);
    expect(r!.distance).toBeCloseTo(12);
  });

  it("projects onto an arc and returns a cursor at that world point", () => {
    const l = new Layout();
    const a = l.addPiece("curve-large", { x: 0, z: 0, heading: 0 });
    appendPiece(l, "curve-large", false, connectorRef(a, 1));
    const target = { x: 120, z: 50 };
    const r = nearestCursor(l, target.x, target.z, 60, 0)!;
    const w = cursorWorld(l, r.cursor, createWorldSample());
    expect(Math.hypot(w.x - target.x, w.z - target.z)).toBeCloseTo(r.distance, 3);
    expect(r.distance).toBeLessThan(30);
  });

  it("prefers the travel direction closest to the given heading", () => {
    const l = new Layout();
    l.addPiece("straight-216", { x: 0, z: 0, heading: 0 });
    expect(nearestCursor(l, 100, 0, 40, Math.PI)!.cursor.reversed).toBe(true);
    expect(nearestCursor(l, 100, 0, 40, 0.2)!.cursor.reversed).toBe(false);
  });

  it("returns null when nothing is in range", () => {
    const l = new Layout();
    l.addPiece("straight-216", { x: 0, z: 0, heading: 0 });
    expect(nearestCursor(l, 100, 300, 40, 0)).toBeNull();
  });
});

describe("nearestCursor looks only at the pieces near enough, and finds what a scan of every piece does", () => {
  /** As a scan of every piece: asked from so far off that no piece in range is left out. */
  const scan = (l: Layout, x: number, z: number, max: number, heading: number) => {
    const r = nearestCursor(l, x, z, 4000, heading);
    return r && r.distance <= max ? r : null;
  };

  it("from past the ends and beside every path of every piece, on its own on the layout", () => {
    const s = createSample();
    for (const type of PIECE_TYPES)
      for (const flipped of [false, true]) {
        const l = new Layout();
        l.addPiece(type, { x: 0, z: 0, heading: 0 }, 0, flipped);
        for (const path of getPieceDef(type, flipped).paths)
          for (let k = 0; k <= 20; k++) {
            samplePath(path.geom, (pathLength(path.geom) * k) / 20, s);
            const d = Math.hypot(s.x, s.z) || 1;
            // 30 mm further out from the piece's origin than the path is there.
            const [x, z] = [s.x + (s.x / d) * 30, s.z + (s.z / d) * 30];
            expect(nearestCursor(l, x, z, 30.001, 0), `${type} ${k}`).toEqual(scan(l, x, z, 30.001, 0));
          }
      }
  });

  it("at points about a big map's track", async () => {
    const { world } = await loadBugMap(readFileSync("tools/perf/maps/late-game.txt", "utf8"));
    const l = world.layout;
    const ids = [...l.pieceIds()];
    let found = 0;
    for (let k = 0; k < 400; k++) {
      const p = l.getPiece(ids[(k * 37) % ids.length])!.pose;
      const x = p.x + ((k * 53) % 401) - 200;
      const z = p.z + ((k * 97) % 401) - 200;
      const r = nearestCursor(l, x, z, 80, k);
      expect(r).toEqual(scan(l, x, z, 80, k));
      if (r) found++;
    }
    expect(found).toBeGreaterThan(100);
  });
});
