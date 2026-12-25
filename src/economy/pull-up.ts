/**
 * Where a train pulls up at a depot for its crane, by the track's lie: how far its nose still has to go to its spot
 * (`pullUpRoom`, `STOP_SHORT` short of the depot's far end), how much further a train too long for the depot pulls up
 * to clear points behind it or to meet the line's end just past it (`pullUpExtra`), the speed it may run in at
 * (`pullUpCap`), where along the depot each car stands (`carAlong`), and whether any of it is over points (`overPoints`).
 * Functions of the layout and the train only: split out of `Economy` (economy.ts), which keeps each visit's state.
 * (Spec: docs/superpowers/specs/2026-11-16-load-in-place.md.)
 */
import { connectorRef, getPieceDef, pathExitConnector, pathLength, type Layout } from "../track";
import { ADV_OK, brakeTo, CAR_SPECS, COUPLER_GAP, SIM_DT, walkTrack, type Cursor, type Train } from "../sim";
import { CRAWL_SPEED } from "./constants";
import type { DepotState } from "./economy";

/** A train's nose this close to its pull-up spot (mm) counts as there. */
export const AT_CRANE = 0.5;
/** A train braking to wait at its stop (auto-spacing) stops this far (mm) short of the stop's far end. */
export const STOP_SHORT = 6;
/** A line's end this near past a depot's far end: a train pulls up to it there (`endPast`). */
const END_REACH = 300;

/** The first (leading) bogie of a train on this piece, or −1. */
export function leadOn(train: Train, pieceId: number): number {
  for (let k = 0; k < train.bogies.length; k++) if (train.bogies[k].pieceId === pieceId) return k;
  return -1;
}

/** A cursor's distance from its path's `from` end. */
export function along(c: Cursor, len: number): number {
  return c.reversed ? len - c.s : c.s;
}

/** The length (mm) of a depot's piece's way, or a yard's length off the map. */
export function depotLength(layout: Layout, d: DepotState): number {
  const p = layout.getPiece(d.pieceId);
  return p ? pathLength(getPieceDef(p.type, p.flipped).paths[0].geom) : 216;
}

/**
 * How far (mm) this train's nose still has to go to its pull-up spot at depot `d`: `STOP_SHORT` short of the end of
 * the depot it's heading for, or that and its visit's `extra` on (its tail clear of points behind). Negative (or 0)
 * once there, or with its nose past the spot already (it's served where it stands).
 */
export function pullUpRoom(layout: Layout, train: Train, d: DepotState, extra: number): number {
  const front = train.bogies[0];
  const inset = CAR_SPECS[train.cars[0].kind].bogieInset;
  const len = depotLength(layout, d);
  if (front.pieceId === d.pieceId) return (front.reversed ? along(front, len) : len - along(front, len)) - inset - STOP_SHORT + Math.max(0, extra);
  if (extra <= 0) return -1;
  // Its nose over the far joint, pulling up a little further on: how far past the joint its front axle is.
  const k = leadOn(train, d.pieceId);
  if (k < 0) return -1;
  const b = train.bogies[k];
  const end: Cursor = { pieceId: d.pieceId, pathIndex: b.pathIndex, reversed: b.reversed, s: len };
  let past = -1;
  walkTrack(layout, end, extra + inset + 1, (pieceId, _path, reversed, from) => {
    if (pieceId === d.pieceId || pieceId !== front.pieceId || reversed !== front.reversed) return;
    past = from + front.s;
    return false;
  });
  return past < 0 ? -1 : extra - STOP_SHORT - inset - past;
}

/**
 * A train longer than depot `d` standing with its nose by the far end has its tail back on the track it came in on.
 * If points or a crossing are there, it pulls up further on, just far enough for its tail to clear them, but only
 * over plain track (no points, crossing, signal or end of the line under its nose): how much further (mm), or 0.
 * Asked once a visit. (Spec: docs/superpowers/specs/2026-11-16-load-in-place.md, "Too long for the depot".)
 */
export function pullUpExtra(layout: Layout, train: Train, d: DepotState): number {
  // The line's end just past the depot (a terminus): it pulls up to it, so it turns back while it's worked, as it did
  // creeping under the crane (stopping short, it ran on to the end after, waited and came back: 5 s a round trip).
  const end = endPast(layout, train, d);
  let length = 0;
  for (const car of train.cars) length += CAR_SPECS[car.kind].length + COUPLER_GAP;
  // (Its front axle a little into it, so it runs up against the end (as the sim stops a train: by its front axle)
  // and its wait to turn back begins as it stops. Only while its last car still stands wholly in the yard: a short
  // train pulled up to an end well past the depot would leave it, and be worked nowhere.)
  const pull = end + CAR_SPECS[train.cars[0].kind].bogieInset + 2;
  if (end >= 0 && pull - (length - COUPLER_GAP) + CAR_SPECS[train.cars[train.cars.length - 1].kind].length <= 0) return pull + STOP_SHORT;
  const front = train.bogies[0];
  const len = depotLength(layout, d);
  const behind = length - COUPLER_GAP - (len - STOP_SHORT);
  if (behind <= 0) return 0;
  const meets = (pieceId: number) => {
    const p = layout.getPiece(pieceId);
    const def = p && getPieceDef(p.type, p.flipped);
    return !def || def.paths.length > 1 || !!def.signal;
  };
  // Back from the depot's near end along the way it came: where the first points or crossing begins.
  let q = -1;
  walkTrack(layout, { pieceId: d.pieceId, pathIndex: front.pathIndex, reversed: !front.reversed, s: len }, behind, (pieceId, _path, _rev, from) => {
    if (pieceId === d.pieceId || !meets(pieceId)) return;
    q = from;
    return false;
  });
  if (q < 0) return 0;
  const need = behind - q + 4;
  // On from the far end: plain track for its nose, no signal at a joint it would stand over.
  const over = need - STOP_SHORT;
  if (over <= 0) return need;
  const def = getPieceDef(layout.getPiece(d.pieceId)!.type, layout.getPiece(d.pieceId)!.flipped);
  const exit = pathExitConnector(def, front.pathIndex, front.reversed);
  if (exit === -1 || layout.signalAt(connectorRef(d.pieceId, exit))) return 0;
  let clear = true;
  const ended = walkTrack(layout, { pieceId: d.pieceId, pathIndex: front.pathIndex, reversed: front.reversed, s: len }, over + 2, (pieceId, path, reversed, _from, to) => {
    if (pieceId === d.pieceId) return;
    if (meets(pieceId)) return (clear = false);
    const p = layout.getPiece(pieceId)!;
    const out = pathExitConnector(getPieceDef(p.type, p.flipped), path, reversed);
    if (to < over + 2 && (out === -1 || layout.signalAt(connectorRef(pieceId, out)))) return (clear = false);
  });
  return clear && ended === ADV_OK ? need : 0;
}

