# Routing step 9: every train books, the give-way goes (2026-12-11)

Branch `claude/routing-step-9`. The plan is the behaviour part of the step table's row 9 in
`docs/superpowers/specs/2026-11-07-routing-redesign.md` (with what rows 6 and 8 left for it: §3.10, and the deletions
§3.11 and §3.14 name); §4.9 there says what was built. The pure split of `sections.ts` into modules is a branch of its
own after this one. Main for every comparison is `5caa58b` (step 8). The gates ran on `630c413`, the branch's code head
(the commit after it is this report and the spec). Every gate ran in both modes, main and branch the same way, side by side
on one 4-core machine:
- **dispatcher off:** new games' default, sections and the router;
- **dispatcher on:** ☰ "Train dispatcher (beta)" (`ROUTING_DISPATCHER=1`, `JAMS_DISPATCHER=1`, `BALANCE_DISPATCHER=1`,
  `TICK_DISPATCHER=1`).

Firm rules kept: trains turn round only at line ends; never planned against a one-way signal where another way exists
(the free road taken for a train facing a hand-run one is never against a one-way signal; out of a dead end's mouth it
is as `mouthWay` had it before).

## What players see

Hand-run trains (lever on, no route) get out of each other's way, and a line's trains' way, as they come to the points,
instead of standing in a jam for 2 s first and then giving way:
- **A hand-run train facing another train on the road its points lie for takes a free road there,** if one is: the
  points are thrown and held for it, and go back to the player's way once it has passed. On the user's 2026-11-05
  sawmill map Willow takes the mill spur as it comes back from the forest yard, and Clover keeps working (6 stops in
  3 min, never stuck).
- **A hand-run train on a line's track is booked onto a passing loop's free road,** where the road its points lie for
  is taken: the boxed-in loop lines (`boxedOnLoopLine`, `boxedPastLoop`) run with nobody stuck (7 and 6 routed stops in
  5 min, the hand-run trains 7 to 8 runs each).
- **A line's train isn't sent into the way of a train on no line or of a line sections don't run:** those book their way
  just ahead, and the line's trains see it.
- **A train on no line never runs onto points another train is on,** behind it or not (it stood short of the train ahead
  by axles before, and could stand on the points behind one that stopped there).
- Nothing turns round mid-line, as before. The 24 reference maps barely have hand-run trains: with the dispatcher off one
  map moves (own-12-big, −5 stops, −1.7 jams); with it on, nothing.

## What changed in the code

- **§3.10: trains that booked nothing book their own way** (`Sections.ownWay`). A train sections book nothing for (on
  no line off a line's network; a line sections don't manage, a non-peer) books its way just ahead in the table the
  line's trains book in, the points as they lie, from its front to its stopping distance and a little more, up to the
  first piece another train holds. A line's train sees it there as a hold: its grant is refused, its waits name it.
  - A train on no line stands where its booking ends: short of the train holding the next piece (up to its nearest
    axle on plain track; short of the whole piece on points or a crossing, §3.8). That's what `clearReach` did with a
    walk of its own.
  - A line's train sections don't manage is booked, and runs as before (the router's locks).
  - A hand-run train on a line's network was already booked by sections slot to slot (`LineInfo.loose`): that's its
    way to the next waiting point. It still stands short of a train ahead (`ownWay` without booking).
  - Cost: 0.49 µs a call (`sections-qa-putdowns.test.ts`, the test that held `clearReach` under 50).
- **Line trains read other trains from the table** (`otherOn`, `othersOf`): their cars where they stand, their own way
  where they run.
- **The free road taken as a hand-run train comes to the points, not after a jam** (§3.3, §3.11; `Router.freeRoad`).
  - The way the points lie, unless a train stands or comes on that road facing it, and another road is free for it,
    clear of the points, not against a one-way signal. Then the points are thrown and locked for it at once.
  - The lock is its hold: let go behind it, or after `THROWN_TAKE_TICKS` if it stands short of them; the points then
    go back to the player's way. Out of a dead end's mouth, as `mouthWay` had it.
  - Sections may book a hand-run train onto a loop's other road where the router can throw the facing points for it
    (`SectionsHost.mayThrow`, `Move.thrown`); the router sets and locks them as it comes (`bookedWay`).
  - With the dispatcher on: a road onto a routed train's grant, coming the other way, is taken (the dispatcher's
    `HAND_AHEAD`, folded in, and done at booking for a loop: `routedOn`); a train facing it counts only when it waits
    on the hand-run one (the dispatcher plans round hand-run trains going as the points lie).
