import { ARCH_CROWN_DROP, RISER_HEIGHT, TRACK_THICKNESS, TRACK_WIDTH, TRAIN_HEADROOM } from "./constants";
import type { Layout, PlacedPiece } from "./layout";
import type { Pose } from "./math";
import { createSample, pathLength, samplePath } from "./path";
import { archesOf, getPieceDef, type PieceDef, type PieceTypeId } from "./pieces";

/**
 * A piece's footprint as a chain of discs along its track (piece-local), each with the height band it occupies.
 * Discs are narrower than the track and stop short of the ends, so pieces joined end to end, or laid side by side,
 * never touch; pieces stacked, crossing or overlapping at the same height do.
 */
interface Disc {
  x: number;
  z: number;
  y0: number;
  y1: number;
}

/**
 * Where a piece's viaduct would stand if it has arches (piece-local): along its track, how high the solid part comes
 * up from the ground (the arch's ceiling under the openings, else nothing: solid from the ground) to the deck.
 */
interface ArchDisc {
  x: number;
  z: number;
  /** Deck height (bottom of the track) here, above the piece's base. */
  deck: number;
  /** Under an arch opening, the arch's ceiling above the piece's base (open below it); −∞ under a pier or wall. */
  ceiling: number;
}

const RADIUS = TRACK_WIDTH / 2 - 6;
/** Half a deck's width and half a car's (32 wide): track lines closer than this, one over an underpass, overlap. */
const UNDER_REACH = TRACK_WIDTH / 2 + 16;
/** Far enough in that a piece pushed 9 mm into its neighbour (the joint's play) still clears it. */
const END_INSET = 20;
const STEP = 14;
/** Viaducts are sampled this often (mm): their piers are narrow. */
const WALL_STEP = 3;
/** Bands that overlap by less than this still count as clear (pieces resting on a riser touch it). */
const SLACK = 2;

interface Footprint {
  discs: Disc[];
  arches: ArchDisc[];
  /** How far from the piece's pose its discs reach (mm). */
  reach: number;
  /** A riser (no track): a block, its full height. */
  riser: boolean;
  /** Carries trains: not a riser, nor a joiner. */
  track: boolean;
}

/** Footprints by the piece's def (`getPieceDef`'s object: one per type, and one per flippable type mirrored). */
const cache = new Map<PieceDef, Footprint>();

function footprint(type: PieceTypeId, flipped: boolean): Footprint {
  const def = getPieceDef(type, flipped);
  return cache.get(def) ?? footprintOf(def);
}

function footprintOf(def: PieceDef): Footprint {
  const type = def.type;
  const discs: Disc[] = [];
  const arches: ArchDisc[] = [];
  if (def.paths.length === 0) {
    // A riser: a block under the track, its full height.
    for (const [x, z] of [[0, 0], [14, 14], [14, -14], [-14, 14], [-14, -14]]) discs.push({ x, z, y0: 0, y1: def.supportHeight || RISER_HEIGHT });
  }
  const s = createSample();
  // A joiner is only two pegs, sitting in the holes of the track ends it joins: nothing to collide.
  for (const path of type === "joiner" ? [] : def.paths) {
    const len = pathLength(path.geom);
    const span = Math.max(0, len - 2 * END_INSET);
    const n = Math.max(1, Math.ceil(span / STEP));
    for (let k = 0; k <= n; k++) {
      samplePath(path.geom, END_INSET + (span * k) / n, s);
      discs.push({ x: s.x, z: s.z, y0: s.y, y1: s.y + TRACK_THICKNESS });
    }
    // The viaduct, finely enough to catch its narrow piers: under an arch opening, the round top of the arch (open
    // from the ground up to it); elsewhere, solid wall.
    const arches_ = archesOf(type);
    const r = len * arches_.radius;
    const m = Math.max(1, Math.ceil(span / WALL_STEP));
    for (let k = 0; k <= m; k++) {
      const at = END_INSET + (span * k) / m;
      samplePath(path.geom, at, s);
      let ceiling = -Infinity;
      for (const c of arches_.centres) {
        const ds = Math.abs(at - c * len);
        if (ds < r) ceiling = s.y - ARCH_CROWN_DROP - r + Math.sqrt(r * r - ds * ds);
      }
      arches.push({ x: s.x, z: s.z, deck: s.y, ceiling });
    }
  }
  let reach = 0;
  for (const d of discs) reach = Math.max(reach, Math.hypot(d.x, d.z) + RADIUS);
  const riser = def.paths.length === 0;
  const f: Footprint = { discs, arches, reach, riser, track: !riser && type !== "joiner" };
  cache.set(def, f);
  return f;
}

