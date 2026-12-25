# The train dispatcher: ready to be the default?

Branch `claude/dispatcher-default-ready` at 790aa69, from ae435b1. The default isn't changed here: it stays off in the ☰ menu, and
the user decides. "Off" is what players have now; "on" is the dispatcher with everything up to that commit.

## In short

**Not yet as the default for everyone. Ready to stay in the menu as a beta, and better than it was.**

- **It helps the railways that jam**, often a lot: 21% more stops over the saves where today's routing jams, and a third fewer jams.
- **It costs some railways that run well today.** Three big, busy maps lose 8 to 15% of their stops, and two small two-train ones 5
  to 7%. A player would be right to ask what the change was for.
- **How sure:** sure of the direction, measured on 46 maps and 200 made-up layouts, both ways, on the same code. Less sure we've
  seen everything: the worst fault here (a railway that stood for good) came out only on the last day, with a new kind of test.

**What would make it ready:** let the dispatcher take over only when a railway first jams. Measured on the same saves, that keeps
three quarters of the gain and leaves the railways that run well alone (below). It isn't built yet.

## What a player would notice on the day it's turned on

Measured as a player would meet it: 46 maps played with it off, each saved at three moments with trains mid-route, and each
save loaded with it off and with it on, for 10 minutes (138 saves).

| | off | on |
|---|---|---|
| all 138 saves: stops, jams | 10,233, 208 | 10,985, 143 |
| … the 98 where off has no jam | 6,615, 0 | 6,604, 11 |
| … the 40 where off jams | 3,618, 208 | 4,381, 132 |
| stops 5% or more better, worse | | 36, 13 saves |
| longest a train stood with no "Stuck" on its card | 472 s | 125 s |
| longest every train on a map stood at once | 156 s | 36 s |

- **Better:** railways that jam now jam less, and those are where most of the gain is.
- **Mostly the same:** small maps. Of 14 maps run from 12 moments each, 20 minutes a run, five gain 3 to 52%, seven are within
  about 1%, and two lose (next).
- **Worse:** big, busy railways that already run well. Trains wait more, and the three complex maps make 8 to 15% fewer
  stops: about one stop in ten missing, and more trains seen standing, their cards naming the train they wait for. And two small
  two-train railways from the play-through's early track, balance-s1-t2 (−7%) and balance-s3-t2 (−5%): less than most would notice.
- **The first minutes:** nothing jumps or breaks on loading. The dispatcher takes over at once, from where the trains stand. On
  a small network the plan follows: on 70 of the 138 saves, half of those within about 6 s, nine only after 80 s or
  more, the slowest 5 minutes and a half (it waits till every train is where the plan has a place). Till then the dispatcher runs them without it.
- **One-way signals:** a line that only runs by a train stepping aside past a one-way signal stops, and its card says why (below).

Turning on the default also needs a choice this work didn't make: an existing save says nothing when the dispatcher is off, so a
game where the player never touched the switch and one where they turned it off look the same.

## The comparison

Both ways on the same code, by the same runner: `npm run off-on` for the made-up layouts ("seeds"), `npm run jams` for the
maps. A seed is **stalled**, the same for both, when a stall is said on the cards or a train that should run stands 120 s on end.

| | off | on |
|---|---|---|
| 200 layouts in the game's economy, 15 min: stops, stalled | 10,468, 22 | 10,633, 20 |
| 200 layouts, trains running through their stops, 10 min | 7,007, 21 | 7,121, 20 |
| … the same with signals | 6,666, 26 | 6,302, 37 (17 of them one-way jams) |
| … one-way signals crossed when another way was there | 531 | 3 |
| 24 reference maps, 30 min, 3 runs each: stops, jams | 7,910, 362 | 9,041, 257 |
| 22 simple maps, the same | 2,188, 30 | 2,203, 28 |

No layout stalls only with it on, but for the one-way jams. The loading row is the one to read first: the fuzz's trains
run straight through their stops, which once hid a loss.

