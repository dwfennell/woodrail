import { createSample, findBranch, findCrossing, findCurveSwap, findMerge, findOverlap, findSlip, findThreeWay, getPieceDef, isPlainStraight, MERGE_REACH, straightLength, normalizeAngle, type SwapMiss, pathLength, samplePath, transformPose, type DrawEnd, type DrawLine, type DrawnPiece, type Layout, type PieceSwap, type PieceTypeId, type Pose, type SwapPiece } from "../track";
import { msg, say, tr } from "../i18n";

/**
 * Junctions in a drawn line (Draw N2 phase 2, docs/superpowers/specs/2026-10-17-draw-junctions-ramps-bridges-design.md
 * §3): a line drawn off the middle of a line leaves it through a switch swapped in there (a branch), and one that comes
 * in to a line at 45° and is let go on it joins it through another (a merge). The swaps are worked out here, from the
 * map and the rules the caller gives; DrawHand shows them and puts them down with the line, in one undo step.
 */
export interface JunctionRules {
  readonly layout: Layout;
  /** May this piece go here, the pieces in `ignore` left out (the straights it takes the place of)? Null, or why not. */
  check(type: PieceTypeId, flipped: boolean, pose: Pose, y: number, ignore: ReadonlySet<number>): string | null;
  /** Is a train on this piece? */
  occupied(id: number): boolean;
  /** May the line use one more of this piece, `used` already being in it? Null, or what to say ("Out of switches"). */
  may(type: PieceTypeId, used: number): string | null;
}

/** The finger must go this far (mm) off the line it was pressed on before a branch is decided (as a new line waits). */
export const BRANCH_MOVE = 30;
/** ... and this far (mm) from where it was pressed. */
export const BRANCH_WAY = 50;

/** What it says when a train is on the straight a switch would go in place of. */
export const BUSY_MESSAGE = msg("A train is on that straight");
/** What it says when a train is on the piece a junction would go in place of (a straight, a curve, a switch). */
export function busyOn(type: PieceTypeId): string {
  if (/^straight-\d+$/.test(type)) return say(BUSY_MESSAGE);
  if (type.startsWith("curve")) return tr("A train is on that curve");
  if (type.startsWith("switch")) return tr("A train is on that switch");
  return tr("A train is on that piece");
}
/** What it says when a stroke off a switch leaves it on its branch's side (or back), where no three-way leg goes. */
export const THREE_WAY_SIDE = msg("For a three-way, draw off the switch's other side");
/** The switch a branch goes through faces the way the finger set off: its first this far (mm) from the press. */
export const BRANCH_FACING = 40;
/** What it says when no switch fits there. */
export const NO_ROOM_MESSAGE = msg("No room for a switch there");
/** Can a drag that starts on this piece draw a branch off it (with a switch, Y or three-way swapped in)? */
export const branchesOff = (type: PieceTypeId): boolean => /^straight-\d+$/.test(type) || type === "curve-large" || type === "switch" || makesSlip(type);
/** A 45° crossing (or a single slip): a stroke along a turn from one of its lines onto the other makes it a slip. */
export const makesSlip = (type: PieceTypeId): boolean => type === "crossing-45" || type === "slip-single";
/** How far (mm) the finger goes from the press on a 45° crossing before the turn it runs along is decided. */
export const SLIP_WAY = 70;
/** What it says when a stroke on a 45° crossing doesn't run along a turn from one line to the other. */
export const SLIP_ALONG = msg("For a slip, draw along the turn from one line to the other");

/**
 * A branch's start: wait, refused (and why), a branch (a switch swapped in, the line going on from its branch end), or
 * a slip (a 45° crossing made a slip in place: nothing drawn after it, it goes down as the finger lifts).
 */
export type BranchStart =
  | { readonly kind: "wait" }
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "branch"; readonly swap: PieceSwap }
  | { readonly kind: "slip"; readonly swap: PieceSwap };

/**
 * A press on plain straight `onto` at `press` (on the track, at its height), the finger now at `finger`: wait till it
 * has gone `BRANCH_MOVE` off the line, then the switch it branches through (see `findBranch`), checked where it goes
 * (the straights it replaces left out), or why not.
 */
