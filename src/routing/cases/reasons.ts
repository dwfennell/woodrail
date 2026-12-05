/**
 * Why a known case (known.ts) is known, where it's a decision rather than a fault to fix now: shown in its test's title
 * and the table. By case id. (The user's (a), 2026-11-13, a train may follow a line-mate into a line end and turn behind
 * it, took decision 4's convoy cases off this list.)
 */
// (The user's narrow permissive working, 2026-11-14, took the last off: ring1 3× one same sig:blocks2, a second train
// following into a block behind the one standing at its far signal.)
// (Dispatcher on, accepted under the user's rule of 2026-11-30 (a jam may stand where its fix would be long-running):
// the queued turn at a line's end needs five search changes at once and deeper lookahead (dispatcher spec §14.2); one of
// them alone broke 31 cases. Not a default-on blocker.)
const QUEUED_TURN = "accepted: a queued turn short of a stop at the line's end, its fix a deeper search (dispatcher spec §14.2)";
export const REASONS: Record<string, string> = {
  "fuzz seed 37": QUEUED_TURN,
  "fuzz seed 125": QUEUED_TURN,
  // (Three trains on a single line with one passing loop, knotted at about 309 s: the search's value swings decision to
  // decision for a minute before, with no one plan to trust; its fix is a search that sees further (dispatcher spec §14.2,
  // "the loop knot"). Accepted 2026-12-04 under the same rule.)
  "fuzz seed 22, 600 s": "accepted: three trains on one loop, the loop knot; its fix a deeper search (dispatcher spec §14.2)",
  // (A hand-run train sharing a single-line ring with a routed one: a rare mix, accepted 2026-11-30. If players meet it:
  // cut the routed train's grant short at a loop's road while a hand-run train waits on it (dispatcher spec §14.2).)
  "ring1 2×mix opposed": "accepted: a hand-run train starved by a routed one's grants round a ring with one loop (dispatcher spec §14.2)",
};
