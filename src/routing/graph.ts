/**
 * The track as a graph for routing: the ways out of a piece, where they lead, and how far a stop is (a piece-count
 * search). Routing (router.ts, plan.ts), sections and the way drawn on the map all ask it the same way.
 */
import { connectorRef, getPieceDef, indexOfRef, MAX_CONNECTORS, pieceOfRef, wayAt, type Layout } from "../track";
/** The most track pieces a search for the way to a stop goes through. */
export const SEARCH = 4000;

/** Which switches count as pinned (the layout's own, by default; a caller may ask "what if this one weren't?"). */
export type PinnedTest = (pieceId: number) => boolean;

/**
 * The way out of a piece entered through `entry`: each path from that end (`option` counts them, as switch states do;
 * `path` is its index in the piece's paths), and where it leaves (−1: a buffer). A pinned switch (or a deck) has just
 * the one way it's set to, so the router's `steer` passes it by and `distanceTo` follows only that route. `pinned`
 * says which switches are pinned (the layout's by default).
 */
export function waysFrom(
  layout: Layout,
  pieceId: number,
  entry: number,
  pinned: PinnedTest = (id) => layout.isPinned(id),
): { option: number; path: number; exit: number }[] {
  const piece = layout.getPiece(pieceId);
  if (!piece) return [];
  const def = getPieceDef(piece.type, piece.flipped);
  const paths = def.paths;
  // A deck (a turntable's): only the way it lies now goes anywhere (steering doesn't turn it).
  const open = def.gated ? (layout.deckTurning(pieceId) ? paths.length : layout.switchState(pieceId) % paths.length) : -1;
  const out: { option: number; path: number; exit: number }[] = [];
  for (let i = 0; i < paths.length; i++) {
    const p = paths[i];
    if (open !== -1 && i !== open) continue;
    if (p.from !== entry && p.to !== entry) continue;
    out.push({ option: out.length, path: i, exit: p.from === entry ? (p.to ?? -1) : p.from });
  }
  // A pinned switch: only the route it's set to goes anywhere (steering doesn't throw it), picked as `routeFrom` does.
  if (out.length > 1 && pinned(pieceId)) {
    const set = out[wayAt(def, layout.switchState(pieceId), entry, out.length)];
    return [{ option: 0, path: set.path, exit: set.exit }];
  }
  return out;
}

/** Where track leaving `pieceId` through connector `exit` goes on: the next piece and the end it's entered by. */
export function next(layout: Layout, pieceId: number, exit: number): { pieceId: number; entry: number } | null {
  if (exit < 0) return null;
  const joined = layout.joinedConnector(connectorRef(pieceId, exit));
  return joined === -1 ? null : { pieceId: pieceOfRef(joined), entry: indexOfRef(joined) };
}

/**
 * Does leaving `pieceId` by connector `exit` run against a one-way signal (the tray's One way: a signal mark alone on
 * its joint, guarding trains coming the other way)? Planning does so only where no other way leads there (the user,
 * 2026-12-05: "I would rather trains never went the opposite way against a one-way switch", and a strong preference
 * over a bar: a lone signal on a single line, which trains must come back past, still lets them): such a crossing costs
 * `ONE_WAY_COST` (mm) in a plan, `ONE_WAY_PIECES` in a piece count. A set (a mark each way) guards both ways and costs
 * nothing. No allocation; nothing looked up on a map with no signals.
 */
export function againstOneWay(layout: Layout, pieceId: number, exit: number): boolean {
  if (exit < 0 || layout.signalCount === 0) return false;
  const here = connectorRef(pieceId, exit);
  if (layout.signalAt(here)) return false;
  const other = layout.joinedConnector(here);
  return other !== -1 && layout.signalAt(other) !== undefined;
}

/** What running against a one-way signal adds to a plan (mm): more than any way round on any map (10 km). */
export const ONE_WAY_COST = 10_000_000;
/** The same in a piece count (`PIECE_COSTS`, `wayToward`): more than any search goes through. */
export const ONE_WAY_PIECES = 100_000;

/** What turning back at the end of a line costs a way to a stop, in pieces: a way straight on is better. */
export const TURN_COST = 12;

/**
 * How many pieces from (piece, entry) to `target` along the track; −1 if it can't be reached. A train turns back at
 * the end of a line (a buffer, or track that just stops), so a way may too, at a cost (`TURN_COST`). `pinned` as for
 * `waysFrom`.
 */