/**
 * The most a footprint of a piece on the layout reaches (mm): pieces farther than a footprint's reach and this can't
 * touch it. Found again only when a piece is added, taken away or put down (`Layout.revision`), from the footprints of the
 * kinds there (a check makes those anyway).
 */
const reachOf = new WeakMap<Layout, { version: number; reach: number }>();
function largestReach(layout: Layout): number {
  let r = reachOf.get(layout);
  if (r?.version === layout.revision) return r.reach;
  let reach = 0;
  for (const id of layout.pieceIds()) {
    const p = layout.getPiece(id)!;
    reach = Math.max(reach, footprint(p.type, p.flipped).reach);
  }
  r = { version: layout.revision, reach };
  reachOf.set(layout, r);
  return reach;
}

/**
 * No point on a track path lies farther than this (mm) from its piece's pose, on the layout as it is (for
 * `Layout.queryPieces`): the discs stop `END_INSET` short of a path's ends.
 */
export const largestPathReach = (layout: Layout): number => largestReach(layout) + END_INSET;

/**
 * The pieces near a footprint at `pose` that could touch it (every one whose own footprint might reach it), in the
 * layout's order (`Layout.queryPieces`): a superset of what the circles' broad phase keeps, so a check over them
 * finds what a scan of every piece would, and the same one first. (1 mm over, for rounding.)
 */
function nearPieces(layout: Layout, mine: Footprint, pose: Pose, out: number[]): number[] {
  layout.queryPieces(pose.x, pose.z, mine.reach + largestReach(layout) + 1, out);
  return out;
}

const nearOverlap: number[] = [];
const nearLow: number[] = [];

// World-space discs of the piece being tested (reused between calls).
const placed: Disc[] = [];

function toWorld(discs: readonly Disc[], pose: Pose, y: number, out: Disc[]): void {
  const c = Math.cos(pose.heading);
  const sn = Math.sin(pose.heading);
  out.length = discs.length;
  for (let i = 0; i < discs.length; i++) {
    const d = discs[i];
    const o = out[i] ?? (out[i] = { x: 0, z: 0, y0: 0, y1: 0 });
    o.x = pose.x + d.x * c - d.z * sn;
    o.z = pose.z + d.x * sn + d.z * c;
    o.y0 = y + d.y0;
    o.y1 = y + d.y1;
  }
}

/** How far down (mm) each arched piece's viaduct reaches below its base (0 for pieces without arches). */
export interface ArchReach {
  /** The piece being placed, where it's going. */
  mine: number;
  /** A piece already on the layout. */
  of(piece: PlacedPiece): number;
}

// World-space viaduct bands of the piece being tested (reused between calls).
const myWall: Disc[] = [];

/** World-space solid bands of a viaduct reaching `down` below its base at `y`. */
function wallToWorld(arches: readonly ArchDisc[], pose: Pose, y: number, down: number, out: Disc[]): void {
  const c = Math.cos(pose.heading);
  const sn = Math.sin(pose.heading);
  out.length = 0;
  if (down <= 0) return;
  for (const a of arches) {
    const ground = y - down;
    out.push({ x: pose.x + a.x * c - a.z * sn, z: pose.z + a.x * sn + a.z * c, y0: Math.max(ground, y + a.ceiling), y1: y + a.deck });
  }
}

// One piece's bands at a time while testing (reused).
const theirDeck: Disc[] = [];
const theirWall: Disc[] = [];

function anyTouch(a: readonly Disc[], b: readonly Disc[], limit: number): boolean {
  for (const p of a) {
    for (const q of b) {
      const dx = p.x - q.x;
      const dz = p.z - q.z;
      if (dx * dx + dz * dz < limit && p.y0 < q.y1 - SLACK && q.y0 < p.y1 - SLACK) return true;
    }
  }
  return false;
}

/** Pieces a placement check leaves out: the piece being moved, or a set (also the straights a depot drops onto). */
export type Ignore = number | ReadonlySet<number>;

/** Does `ignore` leave out piece `id`? */
export const ignores = (ignore: Ignore, id: number): boolean => (typeof ignore === "number" ? id === ignore : ignore.has(id));

/**
 * Would a piece at this pose collide with a piece already on the layout? Returns the first piece in the way, or −1.
 * `ignoreId` skips the piece being moved (or the pieces, given a set). With `arches`, the viaduct under a bridge (or raised ramp) is solid from
 * the ground to its deck, except under its arch openings: other track can't run through it, and it can't stand on
 * track. Called on every pointer move while dragging.
 */
