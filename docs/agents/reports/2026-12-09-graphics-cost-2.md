# The graphics cost of a big map, part 2: fewer draws zoomed out, matrices only on a move (2026-12-09)

Branch `claude/graphics-cost-2` from main `df5f6ce` (after `2026-12-09-graphics-cost.md`). The map:
`tools/perf/maps/warehouse.txt` (696 pieces, 18 trains, 61 yards; 19 track tiles, 49 switches and signals). The
earlier report's next levers, in its order: far track merged, matrices only when something moves, cheaper still
shadow casters.

## How it was measured

`node tools/perf/view-cost.mjs --root <build>` as before (the phone page, 390×844 at DPR 2; views close, normal,
wide, far paused; running and running-far), unminified builds of main (`df5f6ce`) and the branch, run back to back
in the same hour. Counts are exact; renderer JS (ms a drawn frame at 4× CPU, a CPU profile of everything under the
frame's `post.render`) swings between hours on this machine (main's far view: 68 ms in one hour, 89 ms in the next),
so only the back-to-back pair is compared. The track view's own operations timed in the page at 4×: a sync (an
edit), a piece hidden and shown (a drag's pick-up and drop), a run of five pulled along (a group drag's pointer
move), every tile going far.

## What changed

| Change | What it saves | Picture |
|---|---|---|
| **A tile's far track merged** (`83b26e1`, `src/render/track-merge.ts`). A tile drawn far (all its plain pieces, together, by the nearest of them) draws its pieces' far versions baked into one mesh: a draw for the wood and one for the grooves, where it drew a mesh a kind of piece. Drawn as an instanced mesh of one, its per-vertex colour bound as `instanceColor` (a plain attribute: no divisor), so with the same shader program and each piece's own tint. Picking, recolouring and carving stay on the tile meshes, hidden while merged (a raycast doesn't ask what's visible). A recolour remakes its tile's merge; a pull-along (`moveInstances`) draws its tiles unmerged till the next sync | far: track 341 + 90 draws (main pass) to 176 | far within noise (below) |
| **A tile's shadow casters merged** (`83b26e1`). Every tile's plain pieces' shadow casters baked into one mesh (positions, and normals as bytes left zero, which the depth pass doesn't read but whose presence keeps it on the instanced casters' depth program): one draw a tile in the shadow pass, where it was one a kind of piece | shadow pass: normal 211 → 161 draws, far 1,134 → 697 (with the next) | depth the same |
| **Switches' levers and semaphores instanced** (`4b4545c`). An instanced mesh a part (lever, pin, base, post, cap, arm, stripe) a track tile, where each switch drew six meshes in each pass (90 + 264 draws at far). The lacquered parts white with their colour per instance (as the buffer stops: their program); their own meshes stay, unseen: what a tap hits and what's posed, their world matrices copied in when one moves (a sync, a swing's step, an aspect, a pull-along) | far: ~350 draws to ~60 | the same (they don't take shadows, as before) |
| **Matrices composed when things move** (`4b4545c`, `src/render/still.ts`). three composes every object's matrix every drawn frame, and the scene's own compose forces every world matrix to be worked out again: ~5,200 objects on this map. The track's, trains' and land's groups aren't forced by the scene (`stillRoot`) and what's in them keeps its matrix (`still`): a car's pose composes its root and wheels where it moves, `poseCrane` its parts, the signals their posts and arms; the land's tiles (already declared still to the cull) as they're culled, and anything new in them the next time. The depot view (cranes, saws, loads) is left as it was | `updateMatrixWorld` 7.9–9.3 → 4.5–4.9 ms a frame in the static views, 7.2 → 6.2 running | none |
| **Merges made on drawn frames, a share at a time** (`83b26e1`, `4b4545c`). Far merges and a changed tile's caster merge are made in `setDetail`, 4 ms a frame; meanwhile a tile draws unmerged (the same picture) and `detailPending` asks for frames till they're done. Merges are kept across syncs while what they hold hashes the same: an edit remakes only the tiles it touches | going far: one 70 ms frame at 4× became ~10 frames of ≤ 5 ms; an edit costs as on main | none |

