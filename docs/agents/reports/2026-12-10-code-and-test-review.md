# Code and test review: what to improve, ranked (2026-12-10)

Branch `claude/code-test-review` from main `54db7a5`. A review, not a change: no product code is touched. Two small
measurement scripts are added (`tools/unit-times.mjs`, `tools/ci-times.mjs`); everything else here is findings.

Sizes: **S** under a day, **M** one to three days, **L** a week or more. "Measured" means run for this report on a
4-core cloud box (about half the speed of the box the routing step reports used: `bench:tick`'s dandelion is 443–530 µs
a tick here, 261–278 there); "read" means found in the code and not timed.

Two other branches are in flight and this report steers round them:

- `claude/routing-step-6` (so far `src/economy/sections.ts` +463, `routing/scenarios.ts`, `routing/shadow.ts`, a new
  test). Nothing below asks for a change in `sections.ts`, the router or the dispatcher before the step it belongs to;
  each finding in that area says which step deletes or rewrites the code.
- `claude/e2e-affected-fast` (not on main: `e2e:affected` picked by recorded V8 coverage instead of by file, suites
  side by side with `--jobs`). It replaces the per-file `RULES` for code under `src/`, so the hub-file fan-out (T9)
  should not be reworked by hand; it does not cover CSS (T3), the CI workflow (T1, T2, T5) or the suites' own cost (T6).

## Top 10