export function findOverlap(layout: Layout, type: PieceTypeId, flipped: boolean, pose: Pose, y: number, ignoreId: Ignore, arches?: ArchReach): number {
  const mine = footprint(type, flipped);
  toWorld(mine.discs, pose, y, placed);
  wallToWorld(mine.arches, pose, y, arches?.mine ?? 0, myWall);
  const limit = (2 * RADIUS) ** 2;
  const isRiser = mine.riser;
  for (const id of nearPieces(layout, mine, pose, nearOverlap)) {
    if (ignores(ignoreId, id) || layout.isLifted(id)) continue;
    const other = layout.getPiece(id)!;
    const theirs = footprint(other.type, other.flipped);
    // Broad phase: footprint circles.
    if (Math.hypot(other.pose.x - pose.x, other.pose.z - pose.z) > mine.reach + theirs.reach) continue;
    toWorld(theirs.discs, other.pose, other.y, theirDeck);
    if (anyTouch(placed, theirDeck, limit)) return id;
    // Viaducts against track (risers, which stand by bridge ends, are left out).
    if (!theirs.riser && myWall.length > 0 && anyTouch(myWall, theirDeck, limit)) return id;
    if (!isRiser && arches) {
      wallToWorld(theirs.arches, other.pose, other.y, arches.of(other), theirWall);
      if (theirWall.length > 0 && anyTouch(placed, theirWall, limit)) return id;
    }
  }
  return -1;
}

/**
 * Would track at this pose cross over (or under) other track too closely for a train to fit between them? Returns the
 * first such piece, or −1. Track over track needs `TRAIN_HEADROOM` between their bases: two levels, or one over an
 * underpass's dip. Track at the same height is `findOverlap`'s. Risers and joiners carry no trains. Called on every
 * pointer move while dragging.
 */
export function findLowCrossing(layout: Layout, type: PieceTypeId, flipped: boolean, pose: Pose, y: number, ignoreId: Ignore): number {
  return lowCrossings(layout, type, flipped, pose, y, ignoreId, true)[0] ?? -1;
}

/** Every piece `findLowCrossing` would find (or only the first, with `first`). */
export function lowCrossings(layout: Layout, type: PieceTypeId, flipped: boolean, pose: Pose, y: number, ignoreId: Ignore, first = false): number[] {
  const found: number[] = [];
  const mine = footprint(type, flipped);
  if (!mine.track) return found;
  // (The piece's own discs placed once, for every piece it's tested against.)
  toWorld(mine.discs, pose, y, lowMine);
  for (const id of nearPieces(layout, mine, pose, nearLow)) {
    if (ignores(ignoreId, id) || layout.isLifted(id)) continue;
    const other = layout.getPiece(id)!;
    const theirs = footprint(other.type, other.flipped);
    if (!theirs.track || Math.hypot(other.pose.x - pose.x, other.pose.z - pose.z) > mine.reach + theirs.reach) continue;
    toWorld(theirs.discs, other.pose, other.y, theirDeck);
    if (tooLow(lowMine, theirDeck, type === "underpass" || other.type === "underpass")) {
      found.push(id);
      if (first) break;
    }
  }
  return found;
}

// The piece being tested's discs, for `lowCrossings` (reused).
const lowMine: Disc[] = [];

/** Do these two pieces (placed, or where they'd go) cross too close, one over the other, for a train to fit under? */
export function crossesLow(a: Pick<PlacedPiece, "type" | "flipped" | "pose" | "y">, b: Pick<PlacedPiece, "type" | "flipped" | "pose" | "y">): boolean {
  const mine = footprint(a.type, a.flipped);
  const theirs = footprint(b.type, b.flipped);
  if (!mine.track || !theirs.track) return false;
  if (Math.hypot(b.pose.x - a.pose.x, b.pose.z - a.pose.z) > mine.reach + theirs.reach) return false;
  toWorld(mine.discs, a.pose, a.y, placed);
  toWorld(theirs.discs, b.pose, b.y, theirDeck);
  return tooLow(placed, theirDeck, a.type === "underpass" || b.type === "underpass");
}

/** Do two pieces' placed discs pass one over the other too close for a train between? `under`: either is an underpass. */
function tooLow(placed: readonly Disc[], theirDeck: readonly Disc[], under: boolean): boolean {
  // Over an underpass, the deck must clear the whole car under it: half a deck and half a car between their lines.
  const limit = (under ? UNDER_REACH : 2 * RADIUS) ** 2;
  for (const p of placed) {
    for (const q of theirDeck) {
      const dx = p.x - q.x;
      const dz = p.z - q.z;
      const gap = Math.abs(p.y0 - q.y0);
      if (dx * dx + dz * dz < limit && gap > SLACK && gap < TRAIN_HEADROOM - SLACK) return true;
    }
  }
  return false;
}
