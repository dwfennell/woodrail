# Routing step 4: signals show the table (2026-12-09)

Branch `claude/routing-step-4`. The plan is §4.4 of `docs/superpowers/specs/2026-11-07-routing-redesign.md`, written
before the code. Main for every comparison below is `c84d26d` plus what was merged in since (the lone signal on a ring,
graphics cost, perf:check, the e2e flake fixes, crash fixes and the clockmaker), so both sides run the same economy
and harness. Both modes are gated: **dispatcher off** (new games' default: sections and the router) and **dispatcher
on** (☰ "Train dispatcher (beta)").

## What players see

- **A signal answers each train for itself.** A train waiting for its turn on its line stands at a red signal, always.
  Before, a plain signal showed its block (green when the track ahead was empty) and a held train was painted red over
  a green the sim kept, and not for every kind of wait. At rest nothing changes: green while the line ahead is clear.
- **A signal a train can't wait at is passed.** Laid inside a passing loop's road or just past points, a signal no
  longer stops a train with its tail over the points (the old "stuck at a loop signal" case, B5 and #31). The train runs
  on to the next place it can wait, and a train following it waits at the last good signal. The signal's card says why
  ("too close to the points for a train to wait"). The old stuck warning, its tip and its red tint on the track are
  gone: the case no longer happens.
- **A train coming to a signal on a passing loop's points gets green when it fits on the loop's road**, even if the
  track past the loop's far points ends at a signal too close to them to wait at. Before, the booking ran on past that
  signal to the line end beyond, and showed red while anything stood there (fuzz seed 85 with signals). Only where the
  block past the signal has points in it: a plain block's signal still waits for its whole block to be empty.
- **A train the router holds short of points beyond a signal** shows red at that signal while it stands there (it
  showed green before: `greenHeld`). This is display only; see "The variant" below.
- **A lone signal on a ring** (merged in from `claude/lone-signal-ring`) is green for the one train coming round to it,
  instead of red for its own tail.
- **A train takes no good back on the visit it left it.** Found by the jams: a train that dropped goods at a warehouse
  could load them again from the buffer while it stood (the bakery ahead had found room meanwhile). It now leaves them.

With the dispatcher on, players see the same signals as before: its holds were already red. The answer just comes
through the same per-train path now.

## What changed in the code

- `Sim.bookedPast`: one answer per train at a signal, plain or path. Red if held by hand. Red if whoever grants it
  track says no (`Sim.signalOwner`: sections' `mayPass` with the dispatcher off, its `holdEndAt` with it on). Else
  green if its way past is free up to the first place it may wait (`standRoom` / `waitPoint`: a signal whose plain
  track behind fits the train, or the clear point past points, going on past a signal it can't wait at).
- Deleted: `Sections.gateAt`/`refreshGate`/`gateMark`, `Sim.signalGate`, `pathFor`, the plain block aspect for trains,
  `STAND_SLOP`, `MARK_STAND`, `GREEN_NEAR`, `SHOWN_RED`/`HELD_RED` (`Sim.shownRed`), the dispatcher's `gateAt` (folded
  into its owner), and `loop-signal.ts` with its stuck kind, card, tip and tint. The sim and sections share one stand
  distance (`STAND_SHORT`).
- `src/sim/signal-booking.test.ts`: leave past a signal, `standRoom`, a follower waiting at the last signal it can; a plain block's
  signal on points' exit, red while a train stands far along its block (fails under `0fb33af`'s rule).

## The variant: the router's red, shown and not acted on

The first build also made a router hold at a signal part of the train's answer (red it acted on). With the dispatcher
off that cost **−209 stops** over the 24 jam maps (7730 → 7521), most of it on rowan-1/2, where pairs held each other
on sections' waits. A variant that only shows that red (`e20cdd6`) brought the five worst maps back to main's level:
**7664, −66 (−0.9%)**. With the dispatcher on, the variant changed nothing (main 8847 = branch 8847 either way, event
logs identical). The final head (`0661488`, with the points-exit rule below) is at **7717, −13 (−0.2%)**.

## Found by the gates: seed 85, and a fix that went too far

The full fuzz on `e20cdd6` broke one new seed with the dispatcher off: seed 85 with signals, `heldFree`. A signal on
a passing loop's entry points counted its clear point only from the next points, at the loop's far end, so the
booking ran on over the loop road, past a mark beyond the far points too short to wait at, into the line end there.
Red for a train sections would let onto the road. The fix (`0fb33af`) counts the plain track from the signal's own
joint when it stands on points' exit. That went too far: on a plain block (no points in it) the booking ended a train's
length past the signal, so a second train came into a block with one in it (`blockOne`, 19 of the 72 jams runs with
the dispatcher off; CI's `wonders` e2e caught it too). `0661488` keeps the rule for junction blocks only, where the
router asks for the clear point; a plain block's signal books its whole block, as before. Seed 85 passes in both modes
on it, and the jams' breaks are main's again.

## Numbers

### Jams, 24 maps × 3 seeds, against main (one machine)

| | dispatcher off: stops | jams | dispatcher on: stops |
|---|---|---|---|
| main | 7730 | 381.7 | 8847 |
| branch, first build (`6285e25`) | 7521 | 390.0 | 8841 |
| branch, router red display-only (`e20cdd6`) | 7664 | 384.3 | 8847 |
| branch, points-exit rule for every block (`0fb33af`) | 7734 | 385.7 | 8853 |
| **branch (`0661488`)** | **7717** | **383.7** | **8847** |

`0fb33af`'s stops don't count: 19 of its 72 runs with the dispatcher off let two trains into one block (above).

Dispatcher off on `0661488`, by map (branch − main, mean of three seeds): dandelion +27, rowan-3 +25, complex-2 +8,
own-12 +4; rowan-1 −21, own-11 −20, complex-1 −13, rowan-2 −12, clover-pink3 −12; every other map within ±3. These
maps' three seeds spread far wider than that on main (rowan-2 473–674, own-11 111–229, dandelion 586–693). Breaks are
the same as main's: complex-2 `wrongRoad` 1 of 3 seeds on both, own-12 `lockRun` 3/3 on both. No `greenHeld` or
`blockOne` anywhere.

Dispatcher on: 8847 = 8847, every map the same as main's.

**§14.4 of the dispatcher spec (the default-on question):**
complex-3, own-07, own-08, own-10 and complex-1, the maps where the dispatcher loses to sections, lose by exactly what
they lost before (dispatcher on is identical to main). own-12 still deadlocks with the dispatcher on, 3/3 seeds, as on
main. Fuzz seed 39 still stalls with the dispatcher on (in-way 594 s), as on main. Nothing here moves the default-on
question either way.

### fuzz:long, 40 seeds × 600 s

| | dispatcher off | dispatcher on |
|---|---|---|
| heldFree, plain | broke 7, 19, 22, 34, 38 (= main) | broke 4, 7, 13, 19, 21, 22, 30, 34, 37, 38 (= main) |
| heldFree, signals | broke 7, 22, 34, 38 (= main) | broke 7, 13, 38 (= main) |
| listed seeds that broke | = the known list | 7, 19, 22, 34, 38 (= main) |
| failed chunks | none | 11, 21, 31: on main too |
| seed 39 | | stalls, in-way 594 s, as on main |

Seed for seed, the branch (`0661488`) is the same as main in both modes; no known list grew.

### fuzz:long, 200 seeds × 1800 s

On `0661488`, against main (`c84d26d` merged as above):

| | dispatcher off | dispatcher on |
|---|---|---|
| heldFree, plain | broke the 18 listed seeds (= main) | broke 47 seeds (= main) |
| heldFree, signals | broke the 19 listed seeds (= main) | broke 26 seeds (= main) |
| failed chunks | none (main: none) | 13 of 20, the same 13 as main |
| seed 85 with signals | passes (on `e20cdd6`: new `heldFree`) | passes |
| seed 39 | | stalls, in-way 1794 s, as on main |

The known lists are written for the dispatcher off; with it on, main fails 13 chunks on `heldFree` and the branch
fails the same 13, seed for seed. Two seeds' lines differ from main's, both listed and breaking the same number of
times:
- seed 126 with signals, dispatcher off: its one `heldFree` comes at 16.5 s (engine 4), the same moment as the run
  without signals; on main the marks put it off to 43.0 s (engine 7).
- seed 171 with signals, dispatcher on: deadlock, `greenHeld` ×78 and `heldFree` ×39 on both; the first `greenHeld`
  is one tick later (27.6 s against 27.5 s).

### shadow:report (dispatcher off)

| | main | branch |
|---|---|---|
| held-free | 190 | 177 |
| ran-unbooked | 29 | 30 |
| shared-piece | 186 | 191 |
| green-unbooked | 91 | 91 |
| red-booked | 261 | 246 |
| held-on-points | 33 | 28 |
| follow-close | 149 | 143 |

The map section (10 runs) on `0661488`. Its fuzz section is identical to main's; with signals, green-unbooked 293 →
249, held-on-points 4 → 2, ran-unbooked 86 → 97, follow-close 240 → 265; the ring is identical. Cost per booking isn't
compared: the two ran under different loads.

### balance:sweep

On `0661488`: 201 seeds, 6 missed a band: 38, 39, 48, 73, 84, 191. Main: the same 6 seeds, the same bands (coins at
180: 38; City by minute 60: 39; research stall: 48, 73, 84, 191).

### bench:tick

The sim + economy tick on the 10 bug maps, µs a tick, two runs each, alternating, on a quiet machine. Main is
`aae9d8c`; the branch is `cb81959`:

| map | trains | main | branch |
|---|---|---|---|
| dandelion-red-signal | 9 | 345, 293 | 304, 284 |
| far-train | 4 | 27, 29 | 39, 31 |
| goals-long-ran-through-stop | 1 | 13, 14 | 18, 20 |
| hand-made-shuttle | 1 | 7, 7 | 9, 8 |
| issue-31-green-ahead | 5 | 82, 88 | 94, 77 |
| issue-32-signal-added | 5 | 96, 104 | 74, 102 |
| route-stuck | 4 | 31, 52 | 39, 41 |
| signal-added-still-stuck | 5 | 85, 74 | 82, 87 |
| signal-green-held | 5 | 83, 77 | 88, 93 |
| signals-mill-wait | 4 | 59, 57 | 71, 74 |
| **sum** | | **827, 795** | **818, 817** |

Summed over the maps, the same within noise (main's own two runs differ by 4%). Per map, signals-mill-wait (+25%,
about 15 µs) and signal-green-held (+13%) cost more in both runs: each train's answer at a signal is worked out per
train (cached per train and signal while nothing changes). The one-train maps differ by 1 to 6 µs. dandelion, the biggest, is lower. At 120 ticks a second the dearest map is about 3.5% of a core either way.

## Checks

- `npm test`: CI's four unit shards pass on `cb81959` (the final code, with the new test), and lint.
- CI e2e on `cb81959`, run 48348787031 (affected suites, 12 shards, merged with main): 11 shards pass; shard 5 failed
  before running a test, installing Playwright's system packages on its runner (`apt`: "Unable to locate package
  fonts-unifont" and others). GitHub refuses a re-run or a dispatch from this session (403). Shard 5's units run
  locally with CI's own runner (`ci.mjs run --shard 5`) on `cb81959`: 5/5 suites pass (`signals:pairs,forgiving`
  100/100, `station-touches`, `growth`, `touch:wait,stuck-lines,double-three-way` 21/21, `not-loading`).
- Earlier CI: 48252535681 green on `08ee966`; 48282502638 on `0fb33af` failed `wonders` on `blockOne` (the points-exit
  rule's bug, fixed in `0661488`); 48308953331 on `0661488` failed only `not-loading` (below).
- Local `e2e:affected --run` on `4120015` (= `0661488`'s code), stopped after 9 of its 49 suites (about 5.5 h one
  after another, all also in CI's shards): `touch` 240/240, `click` 39/39, decks, kits, kits-game, yard-machines,
  big-stations, landscaping and plots-ready all pass.
- Local `e2e:affected --run` on the earlier merged head: `e2e:signals` pass, `e2e:click` (routes, desktop, model-train) pass,
  `e2e:dispatcher` pass. `e2e:touch` 235/236: `route-share` failed at "ran to the end" (a Lines row built again while
  being tapped, `tapButton`). That is main's flake too: three runs alone on this branch failed 2, three on main
  (`aae9d8c`) failed 2, at the same step, with the machine loaded by the fuzz. CI passes it.

## Notes

- The merge of main `08ee966` has git's default message without this session's trailers. Amending it would have
  needed a force push, which isn't done on this branch.
- What's still lost with the dispatcher off (−13 stops, −0.2%) is within the maps' seed spread; rowan-1 (−21) and
  own-11 (−20) lose most. It isn't traced further here. Those are the maps to look at first in step 5.
- CI's `not-loading` e2e failed twice on `0661488` ("the workshop is full" read "Starting"). Locally it failed once
  on main (`aae9d8c`) under the fuzz's load, then passed 3/3 on main and 3/3 on this branch merged with main: a load
  flake, main's too.
