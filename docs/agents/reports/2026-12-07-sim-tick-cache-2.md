# Sim tick: depotCap, needsService, turns/loopsOn and findCar kept by their inputs (2026-12-07)

Follows `2026-12-07-sim-tick-cache.md` (branch `claude/sim-tick-cache`, merged as 00e0f6a9). After `Sections.line` was
kept, the warehouse map's tick (`tools/perf/maps/warehouse.txt`: 46 lines, 18 trains) still spent, by a `bench:tick`
profile on main (9.5 s of ticks):

| | ms (inclusive) | share of the tick |
|---|---|---|
| `Economy.depotCap` | 1637 | 17.2% |
| `Economy.needsService` (under it, mostly) | 1215 | 12.8% |
| `Sections.turns` | 754 | 7.9% |
| `Sections.loopsOn` | 388 | 4.1% |
| the Sections host's `live` (self) | 459 | 4.8% |

`line()` runs about 17 times a tick (52 asks of `turns`/`loopsOn`), and `live` about 157 times a tick; each `live` was
a scan of every train and every car (`Sim.findCar` was a linear search over all trains' cars).

Branch `claude/sim-tick-cache-2` keeps:

| Kept | By | Forgotten when |
|---|---|---|
| `needsService(depot, car)` | depot and car, within one `depotCap(train)` call (`serviceNeeds`) | the call ends, or it changes state (`endVisit`, `letCraneGo`); a stand-alone `depotUnder` opens and closes its own scope |
| `picksAt(route, depot, kind)` | route, depot, cargo kind, within the same call (`picksKept`) | as above, or the route differs |
| the engines of each line (`lineEngines`) | `lineIdOf` and `routes` (each a `CountedMap`, whose `changes` count is bumped on every set/delete/clear) | either map changes; the kept list is still filtered by `findCar` and `!derailed` at each ask |
| `host.live(line)` inside one `line()` call (`liveNow`) | the line, for that call | the call ends |
| `loopsOn(line)` inside one `line()` call (`loopsNow`) | the line, topology and `shared`, for that call; each ask still sets `loopCount.n` (which `passingLoops` reads) as `loopsOn` would | the call ends |
| where a car is (`Sim.findCar`) | the car id → `{ train, index }` (`carAt`), checked at each ask: `train.cars[index].id === car` and the train is still `byId`'s | the check fails (then searched again, and kept or dropped) |

Switches and verify: `ECONOMY_MEMO` (`src/economy/economy.ts`), `SIM_MEMO` (`src/sim/sim.ts`) and `SECTIONS_MEMO`
(`src/economy/sections.ts`, new hit counters `loops` and `live`). `on: false` runs the old code; `verify: true` works
every kept answer out afresh as well and throws on a difference.

## Not kept, and why

- **`needsService` across ticks.** It reads the depot's `accepts`, `owes`, `reserved` and `shopKeeps` closures, the
  town's wants, the depot's piles, the car's cargo, the routes and the riders: there's no version that covers all of
  them, and a stale answer changes who loads what. Within one `depotCap` call none of them changes until the call
  itself does something (which forgets): that alone halves it (1215 → about 610 ms, 12.8% → 6.4% of the bench tick;
  pan profile 4.5–5.6% → 2.9–3.0% of JS).
- **`turns`' prefix scan** (each line's `turns` walks the lines before it, O(L²)). The answer depends on the order of
  the asks through the `loopCount.n` side effect; caching it across asks would need that order proven unchanged.
  What's left of it after `liveNow`/`loopsNow`: 754 → 509 ms in the bench tick (7.9% → 5.3%), pan 2.1–2.5% → 1.3% of
  JS. Not worth the risk for the remaining ~4%.
- **`live`/`loops` across `line()` calls in a tick.** What they read (`routes`, `lineIdOf`, the trains, derailments)
  can change between `line()` calls in a tick; keeping them per call is provably the same, per tick isn't proven, and the gain left (about 1% of the tick) doesn't pay for it.

## Guard

`src/economy/sections-memo.test.ts` (in `npm test`) now also covers the economy and sim memos: fuzz seeds give the
same trajectory with everything kept as with nothing kept, and on the reference maps (own-12-big, wren, and the
warehouse map, 30 s of it; `MEMO_WAREHOUSE_SECONDS` to change) every kept answer is also worked out afresh (a
difference throws) and every cache must hit. One run's hits: service 1,139,851; picks 606,047; lines 3,163,100;
car 21,086,844; plus `SECTIONS_MEMO`'s loops and live.

## Numbers

One machine, main (00e0f6a9) against the branch, alternating runs.

`bench:tick`, every map, 60 s each, three alternating rounds (µs a tick; mean of the three):

