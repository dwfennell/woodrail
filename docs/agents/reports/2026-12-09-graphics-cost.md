# The graphics cost of a big map: per view, what's drawn, and cuts (2026-12-09)

Branch `claude/graphics-cost` from main `4a16220` (after `2026-12-08-running-cpu.md`). The map:
`tools/perf/maps/warehouse.txt` (a player's late Game map: 46 lines, 18 trains, 696 pieces, 61 yards). With the sim
tick mostly done, the frame itself: what each view draws, in which pass, and what the renderer's JS spends on it.

## How it was measured

New tool: `node tools/perf/view-cost.mjs --root <build>` (in `docs/agents/perf.md`). The phone page (390×844, DPR 2, the
drawing ratio held at 2), unminified builds of main and the branch. Views: **close** (450 mm over the biggest town),
**normal** (1.2 m over it), **wide** (3.5 m over the track's middle), **far** (9 m), paused; **running** (the view
the map opens with, the game at 1×, trains in sight) and **running-far** (the same at 95% of the farthest zoom).

- One full frame (its shadow pass drawn) counted draw by draw: three's `renderBufferDirect` and `info.update` wrapped
  for that frame: triangles, draw calls and programs in the **shadow pass** and the **main pass**, blended draws
  (overdraw-prone), each split by owner (the game's views) and by material.
- The renderer's own JS per drawn frame at 4× CPU (a CPU profile: everything under the frame's `post.render`), split
  into the main pass (`renderScene`), the shadow pass, list building (`projectObject`), matrices (`updateMatrixWorld`)
  and program/uniform setup (`setProgram`), and the top 20 functions by self time. Static views draw 4–6 full frames
  (each with its shadow pass, as a change would); the running views whatever the game draws in 15 s.

**GPU time can't be measured here**: SwiftShader draws on the CPU, in the GPU process. Triangles, draw calls, programs
and blended draws stand in for it. JS timings move a lot between hours on this machine (main measured twice, an hour
apart, after a container restart: 43 and 72 ms a frame at the normal view), so they're only compared back to back.
Counts are exact and the same from run to run (a few calls either way as tiles cull).

## Before: what each view costs (main)

| view | main pass: triangles / calls / programs | shadow pass: triangles / calls | renderer JS a frame (4×) |
|---|---|---|---|
| close | 1,113k / 177 / 29 | 762k / 145 | 40.4 ms |
| normal | 1,318k / 221 / 29 | 944k / 199 | 43.0 |
| wide | 2,108k / 408 / 32 | 2,110k / 661 | 48.7 |
| far | 3,366k / 1,026 / 34 | 3,253k / 1,117 | 66.5 |
| running | 1,161k / 173 / 29 | 705k / 131 | 33.4 (shadow 4.1: the movers-only passes) |
| running-far | 4,124k / 1,523 / 34 | 3,339k / 1,114 | 72.6 |

Blended draws are few and small everywhere (11–15 calls, 16–19k triangles: the waiting dolls' rings, signs): not an
overdraw problem. 70 programs linked; 29–34 used in a frame.

Where the triangles were (main pass / shadow pass, thousands):

| owner | close | normal | wide | far |
|---|---|---|---|---|
| trees (`landscapeView.treeGroup`, instanced) | 88 / 60 | 100 / 86 | 295 / 362 | **785 / 684** |
| track pieces (instanced, a mesh per kind a tile) | 160 / 47 | 220 / 56 | 339 / 135 | 462 / 294 (341 calls / 361) |
| **pegs** (one instanced mesh, never culled) | **96 / 96** | **96 / 96** | **96 / 96** | 96 / 96 |
| yards' static meshes (`depotView` Mesh) | 151 / 180 | 235 / 242 | 244 / 268 | 265 / 299 |
| yards' goods and wagon loads (`depotView` Inst) | 49 / 49 | 52 / 52 | 233 / 235 | 369 / 370 |
| props (`BatchedMesh`) | 27 / 135 | 69 / 171 | 186 / 318 | 314 / 477 |
| towns, stations (`landscapeView` Mesh, Inst) | 358 / 34 | 359 / 39 | 430 / 93 | 538 / 276 |
| felt | 106 / – | 106 / – | 106 / – | 122 / – |
| trains' shadow stand-ins (shadow only, every model) | – / 79 | – / 110 | – / 437 | – / 557 |

Renderer JS, top 20 by self time, ms a frame (main against the branch, the first pair of runs):

| # | running: main | running: branch | far: main | far: branch |
|---|---|---|---|---|
| 1 | 7.2 updateMatrixWorld | 4.3 updateMatrixWorld | 6.7 updateMatrixWorld | 4.9 bindVertexArray |
| 2 | 3.1 projectObject | 2.3 projectObject | 4.2 bindVertexArray | 4.4 updateMatrixWorld |
| 3 | 1.9 intersectsObject | 1.8 intersectsObject | 4.1 projectObject | 4.2 projectObject |
| 4 | 1.4 bindVertexArray | 1.5 bindVertexArray | 4.1 renderObject | 3.3 renderObject |
| 5 | 1.3 multiplyMatrices | 0.9 renderObject | 4.0 getBindingState | 3.2 getBindingState |
| 6 | 1.2 push | 0.9 getProgram | 3.2 intersectsObject | 3.0 needsUpdate |
| 7 | 1.1 getBindingState | 0.9 renderBufferDirect | 3.1 needsUpdate | 2.4 renderBufferDirect |
| 8 | 1.0 renderObject | 0.8 getBindingState | 2.8 setProgram | 2.2 intersectsObject |
| 9 | 0.9 setProgram | 0.8 multiplyMatrices | 2.8 multiplyMatrices | 2.1 multiplyMatrices |
| 10 | 0.7 getProgram | 0.7 setProgram | 2.5 push | 2.0 setProgram |
| 11 | 0.7 renderBufferDirect | 0.6 getParameters | 2.4 renderBufferDirect | 1.8 getParameters |
| 12 | 0.6 needsUpdate | 0.5 needsUpdate | 1.7 upload | 1.5 setValueM4 |
| 13 | 0.5 getParameters | 0.5 getBoundingSphereAt | 1.6 getParameters | 1.4 getProgram |
| 14 | 0.5 applyMatrix4 | 0.3 renderObjects | 1.1 uniformMatrix4fv | 0.9 getBoundingSphereAt |
| 15 | 0.5 update | 0.3 bindTexture | 1.0 getDepthMaterial | 0.9 clear |
| 16 | 0.4 refreshUniformsCommon | 0.3 getProgramCacheKey | 1.0 createVertexArrayObject | 0.9 uniformMatrix4fv |
| 17 | 0.4 bindFramebuffer | 0.3 setValueV3f | 1.0 getProgram | 0.9 refreshUniformsCommon |
| 18 | 0.4 sort | 0.3 renderBufferDirect (wrapper) | 1.0 applyMatrix4 | 0.8 painterSortStable |
| 19 | 0.3 arraysEqual | 0.3 refreshUniformsCommon | 0.9 painterSortStable | 0.7 setup |
| 20 | 0.3 onBeforeRender | 0.3 intersectsFrustum | 0.9 arraysEqual | 0.7 arraysEqual |

What that says: the renderer's JS is per object and per draw call, not per triangle. Three's matrix update walks all
~5,370 objects in the scene every drawn frame, hidden or not (trains 1,946, land 1,534 of which ~830 culled, track
1,143, yards 581 of which ~450 culled): the biggest single function in every view. Then building the lists and
frustum tests (`projectObject`, `intersectsObject`), and per draw: vertex arrays, programs, uniforms. Zoomed out, the
draw calls (1,000+ a pass, a third of them track) are what it costs.

## What changed

| Change | What it saves | Picture |
|---|---|---|
| **Trees far off in coarser shapes** (`f6b094c`). A far tile's trees (beyond 3 m, already one set a tile) swap their instanced meshes' geometry for the same lathe profiles and spheres in 8 steps for 14 (bases 8 for 12, apples, bushes, rocks coarser), the same materials, instances and colours, beyond `TREE_COARSE_REACH` (6.5 m: a millimetre under half a pixel on a phone; a ball crown in 8 steps strays from round by under 1.5 mm, under a pixel there). In the shadow pass too | far: trees 785k → 455k main, 684k → 383k shadow | far only (below) |
| **Hidden land tiles keep their matrices** (`f6b094c`). `cullTiles(…, still)`: a land tile hidden by the cull skips three's per-frame matrix update after one more, till it's shown | `updateMatrixWorld` ~25–40% less in each view (7.2 → 4.3 ms running, first pair) | none (only hidden things) |
| **Pegs a mesh a tile** (`a261126`). One instanced mesh held all ~1,000 pegs (96k triangles), never culled, in every frame and shadow pass; now one per track tile, culled with it | normal: 96k → ~40k a pass; far +8 calls (9 for 1) | none |
| **Goods far off in far versions** (`10a5927`). A kind of goods (and wagon loads) drawn in its far version (`far-detail`'s simplifier, within 0.5 mm, made by the far worker once wanted) while every unit of it in view is under 0.5 px a millimetre | far: 369k → 316k (only some kinds simplify: Sandbox's plain primitives, seams apart, don't) | far only, under a quarter pixel |
| **Trains' shadow stand-ins simplified** (`10a5927`). A Blender car's stand-in (the whole car merged, drawn in every shadow pass a train moves in sight) simplified within 0.25 mm by the far worker when it's made (the shadow map's texels: 0.6 mm at the closest view, edges blurred over 2.5) | shadow, every train model: close 79k → 33k, normal 110k → 44k, far 557k → 226k, running 30k → 14k (about 40% left) | none (below) |

Render-on-change: nothing here asks for frames or adds per-frame work. A tree tile switches shapes, and a kind of goods
its version, on frames already drawn (inside the cull, and `cullUnits`, whose key now also holds the pixel scale and
how many far versions have landed); a far version landing doesn't ask for a frame (drawn near until the next frame).
The trains' stand-in index lands without a frame: the shadow is the same within a quarter millimetre.

Memory: a coarse tree shape a kind (a few kB), a far index per goods part once wanted (sharing the vertices), the
trains' new indices (the old ones' GPU buffers stay until the geometry is freed: ~45 kB a car model). `perf:memory`:
within budget, warehouse GPU 244.8 MB (budget measured 246.1), WebGL buffers 4,571 (4,539), ArrayBuffers 255.3 MB
(254.7). Not marked `gpuOnly`: nothing new holds vertex arrays (the coarse tree shapes are shared, like the full ones).

## After: per view (main → branch)

One full frame, triangles / draw calls (counts are exact):

| view | main pass | shadow pass |
|---|---|---|
| close | 1,113k / 177 → **1,046k** / 179 | 762k / 145 → **658k** / 150 |
| normal | 1,318k / 221 → **1,256k** / 224 | 944k / 199 → **838k** / 206 |
| wide | 2,108k / 408 → **2,061k** / 418 | 2,110k / 661 → **1,886k** / 755 |
| far | 3,366k / 1,026 → **2,967k** / 1,045 (−12%) | 3,253k / 1,117 → **2,567k** / 1,136 (−21%) |
| running | 1,161k / 173 → **1,099k** / 175 | 705k / 131 → **642k** / 136 |
| running-far | 4,124k / 1,523 → **3,732k** / 1,572 | 3,339k / 1,114 → **2,639k** / 1,125 (−21%) |

Shadow calls at wide move with how many of the trains' and tiles' meshes the shadow box takes in (661–780 across runs
of both builds); programs are the same (29–34).

Renderer JS a drawn frame at 4× (ms; two pairs: the first an hour apart before a container restart, the second back
to back after it, on a slower machine):

| view | pair 1: main → branch | pair 2: main → branch | of it, pair 2: main pass, shadow, lists, matrices |
|---|---|---|---|
| close | 40.4 → 33.6 | 80.1 → 64.4 | 26.5 → 22.8, 26.2 → 21.0, 13.2 → 9.9, 12.8 → 9.4 |
| normal | 43.0 → 30.3 | 71.7 → 61.7 | 22.2 → 21.5, 22.1 → 18.6, 14.3 → 10.5, 11.7 → 10.1 |
| wide | 48.7 → 39.2 | 97.3 → 89.4 | 29.6 → 32.4, 36.7 → 34.3, 16.4 → 11.6, 12.6 → 9.2 |
| far | 66.5 → 57.3 | 103.8 → 102.3 | 43.9 → 38.0, 32.2 → 36.3, 14.1 → 15.2, 10.8 → 9.9 |
| running | 33.4 → 26.5 | 63.6 → 54.8 | 22.6 → 19.1, 13.1 → 11.7, 13.4 → 12.1, 13.1 → 10.3 |
| running-far | 72.6 → 69.1 | 147.2 → 152.6 | 80.1 → 86.4, 21.3 → 18.2, 25.4 → 27.8, 14.7 → 14.0 |

So: close, normal and running about 10–20% less renderer JS (matrices and lists, a smaller shadow pass); zoomed out,
no change in JS beyond the noise: there the cost is the draw calls, which this branch doesn't cut.

## Looks the same

`node tools/shots/geometry-diff.mjs --before perf-out/main --after perf-out/head --map warehouse` (paused from the
start, trains, boats and vehicles hidden, 390×844 at DPR 2), with main against main from the earlier reports for the
noise floor:

| view | triangles (a full frame) | pixels differing > 24 (> 8), max | main → main (noise) |
|---|---|---|---|
| town close | 1,794k → 1,671k | 0% (0%), 5 | 0% (0%), 5 |
| town normal | 2,180k → 2,117k | 0% (0.114%), 23 | 0.002% (0.179%), 104 |
| town low | 2,692k → 2,604k | 0.001% (0.475%), 69 | 0% (0%), 5 |
| industry close | 1,258k → 1,148k | 0% (0%), 5 | 0% (0%), 5 |
| industry normal | 1,476k → 1,387k | 0% (0.081%), 29 | 0% (0%), 5 |
| wide | 3,750k → 3,634k | 0.029% (0.055%), 191 | 0.059% (0.214%), 224 |
| far (9 m) | 5,890k → 5,129k | **0.189% (1.073%)**, 187 | 0.028% (0.061%), 218 |

Close and normal: within the noise (town low's 0.475% over 8 is scattered single pixels, 0.001% over 24). **Far**:
the coarse trees' crowns, edge pixels of each (the diff map shows a ring on trees and nothing else but a barge and a
vehicle placed by the clock, the clusters the earlier reports name). Enlarged twice, before and after:
`2026-12-09-graphics-cost-far-trees-crop.webp` (left main, right the branch): the same trees.

Trains in sight (new `--show-trains`: the trains' views, trains where the save puts them, paused from the start, across
builds; for the trains' shadow stand-ins):

| view | triangles | pixels differing > 24 (> 8), max |
|---|---|---|
| train close (450 mm) | 1,658k → 1,487k | 0% (0.058%), 21 |
| train normal (1.5 m) | 2,516k → 2,247k | 0% (0.024%), 21 |
| train far (12 m) | 7,244k → 6,135k | 0.163% (1.126%), 126 (the far trees) |

And `--trains` (each build's settled picture against a redraw, the sim stepped): 0% over 24, max 5, in both builds at
all three views: nothing that changes misses its frame.

Pictures: `2026-12-09-graphics-cost-{town-close,town-normal,far,train-normal,train-far}-{before,after}.webp`,
`-geometry-diff.json`, `-geometry-diff-trains.json`.

## Not done, and why (the next levers)

- **Draw calls zoomed out** (1,000+ a pass; the JS there). A third are track: a mesh per kind of piece per tile, each
  a few hundred far triangles. Merging a tile's far track into one draw needs a `BatchedMesh` per material (the
  pieces' far versions carry two material groups, which a batch can't), and picking, recolouring, hiding and the
  carving swaps moved onto it: a change of its own.
- **Matrices of things that don't move.** The land's hidden tiles are skipped now; the rest (track pieces, yards, the
  trains' ~1,900 parts) still compose their matrices every drawn frame. Doing that only on a move needs every view's
  moves to say so (`matrixAutoUpdate` off and `updateMatrix()` where they move): a sweep across the views.
- **Cheaper shadow casters for the static meshes** (yards 180–300k, props 135–477k in the shadow pass). Stand-ins
  would have to be made from the arrays before `gpuOnly` frees them, at load: a copy of every tile's arrays slowed
  phones before (`far-detail.ts`, `farBeforeFree`).
- **Props in the shadow pass** draw more than in view (the sun's box is wider than the view): culling casters to what
  can throw a shadow into view would need the box and the view's footprint together.

## Checks

- `npm test`: 475 files passed, 8 skipped (8,545 tests): new tests for the coarse trees (`trees.test.ts`), a still
  tile's matrices and the coarse switch (`tiles.test.ts`), pegs a mesh a tile (`track-view-pegs.test.ts`), goods' far
  versions (`depot-view.test.ts`). `npm run typecheck`, `npm run lint`: clean.
- `npm run perf:memory` (in `perf:check`): within budget, every tier.
- `npm run perf:check`: warehouse frame 2,078k triangles (budget 2,280k), 451 draw calls (447, within its margin).
  Over: `bundle.entryJsKB` 1,786 / `firstJsKB` 2,926 (main 1,783 / 2,924, built on this machine: main's), and
  `mainThreadPct` (sandbox, features: 107–117%: SwiftShader in this container, as every run here). Main and the
  branch on one machine at `perf:check`'s settings: warehouse 2,153k → 2,012k triangles, 414 → 422 calls; fresh the
  same (1,157k; 295 → 300 calls). **Budget tightened**: `warehouse.frame.triangles` 2,280k → 2,195k (`d88b8ec`).
- `e2e:affected` (the CI e2e workflow on the branch, 12 shards). Run 48217745090 (at `10a5927`): unit, lint and 11 of
  12 shards passed; failed `plots-ready` ("the chosen plot is drawn within 10 s of the tap": 16.0 and 11.4 s), the CI
  flake both earlier reports name. Locally, main and the branch alternating: main 7.3 / 6.0 s, the branch 4.9 / 3.2 s,
  all pass.
- **Green: run 48227064644** (at `d88b8ec`, the code as reported; later commits are docs): unit, lint, plan and all
  12 shards passed; `plots-ready` 8.7 s. One suite passed on its retry: `civic` (first try: the park not standing
  after a test train brought its planks, a delivery on the runner's clock; its retry 25/25). Locally `civic` 25/25
  twice on the branch and once on main; nothing in its path is drawn differently here.

## Commits

- `665e6f4` Perf tools: `view-cost.mjs`.
- `f6b094c` Trees far off in coarser shapes; hidden land tiles keep their matrices.
- `a261126` Track pegs: a mesh a tile, culled with it.
- `10a5927` Goods far off in far versions; trains' shadow stand-ins simplified.
- `b85fdb9` `geometry-diff --show-trains`; perf.md: `view-cost.mjs`.
- `4a20a87` Report pictures.
- `d88b8ec` Budgets: warehouse frame triangles 2,280k → 2,195k.
- `a643aa8` This report; then the green run.
