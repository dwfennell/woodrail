# Routing step 6: dead-end trees, clear of the points, rule 3 declared (2026-12-10)

Branch `claude/routing-step-6`. The plan is §4.6 of `docs/superpowers/specs/2026-11-07-routing-redesign.md`. It was
written before the code, and its "As built" list records what changed from the plan. Main for every comparison is
`8f2cba9` (step 5). The gates ran on `09cf813`. `ed2e768` adds one change on top, a cache (`leaveMemo`, under bench:tick), which leaves every answer the same: `SECTIONS_MEMO` verify holds it to the fresh walk, and it changes no train's run. Both modes are gated:
- **dispatcher off:** new games' default, sections and the router;
- **dispatcher on:** ☰ "Train dispatcher (beta)".

## What players see

Dispatcher off:

- **In a branching siding, a train uses the free line end.** A siding can branch past one set of points into two or
  more line ends. A train now turns or calls in the free one while another stands in the other, instead of waiting at
  the loop for the whole siding.
  - Fuzz seed 22, which this was decided on, goes from 42 to 51 stops in 600 s.
  - It never plans against a one-way signal, and it takes a line end only if the train fits there.
  - Stepping aside into a refuge still needs the whole siding free.
- **A train held standing on points steps forward off them when it can.** Then the train it blocked gets by. This
  happens only onto plain, free track that nobody has booked, never turning and never past a signal.
- **Hand-run trains on a ring circle as before.** This is checked with two hand-run trains on a ring with one loop, a
  routed train among hand-run ones, and a lever reversed while trains follow, in both modes.
- **No closer following on one-way track yet.**
  - Rule 3's following is built and declared from routes and the points as they lie. It is off by default (`RULE3=1`
    turns it on).
  - With it on, the jams lost 106 stops (below).
  - It is to be tried again after step 7's one cap. The coordinator agreed.

Over the 24 reference maps × 3 seeds:
- **Dispatcher off:** 7835 stops and 367.0 jams, against main's 7829 and 371.3. The longest stand is 271 s on both.
- **Dispatcher on:** every map identical to main.

## What changed in the code

- **Dead-end trees, §3.9 changed (`PER_END`, on).**
  - At a dead end's mouth, `wayOn` books the way to one line end (`regionWay`, `inRegionWay`) instead of the whole
    region.
  - When that line end is taken and the train is only going in to turn, it tries the region's other line ends at the
    same points (`regionWays`). A line end must:
    - be a different one;
    - not be reached against a one-way signal;
    - fit the train plus `ROAD_MARGIN`;
    - be free.

    The chosen points are passed to the main walk.
  - The booking table keeps trains apart on the stem, and the stem goes back behind each tail.
  - An aside still takes the whole region (`inDeadEnd`). Without that, the boxed-in loop case broke: the train stepped
    aside into a line end that the other train would come out of.
- **Clear of the points, F5 (`CLEAR_POINTS`, on).** This is `clearPointsCap`, for a train held in a section with points
  or a crossing under it behind its front axle. It books and runs just far enough for its last car to clear them, if:
  - the track ahead is plain (no points);
  - nobody has booked it;
  - no train stands on it.

  Held anywhere else, sections already stand a train short of the next points.