- **Deleted:**
  - `Stalls.giveWay`, with `YIELD_S`, `YIELD_RETRY_S`, `gaveWay`, `gaveTo`, `tried`, and `StallsHost.otherRoad`,
    `routed`, `goal`;
  - `Router.giveWayRoad`, `GIVE_WAY_LOOK`, `gaveWayThrows`, `thrownAt`, `thrownTaken`;
  - the dispatcher's `HAND_AHEAD`, `giveWayAhead`, `handFront`, `handThrows`;
  - `clearReach`, `clearHeld`;
  - `zoneOf`, `zoneFor`, `zoneMarks`, `zoneMarksOf`, `putZone`, the zone and its memo;
  - `LineInfo.foreign`.
- **Tests:**
  - The harness's `Report.gaveWay` is `freeRoads` (points thrown for hand-run trains, `Router.freeRoads`).
  - Checks that counted the give-way now check what the player sees. The sawmill map: Willow, and only Willow, goes
    into the mill spur (was: `gaveWay ≥ 1`, `gaveWayThrows ≥ 1`). `crossing-merge`'s "routed: one": both reach the
    shared track, nobody stuck, no overlap (it dropped `gaveWay ≥ 1`). "Nobody gives way" became "no other road
    taken" where the track has no other road; `deadEndMouthThrown` drops it (its mouth throws are the case).
  - Town ring: seed 6, which stalled with the route (nose to nose on the wye), came off `KNOWN`.

## What stays, and why

- **`boxed.ts`, the boxed-in convoy's excuse.** Without it, "a route never makes it worse" fails on fuzz seeds 74 and 79
  at 1800 s, as in step 8: all hand-run 169 stops, routed 1 stop and 1 stall, each one boxed-in convoy as it began. That
  is the user's decision (4) (a convoy into a dead end is said stuck, the fix a passing loop): a true deadlock the route
  makes, which no free road gets out of (rerun on the code head: the same numbers). Seed 77 is still its `KNOWN_WORSE`
  entry (two hand-run trains head on in a line's end: 63 stops all hand-run, 2 routed, as on main).
- **`LineInfo.loose`:** it's how a hand-run train on a line's track books its way, slot to slot (§3.10's "to the next
  waiting point"). It isn't one of the cases this step was to delete.
- **The room rule's count of trains standing on a line's loops that aren't its own** (`spareCut`, `parked`, `other`,
  `spareOn`): it's the room rule and the cards, not a hold. It reads the trains where they stand, as before.
- **`THROWN_TAKE_TICKS`, `THROWN_AGAIN_TICKS`, `roadFree`:** the free road's own rules now (how long a thrown lock waits
  for its train to set off; not thrown again for a train that stands where they were put back; the other road free for
  the train's length).

**Behaviour that moved, each with its cause:**
- **own-12-big, dispatcher off (jams):** 80.3 → 75.3 stops and 49.7 → 48.0 jams over its 3 seeds, and `lockRun` on 2
  seeds (2 and 3) where main has it on 1 (seed 1, which the branch runs clean). Each is the same break at the same
  points 79: a routed train of a line sections don't manage following another over them while that one's lock still
  holds them. Its plan finds no way on through them to its stop (`planWay` −1), so the router's `walk` asks for nothing
  there and it runs over them as they lie. That's the router's own path, unchanged here (main breaks it the same way);
  the trajectories moved it from one seed to two. Left as found: changing the router's walk would move every gate again.
- **fuzz seed 18, dispatcher on (fz40):** `heldFree` once at 15.1 s, a counted kind main already breaks on 9 seeds in
  this mode (now 10). On main the dispatcher's early throw (`HAND_AHEAD`, 700 mm out) sent the hand-run train through the
  loop's free road while the routed train waited 3 s in the other; now it's booked onto that road at its points and
  waits there about 9 s while the routed train goes first, which the shadow would have let go. Before the last fix it
  stalled for good (booked onto the road the routed train was granted, head on): now 22 stops in 600 s, no stall.
- **fuzz seeds 92 and 69, dispatcher on (fz200):** 92 stalls at 61 s where main doesn't (main breaks `heldFree` there
  instead), and 69 stalls at 60 s with 1 stop where main's train 0 got 21 before its 3 stalls. Both are one shape: a
  hand-run train standing in a passing loop's road going out one way, the dispatcher sending a routed train into the
  loop's other road the same way, and a third train coming the other way with no road left (the loop full one way;
  sections' `lastRoadFor` keeps that last road for their own trains, the dispatcher doesn't plan round a hand-run train
  standing in a loop). The runs part from main's within the first 25 s (seed 92), so main never meets it there. The
  dispatcher's planning; left for its own branch.