export function branchFrom(r: JunctionRules, onto: number, press: { x: number; z: number }, finger: { x: number; z: number }, facing?: number): BranchStart {
  const p = r.layout.getPiece(onto);
  if (!p) return { kind: "refused", message: say(NO_ROOM_MESSAGE) };
  if (makesSlip(p.type)) return slipFrom(r, onto, press, finger);
  const off = offTrack(p.type, p.flipped, p.pose, finger);
  // (And its way is taken over its first 50 mm: which way the switch faces is the leg nearer that way.)
  if (off < BRANCH_MOVE || Math.hypot(finger.x - press.x, finger.z - press.z) < BRANCH_WAY) return { kind: "wait" };
  // (The way it set off, if that's known: see `DrawHand.feel`.)
  const way = facing ?? Math.atan2(finger.z - press.z, finger.x - press.x);
  const canTake = (id: number) => !r.occupied(id);
  // Off a straight: a switch in part of its run. Off a large curve: a switch (or Y) in its place. Off a switch's open
  // side: a three-way in its place.
  const w =
    p.type === "curve-large" ? findCurveSwap(r.layout, onto, press.x, press.z, way, canTake) : p.type === "switch" ? findThreeWay(r.layout, onto, way, canTake) : findBranch(r.layout, onto, press.x, press.z, way, canTake);
  if (w.kind === "busy") return { kind: "refused", message: busyOn(p.type) };
  if (w.kind === "none") return { kind: "refused", message: say(p.type === "switch" ? THREE_WAY_SIDE : NO_ROOM_MESSAGE) };
  const short = r.may(w.pieces[0].type, 0);
  if (short) return { kind: "refused", message: short };
  const why = swapBlocked(r, w);
  return why ? { kind: "refused", message: why } : { kind: "branch", swap: w };
}

/**
 * A press on a 45° crossing (or a single slip) at `press`, the finger now at `finger`: wait till it has gone `SLIP_WAY`
 * from the press, then the slip whose turn it ran along (see `findSlip`), checked where it goes, or why not.
 */
function slipFrom(r: JunctionRules, onto: number, press: { x: number; z: number }, finger: { x: number; z: number }): BranchStart {
  if (Math.hypot(finger.x - press.x, finger.z - press.z) < SLIP_WAY) return { kind: "wait" };
  const w = findSlip(r.layout, onto, press, finger, (id) => !r.occupied(id));
  if (w.kind === "busy") return { kind: "refused", message: tr("A train is on that crossing") };
  if (w.kind === "none") return { kind: "refused", message: say(SLIP_ALONG) };
  const short = r.may(w.pieces[0].type, 0);
  if (short) return { kind: "refused", message: short };
  const why = swapBlocked(r, w);
  return why ? { kind: "refused", message: why } : { kind: "slip", swap: w };
}

/**
 * The way the finger set off from a branch's press: its first point `BRANCH_FACING` from the press (radians), or
 * null if none is that far yet. (DrawHand asks it of each move a slow phone ran together, in order.)
 */
export function facingFrom(press: { x: number; z: number }, points: readonly { x: number; z: number }[]): number | null {
  for (const f of points) if (Math.hypot(f.x - press.x, f.z - press.z) >= BRANCH_FACING) return Math.atan2(f.z - press.z, f.x - press.x);
  return null;
}

/**
 * A branch faced the way the finger set off, and the line from it laid nothing (the finger bent back across, QA:
 * 100° then 45°, 80° then 135°): the other way of facing it, where the finger went, with the stroke drawn again from
 * there (`draw` makes the line from an end, as DrawHand does). Null if that's no different, or lays nothing either.
 */
export function branchAgain(
  r: JunctionRules,
  onto: number,
  press: { x: number; z: number },
  finger: { x: number; z: number },
  tried: PieceSwap,
  stroke: readonly { x: number; z: number }[],
  draw: (end: DrawEnd, swap: PieceSwap) => DrawLine,
): { swap: PieceSwap; line: DrawLine } | null {
  const b = branchFrom(r, onto, press, finger);
  if (b.kind !== "branch" || Math.hypot(b.swap.end.x - tried.end.x, b.swap.end.z - tried.end.z) < 1) return null;
  const line = draw(b.swap.end, b.swap);
  for (const p of stroke) line.addPoint(p.x, p.z);
  line.finish();
  return line.placeable().length ? { swap: b.swap, line } : null;
}

const offSample = createSample();
const offPose: Pose = { x: 0, z: 0, heading: 0 };

/** How far (mm) a point is from a piece's track (its paths, every 12 mm along them). */
function offTrack(type: PieceTypeId, flipped: boolean, pose: Pose, at: { x: number; z: number }): number {
  let best = Infinity;
  for (const path of getPieceDef(type, flipped).paths) {
    const len = pathLength(path.geom);
    const n = Math.max(1, Math.ceil(len / 12));
    for (let k = 0; k <= n; k++) {
      samplePath(path.geom, (len * k) / n, offSample);
      transformPose(pose, { x: offSample.x, z: offSample.z, heading: 0 }, offPose);
      best = Math.min(best, Math.hypot(at.x - offPose.x, at.z - offPose.z));
    }
  }
  return best;
}

