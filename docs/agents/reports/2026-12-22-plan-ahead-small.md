# Plan ahead on small railways: the trial

Design: `docs/superpowers/specs/2026-12-22-plan-ahead-small-railways.md`. Branch `claude/plan-ahead-small`, from b8f51fa.
Behind ☰ "Train dispatcher (beta)", off by default. `PLAN_AHEAD=0` runs the dispatcher without it, to measure.

## What was built

With the dispatcher on, a network of 2 or 3 routed trains (no signals, lifts, decks or via points on its track) is run
from a plan made before anything stalls.

- **`src/routing/plan-graph.ts`**: the swap planner's model (`oracle.ts`), made small: a train's places worked out once, a
  state one number. It finds the states every train can keep delivering from (`safe`), and from each how much running it
  takes to bring each train to a stop, others' moves out of its way included (`guide`).
- **`src/routing/plan-timed.ts`**: which moves, in what order: a beam search by the clock, 60 s ahead, never out of the safe
  states. Moves that share no track run together. It costs a plan by the time each train loses against running its
  route alone.
- **`src/routing/plan-ahead.ts`**: carries it out. A move is granted once its track is clear and no earlier move of another
  train still needs it. A grant is written as the dispatcher's own `Hold`, so steering, points, cards and stalls read
  it as before. Planned again with 30 s left, or when a move is 3 s late.
- `dispatcher.ts`: the planned trains are left out of its decisions. No rule switches were added.

## The spec's unknowns

1. **Throughput: holds.** Plans aren't slow. See the numbers below.
2. **Model against the game: seven disagreements found and fixed**, each in the model, none by a map:
   - A train held short of a joint stands 6 mm short, so its tail is 6 mm further back. The model now counts it. This
     decided simple-17: one of its trains only seems to fit in the loop.
   - A train turned at a buffer crept on to the end of its place, so none could turn behind it. It now stays put.
   - Turning behind a train at the line's end (§16 Q9) has to be in the model, or fuzz 22 and simple-16 have no plan.
   - A depot with several tracks: a stop is any of them, and the plan picks (simple-12).
   - A train whose stops lie short of a line's end that holds another line's stop has to turn there. The oracle's
     "own or spare end" rule forbids it; the game does it. Such a train may now turn at any line's end (simple-16, 92
     to 96 stops). **This widens the planner's rule: worth a look.** It's still only at line ends.
   - A train just turned stands partly on the buffer piece; `cutForNew` cut planned grants at the first look.
   - The dispatcher handed lines to the swap planner while a plan was being worked out: two owners. It waits now.
3. **Phone cost**: see below. Both searches run a slice a tick. Nothing runs while paused (no ticks).
4. **Hand-run and parked trains, signals**: not taken; the dispatcher's as before. Not tried.
5. **When to plan again**: a track, pin, route, lever or train change ends the plan within a second and the search starts
   afresh. The dispatcher runs the trains meanwhile. A train held 10 s short of its grant also ends it, counted by
   reason (`PlanAhead.stats.dropped`): no such stop in any harness case or simple map now.

## Tried and dropped

- **The oracle's own graph**: 240-1,000 ms and too big to keep. The compact one takes 1-140 ms for the same answer.
- **Waiting in half-second steps** in the timed search: the beam filled with "everyone waits a bit longer". A train now
  waits till another moves.
- **Ideal times by the next stop only**: wrong where a train must run on to turn (simple-16), which bent the evenness.
  Now the best it could do alone over its next laps.
- **Carrying each train's lost time from plan to plan**: cost simple-12 12 stops (109 to 97). Replaced by two
  terms: one long stand (past 20 s), and time overdue at a stop (past 1.5 times its usual).
- **Trying holds to shift the trains' rhythm** (`phasedPlan`): no gain anywhere; simple-16's loss was the turning rule.
- **A wider or longer search** (beam 100-300, 90-240 s): no gain in the game over beam 60 and 60 s.

