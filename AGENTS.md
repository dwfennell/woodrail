# Woodrail — notes for agents

A wooden toy railway game: TypeScript, Three.js, Vite (web, itch.io, and Capacitor Android/iOS). It runs on phones, so keep CPU and GPU cost in mind. Never name a toy brand in anything a player or a store sees (the game, store listings, devlogs, promo): it's a wooden toy railway, for everyone.

## Commands

- `npm run dev`: dev server
- `npm test`: unit tests (Vitest, including the routing cases in `src/routing/cases/` and save corpus in `src/persist/corpus.test.ts`)
- `npm run typecheck`: `tsc --noEmit`
- `npm run lint`: Biome (`biome.json`), about 2 s over src, cloud, scripts, tools, bench and catalogue: correctness rules only, at zero findings (unused variables, imports and private members, `==`, unsafe `?.`, floating or misused promises, `.only` left in a test), no style rules or formatter; CI's `lint` job runs it. An async handler is typed `() => void | Promise<void>` and called with `void`; a false positive gets `// biome-ignore lint/<group>/<rule>: <why>`
- `npm run build`: typecheck + Vite build (`build:artifact`, `build:itch`, `build:native` for distribution targets)
- `npm run e2e:affected [-- <base-ref>] [--run]`: E2E suites (and groups) affected by a branch's diff against `origin/main` (`RULES` in `scripts/e2e/affected.mjs`; add a rule for any new module; `npm run e2e:affected -- --check` verifies the map)
- `/check`: tiered pre-landing check guide (`.claude/skills/check/SKILL.md`)
- `npm run perf` / `npm run perf:check` / `npm run perf:memory`: frame, draw-call, and memory budget checks (`docs/agents/perf.md`)
- `npm run fuzz:long`, `npm run jams`, `npm run shadow:report`, `npm run bench:tick`, `npm run balance:sweep`, `npm run replay -- <file>`: routing, simulation, and economy verification tools
- `/publish-to-itch`: release skill (only when the user asks)

The full command catalogue — all 90+ E2E suites, model/shot scripts, wiki builds, feedback/snapshot tools, and native/itch/artifact details — lives in [`docs/agents/commands.md`](docs/agents/commands.md). Designs and plans are in `docs/superpowers/specs` and `docs/superpowers/plans`. Key agent references: `docs/agents/e2e.md`, `docs/agents/perf.md`, `docs/agents/routing-cases.md`, `docs/agents/mobile-ux.md`, `docs/agents/game-mode.md`, `docs/agents/sandbox.md`.

## Performance: don't recompute what hasn't changed

The game should cost close to nothing when nothing is happening, and only pay for what changed when something does.

