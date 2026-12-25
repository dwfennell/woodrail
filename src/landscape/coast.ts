import { hashInts } from "./edges";
import { PLOT_COLS, PLOT_ROWS } from "./grid";

/**
 * The coast: every map (since the coast came in) has the sea along one side, a plot or two beyond the start region,
 * so it's one or two plots' purchase away. Plots past the coast are all sea; the coast plots have a wavy shoreline
 * with a strip of sand. Worked out from the seed and the square alone (like the hills), so plots either side of an
 * edge agree on it whichever is generated first.
 */
export interface Coast {
  /** Which way the sea is from the start region. */
  readonly side: "n" | "e" | "s" | "w";
  /** The coast plots' index along the way out (pz for n and s, px for e and w). */
  readonly plot: number;
  readonly seed: number;
}

/** Squares of sand between the grass and the sea. */
export const SAND = 2;
/** The start region's plots (see `START_REGION`): px −1…0, pz −1…0. */
const START = { px0: -1, px1: 0, pz0: -1, pz1: 0 };

const coasts = new Map<number, Coast>();

/** A seed's coast. The starter map's is the next plot out; others' one or two plots out. */
export function coastOf(seed: number, starter = false): Coast {
  const key = starter ? -seed - 1 : seed;
  let c = coasts.get(key);
  if (c) return c;
  const h = hashInts(seed, 0xc0a57);
  const side = (["n", "e", "s", "w"] as const)[h % 4];
  const out = starter ? 1 : 1 + ((h >>> 3) % 2);
  const plot = side === "n" ? START.pz0 - out : side === "s" ? START.pz1 + out : side === "w" ? START.px0 - out : START.px1 + out;
  c = { side, plot, seed };
  if (coasts.size > 64) coasts.clear();
  coasts.set(key, c);
  return c;
}

/** Smooth noise along a line, 0–1: hashed values at whole numbers, eased between. */
function lineNoise(seed: number, x: number): number {
  const i = Math.floor(x);
  const t = x - i;
  const e = t * t * (3 - 2 * t);
  const a = hashInts(seed, i, 0x5ea) / 4294967296;
  const b = hashInts(seed, i + 1, 0x5ea) / 4294967296;
  return a + (b - a) * e;
}

/** Each coast's shore depths worked out so far, by `along` (the shore is the same along its whole length). */
const depths = new WeakMap<Coast, Map<number, number>>();

/** How far the shore is into a coast plot (squares from its land edge) at `along` (a column, or a row). */
function shoreDepth(c: Coast, along: number): number {
  let known = depths.get(c);
  if (!known) depths.set(c, (known = new Map()));
  let d = known.get(along);
  if (d === undefined) {
    if (known.size > 20000) known.clear();
    known.set(along, (d = depthAt(c, along)));
  }
  return d;
}

function depthAt(c: Coast, along: number): number {
  const span = c.side === "n" || c.side === "s" ? PLOT_ROWS : PLOT_COLS;
  const wave = lineNoise(c.seed, along / 9) * 0.7 + lineNoise(c.seed + 1, along / 3.5) * 0.3;
  // From about a third to two thirds of the way across, leaving room for land (and a town) on the land side.
  return Math.round(span * (0.3 + 0.38 * wave));
}

/**
 * Where the shore is at `along` (a column for a coast to the north or south, else a row): the line, in squares along
 * the way out to sea, between the last square of land and the first of sea.
 */
export function shoreLine(c: Coast, along: number): number {
  switch (c.side) {
    case "s":
      return c.plot * PLOT_ROWS + shoreDepth(c, along);
    case "n":
      return (c.plot + 1) * PLOT_ROWS - shoreDepth(c, along);
    case "e":
      return c.plot * PLOT_COLS + shoreDepth(c, along);
    case "w":
      return (c.plot + 1) * PLOT_COLS - shoreDepth(c, along);
  }
}

/** Squares from a square to the mainland's shore (see `shoreDistance`). */
function mainDistance(c: Coast, col: number, row: number): number {
  switch (c.side) {
    case "s":
      return c.plot * PLOT_ROWS + shoreDepth(c, col) - row;
    case "n":
      return row - ((c.plot + 1) * PLOT_ROWS - 1 - shoreDepth(c, col));
    case "e":
      return c.plot * PLOT_COLS + shoreDepth(c, row) - col;
    case "w":
      return col - ((c.plot + 1) * PLOT_COLS - 1 - shoreDepth(c, row));
  }
}

/**
 * Squares from a square to the nearest shore, counted out toward the sea: 1 for the first square of land, more inland;
 * 0 or less in the sea. (Large inland, well away from the coast plots.) The mainland's shore, or the far shore's.
 */
export function shoreDistance(c: Coast | null, col: number, row: number): number {
  if (!c) return 1e9;
  const d = mainDistance(c, col, row);
  // (On land already: the far shore is over the sea. Most squares asked for are.)
  return d > 0 ? d : Math.max(d, farDistance(c, col, row));
}

// ---- the far shore (spec docs/superpowers/specs/2026-12-24-far-shore.md) -----------------------------------------------

/** The far shore's land, in plots: this many along the coast, and this many out from it. */
export const FAR_PLOTS = 2;
/** Its corners are rounded by this much, in squares. */
const FAR_CORNER = 9;

const fars = new WeakMap<Coast, number>();

/** The first of the far shore's plots along the coast (a px for a coast to the north or south, else a pz). */
export function farAlong(c: Coast): number {
  let a = fars.get(c);
  // (Across from the start region, or a plot to one side of it: always in front of some of the first land.)
  if (a === undefined) fars.set(c, (a = -2 + (hashInts(c.seed, 0xfa125) % 3)));
  return a;
}