| map | trains | main | branch |
|---|---|---|---|
| warehouse.txt | 18 | 1171 / 1403 / 1413 (1329) | 1012 / 1175 / 1166 (1118) |
| dandelion-red-signal.txt | 9 | 634 / 569 / 544 (583) | 479 / 468 / 403 (450) |
| signal-added-still-stuck.txt | 5 | 117 / 123 / 126 (122) | 116 / 107 / 97 (107) |
| signal-green-held.txt | 5 | 113 / 113 / 143 (123) | 115 / 135 / 90 (113) |
| issue-32-signal-added.txt | 5 | 112 / 123 / 127 (121) | 105 / 128 / 158 (130) |
| issue-31-green-ahead.txt | 5 | 95 / 105 / 98 (99) | 122 / 126 / 120 (123) |
| signals-mill-wait.txt | 4 | 70 / 87 / 115 (91) | 73 / 84 / 97 (84) |
| route-stuck.txt | 4 | 61 / 43 / 58 (54) | 40 / 49 / 82 (57) |
| far-train.txt | 4 | 43 / 50 / 43 (45) | 51 / 52 / 35 (46) |
| goals-long-ran-through-stop.txt | 1 | 21 / 25 / 25 (23) | 23 / 21 / 16 (20) |
| hand-made-shuttle.txt | 1 | 10 / 12 / 11 (11) | 11 / 12 / 8 (10) |

Warehouse about 16% less, dandelion-red-signal about 23% less; the small maps within this host's noise (about ±15%).
issue-31 read slower in the all-maps run; alone, 240 s, four alternating rounds, it's faster:
main 139 / 126 / 136 / 126, branch 117 / 113 / 121 / 119.

Warehouse alone during the work, three alternating rounds each: after `findCar`, main 1240 / 1175 / 1237 against
1017 / 1030 / 944 (about 17% less); with everything, 1214 / 1226 / 1305 against 975 / 1097 / 1037.

`bench:tick` profile, warehouse (inclusive ms; the tick's total about 9.5 s both):

| | main | branch |
|---|---|---|
| `depotCap` | 1637 (17.2%) | 1110 (11.6%) |
| `needsService` | 1215 (12.8%) | 608 (6.4%) |
| `turns` | 754 (7.9%) | 509 (5.3%) |
| `loopsOn` (+ `loopsNow` on the branch) | 388 (4.1%) | 411 |
| `live` (self) / + `lineEngines` + `liveNow` | 459 | about 480 in all, of more asks served from the call's memo |
| `findCar` (self) | (inside `live`, a full scan) | 37 |

Perf harness, warehouse (4× throttle, unminified builds, `--profile`), two alternating rounds; shares of the page's JS
with `(program)` (SwiftShader's GPU work) left out:

| | main (1 / 2) | branch (1 / 2) |
|---|---|---|
| pan: JS ms | 23024 / 23814 | 21976 / 21435 |
| pan: sim tick | 7323 (31.8%) / 7588 (31.9%) | 6495 (29.6%) / 6095 (28.4%) |
| pan: `capFor` | 4861 / 4963 | 3988 / 3744 |
| pan: `depotCap` | 1635 (7.1%) / 1668 (7.0%) | 1133 (5.2%) / 1025 (4.8%) |
| pan: `needsService` | 1034 (4.5%) / 1341 (5.6%) | 668 (3.0%) / 626 (2.9%) |
| pan: `turns` | 484 (2.1%) / 588 (2.5%) | 296 (1.3%) / 288 (1.3%) |
| pan: `loopsOn` | 433 (1.9%) / 463 (1.9%) | 237 (1.1%) / 219 (1.0%) |
| pan: `findCar` | 292 / 373 | 95 / 71 |
| 3×: sim tick (10 s) | 610 (16.0%) / 617 (16.3%) | 735 (17.5%) / 583 (14.1%) |
| 3×: sim ms (last frame) | 82.6 / 91.7 | 42.3 / 89.7 |
| idle: sim ms (last frame) | 55.5 / 83.3 | 33.2 / 35.0 |
| heap (MB) | 66.8 / 66.0 | 67.2 / 67.3 |

This host drew about one frame a second in the harness (SwiftShader under load), so the 3× stretch has 9 frames and
its "sim ms (last frame)" is one frame's catch-up (up to 24 ticks at 3×): it swings with how many ticks that frame
ran, not only with what a tick costs. The steadier figure is a tick's cost × ticks a frame: at 3× and 30 fps a frame
runs 12 ticks, so warehouse's sim is about 16.0 ms a frame on main against 13.4 ms on the branch on this machine
unthrottled (bench means 1329 / 1118 µs × 12), under the 16 ms `SIM_BUDGET_MS` where main is at it. The pan stretch
(about 120 s) gives the sim tick 7.3–7.6 s against 6.1–6.5 s. Heap: about 1 MB more (1.5%: the per-call maps, the line index and
`carAt`); `perf:memory` not run. Draw calls unchanged.

## Same behaviour as main

- `npm run jams`: all 24 maps the same jams and stops as main (`diff` empty; sprocket-farm 1180 against its baseline
  1193, as on main).
- `npm run fuzz:long -- --seeds 40 --seconds 600`: identical to main, line for line (the same 9 heldFree breaks:
  seeds 7, 7 sig, 19, 22, 22 sig, 34, 34 sig, 38, 38 sig; seed 39's stall).
- `npm test`: 8538 passed, 123 skipped (474 files). `npm run typecheck`, `npm run lint`: clean.
- `npm run e2e:affected -- --run` (32 suites): all pass but one check, touch `routes: each train's card shows its own
  line` (`["Blue line","Blue line"]`), which fails the same way on main (run there with `E2E_ONLY=routes npm run
  e2e:touch`); a first run's `routes` timeout waiting for the Plan button didn't repeat.
