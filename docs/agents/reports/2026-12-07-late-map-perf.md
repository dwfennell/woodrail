# A big late map's costs, ranked (2026-12-07)

The map: a player's own late Game map (`docs/agents/reports/2026-12-06-warehouse-lines-here.txt`): 46 lines, 18 trains,
696 pieces, 61 yards, a City, 29 plots of land around. In the perf harness as `warehouse` (`tools/perf/maps/warehouse.txt`,
`npm run perf -- --maps warehouse`). Compared with the `fresh` map (a new Game map).

How: `node tools/perf/run.mjs --maps warehouse,fresh --profile` on main's build (`cf26322`, unminified for
names), the harness's phone page (390×844, DPR 2, CPU 4×), SwiftShader, this container's 4 cores. Triangles in view by
owner: `node tools/perf/view-triangles.mjs <root> tools/perf/maps/warehouse.txt --dists 3000,9000` (new: what's inside
the camera's frustum, as three culls it). CPU profiles read with `tools/perf/profile-top.mjs`.

**Harness fix first.** On a reload the title shows every mode's card, and `run.mjs` pressed the first primary button:
Sandbox's *New map*. So every full run (not `--quick`) had measured a loaded Game map, after its reload, as a new
9-piece Sandbox map (the first run of this map said 9 pieces, 0 trains). Fixed: it presses its own mode's button.
`perf:check` (`--quick`, no reload) wasn't affected.

## Ranking (what a player feels, biggest first)

| # | Cost | Late map (warehouse) | Fresh map | Where it goes |
|---|---|---|---|---|
| 1 | **A frame while playing** | 526 draw calls, **2.85 M triangles** a frame (shadow pass in); the frame's own JS p50 **156 ms**, p95 225 (4×); a frame every 1.1 s in SwiftShader | 297 draw calls, 1.16 M; frame JS 24 ms (pan) | Drawing: ~2.2 M triangles in view at normal zoom (below). JS: the sim tick (#2) and three's render calls (7.6 s of 20.7 s in the pan) |
| 2 | **Sim tick, 18 trains** | 43% of the frame's JS in the pan (8.9 s of 20.7 s at 4×); at 3× script 35% of the main thread | — | `Sections.line` (4.5 s, 1.7 s self: every line's trains, topology, loops, foreign trains, worked out afresh every tick), `capFor`/`capIn`/`workingFor` (6.2 s), `zoneOf` (1.4 s: each foreign running train's zone, again for every line sharing its network) |
| 3 | **Load** | ready **56 s** (first visit), **61 s** (reload); first visit's work after ready 200 s (land around, tray pictures) | 23 s, 16 s | Reload: `Game` 23.4 s, of it **track carving 13.6 s on the main thread** (the map's 15 kinds of join piece, carved at every load and never kept), the yards' static meshes 6.4 s (`weld` 4.8 s), the land 5.9 s |
| 4 | **Paused** | main thread **36%**, script 29%, no frame drawn | 0 frames, ~0% | `DepotView.update` placed every pile, load and crane every tick (`placeAll`: 1.4 s in 10 s), because a crane caught mid-work counts as moving |
| 5 | **Land around** | ~135 s at 4× (3da8ab5d, `around.mjs`), still working in the idle stretch (`prepareAround` 0.5 s in 20 s) | — | Not looked into further here: sliced, it doesn't stall a frame |
| 6 | **Opening a card** | research board 1.2 s to paint; ☰ 0.4 s | 0.12 s; 0.04 s | The late map's frames (a paint waits for the next frame: ~1 s in SwiftShader) more than the taps (2.6 ms, 18 ms) |
| 7 | **Tray drag** | pointer move p95 **1.1 ms** (4×) | p50 6.7, p95 **21 ms** | Fresh: layout forced in a move (`isOverTray` reads the tray's rect after the refusal toast wrote the DOM: 28 + 12 of 163 ms). The 61 ms budget is the Sandbox map at `--quick`. A few ms on a phone: not a top cost |
| 8 | **Entry bundle** | entry 1.70 MB minified, first download 2.9 MB (909 KB gzipped) | same | three (576 KB of the entry unminified), main.ts 197, hud 143, interaction 124, depot-view 106. Cards that could load later (line sheet, goals panel, depot and engine cards, situation tips, research text): ~160 KB unminified, ~5% of the entry |
| 9 | Autosave | 19 ms every 5 s (4.8 ms a second) | 4 ms | — |

### Triangles in view, by owner (the warehouse map, main)

What's inside the camera's frustum (instances counted; a `BatchedMesh` counted whole: three culls its instances one by
one, so its share is less).

| Owner | opening view (1 m) | 3 m | 9 m |
|---|---|---|---|
| all | **2,169k** | 2,765k | 4,168k |
| props (`BatchedMesh`, counted whole) | 537k | 537k | 537k |
| **yards' goods** (`depotView` instanced, 95 meshes, **never culled**) | **315k** | 315k | 315k |
| towns, stations, fields (`landscapeView` merged) | 204k | 218k | 271k |
| yards' static meshes | 173k | 233k | 272k |
| track pieces | 163k | 398k | 472k |
| hill blocks on the land | 150k | 159k | 266k |
| trees | 120k | 292k | 789k |
| felt | 109k | 110k | 177k |
| **track pegs and end boards** (3 instanced meshes, **never culled**) | **103k** | 103k | 103k |

The goods and the pegs are each one instanced mesh for the whole map (`frustumCulled = false`, or a bounding sphere the
size of the map), so the frame draws all of them however little of the map is in view, and they cast shadows, so the
shadow pass draws them again. On this map that's ~2,000 units of goods in 61 yards (up to 1,128 triangles each) and
~1,000 pegs.

## Fixes (top costs a player feels)

1. **The yards' goods culled to the view** (#1): drawn only where in view, or in the sun's shadow camera when its shadow
   map is drawn that frame.
2. **Join pieces carved in workers and kept** (#3).
3. **Nothing placed while paused** (#4).

Not fixed here, and why: the sim tick (#2) is the routing's own per-line work, where a change needs the routing cases
and invariants behind it (`docs/agents/routing-cases.md`): a branch of its own. Pegs (#1, 103k): the same culling would
do, but the pegs are placed in part (`placePegs(ids)`), so it needs its own care. Trees far off (789k at 9 m): their
low-detail shapes use other materials (a look change), so a far version needs its own shapes.

### The sim tick, headless (`TICK_FILE=tools/perf/maps/warehouse.txt npm run bench:tick`)

**1,774 µs a tick** on this map (18 trains), against 15–170 µs on the bug maps and 707 µs on the biggest of them
(`dandelion-red-signal`, 9 trains): it grows faster than the trains. At 120 ticks a second that's ~21% of a core of
this machine at 1× and ~64% at 3×, unthrottled; on a phone a few times that. (The harness's 4× page shows less of it
only because SwiftShader's 1 s frames hold the game's clock back.) Where (`node --cpu-prof`, 30 s of game time):
`Sections.line` 3.8 s of the 7.4 s (52%): its own 1.1 s, of which most is the loop over the foreign trains calling
`zoneOf` (1.1 s more), for every managed line, every tick, though lines sharing a network share its topology; and the
network's regions gathered again per line. Lead for the routing branch: `zoneOf(t, topo)` is a function of the train's
bogies' pieces, its front cursor and drive sign, the topology and the layout, so a cache keyed on those (and the
layout's revision and switches) gives the same zones; a turntable deck's turning (`Layout.setDeckTurning`) bumps no
version yet, so it needs one first.

## After (`claude/late-map-perf` against main, the same machine, an hour apart)

`run.mjs --maps warehouse,fresh --profile`, unminified builds of main (`cf26322`) and the branch, 4× CPU, DPR 2.

| warehouse | main | branch | |
|---|---|---|---|
| a full frame (shadow pass in): triangles | 2,812k | **2,199k** | −22% |
| a full frame: draw calls | 504 | **427** | −15% |
| playing (idle stretch): triangles a frame | 2,848k | **2,232k** | −22% |
| panning: triangles a frame (p50) | 2,832k | **2,152k** | −24% |
| panning: draw calls (p50) | 515 | **413** | −20% |
| paused: main thread | 36.2% | **19.6%** | script 28.6 → 13.5% |
| load, first visit: ready | 56.1 s | **41.5 s** | −26% |
| load, reload: ready | 60.9 s | **50.8 s** | −17%; `Game` 23.4 → 10.5 s, no carving left in it |
| the frame's own JS (idle p50, pan p50) | 156, 169 ms | 175, 174 ms | noise: the sim's share moved (1.7 → 2.1 s in the idle stretch); `cullUnits` 39 ms in the whole pan (0.3 ms a frame) |
| tray drag pointer move p95 | 1.1 ms | 0.6 ms | |

The fresh map (no yards, no joins): the same triangles and draw calls (1,160k, 297), ready 23.3 → 21.8 s (noise).

Pictures (`node tools/shots/geometry-diff.mjs --before <main> --after <branch> --map warehouse`: paused from the start,
trains hidden, 390×844 at DPR 2), in this folder as `2026-12-07-late-map-perf-<view>-{before,after}.webp`, and
`2026-12-07-late-map-perf-geometry-diff.json`:

| view | triangles, main → branch | pixels differing by > 24 of 255 | > 8 |
|---|---|---|---|
| town close (0.45 m) | 2,434k → 1,796k | 0% | 0% |
| town normal (1.2 m) | 2,855k → 2,157k | 0% | 0.16% |
| town low | 3,182k → 2,706k | 0% | 0% |
| industry close | 1,906k → 1,258k | 0% | 0% |
| industry normal | 2,120k → 1,476k | 0% | 0.10% |
| wide (3.5 m) | 4,036k → 3,779k | 0.10% | 0.31% |
| far (9 m) | 5,891k → 5,890k | 0.06% | 0.09% |

What differs, looked at: in *wide*, a wagon load stood further along its track (the trains are hidden, their loads
aren't, and where a train stands after a load varies) and a river barge moved; elsewhere single pixels of edges. Two
runs of one build differ as much (perf.md's audit: 0.29% wide, 0.07% far). Nothing pops: the goods are drawn where they
can be seen, as they were.

## Budgets for the warehouse map

`perf:check` runs it now (`budgets.json`'s run), and `perf:memory` has a `warehouse` tier (the phone page on it). Three
runs of the branch each; each max is the highest of the three with its kind's headroom (perf.md):

| measure | runs | max |
|---|---|---|
| paused frames, main thread | 0, 0, 0; 7.9, 8.7, 8.2% | 2; 11% |
| a full frame: draw calls, triangles | 415/425/415; 2,163k/2,159k/2,163k | 447; 2,280k |
| ready (first visit, 2× CPU, DPR 1) | 40.4, 35.2, 33.2 s | 50.6 s |
| tray drag pointer move p95 | 33.7, 20.5, 27.4 ms | 43 ms |
| memory (phone): GPU, of it geometry | 225.3–226.1 MB, 97.1–97.9 MB | 240, 104 MB |
| memory (phone): JS heap, ArrayBuffers | 66.3–66.4 MB, 252.9–254.7 MB | 71, 270 MB |
| memory (phone): geometries, WebGL buffers | 936–938, 4,531–4,539 | 985, 4,766 |

## Checks

- `npm test`: 473 files, 8,540 tests passed (119 skipped). `npm run typecheck`, `npm run lint`: clean.
- `perf:memory` (in `perf:check`): within budget, every tier, the warehouse one too.
- `perf:check`, the branch: 5 over, all shared with main run on the same machine just after (main: the same 5, and the
  warehouse map's frame budgets: 499 draw calls, 2,788k triangles, which this branch's fixes are what bring under):
  - `sandbox`/`features` `idle` and `fast` `mainThreadPct` (106–118% against 3–6): this container's SwiftShader,
    as perf.md says (idle ~110% in a cloud container); main: 105–118%.
  - `bundle.entryJsKB` 1,778 against 1,681 (+5% margin): main is at 1,776 already (the entry's growth since the
    budget was set, not this branch: +2 KB here, the culling).
- `npm run e2e:affected -- --run` (against `origin/main`): 19 of 19 suites passed.
