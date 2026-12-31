import { RISER_HEIGHT, TRACK_WIDTH } from "./constants";
import { kitOf } from "./kits";
import type { Layout, PlacedPiece } from "./layout";
import { createSample, pathLength, samplePath } from "./path";
import { archesOf, canStandOnArches, getPieceDef } from "./pieces";

/**
 * A raised piece's end piers left out where they'd stand on something lower: track (any piece a train runs on, a
 * station's platform), or a road. The span just ends there, the deck held by its spandrel over the end arch, rather
 * than a column coming down onto the line below (it would stand in the train's way, and hides the line).
 *
 * Placement already keeps a viaduct's solid parts off other track (`findOverlap`), but not its last 20 mm at each end
 * (so pieces join end to end): an end pier is the one column that can land on a line under it, where two bridges meet
 * over it. Water isn't counted: a bridge's piers stand in a river as they should.
 *
 * Worked out as the layout changes (`Game.openEndsOf`, keyed by the layout's and the land's revisions), never per frame.
 */

/** Bits of `openEnds`: the piece's start (its path's s = 0) and its far end. */
export const OPEN_START = 1;
export const OPEN_END = 2;

/** A piece's end pier this far along its deck from each end (mm): `[start, end]`. Its arches' first and last openings bound it. */
export function endPierLengths(type: PlacedPiece["type"], flipped: boolean): [number, number] {
  const len = pathLength(getPieceDef(type, flipped).paths[0].geom);
  const { centres, radius } = archesOf(type);
  return [len * (centres[0] - radius), len * (1 - centres[centres.length - 1] - radius)];
}

/** Is there a road under this plan point, its surface lower than `below` (world y)? (Roads live in the land: `Game` asks it.) */
export type RoadUnder = (x: number, z: number, below: number) => boolean;

type At = Pick<PlacedPiece, "type" | "flipped" | "pose" | "y">;

const s = createSample();
const q = createSample();
/** Across a pier: its two sides and its middle (mm off the deck's centre line). */
const ACROSS = [-(TRACK_WIDTH / 2 - 3), 0, TRACK_WIDTH / 2 - 3];
/** Along a pier, samples about this far apart; along the track under it, this far. */
const PIER_STEP = 5;
const TRACK_STEP = 6;
/** Track within this of a pier's sample point (plan, centre line to point) is under it: half a deck, a little in. */
const UNDER = TRACK_WIDTH / 2 - 1;
/** Something whose top is this far below an end's deck, or more, is a level lower (and in the column's way). */
const LOWER = RISER_HEIGHT / 2;
/** Pieces further apart than this (pose to pose) can't reach each other. */
const REACH = 600;
/** `openEnds`' pieces within reach. */
const near: number[] = [];

/**
 * Which of a raised piece's end piers to leave out (`OPEN_START | OPEN_END`, 0 for none): those that would stand on
 * track, a station, or a road a level or more below that end's deck. `levels`: how many riser heights its support
 * reaches down below its base (`bridgeLevels`). Only for pieces standing on their own support (a bridge, a viaduct, a
 * ramp); an end whose support is under half a level tall (a ramp's toe) has no pier to leave out.
 */
