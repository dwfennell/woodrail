# End-to-end suites: groups, resume, and what to run

The e2e suites (`npm run e2e:*`, in `scripts/e2e/` and `tools/e2e/`) drive the game in headless Chromium with
SwiftShader. They are slow: e2e:touch is 212 checks and 40–70 min, e2e:click 78 checks and about 40 min. A run that
times out or loses its container used to start again from nothing. Now:

- **Every suite has named groups**, listed by `npm run e2e:<suite> -- --list`, and `E2E_ONLY=<group,…>` runs just
  those (in the suite's order). Suites not split yet have one group, `all`.
- **A killed run resumes.** Each group that passes is written at once to `.e2e-cache/<suite>/<key>.json` (gitignored),
  keyed by a hash of the source tree. Run the same command again on the same code and those groups print
  `group <name>: cached pass (N checks, …)`; only the rest run. The final `N/N passed` counts the cached checks too, so
  the landing gate's grep (`all passed$|ALL PASS|^([0-9]+)/\1 passed$|^([0-9]+)/\2 PASS`) sees the same line.
- **`npm run e2e:affected [-- <base-ref>]`** lists the suites (and groups) a branch's changes may affect.

The helper is `scripts/e2e/lib/groups.mjs` (suites split into groups use it directly) and `scripts/e2e/lib/run.mjs`
(package.json runs every other suite through it, as one group).

## Running

| | |
|---|---|
| `npm run e2e:touch -- --list` | the groups, in order (no browser started) |
| `E2E_ONLY=routes,via npm run e2e:touch` | those groups only |
| `E2E_SHARD=2/3 npm run e2e:touch` | every third group, from the second: three processes can share a suite (each prints its own `N/N passed`; on a 4-core box SwiftShader leaves little to gain past 2) |
| `E2E_RESUME=0 npm run e2e:touch` | ignore the checkpoints: run everything (they're still written as groups pass) |
| `E2E_FRESH=1 npm run e2e:touch` | each group on a fresh page, as when it runs alone (touch: proves no group leans on one before it) |
| `rm -rf .e2e-cache` | forget every checkpoint |

**The key** (`sourceKey()` in groups.mjs) is git's index (every tracked file's blob id) plus the content of every
changed or new file, leaving out `docs/**` (but not the maps suites load, `docs/agents/reports/*.txt`) and `*.md`;
and the knobs that change what a pass means, `E2E_CLOCK`, `E2E_SPEED`, `E2E_PHONE_DPR` and `E2E_CPU`. Any change to code, assets, package.json or the e2e scripts runs
everything again; editing a doc doesn't. Not a git checkout: no key, nothing skipped.

**A group passes** when every check it made passed and the page threw nothing while it ran. A failed group isn't
recorded, so the next run runs it again (and the ones after it that hadn't run). A run given arguments (an out dir for
pictures) isn't cached by run.mjs: it's run for its pictures.

## Groups in the split suites

**touch** (`scripts/e2e/touch.mjs`): `sandbox-shelves`, the 38 Sandbox checks (`map-taps`, `select-drag`, … `turntable-taps`;
the comment above `openGroundScript` says what each is) and `game-shelves`. The Sandbox groups share one page, as
before, opened when the first of them that runs needs it (after `sandbox-shelves`'s taps, or without them when that one
is cached or not selected); each one's `step` takes up what it laid. With `E2E_FRESH=1` each opens a page of its own:
a full run that way shows no group leans on one before it. (It found two that did: a group run first on a new page
tapped before the page had settled, so `openMode` waits for `settled()` when a group other than the shelves opens
the page (not in a full run: settling first moves the opening view, and the Sandbox checks after it ran 30 min slower); and select-drag was within reach of its
piece only from the view map-taps left, so it now zooms in itself.)

**click** (`scripts/e2e/click-place.mjs`): `desktop`, `model-train`, `tight-curves`, `feedback`, `fullscreen`,
`game-engine`, `touch-tray`, `routes`, `plan-keys` (the line sheet's keys while planning, and where a via point goes). Each opens its own pages; one that throws fails `<group>: ran to the end` and the
rest still run (before, one throw ended the run with no last line).

**sky** (`tools/e2e/sky.mjs`, about 50 min on a loaded 4-core box): a group for each map, each on a page of its own:
`no-summit` (a new Sandbox, wide), `older-map`, `summit-for-sale` (wide), `summit-found`, `user` (phone). Split so CI can
shard it under ci.mjs's 40 min kill (2026-12-05).

**sites** (`tools/e2e/map-sites.mjs`, about 37 min): `ruins` (steps 1–12 on one page), then `sandbox` (13),
`phone-side` (14), `map-view` (15), `map-side` (16), `big-map` (17), each on fresh pages, closed after it.

**draw** (`scripts/e2e/draw.mjs`, about 90 min): `favourites`, `shelf-drag`, `drawn` (steps 1–6, from the free end
found on the map), `phone-drag` (7), `phone` (7b, the phone on its side), `specials` (ramps and bridges), QA's
replays a group each (`qa-slant-23-there`, `qa-slant-30-back`, `qa-slant-10-back`, `qa-slant-m23-back`,
`qa-slant-10-there`, `qa-slant-40-back`, `qa-terrace`, `qa-terrace-2`: each on a fresh page, about 7 min; once one group,
`qa-slant`), `terrace-repeat`, `terrace-qa`, `junctions` (on a fresh page), `loop`, `under-slant` (a line drawn at a slant under a bridge one level up, on a phone page of its own), `ghosts`. `lift` runs only when
named (`extra`, below): the old subset that isn't in a full run. The old `E2E_ONLY=junctions` ran junctions, loop,
ghosts and lift on the first page: now `E2E_ONLY=junctions,loop,ghosts,lift`. The old `E2E_ONLY=qa-slant`: the eight
`qa-*` groups and `terrace-repeat,terrace-qa`.

**low-bridge** (`tools/e2e/low-bridge.mjs`, about 12 min): one Sandbox phone page; each group builds its own place:
`square`, `diagonal`, `curved`, `curved-end`, `curve-under`, `points`, `train`, `signal`, `laid-under`, `draw-ramp`,
`hilltop`, `hill-edge`, `hill-edge-curved`, `hillside`, `road`, `road-over`, `draw-under`, `costs` (road-over and costs
put down an underpass first when run alone).

**ramps** (`scripts/e2e/ramps.mjs`, about 9 min on a 4-core box): `wide`, `s`, `spiral` (a lane each: laid from the
tray, an engine run up it) and `drag` (#8's curves dragged out and tapped), on one desktop Sandbox page (#seed-24), what
the one before laid taken up first, each finding its own room for pieces at the heading the tray really gives them. On the test clock and Battery saver, a tray item's shelf tapped straight off (not shelf after shelf).

**rotate** (`scripts/e2e/rotate.mjs`, about 6 min): `touch` (a 390×844 phone: a held curve twisted 30° by a second
finger, laid, a curve joined on) and `mouse` (1440×900: Shift+R twice, laid at 30°, a loop of eight from the tray that
closes, R on to the next eighth). Each on a fresh Sandbox page (#seed-24).

**flip** (`scripts/e2e/flip.mjs`, about 8 min): Flip on a curve being placed mirrors what's shown, and the laid piece's
hand is checked. `mouse` (1440×900, a carried curve, F or the tray's Flip: loose, on a straight's, a points' and a
curve's end, after R, and flipped into a straight: refused, saying "Flipped, it won't fit", Flip back lays it) and
`touch` (390×844, a held curve, Flip tapped by a second finger: loose, a points' end, a curve's end, after Turn). Each
on a fresh Sandbox page (#seed-24), its track laid by the editor (setup).

**joints** (`scripts/e2e/joints.mjs`): `qa-line` (QA's drawn line's joints through a reload, an older build's save),
`slip-draw` (a Draw stroke along a 45° crossing's turn makes it a slip, Game mode). Each on a fresh page.

**tray** (`scripts/e2e/tray.mjs`, on the build): `pictures` (every Track-tray item's real picture, fresh and from the
cache), `track-pieces` (slips and the double three-way on the Switch shelf: pictures in Sandbox, locked in Game till
learned).

**roads** (`scripts/e2e/roads.mjs`): `sandbox` (A–J on one page, each section on the roads the ones before laid) and
`game` (K–X, each on the route N laid). They're one chain each, so two groups; `game` alone opens Sandbox first only
to read its tabs (K1 compares them).

**cloud** (`scripts/e2e/cloud.mjs`, about 19 min idle, 27 with a CPU hog): `sandbox` (steps 1–6, devices A and B),
`game-sync` (7–8) and `game-rewards` (9–10), `auto` (cloud saves turned on by themselves when a piece is laid, with the code said in a toast, the title's Continue from cloud, a gone code, offline, Turn off), and `itch` (about 1 min: an iPhone with the game in another site's frame, as on itch.io; the title's plain word and Load with a code, the card's code to write down; storage cleared, the code typed on the title, the railway back). Each Game group sets up two devices (C and D) on a code of its own, so it
can run alone; each run starts its own Worker on a free port (`CLOUD_PORT` to pin one), so `E2E_SHARD=1/2` and `2/2`
can run side by side. As one group, a gate's 1700 s timeout fell on step 10 with every check before it passing.

**places** (`tools/e2e/places.mjs`, about 7 min; review T10): the late game's town places, each built as a player
builds it (its card's Build, its goods by train) and paying off, on the prepared `late` map: `smiles` (Larkfield's
civic and smiling places, the cap of 4, the hospital's and clock tower's room, a reload), `visitors` (Elderwick's
museum, theatre and stadium: riders by train pay ×1.5, ×2, ×2.5), `seasons` (cinema, golf, beach, sailing in January
and July), `bank-fair` (the bank's cheaper land bought by taps, the funfair's bread and riders, the treats). Each on a
page of its own.

**webkit** (`scripts/e2e/webkit.mjs`, a few minutes): a smoke in Playwright's WebKit (Safari's engine): `sandbox` (a
mouse: straights and an engine placed by click-and-click, its card, Go, a reload) and `phone` (an iPhone's page: Game
mode, Research and the goals by taps, idle frames, a reload). `boot(name, { browser: "webkit" })` in lib/boot.mjs;
`E2E_BROWSER=chromium` runs it in Chromium. WebKit has no CDP: no touch drags. CI installs WebKit and its system
packages only on the shard that runs it (`webkit` in ci.mjs's plan); locally, `npx playwright-core install webkit`
(and `install-deps webkit`) where the network allows it.
A suite in WebKit reloads with `e2e.reload` or `e2e.reloadPage`, not `p.reload()`: they wait for the tray's pictures
(`trayThumbnailsSaved`), as WebKit reports a picture's read cut off by a reload as a page error ("ttp://localhost…/<uuid>
due to access control checks."). That error is never ignored, so it still fails "no page errors" (`lib/boot.test.mjs`).

**A group that runs only when named:** `suite.add(name, fn, { extra: true, about: "…" })`. A full run (no `E2E_ONLY`)
leaves it out; `--list` marks it "(only when named)".

**`--list` starts nothing.** CI's plan job (`ci.mjs plan`) runs every grouped suite's `--list` with no browser
installed, so a suite builds, serves and launches lazily, with the first page a group opens (lib/boot.mjs does this;
prefetch.mjs has its own `start()`). A suite that launched at the top failed the plan of a `[e2e all]` push (run
48566014020); give each suite's groups seconds in durations.json too, which plan falls back on.

## Splitting another suite into groups

1. `import { groups } from "./lib/groups.mjs"` (from tools/e2e: `"../../scripts/e2e/lib/groups.mjs"`), and
   `const suite = groups("<suite>", { results, errors, check })`, where `results` is the array `check` pushes
   `{ name, ok }` to and `errors` the page errors. (A suite with only a `failures` count: make `check` push to a
   `results` array too.)
2. Each section becomes `suite.add("<name>", async () => { … })`, setting up its own page and state, so it can run
   alone. Keep the checks as they were: same names, same assertions.
3. Start the dev server and browser lazily (`boot()` in touch.mjs and click-place.mjs), so `--list` and an all-cached
   run start nothing.
4. `await suite.run(around)` (`around(group, go)` may open a page before and close what's left after), then the suite's
   last checks ("no page errors"), then `suite.finish()`, which prints `N/N passed` and exits.
5. In package.json call the script directly (not through run.mjs; run.mjs passes a suite that imports groups.mjs
   straight through anyway). Set `groups: true` for it in `SUITES` in scripts/e2e/affected.mjs, and name its groups in
   rules where a path only touches some of them.

## What to run for a change: `npm run e2e:affected`

```
npm run e2e:affected                 # against origin/main
npm run e2e:affected -- HEAD~3       # against another base
npm run e2e:affected -- --run        # and run them, side by side (a job for every 4 cores)
npm run e2e:affected -- --run --jobs 1   # one after another, output in the terminal as before
npm run e2e:affected -- --suites "crane touch:blocker,defaults" --run   # just these (CI's form)
npm run e2e:affected -- --all --run  # every suite
npm run e2e:affected -- --no-coverage    # by RULES alone, as before recordings
npm run e2e:affected -- --all --record-coverage --run   # every suite, recording what each runs (a few hours)
npm run e2e:affected -- --json
npm run e2e:affected -- --check      # every rule names a real suite and group
```

It diffs the working tree (commits, staged, unstaged, new files) against the merge base, and maps each path through
`RULES` in `scripts/e2e/affected.mjs`: a glob (or list of them) and what it affects, `"suite"` or
`"suite:group,group"`. Rules add up. An e2e script maps to its own suite; touch.mjs's own changes to the groups whose
functions they're in (`touchGroupsOf`: a change to a shared helper, the boot or `openMode` is the whole suite).
`IGNORE` (docs, `*.md`, unit tests, tools that aren't e2e) maps to nothing. Where coverage has been recorded, a
code file under `src/` is picked by what the suites ran instead (below, "Picked by coverage"). **A path no rule matches gets `SMOKE`**, a
few quick touch groups across the game and click's `desktop` (about 6 min), and is listed as unmapped: add a rule for
it. So do the paths that reach everywhere (src/main.ts, game.ts, the build, the harness's lib).

**Before the rules, each file's change is classified** (`scripts/e2e/lib/diff-kind.mjs`, against the merge base): a
JS/TS file is compared with its comments dropped and its string literals blanked, a CSS file rule by rule. Only
comments changed: no suite. Only strings changed, and every changed string reads as prose (a space, an emoji or
"…", sentence punctuation; not a lowercase name, class list or selector): the suites whose scripts hold those words
(old or new; touch narrowed to the groups whose lines hold them), plus `COPY_SMOKE` (touch `game-shelves,train-card`).
Only paint-only declarations (colours, backgrounds, shadows) in existing CSS rules: the suites naming the rules'
classes, plus `COPY_SMOKE`. Only class-scoped layout ("layout": every CSS rule changed, added or removed has, in each of
its selectors, a class outside `:not()`/`:is()`/`:has()` that isn't a utility named in more than 20 rules, like
`.chip`; inside `@media`, `@supports` or `@container` at most): the suites naming those classes, plus `LAYOUT_SMOKE`
(`SMOKE`); if no suite names them, the file's rules. `:root`, a bare element, `*`, `@keyframes`, a rule of
utilities: code. (54db7a5, `.new-game-*` only: `new-game` and the smoke, about 16 min, against style.css's 13 suites
and 72.) Anything else, or a file it can't read for sure, gets the rules. The output prints a line
for each such file. Tests: `scripts/e2e/affected.test.mjs` (real past commits). Which tier of checks a branch needs
overall: the `/check` skill.

touch and click are selected by group: `TOUCH_INPUT` (presses, holds, drags and drops), `TOUCH_TRACK` (laying track,
points), `TOUCH_TRAINS` and `TOUCH_ROUTES` (the sim, routing), `TOUCH_UI` (the HUD), `CLICK_INPUT`; a rule for a file
names the ones it exercises. Neither is run whole on a landing any more: **run them whole nightly**, `npm run
e2e:affected -- --nightly --run` (about 80 min), so what the narrowed selection leaves out is still run every day.
The estimate it prints is from `scripts/e2e/durations.json`, the one duration table (CI's too): each suite's and
group's seconds, else the suite's shared out over its groups there. A suite needs an entry: `--check` fails without
one. A changed map under `docs/agents/reports/*.txt` picks the suites whose scripts name it (`REPORT_MAPS`). The map is by hand, from what each suite's header says it drives; when you add a suite, add it to
`SUITES` and give it rules for the code it's there to cover; when you add a module, a rule saves every later branch the
core set's hour.

### Picked by coverage: what each suite ran

A code file under `src/` that some recording ran is picked by what the suites ran, not by `RULES`: the units (a
suite, or a grouped suite's group) whose recording ran one of the diff's lines.

- **Recording.** `--record-coverage` with `--run` has each suite record V8's block coverage of every page and worker
  it opens (CDP `Profiler.startPreciseCoverage`, `scripts/e2e/lib/coverage-record.mjs`, loaded with `--import` as
  `profile.mjs` is), mapped through the dev server's source maps to lines of `src/`, and those lines to the functions
  they're in (`scripts/e2e/lib/scopes.mjs`: `Economy.work`, `carAlong`, `hud.onTap`, `boot.on(resize)`, `<module>`).
  Each group of a grouped suite records alone (its suite's boot counts for every group; `groups.mjs` marks them),
  every group runs afresh (`E2E_RESUME=0`). It writes `<suite>/<group>.json` (`all.json` without groups) into
  `.git/e2e-coverage/` of the main checkout: one place for every worktree, never committed (`E2E_COVERAGE_DIR` moves
  it). `--all --record-coverage --run --jobs 4` records every suite (a few hours); the nightly
  `--nightly --record-coverage --run` keeps touch's and click's fresh. A suite on a build (`tray`, `prefetch`)
  can't be mapped to `src/`, and `webkit` has no V8 to record: `coverage: false`, they stay on `RULES`.
- **Selection** (`scripts/e2e/lib/coverage-pick.mjs`). A line of the merge base taken out or changed picks the units
  that ran it. Code put in picks the units that ran the lines either side of it in the same function. A function the
  base hadn't got picks nothing by itself: what calls it is a changed line too. Lines with no code (comments, imports
  that bind names, types) pick nothing. A recording of an older commit has its lines carried to the merge base's
  through git's diff of the two blobs; where the two differ, or the blob is gone, the recording's function names
  stand in (the units that ran that function at all).
- **Lines many suites run** (the boot, the frame, a hot path such as `Economy.work`'s yard loop: run by 35% of the
  recorded suites or more) pick the smoke set and the 3 units that ran the most of the code around them (25 lines
  either side, in the same function, a line fewer units ran counting more), not all of them: a one-line change to
  the yard loop is about 50 suites and 4½ hours of their own time otherwise. The nightly job runs every suite behind
  them. `E2E_COMMON_SHARE=1 npm run e2e:affected` picks every unit that ran such a line (`0.5`, half the suites, and so
  on).
- **Floor and fallbacks.** Any code change still gets `SMOKE`. `RULES` still pick for a file no recording ran, a new
  file, a non-code file (CSS, models, `public/`), an e2e script, and, for a recorded file, the suites and groups no
  recording has, or whose recording run failed (it may have stopped short). The comments / words / paint
  classification comes first, as before.
- **Recording is slow for some suites.** V8's block coverage counts in the bytecode, so code that runs hot runs
  several times slower: situation-help took 22 min recorded, 2 without, and history failed recorded and passes
  without. Their recordings are kept as partial (`passed: false`), and RULES pick them as well.

The output says, for each such file, how many lines changed, which units ran them, which are common, which no suite
ran, and the new functions. `--json` has it under `light` (kind `coverage`).

### Side by side: `--jobs`

`--run` runs the selection `--jobs N` at a time (default: one for every 4 cores, so 4 on a 16-core Mac; `E2E_JOBS`
sets it too). Each suite is a headless Chrome on SwiftShader and a Vite dev server of its own, about 2–3 cores while it
draws; ports are free ones, and each job slot keeps its own Vite dependency cache (`E2E_VITE_CACHE`,
`node_modules/.vite-e2e/<slot>`). `scripts/e2e/lib/parallel.mjs` does it:

- **Units.** A suite is a unit; a grouped suite whose selection is over 8 minutes is cut into `E2E_SHARD` slices (at
  most twice the jobs), each with the same `E2E_ONLY`, so touch's or draw's groups run side by side too. Slices of one
  suite share its checkpoint file (`groups.mjs` merges what the others wrote). Longest first.
- **Output.** With more than one job each unit's output goes to `e2e-out/affected-run/<unit>.log`; the terminal gets a
  line as each ends (and a failed one's last 25 lines at once). At the end, a table: each unit's result, time and pass
  line, the wall time, and the units' times added up.
- **Retries.** A unit that failed runs again on its own once the rest are done (`--retries=N`, default 1; its groups
  that passed are cached, so only the failed ones run again). A pass then is marked **flaky** in the table: a suite that
  is flaky under load either waits on wall-clock time where it should wait on game time (`testClockIn`, below), or, if
  it can't, is marked `alone: true` in `SUITES` and runs after the rest with nothing beside it.
- A unit is killed past 3× its estimate (at least 20 min).

## Pictures: `scripts/e2e/lib/shot.mjs`

A screenshot is never a check, so it must never hang or fail a suite. `shot(page, path, opts)` takes one with a
timeout (2 min) and a bound of its own past Playwright's, and on failure prints `(no picture …)` and carries on.
`quiet(page)` waits (bounded) for the page's start-up work: its tray pictures drawn and saved, then `settled()`. Use it
before a picture of a page that has only just loaded in a fresh context: it is still drawing its tray pictures, each read
back from the graphics card, and under load a frame then takes seconds. (e2e:copy-map's last screenshot waited 23–30 s
there for a frame, and ran out on a slower box after every check had passed; after `quiet` it took under a second.)

## Taps on something that pops in: `scripts/e2e/lib/still.mjs`

CSS animations only move on frames drawn, and under SwiftShader a slow WebGL frame can hold one on its first frame for
a second or more. A box read then is where the element starts, not where the finger finds it a moment later.
`still(page, selector, text)` waits until the element and its ancestors have no animation running and its box is the
same on two reads, and only then should a tap measure it. (e2e:new-game measured ☰ New game while the menu's pop-in
was held on its first frame, scaled 0.97 from the top right; the menu then came in, and the tap landed on Map seed.)

## Speed: where the time goes, and `scripts/e2e/lib/fast.mjs`

Under SwiftShader (no GPU, 4 cores) a frame of the game costs about a second on a 390×844 phone page and two on the
1200×800 desktop page: about a million triangles a frame, so it's bound by vertices more than pixels. Nearly all of a
suite's time is frames: a pointer move waits for one, `settled()` waits for animations to end, a two-`requestAnimationFrame`
wait is two. Three things made that worse than it has to be, and `lib/fast.mjs` takes each away without changing a check:

- **The test clock** (`testClockIn(browser)`): a frame's step of the world was capped at 0.1 s (and the sim at 8 ticks
  of 1/120 s: 0.067 s), so at a frame a second the sim and every animation ran at a fifteenth of real time. A laid
  line's settling took 12 s, a research a minute. In the test clock's pages (`window.__e2eClock`, read by
  `e2eMaxDt` in src/game/game.ts; never set in play) a frame's step may be up to 1 s: the same fixed sim ticks, more of
  them a frame, so game time keeps up with real time. `E2E_CLOCK=0`: as before. A suite that waits on game time
  itself (a lesson's 20 or 45 s of study) may also run it faster than real time: `testClockIn(b, { speed: 4 })`
  (e2e:research), still at most a second's step a frame. Opt in per suite, saying why, and check that nothing it
  looks at mid-way (a study counting down) is over before it looks. `E2E_SPEED=1`: at real time.
- **Moves a few to a frame** (`mouseMoves`, `touchMoves`, `inFrames`): a phone samples a finger at 120 Hz and the
  game draws 30 frames a second, so a frame's pointer event carries about four moves, the rest in
  `getCoalescedEvents()`, and the game takes every one in order (`coalesced` in src/game/interaction.ts). The helpers
  send `MOVES_PER_FRAME` (4) moves at once and await them together: the same points in the same order, a quarter of
  the frames. Stamped strokes keep their stamps. `E2E_MOVES_PER_FRAME=1`: one a frame, as before.
- **Cheaper frames where pixels aren't checked**: phone pages at a device scale of 1 (`E2E_PHONE_DPR=2`: as before;
  the layout is in CSS pixels either way), and the desktop page as "Battery saver" (`batterySaverIn`: the mobile tier,
  no ambient occlusion or depth of field, which cost a desktop frame several seconds). `E2E_SAVER=0`: high, as before.

**What boot.mjs and its defaults bought** (2026-12-10; a 4-core cloud container, two suites at once; seconds, the
mean of three or more passing runs; before = the same suite on main, one run, profiled):

| suite | before | after | groups now |
|---|---|---|---|
| water | 1151 | 995 | river, sea |
| signals | 1033 | 799 | pairs, one-way, one-way-mouse, one-way-route, forgiving |
| grand | 938 | 549 | exhibition, projects |
| seaport | 713 | 224 | all (on the test clock at 4×) |
| research | 710 | 690 | picker (246), trees (444; 487 alone) |
| wonders | 574 | 449 | summit, user-map |
| new-game | 564 | 411 | sheet, seed-water, modes (added since, about 200), water-steps, hill-steps |
| halt-names | 508 | 405 | new-game, user-map |
| sites | 463 | 482 | ruins, sandbox, phone-side, map-view, map-side, big-map |
| tutorial | 312 | 221 | desktop, phone-360, phone-667 |
| **total** | **6966 (116 min)** | **5225 (87 min, −25%)** | |

**Batch 3** (the same way, 2026-12-10/11; touch left off the test clock, as its own comment says why, and not moved):

| suite | before | after | groups now |
|---|---|---|---|
| sky | 2633 | 1108 | no-summit, older-map, summit-for-sale, summit-found, user |
| cloud | 1150 | 965 | sandbox, game-sync, game-rewards, auto, itch |
| click | 765 | 539 | its nine, as before |
| tray-shelves | 602 | 605 | phone, phone-fit, phone-360, desktop |
| depot-tracks | 454 | 265 | mill-tracks |
| station-upgrade | 329 | 117 | upgrade, moves-houses |
| kits-game | 299 | 178 | kits, dairy, next-nodes |
| tech-tree-5 | 212 | 150 | hilltop, river |
| **total** | **6444 (107 min)** | **3927 (65 min, −39%)** | |

sky's wide pages were on the high tier (ambient occlusion and depth of field) and each zoom step waited out a 60 s
settle while trains ran in view; tray-shelves now waits for a shelf's pictures to load before it measures them, where
300 ms measured few. Two more things the conversion found: on the test clock a game tip's toast comes up sooner and can
stand where a pinch goes down (sky: pinch on open map), and a train runs on while the camera glides to it (sky: pause
first, as a player's pause button does).

Where it came from: the test clock where a suite waited on game time (seaport, grand), DPR 1 and Battery saver (cheaper
frames everywhere), waits on the game's own state in place of sleeps (about 25–160 s a suite), and `viewStill` in
place of a full `settle` where trains run in view (wonders spent 206 s of its 559 in settles that ran out their 20 s).
research and sites were already on the clock at DPR 1 and gained little; research's time is its studies' game time.
Splitting doesn't shorten a full run, but CI now shards every one of these by group, and a retry reruns one group.
Two things the conversion found, worth knowing for the next one: a group run alone must set up what an earlier group
used to leave (water's sea group needed Train routes learned, and its tray turned nowhere), and a payoff measured from
where running trains have got to depends on the clock and the frame rate (signals: now from where the line began them).

To see where a suite's time goes: `E2E_PROFILE=1 npm run e2e:<suite>` (`lib/profile.mjs`) times every Playwright call
by the line of the suite that made it (inclusive up its own call chain), and prints the top lines after each group and
for the run (`E2E_PROFILE_TOP=n` lines). A helper's line (`settled`, `boot`, `drag`) shows everything through it.

## Writing a suite on `scripts/e2e/lib/boot.mjs`

New suites, and old ones as they're touched, start up through `boot.mjs` instead of their own 50–75 lines of vite,
Chromium, `check`, `settle` and `tap`:

```js
import { boot } from "../../scripts/e2e/lib/boot.mjs";
const e2e = boot("my-suite", { out: process.argv[2] });  // nothing started yet: `-- --list` starts nothing
const { check, suite } = e2e;
suite.add("first", async () => {
  const p = await e2e.page();                  // a 390×844 phone, touch, DPR 1 (`{ desktop: true }`: 1200×800, mouse)
  await e2e.openGame(p);                       // the title's first button, the coach skipped, settled
  await e2e.tap(p, ".goals-tab", "Journal");   // scrolled to, stood still (lib/still.mjs), a finger at its middle
  check("…", ok, detail);
  await e2e.idleCheck(p, "0 frames drawn idle");
  await e2e.reload(p);                         // saved on the way out (pagehide), as any reload, and Continue
  await e2e.close(p);
});
await e2e.finish();                            // the groups, "no page errors", N/N passed, exit
```

- **On by default:** the test clock, Battery saver on desktop pages, phone pages at DPR 1, the clocks held still, the
  help card seen. Turn one off (`boot(name, { clock: false })`, `dpr: 2`, …) only with a comment saying why: a check
  that looks at pixels at DPR 2, something watched mid-way through game time. `clock: { speed: 4 }` runs game time
  faster, for a suite that waits on it (say why, and check nothing it looks at mid-way is over first).
- **Waits are on the game's state**, not the clock on the wall: `e2e.until(p, fn, arg, ms)` (false, not thrown, if it
  never holds), `e2e.settle(p)` (the scene still), `e2e.frames(p, n)` (layout after a resize or a class set),
  `e2e.calm(p)` (CSS animations at rest, before a picture), `still()` before a tap. A `waitForTimeout` is left only
  where time is what's measured (an idle count's window, a held press), with a comment. No `polling: <ms>`: a page
  timer starves on a loaded runner; the default polls each frame.
- **No "(saved)" sleep before a reload:** the game saves on `pagehide`, synchronously, as a player's reload does.
- **Groups:** each `suite.add` sets up its own page, so it runs alone (`E2E_ONLY`) and CI can shard and retry it alone.
  Split a suite over 8 minutes. package.json calls the script directly; `groups: true` in affected.mjs's `SUITES`.
- **Measure it:** `E2E_PROFILE=1 E2E_RESUME=0 npm run e2e:<suite>` before and after, and run it three times.

### Prepared maps: `tools/e2e/maps/`

Set-up that isn't what a suite tests can start from a prepared Game-mode save instead of being built through the
harness each time: `await e2e.openMap(page, "city")` opens it as the dev-only `#load=` link does and waits till it's in
play with the view at rest. `npm run e2e:make-maps` (tools/e2e/make-maps.mjs, about 2 min) writes them: `starter-line`
(the starter map, Larkfield to Elderwick laid by the play-through's player, a coach train on a line), `city` (that, and
Larkfield a City ★, tiers 1-2 learned, 1 500 coins) and `late` (every research learned, every town a City ★, the land
around bought, 20 000 coins). They're in the unit save corpus, so a save version change that stops one loading fails
`npm test`: make them again. AGENTS.md's rule holds: where the player's path is the subject, the suite walks it; a
prepared map stands in only for what comes before. A suite that opens one adds itself to the `tools/e2e/maps/**` rule
in affected.mjs. (Used by: grand's `projects` when it runs alone; every group of `places`.)

## CI: the suites on GitHub Actions (`.github/workflows/e2e.yml`)

Every push to a `claude/**` branch (not one that touches only `docs/**`, unless a map suites load,
`docs/agents/reports/*.txt`) runs the e2e suites in parallel on GitHub's
runners, on **the branch merged with main**, so a green run holds for what would land. A newer push to the same branch
cancels the older run. To run it on demand: Actions → e2e → Run workflow, with `ref` (a branch or sha), and either
`suites` (the gate's form: `signals touch:blocker,defaults click:desktop`) or `all`. A push whose head commit's message has the line `[e2e all]` runs every suite too (for a release point, or
when dispatching isn't open to you), and `[e2e: signals touch:blocker]` runs just those (each on a line of its own).

The jobs:

- **plan + build**: merges main (a conflict fails here, naming the files), then `node scripts/e2e/ci.mjs plan`: the
  suites from `scripts/e2e/affected.mjs origin/main --json` plus `SMOKE` (or the ones given, or all), split into shards
  of about 9 minutes each, at most 15 (GitHub Free runs 20 jobs at once across the account; other branches and Pages share them), longest first onto the least loaded shard. A grouped suite over 8 minutes is
  split by its groups (`E2E_ONLY`); a shard's units of one suite run as one invocation. Durations are rough, from
  `scripts/e2e/durations.json`. It also runs `npm run build` (typecheck + vite) once; a shard that needs `dist/`
  (e2e:tray) downloads it instead of building.
- **shard N**: one runner a shard (4 cores, SwiftShader, Playwright's own Chromium, cached; no `apt`: the system
  packages Chromium needs that the runner image lacks, fonts mostly, come from `.deb`s cached per image version, and
  from apt only the first time on a new image or Playwright): each suite as the gate
  runs it (`npm run -s e2e:<suite>`, `E2E_ONLY=…` for groups); it passes on exit 0 and the gate's pass line. A failure
  is retried once (the groups that passed are cached, so only the failed ones run again); a second failure is real.
  A suite is killed past 2× its estimate (10–40 min).
- **unit 1/4 … 4/4**: vitest, the files dealt by measured time (`scripts/unit-shards.mjs`, `--plan 4` prints the
  shards; times in `scripts/unit-durations.json`, refreshed with `--write` from a Vitest JSON report: each unit job
  uploads its own as `unit-times-<i>`). A new file counts as the median.
- **lint**: Biome.
- **e2e**: the one check to gate on. It passes only when every shard reported and every suite passed (a flaky pass,
  green on its retry, counts as a pass and is marked ⚠️), and the unit and lint jobs passed (rows of their own in its
  table, and `jobs` in `e2e-results.json`).

**Reading results.** The `e2e` job's summary has a table: suite (and groups), result, seconds, shard. The artifact
`e2e-results` holds `e2e-results.json`: `ok`, `tree` (the tested merge's `git rev-parse HEAD^{tree}`: match it against
what you land), `sha` (the ref), `main` (the main merged in), each unit's result, seconds and pass line, and
`measured` (seconds per suite or one-group unit: `node scripts/e2e/fold-durations.mjs <e2e-results.json>...
[--dry-run]` folds them into `durations.json`, the median of several runs, when the shards drift out of balance). A failed shard uploads `e2e-logs-<N>`: `e2e-logs/<suite>.log` (both attempts) and `e2e-out/` (screenshots).
In the shard's own log each suite is a folded group; a failed one says `::error::<unit> failed twice`.

Locally: `node scripts/e2e/ci.mjs plan --pretty [--all | --suites "…"]` prints the shards without running anything.

## The debug handle (`window.woodrail`)

The suites drive the game through `window.woodrail`: the `Game` itself with what `boot()` adds (the HUD, the
interaction, `progress()`, `mode()`, `learn`, …), made by one function, `installDebugHandle` in
`src/debug/debug-handle.ts`, whose `DebugHandle` type lists it. A script can name the type through JSDoc:
`/** @type {import("./lib/woodrail").DebugHandle} */` (`scripts/e2e/lib/woodrail.d.ts`).

`npm run check:handle` (also in `npm run e2e:affected -- --check` and CI's lint job) checks every `woodrail.…` path the
scripts in scripts/e2e and tools/e2e use against that type, in a couple of seconds: a rename in `Game`, `Interaction` or
`Hud` that breaks a suite fails there, naming the script and line, not in a 40-minute run. A private member a suite
reads counts; a union's (`interaction.mode`) kinds' members all count. Paths the game has never had (a suite's
`hud.closeCards?.()`, a no-op) are listed in the check's `NEVER_THERE` with why; one put right comes off the list.
A name that holds the handle or a path on it is followed in its scope (`const w = window.woodrail; w.hud`, `const it =
w.interaction; it.blockMessage(r)`, `const { interaction } = window.woodrail`), so a method moved out of `Interaction`
fails here, not in CI's e2e. Not seen: a name set from a call or an index (`const s = w.debugState()`), or one passed
to a function. A suite's own scratch on the handle, or on anything under it (`hud.__wyeSpy`), goes under a name
starting `__` (`__toasts`, `__asked`), and isn't checked.
