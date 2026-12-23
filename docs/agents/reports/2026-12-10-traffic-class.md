# C1: `Traffic`, one place that wires the routing stack

Review item C1 (`2026-12-10-code-and-test-review.md`). It's a pure refactor on main `9c8698b`, and no train runs any differently.

## What changed

- **`src/routing/traffic.ts` (new).** `Traffic` owns Sections, Router, Stalls and the Dispatcher, and the six `Sim`
  hooks (`speedCap`, `waitsAt`, `standsWithin`, `turnsNose`, `pathLocks`, `signalOwner`). It also owns `steerHint`,
  `useDispatcher(on)` and `tick()` (router, dispatcher, stalls, in that order). What differs between the game and the
  harness comes through a `TrafficHost`:
  - `goal`, `owner`, `lineOf`, `routed`, `route` and `busy`;
  - the Sections host bits;
  - `fullAt?` and `extraCap?(train)`;
  - `dispatcherExtras?`.
- **`Economy`** gives it a host. Its old `capFor` is now `extraCap` (held cars, depot and kit-stop caps). The
  dispatcher's `route` (which leaves out stops on another railway) is now `dispatchRoute`. `overruled` and
  `pointsWaitBy` come through `dispatcherExtras`. `sections`, `router`, `stalls` and `dispatcher` are getters on
  `traffic`.
- **`HarnessRun`** gives it a host. `step()` calls `traffic.tick()`, and router timing is kept (`traffic.timeRouter`).
- **`BLOCK_RULE` is gone.** The module global, which two worlds in one process shared, is now a `blockRule` parameter:
  - `buildTrain`, `withDetours` and `judgeStretch` (`stretch.ts`) take it, and the detour cache key includes it;
  - the Dispatcher passes `true`;
  - the shadow (`dispatch-stretch-shadow.ts`) asks its world (`blockRule?()`);
  - `jams.test.ts` and `dispatch-report.test.ts` pass whether a dispatcher exists, which is when the global was on.
- **`dev-checks.ts`** uses `economy.traffic.steerHint`, which removes the third copy of the granted hook.

## Drift kept on purpose

These differences come through the host, so they're named, not copied:
- the game's speed cap adds the depot, kit-stop and held caps (`extraCap`), and the harness has none;
- the game's dispatcher route drops other railways' stops;
- `overruled` and `pointsWaitBy` are game-only.

## Proof that behaviour is identical (main `9c8698b` against `665e6fb`)

| Gate | main | C1 |
|---|---|---|
| Trajectory hash per seed, 200 seeds × 1800 s, plain and signals: dispatcher off | 400 lines | same 400 lines (no diff) |
| Same, dispatcher on | 400 lines, 58 runs with breaks | same 400 lines (no diff) |
| Jams, 24 maps × 3 seeds, dispatcher off (timings stripped) | 7835 stops | identical JSON |
| Jams, dispatcher on | 8847 stops | identical JSON |
| Fuzz, 200 seeds, dispatcher off | 0 broke, 21 stalled | same, every per-seed list the same |
| Fuzz, dispatcher on | 58 broke, 35 stalled | same, every per-seed list the same |
| fz40 (40 × 600 s), off and on | — | off 0 broke / 1 stalled; on 12 / 3 |
| Balance sweep, 201 seeds | 34 missed a band | every seed line the same (sorted) |
| `bench:tick`, 6 alternating runs, median of the summed µs/tick | 688.7 | 697.1 (+1.2%, noise) |
| `npm test` (routing cases in both modes, `cases-*` and `cases-on-*`) | pass | pass |

The trajectory hash is FNV over every train's place and speed each second (`report.trajectory`), from a scratch test
that isn't committed. The main column for fuzz comes from step 6's final run, which behaves the same as `9c8698b`
(T4b only split a test file). Typecheck and lint are clean.
