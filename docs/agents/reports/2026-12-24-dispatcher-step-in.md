# The train dispatcher stepping in only once a train is stuck

Built on 2026-12-24 at the user's word ("Build step-in version"), for a version after v1.1.14. Design:
`docs/superpowers/specs/2026-12-24-dispatcher-step-in.md`. The default is unchanged: ☰ Train dispatcher (beta) is off until the player
turns it on, and whether it should be on for everyone is still the user's to decide.

"Off" is today's routing. "Always" is the dispatcher on from the start, what the beta did before. "Step-in" is what the switch does now.
Stops and jams throughout; a jam is a train stuck for 30 s, taken away and put back as a player would.

## In short

**It does what it was built for: a railway that runs well isn't touched, and one that gets stuck mostly comes free by itself.** The
price is that it never helps a railway that is slow without getting stuck, and it can't undo every knot.

| | off | always | step-in |
|---|---|---|---|
| 138 saves, loaded mid-route, 10 min | 10,233, 208 | 10,985, 143 | 10,812, 142 |
| … the 98 where off has no jam | 6,615, 0 | 6,604, 11 | 6,615, 0 |
| … the 40 where off jams | 3,618, 208 | 4,381, 132 | 4,197, 142 |
| 14 small maps from 12 moments, 20 min | 14,676, 50 | 15,216, 16 | 14,725, 24 |
| 24 reference maps, 30 min, 3 runs | 7,910, 362 | 9,041, 257 | 8,726, 273 |
| 22 simple maps, the same | 2,188, 30 | 2,203, 28 | 2,196, 27 |
| 200 layouts, stops, stood dead | 7,007, 21 | 7,121, 20 | 7,048, 20 |
| … with signals | 6,666, 26 | 6,302, 37 | 6,841, 23 |
| … in the game's economy, 15 min | 10,468, 22 | 10,633, 20 | 10,468, 22 |

(Off and always are from 790aa69, off's fuzz and the 40 saves run again on this code: the same.)

## Better, and worse

- **Nothing that runs well changes.** The 98 saves without a jam make the same stops minute by minute, and 364 of 400 fuzz runs are off's to
  the last tick.
- **Signals are best this way.** Always on, 17 layouts jam because no train may step aside past a one-way signal. Stepping in, they run
  as they do today, stepping aside included, unless something else ties them up.
- **What it gives up:** own-04 makes 837 stops where always on makes 1,271, and simple-08 688 to 791: slow, but never stuck. And a
  knot tied in the first seconds is there before it is (layouts 136 and 149, which always on avoids).

**5% or more under off:** three of the 138 saves (complex-1 at 100 s, 169 to 155; own-09 at 100 s, 38 to 35; own-10 at 610 s, 32 to 29),
one of the 168 small-map runs (own-09 at 70 s, 75 to 70).
In the 30-minute runs complex-3 (549 to 510) and simple-15 (67 to 63). None of the 600 layout runs.

## The handover

On the 40 saves where off jams it stepped in once each. 97 trains were stuck then.

- **In 23 every stuck train moved on by itself.** Of the trains that moved, half did within 5 s; the slowest took 101 s.
- **In 17 one had to be taken away, and with today's routing left alone one had to be taken away then too, all 17 times.** A full
  search finds no way for all the trains to go on in 12 of them, and gave up in 5. None was found that the dispatcher should have undone.
  In 8 of the 17 always on had no jam at all: it never tied the knot.
- **The card:** the longest a train stood without "Stuck" was 130 s (off 472, always 125). At first it was 250 s: stepping in began the two
  minutes before a long wait is called stuck again. Fixed, with a test. The card says so sooner now, so the measure takes trains
  away sooner too: 10,812 stops, 142 jams, where the first table had 10,853 and 133.

## The rules

- After a takeover no train steps aside past a one-way signal. Of 533 needless crossings in the signal layouts, 531 are today's routing before
  one; the other 2 are layout 34's detour out of a closed ring, the exception the user approved.
- Anyone who has the beta on now moves from always on to stepping in.

## Known

- **One check broken in 72 reference runs, a false alarm:** own-12, run 2, a train said to take a road at points that isn't its way
  (`wrongRoad`). No train took a wrong road, and it wasn't the dispatcher: the train turned round at a line's end with its tail on the points,
  and the check read its old tail, now its front, as having just run onto them. The check was wrong before this branch too; since fixed
  (`Invariants.watchTurns`).
- **The first look as it steps in** works out every train's way in one tick (below). Spreading it over several ticks left trains half
  taken over and broke a train check at once, so it isn't.

## Cost

Nothing till it steps in: there is no dispatcher then.

- **The tick it steps in** takes 5 to 10 ms here on most maps, 20 to 37 ms on rowan-1, rowan-3, dandelion, complex-1 (once) and the user's map of
  2026-11-21. A phone is several times slower, so it may be a hitch once, as trains that already stand are taken over. This is
  the 26 ms own-03 showed always on: the dispatcher's first look, working out every train's way and deciding for each at once.
- **After it,** the worst tick was 18 ms (own-03), and at most 18 ticks in 33,000 took over 8 ms (dandelion).

## Checks

- **Off is unchanged:** 400 fuzz runs the same as the base's.
- `npm test` on 6586c6f: 8,981 passed with it off, 8,979 with it always on, one failed both ways: a player's save with the beta on, whose
  test expected it to run from the start. It's tested both ways now and passes; the whole suite wasn't run again after that.
- `fuzz:long` stepping in: no check broken on 200 layouts. Its stall test compared with always on's known list; with off's, which
  is the right one (a stall begins under today's routing), the six layouts it named pass.
- `e2e:dispatcher` passed, with a new part: a player's stuck railway stays stuck with the switch off; ☰, a tap, and every stuck train moves
  on, none is stuck, 17 stops in the next minute.
- Not run: the other E2E suites, `perf:check`, a real phone.
