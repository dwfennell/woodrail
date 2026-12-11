# Routing step 7: one cap, one table of holds (2026-12-11)

Branch `claude/routing-step-7`. The plan is the step table's row 7 and §3.5 of
`docs/superpowers/specs/2026-11-07-routing-redesign.md`, and §4.7 there says what was built. Main for every
comparison is `3a21d0d` (step 6, C1 `Traffic`, C2 `TrainIntent`). The gates ran on `d23be4f`, whose tree is the same
as the branch's code commits. Both modes are gated:
- **dispatcher off:** new games' default, sections and the router;
- **dispatcher on:** ☰ "Train dispatcher (beta)".

## What players see

Almost nothing, which is the point of this step: one rule now stops every train, and it stops them where they stopped
before.

- **A train with its move granted brakes to the end of what it has booked.** Before, it ran with no limit at all until
  its front came into the slot it was going to, then braked to that slot's end. Its booking ends at the same place, so
  it stops in the same place. Over the 24 reference maps, it made no difference to any map on its own.
- **A train running over points or a crossing it has booked doesn't wait for another train that only claims them.** A
  train standing short of points, held, still "claimed" them every tick (`crossCap`), and a train with its way booked
  over them stopped for that claim. Now it runs on, and only a train actually on them stops it. With the dispatcher off
  this moves three maps by a few stops (below). Points another train has just left still hold it a moment either way:
  the player's chance to throw them between the two.
- **Turning at a line end is as before.** A booking that ends at a buffer isn't a hold's end: the train runs up to the
  buffer and turns there.

## What changed in the code