/** May a swap's pieces go where they go (the straights they replace left out)? Null, or why not. */
function swapBlocked(r: JunctionRules, w: PieceSwap, also: ReadonlySet<number> = new Set()): string | null {
  const ignore = new Set([...w.covers, ...also]);
  for (const p of w.pieces) {
    const why = r.check(p.type, p.flipped, p.pose, p.y, ignore);
    if (why) return why;
  }
  return null;
}

/** A merge at the line's end: how many of its pieces it keeps, then a straight (if any) and the switch it comes in through. */
export interface Merge {
  readonly kind: "merge";
  readonly keep: number;
  readonly links: readonly SwapPiece[];
  readonly swap: PieceSwap;
}

/**
 * The line (`pieces`, those that may go down, from `start`) let go with the finger at `finger`: if that's on or close
 * to a plain straight the line comes in to at 45°, a switch swapped in there, its branch end met by the line's end, or
 * by the end before its last piece (which comes off: it ran on into the line). `taken`: straights already being
 * replaced (a branch's). `switches`: switches the line already uses. Null if none; "short" if the player has no
 * switch for it (what to say).
 */
/** Why the straights to a swap can't go down (the first one's reason), or null. */
function linksBlocked(r: JunctionRules, links: readonly SwapPiece[], ignore: ReadonlySet<number>): string | null {
  for (const l of links) {
    const why = r.check(l.type, l.flipped, l.pose, l.y, ignore);
    if (why) return why;
  }
  return null;
}

export function mergeAt(r: JunctionRules, start: DrawEnd, pieces: readonly DrawnPiece[], finger: { x: number; z: number }, taken: ReadonlySet<number>, switches: number): Merge | { readonly kind: "short"; readonly message: string } | null {
  for (const keep of [pieces.length, pieces.length - 1]) {
    if (keep < 0) continue;
    const e = keep > 0 ? pieces[keep - 1].end : start;
    const m = findMerge(r.layout, e, finger.x, finger.z, (id) => !r.occupied(id) && !taken.has(id));
    if (!m) continue;
    const short = r.may("switch", switches);
    if (short) return { kind: "short", message: short };
    const why = swapBlocked(r, m.swap, taken) ?? linksBlocked(r, m.links, new Set([...taken, ...m.swap.covers]));
    if (why) continue;
    return { kind: "merge", keep, links: m.links, swap: m.swap };
  }
  return null;
}

/** A crossing the line goes on through: how many of its pieces it keeps, the straight to it (if any), and the swap (its `exit`, where the line goes on). */
export interface Crossing {
  readonly kind: "crossing";
  readonly keep: number;
  readonly links: readonly SwapPiece[];
  readonly swap: PieceSwap;
}

/**
 * The line (`pieces`, those that may go down, from `start`) stopped where it ran into a plain straight's run: a
 * crossing (or a 45° crossing) swapped into the run there, the line going on across it (see `findCrossing`), from its
 * end or the end before its last piece. `taken`: straights already being replaced; `used`: crossings the line already
 * has of each type. Null if none; "short" if the player has none of the crossing it needs (what to say).
 */
export function crossingAt(
  r: JunctionRules,
  start: DrawEnd,
  pieces: readonly DrawnPiece[],
  taken: ReadonlySet<number>,
  used: (type: PieceTypeId) => number,
): Crossing | { readonly kind: "short"; readonly message: string } | null {
  for (const keep of [pieces.length, pieces.length - 1]) {
    if (keep < 0) continue;
    const e = keep > 0 ? pieces[keep - 1].end : start;
    const c = findCrossing(r.layout, e, (id) => !r.occupied(id) && !taken.has(id));
    if (!c) continue;
    const type = c.swap.pieces[0].type;
    const short = r.may(type, used(type));
    if (short) return { kind: "short", message: short };
    const why = swapBlocked(r, c.swap, taken) ?? linksBlocked(r, c.links, new Set([...taken, ...c.swap.covers]));
    if (why) continue;
    return { kind: "crossing", keep, links: c.links, swap: c.swap };
  }
  return null;
}

