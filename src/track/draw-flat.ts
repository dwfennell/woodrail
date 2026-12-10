import { SMALL_CURVE_RADIUS } from "./constants";
import { getPieceDef, type PieceTypeId } from "./pieces";
import { DRAW_TYPES } from "./draw-candidates";

/**
 * Drawing track (see `draw-path.ts`): what pieces cost, and the plan search along a straight stroke
 * (`DrawLine.chooseFlat`), which lays the line on the eighths either side of the stroke within a band of it.
 */

/** Each mm the pair of pieces gains along the stroke is worth this much (long pieces win on a straight run). */
export const ADVANCE = 1 / 120;

/** Finishing: stopping this many mm short of the stroke's end costs one unit (so the line ends a little short, or a little past, whichever fits). */
export const SIGMA_SHORT = 20;

/** What each piece costs on its own: fewer pieces look calmer, and the tight curve and the mini are for when they're needed. */
const PIECE_COST: Partial<Record<PieceTypeId, number>> = { "straight-54": 0.9, "straight-108": 0.4, "curve-small": 1.5 };
const BASE_PIECE_COST = 0.3;
export const pieceCost = (t: PieceTypeId): number => BASE_PIECE_COST + (PIECE_COST[t] ?? 0);

/** The least any piece costs. */
const MIN_PIECE_COST = BASE_PIECE_COST;

/**
 * A piece bending another way from the one before it (another radius, or the other hand) costs this much, and going
 * from straight to curve or back this much: a steady curve stays one radius, and a straight run doesn't kink.
 */
const REBEND_COST = 0.4;
const RESHAPE_COST = 0.3;

/** A line running the stroke's way (this close, radians) and on it (this close, mm) is left to the usual scoring. */
export const FLAT_ON_H = 0.06;
export const FLAT_ON_D = 15;

/**
 * Along a straight stroke the line may lie this far (mm) to either side of it for nothing; each `BAND_SIGMA` mm further
 * costs one unit (at each piece's end, and where a curve lies furthest off). A curve there costs `BAND_CURVE` more
 * than its piece does (it steps the line back toward the finger, so fewer is calmer). Plans are looked at this many
 * pieces ahead.
 */
export const BAND = 50;
const BAND_SIGMA = 5;
const BAND_CURVE = 1;

/** The tight curve, a kink in a straight line, costs this much more there. */
const BAND_TIGHT = 2;

/** A curve straight after another (a step with no straight between) costs this much more: a run of them is a snake. */
const BAND_PAIR = 1.5;

/**
 * A curve of another kind than the staircase's curve before it costs this much more there: the steps alike (QA: s108
 * wide s144 large~ s108), where they fit about as well.
 */
const BAND_MIX = 0.5;

/**
 * The staircase's step after a piece (see `BAND_MIX`): a curve starts one (its bend), unless it ends one (it turns back
 * from the step's first curve, `step`); a straight carries it on, unless one already came between (`prev` 0).
 */
const stepAfter = (step: number, bend: number, prev: number): number => (bend ? (step && Math.sign(step) !== Math.sign(bend) ? 0 : bend) : prev ? step : 0);

/** The mini straight costs this much more there (a step is cleaner without one). */
const BAND_MINI = 1;

/**
 * Finishing, a plan that ends on a curve costs this much more: the line would end turned off the stroke's way, a step
 * begun and not finished, only to put its end a little nearer where the finger lifted (anywhere in the band will do).
 */
const BAND_LAST_CURVE = 3;

/** Finishing, each this much (mm) further than half the band off the stroke's end costs one unit. */
const BAND_STOP = 25;

/** Finishing, each this much (mm) past the stroke's end costs one unit. */
const BAND_OVER = 30;
export const FLAT_DEPTH = 3;

/**
 * At most this many pieces are looked at in one plan search (with 7 types, three deep is 399 at most; cutting branches
 * that can't win leaves far fewer). Past it the best plan found so far is laid.
 */
export const FLAT_NODES = 400;

/** While drawing, a plan should leave the line able to run on straight this far (mm) in the band. */
const FLAT_RUN = 100;
export const EIGHTH = Math.PI / 4;
const SIN_EIGHTH = Math.sin(EIGHTH);
const COS_EIGHTH = Math.cos(EIGHTH);

export function rebendCost(p: number, q: number): number {
  if (p === q) return 0;
  return p === 0 || q === 0 ? RESHAPE_COST : REBEND_COST;
}

/**
 * The plan search along a straight stroke (`DrawLine.chooseFlat`): its inputs and the best plan so far. One shared
 * scratch, so a search allocates nothing.
 */
export const FLAT = {
  /** The chord: a point on it, and the way it runs (and its angle); the low eighth of the two either side of it. */
  cx: 0,
  cz: 0,
  ux: 1,
  uz: 0,
  theta: 0,
  lo: 0,
  /** How far the chord's way is round from the low eighth, and back from the high one: sine and cosine. */
  sinOff: [0, 0],
  cosOff: [1, 1],
  /** How far along the chord the stroke's end is. */
  alongEnd: 0,
  finishing: false,
  types: DRAW_TYPES as readonly PieceTypeId[],
  /** Pieces it may still look at (see `FLAT_NODES`). */
  budget: 0,
  bestCost: Infinity,
  bestType: null as PieceTypeId | null,
  bestTurn: 0,
};