export function distanceTo(
  layout: Layout,
  start: { pieceId: number; entry: number },
  target: number,
  pinned: PinnedTest = (id) => layout.isPinned(id),
): number {
  // (Not against a one-way signal if any way leads there; else against it, at `ONE_WAY_PIECES`.)
  const d = depthTo(layout, start, target, pinned, true);
  if (d !== -1 || layout.signalCount === 0) return d;
  const against = depthTo(layout, start, target, pinned, false);
  return against === -1 ? -1 : against + ONE_WAY_PIECES;
}

function depthTo(layout: Layout, start: { pieceId: number; entry: number }, target: number, pinned: PinnedTest, oneWay: boolean): number {
  const seen = new Set<number>([start.pieceId * MAX_CONNECTORS + start.entry]);
  // Ways by length: turning back puts a way further down the list.
  const byDepth: { pieceId: number; entry: number }[][] = [[start]];
  let count = 1;
  for (let depth = 0; depth < byDepth.length && count < SEARCH; depth++) {
    for (const at of byDepth[depth] ?? []) {
      if (at.pieceId === target) return depth;
      const push = (n: { pieceId: number; entry: number }, d: number) => {
        if (seen.has(n.pieceId * MAX_CONNECTORS + n.entry)) return;
        seen.add(n.pieceId * MAX_CONNECTORS + n.entry);
        (byDepth[d] ??= []).push(n);
        count++;
      };
      for (const w of waysFrom(layout, at.pieceId, at.entry, pinned)) {
        const n = next(layout, at.pieceId, w.exit);
        if (n) {
          if (!oneWay || !againstOneWay(layout, at.pieceId, w.exit)) push(n, depth + 1);
        }
        // The end of the line: the train comes back the way it came, through this piece and out where it came in.
        else {
          const back = next(layout, at.pieceId, at.entry);
          if (back && !(oneWay && againstOneWay(layout, at.pieceId, at.entry))) push(back, depth + TURN_COST);
        }
      }
    }
  }
  return -1;
}

/**
 * At a choice (`ways` out of `pieceId`, from `waysFrom`), the option that reaches `target` soonest (as the router's
 * `steer` chooses); −1 if none does. `dist` is the search (`distanceTo` by default; a caller may pass a memo of it).
 */
export function wayToward(
  layout: Layout,
  pieceId: number,
  ways: readonly { option: number; exit: number }[],
  target: number,
  dist: (at: { pieceId: number; entry: number }) => number = (at) => distanceTo(layout, at, target),
): number {
  let best = -1;
  let bestD = Infinity;
  for (const w of ways) {
    const after = next(layout, pieceId, w.exit);
    let d = after ? (after.pieceId === target ? 0 : dist(after)) : -1;
    if (d >= 0 && againstOneWay(layout, pieceId, w.exit)) d += ONE_WAY_PIECES;
    if (d >= 0 && d < bestD) {
      bestD = d;
      best = w.option;
    }
  }
  return best;
}

/** How a `walkOn` ended: the end of the track, a piece with a choice of way (visited), the visitor stopped, too far. */
export type WalkOnEnd = "end" | "choice" | "stopped" | "far";

/**
 * Walk on from leaving `pieceId` by connector `exit`, piece by piece, while the way has no choice: each piece come onto
 * is visited (its entry and its ways on, `waysFrom`), then the walk goes on by its one way. It ends at the end of the
 * track (an open end, a buffer), at a piece with a choice (after visiting it), when the visitor returns false, or after
 * `max` pieces. The one loop behind sections' `edgeAhead`, the boxed-in check's `plainToEnd` and the router's road check.
 */
export function walkOn(
  layout: Layout,
  pieceId: number,
  exit: number,
  visit: (pieceId: number, entry: number, ways: readonly { option: number; path: number; exit: number }[]) => boolean | void,
  max = SEARCH,
): WalkOnEnd {
  let at = pieceId;
  let ex = exit;
  for (let k = 0; k < max; k++) {
    if (ex < 0) return "end";
    const n = next(layout, at, ex);
    if (!n) return "end";
    const ways = waysFrom(layout, n.pieceId, n.entry);
    if (visit(n.pieceId, n.entry, ways) === false) return "stopped";
    if (ways.length !== 1) return ways.length === 0 ? "end" : "choice";
    at = n.pieceId;
    ex = ways[0].exit;
  }
  return "far";
}