| # | Finding | Evidence | Size | Risk |
|---|---|---|---|---|
| 1 | **T1. The `e2e` check is green when unit tests or lint fail** | `e2e` job `needs: [plan, shard]` only; 2 of the last 50 runs were green at the gate with a unit job red | S | low |
| 2 | **T2. Every e2e shard runs `apt` (`playwright install --with-deps`)** | 443 shards: median 18 s, 15 over a minute, max 21.8 min, one shard failed on it; 225 runner minutes | S | low |
| 3 | **T3. A CSS layout change picks the whole `style.css` fan-out** | `54db7a5` (only `.new-game-*` rules): 13 suites, 72 min estimated, 69 min run; one suite names those classes | S–M | low–med |
| 4 | **P1. A sixth of the sim tick is depot and contact checks the routing redesign won't touch** | warehouse map, 18 trains: `depotCap` 11.8%, `resolveContacts` + `followCap` 11.4%, GC 6.0% of the tick | S–M each | med |
| 5 | **T4. One unit test file is 18% of the suite; CI's unit shards are 2.5× uneven** | `sections-qa.test.ts` 554 s of 50.7 min; `unit 1/4` median 482 s against 197 s for `3/4` | S | low |
| 6 | **C1. The routing stack is wired twice, by hand: `Economy` and the test harness** | ~120 lines copied; already drifted (`speedCap`, the dispatcher's `route`, a shared global) | M | med |
| 7 | **T5. Nothing is scheduled: no nightly, no fuzz, no perf check, no flake record** | no `schedule:` in any workflow; the 12-09 flake hunt scraped 131 runs by hand | S | low |
| 8 | **T6. No shared e2e boot; 84 of 108 scripts off the test clock, 63 at DPR 2** | 104 scripts each start vite and Chromium; 705 fixed sleeps; 87 suites are one group | M–L | med |
| 9 | **P2. Autosave serialises and writes the whole world every 5 s, paused or not** | `setInterval(save, 5000)`, gated only on `playing`; budget 19 ms a save on warehouse at 4× | S | low–med |
| 10 | **C2. One "why is this train waiting" type before routing step 8** | four wait types read by five consumers (`engine-status.ts` alone reads 9 `sections` members) | M | med |

Then, in order: P3 (placement checks scan every piece on each pointer move), C3 (`main.ts` is one 5,124-line
function), T7 (report maps under `docs/` are test inputs ignored three ways), T8 (two duration tables that disagree),
C4 (cheap dependency edges), C5 (the debug handle), P4–P7, T9–T11, C6–C8.

What a contributor should run for which change is in the `/check` skill and stands; the changes that would move its
numbers are T3 (copy and layout tier: 72 → about 15 min), T4 (unit: see below) and T6.

---

## 1. Tests

### How long things take today (measured)

**Unit suite** (`npx vitest run --reporter=json`, then `node tools/unit-times.mjs`): 491 files, 8,739 tests (8,616
passed, 123 skipped). Wall time **20.0 min** on this box, run twice (19.7 and 20.0; the second with nothing beside it, its files' times 52.6 min: the figures below are the first run's). The files' own times add up to **50.7 min**; 4 cores can't do better
than 12.7 min, and no better than the slowest file.

| | min | share |
|---|---|---|
| `src/routing` (cases ×16 files, harness, fuzz, signal tests) | 18.5 | 36% |
| `src/economy` (`sections-qa`, `sections-memo`, `sections`) | 12.3 | 24% |
| `src/play` (bug maps, balance, grand tour, play-through) | 12.2 | 24% |
| `src/game` | 4.4 | 9% |
| everything else (337 files run in under a second each: 70 s together) | 3.3 | 7% |

The ten slowest files are 47.5% of the time, the top 40 are 84%. Nearly all of it is the sim ticking with the
invariants on: the suite is as fast as the tick is (P1).

| File | Time | |
|---|---|---|
| `src/economy/sections-qa.test.ts` | 554 s | 18.2%; one `describe` ("B2/B3 park cases") is 535 s; B4 alone 155 s, B5 84 s |
| `src/play/bugmaps/bugmaps.test.ts` | 179 s | 14 maps in one file |
| `src/play/bugmaps/warehouse-full-hint.test.ts` | 146 s | 2 tests |
| `src/economy/sections-memo.test.ts` | 108 s | every kept answer checked against a fresh one |
| `src/routing/harness.test.ts` | 98 s | 982 tests |
| `src/play/bugmaps/sprocket-farm.test.ts` | 80 s | |
| `src/play/grand-tour.test.ts` | 75 s | 1 test |
| `src/routing/harness-fuzz.test.ts` | 70 s | |
| `src/play/balance.test.ts` | 70 s | |
| `src/sim/grade-guard.test.ts` | 65 s | 2 tests |
| the 16 `routing/cases/cases-*.test.ts` | 38–52 s each | 11.6 min together, already split 8 + 8 |

**CI** (`node tools/ci-times.mjs`, the last 50 finished runs of `e2e.yml`):

- e2e minutes a run, added over its shards: median **189**, p90 358, max 554. The longest shard's e2e step, which is
  what a run waits for: median **26.3 min**, max 69.
- Unit shards (`vitest --shard=i/4`): `1/4` median **482 s** (max 772), `2/4` 238, `3/4` 197, `4/4` 294. Added up,
  a median 21 min.
- `plan + build`: about 30 s (`tsc` and the vite build are 3–5 s together). Not a cost.
- Failed steps, counted: the merge with main 17 jobs (real conflicts), `plots-ready` in 9 failed shards (the flake the
  12-09 report fixed), `feature-tips` 2, the rest one or two each.

**E2E suites** (`scripts/e2e/durations.json`): 98 suites, **771 min**; 24 over 8 min. draw 90, sky 52, touch 40, click
40, sites 37, cloud 20, water 20, grand 20, signals 17, new-game 15.

### T1. The `e2e` check passes when unit tests or lint fail (S, low risk) — do first

- **Where:** `.github/workflows/e2e.yml`, job `e2e`: `needs: [plan, shard]`. `unit` and `lint` are siblings.
  `docs/agents/e2e.md` ("CI") calls `e2e` "the one check to gate on".
- **Evidence:** run 48393600540 (`claude/routing-step-5`, `1e5b796`): `unit 3/4` failed (`harness-fuzz`'s heldFree
  list), job `e2e` **success**. `tools/ci-times.mjs` counts 2 such runs in the last 50. The run as a whole shows
  failed, so someone reading the run sees it; a gate that reads the `e2e` check, or `e2e-results.json`'s `ok`, does not.
- **Change:** `needs: [plan, shard, unit, lint]`, fail the job when either's `result` isn't `success`, and add a
  unit and lint row to `ci.mjs summary` and `e2e-results.json`.
- **Risk:** none to the game. A branch that was "green" with a failing unit shard turns red, as it should.

### T2. `playwright install --with-deps` runs `apt` on every shard (S, low risk)

- **Where:** `e2e.yml`, job `shard`, step "Playwright's Chromium (download skipped when cached)". The browser is cached
  (`pw-Linux-1.64.1`, 280 MB, restored in 5 s); `--with-deps` still runs `apt-get update` and installs fonts and
  libraries each time.
- **Evidence (measured, 443 shard jobs):** median 18 s, p90 33 s, **15 over a minute, max 1,305 s**; 225 runner
  minutes over 50 runs. Run 48348787031: shard 1 spent 783 s there ("Fetched 36.0 MB in 12min 47s (46.9 kB/s)") and
  shard 2 120 s; shard 5 **failed** on it (`E: Unable to locate package fonts-unifont … Installation process exited
  with code: 100`), which failed the run with every test that ran passing. A slow mirror also eats into the shard's
  85-minute budget and the retry's deadline.
- **Change:** install the system packages only when they're missing. Either `npx playwright-core install chromium`
  (no `--with-deps`) when the cache hit, with one cheap probe that Chromium starts (`chromium --version` through
  playwright-core, falling back to `--with-deps`), or cache the handful of `.deb`s. The runner image already carries
  Chrome's libraries; what `--with-deps` adds on it is mostly fonts.
- **Risk:** a missing font changes text widths, and several suites check that labels fit at 360 px. Do it on a
  branch with `[e2e all]` and compare `locked`, `new-game`, `phone-room`, `tray-shelves` before trusting it; if
  widths move, keep one pinned font package and install just that.

### T3. A CSS layout change selects the whole `style.css` fan-out (S–M, low–medium risk)

- **Where:** `scripts/e2e/lib/diff-kind.mjs:214-224` (`classifyCss`), `scripts/e2e/affected.mjs:223` and `style.css`
  listed again in the feature rules at `:314`, `:386`, `:449`, `:457`, `:459`.
- **Evidence (reproduced: `node scripts/e2e/affected.mjs 54db7a5~1`):** the head commit, "New game: every chip's
  name fits it", changes only `.new-game-*` rules. It is classed `code` because a rule was added or removed
  (`if (!da || !db) return { kind: "code" }`) and because the declarations aren't paint. So it gets every rule that
  names `src/style.css`: SMOKE, `TOUCH_UI`, names, locked, focus-ring, phone-room (35 min), learn-more and
  situation-loops (10), lines-here, wonders, yard-machines, power: **13 suites, "roughly 72 min"**. CI ran it as 8
  shards, 69 min of e2e (run 48459924774; 16.3 min wall, held by `new-game`'s 15 min). Only
  `tools/e2e/new-game.mjs` names those classes: the right pick was `new-game` plus the copy smoke, about 15 min.
- **Change:**
  1. A third light kind, `layout`: every changed, added or removed rule is class-scoped (no bare element, `:root`,
     `*`, or a size custom property; `@media` wrappers allowed). Pick the suites whose scripts name those classes,
     plus `COPY_SMOKE`, plus one fit check.
  2. Narrow the class match for paint too: `.chip.new-game-step` adds `chip` today, which 30 suites name. Use a
     compound selector's rarest class, and drop a class that appears in more than about 20 CSS rules (it's a
     utility: fall back to the rules).
  3. The fit check: `scripts/e2e/phone-audit.mjs` exists and maps to no suite. Make it one (no element spilling its
     parent at 360, 390 and on its side, over the title, the new-game page, the tray, a card, ☰), a few minutes, so a
     layout change that moves a neighbour is still caught.
  4. Take `src/style.css` out of the five feature rules; add `54db7a5` to `scripts/e2e/affected.test.mjs`.
- **Size / risk:** S for 1, 2 and 4; M with the fit suite. The risk is a layout change breaking a screen whose suite
  doesn't name the class; the fit suite and the nightly run (T5) are the nets. `claude/e2e-affected-fast` keeps
  diff-kind as its first step, so this lands on top of it without conflict in idea; rebase on it rather than race it.

### T4. One file is 18% of the unit suite, and CI's unit shards are uneven (S, low risk; after step 6)

- **Evidence (measured):** `src/economy/sections-qa.test.ts` is 554 s of the files' 50.7 min, 535 s of it in one
  `describe`. A file runs on one worker, so it is the floor under the suite's wall time, and whichever CI shard holds
  it is the slow one: `unit 1/4` median 482 s against 197–294 s for the others. `vitest --shard` deals files by
  name, not by time. Split by time, four shards would be 12.7 min each of local time (`tools/unit-times.mjs` prints
  it), with that one file alone at 9.2.
- **Change:**
  1. Split `sections-qa.test.ts`'s park cases into three or four files (B4; the two B5 sweeps; the random put-downs;
     the rest), their shared builders in a `sections-qa-kit.ts`, as the routing cases are split eight ways.
     `bugmaps.test.ts` (179 s, 14 maps) the same, by `import.meta.glob` halves.
  2. In CI, either six shards or a split by time: a committed `scripts/unit-durations.json` written from the JSON
     report, and `ci.mjs` dealing files longest-first as it does for the e2e suites.