- **Rule 3, declared (F9 changed, the coordinator's call).**
  - Each train has a cover: `circuitFrom` in cover mode walks a routed train's route stop to stop, and a hand-run
    train's way by the points as they lie. `coverMap` and `coverOfNet` hold, for each piece, which ends trains enter it
    by.
  - `oneWayAlong` asks whether every piece on a way is entered by one end only.
  - A cover must reach every aim. A route that turns at a stop on through track has no cover, so rule 3 is off for it.
  - The covers are memoised like `circuitOf` and held to the fresh answer under `SECTIONS_MEMO` verify. They are
    counted in `SECTIONS_MEMO.hits.cover`.
  - Following on one-way stretches (`follows`, `followsIn`, `oneWayWay`) is behind `RULE3`. The shadow books rule 3 by
    the same function (`followsOneWay`), so with it off it books no rule 3, as in step 5.
- **New routing cases** (`step6.test.ts`, 9 tests; scenarios in `scenarios.ts`), all pass:
  - seed 22: two trains in one dead-end region at once;
  - `twoFollowing`;
  - `heldOnPoints`: no bogie on a switch after 30 s;
  - `ringTwoHandRun`, `ringRoutedAmongHandRun` and `ringLeverReversed`, each with the dispatcher off and on.

### Tried and taken out, or left for later

- **Following on two-way single track**, behind a train going on past the way. A loop holds two trains only to pass,
  so the one behind still waited for the next loop, and on rowan-1 it let a train into a signal's block with one in it
  (`blockOne`, 2 of 3 seeds).
- **Room for every train of a one-way line (`ROOM3`, with rule 3)** made no difference on any map: own-11's Branch
  train runs part of its ring the other way.
- **Left for later, as planned:**
  - F1's long-train card;
  - one entry point for put down, load and coupled;
  - deleting `foreign`, `zoneOf`, `clearCap`, `capWith` and `CLAIM_TICKS` (step 7, with the one cap);
  - F6's 1 s retry.

## Rule 3's following: why it's off

Built as planned and on, on `7aa94b4`, the jams with the dispatcher off (24 × 3) gave:

| | stops | jams |
|---|---|---|
| main | 7829 | 371.3 |
| branch, rule 3 on | 7729 | 376.0 |
| branch, rule 3 off | 7835 | 367.0 |

The losses: rowan-2 −75 (jams 18 → 27), user-2026-11-21 −20, dandelion −18.

Traced on rowan-2 seed 2, no follow was wrong. After one early follow the traffic takes a different course, and it
gets stuck in an ordinary sections ring (trains each waiting on the next, round and round). Off by default is the
coordinator's call. It is to be retried after step 7's one cap.

## Numbers

### fuzz:long, 200 seeds × 1800 s (on `09cf813`)

| | main, dispatcher off | branch, dispatcher off | main, dispatcher on | branch, dispatcher on |
|---|---|---|---|---|
| seeds breaking any invariant | 0 | 0 | 58 | 58, the same seeds and breaks |
| heldFree plain / signals | 0 / 0 (= the lists) | 0 / 0 | 37 / 19 | the same |
| stalled (said stuck) | 21 | the same 21, line for line | 35 | the same 35 |

The known lists are unchanged (both empty, dispatcher off).

**Dispatcher off:** every line is identical to main.

**Dispatcher on:** the breaks and stalls are the same. Five seeds' stop counts moved, all from one train per line end:
with `PER_END=0` each is main's again.

| Seed | main | branch | Why |
|---|---|---|---|
| 68 | stops 3/4/4, stalls begun 2 | **3/4/87**, stalls begun 5 | The third train turns in the free line end of a branching dead end and runs the whole 30 min. Main stuck it in-way at 1644 s. |
| 37 | 42/46/44 | 43/46/45 | A train the dispatcher doesn't hold turns in a free line end: a stop or so's timing. |
| 125 | 43/45/44 | 42/45/44 | The same. |
| 137 | 67/67/62 | 66/66/62 | The same. |
| 198 | 45/42/44, waits 1 | 45/42/44, waits 2 | The same. |

`CLEAR_POINTS=0` changes none of them.

### fuzz:long, 40 seeds × 600 s

| | main | branch |
|---|---|---|
| dispatcher off: breaks | none | none |
| dispatcher off: stalls | seed 39 (too-many) | the same |
| dispatcher on: heldFree plain | 4, 13, 19, 21, 22, 30, 34, 37, 38 | the same |
| dispatcher on: heldFree signals | 13, 30, 38 | the same |
| dispatcher on: stalls | 22, 37, 39 | the same |

### Jams, 24 maps × 3 seeds × 1800 s (one machine)

| | dispatcher off: stops | jams | longest stand | dispatcher on: stops | jams |
|---|---|---|---|---|---|
| main | 7829 | 371.3 | 271 s | 8847 | 290.7 |
| branch | **7835** | **367.0** | 271 s | 8847 | 290.7 |

With the dispatcher off, four maps moved (branch − main, mean of three seeds). Each was rerun with its change off:

| Map | Change | From | With that change off |
|---|---|---|---|
| own-03 (terminus) | 69 → 73 (spread 64–78 → 72–75) | one train per line end | 69, as main |
| own-09 (hill) | 115.3 → 118.3, jams 37 → 33 | one train per line end | 115, as main |
| own-12 (big) | 74.7 → 76.7 | one train per line end | 75, as main |
| own-01 (single loops) | 57 → 54, jams 19 → 17 | clear of the points | 57, as main |

- **own-01:** the map jams the whole run (trains are taken off and put back by the jam clearing). A train steps off
  the points in the first 3 s, which moves the first jam by 3 s. The two runs take different courses after that. Its
  longest stand is 102 s against 97 s.
- **Every other map is identical to main.**

**Breaks, by each seed's first:**
- complex-2's `wrongRoad`: 1 of 3 seeds, as main.
- own-12's `lockRun`: 1 of 3 seeds, as main.
- `oneOwner` held everywhere. No new `blockOne`, `greenHeld` or `lockRun`.

**Dispatcher on:** every map's stops, jams and breaks are identical to main. own-12 deadlocks on 3 of 3 seeds, as on
main.

### bench:tick (the sim + economy tick, µs; main and branch alternately)

| Map | Trains | main, median | branch, median |
|---|---|---|---|
| dandelion-red-signal | 9 | 377 | 366 |
| far-train | 4 | 51 | 45 |
| goals-long-ran-through-stop | 1 | 22 | 21 |
| hand-made-shuttle | 1 | 9 | 9 |
| issue-31-green-ahead | 5 | 121 | 131 |
| issue-32-signal-added | 5 | 118 | 128 |
| route-stuck | 4 | 54 | 48 |
| signal-added-still-stuck | 5 | 106 | 107 |
| signal-green-held | 5 | 92 | 106 |
| signals-mill-wait | 4 | 85 | 93 |
| **sum of medians** | | **1034** | **1053** |

Six runs each, alternating, on an idle machine. The run sums were 1043, 1048, 1003, 1067, 1045, 1158 on main and
1085, 1099, 1024, 1029, 1062, 1088 on the branch.
- **The difference is within the noise.** By median the branch is 1.8% higher. A single run's sum moves by up to 11%,
  and the earlier rounds showed the same spread.
- **A CPU profile of one bench run each found no cost from the new code.**
  - None of the new functions (`regionWay`, `inRegionWay`, `clearPointsCap`, `leaveOf`, `coverOf`) appears in the
    samples.
  - The whole tick came to 15.1 s on the branch against 17.0 s on main, and sections' `capOf` to 3.09 s against 3.53 s.
- **One cost was found and taken out.** A held train looked for points under itself again every tick (`clearPointsCap`),
  walking its whole length. Where it leaves them is now kept while it stands (`leaveMemo`, keyed by its rear axle, its
  length and the layout revision). It is held to the fresh answer under `SECTIONS_MEMO` verify (`hits.leave`, 10,799
  in `sections-memo.test.ts`, which now expects it).

### shadow:report (dispatcher off)

The shadow is unchanged with rule 3 off, so these are like for like.

| | main | branch |
|---|---|---|
| fuzz: held-free | 0 | 0 |
| fuzz: ran-unbooked | 58 | 59 |
| fuzz: follow-close | 355 | 370 |
| signals: held-free | 0 | 0 |
| signals: ran-unbooked | 99 | 95 |
| signals: green-unbooked | 289 | 294 |
| signals: held-on-points | 2 | 2 |
| ring | 1161 follow-close, 4 ran-unbooked | the same |
| maps: held-free | 27 (line-wait-for 25, stuck:in-way 2) | the same |
| maps: green-unbooked / red-booked / held-on-points | 749 / 82 / 26 | the same |

The small moves come from the fuzz seeds whose traffic changed (one train per line end).

The maps' 26 held-on-points, by what holds the train: `held-up` 13, `line-wait` 11, `line-wait-for` at a signal 1,
`points-wait` 1. They are as main's.

### balance:sweep

Main and branch, 201 seeds each: the same. 34 seeds miss a band on both, the same seeds for the same bands:
- 33 with no planks into a town for 45 min;
- 6 without a City by minute 90 (53, 74, 75, 91, 106, 176);
- 181 under 100 coins at minute 180.

All 201 seed lines (research, City minute, gap, stall, coins) are identical between the two logs. It took 56.8 min on main and 50.3 min on the branch.

## What it changes for the dispatcher default-on question (§14.4 of the dispatcher spec)

With the dispatcher on, nothing changes: every map is identical to main. With it off, the branch moves only own-03,
own-09, own-12 and own-01, so the gaps the dispatcher must close stay as they were:

| Map | Off, main | Off, branch | On (both) | On − off, branch |
|---|---|---|---|---|
| complex-3 | 549 | 549 | 488 | −61 |
| own-07 | 140 | 140 | 122 | −19 |
| own-08 | 106 | 106 | 84 | −22 |
| own-10 | 96 | 96 | 75 | −20 |
| complex-1 | 474 | 474 | 482 | +8 |
| own-12 | 74.7 | 76.7 | 91.7 (deadlock 3/3) | +15 |
| rowan-2 | 647 | 647 | 705 | +58 |

- **The §14.4 loss maps:** complex-3, own-07, own-08 and own-10 are where they were. The dispatcher still loses on each.
- **own-12** still deadlocks with the dispatcher on, on 3 of 3 seeds. Off, it keeps 1 `lockRun` in 3, as main.
- **Fuzz seed 39** still stalls in both modes. Off, it's too-many: 2 trains, no loop, and no way round. On, it stalls
  in-way, as main.
- **Fuzz seed 68 (on)** is better: its third train no longer sticks in a dead end.
- **Where it leaves default-on:** unchanged. Nothing here argues for turning the dispatcher on by default. The closer
  following that might narrow the gap on rings and one-way lines (own-07, own-11, rowan) is the part that's off. That
  is the test for step 7.

## Checks

- **Unit:**
  - `npm test` passes on `09cf813` and on `ed2e768`: 8625 tests passed, 123 skipped (484 files).
  - `npm run typecheck` and `npm run lint` are clean.
  - The routing cases pass with the dispatcher off and on (`cases-*.test.ts`, `cases-on-*.test.ts`), with the known
    lists unchanged.
  - `sections-memo.test.ts` passes: SECTIONS_MEMO, the cover memo among its caches, gives the same as the fresh answer
    with verify on.
  - `step6.test.ts` passes.
- **CI e2e:**
  - Run 48486644320 on `09cf813` (the affected suites) is green.
  - Run 48532516139 on `ed2e768`: unit 4/4, lint, build and 11 of 12 e2e shards green when this was written.
  - Run 48476018745 on `8259fc3`, an earlier commit, failed unit shard 2/4 (`wrongRoad`, `greenOnTrain`, ring of
    waits, and 5 s timeouts). The code changed after it (`94b6e2a`, `7aa94b4`, `09cf813`). The runs on `7aa94b4` and
    `09cf813` are green.
- **Local `e2e:affected` groups**, on `09cf813`, all pass with no page errors:
  - touch, the 23 routing groups: 172 of 172 checks, 23.5 min;
  - `e2e:click` routes: 6 of 6;
  - `e2e:signals`: 147 of 147, 17.1 min.
- **fuzz, jams, shadow:report, balance:sweep and bench:tick:** results above.
