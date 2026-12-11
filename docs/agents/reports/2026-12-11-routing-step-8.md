# Routing step 8: one answer to who a train waits on (2026-12-11)

Branch `claude/routing-step-8`. The plan is the step table's row 8 and §3.11 of
`docs/superpowers/specs/2026-11-07-routing-redesign.md`, with §6.3's additions; §4.8 there says what was built. Main
for every comparison is `9b611f9` (step 7). The gates ran on `3bee6b2`, whose code is the branch's (the one later
commit fixes a type import in the new test). Every gate ran in both modes, main and branch the same way:
- **dispatcher off:** new games' default, sections and the router;
- **dispatcher on:** ☰ "Train dispatcher (beta)" (`ROUTING_DISPATCHER=1`, `JAMS_DISPATCHER=1`, and the two new
  switches below).

## What players see

Nothing. No train runs differently, and no card or stall says anything new. Every gate below is line for line as main
in both modes.

## What changed in the code

- **One answer to who a train waits on (§3.11's detection).** The hold table gives it (`HoldTable.waitOn`,
  `routing/holds.ts`), and `TrainIntent.waitsOn` serves it. For each of the train's engines it reads, in order:
  - sections' wait naming a train (not for a train the dispatcher holds: sections' row is none of its then);
  - then the dispatcher's hold or, with none, the router's wait short of points;
  - else the sim's net (`Sim.heldBy`), or, for a train on no line, the line's train it stands short of (`clear`).

  Stall detection follows chains of `waitsOn` and nothing else.