/** The band's cost `y` mm to the side of the chord. */
const flatBand = (y: number): number => (Math.max(0, Math.abs(y) - BAND) / BAND_SIGMA) ** 2;

/**
 * Finishing: how far short of, or past, the stroke's end the line stops, and how far to its side (anywhere in the band
 * will do, but nearer the finger is better at the very end).
 */
export function flatStop(along: number, y: number): number {
  const short = FLAT.alongEnd - along;
  return (short > 0 ? (short / SIGMA_SHORT) ** 2 : (short / BAND_OVER) ** 2) + (Math.max(0, Math.abs(y) - BAND / 2) / BAND_STOP) ** 2;
}

/**
 * Depth first, from (x, z) heading along the low eighth or the high, the bend before and the cost so far; the plan's
 * first piece and its turn. A branch is cut once what it has cost, less all the stroke it could still cover, is no
 * better than the best plan found (every piece costs something, and covering stroke is the only gain); and the search
 * stops after `FLAT_NODES` pieces, keeping the best plan found by then.
 */
export function flatSearch(depth: number, x: number, z: number, low: boolean, prev: number, cost: number, first: PieceTypeId | null, firstTurn: number, step: number): void {
  const f = FLAT;
  const h = low ? f.lo : f.lo + EIGHTH;
  const fx = Math.cos(h);
  const fz = Math.sin(h);
  const along = (x - f.cx) * f.ux + (z - f.cz) * f.uz;
  const types = f.types;
  for (let t = 0; t < types.length; t++) {
    if (f.budget-- <= 0) return;
    const type = types[t];
    const g = FLAT_GEOM[type];
    let ex: number;
    let ez: number;
    let mid = 0;
    let bend = 0;
    let turn = 0;
    if (g.radius === 0) {
      ex = x + fx * g.length;
      ez = z + fz * g.length;
    } else {
      // Onto the other eighth: up from the low one, down from the high.
      turn = low ? 1 : -1;
      bend = turn * g.radius;
      const a = g.radius * SIN_EIGHTH;
      const b = turn * g.radius * (1 - COS_EIGHTH);
      ex = x + fx * a - fz * b;
      ez = z + fz * a + fx * b;
      // The curve's furthest from the chord, where it runs the chord's way (the stroke's way lies between the eighths).
      const am = g.radius * f.sinOff[low ? 0 : 1];
      const bm = turn * g.radius * (1 - f.cosOff[low ? 0 : 1]);
      mid = flatBand((z + fz * am + fx * bm - f.cz) * f.ux - (x + fx * am - fz * bm - f.cx) * f.uz);
    }
    const y = (ez - f.cz) * f.ux - (ex - f.cx) * f.uz;
    const a1 = (ex - f.cx) * f.ux + (ez - f.cz) * f.uz;
    let next = cost + pieceCost(type) + (type === "straight-54" ? BAND_MINI : 0) + (bend ? BAND_CURVE + (g.radius === SMALL_CURVE_RADIUS ? BAND_TIGHT : 0) + (prev ? BAND_PAIR : 0) + (step && Math.sign(step) !== Math.sign(bend) && Math.abs(step) !== g.radius ? BAND_MIX : 0) : 0) + rebendCost(prev, bend) + flatBand(y) + mid;
    if (!f.finishing) next -= (Math.min(a1, f.alongEnd) - Math.min(along, f.alongEnd)) * ADVANCE;
    const ff = first ?? type;
    const ft = first ? firstTurn : turn;
    // While drawing, where a plan leaves the line counts too: running on straight from there a little way, the finger
    // going on as it was, it should still be in the band (else the next piece has to turn straight away).
    const h1 = bend ? (low ? f.lo + EIGHTH : f.lo) : h;
    const total = f.finishing ? next + flatStop(a1, y) + (bend ? BAND_LAST_CURVE : 0) : next + flatBand(y + Math.sin(h1 - f.theta) * FLAT_RUN);
    // While drawing, a plan is taken as far as the stroke goes (or as many pieces as are looked at): stopping short
    // would hide where going on from there leads.
    const ends = f.finishing || depth === 1 || a1 >= f.alongEnd;
    if (ends && total < f.bestCost) {
      f.bestCost = total;
      f.bestType = ff;
      f.bestTurn = ft;
    }
    // Nothing more to gain past the stroke's end while drawing (nobody knows yet where the finger goes); nor down a
    // branch that can't beat the best plan even covering all the stroke left.
    if (depth > 1 && (f.finishing || a1 < f.alongEnd)) {
      const gain = f.finishing ? 0 : Math.max(0, f.alongEnd - a1) * ADVANCE;
      if (next + MIN_PIECE_COST - gain < f.bestCost) flatSearch(depth - 1, ex, ez, bend ? !low : low, bend, next, ff, ft, stepAfter(step, bend, prev));
    }
  }
}

/** Each drawn piece's shape, for planning along a straight stroke: a straight's length, or a curve's radius (an eighth of a turn). */
const FLAT_GEOM = Object.fromEntries(
  DRAW_TYPES.map((t) => {
    const geom = getPieceDef(t, false).paths[0].geom;
    return [t, geom.kind === "arc" ? { length: 0, radius: geom.radius } : { length: geom.kind === "line" ? geom.length : 0, radius: 0 }];
  }),
) as Record<PieceTypeId, { length: number; radius: number }>;