- **Expected:** CI's slowest unit shard from about 8 min to about 5.5 (the sum over four); locally the wall time
  bounded by 4 cores, not by one file.
- **Risk:** none to what's tested if the tests move unchanged. **Wait for step 6:** these tests exercise
  `clearCap`, loose and foreign trains, which step 6 deletes, so the file will be edited on that branch. Split it the
  day step 6 lands. The CI split by time conflicts with nothing and can go now.

### T5. Nothing runs on a schedule, and flakes aren't recorded (S, low risk)

- **Evidence (read):** none of the four workflows has `schedule:`. "Run them whole nightly" (`docs/agents/e2e.md`)
  is an instruction to whoever remembers. `perf:check`, `perf:memory`, `fuzz:long`, `balance:sweep`, `jams --check`,
  `GOALS_LONG=1` and `e2e:affected -- --check` are in no workflow. A suite that passed on its retry is marked only in
  that run's artifact (kept 30 days): the 12-09 flake report had to scrape 131 runs through the REST API, with no
  script kept.
- **Change:** one `nightly.yml`: on main, `ci.mjs plan --all` (771 min over 12 shards is about 65 min wall), plus
  `e2e:affected -- --check`; weekly, `fuzz:long -- --seeds 40 --seconds 600`, `jams -- --check`,
  `balance:sweep -- --to 40`, and `perf:check` (it already says which budgets it skips with no GPU). Each night's
  `summary` appends the flaky and failed units to a JSON kept on a `ci-data` branch (or as an artifact the next night
  downloads); `tools/ci-times.mjs` is a start on reading the history back.
- **Why it matters beyond tidiness:** narrowing what a branch runs (T3, the coverage branch) is only safe if the
  whole set still runs daily, and `open-harbour` (a goal on the allowlist's long part, minute 257, `GOALS_LONG=1`) is
  checked by nothing today (T10).
- **Risk:** runner minutes only: a nightly `--all` is about 13 runner hours.

### T6. The e2e suites share no boot, and most don't use the speed levers (M–L, medium risk)

- **Evidence (read, by a scan of the 108 scripts):**
  - 104 scripts each call vite's `createServer` and `chromium.launch`; `durations.json` charges 30 s a suite for it,
    about 50 min of a full run.
  - `check` is defined in 101 files, `settle` in 72, `tap` in 33, `idle` in 24, `enterGame` in 11
    (`tools/e2e/civic.mjs:1-75` is typical: 75 lines of boot and its own stillness loop).
  - 24 use the test clock (`testClockIn`). Not on it: touch, click, grand (20 min), new-game (15), signals (17),
    cloud, tutorial, halt-names, depot-tracks, kits-game. 63 hardcode `deviceScaleFactor: 2`; 9 use the DPR-1 knob.
    The flake report names DPR 2's seconds-long frames as the common cause.
  - 705 `waitForTimeout` calls in 90 files (grand 48, map-sites 36, research-picker 35, signals 31); 35 files still
    poll on a page timer (`polling: <n>`), the starved pattern the flake report fixed elsewhere (wonders 10,
    research-picker 9, secrets 7). `still()` is used in 11 files; 86 measure a box raw before tapping it.
  - 87 suites are a single group `all`: a retry, and a resume after a kill, reruns the whole suite (grand and water
    20 min, new-game 15), and CI can't split them across shards (new-game alone held the CSS run's wall time).
  - No "a line with a train on it" fixture: 59 files build one through the harness, 58 call `learn(`; 12 load a
    prepared map by `#load=`.
- **Change, in this order:**
  1. `scripts/e2e/lib/boot.mjs`: the server, the browser with the test clock, Battery saver and DPR 1 **on by
     default** (a suite opts out, saying why), `check`, `tap` through `still`, `idle()` and `finish()` holding the
     three checks nearly every suite repeats ("0 idle frames" in about 61 files, "kept after a reload" in about 36,
     no page errors in 104).
  2. Move the ten slowest suites onto it and split each over 8 min into groups; measure each with
     `E2E_PROFILE=1` before and after.
  3. Two or three prepared saves (the starter map with a line and a train; a mid-game city; a late map) for set-up
     that isn't the thing under test. AGENTS.md allows the shortcut for exactly that.
- **Expected:** `docs/agents/e2e.md` ("Speed") says what the levers bought the suites that have them (without the
  test clock the sim runs at a fifteenth of real time under SwiftShader); the suites named above are a quarter of the
  771 minutes. Not measured here: time one suite first (grand is the best candidate: 20 min, 48
  sleeps, no clock).
- **Risk:** a suite that looks at something mid-way through game time (a countdown) breaks on a faster clock; the
  doc already says to check that per suite. Changing 100 scripts at once is how flakes arrive: convert a few at a
  time, each run three times.

### T7. Maps under `docs/agents/reports/` are test inputs that three filters ignore (S, low risk)

