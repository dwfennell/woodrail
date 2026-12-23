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

## Numbers so far (1d43d0f; work in progress, not ready to land)

The same 200 seeds, dispatcher off:

| | main | fix |
|---|---|---|
| needless crossings | 1,079 | 529 (all stepping aside, not changed here) |
| seeds stalled | 23 | 29 (new: 33, 34, 38, 89, 141, 165) |
| stops | 6,860 | 6,481 |

`npm test` passes with the dispatcher off. Not finished: `npm test` with it on, the full trajectory comparison, the simple and
reference maps, `bench:tick`.
