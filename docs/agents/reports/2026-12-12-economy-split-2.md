# Economy split 2: route steps, the intent rules and pulling up (2026-12-12)

Branch `claude/economy-split-2`, off main `9abef99` (the sections split). The second slice out of `economy.ts`, after
the passengers (`riders.ts`) and production (`production.ts`, 91227546). A pure move: no train runs differently, and
every gate below came out identical to main.

## What players see

Nothing. The trains, loads, cards and line sheets are what they were on main, seed for seed.

## What changed in the code

`economy.ts` goes from 4,640 lines to 3,489 (1,151 out). It's now in four new modules:

| file | lines | its job |
|---|---|---|
| `route-advance.ts` | 523 | `RouteAdvance`: a routed train's steps from stop to stop (`advanceRoutes`, its via points), passing over a stop on another railway (`skipApart`, `apartSkipOf`) or one that only a too-short line end leads to (`skipShort`, `shortSkipOf`), turning at a line's end on through track (`turnAtLineEnds`, `endsHere`), the Telegraph's calls home (`homeCalls`, `drainCameHome`), stopping clear of points (`stopsClear`, `stopClearOfPoints`), `headOnTrack` |
| `stop-plan.ts` | 665 | `StopPlan`: the intent rules (`dropsAt`, `picksAt`), the later stops (`Later`, `laterOf`, kept per stop list), the room ahead and warehouses as buffers (`roomAhead`, `roomCount`, `bufferRoom`, `bufferAt`, `buffersAt`, `roomTaker`, `roomAt`, `usedAfter`), Only drop and Wait till full (`onlyDropsAt`, `waitFillAt`), a line's plan (`routePlan`), and the engine card's `notLoadingAt` |
| `pull-up.ts` | 201 | functions of the layout and the train: where a train pulls up for the crane (`pullUpRoom`, `pullUpExtra`, `endPast`, `pullUpCap`), where its cars stand along the depot (`carAlong`), `overPoints`, `depotLength`, `leadOn`, `along`, `AT_CRANE`, `STOP_SHORT` |
| `store-mode.ts` | 44 | a leaf: a store's own setting per good (`StoreMode`, `storeModeOf`, `storeLetsIn`, `storeLetsOut`, `storeListed`, `stockLevel`), so that `stop-plan.ts` doesn't import `economy.ts` at run time |

- **The pattern** (as `riders.ts`, `production.ts` and the sections split): `Economy` owns each module and makes it
  once in its constructor, with a host object of what it reads (arrow functions made once, the maps and the depots
  array passed by reference). `Economy` keeps its public calls as one-line delegates (`routePlan`, `notLoadingAt`,
  `headOnTrack`, `apartSkipOf`, `shortSkipOf`, `drainCameHome`, `stopClearOfPoints`; `homeCalls` and `stopsClear` are
  the module's own maps). Inside `Economy`, calls into the modules are made directly (`this.stopPlan.picksAt(…)`,
  `this.advance.endsHere(…)`, `pullUp.carAlong(this.layout, …)`), not through private delegates. The modules import
  `economy.ts` for types only. `economy.ts` re-exports what `store-mode.ts` now holds, so importers are unchanged.
- **Order kept:** `Economy.tick` runs `advanceRoutes`, `skipApart`, `skipShort`, `turnAtLineEnds` and the
  stops-clear pass where they ran, in the same order.
