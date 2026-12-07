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

Numbers before and after: see *After* below.
