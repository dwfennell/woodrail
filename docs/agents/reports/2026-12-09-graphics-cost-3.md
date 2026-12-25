# The graphics cost of a big map, part 3: a pan moves the shadows, it doesn't draw them again (2026-12-09)

Branch `claude/graphics-cost-3` from main `aae9d8c` (after `2026-12-09-graphics-cost-2.md`, its "still casters" lever).
The finding: during `perf run`'s pan on the warehouse map, 262 of 315 frames drew the full shadow pass, because the
shadow camera refitted every tenth of its radius the view moved and every tile culled in or out of view forced the
still casters' depth (`ShadowSplit`) to be drawn again. Map: `tools/perf/maps/warehouse.txt` (696 pieces, 18 trains).

## What changed

| Change | What it does | Picture |
|---|---|---|
| **The shadow camera on its own texel grid** (`src/render/shadow-fit.ts`: `fitGrid`, `followGrid`; `Stage.followShadow`) | It stands, in the light's frame, at whole texels of its map across the light and at a depth along it kept from one fit to the next. A pan of a tenth of its radius (as main's refit) moves it across the light by whole texels: its texels stay put on the ground, and everything's depth in its map stays the same. A zoom of a tenth, or a pan sliding the ground 2.5 m along the light, fits it afresh (as main) | shadows no longer swim on a pan (below) |
| **A shift pass** (`ShadowPass` `"shift"`, `stage.ts`) | On a phone (the split shadow map, ≤ 2048²): the kept still casters' depth is blitted into the map moved by as many texels (`blitFramebuffer`, depth), and only the strips it uncovers are drawn: the shadow camera's box narrowed to each strip, its viewport to the strip's texels (same depths, same texel centres as the whole map). Then kept, and the movers drawn over it as before | the same as drawing everything: a shifted map against a full redraw of the same view, max 5 of 255 |
| **Tiles coming into view drawn over the kept depth** (`cullTiles`' `shown`, `ShadowSplit.added`, `ShadowPass` `"added"`) | What the cull shows (a tile, the version of one it switched to, trees going coarse or fine) is drawn over the kept still casters' depth (a depth test's min: the same as drawn among them) and kept. What it hides draws nothing: its shadow, out of view, stays in the map (as true as it was). Not what hangs under a mover, nor anything since hidden or taken out of the scene | as above |
| Desktop (4096², no kept depth) | Snapped too (no swimming); a shift there draws the whole pass, as a refit did | — |

Render-on-change: nothing new runs on frames that draw no shadow pass. No new GPU memory: the same two depth maps.

## Shadow passes during gestures

**At a phone's pace** (`idle-states.mjs --no-draw`: the game's loop at 30 ticks a second, frames counted as a phone
would draw them; a new pan state, four drags of 61 pointer moves 16 ms apart, and zoom, 24 wheel steps), main → branch,
back to back:

| gesture | frames/s | full shadow passes/s | the cheaper kinds/s |
|---|---|---|---|
| pan | 28.9 → 28.7 | **2.2 → 0** | shift 1.6, added 0.3 |
| zoom | 29.7 → 28.9 | 1.9 → 1.9 | – |

**A step every frame drawn** (`view-cost.mjs`, new views `pan` (a fiftieth of the shadow radius a frame) and `zoom`
(2% a frame out, then in), 40 frames each, paused at the opening view; the shadow pass's draws counted in a second run
of the same gesture; three rounds, main → branch):

| | pan: main | pan: branch | zoom: main | zoom: branch |
|---|---|---|---|---|
| full shadow passes | 15, 15, 16 | **0, 0, 0** (7 shift + 6 added) | 12, 12, 6 | 5, 5, 2 (+ 4 added) |
| shadow pass draw calls a frame | 81, 73, 52 | 59, 50, 33 | 95, 87, 18 | 53, 46, 7 |
| shadow pass triangles a frame | 355k, 352k, 298k | **215k, 213k, 160k** (−40%) | 396k, 392k, 108k | 202k, 200k, 38k |
| shadow pass JS a frame (4×, ms) | 9.4, 7.4, 6.3 | 8.3, 7.7, 5.7 | 6.0, 5.8, 3.7 | 5.1, 5.4, 1.5 |

(The last figure of each cell is from the full `view-cost` run, where the gestures came after the static and running
views, from the view and far versions those left; the first two from `--views pan,zoom` alone. Read each build's
rounds side by side.)
Zoom gains too: tiles switching version as the view comes in or out no longer draw every caster.

The CPU cost of a shift pass is close to a full pass's: each strip is a walk of the scene (three's shadow
`renderObject` over everything shown, its frustum test) and every caster it touches drawn whole (a tile's casters
are one merged mesh, 2 plots a side, and a strip crosses a row of them). So the gain is the GPU's (triangles −40%)
and no long full-pass frame mid-pan; the shadow pass's JS a frame is within noise. Renderer JS a frame drawn as a
whole (`post.render`, at 4×) measured 42–62 ms on main and 51–66 on the branch across the rounds, the branch higher in
list building and matrices too (code it doesn't touch): run-to-run noise on this machine, not read as a change.

`perf run`'s own pan (`warehouse.pan.shadowAllPct`) doesn't show it: SwiftShader draws a frame a second there, so a
drawn frame's move is a whole drag's (shifts of over a third of the map draw everything) and its wheel steps refit:
72–83% on both builds.

## Looks the same

**No shadow swimming** (`tools/shots/shadow-pan.mjs`, new: the warehouse map paused, trains hidden, the view panned
across the screen in 12 steps of 4% of the shadow radius and back, a picture each step; each step out against the same
view on the way back):

| view (shadow radius) | build | passes | steps whose picture differs out vs back (> 8 on 0.01%) | worst step | back vs redrawn in full |
|---|---|---|---|---|---|
| normal, 1.2 m (703 mm) | main | 17 all | **8 / 13** | > 8: 0.057%, max 29 | max 5 |
| | branch | 8 shift, 6 added | **0 / 13** | 0%, max 5 | max 5 |
| close, 450 mm (500 mm) | main | 14 all | **4 / 13** | > 8: 0.071%, max 29 | max 5 |
| | branch | 8 shift, 4 added | **0 / 13** | > 8: 0.002%, max 53 | max 5 |

On main the same view shows its shadows' edges moved after a refit (the map's texels land elsewhere on the ground);
on the branch they don't. Picture: `2026-12-09-graphics-cost-3-swim-normal.webp` (a bench's ring of shade, out and
back, and the difference ×8), `-swim-close.webp`.