- **One cap (§3.5).** Every hold says where it ends, as a reach: how far (mm) ahead of the train's nose.
  - Sections: its slot's end, the points it waits short of in a section, its booking's end on a granted move
    (`bookedReach`), and its own holds (facing, the convoy's mark, a swap, aside, `clearPointsReach`).
  - The dispatcher: its hold's end (`Dispatcher.reach`).
  - The router: `OVERLAP` short of the points it waits for (`Router.reach`).
  - A red signal: its stop point (`Sim.signalReach`).

  `Traffic.reach` takes sections' (or the dispatcher's, for a train it holds) and the router's; the sim takes the
  nearest of that and a signal's and brakes to stand `STAND_SHORT` short of it: `reachCap(d) = sqrt(2·a·(d −
  STAND_SHORT))`, in `sim.ts`, one place. `Sections.cap`, `Router.speedCap`, `Dispatcher.cap` and `Sim.signalCap` are
  gone as caps. The economy's cranes, depots and kit stops stay a speed cap of their own (`Sim.speedCap` is now only
  the host's `extraCap`), as the lifts and bridges do: they aren't holds. A crane holding a train (0) still means
  routing isn't asked, as before.
- **`bookedReach`.** Each booked piece's distance from its end to the booking's end, worked out once a booking (kept by
  the booking's list: one given back behind the tail is the same list, shorter at its start). In the slot it sets out
  from, the booking begins at the slot's end (checked first: a move round a ring back to its own slot books that slot
  again at its end, fuzz scenario `ringRoutedAmongHandRun`). Off its booking, or with none, it's Infinity as before
  step 7 (`unbookedReach` counts them). Booked to the end of the track, Infinity too (`endsTrack`).
- **`crossCap` for holders.** `Sim.holdsAhead` (the booking table's `holdsAhead`): a piece the train has booked ahead
  is its own. It doesn't stand short of it for another train's claim, only for one on it by a path that meets its own.
  Two limits, each found by a test:
  - facing points another train has just left (`POINTS_CLEAR_S`) still hold a holder: letting it past put two trains
    on one set of points (`oneOwner`) on `route-stuck.txt`;
  - a train the dispatcher holds books nothing in the table, and keeps `crossCap` whole: a stale sections booking
    counted as its own stalled fuzz seed 17 with the dispatcher on.
- **One table of holds (`routing/holds.ts`).** One per sim, as the booking table is. Rows: sections' waits (`block`,
  behind `TrainState.wait`), the router's waits short of points (`points`, its `waits`), and the dispatcher's holds
  (`dispatched`, its `holdsBy`). No holder keeps a copy of its own. `TrainIntent` reads `held`, `noWay`, `points` and
  `block` from it (the dispatcher's derived answers are `waitsOnOf`, `singleWaitOf` and `noWayOf`). Step 8 replaces
  `waitedOn`.
- **Deleted, as step 6 left for here:**
  - `CLAIM_TICKS`. A dead end found free on a train's way in stays its claim until it asks again, comes onto another
    piece, or stops being sections' (`claims`): granted, its booking keeps it; refused, its next ask claims it again.
  - `capWith`. A line's train no longer stands short of trains not on its line by `clearCap`'s walk: it never held one
    first (jams below; fz40 never bound it once). `clearCap` is `clearReach` now, for trains on no line only.
- **Not deleted: `foreign`, `zoneOf`, `clearCap` (`clearReach`).** They keep a line's trains clear of trains that
  book nothing: trains on no line off the line's network, another line's train that isn't its peer, parked trains.
  Deleting them needs those trains to book their own way to a waiting point (§3.10), which isn't built. Left for step
  8 or 9, with that.
- **Renamed for what they are now:** `capOf` → `reachOf`, `capIn` → `reachIn`, `swapCap` → `swapReach`,
  `clearPointsCap` → `clearPointsReach`.
- **Tests:**
  - `step7.test.ts`: `reachCap`; on four fuzz seeds a train with a granted move never has its nose past its booking's
    end; and, in both modes, every intent's waits are the hold table's.
  - `sections-qa.test.ts`: the train-too-many trap's fourth train is put down at 36 s, not 30. The third train, no
    longer held by a waiting train's claim, was still over west 1 at 30 s, and the put-down was refused.

## Rule 3's following, retried

With the one cap, `RULE3=1`, jams 24 maps × 3 seeds:

| | dispatcher off: stops | jams | dispatcher on: stops | jams |
|---|---|---|---|---|
| branch, rule 3 off | 7837 | 369.0 | 8847 | 290.7 |
| branch, rule 3 on | 7730 | 378.0 | 8847 | 290.7 |

With it on: rowan-2 −75 (jams 18 → 27), user-2026-11-21 −20, dandelion −18, own-11 +5, wren +2. It's the same loss as in
step 6, map for map: the one cap didn't change what makes it lose. With the dispatcher on it changes nothing (the
dispatcher holds the routed trains). It doesn't win in both modes, so **it stays off by default.** fz40 with it on is line for line as main in
both modes (no new invariant breaks): it costs throughput, not safety.

## Numbers

### fuzz:long, 200 seeds × 1800 s (on `d23be4f`)

| | main, dispatcher off | branch, dispatcher off | main, dispatcher on | branch, dispatcher on |
|---|---|---|---|---|
| seeds breaking any invariant | 0 | 0 | 58 | 58, the same seeds and breaks |
| stalled (said stuck) | 21 | the same 21 | 35 | the same 35 |

Every seed's line is identical to main in both modes. The known lists are unchanged (dispatcher off: both empty). No seed
changed, so there's none to explain.

### fuzz:long, 40 seeds × 600 s

Line for line as main in both modes:
- dispatcher off: no breaks; seed 39 stalls (too-many);
- dispatcher on: 12 broke, 3 stalled: heldFree plain on 4, 13, 19, 21, 22, 30, 34, 37, 38, heldFree signals on 13, 30,
  38, stalls on 22, 37, 39. That's main's 12 / 3, the same seeds.

### Jams, 24 maps × 3 seeds × 1800 s (one machine)

| | dispatcher off: stops | jams | longest stand | dispatcher on: stops | jams |
|---|---|---|---|---|---|
| main | 7835 | 367.0 | 271 s | 8847 | 290.7 |
| branch | **7837** | **369.0** | 271 s | 8847 | 290.7 |

With the dispatcher off, three maps moved (branch − main, mean of three seeds). Each was run again with the step's
parts taken out one at a time:

| Map | Change | Without crossCap for holders | Without capWith (deleted) |
|---|---|---|---|
| own-12 (big) | 76.7 → 80.3 stops, jams 47.3 → 49.7 | 76.7, 47.3 (main's) | 80.3, 49.7 (the branch's) |
| rowan-3 | 689.0 → 686.3 | 689.0 (main's) | 686.3 |
| own-10 (depots) | 95.7 → 96.0, jams 2.0 → 1.7 | 95.7, 2.0 (main's) | 96.0, 1.7 |

- **All three are `crossCap` for holders.** Without it the branch is main's to the stop on every map, so the one cap,
  the hold table, the claims and deleting `capWith` change nothing measurable on any map.
- **Breaks, by each seed's first:**
  - complex-2's `wrongRoad`: 1 of 3 seeds, as main;
  - own-12's `lockRun`: 1 of 3 seeds, as main.

  `oneOwner` held everywhere. No new `blockOne`, `greenHeld` or `lockRun`.
- **Dispatcher on:** every map's stops, jams and breaks are identical to main. own-12 deadlocks on 3 of 3 seeds, as on
  main.

### shadow:report (dispatcher off)

Identical to main in every count but one: signals' green-unbooked 294 → 293. The shadow's own cost moved 2-4% (two
runs, one machine: noise).

| | main | branch |
|---|---|---|
| fuzz: held-free / ran-unbooked / follow-close | 0 / 59 / 370 | the same |
| signals: held-free / ran-unbooked / green-unbooked | 0 / 95 / 294 | 0 / 95 / 293 |
| ring | 1161 follow-close, 4 ran-unbooked | the same |
| maps: held-free | 27 (line-wait-for 25, stuck:in-way 2) | the same |
| maps: green-unbooked / red-booked / held-on-points | 749 / 82 / 26 | the same |

### balance:sweep

Main and branch, 201 seeds each: every seed line is identical (sorted). 7 seeds miss a band on both, the same seeds for
the same bands (main has the balance-planks merge since step 6's 34):
- 49: a research stall over 15 min;
- 53, 74, 75, 91, 106, 176: no City by minute 90, and no planks into a town for 45 min.

It took 29.8 min on main and 30.2 on the branch.

### bench:tick (the sim + economy tick, µs; main and branch alternately, six runs each, an idle machine)

| Map | Trains | main, median | branch, median |
|---|---|---|---|
| dandelion-red-signal | 9 | 261.1 | 269.9 |
| far-train | 4 | 29.4 | 30.5 |
| goals-long-ran-through-stop | 1 | 13.1 | 12.6 |
| hand-made-shuttle | 1 | 5.2 | 5.7 |
| issue-31-green-ahead | 5 | 73.0 | 73.6 |
| issue-32-signal-added | 5 | 72.3 | 73.8 |
| route-stuck | 4 | 30.6 | 31.9 |
| signal-added-still-stuck | 5 | 73.7 | 73.6 |
| signal-green-held | 5 | 67.8 | 69.5 |
| signals-mill-wait | 4 | 56.2 | 56.5 |
| **sum, median of the runs' sums** | | **684.1** | **701.5** |

The runs' sums were 713, 680, 716, 644, 673 and 688 on main, and 684, 729, 707, 713, 669 and 696 on the branch.
- **Within the noise.** By median the branch is 2.5% higher, and a single run's sum moves by up to 11% (step 6's report
  saw the same).
- **The CPU profile (one bench run each) finds nothing of note in the new code.** The new functions take 51 ms of the
  branch's 12.6 s: `bookedReach` 38 ms (`remOf` 12 ms of it) and `endsTrack` 1 ms. The renamed parts cost what they
  did: `reachOf` 2.33 s against `capOf`'s 2.27 s, and `signalReach` 2.64 s against `signalCap`'s 2.59 s.
- **Where the tick's time goes.** `redAhead`, the walk looking for a red signal ahead, is 2.6 s of the 12.6, a fifth of
  the tick, in both. That's the next thing to cut, not this step's.
- **No budget moved.** The step saves no time, so `tools/perf/budgets.json` isn't tightened; nothing rose, so nothing
  is raised. `perf:check` wasn't run (no GPU here, and the tick's cost is as main's).

## What it changes for the dispatcher default-on question

With the dispatcher on, nothing changes: every map, fuzz seed and fz40 line is identical to main. With it off, the branch
moves only own-12, rowan-3 and own-10, by a few stops. So the gaps the dispatcher must close are where they were:

| Map | Off, main | Off, branch | On (both) | On − off, branch |
|---|---|---|---|---|
| complex-3 | 549 | 549 | 488 | −61 |
| own-07 | 140 | 140 | 122 | −19 |
| own-08 | 106 | 106 | 84 | −22 |
| own-10 | 95.7 | 96.0 | 75 | −21 |
| own-12 | 76.7 | 80.3 | 92 (deadlock 3/3) | +12 |

- **The §14.4 loss maps:** complex-3, own-07, own-08 and own-10 are as they were. The dispatcher still loses on each.
- **own-12** still deadlocks with the dispatcher on, on 3 of 3 seeds. Off, it keeps 1 `lockRun` in 3, as main.
- **fz40 with the dispatcher on:** 12 broke / 3 stalled (heldFree), as main.
- **Rule 3** was the part that might have narrowed the gap on rings and one-way lines. It still loses with the
  dispatcher off and changes nothing with it on.
- **Where it leaves default-on:** unchanged. Nothing here argues for turning the dispatcher on by default.

## Checks

- **Unit:**
  - `npm test` passes on `d23be4f`: 8740 tests passed, 125 skipped (508 files). That includes the routing cases with
    the dispatcher off and on, with the known lists unchanged, and `sections-memo.test.ts` (the `SECTIONS_MEMO` caches,
    the cover memo among them, held to the fresh answer; step 7 adds no cache to it: `remOf` is kept by the booking's
    own list).
  - `npm run typecheck` and `npm run lint` are clean.
  - `step7.test.ts` passes.
- **CI e2e:**
  - Run 48719151534 on `c0258bc` is green: unit 4/4, lint, and the 12 e2e shards (the affected suites and the smoke).
  - Two earlier runs failed, and both were fixed:
    - run 48691979838 on `13c3b68`: page errors from the experiment switches (`process.env` in the game's bundle),
      since taken out;
    - run 48705409755 on `d23be4f`: `grand:projects` read "Build here" as the coins' drop, and a fare landing while the
      site was found made it 3 940 for 4 000. The test now counts what's spent (its own commit).
  - Run 48714947253 failed lint on the test's unused variable, fixed in the same commit.
- **Local e2e:** `e2e:clockmaker` (time scales, 3× included) passes on `d23be4f`. The affected suites (33, about 190
  min one after another) were run by CI on the merge with main, not locally again.
- **3× time with long trains:** the sim's dynamics per tick don't change with the time scale (it runs more ticks a
  frame). The one cap's per-train cost is a lookup (`bookedReach`, kept per booking), and the clock's own check above
  passes.
- **fuzz, jams, shadow:report, balance:sweep and bench:tick:** the results are above.
- **Background runs:** the container was reclaimed twice during the gates. Every run was restarted and checked to be
  writing output, and each number above comes from a run that finished.