/**
 * How far past depot `d`'s far end (in this train's way) the line ends (a buffer, or track that just stops), over plain
 * track (no points, crossing or signal), within `END_REACH`; −1 if it doesn't.
 */
function endPast(layout: Layout, train: Train, d: DepotState): number {
  const front = train.bogies[0];
  const len = depotLength(layout, d);
  const piece = layout.getPiece(d.pieceId);
  if (!piece) return -1;
  const exit = pathExitConnector(getPieceDef(piece.type, piece.flipped), front.pathIndex, front.reversed);
  if (exit === -1) return 0;
  if (layout.signalAt(connectorRef(d.pieceId, exit))) return -1;
  let plain = true;
  let far = 0;
  const ended = walkTrack(layout, { pieceId: d.pieceId, pathIndex: front.pathIndex, reversed: front.reversed, s: len }, END_REACH, (pieceId, path, reversed, _from, to) => {
    if (pieceId === d.pieceId) return;
    const p = layout.getPiece(pieceId)!;
    const def = getPieceDef(p.type, p.flipped);
    if (def.paths.length > 1 || def.signal) return (plain = false);
    far = to;
    const out = pathExitConnector(def, path, reversed);
    if (out !== -1 && layout.signalAt(connectorRef(pieceId, out))) return (plain = false);
  });
  return plain && ended !== ADV_OK ? far : -1;
}

/** The speed a train may run in at to stop at its pull-up spot (as at a red signal), landing on it exactly. */
export function pullUpCap(room: number): number {
  if (room <= AT_CRANE) return 0;
  return Math.max(brakeTo(room), Math.min(CRAWL_SPEED, room / SIM_DT));
}

/**
 * Where along depot `d`'s piece (mm from its path's start) car `c` of this train stands, its middle: from its bogies
 * when it's on the piece, else counted along the train from a bogie that is (cars off the depot, a long train). For
 * the crane's run to it, and so the nearest wagon is worked first.
 */
export function carAlong(layout: Layout, train: Train, c: number, d: DepotState): number {
  const len = depotLength(layout, d);
  const front = train.bogies[2 * c];
  const rear = train.bogies[2 * c + 1];
  if (front.pieceId === d.pieceId && rear.pieceId === d.pieceId) return (along(front, len) + along(rear, len)) / 2;
  const k = leadOn(train, d.pieceId);
  if (k < 0) return d.craneAt;
  // Distances from the train's nose, along it.
  let nose = 0;
  let atK = 0;
  let atC = 0;
  for (let i = 0; i < train.cars.length; i++) {
    const spec = CAR_SPECS[train.cars[i].kind];
    if (i === k >> 1) atK = nose + ((k & 1) === 0 ? spec.bogieInset : spec.length - spec.bogieInset);
    if (i === c) atC = nose + spec.length / 2;
    nose += spec.length + COUPLER_GAP;
  }
  const b = train.bogies[k];
  return along(b, len) - (b.reversed ? -1 : 1) * (atC - atK);
}

/**
 * Is any of this train (its cars' bodies, end to end) over points or a crossing (a piece where ways meet)? A walk over
 * the pieces under it; asked once as it halts.
 */
export function overPoints(layout: Layout, train: Train): boolean {
  const meets = (pieceId: number) => {
    const p = layout.getPiece(pieceId);
    return !!p && getPieceDef(p.type, p.flipped).paths.length > 1;
  };
  for (const b of train.bogies) if (meets(b.pieceId)) return true;
  // The overhang past each end axle.
  const first = train.bogies[0];
  const last = train.bogies[train.bogies.length - 1];
  const lp = layout.getPiece(last.pieceId);
  const ends: [Cursor, number][] = [[first, CAR_SPECS[train.cars[0].kind].bogieInset]];
  if (lp) {
    const len = pathLength(getPieceDef(lp.type, lp.flipped).paths[last.pathIndex].geom);
    ends.push([{ pieceId: last.pieceId, pathIndex: last.pathIndex, reversed: !last.reversed, s: len - last.s }, CAR_SPECS[train.cars[train.cars.length - 1].kind].bogieInset]);
  }
  for (const [c, over] of ends) {
    let hit = false;
    walkTrack(layout, c, over, (pieceId) => {
      if (pieceId !== c.pieceId && meets(pieceId)) hit = true;
      return !hit;
    });
    if (hit) return true;
  }
  return false;
}
