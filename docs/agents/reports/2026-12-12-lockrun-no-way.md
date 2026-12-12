# own-12-big's lockRun: a routed train with no way on asks for the points as they lie (2026-12-12)

Branch `claude/lockrun-no-way`, off main `cb2eb8a` (routing step 9). The change is in the router's walk
(`src/routing/router.ts`), one branch of it, and nothing in `src/economy/sections.ts`. Main for every comparison is
`cb2eb8a`. The gates ran on `151c911`, the branch's code head; the commit after it is this report. Every gate ran in
both modes, main and branch run the same way, one after the other on one 4-core machine:
- **dispatcher off:** new games' default;
- **dispatcher on:** `ROUTING_DISPATCHER=1`, `JAMS_DISPATCHER=1`, `BALANCE_DISPATCHER=1`, `TICK_DISPATCHER=1`.

Firm rules kept: trains turn round only at line ends; never planned against a one-way signal where another way exists
(neither is touched: the change is only for points where no way on leads to the train's stop at all).

## The cause

In the jams 24×3 run, own-12-big broke `lockRun` at points 79 on seeds 2 and 3 (main): "train 128 ran onto points 79
locked for 133". Traced on seed 2, at 978 s:
- 128 is a routed train on a line sections don't manage (no grant). It comes to points 79 facing (entry 0), with a
  choice of two roads.
- No way on from there leads to its stop (piece 229): `planWay` gives −1 for both roads, and `plan` from points 79 at
  that end finds nothing (a map with signals; no line end that way to turn at). So the router's walk did what its
  comment said: "No way on leads there: nothing set, and nothing further asked for". It broke off without a want.
- 133 had gone over 79 just ahead of it on the same road (state 0, from entry 0). 133's last axle was off them, but its
  last car was still over them, so its lock held (locks are let go by the cars' ends, §6 F8). The sim's net lets a
  train close up by axles, so 128, standing close behind, set off as soon as 133's axles cleared the points.
- With nothing asked, 128 ran onto 79 as they lay, under 133's lock. Had it asked for them as they lay, the lock would
  have been shared (the same road from the same end), and nothing broke.

Step 9 didn't make this. It only moved which seeds reach it (main before step 9 broke on seed 1).

## The fix

At facing points where no way on leads to the train's stop, the walk now asks for them **as they lie**
(`pointsWayFrom`), as a hand-run train's way is booked, and still asks for nothing beyond them:
- a train ahead on that road whose lock still holds them: the lock is shared, and the train follows it over them;
- locked for another road, or another end (a train coming at them), or a train coming at them on the single track
  beyond (`ask`'s `comingAt`): refused, and it waits short of them. That's the router's `points` hold in the hold table
  (`HoldTable.points`, a `RouteWait` of kind `points` naming who holds them), so `TrainIntent`, its card ("waiting for
  …") and stall detection read it as any other wait at points;
- free: locked for it as they lie, so nobody throws them under it while it comes. Let go behind it as usual.

It still goes on over them as they lie: a train with no way to its stop isn't left standing at the points for ever
(it can't turn round mid-line). `pathWay` (a path signal's view of its way) already said "as they lie" for such points.

**Test:** `src/routing/no-way.test.ts`, the case in small. A trunk into a switch lying straight; a hand-run train
standing beyond it; a routed train for depot A closes up behind that one and stands with its last axle just off the
switch and its last car over it; behind, a routed train whose stop is on track joined to none of this. On main it
breaks `lockRun` at 4.4 s. On the branch the lost train's way over the switch is booked with the lead's, no invariant
breaks, and it still runs on over the switch as it lies.

## Numbers

### Jams, 24 maps × 3 seeds × 1800 s

| | dispatcher off: stops | jams | seeds broken | dispatcher on: stops | jams | seeds broken |
|---|---|---|---|---|---|---|
| main | 7831.7 | 367.3 | 3 | 8847.3 | 290.7 | 3 |
| branch | 7830.0 | 361.7 | 1 | 8847.3 | 290.7 | 3 |

- **Dispatcher off:** 23 maps line for line as main (stops, min, max, jams, longest stand, breaks). own-12-big:
  - `lockRun` on 0 of 3 seeds (main: 2 and 3), and no other break: its runs break nothing now;
  - jams 48.0 → 42.3, longest stand 252 → 207 s;
  - stops 75.3 → 73.7. By seed: seed 1 74 → 77; seeds 2 and 3 (identical runs on both) 76 → 72. Those are the seeds
    where main's run went on by the broken move. The new path fires from 7 s on (train 11 at points 149, then at 79),
    so main's runs and the branch's part early, and from there they're different runs: main's own seeds range 74–76,
    the branch's 72–77. `npm run jams` marks the map LOWER on the mean (−1.7); fewer jams and a shorter longest stand
    come with it.
  - complex-2's `wrongRoad` on 1 seed is main's, unchanged. No `blockOne`, `greenHeld` or `oneOwner` on any map.
- **Dispatcher on:** every map identical to main.

### npm test

| | dispatcher off | dispatcher on |
|---|---|---|
| main | 8745 passed of 8870 | 57 failed |
| branch | 8746 passed of 8871 | the same 57 failed |

The branch's one test more is `no-way.test.ts`. With the dispatcher on, the 57 are the tests written for it off, as in
step 9: line for line the same list on both.

### fuzz:long

| | 40 seeds × 600 s, main | branch | 200 seeds × 1800 s, main | branch |
|---|---|---|---|---|
| dispatcher off | 0 broke; seed 39 stalls | the same lines | 0 broke, 21 stalled | the same lines |
| dispatcher on | 13 broke, 3 stalled | the same lines | 53 broke, 36 stalled | the same lines |

Every seed line identical to main's, in each run and each mode (sorted, timings aside).

### shadow:report

130 runs in each mode, every one identical to main's. Totals, dispatcher off: `held-free` 27, `ran-unbooked` 205,
`shared-points` 5, `shared-piece` 1877, `green-unbooked` 1042, `red-booked` 82, `held-on-points` 28, `follow-close`
2220. On: `held-free` 62, `ran-unbooked` 128, `shared-points` 5, `shared-piece` 1868, `green-unbooked` 955,
`red-booked` 88, `held-on-points` 86, `follow-close` 2073.

### balance:sweep, seeds 0–200

Every one of the 201 seed lines identical to main's in each mode:
- dispatcher off: the same 7 seeds miss a band (49; 53, 74, 75, 91, 106, 176);
- dispatcher on: the same 19.

### bench:tick

The sim and economy tick in µs, summed over the 10 bug maps, main and branch alternately, six runs each, after every
other gate on an idle machine (`TICK_DISPATCHER=1` for on). This machine runs slower than step 9's: compare main with
branch here, not with that report.

| | main, median of the runs' sums | branch | runs' sums, main | runs' sums, branch |
|---|---|---|---|---|
| dispatcher off | 961.8 | 954.0 | 957.3, 966.2, 896.0, 916.1, 1012.9, 1081.5 | 959.2, 914.0, 902.9, 948.8, 977.0, 963.9 |
| dispatcher on | 746.4 | 742.9 | 753.7, 713.1, 731.2, 739.1, 782.8, 774.4 | 746.0, 741.6, 710.5, 743.8, 742.0, 751.8 |

Both −1% or less: noise. The change adds no work on any other path (one push where the walk broke off before). No
budget moved; `perf:check` wasn't run (no GPU here).

## Checks

- **`npm run typecheck` and `npm run lint`:** clean.
- **CI:** run 48911126021 on `151c911` is green.