- **fuzz seed 96 (fz200, both modes):** the same stall as main's, said 3 s sooner (1775 s stuck against 1772).

## Numbers

### npm test

| | dispatcher off | dispatcher on |
|---|---|---|
| main | 8746 passed of 8871 | 57 failed |
| branch | 8745 passed of 8870 | the same 57 failed |

- The branch's one test fewer is `deadEndMouthThrown`'s dropped check (above).
- With the dispatcher on, the 57 are the tests written for it off (as in step 8): line for line the same on both.

### fuzz:long, 40 seeds × 600 s

| | main | branch |
|---|---|---|
| dispatcher off | 0 broke; seed 39 stalls (too-many) | the same lines |
| dispatcher on | 12 broke, 3 stalled | main's lines and `heldFree` on seed 18: 13 broke, 3 stalled |

### fuzz:long, 200 seeds × 1800 s

| | main | branch |
|---|---|---|
| dispatcher off | 0 broke, 21 stalled | the same 21 (seed 96 said stuck 3 s sooner) |
| dispatcher on | 58 broke, 35 stalled | 53 broke, 36 stalled |

With the dispatcher on, by seed:
- `heldFree`, a counted kind: 37 → 35 seeds plain (69, 92 and 148 off; 18 on), 19 → 16 with signals (69, 92 and 148
  off);
- `deadlock`: seed 69's two breaks gone; 64's at 99 s, not 107.6 s;
- stalls: 92 new, 69 one stall begun at 60 s against main's three from 1100 s (both above), 64 and 96 a few seconds
  apart.

### Jams, 24 maps × 3 seeds × 1800 s

| | dispatcher off: stops | jams | dispatcher on: stops | jams |
|---|---|---|---|---|
| main | 7836.7 | 369.0 | 8847.3 | 290.7 |
| branch | 7831.7 | 367.3 | 8847.3 | 290.7 |

- **Dispatcher off:** 23 maps line for line as main (stops, jams, longest stand, breaks). own-12-big: 80.3 → 75.3 stops,
  49.7 → 48.0 jams, longest stand 191 → 252 s, `lockRun` on seeds 2 and 3 where main has seed 1 (above). No
  `blockOne`, no `greenHeld`, no `oneOwner` on any map.
- **Dispatcher on:** every map identical.

### shadow:report

130 runs in each mode. With the dispatcher off, two differ, both with fewer disagreements:
- route-stuck.txt: `shared-points` 18 → 0, `shared-piece` 136 → 47, `ran-unbooked` 14 → 13;
- far-train.txt: `shared-piece` 37 → 32, `follow-close` 32 → 33.

