# Running CPU on the warehouse map: the sim's speedCap, train-frame shadows, signal aspects (2026-12-08)

Branch `claude/running-cpu` from main `735c151` (after `2026-12-08-idle-cpu.md`). The map:
`tools/perf/maps/warehouse.txt` (a player's late Game map: 46 lines, 18 trains, 696 pieces, 61 yards). The idle-cpu
report left three costs while the game runs with trains in view; this takes each in turn.

## How it was measured

Main and the branch on the same machine, one after the other:

- `bench:tick` (headless sim + economy ticks, warehouse, 60 s) and its CPU profile (`node --cpu-prof`).
- `node tools/perf/idle-states.mjs --root <build>` on unminified builds of both, with the same temporary counters as the
  idle-cpu work (`woodrail.frameWhy`: frames drawn and why, shadow passes by kind; not committed): `--no-draw` at CPU 1×
  (the frames a phone would draw, at the loop's own 30 ticks a second), two pairs; and drawing on at CPU 4× (what a
  drawn frame costs: JS by function from the CPU profile, per frame drawn). `mainThreadPct` isn't used (SwiftShader).
- `node tools/shots/geometry-diff.mjs` (static views, and `--trains`) for the pictures.

## 1. The sim tick's speedCap

`speedCap` (`Economy.capFor`: depot, kit stops, sections, router) was about half the running JS. Its profile on the
bench (60 s of ticks, inclusive ms): `Sections.cap` 2831 of which `line()` 2396 (a line's trains, loops, room, zone:
worked out once per line per tick, about 34% of the tick), `signalCap` 1760 (mostly `line()` again: the first ask in a
tick of a line through `hasRoom`), `oneWayRound` 362, `lapFor` 224, `clearCap` 295. What remains is spread over many
small parts (`line()`'s own 657 the largest), each a few per cent.

Changed (`2ada819`):

| What | How | Proof |
|---|---|---|
| `oneWayOf`, every pair of the network's trains' circuits checked every time any circuit changed | each pair's answer kept by the two circuits (`circuitOf` keeps each as the same object while its train's front, the track, the points and its aims are the same) and the dead ends, in a WeakMap: one train's circuit changing re-checks only its pairs | `SECTIONS_MEMO` (`pair`): with `verify` on, every kept answer worked out afresh, a difference throws; the memo test asks for pair hits |
| `lapFor`'s lines compared as a string joined at every ask | compared as numbers | an exact refactor |
| `line()`: its slow key a string per line per tick, the line's train set by spreads, the loose-train scan's looks | the key as numbers, the set without spreads, the cheap looks first (all pure: the same answers) | an exact refactor |

Tried and dropped: `clearCap` looking up the others' axles by piece (a map built per call) was slower (295 → 489 ms):
reverted.

Numbers:

| | main | branch |
|---|---|---|
| bench profile (inclusive ms in 60 s): `oneWayRound` | 362 | 143 |
| `lapFor` | 224 | 162 |
| `line` | 2396 | 2107 |
| `bench:tick` µs a tick, 4 alternating rounds | 1165 / 944 / 1101 / 1030 (mean 1060) | 775 / 1160 / 959 / 849 (mean 936) |
| idle-states running, no-draw 1×, 20 s: `Economy.sim.speedCap` (inclusive ms), pair 1 / 2 | 1330 / 1128 | 1108 / 1053 |
| `line` | 856 / 789 | 677 / 625 |
| `oneWayRound` | 118 / 115 | 31 / 28 |

About 8–17% off speedCap, ~12% off the bench tick (this host's noise is about ±10%).

**Not done, and why: keeping `line()` across ticks.** It's the one big lever left (a third of the tick), but what it's
worked out from isn't versioned: `Economy.lines` is a public map edited from outside, its lines' `stops` are changed in
place, and `lineOf` reads it; `live` depends on `lineIdOf`, `routes` and derailments; the loose trains' `comesInto`
depends on exact positions; and each `loopsNow` sets `loopCount.n` (read by `stalls.ts`) in an order that matters. A key
that compares those values for every line of the network on every call costs about what it would save (`turns` and the
peers' `live` are already that comparison, O(L²) a tick). It needs versions on the economy's lines and stops first.

Same behaviour as main:

- `npm run jams`: all 24 reference maps the same jams, stops, longest stand and breaks as main, line for line
  (sprocket-farm 1180 against its baseline 1193 on main too).
- `npm run fuzz:long -- --seeds 40 --seconds 600`: identical to main (the same 9 seeds breaking an invariant and seed
  39's stall).
- `src/economy/sections-memo.test.ts` (in `npm test`): fuzz seeds give the same trajectory with nothing kept; on the
  reference maps and 30 s of warehouse every kept answer is checked afresh.

## 2. The shadow pass while trains move in sight

A moving train is a moving caster, so every frame drew the whole map's shadow pass again (16.3 ms of a drawn frame's
55.9 ms of renderer JS on main, at 4×). The texel rule (redraw only when a caster has moved a shadow-map texel) gains
nothing here: the shadow box at the normal view is about 3 m across a 2048 map (~1.5 mm a texel), and a train at speed
moves about 4 mm a frame, so it crosses texels every frame.

Done instead, splitting the casters (`ShadowSplit`, `src/render/stage.ts`, `776d04f` and `27f71d2`): one shadow map as
before (no shader or material changes), drawn in two parts.

- **All**: the still casters (everything but the movers) drawn, their depth copied to a second depth target and kept,
  then the movers drawn over it.
- **Movers**: the kept depth copied in (one `blitFramebuffer`), then only the movers drawn over it.

The movers: the trains (`TrainView.group`, with their shadow stand-ins), the depots' goods meshes (wagon loads ride in
the same instanced meshes as the piles), the river boats, the wind turbines, and the people at stations and beside the
track. The game asks for **all** on anything else: `invalidate()`, a still caster moving (`active`/`ambient` from
anything that isn't a mover), a shadow refit (the kept depth is dropped too on `fitShadow`), culling, carving landing,
`moveShadows()`, a context restored. It's the same depth: the same casters drawn with the same depth materials into the
same map, and a depth test's result doesn't depend on the order drawn. Three's own pass does the drawing (the stage's
existing wrapper of `shadowMap.render`): for the movers' part its clear is skipped and it's handed a holder whose
children are the movers' roots.

Only up to the mobile tier's 2048² map (20 MB more GPU memory: 16 MB depth, 4 MB one-byte colour). A desktop's 4096²
would be 80 MB more for a pass its CPU draws quickly: drawn whole there, as before.

| no-draw, CPU 1× (shadow passes a second) | main | branch |
|---|---|---|
| running: whole-map passes | 30.1 / 30.0 | 2.7 / 2.8 (+ 27.4 / 27.2 movers only) |
| zoomed out | 30.0 / 30.0 | 2.9 / 2.9 (+ 27.0 / 26.9) |
| away | 14.1 / 14.2 | 2.5 / 2.4 (+ 9.8 / 10.2) |

What's left of the whole-map passes running: `invalidate()`s (a town's waiting dolls, 0.3–0.8/s, `setWaiting` and
`holdWaiting`: they cast shadows; open-end boards and depots' loads changing), a crossing or a flourish (0.5/s).

| drawing on, CPU 4×: a drawn frame's JS (ms) | main | branch |
|---|---|---|
| running: shadow pass | 16.3 | 9.2 (movers 7.3, three's pass and the copy 2) |
| zoomed out: shadow pass | 35.9 | 9.9 |
| zoomed out: all the renderer | 122.5 | 86.9 |
| away: shadow pass | 13.7 | 10.6 |
| running: all the renderer | 55.9 | 56.0 |

(SwiftShader draws about a frame a second here, so each state had 18–55 frames: the running view's whole-renderer
figure moved with which trains were in view (its main pass, `renderScene`, 17.8 → 22.4 ms a frame between the two runs,
which this change doesn't touch); the shadow pass's own figure is the one this change moves.)

## 3. Signal aspect changes

Each aspect change (~3 a second on this map) did `TrackView.syncSwitches()` (every one of the 696 pieces' levers and
posts placed again) and an `invalidate()` (a frame and a whole-map shadow pass), wherever the signal was; the signal
marks' sync invalidated too, and their arms' glide set `active` (frames with shadow passes), though arms and lamps cast
no shadow.

Now (`776d04f`):

- `TrackView.syncSignalArms`: only the signal pieces' arms are set to their aspects (all an aspect alone changes there;
  the levers and posts stand as the track's last sync put them: layout, road and hidden changes still call
  `syncSwitches`/`sync`). A frame and shadow pass only if an arm that moved is in view or in the sun's shadow box (the
  trains' rule, `carSeen`).
- `SignalMarksView.sync` says what changed: the marks themselves (`changedLayout`: where they stand, their look; a
  mark added or gone: `invalidate()`, as before), or only aspects (`changedTops`): a `redraw()` (no shadow pass) if one
  is in view, else nothing. `animate` asks for frames only while an arm it sees glides, and as a `redraw()`.

| no-draw, CPU 1×, away from every train | main | branch |
|---|---|---|
| frames a second | 14.1 / 14.2 | 12.3 / 12.6 |
| `syncSwitches` (inclusive ms in 20 s, running) | 58 / 46 | 4 / 8 |

## Looks the same

Static views (paused, trains, boats and vehicles hidden: `geometry-diff`, main against the branch), with the main
against main noise floor from the idle-cpu report:

| view | pixels differing > 24 (> 8), max | main → main (noise) |
|---|---|---|
| town close | 0% (0%), 5 | 0% (0%), 5 |
| town normal | 0% (0.127%), 28 | 0.002% (0.179%), 104 |
| town low | 0% (0.363%), 67 | 0% (0%), 5 |
| industry close | 0% (0%), 12 | 0% (0%), 5 |
| industry normal | 0.001% (0.012%), 60 | 0% (0%), 5 |
| wide | 0.016% (0.211%), 157 | 0.059% (0.214%), 224 |
| far | 0.036% (0.116%), 121 | 0.028% (0.061%), 218 |

The small differences are the clusters the idle-cpu report names (a vehicle placed by the clock, far versions' edges,
triangle counts that move run to run). Pictures: `2026-12-08-running-cpu-{town-close,town-normal,far}-{before,after}.webp`,
`geometry-diff.json`.

Trains (`--trains`: the sim stepped a tick a frame for 40 frames, the camera still, so the branch draws movers-only
passes; then a full frame forced): each build's settled picture against its redrawn one:

| view | main | branch |
|---|---|---|
| train close (450 mm) | 0% (max 5) | 0% (max 5) |
| train normal (1.5 m) | 0% (max 5) | 0% (max 5) |
| train far (12 m) | 0% (max 5) | 0% (max 5) |

So the kept-and-copied shadows are the whole pass's shadows. Pictures: `2026-12-08-running-cpu-train-normal-{before,after,after-redrawn}.webp`,
`geometry-diff-trains.json`.

## Checks

- `npm test`: 474 files passed, 8 skipped (8539 tests; the memo test now also asks for pair hits, the marks test for what
  changed and an unseen glide; `track-view-signal-arms.test.ts`: an aspect change moves only that signal's arm,
  to where `syncSwitches` puts it, and nothing else). `npm run typecheck`, `npm run lint`: clean.
- `npm run jams`, `npm run fuzz:long -- --seeds 40 --seconds 600`: the same as main (above).
- `npm run perf:memory`: the mobile tier's render targets +21.9 MB (109.5 → 131.4), warehouse's +20.0 (111.4 → 131.4),
  GPU totals 181.4 → 197.7 and 226.1 → 246.1; desktop unchanged (272.9 against 276.7). The four budgets moved by hand
  (`tools/perf/memory-budgets.json`, saying why); everything else within budget.
- `npm run perf:check` (the memory budgets moved): `perf:memory` within budget. Over: `bundle.entryJsKB` 1783 against
  1681 (+5%): main is the same, 1781 KB (built minified on this machine); this branch adds 2 KB. And `mainThreadPct`
  (sandbox, features: 105–110%), SwiftShader in this container, as every run here. `budgets.json` not moved.
- e2e (`e2e:affected`: 33 suites, about 285 min one after another here): run by CI's e2e workflow on the branch, in
  12 shards; locally `gl-lost` 28/28 (the second depth target made again after a lost context) and `station-touches`
  20/20.
  - Run 48073216866 (at `776d04f`): unit, lint, plan and 11 of 12 shards passed. Failed: `plots-ready` ("the chosen
    plot is drawn within 10 s of the tap": 19.2 and 16.9 s), the CI flake the idle-cpu report names (10.3–26.5 s on
    other branches' runs).
  - Run 48090399524 (at `1d144a3`): unit, lint, plan and 10 of 12 shards passed. Failed: `plots-ready` again (10.9 and
    11.4 s), and touch `map-taps` (twice: after a tap on an engine just put down, its card didn't open within 60 s; the
    page navigated again 31 s into the group). `map-taps` passed in run 1 (67 s).
  - Locally, main and the branch alternating (E2E_RESUME=0): `plots-ready` main 3.8 / 3.8 / 5.3 / 3.8 s (first check)
    against the branch 3.7 / 3.3 / 4.8 / 4.1 s, all pass; touch `map-taps` main 39 / 41 s, the branch 42 / 43 s, all
    pass. This session can't re-run failed jobs (403).
  - (A docs-only push runs no e2e: the workflow ignores `docs/**`; `eb30a08` started none.)
  - **Green: run 48106320615** (at `7e7c5b4`): unit, lint, plan and all 12 shards passed, none on a retry;
    `plots-ready` 8.5 s, touch `map-taps` 48 s.

## Commits

- `2ada819` Sim tick: oneWayRound kept per pair of circuits; lapFor and line() without per-tick strings.
- `776d04f` Shadows: trains' frames draw only what moves over the still casters' depth kept; signal aspects re-pose only their signals.
- `27f71d2` Shadow split only for shadow maps up to 2048² (phones, lean tiers).
- `1d144a3` Memory budgets: the shadow split's kept depth (+20 MB on the mobile tier); report.
- `eb30a08` Report: CI's first two runs, local plots-ready and map-taps against main.
- `7e7c5b4` TrackView: a test that an aspect change moves only its signal's arm, as a whole sync would.
- This report: the green run.
