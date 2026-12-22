# Plan ahead with signals

Follows `2026-12-22-plan-ahead-small.md`. Branch `claude/plan-ahead-signals`, from 82f1ab5. Behind ☰ "Train dispatcher
(beta)", off by default.

## The ceiling, before any change

Does a plan exist in which every train keeps delivering, with the signals obeyed? The oracle asked from each start
(`oracle(…, "spare", 60,000, signals)`). It knows the block rule (past a plain signal only with no other train in its block)
but not the one-way rule, so it's an upper bound.

- **simple-18:** yes, both trains (520 states; 521 without signals).
- **Of the 14 fuzz seeds that stall only with signals laid** (600 s, dispatcher on; 18, 22, 34, 60, 70, 89, 94, 125, 141,
  165, 171, 182, 186, 198): **11 have one**. Not:
  - 18 and 171: one of the two trains is hand-run. A plan takes only routed trains.
  - 60: none by the oracle with signals or without. (A plan has one without signals, by turning where its routed way does.)
- 12 more stall with a "signals" card where they don't without; the fuzz test excuses those, or lists them as known (19,
  30, 37, 44, 66, 90, 100, 105, 126, 136, 152, 189). The oracle has a plan for all on 7 of them; not on 100, 105 and 136 (the
  signals take it away), 44 and 66 (hand-run).
- **The three that break a check:** 186 is three routed trains, and has a plan. 64 and 66 have a hand-run train each, so no
  plan can take them.
- **Reference maps with 3 trains or fewer:** none for all trains on own-07 (2 of 3 at best) or user-2026-11-22-two-train (1 of
  2), with signals obeyed or not.

## What was built

A network of 2 or 3 routed trains with signals on it is planned like any other.

- **`plan-graph.ts`** knows what each signal asks of a train crossing its joint:
  - *Works by itself, plain block beyond:* no other train anywhere in the block. *Points beyond:* only its own way through.
  - *Held at red:* never passed. *Always green:* holds nothing.
  - *One-way:* a train that can make its rounds against none has no such move. One that can't goes against as few as each
    leg to its next stop needs, so its places also know which stop it's bound for (merged where that changes nothing).
    None goes into a branch past a lone signal just to let another by, to come back out against it. (The user's rule,
    read strictly.)
  - A train turned at a line's end can have a signal within its own length: what that one asks is asked as it leaves.
  - Only a graph searched whole (20,000 states) is used where there are signals.
- **`plan-ahead.ts`** grants a move past a signal once the block is clear of trains and of other grants, and lets no other in till
  the train is past. A signal held, let go, turned, added or removed ends the plan, and it's made again; a change of style
  doesn't.
- **The wait:** with signals, a network's trains are granted nothing new for up to 4 s while its first plan is worked out,
  if all of them have just been set going, as when a map loads (fuzz 186 was tied up in the first second otherwise). Not
  when the track changes, nor when a train is taken off or put on among others.
- **Old signal pieces:** a network with one is not planned. It was before (they aren't counted as signals), though trains
  stop short of such a piece's end, where the plan has no place.
- **Fixed on the way:** on a ring of under 16 pieces a train claimed the whole ring (its front looked for a lap back).

## Tried and dropped

- **Not counting one-way signals on a joint that's the only link between two parts of the track** (a branch, a single line)
  where there's no plan otherwise. It let a train step into a branch and come back against the signal. Dropped on
  review as against the user's rule; what it was worth is below.
- **Never against where a longer round avoids it, whatever the leg:** halved the stops of 38, 89, 137 and 170.
- **The wait each time a network's trains change:** cost complex-2 11 stops, own-05 8 and own-11 17 over the reference
  maps (3 seeds), as a jammed train is put away and back. Without it: 0, +2 and -1.
- **A plan from a graph cut short:** fuzz 30 then had trains standing over 60 s for others. Whole, its graph is 48,000 states.

## A choice for the user: one-way read strictly, or more widely

Fuzz with signals, 200 seeds, 600 s, dispatcher on.

| | today | wider | strict (built) |
|---|---|---|---|
| seeds planned | 0 | 87 | 73 |
| seeds stalled | 46 | 31 | 35 |
| of the 14 stalling only with signals, still stalling | 14 | 5 | 8 |
| stops, all seeds with signals | 5,055 | 5,870 | 5,709 |
| stops, the 14 seeds that lose their plan | 355 | 519 | 356 |

Lost by the strict reading: 4, 7, 52, 93, 94, 104, 125, 151, 158, 159, 189, 192, 197 and 198. Of them 94, 125, 189 and 198 stall again
as today; the rest run as today, within a stop.

## With the dispatcher off, trains do run against one-way signals (not fixed here)

Fuzz 34 with signals, off (what players have). The loop's main road (pieces 6 and 7) has a lone signal facing each way,
so it's shut both ways; its side road (8, 9, 10) has none.

- Tick 3180: engine 7, on piece 3 and bound for stop 21, is granted the main road. The side road was taken by a train
  coming the other way.
- Tick 3580: it crosses the joint from 6 to 7 against the signal there.
- The other way: 5, 8, 9, 10, 11, against no signal, which is what the router's own `plan` gives. It had only to wait.
- **What sent it: sections**, choosing a loop's road (`src/economy/moves.ts`, about lines 518 to 545: the other road when the
  planned one is taken), which doesn't ask `againstOneWay`. The dead-end choice just above it does.