Totals: `held-free` 27 = 27, `shared-points` 23 → 5, `shared-piece` 1971 → 1877, `ran-unbooked` 206 → 205,
`follow-close` 2219 → 2220, the rest equal. With the dispatcher on: the same two, and seed 18 (`held-free` 0 → 1,
`follow-close` 0 → 24, `ran-unbooked` 1 → 0, `held-on-points` 1 → 0; with signals `green-unbooked` 0 → 1). Totals:
`held-free` 61 → 62, `shared-points` 23 → 5, `shared-piece` 1962 → 1868, `ran-unbooked` 130 → 128, `green-unbooked`
954 → 955, `held-on-points` 87 → 86, `follow-close` 2048 → 2073.

### balance:sweep, seeds 0–200

Every one of the 201 seed lines identical to main's in each mode:
- dispatcher off: the same 7 seeds miss a band (49; 53, 74, 75, 91, 106, 176);
- dispatcher on: the same 19.

### bench:tick

The sim and economy tick in µs, over the 10 bug maps, main and branch alternately, six runs each, after every other gate
on an idle machine (`TICK_DISPATCHER=1` for on).

| | main, median of the runs' sums | branch | runs' sums, main | runs' sums, branch |
|---|---|---|---|---|
| dispatcher off | 727.9 | 746.5 | 718.0, 737.7, 637.9, 738.4, 702.9, 762.9 | 741.6, 781.6, 722.7, 765.1, 751.3, 708.8 |
| dispatcher on | 564.5 | 556.4 | 557.4, 596.2, 582.8, 546.1, 571.5, 555.1 | 603.1, 591.7, 558.2, 554.5, 547.0, 540.1 |

- **Dispatcher off, +2.6%,** inside a single run's spread (main's sums 638 to 763). Most maps' medians sit about 5% up,
  which is about what `ownWay` costs for routed trains on lines sections don't manage: about 0.5 µs a train a tick,
  each booking its way so a line's trains see it.
- **Dispatcher on, −1.4%:** noise.
- No budget moved; `perf:check` wasn't run (no GPU here).

## Checks

- **`npm run typecheck` and `npm run lint`:** clean.
- **CI:** run 48865496083 on `630c413` is green: unit 4/4, lint, plan + build and the 12 e2e shards. (Run 48863181572 on
  `9d19560` was cancelled by the push after it.)
- **Found by the gates and fixed before `630c413`:**
  - `route-stuck.txt`, `oneOwner`: a train's own way followed another onto points by axles; now it stands short of
    points or a crossing another train is on.
  - With the dispatcher on: fuzz seed 161 (a stall: the free road's facing rule is the give-way's replacement there, so
    it applies when the facing train waits on the hand-run one); the wye 2×mix routing cases (the facing rule had sent a
    hand-run train into a leg the dispatcher then let a routed train into); `linelessWithLine` (69 stops against 80:
    `HAND_AHEAD`'s throw, now done at booking, and the router reading a hand-run train's booked way from sections in
    both modes); fuzz seed 18 (head on in a loop: the other road offered only clear of routed trains' track).
- **The measurements behind the deletions** (throwaway switches, not in the branch):
  - zone, `clearReach` and the `foreign` checks all off, before §3.10: 3 of 2,978 routing, economy, sim and bug-map
    tests failed (a memo counter and two QA put-down cases); with the table reads they pass.
  - the give-way alone off, before the free road: 14 failed (the sawmill map, the boxed-in loop lines, the town ring,
    `crossing-merge`, stall seed 161); with the free road they pass on their player-visible checks.
- **Background runs:** every gate ran from a resumable script (each step marked done with its exit code), waited on in
  the foreground. The branch's first gate run (on `9d19560`) was stopped and rerun whole on `630c413` once fz40 found
  seed 18.
