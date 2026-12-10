# C2: `TrainIntent`, one view of why a train waits

Review item C2 (`2026-12-10-code-and-test-review.md`). It's a pure refactor on C1 (`f5d1461c`), merged with main
`2f8f7eb1`, and no train runs any differently.

## What changed

- **`src/routing/intent.ts` (new).** `TrainIntent` is one engine's view of who drives it and what it waits on:
  - `controller`: `"dispatcher"`, `"sections"` or `"hand"`;
  - `aim`: its goal;
  - `stuck`: from Stalls;
  - `held`: from the Dispatcher's `waitingOn`, with `single` set when it's the single-line wait;
  - `noWay`;
  - `points`: the Router's wait;
  - `block`: the Sections block wait;
  - `aside`: the train it's letting by.

  `waitedOn(sim, t, intentOf, behind)` is Stalls' four-source "who does this train wait on" merge, moved out of
  `stalls.ts` unchanged: block wait (unless the dispatcher drives it), then the dispatcher's hold, then a points wait,
  else the sim's `heldBy` or the clear-ahead wait.
- **`Traffic`** gains three members:
  - `intentOf(engine)`: lazy getters, so a reader pays only for the fields it reads, as before;
  - `dispatching`;
  - `behindOf(trainId)`.

  The Stalls host now takes `intentOf` and `behind` in place of `routeWait` and `dispatched`.
- **Readers go through it.** These now read the intent instead of reaching into each subsystem:
  - `engine-status.ts` (the engine card's status and blocker);
  - `situation-tips.ts`;
  - `invariants.ts` (`InvariantWorld.intentOf`, given by the harness and `dev-checks.ts`);
  - Stalls.

## Kept as it was, on purpose

- **No merged `wait` field.** The sources answer different questions, and readers mix them in different orders:
  - Stalls skips the block wait under the dispatcher;
  - the card puts the dispatcher's hold first;
  - the invariants want a `pinned` points wait on its own.

  One merged answer would change some reader's result. The fields stay separate, and the one shared merge is `waitedOn`.
- **No `bookedTo`.** Nothing reads it.
- **Room queries stay on Sections.** They ask about a place, not an engine: `fullness`, `singleTrack`,
  `heldForRoom`, `spareOn`, `managing`, `goneFirst`, `unreachable` and `followWait`.
- **Still read directly:**
  - the dispatcher's own inputs (`pointsWaitBy` in `economy.ts`);
  - `main.ts`'s `onStuck`, `onFull` and `followSpot` events;
  - the test and measuring tools: `judge`, `train-view`, `boxed`, the harness metrics, `sections-qa-kit`, `jams`,
    `loop-fixtures` and `balance.test.ts`.

  They measure the subsystems themselves, and moving them is outside this item.

## Proof that behaviour is identical

On C1 (`f5d1461c`) against C2 before the merge:

| Gate | C1 | C2 |
|---|---|---|
| Trajectory hash per seed, 200 seeds × 1800 s, plain and signals: dispatcher off | 400 lines | same 400 lines (no diff) |
| Same, dispatcher on | 400 lines | same 400 lines (no diff) |
| Engine-card hash (status, blocker, report rows, every situation-tip detector, each second), 24 maps × 2 seeds × 900 s, off and on | 48 lines each | same (no diff) |
| Jams, 24 maps × 3 seeds, off and on (timings stripped) | 7835 / 8847 stops | identical JSON |
| Fuzz, 200 seeds, off | 0 broke, 21 stalled | same, every per-seed list the same |
| Fuzz, on | 58 broke, 35 stalled | same, every per-seed list the same |
| fz40 (40 × 600 s), off and on | off 0 / 1, on 12 / 3 | same |
| Balance sweep, 201 seeds | 34 missed a band | every seed line the same (sorted) |
| `bench:tick`, 6 alternating runs, median of the summed µs/tick | 671.5 | 674.3 (+0.4%, noise) |

The engine-card hash is the check that matters most here, since the card is the main reader that changed. It's FNV
over `engineView`'s status and blocker, `trainsForReport` and each situation-tip detector's look, every second. Like
the trajectory hash, it comes from a scratch test that isn't committed.

## After the merge with main

On main `2f8f7eb1` against C2 merged with it (`00417da6`):

| Gate | main | C2 + main |
|---|---|---|
| Trajectory hash per seed, 200 seeds × 1800 s, plain and signals, off and on | 400 lines each | same (no diff) |
| Jams, 24 maps × 3 seeds, off and on | — | identical JSON apart from timings (`p98`, `maxMs`) |
| `npm test` (routing cases in both modes) | — | 498 files, 8737 passed, 121 skipped |

Typecheck and lint are clean. Two hand-built `World` stubs in tests gained a `traffic` field. No assertion changed.