In 10 minutes this happened about 21 times on 34 and on 125, and 23 on 182. The dispatcher and the plan: 0.

## Numbers

"Today" is main (82f1ab5) with the dispatcher on. Off is what players have.

### Simple maps, 1800 s, 3 seeds

| | off | today | plan |
|---|---|---|---|
| simple-18 loop with signals | 64.7 (64-65) | 64.0 (64-64) | **64.7** (64-65) |
| all 22 maps | 2187.7, 30.3 jams | 2203.0, 28 jams | 2203.7, 28 jams |

The other 21 maps are the same as today, stops and jams.

### Fuzz, 200 seeds, 600 s, dispatcher on

| | off | today | plan |
|---|---|---|---|
| seeds breaking a check | 0 | 3 (64, 66, 186) | 2 (64, 66) |
| seeds stalled, no signals | 20 | 20 | 20, every seed the same stop for stop |
| stalled only with signals (the 14) | | 14 | 8 |

Stops by train, for those that run now:

| seed | off | today | plan |
|---|---|---|---|
| 22 | 16/11/21 | 4/2/3 | 23/11/21 |
| 60 | 2/2, stalled | 1/1 | 21/22 |
| 70 | 16/15/15 | 2/0/1 | 17/15/16 |
| 89 | 24/23/22 | 2/1/1 | 23/23/23 |
| 182 | 23/24/25 | 1/0/1 | 17/15/17 |
| 186 | 16/16/16 | 0/0/0, breaks a check | 16/16/16 |

182 stays below off because off runs against one-way signals there (see above).

**Why the other eight still stall:**

| seed | why |
|---|---|
| 18, 171 | a hand-run train: no plan takes one |
| 34, 141, 165 | the one-way rule: with it ignored a plan exists. On 34, one of the loop's two roads is signed against both ways, so none can pass there |
| 94, 125, 198 | the one-way rule read strictly: a plan exists only by stepping into a branch and coming back against its signal |

**The three that broke a check:** 186 was three routed trains, planned now, and breaks nothing. 64 (`heldFree`) and 66
(`greenHeld`) have a hand-run train each, so they stay the dispatcher's.

Every signal passed by a planned train was checked apart from the plan (`plan-signal-watch.ts`), on all 200 seeds: none
passed at red, none into a plain block with a train in it, none against more one-way signals than its leg needs. No plan was
given up.

### Reference maps, 1800 s, 3 seeds

None is planned as saved but one part of sprocket-farm. 15 of 24 are as recorded. Eight moved, against the recorded baseline
(`baseline-on-seeds.json`):

| map | today: stops, jams | plan | why it moved |
|---|---|---|---|
| own-04 wye | 110.3, 10.7 | **127.7, 4.3** | planned while a jammed train is off the map |
| own-05 double track | 92.0, 31.0 | 94.3, 30.0 | the same |
| own-06 double, close | 87.0, 30.0 | 89.0, 30.0 | the same |
| own-08 branch | 82.7, 11.7 | 83.0, 11.7 | the same |
| own-01 single loops | 68.3, 20.0 | **67.7**, 18.7 | the same |
| own-11 one-way | 255.3, 8.0 | **254.3**, 8.0 | the same |
| own-09 hill | 122.0, 32.0 | **117.3**, 30.7 | the same (planned for 2 s of 1800 on the seed traced) |
| sprocket-farm | 1211.3 (1209-1215), 0 | **1200.7** (1191-1216), 0 | a separate network of 2 trains, no signals on it, planned nearly throughout; main refuses it for signals elsewhere on the map |