/** The far shore's four plots, the two nearest the mainland first. */
export function farPlots(c: Coast | null): { px: number; pz: number }[] {
  if (!c) return [];
  const a = farAlong(c);
  const out = c.side === "s" || c.side === "e" ? 1 : -1;
  const list: { px: number; pz: number }[] = [];
  for (let k = 1; k <= FAR_PLOTS; k++)
    for (let j = 0; j < FAR_PLOTS; j++) list.push(c.side === "n" || c.side === "s" ? { px: a + j, pz: c.plot + out * k } : { px: c.plot + out * k, pz: a + j });
  return list;
}

/** Is this plot the far shore's? */
export function farPlot(c: Coast | null, px: number, pz: number): boolean {
  if (!c) return false;
  const across = c.side === "n" || c.side === "s";
  const along = (across ? px : pz) - farAlong(c);
  const out = ((across ? pz : px) - c.plot) * (c.side === "s" || c.side === "e" ? 1 : -1);
  return along >= 0 && along < FAR_PLOTS && out >= 1 && out <= FAR_PLOTS;
}

/**
 * How many towns a far plot has: three on the four plots, one on each of the two nearest (either may be where the bridge
 * lands) and one on the first of those behind.
 */
export function farTowns(c: Coast, px: number, pz: number): number {
  const at = farPlots(c).findIndex((p) => p.px === px && p.pz === pz);
  return at >= 0 && at <= FAR_PLOTS ? 1 : 0;
}

/**
 * Squares from a square to the far shore's own shore, as `shoreDistance`: an island of `FAR_PLOTS` by `FAR_PLOTS` plots,
 * its shore wavy all round, its corners rounded, wholly inside its plots (so sea plots beside them stay sea).
 */
export function farDistance(c: Coast, col: number, row: number): number {
  const across = c.side === "n" || c.side === "s";
  const spanA = across ? PLOT_COLS : PLOT_ROWS;
  const spanO = across ? PLOT_ROWS : PLOT_COLS;
  // Along the coast from the island's first square, and out from the near edge of its nearer plots.
  const u = (across ? col : row) - farAlong(c) * spanA;
  const w = across ? row : col;
  const v = c.side === "s" || c.side === "e" ? w - (c.plot + 1) * spanO : c.plot * spanO - 1 - w;
  const wide = FAR_PLOTS * spanA;
  const deep = FAR_PLOTS * spanO;
  if (u < 0 || v < 0 || u >= wide || v >= deep) return -Math.max(-u, -v, u - wide + 1, v - deep + 1, 0) - 2;
  const wave = (k: number, at: number) => lineNoise(c.seed + 0x51 + k, at / 8) * 0.7 + lineNoise(c.seed + 0x61 + k, at / 3.5) * 0.3;
  // The side facing the mainland has a wide bay before it (the strait); the others a few squares of sea.
  const front = v - Math.round(spanO * (0.24 + 0.14 * wave(0, u))) + 1;
  const back = deep - 3 - Math.round(3 * wave(1, u)) - v;
  const left = u - 3 - Math.round(3 * wave(2, v)) + 1;
  const right = wide - 3 - Math.round(3 * wave(3, v)) - u;
  const du = Math.min(left, right);
  const dv = Math.min(front, back);
  if (du < FAR_CORNER && dv < FAR_CORNER) return Math.min(du, dv, Math.ceil(FAR_CORNER - Math.hypot(FAR_CORNER - du, FAR_CORNER - dv)));
  return Math.min(du, dv);
}

/** Is a square nearer the far shore's side of the strait than the mainland's (or on its land)? */
export const nearFar = (c: Coast, col: number, row: number): boolean => farDistance(c, col, row) > mainDistance(c, col, row);

/**
 * Could squares of this rectangle of plots (and `pad` squares round it) be within `reach` squares of the shore? The
 * shore is never less than `MIN_DEPTH` of the way into its coast plot, so a region well inland can skip the coast.
 */
export function coastNear(c: Coast | null, r: { px0: number; pz0: number; w: number; h: number }, reach: number, pad = 0): boolean {
  if (!c) return false;
  // (The far shore's land has shore all round it.)
  for (let pz = r.pz0; pz < r.pz0 + r.h; pz++) for (let px = r.px0; px < r.px0 + r.w; px++) if (farPlot(c, px, pz)) return true;
  const rows = Math.round(PLOT_ROWS * MIN_DEPTH);
  const cols = Math.round(PLOT_COLS * MIN_DEPTH);
  switch (c.side) {
    case "s":
      return c.plot * PLOT_ROWS + rows - ((r.pz0 + r.h) * PLOT_ROWS - 1 + pad) <= reach;
    case "n":
      return r.pz0 * PLOT_ROWS - pad - ((c.plot + 1) * PLOT_ROWS - 1 - rows) <= reach;
    case "e":
      return c.plot * PLOT_COLS + cols - ((r.px0 + r.w) * PLOT_COLS - 1 + pad) <= reach;
    case "w":
      return r.px0 * PLOT_COLS - pad - ((c.plot + 1) * PLOT_COLS - 1 - cols) <= reach;
  }
}

/** The least the shore is into its coast plot, as a fraction of it (see `depthAt`: its wave is never below 0). */
const MIN_DEPTH = 0.3;

/** Is this plot past the coast plots: open sea, or the far shore's (`farPlot`)? Not land for sale from the mainland. */
export function seaPlot(c: Coast | null, px: number, pz: number): boolean {
  if (!c) return false;
  switch (c.side) {
    case "s":
      return pz > c.plot;
    case "n":
      return pz < c.plot;
    case "e":
      return px > c.plot;
    case "w":
      return px < c.plot;
  }
}