**The signals row.** The 17 one-way jams cost 598 stops (610 off, 12 on), more than the whole gap. The other 183 seeds make 6,056
off and 6,290 on; the 159 that run both ways are level, 6,036 and 6,053.

**The map rows count a jam as cleared after 30 s**, as a player would. So they show where a railway jams, and hide what a
railway that doesn't jam loses. The 138 saves above are the fairer picture of a railway that runs.

## One-way signals

The user, 2026-12-24: a line that only runs by stepping aside past a one-way signal is "a bad setup", "a legitimate jam". So with
the dispatcher on no train does; off, they still do.

- **17 of 200 seeds jam for it:** 7, 34, 52, 66, 93, 94, 100, 105, 125, 141, 151, 158, 159, 165, 189, 192, 197 (34 and 165 with it
  off too). On all but 66 the planner, with no limit on its search, finds no way that obeys the signals, and one without them. 66 has
  a hand-run train, which the planner can't take.
- **The other 20 stalled seeds stall without signals too.**
- **The card says so:** "Stuck: a one-way signal blocks the siding here. Take it out, or add a passing loop". Where several signals
  are to blame (52, 100) taking one out isn't enough.
- **One exception stands:** a detour may cross a one-way signal to end a closed ring of waits, as the old routing may (the
  exception the user approved). It's used on seed 33 once and 34 twice.

## Known, and not fixed

- **Big, busy railways: trains wait more, no single cause found.** Saves of complex-1, 2 and 3: a train still at least 5 steps away
  along its grant 11% of the waiting, a moving train closer than that 44%, a standing train in the way 34%, unclear 11%. A train
  may only wait where others can pass, and track is granted from one such place to the next in one piece, so it's locked early.
  Fourteen settings of the existing switches didn't help. No small fix.
- **A hand-run train on a small network:** the whole network goes to the old routing (`HAND_NET`), on 14 of 200 seeds. So the old
  routing can't be taken out until the dispatcher runs hand-run trains itself.
- **simple-11** (85 stops to 80) **and simple-15** (67 to 63), 30 minutes: two trains head on with nowhere to pass. The planner finds no way for both to keep going, on or off.
- **own-12's jams** (71 in 30 minutes, 49 off) are mostly two trains the bar itself puts back where no track leads on, over and over. Its
  stops go up, 75 to 132.
- **Seed 57 with signals** (52 stops to 34) isn't a loss: off passes one of its stops by the loop's other road and skips it.
- **Two-train railways that get slower** (balance-s1-t2, balance-s3-t2, above). Both run from a plan. Cause not looked for.
- **own-09:** two trains on a line with loops too short for one of them. The planner finds no plan, reckoning that train too long
  for its branch, and the dispatcher lets the two meet head on. Off jams there too (31 jams in 30 minutes on, 33 off). A fix that counted
  the room on the buffer was tried and dropped: over 168 runs it made slightly fewer stops, and it didn't help own-09.
- **A plan can be slow to take over** (above): it waits for its trains to stand where it has places, and what it finds depends on
  the moment. Till then the dispatcher alone may let them jam.
- **own-03** jams more in the 30-minute runs, 23 to 17, and makes more stops, 81 to 71. Not traced.
- **Smaller:** simple-17 loses 1% (216 to 214), rowan-1 2% over the saves, user-2026-11-22 1.7% (it gained 3% in the longer runs).

## The way I'd go: only once it jams

Leave a railway to today's routing, and hand it to the dispatcher the first time a train on it is stuck. Tried as a measurement only,
on the same saves: it takes over once a "Stuck" card has stood 5 s, and stays.

| stops, jams | off | on from the start | on at the first "Stuck" |
|---|---|---|---|
| the 40 saves where off jams | 3,618, 208 | 4,381, 132 | 4,200, 133 |
| the 98 where it doesn't | 6,615, 0 | 6,604, 11 | 6,615, 0 (the same runs as off) |
| all 138 saves | 10,233, 208 | 10,985, 143 | 10,815, 133 |
| 5% or more worse than off, better | | 13, 36 | 3, 23 |