- **The mode's rules:** `StopPlan` reads `accepts`, `reserved` and `owes` from the economy at the time of asking,
  through getters, so a mode that sets them later is still seen (`laterOf`'s cache is still keyed on `accepts`).
- **No new per-tick allocation:** the hosts are made once. One extra function call per host read (a getter or an
  arrow) is the only cost, and it's within bench:tick's noise (below).
- **Tests:** none reached the moved members by a cast, and no source-text (`?raw`) test reads `economy.ts`.
- **`scripts/e2e/affected.mjs`:** rules for the four modules; `--check` passes.

## Numbers

Every gate ran in both modes, main (`9abef99`, in a worktree) and the branch side by side on one 4-core machine:
- **dispatcher off:** new games' default;
- **dispatcher on:** `ROUTING_DISPATCHER=1`, `JAMS_DISPATCHER=1`, `BALANCE_DISPATCHER=1`, `TICK_DISPATCHER=1`.

### Trajectory hashes

`scripts/trajectory/trajectory.mjs --base origin/main` over `src/economy` (all of it, the sections QA included),
`src/routing/apart.test.ts`, `src/game/telegraph.test.ts`, `take-off-line.test.ts`, `workshop-unload.test.ts`,
`src/play/farm-chain`, `passenger-line`, `starter-line`, `income-maps` and `src/play/bugmaps` (528 tests): 519 sims,
112,928 simulated seconds, every hash identical, in each mode. The balance play-through (`BALANCE=1 BALANCE_SEED=1`,
180 min): identical in each mode.

### npm test

| | dispatcher off (`QA_FULL=1`) | dispatcher on |
|---|---|---|
| main | 0 failed, 8,745 passed of 8,870 | 57 failed, 8,688 passed of 8,870 |
| branch | 0 failed, 8,745 passed of 8,870 | 58 failed, 8,687 passed of 8,870 |

Dispatcher on: main's 57 failures, line for line, and one more: `draw-long`'s pointer-move timing test (track drawing,
untouched here), on a machine at a load near 12. Run again alone with the dispatcher on, all 6 of its tests pass. CI's unit shards
(`QA_FULL`) pass on the branch.

### fuzz:long, 40 seeds × 600 s

| | main | branch |
|---|---|---|
| dispatcher off | 0 broke; 1 stall (seed 39) | the same lines; the shards' logs the same but for paths and timings |
| dispatcher on | 13 broke, 3 stalled (`heldFree` 10 seeds plain, 3 with signals) | the same lines; the shards' logs the same but for paths and timings |

### Jams, 24 maps × 3 seeds × 1800 s

| | dispatcher off: stops | jams | dispatcher on: stops | jams |
|---|---|---|---|---|
| main | 7831.7 | 367.3 | 8847.3 | 290.7 |
| branch | 7831.7 | 367.3 | 8847.3 | 290.7 |

Dispatcher off: the `--out` files are byte for byte the same. Dispatcher on: every map's every number is the same
except the dispatcher's decide timings (p98, max ms), which are wall clock.

### balance:sweep, seeds 0–40

All 41 seed lines identical to main's in each mode: dispatcher off, none misses a band; on, the same 2 (9 and 21, a
research stall over 15 min).

### bench:tick

The sim and economy tick over the 10 bug maps, µs a tick summed over them, main and branch alternately, two rounds of
six runs each, after every other gate, on an idle machine (`TICK_DISPATCHER=1` for on).

| | main, median of 12 (wall / CPU) | branch | round 1 medians, main → branch | round 2 |
|---|---|---|---|---|
| dispatcher off | 701.4 / 1034.4 | 689.6 / 1010.3 | 701.4 → 695.3 | 704.7 → 685.8 |
| dispatcher on | 571.9 / 932.1 | 574.5 / 928.5 | 552.8 → 587.4 | 590.6 → 562.9 |

- **Dispatcher off, −1.7%** in wall time (CPU −2.3%): noise.
- **Dispatcher on, +0.5%** in wall time (CPU −0.4%). The rounds disagree: round 1 put the branch 6% slower, round 2
  5% faster, and each side's runs spread over 15% (main 514 to 607, branch 506 to 611). Noise.

## Checks

- `npm run typecheck`, `npm run lint`: clean.
- `node scripts/e2e/affected.mjs --check`: passes.
- CI: green on `9436ea2` (run 48954971895): unit 4/4, lint, plan + build, the 12 e2e shards. The commits after it
  add only this report, which CI doesn't run for.
- **`line-details` e2e, fixed on the way (`tools/e2e/line-details.mjs`).** The split's rule for `route-advance.ts`
  brought this suite into the branch's CI (the line sheet's Take off line goes through `stopClearOfPoints`). There it
  failed every time, 8 attempts of 8 over four pushes, at its setup step "the busy line's train taken off it, free".
  Locally it failed 2 runs of 6 on the branch and passed both runs on main. The cause was the test, not the split: a detail added to the check
  (what the click went to) showed the tap aimed at the Take off line button at y 774 and landing on the sheet there,
  the button by then at 818 to 864. The sheet lays itself out again as the opened row fills, and the tap was aimed
  300 ms before it landed. `tap()` now aims once the target's box has held still for 300 ms (up to 3 s), and taps
  again, up to three times in all, when the click went to something else, saying so. Locally it then passed 3 runs of 3. In the green run it said so
  for that tap, and for a Lines row that had moved. One more check of the suite's, "…and it runs: comes to a stop of
  the line and goes on" (step 2, never reached in CI before), failed once there: the train came to the stop but
  hadn't left it within the suite's time. CI's retry passed it. (A toast over the button was the first guess, at
  `eee0ecd`; reverted at `6182a22` when CI failed the same way with no toast there.)
- **Background runs:** each gate from a resumable script (each step marked done with its exit code), main's in a
  worktree of `9abef99` beside the branch's, waited on in the foreground.