/** All that goes down for a line with its swaps: the straights taken up, and the pieces put down (the branch's swap first, then the crossings', then the line, then the merge). */
export function linePlan(
  branch: PieceSwap | null,
  pieces: readonly DrawnPiece[],
  merge: Merge | null,
  crossed: { readonly pieces: readonly SwapPiece[]; readonly covers: readonly number[] } = { pieces: [], covers: [] },
): { covers: number[]; pieces: SwapPiece[]; line: number } {
  const keep = merge ? merge.keep : pieces.length;
  // The branch's swap, then what the line laid before each crossing it went on through (and the crossings), then the line.
  const out: SwapPiece[] = [...(branch?.pieces ?? []), ...crossed.pieces];
  const line = out.length;
  for (const p of pieces.slice(0, keep)) out.push({ type: p.type, pose: p.pose, y: p.y, flipped: p.flipped });
  if (merge) out.push(...merge.links);
  if (merge) out.push(...merge.swap.pieces);
  return { covers: [...(branch?.covers ?? []), ...crossed.covers, ...(merge?.swap.covers ?? [])], pieces: out, line };
}

/**
 * Let go at most this far (mm) to either side of a line the stroke ran into, beyond a merge's reach (see `mergeAt`)
 * and short of going on across it: still a merge, where the stroke meets the line (see `mergePast`).
 */
export const MERGE_PAST = 150;

/**
 * The line (`pieces`, its last one stopped by a plain straight) let go a little past that straight, beyond a merge's
 * reach of the finger but short of going on across: the merge it makes where the stroke's way meets the straight's
 * line, as if let go there (QA: let go about 70 mm past a line, it laid nothing at all). Null if none, or "short".
 */
export function mergePast(
  r: JunctionRules,
  start: DrawEnd,
  pieces: readonly DrawnPiece[],
  finger: { x: number; z: number },
  taken: ReadonlySet<number>,
  switches: number,
): ReturnType<typeof mergeAt> {
  const stop = pieces.findIndex((p) => p.blocked);
  const last = stop === -1 ? undefined : pieces[stop];
  if (!last || last.blockedBy !== "piece") return null;
  const hit = ranInto(r.layout, last, taken);
  const q = hit === -1 ? undefined : r.layout.getPiece(hit);
  if (!q || !isPlainStraight(q.type)) return null;
  const placeable = pieces.slice(0, stop);
  const e = placeable.length ? placeable[placeable.length - 1].end : start;
  const nx = -Math.sin(q.pose.heading);
  const nz = Math.cos(q.pose.heading);
  const side = (p: { x: number; z: number }) => (p.x - q.pose.x) * nx + (p.z - q.pose.z) * nz;
  if (Math.abs(side(finger)) > MERGE_PAST) return null;
  const dn = Math.cos(e.heading) * nx + Math.sin(e.heading) * nz;
  if (Math.abs(dn) < 0.2) return null;
  const t = -side(e) / dn;
  const meet = { x: e.x + Math.cos(e.heading) * t, z: e.z + Math.sin(e.heading) * t };
  return mergeAt(r, start, placeable, meet, taken, switches);
}

/** A piece stopped "in the way" this close (mm) to a straight's line by its free end ran into it (not overlapping it). */
const RAN_INTO = 60;

/**
 * The piece a drawn piece stopped "in the way" ran into: one it overlaps, else the plain straight its free end comes
 * within `RAN_INTO` of (the rules keep track a little apart, not only from overlapping), or −1. `taken` left out.
 */
function ranInto(layout: Layout, p: DrawnPiece, taken: ReadonlySet<number>): number {
  const hit = findOverlap(layout, p.type, p.flipped, p.pose, p.y, taken);
  if (hit !== -1) return hit;
  let best = -1;
  let bestD = RAN_INTO;
  for (const id of layout.pieceIds()) {
    const q = layout.getPiece(id)!;
    if (taken.has(id) || !isPlainStraight(q.type) || Math.abs(q.y - p.y) > 20) continue;
    const l = straightLength(q.type, q.flipped);
    const ux = Math.cos(q.pose.heading);
    const uz = Math.sin(q.pose.heading);
    const dx = p.end.x - q.pose.x;
    const dz = p.end.z - q.pose.z;
    const along = dx * ux + dz * uz;
    const d = Math.abs(-dx * uz + dz * ux);
    if (along < -RAN_INTO || along > l + RAN_INTO || d >= bestD) continue;
    best = id;
    bestD = d;
  }
  return best;
}

/** Why a junction couldn't be made where a drawn line ran into a line (see `junctionWhy`). */
export const JUNCTION_STRAIGHT = msg("A junction can only go into a straight piece");
export const JUNCTION_ANGLE = msg("Meet the line at 45° to join it, or square on to cross it");
export const JUNCTION_END = msg("Too near the end of that line for a junction");
export const JUNCTION_GAP = msg("Can't line up a junction just there: try a little further along");
export const JUNCTION_JOINT = msg("Too near a joint or the line's end for a junction: try a little further along");
export const NO_ROOM_CROSSING = msg("No room for a crossing there");
export const GO_ACROSS = msg("Go on across the line to cross it");