Render-on-change: nothing new runs every frame. Merges ask for frames only while some are owed (`perf:check`: every
map's `paused.framesDrawn` 0). Matrices: a frame costs less for each still object, and nothing that moves lost its
frame (`geometry-diff --trains`: each build's settled picture against a redraw, 0% over 24 at the three train views).
A dev rule for what moves things now (AGENTS.md, Performance): compose it again where it moves (`updateMatrix()`), or
set `matrixWorldNeedsUpdate` on a matrix set by hand; tests check with `staleMatrices`.

## Per view (main → branch, back to back)

One full frame, draw calls and triangles in the main pass / the shadow pass:

| view | main pass: calls | shadow: calls | main pass: triangles | shadow: triangles |
|---|---|---|---|---|
| close | 179 → 191 | 148 → **118** | 1,047k → 1,063k | 652k → 696k |
| normal | 224 → 224 | 211 → **161** | 1,256k → 1,270k | 845k → 876k |
| wide | 418 → 403 | 678 → **417** | 2,049k → 2,069k | 1,811k → 1,824k |
| far | 1,036 → **798** (−23%) | 1,134 → **697** (−39%) | 2,961k → 3,031k | 2,563k → 2,586k |
| running | 175 → 187 | 135 → **115** | 1,099k → 1,115k | 639k → 699k |
| running-far | 1,569 → **1,199** (−24%) | 1,126 → **694** (−38%) | 3,730k → 3,810k | 2,642k → 2,679k |

Programs linked: 70, as main (29–34 used a frame; close +1: the magnet cap instanced). Triangles a little up: a tile
switches to its far version only when its nearest piece is far (where each kind of piece on it did on its own), and
a switch's parts, and a tile's casters, are culled with their tile, not each on its own (close: 12 more draws in the
main pass for the tiles' part meshes in view, where only the switches in view drew).

Renderer JS a drawn frame at 4× (ms), and of it `updateMatrixWorld`:

| view | all: main → branch | updateMatrixWorld |
|---|---|---|
| close | 51.9 → 43.9 | 7.9 → 4.9 |
| normal | 54.3 → 43.0 | 8.8 → 4.5 |
| wide | 63.3 → 47.5 | 8.2 → 4.7 |
| far | 88.8 → **61.1** (−31%) | 9.3 → 4.7 |
| running | 34.4 → 32.6 | 7.2 → 6.2 |
| running-far | 85.1 → 73.2 | 9.1 → 7.6 |

(The branch's first run, an hour earlier against main's first: far 68.1 → 61.8 with only the far merge in. Read the
pair above, not across hours.)

The track view's operations at 4× (ms; main → branch):

| operation | main | branch |
|---|---|---|
| sync (an edit, nothing else changed) | 34–44 | 30–34 |
| a piece hidden / shown (a drag's pick-up, its drop) | 33–40 / 29–32 | 28–34 / 27–39 |
| a run of five pulled along, a pointer move, p50 / p95: near | 0.5 / 12 | 0.5 / 4 |
| the same, far (the first move splits its tiles) | 0.5 / 1.1 | 0.5 / 2.1 |
| every tile going far | ~0 (geometry swaps) | ≤ 5 a frame over ~10 frames (~45 all told) |

(A pick-up on the busiest tile (72 pieces) was 16 ms more at 4× while its caster merge was made in the sync, with its
keys as strings; it's made on the next frame now, and keyed by a hash.)

## Looks the same

`node tools/shots/geometry-diff.mjs --before perf-out/main --after perf-out/head --map warehouse`:

| view | pixels differing > 24 (> 8), max |
|---|---|
| town close | 0% (0%), 5 |
| town normal | 0% (0%), 18 |
| town low | 0% (0.248%), 67 |
| industry close | 0% (0%), 8 |
| industry normal | 0% (0%), 5 |
| wide | 0.081% (0.314%), 139 |
| far (9 m) | 0.075% (0.11%), 194 |

Close and normal: the same. Wide and far: the diff maps' clusters cropped and looked at, each a moving thing placed
differently in the two runs (barges, a road vehicle, a train's shadow: the sim runs a moment before the tool pauses
it), and nothing on the track. An earlier run showed the switches' levers differently lit at the normal view (0.041%
over 24): the instanced parts took shadows, which the levers never did; fixed before the commit, and the run above is
after it.

`--show-trains` can't be compared across builds on this map: where the trains stand after the load moves run to run
(main against main: the first train's engine at z 737 in one run, 692 in the next), so the train views are framed
differently. Trains are checked by unit tests instead (every world matrix against three's own after a car moves and
turns, a crane is posed and a card's shells are made) and by `--trains` above.

## Still casters (the third lever): what's left

The still casters' depth is kept while only trains move (`ShadowSplit`), but a pan or zoom redraws all of it on most
frames: on `perf run`'s pan (three drags and wheel steps) at the warehouse map's opening view, 262 of 315 frames on
main (271 of 321 on the branch) drew the full shadow pass: the shadow camera refits as the view moves, and tiles
culled in or out bring or take their shadows. So the static casters' cost is a pan's cost. This branch cut their
draws (track casters a tile, switches' parts: far 1,134 → 697) but not their triangles. What's left there, at far:
props 477k triangles in 7 draws, trees 383k in 70, yards 318k + 299k in 98, the land 276k in 157 (hill shadow
stand-ins a block group); trains' shadow stand-ins ~150k. Next steps there: the land's shadow stand-ins merged a
tile; a pan that doesn't refit the shadow camera every few frames (a wider fit, kept longer), so the kept depth serves
more of a pan.

## Not done, and why

- **The yards' matrices** (`depotView`, 581 objects): cranes, saws and loads move by their own transforms in many
  places; left composing every frame.
- **Tile-level far switch**: a tile goes far by its nearest piece, so a tile half near stays carved (far: +63k track
  triangles against main's per-kind switch). Merging only the pieces far would remake merges as the camera moves.

## Checks

- `npm test`: 478 files passed, 8 skipped (8,557 tests). New: `track-merge.test.ts` (baked instances, groups,
  colours), `track-view-merge.test.ts` (a far tile merged and picked, incremental rebuilds, recolour, pull-along),
  `track-view-levers.test.ts` (parts instanced a tile, a throw, a pin), `track-view-still.test.ts` and
  `train-view.test.ts` (world matrices after every kind of move), `tiles.test.ts` (still tiles). `npm run
  typecheck`, `npm run lint`: clean. `e2e:affected --check`: rules added for `track-merge.ts` and `still.ts`.
- `npm run perf:memory` (in `perf:check`): within budget; warehouse GPU 249.3 MB (budget measured 246.1, max 260.9:
  the merged casters, +3.2 MB of geometry), ArrayBuffers 257.7 MB (254.7 / 270), programs 67.
- `npm run perf:check`: warehouse frame 375 draw calls (budget 447; main 414–422 here in the last report), 2,083k
  triangles (2,195k); every map `paused.framesDrawn` 0. **Budget tightened**: `warehouse.frame.drawCalls` 447 → 390
  (`3cc4bfe`). Over, as on main in this container: `bundle.entryJsKB` 1,795 / `firstJsKB` 2,935 (+9 kB of this
  branch's code; main was already over here), `mainThreadPct` (SwiftShader). `fresh.frame.drawCalls` 295 against
  293 (within its margin): main measures 300 here.
- E2E on GitHub CI: run 48254504966 at `3cc4bfe`, all 19 jobs green. The run before it (48250096187) failed only
  `plots-ready` on a time limit; locally that suite takes 2.7–4.0 s on both main and this branch, and it passed on
  the re-run.
- E2E locally (`npm run e2e:affected -- --run`, 26 suites, about 224 min): every suite's log ends in a pass (touch
  63/63, click 34/34, names, tray, decks, kits, kits-game, yard-machines, landscaping, plots-ready, town-drag,
  moved-house, sites 64/64, engine-names, civic 25/25, paint-picker, hopper-load, locked, signals 147/147, life,
  gl-lost, gl-lost-desktop, clockmaker, sky 40/40, crane, swap-engine), but the runner counted 25/26. Its log is
  garbled in places (cut lines, a header printed twice), so the non-zero exit couldn't be placed. The eight suites
  with garbled output (kits, kits-game, yard-machines, landscaping, town-drag, moved-house, engine-names, civic)
  were re-run one at a time: all exit 0.

## Commits

- `83b26e1` Track: a tile's far track and its shadow casters merged, a draw a tile.
- `4b4545c` Switches' levers and signals instanced a tile; matrices composed when things move.
- `3cc4bfe` Budgets: warehouse frame draw calls 447 → 390.
- This report.