- **Deleted:**
  - `waitedOn` (`routing/intent.ts`), the four-source merge step 7 left as a stand-in;
  - `StallsHost.behind`;
  - `Sections.clearWait` and sections' own `clearBy`. What they held is the hold table's `clear` row: one per train
    on no line standing short of a line's train, by train id, written where `clearReach` stands it. `Traffic.behindOf`
    (the card's "held up by") reads it there too (`HoldTable.behind`).
- **The order is the one stall detection always took.** So nothing a train does changes, and a stall's `by` is the
  train it always was.
- **The cards keep their own order of the fields** (`held`, `points`, `block`). They say what kind of wait it is as well
  as who for: the dispatcher's hold first, then the points, then sections'. A stuck card names the stall's `by`, which
  is `waitsOn`'s.
- **Both modes for every gate.** Two switches for routing's gates:
  - `BALANCE_DISPATCHER=1`: the balance play-through (`balance.test.ts`, `balance:sweep`) with the dispatcher on;
  - `TICK_DISPATCHER=1`: `bench:tick` with it on.

  For the comparison, main ran with the same two switches applied (uncommitted there).
- **Tests:** `step8.test.ts` holds `waitsOn` to the intent's own fields, read in stall detection's order, and to
  `Traffic.waitOn`. It runs on fuzz seeds 22 and 39 and ring fuzz seed 12 (300 s each), with the dispatcher off and on.

## What step 8 didn't delete, and why

The step table's row 8 also deletes giving way's road pass, `Router.giveWayRoad`, `thrownTaken` and, if no seed needs
it, `boxed.ts`. §6.3 adds F10's choice penalty. The task added §3.10 if it fit. None of these went, for the reasons
below.

### Giving way, `giveWayRoad` and `thrownTaken`: needed until trains on no line book their own way

Measured with both switched off: `Stalls.giveWay`, and the router's out-of-dead-end throw (`outOfDeadEnd`), whose points
`thrownTaken` also puts back.
- **17 tests fail.** Among them:
  - the user's 2026-11-05 sawmill map (`give-way.test.ts`, 3 cases): Willow no longer takes the spur, and Clover
    doesn't get to the forest yard. This is the jam the user asked to be got out of ("everything stops even though it
    could easily keep going");
  - `boxedOnLoopLine` and `boxedPastLoop` (`harness.test.ts`, 7 cases; `boxed.test.ts`, 1): never stuck before, now
    stuck;
  - the town-ring fuzz (`give-way.test.ts`): all hand-run seeds 6 and 12 stall, and seed 11 with a loop;
  - three routing cases with the dispatcher on: `line1 3×mix opposed`, `line1+siding 3×mix opposed` and
    `line1+siding-spare 3×mix opposed`.
- **The reference maps don't notice.** Jams 24 × 3, dispatcher off: 7836.7 stops and 369.0 jams, as with it on. Giving
  way is for hand-run trains, which those maps barely have.

§3.11 deletes the give-way on the grounds that the core's prevention removes the jams it was written for. For hand-run
trains that prevention is §3.10 (they book their own way, along the points as they lie), which isn't built. So the
give-way, `giveWayRoad` and `thrownTaken` go with §3.10, in step 9.

### `boxed.ts`: seeds still need it

`boxedConvoy` excuses "a route never makes it worse" for the convoys into a dead end the user decided to keep (decision
(4)). With the excuse off, fuzz seeds 1–50 at 1800 s: seeds 74 and 79 fail, routed 1 stop against 169 all hand-run,
each "1 boxed in". The other three shards were stopped once that was known. It stays.

### §3.10: doesn't fit step 8 cleanly

Trains that book nothing (on no line off the network, another line's train that isn't a peer, parked) booking their
own way would let `foreign`, `zoneOf` and `clearReach` go. It's the plan's biggest behaviour change: `foreign` is read
in about 15 places in `sections.ts`, and it's what the give-way waits for. Built here, it would move every gate this
step holds to main, and the give-way's 17 tests with it. **Left for step 9,** together with the give-way.

One fact for it: `clearReach`'s row (the `clear` row now) never named a train in 300 s on any harness scenario
(`scenarios.ts`, all of them) or any of the 24 reference maps. A train on no line standing short of a line's train is
rare outside the tests written for it (`sections-qa`, `bugmaps`, the engine card's).

### F10's choice penalty: needs its own A/B

`planWay` is cached per layout by the track, the pins and the decks. It's the one choice at points for sections, the
router and the drawn line. A penalty for booked and occupied track makes every choice depend on where trains are now:
- uncached, every steer;
- §3.13's CPU budget;
- every plan moves, so no gate here could stay line for line.

It wants a step of its own, judged as rule 3 was (it must win in both modes). Town-ring `AGAINST` (seed 9 with a loop)
stays on `KNOWN_LOOP` till then.

## Numbers

### fuzz:long, 200 seeds × 1800 s

| | main | branch |
|---|---|---|
| dispatcher off | 0 broke, 21 stalled | the same 24 lines |
| dispatcher on | 58 broke, 35 stalled | the same 96 lines |

Each compared line for line (sorted, since the shards finish in any order). The known lists are unchanged.

### fuzz:long, 40 seeds × 600 s

Line for line as main in both modes:
- dispatcher off: no breaks; seed 39 stalls (too-many);
- dispatcher on: 12 broke, 3 stalled (heldFree plain on 4, 13, 19, 21, 22, 30, 34, 37, 38; signals on 13, 30, 38;
  stalls on 22, 37, 39).

### Jams, 24 maps × 3 seeds × 1800 s

| | dispatcher off: stops | jams | dispatcher on: stops | jams |
|---|---|---|---|---|
| main | 7836.7 | 369.0 | 8847.3 | 290.7 |
| branch | 7836.7 | 369.0 | 8847.3 | 290.7 |

The JSON is identical apart from timings (`p98`, `maxMs`) in both modes: every map's stops, jams, longest stand, breaks
and first break. So there's no new `blockOne`, `greenHeld` or `lockRun`, and `oneOwner` holds wherever it held.

### shadow:report

All 130 runs (fuzz, signals, ring, maps) are identical to main in both modes. Only the shadow's own cost moved, which
is contention: the gates of main and the branch ran side by side.

### balance:sweep, seeds 0–200

Main and branch, 201 seeds each. In each mode every seed line is identical (sorted):
- **dispatcher off:** 7 seeds miss a band on both, the same seeds for the same bands as step 7's report:
  - 49: a research stall over 15 min;
  - 53, 74, 75, 91, 106, 176: no City by minute 90, and no planks into a town for 45 min.
- **dispatcher on (`BALANCE_DISPATCHER=1`, new):** 19 seeds miss a band on both, the same 19:
  - 9, 21, 95, 120, 137, 171: a research stall over 15 min;
  - 53, 74, 75, 91, 106, 176: no City by minute 90;
  - 53, 67, 74, 75, 80, 91, 93, 106, 113, 119, 150, 176, 183: no planks into a town for 45 min.

  That's main's own number with the dispatcher on. Nothing here moves it. It's a first measure of the economy with the
  dispatcher on, for the default-on question: 12 more seeds miss a band than with it off, most for planks.

### bench:tick

The sim and economy tick in µs, over the 10 bug maps. Main and branch ran alternately, six runs each, on an idle
machine (after every other gate), in both modes (`TICK_DISPATCHER=1` for on).

| | main, median of the runs' sums | branch | runs' sums, main | runs' sums, branch |
|---|---|---|---|---|
| dispatcher off | 1052.7 | 1099.8 | 1106, 1011, 1046, 1059, 1030, 1276 | 1072, 1129, 1067, 1001, 1128, 1261 |
| dispatcher on | 985.3 | 893.9 | 902, 1070, 1023, 1081, 947, 890 | 866, 968, 902, 886, 875, 942 |

- **Noise, both ways:** +4.5% with the dispatcher off, −9% with it on, while a single run's sum moves by up to 12%.
- **Nothing per tick changed.** Stall detection reads `waitsOn` every `CHECK_TICKS`, as it called `waitedOn` before, and
  in the same order.
- This machine is slower than step 7's (main's sum there was 684.1), so compare within this table only.
- **No budget moved,** and `perf:check` wasn't run (no GPU here).

## Checks

- **`npm test`, main and branch, the dispatcher off:** main 8739 passed, 1 failed. The branch 8734 passed, 12
  failed: 8871 tests against main's 8865, the 6 more being `step8.test.ts`. Every failure on both was a timeout:
  - both ran while the other gates did, at a load of 14 to 18 on 4 cores;
  - main's one was `grade-guard.test.ts`;
  - the branch's 12 were `sections-qa-b4`, `sections-qa-b5`, the goals play-through, four `bugmaps` cases,
    `sprocket-farm`, two `warehouse-full-hint` cases, "a route never makes it worse" and `grade-guard`.

  Rerun on the branch on the quiet machine, all of them pass (66 tests in those 7 files, and the goals play-through).
  CI's unit shards (4/4) pass on the branch's head too.
- **`npm test` with `ROUTING_DISPATCHER=1` (the whole suite), main and branch:** the same 57 tests fail on both. They're
  written for the dispatcher off (the routing cases run both modes on their own, and pass). The branch's one more is
  `grade-guard`'s timeout, as main had in the other mode.
- **`npm run typecheck` and `npm run lint`:** clean.
- **CI:**
  - Run 48745172990 on `9227b05` is green: unit 4/4, lint, plan + build and the 12 e2e shards.
  - Run 48743628710 on `3bee6b2` failed typecheck: `step8.test.ts` imported `Scenario` from `scenarios.ts`, which
    doesn't export it. Fixed in `9227b05`. Vitest doesn't typecheck, so the gates on `3bee6b2` ran the same code.
- **The experiments above** (give-way off, the boxed excuse off) ran on throwaway trees and aren't in the branch.
- **Background runs:** every gate ran from a resumable script (each step marked done with its exit code), waited on in
  the foreground. None was lost.