It keeps three quarters of the gain and as few jams, and none of the 98 railways that run without a jam was touched. No check
broke, and in the 40 that were handed over no train stood longer without a "Stuck" card than with it on from the start. The three
that lose: complex-1 (169 to 155), complex-3 (188 to 177), own-10 (32 to 28), a save each. And it isn't everywhere as good as on
from the start: rowan-3 makes 641 stops to 767 (610 off).

It isn't built. What it would need: a rule for when to go back (I'd say never, till the track changes), the hand-over kept in the save,
and its own tests. Its price: today's routing stays for good, the player sees the first jam, and a line that runs by stepping aside past a
one-way signal keeps running until something jams, then stops for it. The measure is 10 minutes a save; longer wasn't tried.

## What was fixed on the way

- Seeds that stalled only with it on, with signals: 12, now none but the one-way jams.
- own-08 and own-10, four trains each, run from a plan: 106 to 111 and 94 to 97 stops, no jams.
- Two trains and a spare siding, with loading: made up to 40% fewer stops with it on, now level.
- Found by loading saves mid-route: **own-03 stood for good** with no lasting "Stuck" card. A plan now has its trains wholly in their
  places, and a plan that can't move its trains isn't taken up again until one of them has moved on.
- A plan was dropped when a train ran up behind another at its own stop (seed 146), and crossed a one-way signal it needn't have.

## What it costs a phone

Little, by these measures; not tried on a real phone.

| | off | on |
|---|---|---|
| `bench:tick`, ten maps, the median of three (µs a tick, all added) | 863 | 761 |
| own-08, own-10, own-03 with a plan running, 10 min: the mean tick (ms) | 0.04, 0.04, 0.07 | 0.08, 0.08, 0.10 |
| … the 999th tick in a thousand (ms) | 1.0, 1.4, 0.9 | 1.8, 1.9, 2.5 |
| … the worst single tick (ms) | 1.6, 2.5, 6.0 | 6.0, 6.8, 25.6 |
| `perf:memory` (the game paused): JS heap on a phone page, the warehouse map (MB) | 46.2, 61.3 | 46.0, 61.2 |

- **The worst tick is the one to watch.** A phone is several times slower than this machine, so own-03's 26 ms could be a hitch a
  player sees. That's the worst in 10 minutes; how often one like it comes wasn't counted. The search for a plan is cut into
  slices, the longest 10 ms there.
- **`npm run perf`**, two rounds each way on four maps (phone-sized page, throttled 4×): the cloud machine ran at half its speed
  after the first round, so only the second pair is fair. In it, script time a frame with trains running differs by up to
  17%, up on some maps and down on others, which is noise at this size, and the heap on the 18-train map 2 to 3 MB higher in both rounds. No budget check was made.
- **Memory of a plan:** up to 1 MB kept and 5 MB for a moment while it's worked out (measured earlier on this branch).

## Checks

On 790aa69 unless said.

- `npm test`: 8,978 passed with it off, 8,976 with it on, none failed.
- **Off changes nothing:** 400 fuzz runs and the 138 saves the same as before; of 1,944 recorded simulations in the routing and economy
  tests, the only ones that differ from ae435b1 run with the dispatcher on or are new.
- `fuzz:long`, on, 200 seeds × 600 s: no check broken, no shard failed. Its known lists grew by three seeds: 100 (on), 34 and 165 (both;
  they stall on main too, with it off).
- In the off/on runs seed 69 breaks one check (`netActed`), with it off and on, as before this branch.
- The 138 saves: no check broken with it on; one with it off (own-12).
- Not run: the E2E suites and `perf:check` (the coordinator ran `e2e:dispatcher` on it merged with main: passed).
