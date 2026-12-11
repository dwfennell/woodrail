// The long QA sweeps' size (sections-qa-b4, sections-qa-b5, sections-qa-putdowns, sections-memo): by default a fixed
// subset of their cases, so a local `npm test` stays short; QA_FULL=1 runs every case, as CI's unit job does
// (.github/workflows/e2e.yml). The subset is fixed, not sampled at random: the same cases every run. Each sweep keeps
// every kind of case it has (every road, kind of train, mode) and the cases that have found bugs, and says which.
// A sweep's own env overrides (ATS, ROADS, SEEDS, MEMO_FUZZ …) run what they name, whole.

const ENV: Record<string, string | undefined> = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

/** QA_FULL=1: every case of every sweep. */
export const QA_FULL = !!ENV.QA_FULL && ENV.QA_FULL !== "0";

/** A sweep's cases: all of them with QA_FULL=1, else the fixed subset (each one of them). */
export function sweep<T>(all: readonly T[], subset: readonly T[]): T[] {
  if (QA_FULL) return [...all];
  for (const x of subset) if (!all.includes(x)) throw new Error(`sweep: ${String(x)} is not one of the full sweep's cases`);
  return [...subset];
}

/**
 * Whether case `k` of a staggered grid is run: every case with QA_FULL=1, else every `n`th. A sweep offsets `k` by its
 * other axes (a road's index, say), so each road runs a different `n`th and together they still cover every value.
 */
export function every(n: number, k: number): boolean {
  return QA_FULL || k % n === 0;
}
