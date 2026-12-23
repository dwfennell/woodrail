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
     "own or spare end" rule forbids it; the game does it. Such a train may now turn there too, at the ends its routed
     way (`plan`) turns at and no others (simple-16, 92 to 96 stops). Never aside into an industry's siding (the user's
     A1), nor close behind a train standing in one. (First built as any line's end; narrowed on review.)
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

## Numbers

"Today" is the dispatcher on without the plan (`PLAN_AHEAD=0`, the same as b8f51fa). Off is what players have.

### The failing cases (stops by train)

| | wanted | off | today | plan |
|---|---|---|---|---|
| ring with two loops, 30 min | 40+ each | | 105/105/26 | 99/98/99 |
| fair-off (the same ring, 5 min) | 10+ each | | 4 for one | passes |
| step6 fuzz 22, 10 min | 48 | 51 | 16/10/14 = 40 | 23/11/21 = 55 |
| fuzz 37, 10 min | no stall | | 44, stuck 4 s | 46, no stall |
| fuzz 125, 10 min | no stall | | 41, stuck 20 s | 43, no stall |

Three trains of a line round one spare end (routing cases, 20 min): terminus-spare same 48 today, 69 plan; terminus-spare
opposed 47, 62; siding-spare same 26, 38. None stands over 40 s.

### Simple maps, 1800 s, 3 seeds (mean, min-max; jams)

Two-train and three-train maps; the one-train maps aren't taken and are the same in all three.

| map | off | today | plan | taken |
|---|---|---|---|---|
| balance-s1-t2 | 158.0 (158-158) | 154.0 | **154.0** (153-155) | yes |
| balance-s3-t2 | 159.7 (159-160) | 158.0 | 160.7 (160-161) | yes |
| simple-02 oval, two | 183.0 (182-184) | 183.0 | 183.0 (182-184) | yes |
| simple-03 oval and loop, two | 64.7 (64-65) | 64.0 | 64.7 (64-65) | yes |
| simple-04 the same, two lines | 79.0 (79-79) | 78.0 | 79.7 (79-80) | yes |
| simple-06 runround, two | 78.7 (78-79) | 82.0 | 83.0 (83-83) | yes |
| simple-07 terminus | 133.0 (133-133) | 133.0 | 135.0 (135-135) | yes |
| simple-08 terminus, two lines | 91.3 (84-95) | 90.0 | 96.3 (96-97) | yes |
| simple-12 oval and yard | 106.0 (106-106) | 104.7 | 108.7 (108-109) | yes |
| simple-16 chain line | 95.3 (95-96) | 95.0 | 95.3 (95-96) | yes |
| simple-17 chain oval, three | 216.0, 1 jam | 215.3, 1 jam | **214.7** (214-215), 1 jam | after its jam |
| simple-09 branch off an oval | 88.0, 11 jams | 102.3, 8 jams | 102.3, 8 jams | no plan |
| simple-11 figure of eight | 85.0 (84-86), 1 jam | 79.3, 2 jams | **80.0** (79-81), 2 jams | after its jams |
| simple-15 single line, no loop | 67.0, 17.3 jams | 63.3, 17 jams | **63.3**, 17 jams | no plan |
| simple-18 loop with signals | 64.7 (64-65) | 64.0 | **64.0** (64-64) | signals |
| all 22 maps | 2187.7, 30.3 jams | 2184.3, 28 jams | **2203.0**, 28 jams | |

- **balance-s1-t2 is the one map planned from the start that's below off**, by 2.5%, and level with today. Over two hours
  it makes 601 stops to off's 611 but brings 154 loads to the towns to off's 139, and serves its trains more evenly
  (292/309 to 242/369). It carries more, so it stands longer at its stops.
- **No plan as laid on simple-09, 11 and 15**: the search finds no way for both trains to keep delivering, and nor does the
  oracle. They run as today; 11 and 15 stay below off as they are today.
- **simple-17**: three trains, one the wrong way round an oval with one loop. Its loop road is a few mm too short for the
  third to pass, so there's no plan. It jams, the bar's player puts that train back the right way round, and it runs.

### Reference maps, 1800 s, 3 seeds

None is planned (more trains, or signals). All 24 are the same as today's, stop for stop and jam for jam: 8950.3 stops
and 255.3 jams (off 7890.7 and 364.0). 23 match the recorded baseline (`baseline-on-seeds.json`); user-2026-11-21 has
moved since it was recorded (536.0 to 529.0), and is 529.0 with the plan and without.

### Fuzz, 200 seeds, 600 s, dispatcher on

| | off | today (round 4) | plan |
|---|---|---|---|
| fz40 | 0 broke, 1 stalled | 0, 2 (37, 39) | 0, 1 (39) |
| fz200 | 0 broke, 20 stalled | 3 (64, 66, 186), 29 | 3 (the same, with signals), **20** |

The run's own tests still fail, on layouts no plan takes: 14 seeds stall only with signals laid (as today: 125 checked
both ways; they're flagged now that they don't stall without), and seed 57, a routed train among hand-run ones, is the
same with the plan and without.

