/**
 * What sections keep between ticks, by what it's worked out from (sections.ts, waiting-points.ts and the modules split
 * out of sections.ts), with the switch to work it all afresh, and the comparisons their keys are checked with.
 */

/**
 * What `line` works out of the track and the trains' places, kept by what it's worked out from (the regions a line's
 * network runs through, whether its trains go round one way (`oneWayRound`)), not
 * worked out afresh per line per tick. `on` off: every one worked out afresh (for comparisons). `verify`: each kept one
 * is worked out afresh too, and a difference throws (src/economy/sections-memo.test.ts).
 */
export const SECTIONS_MEMO = { on: true, verify: false, hits: { regions: 0, oneWay: 0, lap: 0, circuit: 0, loops: 0, live: 0, pair: 0, cover: 0, leave: 0 } };

/** How often (sim ticks) a waiting train asks again, and what sections keep is worked out afresh at the most. */
export const CHECK_TICKS = 12;

/** The same members. */
export function sameSet(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

/** The same things in the same order (by identity). */
export function sameRefs<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** The same numbers in the same order? */
export function sameNumbers(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