/** Track a drawn line could have met to make a junction (a merge or crossing goes into a plain straight of it). */
const TRACK = /^(straight|curve|s-curve|switch|crossing|bridge|ramp|double)/;
/** Within this (radians) of 45° or 90° to the line it meets, a junction was what the stroke was after. */
const SHAPE_SLACK = (12 * Math.PI) / 180;

/**
 * The line (`pieces`, its last one stopped by another piece) was let go with no merge, and no crossing it went on
 * through: why there's no junction where it ran into a line, from what the searches found, or null if nothing
 * junction-shaped was tried (it ran into something that isn't track, or met it at no angle a junction takes), when
 * the plain "in the way" stands. `finger`: where it was let go; `taken`: straights already being replaced; `used`:
 * how many of each piece the line's swaps already use. Asked once, when the finger lifts.
 */
export function junctionWhy(
  r: JunctionRules,
  start: DrawEnd,
  pieces: readonly DrawnPiece[],
  finger: { x: number; z: number },
  taken: ReadonlySet<number>,
  used: (type: PieceTypeId) => number,
): string | null {
  const last = pieces[pieces.length - 1];
  if (!last?.blocked || last.blockedBy !== "piece") return null;
  const hit = ranInto(r.layout, last, taken);
  const q = hit === -1 ? undefined : r.layout.getPiece(hit);
  if (!q || !TRACK.test(q.type)) return null;
  const placeable = pieces.slice(0, -1).filter((p) => !p.blocked);
  const e = placeable.length ? placeable[placeable.length - 1].end : start;
  // The angle between the line's way and the one it ran into (either way along it): 0 to 90°.
  let a = Math.abs(normalizeAngle(e.heading - q.pose.heading));
  if (a > Math.PI / 2) a = Math.PI - a;
  const square = Math.abs(a - Math.PI / 2) <= SHAPE_SLACK;
  const slant = Math.abs(a - Math.PI / 4) <= SHAPE_SLACK;
  if (!isPlainStraight(q.type)) return square || slant ? say(JUNCTION_STRAIGHT) : null;
  if (!square && !slant) return say(JUNCTION_ANGLE);
  if (r.occupied(hit)) return say(BUSY_MESSAGE);
  // A crossing if it was let go past the line (or met it square: a merge comes in at 45°), else a merge.
  const nx = -Math.sin(q.pose.heading);
  const nz = Math.cos(q.pose.heading);
  const side = (p: { x: number; z: number }) => (p.x - q.pose.x) * nx + (p.z - q.pose.z) * nz;
  const across = square || (side(e) * side(finger) < 0 && Math.abs(side(finger)) > MERGE_REACH);
  const type: PieceTypeId = !across ? "switch" : square ? "crossing" : "crossing-45";
  const short = r.may(type, used(type));
  if (short) return short;
  // Where the line's way meets that line: a merge is looked for there (as if let go on it).
  const dn = Math.cos(e.heading) * nx + Math.sin(e.heading) * nz;
  const t = Math.abs(dn) < 1e-6 ? 0 : -side(e) / dn;
  const meet = { x: e.x + Math.cos(e.heading) * t, z: e.z + Math.sin(e.heading) * t };
  const canTake = (id: number) => !r.occupied(id) && !taken.has(id);
  const miss: SwapMiss = { stage: 0 };
  for (const keep of [placeable.length, placeable.length - 1]) {
    if (keep < 0) continue;
    const from = keep > 0 ? placeable[keep - 1].end : start;
    const m = across ? findCrossing(r.layout, from, canTake, miss) : findMerge(r.layout, from, meet.x, meet.z, canTake, miss);
    if (!m) continue;
    if (swapBlocked(r, m.swap, taken) ?? linksBlocked(r, m.links, new Set([...taken, ...m.swap.covers]))) return say(across ? NO_ROOM_CROSSING : NO_ROOM_MESSAGE);
    // It would have gone in: a crossing, had the finger gone on across; a merge, had it been let go on the line.
    return across ? say(GO_ACROSS) : null;
  }
  return say([JUNCTION_ANGLE, JUNCTION_END, JUNCTION_GAP, JUNCTION_JOINT, JUNCTION_JOINT, BUSY_MESSAGE][miss.stage]);
}
