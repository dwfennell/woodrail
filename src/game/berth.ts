import { isWater, type Landscape } from "../landscape";
import { createSample, getPieceDef, pathLength, samplePath, type Layout, type Pose } from "../track";

/**
 * Where a harbour's boat ties up (2026-11-30, "docking looks pretty trash too": the cargo ship lay nose-in to the quay,
 * its hull up the beach and into the embankment, its containers over the quay's crane and shed). A boat moors
 * alongside the quay, parallel to its edge, its whole hull on water squares and clear of track: the quay's real edge
 * found on the water, slid along it or turned end for end where there isn't room. It comes in along the quay from
 * astern (`approach`) and, with room ahead, goes out ahead of it (`depart`), so it never turns on the spot.
 */

type Point = { x: number; z: number };

/** A boat's hull (mm, the catalogue's models: `water-cargo-ship` 240 × 56, `veh-rowing-boat` 46 × 20). */
export interface Hull {
  readonly len: number;
  readonly beam: number;
}
export const SHIP_HULL: Hull = { len: 240, beam: 56 };
export const BOAT_HULL: Hull = { len: 46, beam: 20 };

/** The quay's stone face across the yard (depot coordinates, l: tools/blender/dressing.py, `industry_harbour`). */
export const QUAY_FACE = 112;
/** Along the yard (t): the quay's middle (the derrick's mast is at 199, its hook hanging over the water, 44 out). */
export const QUAY_MID = 108;
/** Water between the quay's face (or a bank) and the hull's side. */
export const BERTH_GAP = 4;

/** A boat tied up: its middle, the way its bow points (radians, as atan2(dz, dx)). */
export interface Berth extends Point {
  heading: number;
  /** Where it comes in from: a hull's length astern, on the water too. */
  approach: Point;
  /** Where it goes out to: a hull's length ahead, if there's room (else it backs out to `approach`). */
  depart: Point | null;
}

/** A point in depot coordinates (t along the track, l across it) for a piece at `pose`. */
function at(pose: Pose, t: number, l: number): Point {
  const c = Math.cos(pose.heading);
  const s = Math.sin(pose.heading);
  return { x: pose.x + c * t - s * l, z: pose.z + s * t + c * l };
}

/** Points over a hull lying at `c` facing `heading` (its outline and through it, no more than `step` apart). */
export function hullPoints(c: Point, heading: number, hull: Hull, step = 8): Point[] {
  const out: Point[] = [];
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  const nl = Math.max(1, Math.ceil(hull.len / step));
  const nb = Math.max(1, Math.ceil(hull.beam / step));
  for (let i = 0; i <= nl; i++) {
    const a = -hull.len / 2 + (hull.len * i) / nl;
    for (let j = 0; j <= nb; j++) {
      const b = -hull.beam / 2 + (hull.beam * j) / nb;
      out.push({ x: c.x + cos * a - sin * b, z: c.z + sin * a + cos * b });
    }
  }
  return out;
}

/** Is every point of the hull over a water square? */
export function hullOnWater(land: Landscape, c: Point, heading: number, hull: Hull): boolean {
  const g = land.grid;
  for (const p of hullPoints(c, heading, hull)) {
    const i = g.cellAtWorld(p.x, p.z);
    if (i === -1 || !isWater(g.surface[i])) return false;
  }
  return true;
}

/**
 * Points along every piece's track (world, every 16 mm), worked out again only when track is laid, taken up or moved
 * (`settledRevision`: by pieces come and gone alone, track dragged across a berth wasn't in a boat's way till the next piece laid).
 */
const trackCache = new WeakMap<Layout, { version: number; points: Point[] }>();
function trackPoints(layout: Layout): Point[] {
  const had = trackCache.get(layout);
  if (had && had.version === layout.settledRevision) return had.points;
  const points: Point[] = [];
  const s = createSample();
  for (const id of layout.pieceIds()) {
    const piece = layout.getPiece(id);
    if (!piece) continue;
    const c = Math.cos(piece.pose.heading);
    const sn = Math.sin(piece.pose.heading);
    for (const path of getPieceDef(piece.type, piece.flipped).paths) {
      const len = pathLength(path.geom);
      const n = Math.max(1, Math.ceil(len / 16));
      for (let k = 0; k <= n; k++) {
        samplePath(path.geom, (len * k) / n, s);
        points.push({ x: piece.pose.x + s.x * c - s.z * sn, z: piece.pose.z + s.x * sn + s.z * c });
      }
    }
  }
  trackCache.set(layout, { version: layout.settledRevision, points });
  return points;
}

