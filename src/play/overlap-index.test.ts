/**
 * The placement checks over the pieces' index (`Layout.queryPieces`) give the answers a scan of every piece gave
 * (`overlap-scan.ts`, the checks as they were): on every bug and reference map, many placements of every kind of piece
 * near track already laid (at its height, a level up or down, and between), with pieces ignored (one, or a set),
 * pieces lifted, and the layout's order changed (a piece taken up and put back comes last, as `pieceIds` gives it).
 */
import { describe, expect, it } from "vitest";
import { crossesLow, findOverlap, lowCrossings, PIECE_TYPES, RISER_HEIGHT, TRAIN_HEADROOM, type ArchReach, type Ignore, type Layout, type PlacedPiece } from "../track";
import { loadBugMap } from "./bugmap";
import { scanCrossesLow, scanLowCrossings, scanOverlap } from "./overlap-scan";

const MAPS = Object.entries({
  ...(import.meta.glob("./bugmaps/*.txt", { query: "?raw", import: "default", eager: true }) as Record<string, string>),
  ...(import.meta.glob("./bugmaps/reference/*.txt", { query: "?raw", import: "default", eager: true }) as Record<string, string>),
}).map(([path, text]) => [path.split("/").slice(-2).join("/"), text] as const);

/** Placements tried each round on a map (two rounds: before and after the layout is changed). */
const PER_ROUND = 150;

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 0x100000000;
  };
}

/** Arches reaching down by the piece (made up, but the same for both checks: they're the caller's). */
const archesFor = (mine: number): ArchReach => ({ mine, of: (p: PlacedPiece) => (p.id % 3) * RISER_HEIGHT });

interface Tally {
  overlaps: number;
  lows: number;
}

function round(layout: Layout, rnd: () => number, tally: Tally): void {
  const ids = [...layout.pieceIds()];
  for (let n = 0; n < PER_ROUND; n++) {
    const at = layout.getPiece(ids[Math.floor(rnd() * ids.length)])!;
    const type = PIECE_TYPES[Math.floor(rnd() * PIECE_TYPES.length)];
    const flipped = rnd() < 0.5;
    const pose = { x: at.pose.x + (rnd() - 0.5) * 600, z: at.pose.z + (rnd() - 0.5) * 600, heading: rnd() * 2 * Math.PI };
    const dy = [0, 0, RISER_HEIGHT, -RISER_HEIGHT, (rnd() - 0.5) * 2 * TRAIN_HEADROOM][Math.floor(rnd() * 5)];
    const y = Math.max(0, at.y + dy);
    const pick = rnd();
    const ignore: Ignore = pick < 0.5 ? -1 : pick < 0.8 ? at.id : new Set([at.id, ids[Math.floor(rnd() * ids.length)]]);
    const arches = rnd() < 0.5 ? undefined : archesFor(Math.floor(rnd() * 3) * RISER_HEIGHT);
    const what = `${type}${flipped ? " flipped" : ""} at ${pose.x.toFixed(1)},${pose.z.toFixed(1)} y ${y}`;

    const overlap = scanOverlap(layout, type, flipped, pose, y, ignore, arches);
    expect(findOverlap(layout, type, flipped, pose, y, ignore, arches), what).toBe(overlap);
    if (overlap !== -1) tally.overlaps++;

    const lows = scanLowCrossings(layout, type, flipped, pose, y, ignore);
    expect(lowCrossings(layout, type, flipped, pose, y, ignore), what).toEqual(lows);
    expect(lowCrossings(layout, type, flipped, pose, y, ignore, true), what).toEqual(lows.slice(0, 1));
    tally.lows += lows.length;

    const other = layout.getPiece(ids[Math.floor(rnd() * ids.length)])!;
    expect(crossesLow({ type, flipped, pose, y }, other), what).toBe(scanCrossesLow({ type, flipped, pose, y }, other));
  }
}

describe("placement checks over the pieces' index answer as a scan of every piece", () => {
  it("finds maps to check", () => expect(MAPS.length).toBeGreaterThan(20));

  for (const [name, text] of MAPS) {
    it(name, async () => {
      const { world } = await loadBugMap(text);
      const layout = world.layout;
      const rnd = rng(name.length * 7919 + text.length);
      const tally: Tally = { overlaps: 0, lows: 0 };
      round(layout, rnd, tally);

      // Change the layout: the lowest-id piece taken up and put back (last in the order now), two lifted, one moved.
      const ids = [...layout.pieceIds()];
      const first = layout.getPiece(ids[0])!;
      layout.removePiece(first.id);
      layout.restorePiece(first.id, first.type, first.pose, first.y, first.flipped);
      expect([...layout.pieceIds()].at(-1)).toBe(first.id);
      // Two of the restored piece's copies near it, so a scan meets it after pieces with higher ids.
      for (let k = 0; k < 2; k++) layout.addPiece(first.type, { ...first.pose, x: first.pose.x + 30 * (k + 1) }, first.y, first.flipped);
      if (ids.length > 3) {
        layout.liftPiece(ids[1]);
        layout.liftPiece(ids[2]);
        const moved = layout.getPiece(ids[3])!;
        layout.movePiece(moved.id, { ...moved.pose, x: moved.pose.x + 500, z: moved.pose.z - 300 }, moved.y);
      }
      round(layout, rnd, tally);
      // The placements found pieces in the way: the check compared answers, not only misses.
      expect(tally.overlaps).toBeGreaterThan(PER_ROUND / 10);
    });
  }

  it("finds the piece put back last as a scan does, though its id is the lowest", async () => {
    const { world } = await loadBugMap(MAPS[0][1]);
    const layout = world.layout;
    const first = layout.getPiece([...layout.pieceIds()][0])!;
    layout.removePiece(first.id);
    const copy = layout.addPiece(first.type, first.pose, first.y, first.flipped);
    layout.restorePiece(first.id, first.type, first.pose, first.y, first.flipped);
    // Both lie where the first did: the scan meets the copy first (added before the first was put back).
    const hit = findOverlap(layout, first.type, first.flipped, first.pose, first.y, -1);
    expect(hit).toBe(scanOverlap(layout, first.type, first.flipped, first.pose, first.y, -1));
    expect(hit).toBe(copy);
  });
});