- **Evidence (read):** seven suites read maps from `docs/agents/reports/*.txt` (halt-names, lines-here,
  line-details, plots-ready, shadow-pan, research-wide, line-sheet-shots). Those paths are in `IGNORE`
  (`affected.mjs:153`, checked before `RULES`, so the rules at `:187` and `:386` that name them never fire), left out
  of `sourceKey()` (`groups.mjs`: `docs/**` isn't in the cache key, so a changed map is a "cached pass"), and under
  the workflow's `paths-ignore: docs/**` (a push that only changes one runs nothing).
- **Change:** move the maps the suites load to `tools/e2e/maps/` (the unit corpus can read them from there too), or
  exempt `docs/agents/reports/*.txt` in all three places. While there: `sourceKey` also leaves out the knobs that
  change what a pass means (`E2E_CLOCK`, `E2E_SPEED`, `E2E_PHONE_DPR`, `E2E_CPU`): add them to the key.

### T8. Two duration tables that disagree (S, low risk)

- **Evidence (read):** `SUITES.minutes` in `affected.mjs` (the local estimate) and `scripts/e2e/durations.json`
  (CI's shard balance): new-game 8 against 15, water 8 against 20, grand 6 against 20, research 3 against 12.4, kits
  12 against 3.7. lines-here, plots-ready, shadow-pan and line-details have no entry and get the 300 s default and a
  10-minute kill (the file's own notes record four timeouts from just that). `ci.mjs:205` kills at 2× the estimate,
  10 to 40 min; `e2e.md` says 2.5×, 15 to 55.
- **Change:** one table (`durations.json`), `e2e:affected -- --check` failing on a suite without an entry, and a
  script that folds `e2e-results.json`'s `measured` back in (the nightly can do it).

### T9. Hub files named in feature rules (leave to the coverage branch)

One line changed in `src/track/kits.ts` selects 16 suites (189 min), `src/economy/economy.ts` 26 (151),
`src/ui/hud.ts` 23 (136), `src/main.ts` 20 (111), `src/sim/sim.ts` 11 (106): `main.ts` is named in 18 rules,
`hud.ts` in 12, and `affected.mjs:312` sends `goals.ts` or `tray-catalogue.ts` to ten whole suites. This is what
`claude/e2e-affected-fast` replaces with recorded coverage by function; don't hand-tune the rules meanwhile. Two
things it leaves: `src/track/**` and `src/landscape/**` pull draw (90 min) and sites whole where groups would do, and
68 files under `src/wiki/` match no rule and get the smoke set.

### T10. Player paths with no test of the payoff (M–L)

- **The goals allowlist** (`src/play/balance.test.ts:215-225`): `build-summit` and `ship-abroad` are deferred to
  e2e:wonders and e2e:water, which set up by `#load=` and state writes rather than the player's path end to end;
  `open-harbour` is reached only at minute 257 of the long part, which runs only with `GOALS_LONG=1`, which nothing
  schedules. Put the long part in the weekly job (T5).
- **Late-game places with no e2e naming them** (a grep of the 126 research rows against the suites; a heuristic):
  fire station, police, hospital, museum, cinema, theatre, funfair, stadium, golf, swimming, sports field, beach,
  the second and third tiers of harvesters, sawmills, quarries and mills, boilers, study hall. `e2e:civic` covers the
  town hall and the park. The restored-farm bug AGENTS.md cites is this shape. One table-driven suite ("each place:
  offered, paid, its goods brought by train, it stands, its effect") would cover the lot; the unit play-through is
  the cheaper place for the tiers.
- **Platforms:** every suite runs Chromium; nothing runs in WebKit, though the game is played on iPhones (a tester's
  report shaped `e2e:phone-room`). Playwright's WebKit on the touch smoke groups would be a start, software GL permitting. Only
  `e2e:tray` and `prefetch` run on a production build; nothing loads the itch zip or the native page
  (`src/native/entry.ts` gets saves back before the game reads them: a boot smoke on `build:native`'s output is
  cheap). Old saves are covered by the unit corpus, not in a browser, which is the right place.

### T11. Smaller test findings

- **Vitest's module runner costs the sim tests about a third** (measured: the same 120 s of ticks on
  dandelion 579 µs a tick under vitest against 443 as `bench:tick`'s bundle; issue-31 181 against 131).
  `bench/vite.config.ts` says as much. With 85% of the suite ticking, running the heavy files against a prebuilt
  bundle would save perhaps 10 min of the 50. M, and fiddly (mocks, source maps); T4 and P1 are cheaper for the same
  minutes. Noted so nobody is surprised that a tick optimisation shows smaller in `npm test` than in the bench.
- **Docs say ~6 and ~12 min for `npm test`** (`check` skill: "~6 min"; its sample hand-over: 6,136 tests, 5m41s).
  It was 20 min here for 8,739 tests, twice. The files' times over the wall time is 2.6, on 4 cores: part is the
  tail (the last 10 min is `sections-qa` alone on one worker: T4), part may be Vitest's worker count (not checked:
  try `--maxWorkers=4` and compare). Say "12–20 min on a 4-core box" in the docs.
- **A new file under `tools/` that isn't an e2e script is "unmapped"** and gets the smoke set (this branch's two
  scripts do). `IGNORE` lists such tools one by one; a `tools/*.mjs` entry would do.
- **`.e2e-cache` isn't kept between CI jobs**, so "Re-run failed jobs" reruns a whole shard, not its failed groups.
  An `actions/cache` keyed on the merged tree would fix it. S.
- **Duplicated checks:** `feedback` and `tight-curves` run in both touch and click; touch's `route-ux` groups
  overlap `e2e:routes-ux`; slips, double three-way and turntable taps overlap `tray:track-pieces` and `e2e:decks`.
  Worth a look once coverage recordings exist: they will show which groups run the same functions.

---

## 2. Code: performance

### The sim tick, measured

`npm run bench:tick`, then `node --cpu-prof dist-bench/tick.js` on the two heaviest maps (120 s of game time each,
no invariants). This box is about half the speed of the step reports'.

| Map | Trains | µs a tick | A second of game at 1× |
|---|---|---|---|
| `tools/perf/maps/warehouse.txt` | 18 | 1,216 | 146 ms (15% of a core here; a phone a few times slower, and 3× time triples it) |
| dandelion-red-signal | 9 | 443–530 | 53–64 ms |
| the other eight bug maps | 1–5 | 9–191 | |

Where the warehouse tick goes (inclusive share of the profile; dandelion's in brackets):

| Part | Share | Whose |
|---|---|---|
| `Sections.cap` → `capWith` → `capIn` → `line`, `follows`, `hasRoom` | 34.0% (34.9%) | redesign: step 6 deletes `clearCap`, `capWith`, `follows`, `circling`; step 7 deletes `Sections.cap` |
| `signalCap` → `redAhead` → `redFor` → `callOn` | 19.4% (26.8%) | redesign: step 7 deletes `signalCap` |
| `depotCap` → `depotCapIn`, `depotUnder` → `undone` → `serviceNeeded` → `needsService` | **11.8%** (4.9%) | economy: stays |
| `resolveContacts` 6.5% + `followCap` 4.9% (with `endFace`, `hitsSide`) | **11.4%** (about 4%) | the safety net: spec §3.14 keeps both |
| garbage collection | **6.0%** (8.4%) | everyone's |
| `updateSignals` | 2.7% (2.7%) | step 4 rewrote it |
| `Router` (`steerTrains`, `tickRouted`) | 5.4% (5.3%) | step 7 folds the locks in |

So over half the tick is code the redesign deletes in steps 6 and 7: **don't optimise it now**, and expect the tick to
drop when it goes (the step-7 report should show `bench:tick` before and after, and tighten `jsPct` budgets). What's
left for now is P1.

### P1. The tick's depot and contact checks (S–M each, medium risk) — outside the redesign

1. **`Economy.depotUnder`** (`src/economy/economy.ts:3436-3455`, from `depotCap` in `capFor` at `:3460`): for every
   powered train, every tick, while a bogie is on a depot's piece, `train.cars.some((c) => undone(d, c.id))` asks
   `serviceNeeded` of every car, through a closure made per call. **8.9% of the warehouse tick** (`undone` 8.6%,
   `serviceNeeded` 7.9%, `needsService` 6.9%, `loadKind` 4.6%). The answer changes only when the depot's piles, the
   train's loads, its service record or its stops change. *Change:* keep it per train, keyed by (depot, the depot's
   pile version, the train's load version, the service's phase), as the `needsService` memo already does a level
   down; a plain loop, and an early return when no bogie's piece is in `byPiece`. Guard it the way the other memos
   are (`ECONOMY_MEMO` verify in `sections-memo.test.ts`). S–M.
2. **`Sim.resolveContacts` and `followCap`** (`src/sim/sim.ts:2760`, `:2825`; `endFace` `:2743`, `hitsSide` `:3059`):
   all pairs of trains each tick, each pair computing both end faces afresh. **11.4% of the warehouse tick** with 18
   trains, and it grows with the square of the trains. *Change:* each train's two end faces kept where
   `refreshWorld` already runs (and on couple, flip, turn, rerail), and a distance reject (front face to the other's
   nearest bogie against its length plus reach) before the side loop. S–M; the risk is a stale face, so verify
   against the fresh one under a flag in the fuzz first.
3. **Garbage: 6–8% of the tick.** Per routed train a tick, in the economy (read): template-string keys in
   `turnAtLineEnds` (`economy.ts:4671`) and `skipShort` (`:4587`), closures in `advanceRoutes` (`:4838`, `:4843`) and
   `depotUnder`, `cars.some` in `capFor`. In sections, `netLines` makes a `Set` and an array a tick (step 7's). In the
   sim, `redAhead` copies a cursor per train (`const c: Cursor = { ...train.bogies[0] }`, `sim.ts:2508`; a scratch
   cursor is a one-line change, though step 7 deletes the caller). *Measure with* `node --heap-prof dist-bench/tick.js`
   before and after. S.
4. **`Economy.tick`'s depot loop** (`economy.ts:4162-4184`, `working` at `:2312`): every depot every tick with
   `for…in` over a recipe and `CARGO[k]` lookups; `workingFor` is 4.1% inclusive on warehouse. Recipes precompiled to
   index arrays at load. S, exact.

- **Expected together:** 15–20% of the tick on a late map now, and more as a share once steps 6–7 remove the caps
  (then these are most of what remains). The unit suite gets the same gain on four-fifths of its time.
- **Not worth it (measured):** `getPieceDef` reads as hot in the browser profiles of 12-08 (first by self time in the
  "away" table), but is 0.8% self in the tick bench. Storing the def on `PlacedPiece` touches 372 call sites: only if
  a browser profile after steps 6–7 still shows it.
- **Done (claude/perf-p1), measured:** results identical to main in both modes (routing cases, fz40, jams 24×3,
  balance sweep 0–40, sections-memo with the kept faces verified; the fuzz run with `MEMO_VERIFY=1`).
  - Item 2 (kept faces, box reject): `resolveContacts` + `followCap` 12.0% → 2.6% of the warehouse tick; `Math.hypot`'s
    garbage 312 → 6 MB per 30 s of game.
  - Item 3: the listed sites' garbage mostly gone (`depotUnder` 45 → 0 MB, `waitsForLoad` 18 → 4, `turnAtLineEnds`
    10.5 → 4.5, `advanceRoutes` 19.5 → 11, per 30 s of warehouse).
  - Item 4: recipes' cycles by index (`CYCLES`); `Sections.workingFor` is in sections.ts, left for step 6.
  - Item 1: plain loops only, no change (14.4% → 14.2%). The memo suggested above isn't exact: `needsService` reads
    other depots' piles (`roomAhead`, `townWantsAhead`), the game's callbacks (`accepts`, `owes`, `reserved`,
    `shopKeeps`) and riders waiting, none of which a depot's pile version and the train's load version cover (piles
    are written from src/game too); and `passOf` records a train's on-board count the first time it's asked, so a
    skipped call can move that record. A real gain there needs a version every pile writer bumps.
  - The warehouse tick (`bench:tick`, this box noisy to ±10%): 12–22% less over interleaved runs (pinned to one core,
    best of 8: 1,669 → 1,396 µs); dandelion and the small maps within noise. In the browser (`perf:check --maps
    warehouse`, one run each): fast `jsMsPerFrame` 63.5 → 61.6, `simMs` 22.6 → 21.0: budgets left as they are.

### P2. Autosave runs every 5 s whatever happened (S, low–medium risk)

- **Where:** `src/main.ts:1635` `setInterval(save, 5000)`; `save` (`:1543`) returns early only for `!playing ||
  switching`. Each run: `serializeWorld` over the whole world, `autosaveGame` (`src/persist/startup.ts`) reading the
  stored save back from `localStorage` for the write guard, `JSON.stringify`, `setItem`, the session and the
  progress (stringified a second time for its signature).
- **Evidence:** the budgets allow 19 ms a save on warehouse and 6 on a fresh map at 4× CPU
  (`tools/perf/budgets.json`, `*.ops.autosave.avg`): a dropped frame every five seconds on a late map, running or
  paused. AGENTS.md: "Not while paused or idle … no saving what hasn't changed." Not timed for this report.
- **Change:** skip when paused and nothing has called `scheduleSave` since the last write; skip `setItem` when the
  text equals what the guard last wrote; mark the guard stale from a `storage` event rather than reading the save
  back each time; stringify progress once. Running, the trains' positions do change, so the 5 s stays there.
- **Measure:** `*.ops.autosave.avg` and `node tools/perf/idle-states.mjs` paused. **Risk:** the write guard's
  other-tab detection (`e2e:save-safety`, `e2e:lost-save`, `e2e:saves` are the nets).

### P3. Placement checks scan every piece on each pointer move (M, low risk)

- **Where (read):** `src/track/overlap.ts:156` `findOverlap`, `:192` `lowCrossings`, `:206` `crossesLow`, `:45`
  `footprint` (its cache key a template string built per piece per call); called one after another by `trackBlock`
  (`src/game/track-rules.ts:33`), per pointer move while dragging and per candidate piece of a drawn line
  (`draw-hand.ts:784`, `draw-junctions.ts:297`). On warehouse (696 pieces) that is two to four full scans a check.
  `findSnap` already uses the layout's spatial hash; these don't.
- **Evidence:** the budget for a tray drag's pointer move is 43 ms p95 on warehouse and 61 on a fresh map, throttled
  (`*.ops.trayDrag.pointermove.p95`): the largest allowed cost of any pointer path, against AGENTS.md's "a few
  milliseconds on a phone". Which part of it is `trackBlock` isn't measured: `bench/track.bench.ts` has only
  `findSnap`. Add `findOverlap` and `trackBlock` cases there first.
- **Change:** a `queryPieces(x, z, reach)` on `Layout` over the same hash, the footprint cache keyed by the def
  object, the candidate's own footprint hoisted out of the loop; lowest id first so the piece it names is unchanged.

### P4. Depot piles placed again on every tick a train moves (M, medium risk)

`src/render/depot-view.ts:2302-2316` (`placeAll = trainsMoved || …`), `placeAll` at `:2425`, `drawUnits`
`:2711-2740`; `docs/agents/perf.md` lists it as left ("the depots' piles are placed again on every frame a train
moves"). Every pile of every site is composed again though only wagon loads moved, and each drawn frame makes a
typed-array view per unit. The 12-08 idle-CPU report's tables have `placeAll` at about 4 ms a second of self time at
4× (ninth to twelfth by self time), with `drawUnits` beside it; its inclusive cost isn't given there, so measure before
starting. *Change:* piles
as a prefix of each kind's buffer with a watermark, a trains-only update rewriting only loads and cranes, and only on
frames that are drawn. *Measure:* `idle-states.mjs` running and away.

### P5. Where the ArrayBuffers are (a measurement task, then S–M)

`tools/perf/memory-budgets.json`: on the phone tier the page holds **133.3 MB of ArrayBuffers** against 52.2 MB of
geometry on the GPU. One CPU copy of every vertex wouldn't reach that. `gpuOnly(` is called in `landscape-view.ts`,
`depot-view.ts:1598`, `ruins-view.ts:153` and the track merges only; not in `industry-dressing.ts`,
`touches-view.ts`, `crossings-view.ts`, `tunnels-view.ts` or `train-models.ts` (some of those are raycast, so
`pickable`). The module-level track caches (`src/render/track-view.ts:43` `geometryCache`, `casters`, `farVersions`,
`standIns`) are keyed by type, levels, floors and open ends and never evict, across edits and across a switch of game.
*First:* `node tools/perf/memory.mjs` and `heap-growth.mjs` name the holders; then fix the top two.

### P6. Four ambient views test the frustum twice a frame (S, low risk)

`boats-view.ts:172`, `ferries-view.ts:114`, `river-boats-view.ts`, `road-vehicles-view.ts` each build their own
`Frustum`, `Matrix4` and `Sphere` a frame and then also ask `AmbientEye`, whose `sees()` does both. Forty lines and
four matrix products a frame to delete; small, but it is the rule AGENTS.md states.

### P7. Checked and fine

`Sim.tick`'s skeleton (signals stamp-gated, scratch cursors in `crossCap` and `aheadOnTrack`), `Router.tick` (steers
every 8 ticks), `Game.frame` (version-gated; its unconditional allocations are a closure, `drainEvents`'s array and
`listen()`'s tuples per joint event at `main.ts:5107-5113`), `TrainView.update` (skips unmoved cars), the delivery
logs (capped), `findSnap` (spatial hash). Not read: the ~35 `show*()` HUD calls in `onFrame`, `draw-path.ts`,
`route-view.ts`.

---

## 3. Code: structure

### C1. One place that wires the routing stack (M, medium risk; between step 6 and step 7)

- **Where:** `src/economy/economy.ts:811-880` and `useDispatcher` at `:3481-3555`; `src/routing/harness.ts`
  about `:280-400`; a third copy of one hook in `src/game/dev-checks.ts:26`.
- **Evidence (read and checked):** both build Sections, Router, Dispatcher and Stalls and set the same six `Sim`
  hooks, with lines copied whole (`granted: (engine) => (d && !d.released(engine) ? d.steerHint(engine) :
  this.sections.steerHint(engine))` at `economy.ts:870`, `harness.ts:358`, again at `harness.ts:401` and
  `dev-checks.ts:26`), and the tick order copied (`economy.ts:4152-4156`, `harness.ts:620-623`). They have drifted:
  - `sim.speedCap` is `capFor` in the game (`economy.ts:811`: depot, kit stop and held caps too) and
    `Math.min(sections or dispatcher, router)` in the harness (`harness.ts:343`);
  - the dispatcher's `route` leaves out stops on another railway in the game (`:3489-3510`), not in the harness;
  - `BLOCK_RULE.on` is a module global both write (`economy.ts:3544`, `:3552`, `harness.ts:341`): two worlds in a
    process share it.
- **Why it matters:** the fuzz, the 400 routing cases and the scenarios are the redesign's gates, and AGENTS.md says
  the harness uses the game's own rules. They test a hand-kept copy of the wiring, and each remaining step (6, 7, 8)
  edits that wiring in both places.
- **Change:** a `routing/traffic.ts`: `Traffic` owns the four objects, the hooks, `tick()` and `useDispatcher()`;
  its host is what differs (`route(engine)`, `lineOf`, `liveOn`, `stopPieces`, `drive`, `busy`, `owner`,
  `extraCap(train)`). `Economy` and the harness each give it a host; `BLOCK_RULE` becomes a field.
- **Risk:** trajectory hashes must not move (fuzz, cases, `sections-memo.test.ts`, jams). It touches the lines step 6
  is editing: do it the day step 6 lands, before step 7 starts, not beside either.

### C2. One `TrainIntent` before step 8 (M, medium risk)

- **Evidence (read):** why a train waits comes from four types: `BlockWait` (`sections.ts:139`), `RouteWait`
  (`router.ts:61`), `Stuck` (`stalls.ts:59`) and sections' `policyHold` tags (`:3706`), plus the dispatcher's
  `waitingOn`, `singleLineWait`, `noWayOn`. `src/game/engine-status.ts` (839 lines) reads 9 `sections` members and
  merges them by hand; `situation-tips.ts` reads 4 more; `main.ts` reads `sections.onFull`, `followSpot`,
  `stalls.onStuck`. This is the "four-source merge" spec §3.14 has step 8 delete.
- **Change:** one type in `routing/`, `{ controller: "sections" | "dispatcher" | "hand", aim, bookedTo, wait?: {
  kind, blocker?, pieceId?, policy? } }`, served by one `intentOf(engine)` (on C1's `Traffic`). The cards, the tips,
  the invariants and Stalls read only that. Step 8 then changes the one producer instead of five readers, and the
  dispatcher's default-on swap is the same.
- **Risk:** the cards' wording (`engine-status` tests, touch `stuck` and `stuck-lines`). Can be built now as a
  wrapper over today's four sources without touching `sections.ts`' logic, but it reads it: agree it with the step-6
  session first.

### C3. `main.ts` is one 5,124-line function (L, done a slice at a time; safe now)

- **Evidence (read):** `boot()` runs from line 232 to 5356. In its one scope: 83 `let`, 120 `const`, 164 named
  functions, 47 arrow constants, 31 `x.onFoo =` assignments; 165 imports. Every e2e-affected rule that names
  `main.ts` (18 of them) exists because nothing narrower can be named.
- **The seam that's already there:** six `XController` + `XHost` pairs have been pulled out (depot cards, engine
  card, grand, routes, lines view, map view); their hosts all carry `game`, `hud`, `progress`, `mode`, and five of six
  `scheduleSave`.
- **Next slices, each S–M, by line range:** session, title and cloud (1376–2130, about 750 lines, sharing `mode`,
  `playing`, `saveTimer`, `progress`, `switching`, `leaving`); landscaping and ruins (829–1375); tray gating
  (2556–2860: nearly pure over `progress`, `crafting`, `mode`, and unit-testable once out); the per-frame ticks
  (3220–3620); the town card and its places (3623–4015); camera-in-room framing (4277–4470, pure over `game` and
  `hud`). A shared `AppContext { game, hud, interaction, audio, progress(), mode(), scheduleSave() }` replaces the
  repeated host fields.
- **Risk:** the order closures are made in at boot. Nets: the play-through and the smoke groups. It touches nothing
  the routing work does. It also makes P2 and the debug handle (C5) one-file changes.

### C4. Cheap dependency edges (S each, low risk; safe now except where said)

A count of imports between directories (non-test files) is mostly clean: no `three` in economy, sim, routing, track
or persist; `sim.ts` imports nothing above it; nothing reaches into `Sim`'s privates. The odd edges:

- `routing/router.ts` and `routing/dispatcher.ts` import `STAND_SHORT` from `../economy/sections`, which only
  re-exports it from `../sim` (`sections.ts:71`).
- `routing/stretch.ts:34` and `routing/oracle.ts:28` import `blocksOf` from `game/signal-place.ts` (a placement
  module that imports the landscape): move `blocksOf` and `Block` (`signal-place.ts:282-352`) to `routing/blocks.ts`.
- `economy/breakdown.ts:4` imports `game/route-path.ts`, which needs only track, sim and routing: it belongs in
  `routing/`.
- `routing/stretch.ts:98` `snapOf(layout, sim, economy: Economy)` uses two methods of it: take that interface.
- `sim/invariants.ts` and `routing/shadow.ts` import each other, and the invariants take `Sections`, `Stalls` and
  `Router`: they are routing's, not the sim's.
- `track/kits.ts:1` imports `DepotRole` from economy (the lowest layer looking up).
- `Sections` is routing living in `economy/` (economy → routing 17 imports, routing → economy 9). Spec step 9
  renames and moves it: **leave it till then**.

### C5. The debug handle is the e2e suites' API, and it's implicit (M, low risk)

- **Evidence (read):** `src/main.ts:5233`: `window.woodrail = Object.assign(game, { …24 keys })`, in every build,
  mutating `Game`, including `learn` (which adds to `progress.learned`). The e2e scripts use 104 distinct
  `woodrail.*` members and 133 distinct paths below them (`woodrail.interaction` 342 references, `hud` 224): any
  rename in `Game`, `Interaction` or `Hud` can break a suite with no type error, which is the hidden cost of C3 and
  C7. Other ungated hooks: `__e2eClock` (`game.ts:112`, `:122`), `__woodrailStillIndustries` (`depot-view.ts:939`),
  `__woodrailPinClocks` (`clock-view.ts:175`). `dev-checks` is properly behind a dynamic import.
- **Change:** a typed `DebugHandle` built by one function in `src/debug/`, listing what the suites may use; the
  scripts keep working, and `tsc` then says which suite a rename breaks (a `.d.ts` the scripts' JSDoc can import).
  Whether production should carry `learn` is a product call (it's how players' bug reports get poked at too).

### C6. `sections.ts` (5,496 lines): what to split, and when (wait for step 9)

174 methods and 38 `Map`/`Set` fields. By range: topology 275–726 (stays; step 6 edits it), caps 838–1075 (step 7
deletes), way and occupancy queries 1076–2700 (step 6 deletes much), the swap planner and step-aside 2877–3455
(about 580 lines, **not** on the spec's deletion list), the cards' status API 3863–4240 (becomes C2), `line()` a
single 310-line method at 4243–4554 (stays, "simplified"), zones and `clearCap` 4682–4950 (step 6 deletes). The swap
planner and the topology builder are real seams; any split now collides with step 6. Do it at step 9, with the move
to `routing/`. `sections.ts` calls `this.sim.findCar` 73 times: a small `Trains` view would help then.

Also for steps 6–7 to decide rather than discover: there are three stores of holds, `TrackBookings`
(`routing/bookings.ts`, reached through a `WeakMap` keyed on the sim, `bookingsOf` at `:278`, not passed in), the
router's `locks`/`holding`/`deferred`/`waits` (folded in at step 7), and the dispatcher's own `holdsBy`
(`dispatcher.ts` about `:440`, in **no** step). `Sim` sees holds through two callbacks swapped at runtime
(`economy.ts:3548`, `:3553`). A read-only `Holds` interface (`ownerOf(piece, mask)`, `bookedPast(ref, train)`,
`version()`) that the signals, Stalls and the cards read, with the dispatcher's grants in the same table, should be
settled before the dispatcher is on by default.

### C7. The other big classes (M each, lower priority)

- `src/ui/hud.ts` (3,861): 191 fields, 148 methods, a 990-line constructor (`:555-1544`), a callbacks interface of
  about 75 members. The toasts (`:3386-3824`, 440 lines, 18 fields, 12 references from outside) are the cleanest
  slice; note `claude/e2e-affected-fast` edits them.
- `src/economy/economy.ts` (5,081): 213 methods, 53 `Map`/`Set` fields; passengers and the school (`:1314-1930`)
  and the stores (`:1976-2640`) are the candidates. After C1 takes the wiring out.
- `src/sim/sim.ts` (3,167): rides, lifts, bridges and turntables (`:1046-1560`, `:1695-1780`) are 600 self-contained
  lines the redesign doesn't touch; the signals (`:1859-2560`) are step 7's.
- `src/game/game.ts` (2,450): 139 fields, a 350-line `frame()` (`:1553-1901`). Not looked at further.
- `src/game/interaction.ts` (3,548): already split into `*-hand.ts`; fine as it is.

### C8. Small duplications and leftovers (S each)

- **63 environment switches in `dispatcher.ts`** (5 more in `sections.ts`, 6 in `stretch.ts`, 2 in `economy.ts`),
  each spelling out `((globalThis as { process?: … }).process?.env ?? {}).X !== "0"`, 43 of them exported mutable
  `{ on }` objects, read at run time so every decided branch ships to phones. One `flag(name, default)` in
  `routing/flags.ts` now (hash-identical); inline the decided ones when the dispatcher is unparked.
- `el()` is defined in 12 files under `src/ui`, `button()` in 6, `chip()` in 4 (about 120 lines): a `ui/dom.ts`,
  minding the lazy chunks' sizes.
- `smooth()` corner-cutting in `game/boats.ts:189` and `game/harbours.ts:245`; a smoothstep six times; `pathsAt` in
  `sim.ts:3148`, `shadow.ts:570` and `signal-place.ts:285`.
- Test support that lives in `src/` beside product code (`routing/harness.ts` 732 lines, `scenarios.ts` 1,366,
  `boxed.ts`, `dispatch-shadow.ts`, `routing/cases/`, `economy/loop-fixtures.ts`): not imported by the game as far as
  read (the bundle wasn't checked). `routing/oracle.ts` is imported by `sections.ts:10`, so it is product code
  despite its name.
- `src/game/dev-checks.ts`'s header says "a static import"; it's a dynamic one (`main.ts:269`).

---

## What to do when

1. **This week, no conflict with anything:** T1, T2, T8, T7 (a day together); T3 on top of the coverage branch; T5's
   nightly; P2; the CI half of T4; C4's edges; P6.
2. **Next:** P1 (items 1, 2 and 4 are outside the redesign; measure each with `bench:tick` and a profile, and put
   the numbers in the commit), P3 with its bench cases, T6's `boot.mjs` and the ten slowest suites, C3 a slice at a
   time, C5.
3. **The day step 6 lands:** split `sections-qa.test.ts` (T4), then C1 (`Traffic`), then C2 (`TrainIntent`) before
   step 8.
4. **With steps 7–9:** re-run the tick profile (the caps' 53% should go; tighten the budgets), settle the `Holds`
   interface, split and move `sections.ts` (C6), then C7.

## How this was measured

- `npx vitest run --reporter=json --outputFile=<file>` on a 4-core cloud container; `node tools/unit-times.mjs <file>`.
- `node tools/ci-times.mjs --runs 60` (`gh api`, REST only); job logs by `gh api repos/…/actions/jobs/<id>/logs`.
- `npm run bench:tick`; `TICK_FILE=tools/perf/maps/warehouse.txt TICK_MAP=warehouse node --cpu-prof dist-bench/tick.js`
  and the same for dandelion, the profiles summed by function (self and inclusive).
- The same tick loop as a throwaway vitest test, for the module runner's overhead.
- `node scripts/e2e/affected.mjs 54db7a5~1`, and a scan of `scripts/e2e` and `tools/e2e` for the counts in T6.
- The structure and the read-only performance findings are from reading the code; the ones marked "read" were not
  timed. Not run for this report: any e2e suite, `perf:check`, the long fuzz.
