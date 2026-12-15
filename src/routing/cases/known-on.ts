/**
 * The routing cases the game gets wrong today with the train dispatcher on (cases-on-*.test.ts; default-on waits for it to be empty), by case id: their mismatches (judge.ts), as a run finds them. Written by
 * `node tools/cases-known.mjs --on <dir>` from `CASES_OUT=<dir> npx vitest run src/routing/cases/`; what each means and which
 * proposed fix clears it: docs/agents/routing-cases.md.
 */
// (2026-12-12, dispatcher-clean: fuzz seed 22, 600 s came off: a loop's last road kept for the train coming the other
// way (`Dispatcher.lastRoadBy`), the loop knot gone: 16 / 10 / 14 stops, no stall.)
// (2026-12-15, dispatcher-clean: ring1 2×mix opposed came off: the hand-run train given its lap (`HAND_TURN`) and the
// turn handed back at its loop road's end (sections' `DISP_TURN`), the two alternate: 12 routed stops in 300 s, off 11.)
export const KNOWN_ON: Record<string, string[]> = {
  "fuzz seed 37": ["stalls-live"],
  "fuzz seed 125": ["stalls-live"],
};
