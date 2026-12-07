# Sim tick: Sections' line() kept by its inputs (2026-12-07)

The warehouse map (a player's late Game map: 46 lines, 18 trains; `tools/perf/maps/warehouse.txt`) spent 43% of the
frame's JS on the sim tick while panning, at 4× CPU, most of it in `Sections.line`, worked out afresh per line per
tick. Branch `claude/sim-tick-cache` keeps what `line` works out of the track and the trains' places by what it's
worked out from (`SECTIONS_MEMO` in `src/economy/sections.ts`):

| Kept | By |
|---|---|
| a running train's zone (`zoneOf`) | its pieces, front bogie, drive direction; topology; track, points and decks versions |
| a line's zone | its trains' kept zones (lines of one network share them) |
| the regions a line's network runs through | its lines' `loopCount` regions |
| `oneWayRound`'s pairwise check | the circuits themselves and the dead ends |
| "no lap" (`lapFor`, searched again every tick) | the lines' ways, dead ends, points, decks, each train's front |
| `circuitOf`'s and `network()`'s keys | the same inputs, compared as numbers, not strings built per tick |

`Layout.decksVersion` is new: bumped when a deck starts or stops turning (the ways out of it change).

Not kept: `turns`/`loopsOn`. Each call sets `loopCount.n`, which stalls reads through `passingLoops`, in an order that
matters. The next cost after these: `Economy.depotCap`/`needsService`, about 15% of the warehouse tick, which reads
piles and cargo and needs its own versioning.

Guard: `src/economy/sections-memo.test.ts` (in `npm test`, ~35 s). Fuzz seeds (with and without signals, the ring
fuzz) give the same trajectory as with nothing kept. On own-12-big and wren every kept answer is also worked out afresh
(a difference throws: zone 44k, regions 43k, oneWay 14k, lap 1k, circuit 1.2M checks), and the trajectory is the same.

## Numbers

One machine, main (cf263221) against the branch.

`bench:tick`, warehouse, 60 s, two alternating rounds (µs a tick):

| | round 1 | round 2 |
|---|---|---|
| main | 1372 | 1532 |
| branch | 935 | 1068 |

About 31% less. The bug maps: within noise (dandelion-red-signal 480 / 443 → 408 / 443).

Perf harness, warehouse (4× throttle, unminified build, `--profile`, with the reload-mode fix so its trains run):

| | main | branch |
|---|---|---|
| pan: sim tick (share of JS) | 8871 ms (44.5%) | 6688 ms (39.0%) |
| pan: `Sections.line` | 3927 ms | 1891 ms |
| pan: `capFor` | 4745 ms | 3160 ms |
| 3×: sim tick (share of JS) | 846 ms (42.4%) | 592 ms (30.4%) |
| 3×: sim ms (one frame) | 62.5 | 28.4 |

Heap and the median pan frame's draw calls: unchanged. Fresh: no trains run (sim ms 0.1 both). Sandbox: no lines, so
untouched (3× sim tick 141 ms both). No `simMs` budget moves: the budgeted maps don't gain.

The same results as main: `npm test` (8541 passed); `npm run jams`, all 24 maps the same jams and stops
(sprocket-farm 1180 against its baseline 1193 on main too); `npm run fuzz:long -- --seeds 40 --seconds 600`, the same
9 seeds' heldFree breaks and seed 39's stall, line for line.