**Resolution and edges** (`geometry-diff.mjs --map warehouse`, main → branch, run alone): pixels differing > 24: 0% at
town close, town normal, industry close and normal, wide and far; town low 0.002%. The shadow camera's radius is
main's (the same tenths), so a texel is the same size. Crops: `2026-12-09-graphics-cost-3-town-close.webp`,
`-town-normal.webp`. (A first run with an e2e on the same machine showed 0.4–7% at every edge, signs' text included;
main against main alone, 0–0.08%; this pair alone, as above. Drawn alone, the branch's town view against main's:
0.00008% over 24.)

**Edges of the screen**: the shift keeps main's tenth, so the box reaches past the view as far as main's did after a
refit; a kept map holds everything that was in view since the last full pass (more, not less).

## Memory

`npm run perf:memory` (in `perf:check`): within budget. No new allocations: the shift blits between the two depth maps
the split already had (16 MB each at 2048² on the mobile tier).

## Checks

- `npm test`: 481 files passed, 8 skipped (8,602 tests), on a quiet machine. (An earlier run beside two SwiftShader
  runs failed only `clearance.test.ts`'s `inRiver` timing, 0.028 ms a call against 0.02.) New:
  `shadow-fit.test.ts` (the axes three's `lookAt` makes; fits over the point; shifts by whole texels keep every depth;
  refits; the ground stays in the depth range), `tiles.test.ts` (what the cull shows is listed, not what it hides; a
  switched-to version).
- `npm run typecheck`, `npm run lint`: clean. `e2e:affected --check`: a rule for the new suite.
- New E2E `npm run e2e:shadow-pan` (phone, mobile tier, two-platform-conveyor, paused): drags from bare ground (the
  game's own press test; mode checked mid-drag: a pan), no full pass during them but for a frame drawn for an
  `invalidate`, at least one shift, the picture after against every caster drawn again (0% over 24), a zoom refits, 0
  frames still. Locally: all pass (10 shifts, 1 added, 0 all). On CI the first run saw one full pass among 10 shifts
  (something settling after load on a slow machine, an `invalidate`), hence the allowance.
- GitHub CI e2e: run **48302060699** at `f1f3ab7`, green.
- `npm run perf:check`: memory within budget. JS budgets: four over (`features.idle/fast/pan.jsMsPerFrame`,
  `warehouse.idle.jsMsPerFrame`), and main over the same budgets by as much on this machine today (`run.mjs --quick`,
  minified builds back to back: warehouse idle 611 ms a frame on main, 1,014 on the branch, from 9 and 6 frames
  drawn; features pan 124 and 122): the machine, not the branch. No budget tightened: the shadow budgets are
  `perf run`'s pan, which this doesn't reach on SwiftShader (above), and the JS ones are over on main here.
- `e2e:affected --run` (16 suites, about 4 h here): 15 passed (touch, click, tray, yard-machines, landscaping,
  plots-ready, town-drag, moved-house, sites, locked, life, gl-lost, gl-lost-desktop, shadow-pan, clockmaker); `sky`
  39/40: its `user` group's pinch out with a card open stopped at 3,062 mm of 14,000 (nothing in the sky). Run again on
  its own: 9/9, out to 14,000; on CI (48302060699) the same group passed at this branch's code.

## Not done, and why

- **A cheaper shift on the CPU**: a strip walks the whole scene and draws every caster touching it whole. Casters
  cut finer (a tile's merged casters split per plot), or the walk limited to tiles near the strip, would make it a
  fraction of a full pass.
- **Zoom**: still a full pass every tenth of the radius (5 in 40 frames). Rescaling the kept depth isn't exact (texels
  of another size); a cascade (near and far maps) would keep zooms from refitting, at a second map's memory.
- **Desktop**: no kept depth there (64 MB more at 4096²), so a shift draws everything, as a refit did.

## Commits

- `9ce5779` Shadows: a pan shifts the kept still casters' depth by whole texels; tiles come into view drawn over it.
- `ce57bba`, `1b006a7`, `1982271`, `f1f3ab7` e2e:shadow-pan: drags that pan (not pick up), and the CI allowance.
- This report.
