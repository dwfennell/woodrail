import { solveParentPose, normalizeAngle, transformPose, type Pose } from "./math";
import { createSample, pathLength, samplePath } from "./path";
import { getPieceDef, type ConnectorKind, type PieceTypeId } from "./pieces";

/**
 * Drawing track (see `draw-path.ts`): what a drawn line is made of (its ends, pieces, candidates and the checks on
 * them), every way a piece can seat on a line's end, and a piece's track along the line.
 */

/** Where a drawn line has got to: a free end, its heading pointing the way the line goes on. */
export interface DrawEnd {
  x: number;
  z: number;
  heading: number;
  y: number;
  /** The end's own kind: the next piece seats on it with an end of the other kind. */
  kind: ConnectorKind;
}

export interface DrawnPiece {
  readonly type: PieceTypeId;
  readonly flipped: boolean;
  readonly pose: Pose;
  readonly y: number;
  /** The piece's end seated on the line (its connector index), and the one it leaves free. */
  readonly entry: number;
  readonly exit: number;
  /** Where the line starts again after it. */
  readonly end: DrawEnd;
  /** How far along the stroke (mm) the line had got before this piece, and how many stroke points lead up to there. */
  readonly from: number;
  readonly points: number;
  /** Why it may not go there (the line stops at it), or null. */
  readonly blocked: string | null;
  /** The reason code for that (see `DrawCheck`), or null. */
  readonly blockedBy: string | null;
  /** Points along its track, from where it joins the line to its free end: x, z and the heading the line runs, in threes. */
  readonly track: readonly number[];
  /** Laid along a straight stroke, where the line may lie off to its side (see `DrawLine.chooseFlat`). */
  readonly aside: boolean;
}

/** A piece the line could take next, before it's checked. */
export interface DrawCandidate {
  readonly type: PieceTypeId;
  readonly flipped: boolean;
  readonly pose: Pose;
  readonly y: number;
  readonly entry: number;
  readonly exit: number;
  readonly end: DrawEnd;
  /** Along its track (mm). */
  readonly length: number;
}

/**
 * Why a piece may not go somewhere, as the line's `check` says it: a reason code (a `BlockReason`, or "self" where the
 * line would cross itself), the message to show, and for some reasons how many levels it's about: for "hill" how far
 * up the hill is, for "river" and "unsupported" how many whole levels the piece stands above the ground under it (see
 * `drawRefusal` in src/game/track-rules.ts).
 */
export interface DrawCheck {
  readonly reason: string;
  readonly message: string;
  readonly levels?: number;
}

/** The pieces a drawn line is made of: straights, and curves either way. */
export const DRAW_TYPES: readonly PieceTypeId[] = ["straight-216", "straight-144", "straight-108", "straight-54", "curve-large", "curve-wide", "curve-small"];

/**
 * The standard pieces: the tray's Long, Medium and Short straights and its Curve (src/ui/tray-catalogue.ts), a wooden
 * railway box's own sizes. The Mini, the tight and wide curves (and the Auto piece's cut lengths) are for where they're
 * needed: a line closing onto a station or depot prefers the standard ones when they fit about as well (see `ODD_COST`).
 */
export const STANDARD_DRAW_TYPES: readonly PieceTypeId[] = ["straight-216", "straight-144", "straight-108", "curve-large"];

/** Pieces' tracks are kept as points this far apart (mm), for retracing. */
export const TRACK_STEP = 12;

/**
 * Every way each piece type can seat on `end`, mirrored or not. Any two ends join, but each drawn piece has a peg end
 * and a hole end, so it's seated through the end of the other kind: through the same kind would be the same shape
 * again (a straight or curve the other way round), only with its peg and hole swapped.
 */
export function candidatesFrom(end: DrawEnd, types: readonly PieceTypeId[] = DRAW_TYPES): readonly DrawCandidate[] {
  // (Kept for each end, by the types asked for: the line looks from the same ends on every move, its ghosts worked out
  // afresh each time, and a candidate's own end is kept the same way, so a search a few pieces deep is made once.)
  let known = candidateMemo.get(end);
  if (!known) candidateMemo.set(end, (known = new Map()));
  const key = types === DRAW_TYPES ? "" : types.join(",");
  const had = known.get(key);
  if (had && had.x === end.x && had.z === end.z && had.heading === end.heading && had.y === end.y && had.kind === end.kind) return had.out;
  const out = candidatesAt(end, types);
  known.set(key, { x: end.x, z: end.z, heading: end.heading, y: end.y, kind: end.kind, out });
  return out;
}

