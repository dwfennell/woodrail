# One-way signals at passing loops, dispatcher off (#98)

A routed train whose own road through a loop was taken was sent by the other road, against a one-way signal, when it had
only to wait. The user's rule (2026-12-05): "I would rather trains never went the opposite way against a one-way switch".

## What sent them

Fuzz seeds 1-200 with signals, 600 s, dispatcher off, on main (da0517d): 1,079 crossings against a one-way signal that the
router's own way didn't need (`watchSignals`), on 41 seeds. Each traced back to the points where the train left that way:

- **A loop's road (570 choices, 30 seeds), by two pieces of code:**
  - `mouthWay`: coming out of a line end with a train facing it on its road, any other road that got there. Sections and the
    router both ask it. This is seed 34's.
  - `Moves.wayOn`: the loop's other road when the planned one is taken, or when a train the line has no room for stands on it.
- **Stepping aside (702 choices, 15 seeds):** into a spare end past a lone signal, to let another by, and back out.

Not one came from the router's throws for hand-run trains, `freeRoad` or the swap planner (which never plans with signals laid).

## What was built

- **`moreAgainst` (plan.ts):** does one way out of points run against more one-way signals, all the way to the stop, than the
  router's own? Read off the plan's cached costs. Neither choice above takes such a road. A stop reached only against a
  signal still is.
- **A loop's roads by its signals (`findLoops`):** with only that, 23 more seeds jammed: sections took the loop for a passing
  place both ways, and sent trains into the one road the others could use. Now each end's trains keep to the road that's right
  for them, as with pinned points (`Loop.into`). A road shut both ways leaves no passing place, and the room rule counts none.
- **`Loop.left`:** a road left for the others only, with no signal against this train, is taken where the train in its own road
  waits for it (170: one standing at its stop on it).

Nothing is looked up on a map with no signals.

## The exception (its own commit, da8de4d: the user decides)

A train may take the other road, against the signal, where it and the train in its own road both stand in one closed ring of
waits (`ringWith`). A road that's merely busy is still waited for. Without it such a ring stands for good.

Used 24 times in 600 s, on 5 seeds: once each on 33, 38, 137 and 141, and 20 times on 89, where the ring forms again each
lap. `watchSignals` counts only 2 of them: it measures by the leg, and a leg's stop can be passed over on the way.

## Numbers

Fuzz seeds 1-200 with signals, 600 s:

| dispatcher off | main | strict | with the exception |
|---|---|---|---|
| needless crossings (`watchSignals`) | 1,079 | 529 | 531 |
| of them from a loop's road | 550 | 0 | 2 |
| seeds stalled | 23 | 29 | 25 |
| stops | 6,860 | 6,481 | 6,681 |

- **Newly stalled, strict:** 33, 34, 38, 89, 141, 165. **With the exception:** 34 and 165. None stopped stalling.
- **34 and 165, one cause:** the only loop has a road shut both ways by its signals, so nothing can pass and three trains
  share a single line. The card says too many trains. Main ran them by going against the signal every lap.
- **Fewer stops without a stall:** 125, 182 and 187 lose a passing place or a road to the rule; on 57 a stop can only be
  reached the right way from the far side, a longer round.
- **Dispatcher on** (main, then with the exception): 3 seeds differ (18, 69, 171). Stalled 35 to 34 (18 and 171 run, 69 now
  says stuck, its stops the same), stops 6,367 to 6,371.
- **A train held for its road never turns back:** the dead end `wayOn` gives only holds it where it stands (`deadEndWait`).
  Tested in `one-way-loops.test.ts`.

## Gates (ae435b1, against main da0517d)

- `npm test`: dispatcher off 8,898 passed, on 8,896 passed; none failed.
- Trajectories, dispatcher off, every sim the tests run: 14,161 compared. All 13,751 with no signals are the same; 3 differ, all
  with signals.
- Simple maps (22) and reference maps (24), 1800 s, 3 seeds, dispatcher off: the same stops and jams on every map (2,187.7 and 30.3;
  7,910 and 362). No loop on them has a one-way signal. `complex-2` breaks `wrongRoad` on both.
- `bench:tick`, ten maps summed, 5 rounds: median 1,195 µs a tick, main 1,189 (rounds of one build vary 1,018-1,322).
- Not run: the browser suites, `perf:check`, balance seeds, the maps with the dispatcher on.