### Balance, seeds 0-200, dispatcher on

6 seeds miss a band (53, 74, 75, 91, 106, 176), the same six as today. Off misses 7 (those and 49).

### What it costs

One desktop core, with nothing else running. A phone is about 5 times slower.

| map | states (safe) | graph, once | plans in 30 min | tick mean | p98 | p99.9 | longest | kept |
|---|---|---|---|---|---|---|---|---|
| balance-s1-t2 | 6,106 (5,869) | 98 ms | 108, 877 ms | 7.2 µs | 0.09 ms | 0.37 ms | 4.9 ms | 973 KB |
| balance-s3-t2 | 6,106 | 71 ms | 113, 798 ms | 6.3 µs | 0.08 ms | 0.22 ms | 2.5 ms | |
| simple-08 | 621 | 5 ms | 74, 464 ms | 4.3 µs | 0.06 ms | 0.26 ms | 4.7 ms | |
| simple-12 | 529 (474) | 5 ms | 83, 288 ms | 4.0 µs | 0.05 ms | 0.19 ms | 2.1 ms | 128 KB |
| simple-16 | 1,002 | 11 ms | 71, 632 ms | 5.1 µs | 0.08 ms | 0.19 ms | 2.3 ms | |
| fuzz 125 | 10,921 (10,867) | | | | | | | 990 KB |

- The tick columns are all of the plan's own work: its searches' slices, its looks, its grants. On a phone that's about
  0.03 ms a tick, 0.4% of a core; 98 ticks in 100 under half a ms.
- The longest slices are garbage collection landing in one, 24-62 of 216,000 ticks over 1 ms.
- The search takes 1-4 s of play, a slice a tick; the dispatcher runs the trains meanwhile.
- `bench:tick`, dispatcher on, its ten maps summed, 6 rounds each way: median 1,607 µs a tick with the plan, 1,602 today
  (CPU). None of those maps is taken by a plan: it shows that asking costs nothing measurable.
- `npm run perf` was not run (no phone-sized page run of a small map in it).

## Gates

- `tsc`, `biome lint src scripts tools`: clean.
- `npm test`, dispatcher on: **0 failed**, 8,867 passed (5 failed before this branch). Four things in the tests were changed for it:
  - fuzz 37 and 125 come off the known-wrong list (`cases/known-on.ts`);
  - `dispatcher-knots`, `swap-planner` and `step7` tests run with `PLAN_AHEAD` off, as they test what it replaces;
  - `pairedFollowers` compares signals with no signals by the dispatcher's rules in both;
  - the routing judge gives a line the swap planner could take its longer run when a plan runs it, as it does for the
    swap planner's.
- `npm test`, dispatcher off: 0 failed, 8,869 passed.
- Trajectory hashes, dispatcher off, against b8f51fa: 886 sims, 188,530 s, identical. Taken at b986621; since then only
  `plan-*.ts` and tests have changed, and none of `plan-*.ts` runs with the dispatcher off.
- Not run: the browser suites (`e2e:dispatcher` is the one to run at landing) and `perf:check`.

### After the turning rule was narrowed (0cebdf0)

The numbers above are from before it, but for `npm test`, both ways, which ran on it. What it can change was rerun:

- Graphs from each start, before and after: the same on 106 of the 110 fuzz seeds a plan could take, 165 of 187 routing
  cases and 13 of 14 simple maps, simple-16 among them. No plan was lost.
- Simple set, 3 seeds: every map the same, stops and jams (simple-16 95.3, 95-96; simple-08, whose graph changed, 96.3).
- fz40: 0 broke, 1 stalled (39), as before. Of the later seeds whose graphs changed, 123 and 152 pass whole and 70 as before
  (stalls only with signals).
- Balance: seeds 0-200 again, dispatcher on: all 201 result lines the same, the same 6 missing a band.
- The reference maps have no plan, so nothing there to change; the cost table wasn't taken again.

## Does it pass?

**Yes on the failing tests, the safety checks, the cost and the networks it doesn't take. Not to the letter on "every simple
map at least off".** Of the ten maps planned from the start nine do, and one (balance-s1-t2) is 2.5% short in stops while
carrying 11% more to the towns. Four more fall short where no plan runs, or only after a jam: simple-11, 15, 17 and 18, by
what today's dispatcher is short by. No map has more jams than today; simple-11 has one more than off, as today.

## What next

1. **Land it behind the switch.** It takes the last five test failures off the dispatcher's list.
2. **Nothing left to decide on turning**: own, spare and routed ends only (A1), with a test.
3. **Signals next** (unknown 4). 14 of 200 fuzz seeds stall only because signals keep the plan off, and simple-18 is
   the one simple map it isn't tried on for that. The oracle already has the block rule; one-way signals need the
   "only where no other way" rule.
4. **Then hand-run trains**, as fixed obstacles whose way is booked: fuzz 57 and its like (65 stops to 3).
5. **Four trains**: the graph's cap decides, but most reference maps hit it. I'd leave those to the dispatcher.
