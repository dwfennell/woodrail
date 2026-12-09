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
- `src/sim/signal-booking.test.ts`: leave past a signal, `standRoom`, a follower waiting at the last signal it can.

## The variant: the router's red, shown and not acted on

The first build also made a router hold at a signal part of the train's answer (red it acted on). With the dispatcher
off that cost **−209 stops** over the 24 jam maps (7730 → 7521), most of it on rowan-1/2, where pairs held each other
on sections' waits. A variant that only shows that red (`e20cdd6`) brought the five worst maps back to main's level:
**7664, −66 (−0.9%)**. The rest of the gap is rowan-2 and own-11 (below). With the dispatcher on, the variant changed
nothing (main 8847 = branch 8847 either way, event logs identical).

## Numbers

### Jams, 24 maps × 3 seeds, against main (one machine)

| | dispatcher off: stops | jams | dispatcher on: stops |
|---|---|---|---|
| main | 7730 | 381.7 | 8847 |
| branch, first build (`6285e25`) | 7521 | 390.0 | 8841 |
| **branch (`e20cdd6`)** | **7664** | **384.3** | **8847** |

Dispatcher off, by map (branch − main, three seeds summed): rowan-2 −56 (434/602/436 against 473–674), own-11 −20,
rowan-1 −10, dandelion +26, every other map within ±6. Breaks are the same as main's: complex-2 `wrongRoad` 1 of 3
seeds on both, own-12 `oneOwner` 3/3 on both. No `greenHeld` anywhere.

Dispatcher on: all 72 runs' event logs are identical to main's.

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

Seed for seed, the branch is the same as main in both modes; no known list grew.

### fuzz:long, 200 seeds × 1800 s

FULL-FUZZ

### shadow:report (dispatcher off)

| | main | branch |
|---|---|---|
| held-free | 190 | 182 |
| ran-unbooked | 29 | 28 |
| shared-piece | 186 | 181 |
| green-unbooked | 91 | 92 |
| red-booked | 261 | 249 |
| held-on-points | 33 | 29 |
| follow-close | 149 | 145 |
| cost per booking | 52.0 µs | 50.7 µs |

### balance:sweep

BALANCE

### bench:tick

BENCH

## Checks

- `npm test` on `e20cdd6`: 478 files passed (8 skipped), 8586 tests passed (119 skipped). `boxed.test.ts` timed out at
  5 s once while the fuzz ran alongside; alone it passes 9/9.
- CI: e2e run 48252535681 green on `08ee966` (main merged in).
- Local `e2e:affected --run` on the merged head: `e2e:signals` pass, `e2e:click` (routes, desktop, model-train) pass,
  `e2e:dispatcher` pass. `e2e:touch` 235/236: `route-share` failed at "ran to the end" (a Lines row built again while
  being tapped, `tapButton`). That is main's flake too: three runs alone on this branch failed 2, three on main
  (`aae9d8c`) failed 2, at the same step, with the machine loaded by the fuzz. CI passes it.

## Notes

- The merge of main `08ee966` has git's default message without this session's trailers. Amending it would have
  needed a force push, which isn't done on this branch.
- What's still lost with the dispatcher off (−66 stops, −0.9%) is mostly rowan-2 (−56) and own-11 (−20); the other
  22 maps sum to +10. It isn't traced further here. Those are the maps to look at first in step 5.