- **Render on change.** Draw a frame only when something visible changed: the camera moved, a train or animation is running, or `invalidate()` was called. Don't add work that runs every frame unconditionally.
- **Ambient animation draws only when it can be seen.** Motion that's there for looks (an industry's saw or axe, a boat, a road vehicle) asks for frames only while it's on screen *and* drawn big enough to see it move: test it with the frame's `AmbientEye` (`src/render/ambient.ts`: frustum and size in pixels, thresholds per kind in `AMBIENT_MIN_PX`), not with an object's `visible`. Zoomed out, it stands still and the map costs nothing. When ambient motion is all that moves, it's drawn at `AMBIENT_FRAME_MS` (15 a second); trains and the camera keep the full rate. New ambient motion follows the same rule.
- **Shadows** redraw only when a shadow caster moves (`moveShadows()`), something changes (`invalidate()`), or the shadow frustum refits. A camera move alone doesn't redraw them. A change that casts no shadow (draw's ghosts, a highlight, a trail) asks for a frame with `redraw()`, not `invalidate()`, and a flourish that moves no caster says `shadows: false`: the shadow pass is a second draw of everything in the sun's view (about a tenth of a frame on SwiftShader).
- **Matrices are composed when things move** (`src/render/still.ts`). The track's, trains' and land's groups (`stillRoot`) and what's in them (`still`, `stillTree`; land tiles as they're culled) keep their matrices: whatever moves one of their objects composes it again where it moves (`object.updateMatrix()`, as `poseCrane` and a car's pose do), or sets `matrixWorldNeedsUpdate` on a matrix set by hand. A test can check with `staleMatrices(root)`.
- **Rebuild incrementally.** When one thing changes, rebuild only the meshes, colliders or data it affects, not the whole map. For example, `HillCutsView` rebuilds only blocks whose cuts changed; the map-wide core and shadow mesh are rebuilt only when the set of cut blocks changes.
- **Key caches by their inputs.** Skip work when the inputs are the same as last time, such as a key built from the pose, or a signature of what's cut. Cache derived data per map (as `hillsOf(grid)` does).
- **Pointer moves are hot paths.** Code called on every pointer move while dragging (placement checks, previews) should be cheap and bounded. Time it, with a target of a few milliseconds on a phone.
- **Measure before and after** a performance change: idle CPU, frame time, the time of the operation itself. Note the numbers in the commit. `npm run perf` (tools/perf/run.mjs) measures three maps on a throttled phone-sized page (load, idle, paused, pan, tray drag, cards, autosave, draw calls, triangles, heap); `--profile` adds CPU profiles. How to read it: `docs/agents/perf.md`.
- **Budgets.** `npm run perf:check` (after a build, about 20 min; in the release gate) fails when a measure is over `tools/perf/budgets.json` (the game's own JS, frames and why, shadow passes, draw calls, timings, bundle; with no GPU, as in a cloud container, the main-thread % budgets are skipped and it says so) or `tools/perf/memory-budgets.json` (memory: `perf:memory`). A change that rightly costs more updates the budgets in the same commit, saying why and with the numbers; one that saves a lot tightens them. `budgets.json`: `npm run perf:check -- --update` writes it from a run (from three with `--from a --from b --from c`, `--only <regex>` for the budgets a change moved). `memory-budgets.json` changes only by hand: `npm run perf:memory -- --suggest` prints this run's values with their margins (6% for sizes, 5% for counts, 1 MB or 2 objects for leaks); copy in the ones you mean to change (`max`, and `measured`). Its margins sit above the run-to-run noise (three runs: `docs/agents/perf.md`, Memory budgets), so a failure there is a real change: don't raise a max to make it pass without finding what grew (the table names the measure; `node tools/perf/memory.mjs` and `heap-growth.mjs` say where).
- **Before adding per-frame work**, ask: does it need to run every tick, or on an event or a version change? `Game.frame` and `onFrame` run 30 times a second even when nothing is drawn, paused too. Does it allocate (arrays, closures, spreads, strings)? Does it write the DOM when nothing changed? Does it add draw calls or a new material (a new shader program to compile at load)?
- **Memory is a budget too** (a phone kills the tab at a few hundred MB). three keeps every vertex array after upload: mark static geometry that's only drawn with `gpuOnly` (`src/render/gpu-only.ts`; `pickable` if a raycast hits it), and don't keep two copies of a model. Measure with `node tools/perf/memory.mjs` (the JS heap's own count misses typed arrays; see `docs/agents/perf.md`, Memory); `npm run perf:memory` holds it to budgets.
- **Not while paused or idle.** A paused game, or one with nothing moving, should cost next to nothing: no placing objects that haven't moved, no re-uploading buffers that haven't changed, no saving what hasn't changed.

## Testing: check the player's path, end to end

A feature works only if a player can reach it and it pays off. (A restored old farm once shipped that couldn't farm: the play-through skipped the "Open a …" goals and the e2e stopped at the restore button.)

- **Every goal is reached by the player's path** in the play-through (`src/play/balance.test.ts`): through the actions a player takes (tray drops, card buttons, prices paid), not by writing state (`learned.add`, `coins =`, `piles[…] =`, placing depots directly). A goal that can't be is on an explicit allowlist with a reason, and a guard test fails when a goal is neither reached nor allowlisted.
- **Assert the payoff, not just the UI.** An e2e or test for a feature checks what it is for: an industry produces and its goods are carried, a goal ticks, a train delivers. Not only that a card opened or a button went away.
- **The harness uses the game's own rules.** Same footprints, prices and reach as `main.ts`. A harness-only shortcut must be named and commented, and never stands in for the player's path of the thing under test.
- **Every save in the repo loads and round-trips** (`src/persist/corpus.test.ts`, in `npm test`): the persist fixtures, the bug and reference maps, the report maps (`docs/agents/reports/*.txt`), and a save of every older version that still loads, each loaded with nothing clamped or dropped (`LoadReport`), saved, loaded and saved again the same. A feature that adds saved state adds a fixture at its maximum (as `save-maxima.test.ts` builds one), and a save version bump adds a save of the old version to `src/persist/fixtures/`.
- **Shortcuts in setup are fine** (learning research to get to a state quickly), but only for what isn't the thing being tested.

## Design skill

`.claude/skills/impeccable` (with helper agents in `.claude/agents/impeccable-*`) is the Impeccable design skill, vendored from github.com/pbakaus/impeccable. Use `/impeccable` (e.g. `critique`, `polish`, `clarify`, `adapt`) for HUD, card, menu and tray work. It is written for websites: keep the game's wooden-toy look and the phone limits above. Its launcher downloads a checksum-verified binary from the repo's GitHub releases on first run. Its hooks are not installed.