export function openEnds(layout: Layout, piece: At, levels: number, ignoreId: number, roadUnder?: RoadUnder): number {
  if (!canStandOnArches(piece.type)) return 0;
  const def = getPieceDef(piece.type, piece.flipped);
  if (def.paths.length !== 1 || def.connectors.length !== 2) return 0;
  const path = def.paths[0].geom;
  const len = pathLength(path);
  const ground = piece.y - levels * RISER_HEIGHT;
  const c = Math.cos(piece.pose.heading);
  const sn = Math.sin(piece.pose.heading);
  const piers = endPierLengths(piece.type, piece.flipped);
  // The column's points in the world, per end: its plan footprint, and the deck height over it.
  const ends: { x: number; z: number }[][] = [[], []];
  const decks = [0, 0];
  for (let e = 0; e < 2; e++) {
    samplePath(path, e === 0 ? 0 : len, s);
    decks[e] = piece.y + s.y;
    if (decks[e] - ground < LOWER) continue;
    const n = Math.max(1, Math.ceil(piers[e] / PIER_STEP));
    for (let k = 0; k <= n; k++) {
      samplePath(path, e === 0 ? (piers[e] * k) / n : len - (piers[e] * k) / n, s);
      for (const w of ACROSS) {
        const lx = s.x - Math.sin(s.heading) * w;
        const lz = s.z + Math.cos(s.heading) * w;
        ends[e].push({ x: piece.pose.x + lx * c - lz * sn, z: piece.pose.z + lx * sn + lz * c });
      }
    }
  }
  if (ends[0].length === 0 && ends[1].length === 0) return 0;
  let open = 0;
  const lowEnough = (e: number, h: number) => h <= decks[e] - LOWER && h >= ground - 2;
  // (Only the pieces within reach, from the layout's index, in the order a scan of every piece meets them: asked for
  // every raised piece after each edit, a scan of them all was 52-98 ms an edit at 3000 pieces and 300 bridges.)
  layout.queryPieces(piece.pose.x, piece.pose.z, REACH * Math.SQRT2, near);
  for (const id of near) {
    if (open === (OPEN_START | OPEN_END)) break;
    if (id === ignoreId || layout.isLifted(id)) continue;
    const other = layout.getPiece(id)!;
    if (other.type === "joiner") continue;
    if (Math.abs(other.pose.x - piece.pose.x) > REACH || Math.abs(other.pose.z - piece.pose.z) > REACH) continue;
    const od = getPieceDef(other.type, other.flipped);
    if (od.paths.length === 0) continue;
    const oc = Math.cos(other.pose.heading);
    const os = Math.sin(other.pose.heading);
    for (let e = 0; e < 2; e++) {
      if (open & (1 << e) || ends[e].length === 0) continue;
      if (onTrack(other, od.paths, oc, os, ends[e], (h) => lowEnough(e, h)) || onKit(other, oc, os, ends[e], (h) => lowEnough(e, h))) open |= 1 << e;
    }
  }
  if (roadUnder) {
    for (let e = 0; e < 2; e++) {
      if (open & (1 << e)) continue;
      if (ends[e].some((pt) => roadUnder(pt.x, pt.z, decks[e] - LOWER))) open |= 1 << e;
    }
  }
  return open;
}

/** Does any of another piece's track, low enough, run under any of these points? */
function onTrack(other: At, paths: readonly { geom: Parameters<typeof samplePath>[0] }[], oc: number, os: number, pts: readonly { x: number; z: number }[], low: (h: number) => boolean): boolean {
  for (const p of paths) {
    const len = pathLength(p.geom);
    const n = Math.max(1, Math.ceil(len / TRACK_STEP));
    for (let k = 0; k <= n; k++) {
      samplePath(p.geom, (len * k) / n, q);
      if (!low(other.y + q.y)) continue;
      const x = other.pose.x + q.x * oc - q.z * os;
      const z = other.pose.z + q.x * os + q.z * oc;
      for (const pt of pts) if ((pt.x - x) ** 2 + (pt.z - z) ** 2 < UNDER * UNDER) return true;
    }
  }
  return false;
}

/** Is any of these points over a station's (a kit's) ground: its platforms, its building, low enough? */
function onKit(other: At, oc: number, os: number, pts: readonly { x: number; z: number }[], low: (h: number) => boolean): boolean {
  const kit = kitOf(other.type);
  if (!kit || !low(other.y)) return false;
  for (const pt of pts) {
    // In the kit's own frame: t along, l across (as `checkYard` lays a kit's footprint).
    const dx = pt.x - other.pose.x;
    const dz = pt.z - other.pose.z;
    const t = dx * oc + dz * os;
    const l = -dx * os + dz * oc;
    for (const r of kit.footprint) {
      if (r.overhead) continue;
      if (Math.abs(t - r.t) <= r.w / 2 && Math.abs(l - r.l) <= r.d / 2) return true;
    }
  }
  return false;
}