/** Is a hull at `c` clear of every piece's track (no rail within `margin` of its sides)? */
export function hullClearOfTrack(layout: Layout, c: Point, heading: number, hull: Hull, margin = 6): boolean {
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  const hl = hull.len / 2 + margin;
  const hb = hull.beam / 2 + margin;
  for (const p of trackPoints(layout)) {
    const dx = p.x - c.x;
    const dz = p.z - c.z;
    if (Math.abs(dx * cos + dz * sin) <= hl && Math.abs(-dx * sin + dz * cos) <= hb) return false;
  }
  return true;
}

/** A hull that fits here: on water, clear of track. */
export function hullFits(land: Landscape, layout: Layout | null, c: Point, heading: number, hull: Hull): boolean {
  return hullOnWater(land, c, heading, hull) && (!layout || hullClearOfTrack(layout, c, heading, hull));
}

/** Along the quay from its middle: these slides, nearest first (mm). */
const SLIDES = [0, 24, -24, 48, -48, 72, -72, 96, -96, 120, -120, 150, -150, 190, -190, 230, -230];
/** Out from the quay's face: these more (mm), nearest first. */
const OUT = [0, 8, 16, 28, 40, 56, 80, 110];

/**
 * Where a boat with this hull ties up at a harbour standing at `pose`, alongside its quay; null if there's no room on
 * the water there for it. Its bow points along the track toward the derrick where it can, so the derrick's hook hangs
 * over its hold; it comes in from a hull's length astern, and goes out ahead where there's room.
 */
export function berthFor(land: Landscape, layout: Layout | null, pose: Pose, hull: Hull): Berth | null {
  const g = land.grid;
  // The water's edge out from the quay's middle: the quay's face, or past it where the yard stands back on a beach.
  let edge = -1;
  for (let l = QUAY_FACE - 8; l <= QUAY_FACE + 200; l += 4) {
    const p = at(pose, QUAY_MID, l);
    const i = g.cellAtWorld(p.x, p.z);
    if (i !== -1 && isWater(g.surface[i])) {
      edge = Math.max(l, QUAY_FACE);
      break;
    }
  }
  if (edge === -1) return null;
  const fwd = pose.heading;
  const back = pose.heading + Math.PI;
  for (const out of OUT) {
    const l = edge + hull.beam / 2 + BERTH_GAP + out;
    for (const slide of SLIDES) {
      const c = at(pose, QUAY_MID + slide, l);
      for (const heading of [fwd, back]) {
        if (!hullFits(land, layout, c, heading, hull)) continue;
        const ahead = { x: Math.cos(heading) * hull.len, z: Math.sin(heading) * hull.len };
        const approach = { x: c.x - ahead.x, z: c.z - ahead.z };
        const depart = { x: c.x + ahead.x, z: c.z + ahead.z };
        const inOk = hullFits(land, layout, approach, heading, hull);
        const outOk = hullFits(land, layout, depart, heading, hull);
        // Comes in from astern, or (no room astern, room ahead) turned end for end, in from what was ahead.
        if (inOk) return { ...c, heading, approach, depart: outOk ? depart : null };
        if (outOk) {
          const h = heading + Math.PI;
          return { ...c, heading: h, approach: depart, depart: null };
        }
      }
    }
  }
  // (Room to tie up but not to come in along the quay: in from straight out, and back out the same way.)
  for (const out of OUT) {
    const l = edge + hull.beam / 2 + BERTH_GAP + out;
    for (const slide of SLIDES) {
      const c = at(pose, QUAY_MID + slide, l);
      if (!hullFits(land, layout, c, fwd, hull)) continue;
      return { ...c, heading: fwd, approach: at(pose, QUAY_MID + slide, l + hull.len), depart: null };
    }
  }
  return null;
}