const candidateMemo = new WeakMap<DrawEnd, Map<string, { x: number; z: number; heading: number; y: number; kind: ConnectorKind; out: readonly DrawCandidate[] }>>();

function candidatesAt(end: DrawEnd, types: readonly PieceTypeId[]): DrawCandidate[] {
  const out: DrawCandidate[] = [];
  const seat: Pose = { x: end.x, z: end.z, heading: end.heading + Math.PI };
  for (const type of types) {
    const base = getPieceDef(type, false);
    for (const flipped of base.flippable ? [false, true] : [false]) {
      const def = getPieceDef(type, flipped);
      if (def.connectors.length !== 2) continue;
      const path = def.paths[0];
      const length = path.geom.kind === "line" ? path.geom.length : path.geom.kind === "arc" ? Math.abs(path.geom.radius * path.geom.sweep) : 0;
      for (let entry = 0; entry < 2; entry++) {
        const c = def.connectors[entry];
        if (c.kind === end.kind && def.connectors[1 - entry].kind !== end.kind) continue;
        const exit = 1 - entry;
        const pose = solveParentPose(c.pose, seat, { x: 0, z: 0, heading: 0 });
        const y = end.y - c.y;
        const e = def.connectors[exit];
        const w = transformPose(pose, e.pose, { x: 0, z: 0, heading: 0 });
        out.push({ type, flipped, pose, y, entry, exit, length, end: { x: w.x, z: w.z, heading: w.heading, y: y + e.y, kind: e.kind } });
      }
    }
  }
  return out;
}

/** A ramp seated on `end`, going up (its foot on it) or down (its top on it), or null. */
export function rampFrom(end: DrawEnd, up: boolean): DrawCandidate | null {
  for (const c of candidatesFrom(end, ["ramp"])) if (up ? c.end.y > end.y + 1 : c.end.y < end.y - 1) return c;
  return null;
}

/** A piece's track as points (x, z, heading the line runs), from where it joins the line to its free end. */
export function trackOf(c: DrawCandidate): number[] {
  const def = getPieceDef(c.type, c.flipped);
  const geom = def.paths[0].geom;
  const len = pathLength(geom);
  // Path 0 runs from connector 0: backwards when the line came in at the other end.
  const reverse = c.entry !== def.paths[0].from;
  const steps = Math.max(1, Math.ceil(len / TRACK_STEP));
  const out: number[] = [];
  const sample = createSample();
  const w: Pose = { x: 0, z: 0, heading: 0 };
  for (let i = 0; i <= steps; i++) {
    const d = reverse ? len - (len * i) / steps : (len * i) / steps;
    samplePath(geom, d, sample);
    transformPose(c.pose, { x: sample.x, z: sample.z, heading: sample.heading + (reverse ? Math.PI : 0) }, w);
    out.push(w.x, w.z, w.heading);
  }
  return out;
}

/** A piece's bend: 0 for a straight, or its radius signed by the way it turns (its heading changing by `turn`). */
export function bendOf(type: PieceTypeId, turn: number): number {
  const geom = getPieceDef(type, false).paths[0].geom;
  if (geom.kind !== "arc") return 0;
  return normalizeAngle(turn) < 0 ? -geom.radius : geom.radius;
}
const SAMPLE = createSample();

/** Where a candidate's track has got to `t` mm from where it joins the line (x, z and the way it runs), into `out`. */
export function poseAlong(c: DrawCandidate, t: number, out: Pose): Pose {
  const def = getPieceDef(c.type, c.flipped);
  const geom = def.paths[0].geom;
  const len = pathLength(geom);
  const reverse = c.entry !== def.paths[0].from;
  const d = Math.max(0, Math.min(len, t));
  samplePath(geom, reverse ? len - d : d, SAMPLE);
  return transformPose(c.pose, { x: SAMPLE.x, z: SAMPLE.z, heading: SAMPLE.heading + (reverse ? Math.PI : 0) }, out);
}