- user-2026-11-21 (536.0 to 529.0) had moved before this branch.
- The harness puts a jammed train away for 60 s, which leaves 2 or 3 on some maps: that's when they're planned.
- On sprocket-farm the plan was given up 3 times in the run traced: a train loading for over 10 s with another standing
  close behind it counts as a disagreement ("held short: follow"). Tried not counting that: 1192.0 stops (1169-1216), against 1200.7 as built and
  1211.3 (1209-1215) with no plan (`PLAN_AHEAD=0`). So not kept: on this network the plan itself is about 1% behind the dispatcher.

### What it costs

One desktop core. Ticks over 1800 s; "kept" measured after 60 s.

| | states (safe) | graph, once | tick mean | p98 | p99.9 | longest | kept |
|---|---|---|---|---|---|---|---|
| simple-18 | 468 (215) | 5 ms | 1.4 µs | 0.02 ms | 0.09 ms | 3.3 ms | 115 KB |
| fuzz 186 | 362 (275) | 17 ms | 3.2 µs | 0.04 ms | 0.19 ms | 4.8 ms | 165 KB |
| fuzz 22 | 1,694 (1,451) | 27 ms | 4.5 µs | 0.07 ms | 0.21 ms | 2.7 ms | 260 KB |
| fuzz 89 | 10,594 (8,881) | 102 ms | 5.2 µs | 0.07 ms | 0.26 ms | 6.2 ms | 1,252 KB |
| fuzz 38 | 15,257 (13,608) | 98 ms | 4.7 µs | 0.07 ms | 0.21 ms | 5.1 ms | 660 KB |
| balance-s1-t2 (no signals) | 6,106 (5,869) | 57 ms | 5.0 µs | 0.06 ms | 0.20 ms | 7.4 ms | 1,063 KB (973 before) |

- Fuzz 89 keeps more than the 1 MB aimed for.
- `bench:tick`, dispatcher on, its ten maps summed, 5 rounds each way: median 782 µs a tick, main 773. Rounds of the same
  build vary by more than that (696-895).

## Gates

The code landed on is 47307ca. After e8b0fb4 only the wait changed, which runs only with the dispatcher on.

- `tsc`, `biome lint src scripts tools`: clean.
- `npm test`, dispatcher on (47307ca): 0 failed, 8,880 passed. Off (e8b0fb4): 0 failed, 8,882 passed.
- Trajectory hashes against 82f1ab5, `src/routing` and `src/economy` (e8b0fb4): 1,887 sims. All with the dispatcher off are
  identical. 93 differ: 80 dispatcher-on tests with signals, 12 new sims, and one test taken out.
- fz40 and fz200 (e8b0fb4): the harness's own tests fail on the seeds listed above and on 57 (a routed train among hand-run
  ones), as before. On 47307ca the 200 signal seeds were run again by a probe: the same stops on every one.
- Simple maps: e8b0fb4. Reference maps: all 24 on e8b0fb4, and the 13 that had moved again on 47307ca.
- Balance, dispatcher on, seeds 0-20 only, on e8b0fb4 and on main: all 21 result lines the same. The play-through never lays a
  signal.
- `npm run e2e:dispatcher` (47307ca): all 15 checks passed.
- Not run: balance seeds 21-200, `perf` and `perf:check`, the other browser suites.

Changed in existing tests:

- `plan-ahead.test.ts`: "a signal on it: the dispatcher's, as before" is taken out; `plan-ahead-signals.test.ts` is new.
- `signals.test.ts`, `pathAtJunction`: runs with the plan off, as it tests the router's locks.
- `signal-fuzz.test.ts`, `redForNothing`: also excuses a train waiting for the plan's leave, as it did for sections'.
- `harness-fuzz.test.ts`: seeds 19 and 90 come off the known stalls where a plan runs.
