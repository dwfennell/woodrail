/**
 * Why a known case (known.ts) is known, where it's a decision rather than a fault to fix now: shown in its test's title
 * and the table. By case id. (The user's (a), 2026-11-13, a train may follow a line-mate into a line end and turn behind
 * it, took decision 4's convoy cases off this list.)
 */
// (The user's narrow permissive working, 2026-11-14, took the last off: ring1 3× one same sig:blocks2, a second train
// following into a block behind the one standing at its far signal.)
// (Dispatcher on: fuzz seeds 37 and 125, a queued turn at a line's end, accepted 2026-11-30, came off 2026-12-22: run from
// a plan (`plan-ahead.ts`).)
export const REASONS: Record<string, string> = {
  // ("fuzz seed 22, 600 s", the loop knot, accepted 2026-12-04, came off 2026-12-12: the dispatcher keeps a loop's last
  // road for a train coming the other way, `Dispatcher.lastRoadBy`.)
};
