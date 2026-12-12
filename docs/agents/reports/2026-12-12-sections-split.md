# Sections split: sections.ts into modules (2026-12-12)

Branch `claude/sections-split`, off main `cb2eb8a` (routing step 9). The cleanup half of the step table's row 9 in
`docs/superpowers/specs/2026-11-07-routing-redesign.md` (§3.14, §4.9: "the pure split of `sections.ts` into modules is a
branch of its own after it"). A pure move: no train runs differently, and every gate below came out identical to main.

## What players see

Nothing. The trains, holds, cards and signals are what they were on main, seed for seed.

## What changed in the code

`sections.ts` was one 6,042-line file, most of it one 5,230-line class. It's now a coordinator of 1,856 lines and ten
modules with one job each:

| file | lines | its job |
|---|---|---|
| `sections.ts` | 6,042 → 1,856 | the coordinator: makes each module once, keeps the trains' states, works out each line once a tick (`line`), gives each train its reach (`reach`, `reachOf`, `facing`, `look`, `convoyHold`), grants and books (`grant`), holds (`hold`), the cards' questions, and the public calls (one-line delegates where callers need them) |
| `waiting-points.ts` | 380 | the slots and sections: `topologyOf`, `findLoops`, `buildTopology`, `signalSlots`, the `Slot`/`Loop`/`Topology` types |
| `moves.ts` | 1,805 | what's left of sections' move logic: `wayOn`, `ask`, `recover`, who's on a way (`sectionUser`, `slotUser`, `sameWayAhead`, `comingAt`), who may follow whom (`follows`, `followsInto`, `permits`), first come, stepping aside, the walks |
| `room.ts` | 671 | the room rule: the lines' loops and refuges, which trains each has room for (`admit`, out of `line`), the join order, the places a save keeps |
| `circuits.ts` | 535 | circuits, one way round (`oneWayRound`), rule 3's cover, the laps |
| `swap-lines.ts` | 458 | the swap planner's hold on a line (`swapReach` and the plans, searches and tries) |
| `signal-pass.ts` | 277 | what sections say to the signals: `mayPass`, `callOnAt`, `passVersion`, `followWait` |
| `feasible.ts` | 208 | whether a way's trains can all move up through its waiting points |
| `networks.ts` | 175 | the lines' ways (`wayOf`), and the networks lines sharing track make (`network`) |
| `booked-reach.ts` | 171 | where a train's booking ends (`bookedReach`), and its step clear of the points (`clearPointsReach`) |
| `own-way.ts` | 171 | the ways trains sections book nothing for book of their own (`ownWay`, §3.10) |
| `sections-memo.ts` | 36 | a leaf: `SECTIONS_MEMO`, `CHECK_TICKS`, the key comparisons |

In all 6,743 lines against 6,042: each module's header, host interface and constructor, and the delegates.

- **The pattern** (as `riders.ts` and `production.ts` out of `economy.ts`): each module owns its state and memos;
  `Sections` makes each once in its constructor with a host object of what it reads there (arrow functions made once,
  the same maps passed by reference), and keeps its public API as one-line delegates. Modules import `sections.ts` for
  types only; what two of them share at run time sits in the module that owns it (`RULE3` in circuits.ts, `FOLLOW_ROOM`
  in room.ts, `CLEAR_STEP` in own-way.ts, `LIES` in moves.ts) or in the leaf `sections-memo.ts`. No new import cycle:
  the modules' runtime imports are the routing and track modules `sections.ts` already imported.
- **Importers unchanged:** `sections.ts` re-exports what they import (`topologyOf`, `marksKey`, `signalWayOut`, the
  topology types, `SECTIONS_MEMO`, `CHECK_TICKS`, `FOLLOW_HINT_S`, `DISP_SECTIONS`, `FIRST_COME_S`, `TAIL_AGAINST`).
- **No new allocation on a hot path:** `Room.admit` fills one verdict object it keeps (not a new one a call); the hosts
  are made once.
- **Deleted, dead after step 9:** three counters nothing read (no caller in src, tools, scripts or bench; tests pass
  without them): `rule3Follows`, `unbookedReach`, `bookRefused`.
- **Tests:** two reached private members by a cast; they reach them in their new module now
  (`sections-qa-putdowns.test.ts`'s `ownWay` timing, `sections-qa-kit.ts`'s `admitted`). No source-text (`?raw`) test
  reads `sections.ts`.
- **`scripts/e2e/affected.mjs`:** a rule for `sections.ts` and the new modules (the routing stack's suites);
  `--check` passes.
- **`scripts/trajectory/record.ts`:** fixed. It read `sim.trains` as a map, which became `byId`, so it threw on every
  tick and compared 0 sims as identical; it reads `byId` now.

## Numbers

Every gate ran in both modes, main (`cb2eb8a`) and the branch side by side on one 4-core machine:
- **dispatcher off:** new games' default;
- **dispatcher on:** `ROUTING_DISPATCHER=1`, `JAMS_DISPATCHER=1`, `BALANCE_DISPATCHER=1`, `TICK_DISPATCHER=1`.

### Trajectory hashes

`scripts/trajectory/trajectory.mjs --base origin/main` over `sections.test.ts`, `sections-qa.test.ts`, `harness.test.ts`,
`swap-planner.test.ts`, `give-way.test.ts`, `signal-slots.test.ts` and `step6.test.ts` (1,096 tests, both modes where
the tests run both): 252 sims, 95,992 simulated seconds, every hash identical (after the recorder fix above; before it,
both sides recorded nothing).

### npm test

| | dispatcher off (`QA_FULL=1`) | dispatcher on |
|---|---|---|
| main | not run here (step 9's CI, run 48865496083, green) | 64 failed, 8,681 passed of 8,870 |
| branch | 4 failed, 8,741 passed of 8,870 | 64 failed, 8,681 passed of 8,870: the same 64, line for line |

- **Dispatcher off:** the 4 were timing tests of drawing and grades (`draw-path`, `draw-long`, `draw-specials`,
  `grade-guard`), on a machine running four other gates at a load near 20; run again alone, all 69 of their tests pass,
  and CI's unit shards (`QA_FULL`) pass on the branch.
- **Dispatcher on:** the tests written for it off, as in step 9 (57 there), and the same 4 timing tests and 3 others
  failing under that load on both sides alike.

### fuzz:long, 40 seeds × 600 s

| | main | branch |
|---|---|---|
| dispatcher off | 0 broke; seed 39 stalls (too-many) | the same lines, and the shards' logs line for line |
| dispatcher on | 13 broke, 3 stalled (`heldFree` 10 seeds plain, 3 with signals) | the same lines, and the shards' logs line for line |

### Jams, 24 maps × 3 seeds × 1800 s

| | dispatcher off: stops | jams | dispatcher on: stops | jams |
|---|---|---|---|---|
| main | 7831.7 | 367.3 | 8847.3 | 290.7 |
| branch | 7831.7 | 367.3 | 8847.3 | 290.7 |

Dispatcher off: the `--out` files byte for byte the same. Dispatcher on: every map's every number the same but the
dispatcher's decide timings (p98, max ms), which are wall clock.

### balance:sweep, seeds 0–40

All 41 seed lines identical to main's in each mode: dispatcher off, none misses a band; on, the same 2 (9 and 21, a
research stall over 15 min).

### bench:tick

The sim and economy tick over the 10 bug maps, µs a tick summed over them, main and branch alternately, six runs each,
after every other gate on an idle machine (`TICK_DISPATCHER=1` for on).

| | main, median of the runs' sums | branch | runs, main | runs, branch |
|---|---|---|---|---|
| dispatcher off | 892.3 | 900.3 | 922.1, 878.8, 945.5, 901.3, 873.3, 883.2 | 903.8, 905.1, 950.6, 860.6, 875.9, 896.7 |
| dispatcher on | 684.9 | 675.6 | 687.3, 700.6, 682.5, 687.2, 680.3, 675.4 | 700.2, 673.0, 676.9, 674.2, 698.7, 673.4 |

- **Dispatcher off, +0.9%** in wall time, inside a run's spread (main's 873 to 946); CPU time 1316.1 against 1312.7
  (−0.3%). Noise.
- **Dispatcher on, −1.4%** (CPU −0.6%): noise.

## Checks

- `npm run typecheck`, `npm run lint`: clean.
- CI: run 48913290140 on `a403419` (the code's last commit) and 48915420884 on `983dc9f` (the recorder fix) green:
  unit 4/4, lint, plan + build and the 12 e2e shards.
- `node scripts/e2e/affected.mjs --check`: passes.
- **Background runs:** each gate from a resumable script (each step marked done with its exit code), main's in a
  worktree of `cb2eb8a` beside the branch's, waited on in the foreground.
