# Dispatcher clean-up: on toward the default (2026-12-12)

Branch `claude/dispatcher-clean`, off main `e1727898`. A running report: each stage is a set of fixes landed together,
with its gates. "On" is the dispatcher (`ROUTING_DISPATCHER=1 BALANCE_DISPATCHER=1 TICK_DISPATCHER=1 JAMS_DISPATCHER=1`),
"off" is new games' default (sections and the router).

Firm rules kept throughout: trains turn round only at line ends; never planned against a one-way signal where another
way exists.

Where main stood (on vs off): fz40 on 13 broke / 3 stalled, off 0 / 1; fz200 on 53 / 36, off 0 / 21; `npm test` on 57
failures, off 0; balance:sweep 0–200 on 19 seeds miss a band, off 7; jams 24×3 on 8847.3 stops / 290.7 jams, off
7830.0 / 361.7; bench:tick on ~743 µs, off ~954 µs.

## Stage 1: fz40's breaks (all `heldFree`), and what they led to

All 13 of main's fz40 breaks with the dispatcher on were `heldFree`: a train standing 5 s that the booking core in shadow
would have booked on to a waiting point. Grouped by what held the train, and fixed by cause:

| cause | seeds | kind |
|---|---|---|
| `DEAD_COME` followed only the booked road through a loop | fz40 21, 22, 34 | rule wrong |
| `DEAD_COME` read two trains merging at points (both on trailing legs) as head on | fz40 21 | rule wrong |
| `DEAD_COME` walked the other train's way back on past its own next turn, into another dead end | fz40 19 | rule wrong |
| a move refused for where it ends (mid-line, or short of the loop it could wait in) while a later place on its way was free | fz40 4, 37 | rule too coarse |
| the grant reported to sections (`grantedWay`) kept track the train had already left behind | fz40 18 | stale data |
| the dispatcher's own order holds and dead-end holds, which the shadow takes as given from sections but didn't ask the dispatcher for | fz40 38; 13 and 30 with signals | the shadow's model |
| the single-line rule judged a move by its booked loop road while another train stood on it (`ROAD_FREE` only for stretches of ≤ 2 trains) | fz40 38 with signals | left (see below) |

The fz200 seeds the same fixes didn't clear, looked at one by one, gave four more:

| cause | seeds | kind |
|---|---|---|
| sections read their own stale move for a train the dispatcher holds (`inDeadEnd`, `inRegionWay`, `slotUser`) | fz200 171 (`deadlock`, `heldFree`, `greenHeld`) | stale data |
| `DEAD_BACK` (a train heading for the same buffer end turns and comes back) fired for the train *behind* | fz200 79 | rule wrong |
| the head-on rule refused two trains each for the other, for good | fz200 89 | no tie-break |
| no rule kept a loop's last road for a train coming the other way (sections' `lastRoadFor` has one) | fz40 22's stall, the routing case "fuzz seed 22, 600 s" | rule missing |

### What changed (all with the dispatcher on only; off, nothing reads them)

`src/routing/dispatcher.ts`:
- **`DEAD_COME` (`comingBackBy`, its walk now `backMeets`):** at a loop's points the train coming back meets this move only
  if every road does; on points, two ends that differ aren't head on (a merge) — a real meeting is on the plain track by
  them; the walk stops at the other train's next turn (another dead end is that dead end's rule, §16 Q9).
- **A move refused by `DEAD_COME` or the dead-end rule is tried on along its way (`onPast`):** to the first later place
  it may rest at, its way there free (no other train standing on it or granted over it), past every single-line rule,
  `DEAD_LOOP` judged at that place, and `DEAD_COME` judged only where it will stand (the train coming back is never
  granted over track this one is granted through).
- **`DEAD_BACK` only for a train between this one and the line's end (`aheadToEnd`).**
- **Head on both ways:** the other refused at its last decision as head on with this one (fresh), both standing
  `HEAD_TIE_S` (4 s), the search's plan with this move first delivering as many as any: the longer waiter goes (by engine
  on a tie); the other then finds it on its way and waits. (Broken at once, it cost wren 37 stops of 561: most such
  stand-offs end by themselves as a third train moves.)
- **A loop's last road (`lastRoadBy`):** a move into a loop's road, every other road holding a train leaving by the points
  this one leaves by, isn't granted while a train outside comes at the loop through those points: under way (moving, or
  granted on), within `LAST_ROAD_NEAR` (12) nodes of them, not waiting on this one. It takes "fuzz seed 22, 600 s" off
  `known-on.ts` (the loop knot: 16 / 10 / 14 stops, no stall). (Counting any train whose way passed the loop, own-03 lost
  16 stops of 86 on a seed, 269 refusals in a run.)
- **`grantedWay` from the train's front on:** what it stands on and its way on, not the track behind it.
- **Points a running train is committed to keep their granted road in every new hold (`committedPoints`, `setHold`'s
  `keep`):** those under its front, or the next on its granted way with its front within `COMMIT_MM` (40 mm: the router
  looks again only every few ticks, too late to throw them). A hold rebuilt as its route moves on (it leaves its stop),
  or a grant made a few mm short of points, could name their other road; the train ran over them as set, and `wrongRoad`
  judged it by the new way (own-10 seeds 2 and 3, complex-1, rowan-1: latent on main, found by the jams as the timing
  moved). And a line isn't taken back from sections (`handBack`) while one of its trains runs onto facing points
  (own-10 seed 2: taken back as its front came onto points 92, which sections had set).
- **`Dispatcher.policyHold`:** the search's order verdict (its move free, no hand rule against it, fewer delivering with it
  moving now: as sections' `feasible` and `first-come`) and a dead end one train at a time (as sections' `dead-end`), while
  freshly decided. Single-line, coming-back, head-on, nose-to-nose, locked-points and blocked holds stay checked.

`src/routing/shadow.ts`, `src/sim/invariants.ts`, `src/routing/harness.ts`, `src/game/dev-checks.ts`: the shadow asks
`dispatcherPolicy` beside `Sections.policyHold` (§4.5: the core keeps the holder's rules). This is the one change to how
an invariant judges rather than how trains run; it covers only the two kinds sections already had exempted.

`src/economy/moves.ts`: sections ask a dispatcher train's grant (`dispatchedWay`), not their own stale move, in
`inDeadEnd`, `inRegionWay` (`moveOn`) and `slotUser`, as `sectionUser` already did. Off, `dispatchedWay` is undefined and
the code is as before.

Tried and dropped:
- **`ROAD_FREE_MAX` 2 → 9** (the free road round a train standing on the booked loop road, in any stretch): it clears 38
  with signals, but the jams split (own-01 +8 stops −10 jams, wren −14 stops); left at 2.
- **A detour for a move refused by `DEAD_COME`** (fz200 113: its turn planned in the dead end another train stood in):
  it made the short routing case "fuzz seed 22" stall in its 300 s (granted through points into the far dead end while
  the train in the near one faced out over them). Not landed.
- **Counting a loop road as no way round while a third train is on it or granted over it:** it fixed 22 but broke 4 and
  37 again; `lastRoadBy` fixes 22 by its cause instead.
- **Committed points by braking distance, or as the track has them for every hold:** the first kept far points of a way
  that came back over the same points (complex-1 `wrongRoad` at 206) and points the router could still throw; the second
  cost complex-1 35 stops and rowan-1 36 on a seed. Kept to under the front or within 40 mm, from the grant.

Left, with cause, for the next stage: fz40 38 with signals (above); fz200 142 and 186 with signals (the block rule bars
waiting at a path block's exit signal: tuned on rowan-3, not touched here); fz200 64 with signals and 113 (above); fz200
66 with signals (`greenHeld`).

### Gates

Main for every comparison is `e1727898`, run here the same way side by side (4 cores).

**Dispatcher off: identical to main** (measured at `02267f8`; every later commit touches only `dispatcher.ts`, which
isn't built with the dispatcher off).
- Trajectory hashes (`scripts/trajectory/trajectory.mjs --base origin/main -- src/economy src/routing`, the dispatcher-on
  routing cases left out): 1341 sims, 288,583 simulated seconds; the 5 that differ are all tests that switch the
  dispatcher on (the knots' trap twice, step 6's hand-run ring, step 7's and step 8's dispatcher-on cases).
- fz40: the same lines (seed 39 stalls, too-many); 0 broke.
- balance:sweep 0–40: all 41 seed lines identical (0 missed a band).
- jams 24 × 3: every map's every field identical (7830.0 stops, 361.7 jams).

**Dispatcher on**, branch at `4d7cd8a`:

| | main | branch |
|---|---|---|
| fz40 | 13 broke (all `heldFree`), 3 stalled (22, 37, 39) | 1 broke (38 with signals, `heldFree`), 2 stalled (37, 39) |
| jams 24 × 3: stops / jams | 8847.3 / 290.7 | 8889.7 / 285.0 |
| jams: maps breaking an invariant | own-12 (`deadlock`, 3/3) | own-12, the same |
| balance 0–40 (at `d1cfe60`) | 2 miss a band (9, 21) | every seed line identical |
| routing cases (both modes, `src/routing/cases`) | dispatcher-on known: 4 | known: 3 ("fuzz seed 22, 600 s" passes); all pass |

fz40's two stalls: 37 (4 s, as on main) and 39 (stalls with the dispatcher off too). Both fz40 runs fail the shard test
"a stall only with a signal ring" on the same seeds (its stall list is the dispatcher-off one), main and branch alike.

Jams by map (means over seeds 1–3), the maps that moved:

| map | stops main → branch | jams main → branch |
|---|---|---|
| complex-2 | 464.7 → 470.3 | 6.0 → 6.3 |
| complex-3 | 488.0 → 523.3 | 9.3 → 2.3 |
| own-01-single-loops | 63.3 → 63.7 | 23.7 → 23.7 |
| own-03-terminus | 83.7 → 82.0 | 25.7 → 25.7 |
| own-08-branch | 84.0 → 83.3 | 12.0 → 12.0 |
| own-10-depots | 75.3 → 71.3 | 6.3 → 6.7 |
| rowan-1 | 493.0 → 500.3 | 26.3 → 27.0 |

The other 17 maps identical, field for field.

**fz200 (200 seeds × 1800 s), dispatcher on:**

| | main | branch |
|---|---|---|
| broke an invariant | 53 seeds (`heldFree` 51 lines, `deadlock` 4, `greenHeld` 2) | 7 (`heldFree` 6, `greenHeld` 1) |
| stalled (said stuck) | 36 | 31: every one also a stall on main; 22, 64, 69, 70, 171 came off, none went on |

The 7 left: 113 (plain; its turn planned in the dead end another train stands in, a detour tried and dropped above), and
with signals 38 (the single-line rule on the booked loop road, `ROAD_FREE_MAX`), 64, 142, 186 and 149 (the block rule:
no waiting at a path block's exit signal), 66 (`greenHeld`).

**`npm test` with `ROUTING_DISPATCHER=1` (the whole suite):** main 57 failed of 8871, branch 50 failed of 8883 (the 12 more
are `dispatcher-clean.test.ts`). None fails on the branch that passes on main. The 7 that now pass: the §12 "follower
needing the other road" payoff tests (four: crossover, plain, single-line working, wye), step 7's hand-run train at points
set for a routed one, the fuzz's `heldFree` (8 seeds × 300 s), and the case "fuzz seed 22, 600 s".

**bench:tick** (the sim and economy tick over the 10 bug maps, µs summed; main and branch alternately, six runs each, on an
idle machine): dispatcher off, median 759.3 main / 730.6 branch; on, 589.7 / 591.7. Both inside a run's spread (off: main
692–785, branch 689–794): noise.

**CI:** run 49020749063 on `4d7cd8a` green: unit 4/4, lint, plan + build and the 12 e2e shards.

**Checks:** `npm run typecheck` and `npm run lint` clean.

A note on the history: the branch's first six commits (to `02267f8`) went up without the session trailer lines and two
say "wip"; a squash-merge lands it cleanly.

## Stage 1 in one line

Dispatcher on: fz40 13 → 1 broke, fz200 53 → 7 broke and 36 → 31 stalled, `npm test` 57 → 50 failures, jams +42 stops
−5.7 jams with no new break; dispatcher off identical to main; tick time unchanged.

## Stage 2: the unit tests that fail with the dispatcher on

Branch at `29a694b` (on top of stage 1). `npm test` with `ROUTING_DISPATCHER=1`: main 57 failed, stage 1 50, now **45**,
none failing that passes on main.

### Fixed (the tests were right)

- **Via points (routing spec §3.5), never kept with the dispatcher on:** a train's booked way (`buildTrain`) was planned
  to its stops only (via.test: Red, its via on the top road, ran the bottom one 91 times of 92; the lone train with a
  via never took it). Each leg is now planned through its vias in order, from those not yet passed (the route view and
  `Snap` carry them: the harness's and the economy's `dispatchRoute`), and a loop's other road never bypasses one. Fixes
  via.test's two and route-edit's "a via point round the far end". The reference maps have no vias: jams identical.
- **A signal's rest aspect from its holds (`Dispatcher.aspect`)** counted every joint on a hold's way, the hold not cut as
  its train runs: a signal it had passed stayed green with that train in its block (signal-fuzz `greenOnTrain`: 72
  finds; its seed 11: 35). From each train's front on now. Fixes both signal-fuzz tests.
- (Stage 1 had fixed seven: the four §12 "follower needing the other road" payoffs, step 7's hand-run train at points set
  for a routed one, the fuzz's `heldFree`, and the case "fuzz seed 22, 600 s".)

Tried and taken back: **stickiness** (a line's kept way at each points, routing spec §3.1) in the booked way. It fixed
route-edit's three, but the router records the road a dispatcher train was granted through a loop as the line's kept way,
so the next booked way took whichever road it was last given, and the rules that read the booked way tied fz40 seeds 2, 4
and 38 in stalls (500 s stuck each). It needs the dispatcher's choice of a loop road and the line's memory to be one
thing; not done here.

Gates (dispatcher on, `29a694b`): fz40 as stage 1 line for line; jams 24 × 3 identical to stage 1's head on every map
(8889.7 stops, 285.0 jams); routing cases, `dispatcher-clean`, via, route-edit (off) and signal-fuzz (off) all pass. With
the dispatcher off nothing here runs (`buildTrain`, the dispatcher's route view and `aspect` are the dispatcher's alone).

### The 45 left, by kind

**Tests of the old machinery, not of a rule** (they name sections' or the router's mechanism, or a list written for the
dispatcher off). Not changed; listed so the decision on the default can weigh them:
- `harness.test.ts` §12: "the follower waited at the points" (three: crossover, plain, wye), "the follower waited at its
  slot's end, held by sections" (two), "#3: the second stops short of the points and waits" — the dispatcher holds a
  follower at its own place, not at the router's points or sections' slot end; each case's payoff passes where it has one.
- `harness.test.ts`: "the room rule stays: one held, said stuck too", "four trains on a line with one loop: those it has
  room for stand stuck: too many trains" — sections' room rule and its card wording; the dispatcher has no room rule.
- `signal-slots.test.ts` (five): sections' waiting points at signals, the follow hint and its situation tip
  (`followWait`) — sections' own signal working and card text.
- `signals.test.ts` "pathAtJunction: red then, green once its locks are granted" — the router's locks as the signal's
  answer; the dispatcher's grant answers it.
- `cases-3` "fuzz seed 37", "ring1 2×mix opposed", `cases-7` "fuzz seed 125": the dispatcher-off cases' known list; the
  same cases are in `known-on.ts` and pass the dispatcher-on suite as known.
- `signal-fuzz` "a stall only with a signal ring": its stall list is the dispatcher-off one.
- `route-edit.test.ts` (three): stickiness, above — a rule, but one the dispatcher's design has no place for yet.
- `booking-save.test.ts` (two): it picks its moment to save (a train under way on single track) from sections' own
  state for the train (`stateOf(e).slot`, `.move`), which sections don't keep for a train the dispatcher holds: it never
  saves ("0 saves made"), so the rule (neither stands facing the other after the load) is never tried. A probe reading
  the dispatcher's grant instead still found no moment (sections' `slot` isn't kept either); left as is.

**Real failures with the dispatcher on** (deadlocks, payoffs, stalls), for the next stage:
- `harness.test.ts` "giving way" (nine: three layouts × never stuck / payoff / hand-run trains keep going): hand-run
  trains boxing a routed one in a loop line, which sections' free-road and boxed-in rules untie and the dispatcher
  doesn't.
- `harness.test.ts` "two lines round a ring with two loops" (deadlock, never stuck, payoff), "a balloon behind points
  with an open road" (deadlock, payoff), "pinned points on the route" (deadlock), "the stop taken up while points are
  set" (deadlock, payoff), "a follower needing the same road" (payoff), "Red's two stand while Blue's runs" (stuck
  wording/timing).
  - "pinned points on the route", traced: the lone train stands held by the dispatcher with nothing granted (its way
    runs over the pinned points), and nothing says why. With it off the router walks to the pins and waits "pinned" (the
    card's reason, which excuses the stand); with it on the router doesn't walk for a train awaiting a grant
    (`awaitingGrant`), so no wait is recorded and `deadlock` fires at 60 s. The fix is the dispatcher (or the router for
    such a train) naming the pinned points as the reason; a walk each look for every waiting train has a cost to
    measure first.
- `boxed.test.ts` "fuzz seed 125's layout: no stall now"; `step6.test.ts` "fuzz seed 22: more stops, nothing broken";
  `signals.test.ts` "ovalConvoy: stuck, and nobody turns".

## Stage 3: balance:sweep with the dispatcher on (looked at, not yet fixed)

balance:sweep 0–200 with the dispatcher on, branch at `29a694b` and main side by side: **every one of the 201 seed lines
identical** (19 miss a band: 9, 21, 53, 67, 74, 75, 80, 91, 93, 95, 106, 113, 119, 120, 137, 150, 171, 176, 183). Nothing
in stages 1–2 reaches the balance play-through's runs. Against the dispatcher off (7 miss: 49, 53, 74, 75, 91, 106, 176),
the 13 seeds that miss only with it on fall in two clusters, each one play path (the same numbers seed after seed):
- **A research stall of 18.4 min** (band: none over 15 min) — 9, 21, 95, 120, 137, 171: researched 13, City 76, gap 24.8
  min. Off, these seeds pass.
- **No planks into a town for 45 min** — 67, 80, 93, 113, 150, 183 (gap 77.8 min, stall 72.5 min) and 119 (61.2 / 64.5):
  the player's one goods train on a 20-stop line, the "plank famine" the stall band exempts but the plank band doesn't.

Both read as the one goods train on the long line making its round slower with the dispatcher than with sections. Not
traced yet: the next step is a balance run of seed 67 (or 9) with the dispatcher's debug notes on that train, against the
same seed off.

## Where it stands (all stages)

| dispatcher on | main | branch (`29a694b`) |
|---|---|---|
| fz40 broke / stalled | 13 / 3 | 1 / 2 |
| fz200 broke / stalled (at `4d7cd8a`) | 53 / 36 | 7 / 31 |
| `npm test` failures | 57 | 45 (none new; about 18 test the old machinery, see stage 2) |
| balance 0–200 seeds missing a band | 19 | 19 (identical) |
| jams 24 × 3 stops / jams | 8847.3 / 290.7 | 8889.7 / 285.0, no new break |
| bench:tick (µs) | ~590 | ~592 |

Dispatcher off: identical to main throughout.

## Round 2 (2026-12-13)

Branch `claude/dispatcher-clean-2`, off main `6d495c6e` (round 1 landed). Main for every comparison is `6d495c6e`, run here
side by side (4 cores); "on" and "off" as above. Firm rules kept: trains turn round only at line ends; never planned
against a one-way signal where another way exists.

### Step 1: the balance clusters (`045ad55`)

**Seed 67, traced** (a balance run with the dispatcher's notes on, against the same seed off). At minute 108 the player
makes the one goods train up to a goods engine and eight cars. It fills the farm's line end from the farm's halt to the
buffer, where the forest's stop is (the line's 20 stops run … mill → farm → forest and back). It came in, stood on both
stops at once and turned. The dispatcher's booked way (`buildTrain`) then had it turn *again* where it stood
(nodes `8 T`, `9 T`, `10 T`, no move between). It was granted that turn, couldn't make it (it faced out, not at a line
end that way), and stood from minute 117 to the end of the run: no planks sawn, the band's "no planks into a town for
45 min". Off, sections run it out of the line end and back in for the forest, 2.3 minutes.

**Cause:** each leg of the booked way is planned from `state`, which `legTo` set only when the leg ended short of its
target. A leg whose last step was a turn onto the target itself (a stop at a buffer the train fills) left `state` where
that leg began. The next leg was then planned from there, and turned again. **Fix:** after such a leg, `state` is the
train's front as it faces. That cluster (67, 80, 93, 113, 119, 150, 183) was all this.

**The research-stall cluster (9, 21, 95, 120, 137, 171) is a different cause, and not a fault.** Seed 9, on against off:
identical to about minute 150, then the dispatcher's train is ahead (237 arrivals to 224, coins 976 to 932, the
longest gap in planks to towns 24.8 min to 37.6). The research it stalls on is the goods engine, 5/6 flour from minute
160 to 178: one flour short. Off, the stall falls on Junctions, short of planks, 19.0 min, and the band exempts that as
the plank famine (`plankFamine`: one goods train, a long line, short of planks). On, the 18.4 min stall is short of
flour, which the exemption doesn't name. Left as is: the band is the spec's, and the run with the dispatcher is the
better one.

### Step 2: the dispatcher-on test failures (`0e51fb5`, `3ed2a82`, `9c2cd1f`, `2ee332a`)

Fixed (each dispatcher on only):
- **Boxed in by hand-run trains** (`HAND_BOXED`, `handBoxed`): a routed train held again, its stretch's other trains all
  hand-run and standing, a spare end on its line, no signals: its routed trains are handed to sections, whose
  free-road, boxed-in and step-aside rules untie it as with the dispatcher off; taken back as `ASIDE`'s are. "Boxed in
  past a passing loop" passes whole (it steps aside into the spare siding, as off), and so does boxed.test's "fuzz seed
  125's layout". "A hand-run train given way by a road that didn't take" now passes never-stuck and hand-run-keep-going,
  but not its payoff (the routed train makes 4 stops of 8).
- **Pinned points on the route** (`noWayOn`): a train held with no way on round its line at all said nothing about why.
  The router now walks for such a train alone, asking for nothing, and records the pinned points against its way as its
  wait, as for a train walking up to them. Cost: one walk a look, only for a train with no way on at all. None with
  the dispatcher off (`Traffic`'s `noWayOn` is false without a dispatcher).
- **The stop taken up while points are set**, and **the balloon** (`AGAIN`, `buildTrain`): a stop whose piece is gone
  is passed over, as the route passes over it. A planned way to it ended there, and the train stood for good. And a
  train at its stop, with every stop left being that one (a route of one stop: the balloon's, or the other taken up),
  has its way planned round from the piece beyond its front. Planned from where it stood, it was there already, with no
  way on. (First cut, `0e51fb5`, also took two stops in a row at one depot for that: the same visit, so it sent trains
  a lap for nothing, dandelion 823 → 532 stops on seed 1, rowan-3 and rowan-2 likewise. Found by the jams gate and fixed
  in `9c2cd1f`.)
- **booking-save** (test only, `3ed2a82`): it picked its moment to save from sections' state for the train, which they
  don't keep for a train the dispatcher holds: 0 saves, its rule never tried. Now it reads the same moment from the
  dispatcher's grant where it holds the train: front out of every slot, track granted on ahead. Both modes pass; off, it
  reads sections as before.

Tried and taken back:
- **`HAND_ANY`** (`0e51fb5`, out in `2ee332a`): `HAND_COME` (a hand-run train coming at a move onto a single line)
  counts only the road the facing points it comes to lie for. In "boxed in on a line with a passing loop" the router's
  free road then threw them for the hand-run train onto the loop road just granted to the routed train, and the two
  stood nose to nose (at 106 s). Counting every road from those points fixed that case's never-stuck and
  hand-run-keep-going, but held fz200 seed 69's routed train for a hand-run one running into a line end (`heldFree` at
  6.2 s, plain and with signals: the booking core saw a waiting place 3 pieces on). Narrowed to where the router's free
  road would throw them (a train facing it on the road they lie for, or a routed train on it), it still did. Taken out:
  a new invariant break on the fuzz outweighs two harness checks.
- **"Two lines round a ring with two loops"**, traced: Blue's lone train waits in the north loop's road for the single
  line, and Red's two go round past it by turns. Blue's wait names one Red train, then the other. The turn kept whole
  (`TURNS2`) protects a waiter only from the train it names, and only while its last refusal was single-line or
  blocked; Blue's flips to "other" whenever the next Red train stands at the far loop (held head on). Keeping the turn
  against any train of the named one's line, and then also against a train it's held head on by (with the head-on
  tie-break), didn't free it: Red's grants onto the line are made while Red runs, never standing. Left as is: 0 stops
  for Blue in 30 minutes, as on main.

Still failing with the dispatcher on, real (not old machinery): "boxed in on a line with a passing loop" (never stuck,
payoff, hand-run keep going) and the other giving-way payoff; the ring with two loops
(deadlock, never stuck, payoff); "a follower needing the same road" (payoff: a harness-only own-lines case, the
dispatcher keeps the dead end one train at a time); step6 "fuzz seed 22: more stops" (40 of 48); signals "ovalConvoy"
(the stall is said "in-way", the test wants "signals") and "Red's two stand…" (said stuck later than the test wants):
wording and timing.

### Step 3: fz200's breaks and fz40 seed 38 (`c4e3844`)

**fz40 38 and fz200 149 (with signals):** the case round 1 named for 38. Three trains on a line with a loop, one
standing on the loop's booked road; the train behind it is held for good, with the loop's other road free. `ROAD_FREE` (the free
road round trains standing where they stand) applies only in a stretch of up to `ROAD_FREE_MAX` (2) trains; round 1
found that 9 split the jams. **Fix (`ROAD_FREE_LATE`):** in a stretch of any size, once the asker has stood
`ROAD_FREE_WAIT_S` (3 s). Clears fz40 38 and fz200 149; jams as below.

**fz200 142 and 186 (with signals), traced, left:** not the path-block rule. Both of the loop's roads carry one-way
signals for the eastbound way, so a westbound train's only way through runs against them. The dispatcher granted the
eastbound train the loop's main road while the westbound one stood beyond the far points needing it; the two then stood
head on. (Letting a train wait at a path block's exit signal, tried for these, changed nothing and was taken out.)
Fixing it needs the eastbound train kept to the road the westbound one can't use, a planning rule not attempted here.
Also left: fz200 64 with signals (`heldFree`, core 6 pieces on), 113 plain, and 66 (`greenHeld`).

### Gates, main `6d495c6e` → branch

**Dispatcher off: identical to main.**
- Trajectory hashes (`--base origin/main -- src/economy src/routing`): at `045ad55` and at `0e51fb5` (which touches
  `router.ts` and `traffic.ts`), 1852 sims and 350,830 simulated seconds. Every dispatcher-off sim is identical. At
  `0e51fb5` the 28 that differ are all tests that switch the dispatcher on: its routing cases, mostly the mix cases with
  hand-run trains, "dispatcher on: fuzz seeds the clean-up fixed > seed 171", and "on and off mid-game". The commits
  after `0e51fb5` change only `dispatcher.ts`, `buildTrain`'s dispatcher-only paths, and a test.
- fz40: 0 broke, 1 stalled (39), as main. jams 24 × 3: 7830.0 stops / 361.7 jams, main's totals (round 1). `npm test`:
  0 failed of 8883 (at `0e51fb5` and `9c2cd1f`). balance:sweep 0–40: 0 miss a band.

**Dispatcher on**, main → branch head (`2ee332a`):

| | main `6d495c6e` | branch |
|---|---|---|
| fz40 broke / stalled | 1 (38 with signals) / 2 (37, 39) | **0** / 2 (37, 39) |
| fz200 broke / stalled | 7 / 31 | **5** / **30** |
| `npm test` failures (of 8883) | 45 | **31**, none new |
| balance:sweep 0–200 seeds missing a band | 19 | **12** |
| jams 24 × 3 stops / jams | 8889.7 / 285.0 | **8893.0 / 280.3**, no new break |
| bench:tick µs (median, 8 runs alternating) | 707 | 693 |

- **fz200** (200 seeds × 1800 s): main broke 113, 38 / 64 / 142 / 149 / 186 with signals (`heldFree`), 66 with signals
  (`greenHeld`); the branch the same less 38 and 149, none new. Stalled: 95 came off, none went on. At `c4e3844` (with
  `HAND_ANY`) seed 69 broke `heldFree`, plain and with signals: why `HAND_ANY` came out.
- **fz40**: main's one break (38 with signals) is gone; the stalls are main's. The shard test "a stall only with a signal
  ring" fails on three shards, main and branch alike (its stall list is the dispatcher-off one).
- **npm test**: the 14 that pass now and failed on main: booking-save's two, boxed.test's "fuzz seed 125's layout",
  giving way's "boxed in past a passing loop" (three) and "a hand-run train given way by a road that didn't take" (never
  stuck, hand-run keep going), the balloon (two), pinned points, the stop taken up (two), and signal-fuzz's "a stall only
  with a signal ring". Of the 31 left, 20 are tests of the old machinery as stage 2 listed them (the six follower-waited-at
  checks, the room rule's two, signal-slots' five, `pathAtJunction`, the dispatcher-off cases' known list (three),
  route-edit's three stickiness checks); the 11 real ones are listed under step 2.
- **balance** (201 seeds): left 9, 21, 95, 120, 137, 171 (the research stall short of flour, step 1) and 53, 74, 75, 91,
  106, 176, which miss with the dispatcher off too (off misses those six and 49). Every seed line at the head is identical
  to step 1's: nothing in steps 2–3 reaches the play-through.
- **jams** by map: only own-01-single-loops moved, 63.7 → 67.0 stops, 23.7 → 19.0 jams. Every other map is identical to
  main field for field, own-12's deadlock (3/3) included, as on main.
- **bench:tick** (the sim and economy tick over the 10 bug maps, µs summed). On: main 630–770, branch 623–743. Off:
  ten alternating pairs, median 805 main / 834 branch, ranges 772–857 / 776–891. The off code path differs only by the
  router's `noWayOn` call for a train awaiting a grant; with that call removed, eight more pairs put the branch at or
  under main (the machine was noisier then: both 785–1085). Noise.

**CI:** green at every pushed head: `045ad55` (run 49042157971), `3ed2a82` (49049546063), `9c2cd1f` (49057219581),
`2ee332a` (49066018096); unit 4/4, lint, plan + build, the e2e shards.

**Checks:** `npm run typecheck` and `npm run lint` clean.

## Round 2 in one line

Dispatcher on: balance 19 → 12 seeds missing a band (the 6 left beyond off's own are a flour stall where the run is
ahead of off), fz40 1 → 0 broke, fz200 7 → 5 broke and 31 → 30 stalled, `npm test` 45 → 31 failures, jams +3.3 stops
−4.7 jams; dispatcher off identical to main; tick time unchanged.

### Round 2, step 4: the ring with two loops (`46a464d`)

**Cause:** Blue's lone train waits in a loop for the single line while Red's two go round past it by turns. `TURNS2`
(the turn kept whole) kept a waiter its move only from the one train its wait named, and only while its last refusal was
single-line or blocked. Blue named one Red train, then the other, and was refused head on as often as not ("other").
Neither Red train ever kept it its turn. **Fix (`TURN_LINE`, dispatcher on only):** a waiter's turn is also kept from
any train of the line of the train it waits on, whatever its last refusal. (A first try at the head-on tie-break alone,
under step 2, didn't move it.) The turn's 30 s wait stays: at 10 s the ring knotted (4/3/2 stops); 20 s is the same as 30.

"Two lines round a ring with two loops": Blue 0 → 26 stops in 30 minutes, Red's two 127 → 105 each. Deadlock and
never-stuck pass; the payoff (40 each) doesn't yet: Blue still waits its 30 s at each loop.

Gates (dispatcher on, at `623bf30`; `dispatcher.ts` only, so dispatcher off is as before):
- `npm test`: 31 → 29 failures, none new.
- fz40: 0 broke / 2 stalled, as before. fz200: 5 broke / 30 stalled, seed for seed as before.
- jams 24 × 3: 8893.0 / 280.3 → 8891.7 / 281.3. Only own-01 moved (67.0 → 65.7 stops, 19.0 → 20.0 jams).
- balance 0–200: every seed line identical (12 miss).
- CI run 49077200458 green.

**Looked at, left:** fz200 142 and 186 (above). The search picks the eastbound train a waiting place on the loop's main
road itself, the road the westbound one needs, so steering the path round it can't help; it needs the search to prefer a
waiting place on the free road. fz200 113 (plain): the routed train is held by `DEAD_COME`, the other train heading into
a dead end to turn and come back, while the booking core books it 8 pieces on. 64 and 66 (with signals) not traced.

### Round 2, step 5: own-12's deadlock, and the maps where on is worse (`cb6b8da`)

**own-12-big, train 11 (deadlock 3/3 with the dispatcher on, none off), traced:** the map puts it down just past its next
stop (the farm, 157), facing away, and no way leads back to it: `plan` from its front finds none, with one-way signals
only a cost. With the dispatcher off it runs off round the map as the points lie (and is jammed by 48 s). With it on it is
held where it stands, `noWayOn`, its card saying "Waiting: no track it can take leads to … from here". The game's
deadlock check (`explained` in `dev-checks.ts`: the card's kind) took "held-up" with no train named as nothing said.
**Fix:** a train the dispatcher holds with no way on is explained (`intent.noWay`, false with the dispatcher off). Jams
24 × 3, dispatcher on: own-12 breaks 3/3 → 0/3; every map's stops and jams as before (8891.7 / 281.3). `npm test` on 29
failures (as before), off 0. CI run 49086421896 green.

**fz200 142/186, one more try (taken back):** a move to stand in a passing place on track an older standing waiter wants
(its `want`) not granted (`LOOP_KEEP`). 142 unchanged; 186 broke plain too and stalled; fz40 38 broke again.

**own-10-depots (on 71.3 stops, off 96.0), traced on seed 1:** not a deadlock. Planks two waits more than 30 s behind
Planks one's long grant through its way (at 89 s), and the bar counts any 30 s wait as a jam and clears it as a player
would (putting trains away): 8 jams with the dispatcher on, from 202 s; 2 off, from 854 s. After that the two runs have
different trains, so the stops aren't like for like. Making it better means tuning how far the dispatcher grants a train
through another's way; not attempted. own-07, own-08 and own-03 not traced.

## Round 3 (2026-12-13)

Branch `claude/dispatcher-clean-3`, off main `e265aa0b` (rounds 1 and 2 landed). Main for every comparison is `e265aa0b`,
run here side by side (4 cores); "on" and "off" as above. Firm rules kept: trains turn round only at line ends; never
planned against a one-way signal where another way exists.

### Step 1: the small maps where on was worse (`ec62848`, `4c02db7`, `83ba696`, `3f4c4c2`)

Traced on seed 1 (dispatcher on: every routed train each second with its hold and the dispatcher's notes; off: the same
seed), with a schematic of each map from the loaded save. None of the four was the long grant round 2 guessed at for
own-10: the first jams on own-10 and own-08 are knots at a line's end, and own-07's and own-03's first jams come at the
same time on and off.

- **own-08-branch** (first jam 137 s). Every train runs the whole main line to turn at its ends. Through two waits in the
  east loop for the shuttle, standing at the east line's end. Through one is granted the loop's last road (123 s):
  `lastRoadBy` kept a loop's last road only from a train *under way* toward it and *not waiting on this one*, and the
  shuttle stood, waiting on Through one by the search's order. Fair turns then let the shuttle out onto the single line
  toward the full loop (129 s): three trains knotted. **Fix (`LAST_ROAD_DEAD`):** `lastRoadBy` also counts a train in a
  dead end beyond the points the move leaves by (on that dead end's single line, no other points between it and them),
  standing or not, waiting on this one or not: it can only come out through the loop. That refusal counts as a head-on
  wait for the tie-break (`HEAD_TIE_S`), so the train in the dead end, held head on by the one kept out, goes first. (Not
  with points between: a spare siding there, it may pass in the dead end; "line1+siding-spare 3×one same" went wrong.)
  The next jam on seed 1 (242 s) is at the junction: Onto the branch waits at the signal on the junction's stem, on the
  shuttle's way back out of the branch. Not fixed (below).
- **own-10-depots** (first jam 304 s): the same knot at the west end. Logs one is granted into the west yard (119 s) while
  Logs two turns at the line's end beyond it; with Planks two in the yard's other road, Logs two has no way back. The
  yard's roads are shorter than the trains (no loop in `topologyOf`), so `lastRoadBy` doesn't see it. `DEAD_COME` would,
  but it stood down wherever signals are laid (own-10 has them at its loops; none at the west end). **Fix
  (`DEAD_COME_SIGNALS`):** with signals laid, `DEAD_COME` applies where no signal stands on the coming-back train's way
  (from where it stands, through its turn, to the meeting); and not for a move on past a signal into a plain block (the
  signal is red while a train is anywhere in it), nor a move up to a signal facing its way, nor a meeting past the second
  points that train runs over out of its dead end (a loop it waits in). Each narrowing has its case: applied with signals
  unconditionally, five line1 sig routing cases stood; without the check on the way back, fz40 seed 30 with signals broke
  (`heldFree`, then `deadlock`: a train held for one coming out of a siding with signals in it); without the one at a
  signal, fz200 152 with signals broke (`heldFree`). **And (`TURN_COME`):** `TURNS2` no longer keeps a train refused by
  `DEAD_COME` its turn from the very train it waits on, whose way out runs over its move: on own-05 the two waited on each
  other (81 stops, not 92).
- **own-07-ring-opposite:** identical on and off up to the first jam (168 s, the same 31 stuck-seconds before it): the map
  jams there either way. What follows is a world the bar's clearing has reshuffled (a train put back at its first stop),
  where on jams 19.3 times to off's 3.7. Not changed.
- **own-03-terminus:** the first jam is the map's start (Logs two at the east line's end, both station roads taken): on
  60 s, off 65 s, and on makes more stops (82 to 73). The second jam on seed 1 is own-08's knot again (Stone into the
  station's last road while Logs two stands turned at the line's end), but the station's roads are shorter than the
  trains, so neither new rule sees it. Not changed further.

**fz200's three new breaks, and the policy hold.** The first full fz200 of these rules broke `heldFree` on 182 (plain),
141 and 152 (signals), none on main. 182 and 141 were trains held by `lastRoadBy`. The booking core keeps a loop's last
road as a rule of its own (sections' `lastRoadFor` holds with policy "last-road", which the shadow takes as given, §4.5);
the dispatcher now says so too (`policyHold` "last-road", `LAST_ROAD_POLICY`), as it does for its order and dead-end
holds. Like round 1's, this changes how the invariant judges, not how trains run, and only for a kind sections already
have. 152: the move up to a signal, above.

Tried and taken back: `DEAD_COME` with signals except a move ending at a signal alone (five line1 sig cases stood);
`DEAD_COME` with signals stopping only at the coming-back train's signals (fz40 30 broke; own-08's first jam was 254 s with
it); `DEAD_COME` with signals counting only meetings before the second points (own-03 broke `oneOwner` on a seed);
`lastRoadBy` counting a dead-end train only once under way, or only when not waiting on this one (no map moved); `TURN_S`
15 and 20 (no gain: own-10's remaining gap in stops is waits of 20 to 60 s at loops while the other train runs a whole
single line toward it, the map making every train run the line end to end to turn: 89 stands over 20 s on, 14 off).

The four maps, 3 seeds (stops / first jam s / jams):

| map | off | main on | branch on |
|---|---|---|---|
| own-10-depots | 96.0 / 615 / 1.7 | 71.3 / 304 / 6.7 | 80.7 / 1084 / 1.7 |
| own-08-branch | 105.7 / 693 / 4.0 | 83.3 / 137 / 12.0 | 82.7 / 171 / 11.7 |
| own-07-ring-opposite | 140.3 / 168 / 3.7 | 121.7 / 168 / 19.3 | 121.7 / 168 / 19.3 |
| own-03-terminus | 73.0 / 65 / 16.0 | 82.0 / 60 / 25.7 | 81.3 / 60 / 23.7 |

Jams 24 × 3, dispatcher on, the maps that moved (the other 18 identical field for field, every big map among them: wren,
user-2026-11-21, dandelion, rowan-1/2/3):

| map | stops main → branch | jams main → branch | first jam s main → branch |
|---|---|---|---|
| own-01-single-loops | 65.7 → 67.0 | 20.0 → 20.0 | 42 → 42 |
| own-03-terminus | 82.0 → 81.3 | 25.7 → 23.7 | 60 → 60 |
| own-04-wye | 107.0 → 101.0 | 15.3 → 16.7 | 134 → 134 |
| own-05-double-track | 93.0 → 92.0 | 28.0 → 31.0 | 66 → 66 |
| own-08-branch | 83.3 → 82.7 | 12.0 → 11.7 | 137 → 171 |
| own-10-depots | 71.3 → 80.7 | 6.7 → 1.7 | 304 → 1084 |

Gates, main `e265aa0b` → branch `3f4c4c2`:
- **Dispatcher off: identical to main.** Trajectory hashes (`--base origin/main -- src/economy src/routing`): 1852 sims,
  351,055 simulated seconds, identical (at `4c02db7` and `3f4c4c2`). `npm test`: 0 failed of 8885. fz40: 0 broke, 1
  stalled (39), as main. Every commit changes `dispatcher.ts` only, which nothing builds with the dispatcher off; jams,
  balance and fz200 off weren't run again (main's off jams, 7830.0 / 361.7, are round 1's).
- **Dispatcher on:** jams 24 × 3 **8891.7 → 8894.0 stops, 281.3 → 278.3 jams**, no map breaks an invariant. fz40: 0 broke,
  2 stalled (37, 39), as main. fz200: 5 broke (113 plain; 64, 142, 186 with signals `heldFree`; 66 with signals
  `greenHeld`) and 30 stalled, main's seed for seed (main run here alongside). `npm test`: 28 failed, main 29, none new
  ("pathAtJunction" passes). balance:sweep 0–200: 12 miss a band, main's 12, every seed line as at `83ba696`. Routing
  cases (`src/routing/cases`, dispatcher on): the three known, as main.
- **bench:tick** (µs a tick summed over the 10 bug maps, 8 runs alternating main and branch): off median 902 main / 876
  branch (ranges 830–943 / 767–981); on 744 / 745 (666–803 / 668–880). Noise.
- **CI:** green at `ec62848` (run 49102049831), `4c02db7` (49104181350), `83ba696` (49110877494), `3f4c4c2` (49123417824).
- `npm run typecheck` and `npm run lint` clean.

### Step 2: fz200 142 and 186 with signals (`f838029`)

**142, fixed (`FREE_ROAD_WAIT`).** Both of the loop's roads carry one-way signals for the eastbound way; the westbound
train's booked road through it is the main road, against them (no way round). The eastbound train is granted a waiting
place on the main road itself (where it stops short of the westbound one), and the two stand head on. The search's
choice of node is the main road's rest on its way, so steering the path (round 2) couldn't help. Now a granted waiting
place in a loop's road that another routed train's booked way runs through the other way (coming at the loop by the
points this one leaves by), while the loop's other road is one-way for this train's way, is moved to the last place this
train may rest in the other road, its way there free (no train standing on it, nor granted over it). Its way through the
other road never runs against a one-way signal (the booked way's other roads don't). Signal maps only. (A first cut
without the one-way condition, in any loop, cost own-05 12 stops and own-10's first jam 1084 → 815 s.)

**186, traced, left.** Not the same shape. Two westbound trains need the loop's main road (its other road is one-way
against them) and the eastbound one, in the west dead end, must get out east through the loop and the single line
beyond, where the second westbound train has just been granted to wait (from its turn at the east end). The loop can pass
one westbound and one eastbound train at a time; here the order needs the eastbound train out before the second westbound
one comes back onto the line, a single-line rule for a train in a dead end that hasn't asked yet. Not attempted.

Gates, branch `3f4c4c2` → `f838029` (dispatcher on; off: trajectory hashes identical to main, 1852 sims; the change is in
`dispatcher.ts` only): fz200 5 → **4** broke (142 off; 113, 64, 186 and 66 left), 30 stalled, main's seed for seed; fz40
0 broke / 2 stalled; jams 24 × 3 identical to step 1 on every map (no reference map has such a loop); `npm test` 28 failed,
the same as step 1; balance 0–200 every seed line identical (12 miss, main's); routing cases the three known.
bench:tick (dispatcher on, 7 runs alternating, µs summed): main 801, branch with `FREE_ROAD_WAIT=0` 730, branch 683, the
ranges overlapping (622–968): noise. CI run 49142144957 green.

### Simple maps first (priorities changed, 2026-12-13 evening)

Step 3 (fz200 113/64/66) was parked on the coordinator's word: the simple-maps report
(`2026-12-13-dispatcher-simple-maps.md`) found the dispatcher behind off on small layouts, worst on the play-through's
own first two-train line. Its one commit (`48f8927`, a policy label for 113's hold) is reverted (`d07fa52`); origin/main
(`56adbe2`) merged.

**The standstill measure (`a6abe92`, `65616ee`).** `STANDSTILL_S` = 300 s.
- jams: per run, the stands that reached 300 s (any lever-on train not busy, whatever its card says) and the first's
  time; a column in `jams.mjs` (`standstills`), and in `--against` a map with more seeds holding one is lower, as a break
  is.
- invariant `standstill` (`src/sim/invariants.ts`): a routed lever-on train standing 300 s, not busy, not said stuck nor
  held for room or at pinned points (what the player is told and can act on). Not a swap plan's hold: a line handed to
  sections that stands is the case it's for. (A first cut excused swap holds and missed exactly that.) Read only.
- Off: 0 standstills on any simple map; src/routing, src/sim, src/economy, src/game pass (the QA park cases stand by the
  room rule, excused).

**Cause 1, the two-train standstill: `DEAD_TREE` (`e369f73`).** The play-through's line has one passing loop; beyond its
points everything is dead ends (the long bottom line to the east end, the farm branch, a stub). Hazel was let out of the
loop toward the single line Clover, already turned at the east end, was coming back along. No rule saw it: `DEAD_COME`
covers a train still heading for its turn, the single-line rule only the plain stretch between two points, and a stop
counts as a waiting place, so neither train's claim reached the other (the reservation book, `RESERVE=1`, with or without
its timeout, didn't hold it either). Now: from each passing loop's points, the track beyond them away from the loop, if
it reaches no other loop nor back to this one, is a dead-end tree. A move from outside into it isn't granted while
another routed train (lever on or off: one set going late counts) stands in it on this one's way in: its booked way, as
far as it runs, staying on the tree's track from the loop to that train, never off into a branch of its own first (a
platform, a spur). Trees with a spare siding (a buffer with no stop on its line) are left out: trains step aside there
(without that, "line1+siding-spare 3×one same" and "fuzz seed 22" stood). A dead-end policy hold (`policyHold`
"dead-end", as sections' one at a time). The blunt first cut (no train at all in the tree) cost own-04 19 stops, own-03
13 and own-01 8 (a terminus's platforms are one tree); the way-in test gives them back and more.

**Balance seed 12's deadlock (two trains a line): `DEAD_BRANCH` (`1023eb0`, `6937c6e`).** There the player laid the
passing loop just short of the line's end. Juniper was granted into the loop's other road; its way through that road
never joins the booked way again (the train is still in the road as it turns at the end), so it stood at its last rest
with no move, for good (deadlock at minute 70, the standstill at 74). A way moved along whose way on ends in another
road's node is now built afresh from where the train stands, when the booked way turns at a line's end within 80 nodes
of where the road left it. (Unnarrowed, every road off near the end of a way as built counted: complex-2 −33,
complex-1 −16, complex-3 −15, rowan-1 −7. Narrowed, those are main's again.)

**Cause 4 (simple-06, point to point), tried, not landed.** A tie-break for two trains each refused onto a single line
for the other, both standing 4 s, the longer waiter going, only where the two moves themselves share no track
(`SINGLE_TIE`): simple-06 79 → 82 stops and no jam (off 78.7), but routing cases "branch 2×one opposed" and "branch
2×own opposed" went wrong (one train 1 stop of 12, a deadlock): there the moves run apart and the trains do meet on their
next legs. It needs to tell "they meet later" from "they meet later where one can wait"; not done.

**Cause 3 (simple-11, figure of eight), traced, not a grant rule.** A figure of eight has no passing place; the two
trains start facing opposite ways round it, so they must meet head on in either mode (off jams first at 56 s, on at
62 s). The 17-piece grant at 0 s decides only where. After the bar's put-backs, off's two end up running the same way
round and settle; on's meet again. That turns on which trains the bar clears and how it puts them back. Not changed.

Cause 2 (the 2-track yard) not reached.

Simple set, 3 seeds (stops; standstills a seed), the maps that moved (the other 20 identical, field for field):

| map | off | main on | branch on |
|---|---|---|---|
| balance-s1-t2-m62 | 158.0 | 42.0, 2.0 standstills | 139.7, 0.0 |
| balance-s3-t2-m65 | 159.7 | 23.3, 2.0 standstills | 146.0, 0.0 |
| **all 22** | 2114.7 | 1804.7 | 2025.0 |

Gates, main `56adbe2` (step 2) → branch `6937c6e`:
- **Dispatcher off: identical.** Trajectory hashes: 1852 sims, 351,055 s, identical. `npm test`: 0 failed of 8979. The
  jams and invariant changes only read state.
- **Dispatcher on:** simple set 1804.7 → **2025.0** stops (off 2114.7), standstills 4.0 → 0, no breaks. Reference jams
  8894.0 → **8905.3** stops, 278.3 → **272.3** jams (own-04 101.0 → 110.3, own-01 67.0 → 68.3, own-03 81.3 → 82.0; the
  other 21 identical, every big map among them). fz40 0 broke / 2 stalled. fz200 4 broke (64, 66, 113, 186, as step 2),
  30 stalled, main's seeds. `npm test` 27 failed (main 29, none new: "convoyToLineEnd" and "pathAtJunction" pass).
  balance:sweep 0–200 every seed line as step 2 (12 miss, main's), every seed's invariants held. Two trains a line
  (`BALANCE_TRAINS_PER_LINE=2`, seeds 0–19): main breaks `twoOwners` on 0, 8, 15 and `deadlock` (and `standstill`) on
  12; branch none. Routing cases: the three known.
- CI green at `6937c6e` (run 49174729339).

### Cause 4 and cause 2 (`7e44fc6`, `2d4b90e`)

**Cause 4, point to point: `SINGLE_TIE` (`7e44fc6`).** Two trains back to back on the middle single line, each refused
by the single-line rule for the other (each one's leg past its next stop comes back over the line), with no tie-break:
a jam at 41 s. Now, both refused so for each other, freshly, both standing `HEAD_TIE_S` (4 s), their moves sharing no
track (this one's way and the other's way to its next waiting place), and a passing loop's road on the mover's way on,
the longer waiter goes. Without the loop condition the routing cases "branch 2×one opposed" and "branch 2×own opposed"
(a ring and a stub, no loop) went wrong: one train 1 stop of 12, a deadlock; there the trains do meet on their next legs.
Dispatcher on, 3 seeds: simple-06 79 → 82 stops, no jam (off 78.7). simple-17 160.3 → 150.7 (off 152.3): its first jam
is as before (167 s); the runs part later in the bar's put-back world. Reference 8905.3 → **8954.7** stops, 272.3 →
**256.0** jams: own-07 121.7 → 173.3, jams 19.3 → 2.3 (off 140.3 / 3.7), own-12 −2.4, the rest identical.

**Cause 2, the two-road yard: `HEAD_BUSY` (`2d4b90e`).** simple-12's forest is a yard of two roads. Logs two, worked on
the second road (loading, about 20 s), already held a grant on round the oval to the top loop's far end; `headOnAhead`
judged it where its grant ended, on Logs one's way on, and held Logs one short of the yard each lap (about 30 s). Now a
train busy at its stop (`busy`: loading, its dwell) standing wholly in a passing loop's or yard's road is judged where
it stands: the other passes it there. Tried first: `headOnAhead` waived where a free passing loop lies on this one's way
before the other train (`HEAD_LOOP`): simple-12 107, but own-10's first jam 1084 → 169 s, own-07 −17, simple-17 −22.
And `HEAD_BUSY` for a train busy anywhere: wren −52. Narrowed to a passing place: simple-12 66.0 → **104.7** (off
106.0), simple set 2018.3 → 2057.0, the reference set identical on every map.

**Cause 3, figure of eight:** as above, left (no put-back-independent fix found).

Gates, each step (dispatcher on unless said): fz40 0 broke / 2 stalled; fz200 4 broke (64, 66, 113, 186), 30 stalled,
main's seeds; `npm test` 27 failed, the same set (none new against main's 29); balance:sweep 0–200 every seed line
identical, every seed's invariants held; routing cases the three known. Off: trajectory hashes identical, `npm test` 0
failed. CI green at `7e44fc6` (49191700499) and `2d4b90e` (49212711776).

**fz200 113: `COME_DEAD_END` (`6f03a16`).** Re-applies the parked policy label (step 3 above): a `DEAD_COME` refusal for
a train standing in the very dead end this one turns in next is a dead-end policy hold, as sections' one at a time. How
trains run is unchanged.

Where the simple set stands (dispatcher on, 3 seeds): 1804.7 at main `56adbe2` → **2057.0** (off 2114.7). Left behind
off: balance-s1-t2-m62 139.7 / 158.0, balance-s3-t2-m65 146.0 / 159.7, simple-11 (figure of eight) 43.0 / 75.7,
simple-15 63.3 / 67.0, simple-17 150.7 / 152.3.

### The starter two-train line: `BOOKED_TREE`

balance-s1-t2-m62 and -s3-t2-m65 are the play-through's first two-train line: one passing loop, and beyond its points a
dead-end tree (the sawmill, the school, the farm's branch, the east end). Dispatcher on, they ran 139.7 and 146.0 stops
(off 158.0, 159.7). Stood 15 s or more, seed 1, the whole run: on 29 times for 901 s, off 25 for 589 s, nearly all at
the loop. No one rule's flag set off closed it (each flag off in turn: none moved either map but up into jams).

What off does: Hazel reaches the loop bound for the east end while Clover stands at the farm, at the end of its branch.
Sections let Hazel in; it runs past the farm's points before Clover comes out, and the two never meet. The dispatcher
held Hazel 42 s (`DEAD_COME`: Clover turns at the farm and comes back over Hazel's way), and every later wait at the loop
followed from that. `onPast` (granted on to a place past the meeting) could find none: Hazel's booked way, three stops
(5, 1885, 1), ended at its stop short of the farm's points, so where it went on from there was not seen.

Now a booked way that ends inside a dead-end tree beyond a loop's points is booked on one stop more (`BOOKED_TREE`,
`endsInTree`): Hazel's way runs on past the farm's points, `onPast` grants it there, and Clover waits in its branch.
Tried first: one more stop for every way (b62 154, b65 158, but the reference set 8954.7 → 8788.0: rowan-2 −80,
complex-1 −27, rowan-1 −21, wren −20); and letting a train busy at its stop in a dead end not hold back a move that ends
clear of its way out (`DEAD_COME`/`DEAD_TREE`): with the three-stop way it never applies, and judged on the way on alone
it jammed both maps (Hazel let in while Clover stood at the east end).

Dispatcher on, 3 seeds: b62 139.7 → **154.0**, b65 146.0 → **158.0** (off 158.0, 159.7); the rest of the simple set
and the whole reference set identical on every map (simple 2057.0 → 2083.3, reference 8954.7).

Gates (dispatcher on unless said): fz40 0 broke / 2 stalled (37, 39); fz200 3 broke (64, 66, 186 with signals), 30
stalled, the same 33 seeds as before; `npm test` 27 failed, the same set; balance:sweep 0–200 every seed line identical
(12 miss), invariants held. bench:tick, 5 rounds, median sum: on 759.7 ms both, off 859.4 / 861.7. Off: trajectory
hashes identical (1852 sims), `npm test` 0 failed, simple set identical (2114.7).

### simple-15 and simple-17: no step

**simple-15** (63.3 on, 67.0 off): both modes jam about 17 times (two trains facing each other at the line's two
stations). The gap is in when the jam is said, not in how trains run. A train held at its stop that tops up its load as
goods come is `busy`, its `stood` goes back to −1, `waitsOnOf` drops, and `Stalls`' chain breaks: each deadlock was
said stuck (and the bar's jam counted) only 30 s after the last top-up, about 20 s late a jam. Tried `BUSY_WAIT` (a busy
train held where it stands keeps waiting on a train that waits on it in turn): simple-15 66.0, but the reference set
−18 (rowan-1 −12, own-12 −4, own-03 −2). Not landed.

**simple-17** (150.7, 152.3 off): per seed 148–156 on, 151–154 off; jams 7.7 and 8; on's first jam the later (167 s
and 55 s). Put-back noise: no wait to fix.

### fz200 64, 186 and 66: no step

- **64 with signals** (`heldFree`): `BLOCK_LOOP` (a passing loop's road wholly inside a path block stays a waiting place,
  `buildTrain`'s block rule) fixes it. Its rowan-1 cost was seed noise (8 seeds: 498.0 against 491.1, jams 23.5 against
  25.75); reference set 3 seeds 8954.7 → 8938.0, simple set identical, `npm test` the same 27, fz40 the same. But fz200
  141 with signals then breaks `heldFree`: it stalled at 30 s before; now train 1 waits in a loop's road inside a block,
  refused head-on (`headOnAhead`) for train 4 about 34 s while the core books it on, and stalls at about 150 s. Breaks
  stay three (64 out, 141 in): parked.
- **186 with signals** (`heldFree`): three trains, one loop, a dead end each side. Both of the loop's roads are one-way
  against train 7's way (pieces 6 and 8 toward the points), so the firm rule allows either; the core books the free one.
  `withDetours` never plans it: the train standing in the far dead end is in every `avoid`, and no way round that exists,
  so no detour is built at all. Planning round each train in the way alone (`DETOUR_SPLIT`) builds the detours into the
  free road, but the search values them 0 (no stop reached in its few states) and doesn't take them. It stalls in both
  modes; parked.
- **66 with signals** (`greenHeld`): the same two-train stall off. The hand-run train stands short of the points for
  good, no red ahead, not held by the sim's guards; the routed one waits on it at its signal. On, the signal it faces
  (block: the points) shows clear (the dispatcher's `aspect` gives no answer for it, the sim's block is free): the break
  is the aspect. The hand-run stand is the router's, not the dispatcher's.

### own-08 and own-10: no step

**own-08** (82.7 on, 105.7 off; jams 11.7, 4.0). Two knots, both seen on seeds 1–3:

1. Through one stands west-bound at 35, both of loop 1's roads full; Onto the branch is granted out of loop 1 east to
   31 to wait for the branch, where the shuttle turns; the shuttle's next leg comes out over 31; nose to nose. The
   single-line rule splits the main at the branch's points, so Through one (east of them) isn't on Onto the branch's
   line, and `headOnAhead` needs it on that one's way on (it turns into the branch). Sections own loop 1 to loop 2 as
   one stretch.
2. The shuttle, out of the branch to its waiting place by the points, is held by `DEAD` for the train bound into the
   west dead end; the search's best order has the shuttle go first, so that train, and two more, are held for it
   ("order"); held so for good.

Tried: `LINE_THROUGH` (a single line runs on through points whose branch is a dead end, `throughOf`, for
`singleLineBy`): own-08 82.7 → 77.0 (first jam 171 → 110; knot 2 comes first, and a loop-capacity knot after it),
complex-1/own-07/own-10 identical. `ORDER_RULE` (the order's first train refused by a single-line rule for this one:
this one goes): own-08 84.3, the rest identical; with `LINE_THROUGH` 75.0. `HEAD_END` (no move ends, outside a loop's
road, on the way of a standing train facing it): far too broad (complex-1 −102). Parked
(`linethrough-orderrule.patch`, `headend.patch` in the session's scratchpad).

**own-10** (80.7 on, 96.0 off; jams 1.7 both). Throughput, not jams: seed 1, trains standing 2783 train-seconds on,
1960 off. Every train runs the whole line (forest yard, loop, sawmill yard, loop, workshop) to turn at its ends; on,
held "blocked" about 880 s and "other" 320 s in the first 1080 s (the rest busy at stops), spread over both loops and
both yards (no one wait more than 61 s). No single rule stands out; not fixed.

### Round 3 in one page

Landed (each green on every gate, CI green, reported):

| Step | Commit | What |
|---|---|---|
| 1 | `ec62848`…`3f4c4c2` | own-08/10/07/03 first knots: `LAST_ROAD_DEAD`, `LAST_ROAD_POLICY`, `DEAD_COME_SIGNALS`, `TURN_COME` |
| 2 | `f838029` | fz200 142, 186 with signals: `FREE_ROAD_WAIT` |
| simple | `c7cf3bf`, `7bf5924` | `standstill` invariant (`STANDSTILL_S`), jams bar column; `DEAD_TREE`, `DEAD_BRANCH` |
| causes 4, 2 | `7e44fc6`, `2d4b90e` | `SINGLE_TIE` (point to point), `HEAD_BUSY` (two-road yard) |
| 113 | `6f03a16` | `COME_DEAD_END` policy label |
| b62/b65 | `b4aacad` | `BOOKED_TREE` |

Where it stands, dispatcher on, 3 seeds (main `56adbe2` → branch `b4aacad`; off unchanged throughout):

- Simple set 1804.7 → **2083.3** stops (off 2114.7). Left: simple-11 (figure of eight) 43.0 / 75.7, b62 154.0 / 158.0,
  b65 158.0 / 159.7, simple-15 63.3 / 67.0 (jam timing), simple-17 150.7 / 152.3 (noise).
- Reference set 8894.0 → **8954.7** stops, 278.3 → **256.0** jams (off 7830.0 / 361.7). Worse than off on two maps:
  own-08 82.7 / 105.7, own-10 80.7 / 96.0.
- fz200: 3 broke (64, 66, 186 with signals), 30 stalled; fz40 0 broke, 2 stalled. `npm test` on 27 failed (main 29).
  Balance 0–200 identical; two trains a line, seeds 0–19, every invariant held (main broke four seeds).

Open, with what's known: own-08's two knots (a stretch through a branch's points; the search's order against a
single-line rule), own-10's throughput, simple-11, fz200 64/141 (`BLOCK_LOOP`), 186 (detours round one train in the
way, and a search that values them), 66 (the hand-run train at the points, the aspect).

## Round 4 (2026-12-14)

Branch `claude/dispatcher-clean-4`, off main `9d65ff9`. Default-on needs `npm test` passing with the dispatcher on and
the simple set within noise of off.

### Step 1a: the 27 dispatcher-on test failures, sorted

Each failure run on and off, the scenario traced on where the two differ:

- **(a) real on-mode bugs, 13 tests:** the follower needing the same road (a deadlock: held at the dead end's mouth while
  the first turned at the buffer, then granted onto the single line facing it; off, it runs in behind and turns at its
  stop short of the first, §16 Q9); two lines round a ring with two loops (the lone train going the other way starved:
  26 stops against 61/61/62 off); a hand-run train given way by a road that didn't take (routed 4 stops, 8 off); boxed
  in on a line with a passing loop (3 tests: sections book the hand-run train's way through the loop's points onto the
  side road the routed train was just granted, and the router throws them; nose to nose); route-edit's ring with two
  loops (3 tests: the dispatcher's plan ignored route keep); step6 fuzz 22 (40 stops, ≥ 48); the three known routing
  cases (ring1 2×mix opposed, fuzz 37, fuzz 125).
- **(b) old-only machinery, 9 tests:** "the follower waited at the points" ×3 and #3's "stops short of the points and
  waits" (the router's points wait: on, the dispatcher holds it before them, the router never needs to); "held by
  sections" ×2; the follow hint ×2 (sections'); "fair off" (sections' `fair`).
- **(c) expected changes, 5 tests:** stuck as off but said "in-way" where off says "too-many" (×2, no room rule) or
  "signals" (ovalConvoy: the red signals are the dispatcher's holds); followers in a stretch without a signal (×2:
  the dispatcher lets a follower run in behind a train going its way, signal or none).

### Step 1b: route keep, and the (b)/(c) tests

**`ROUTE_KEEP`.** The dispatcher planned each leg by cost alone (`plan`), so a road laid since that saved a little took
a line off its way, where the router keeps it (`WayMemory`, `planWay`'s stickiness): route-edit's ring, the north loop's
straight road laid, the lone train took it 75 times where it should keep its curved road. Now `buildTrain` plans
through the line's kept way at points (`plan`'s new `choose`) where the track has been edited since that way was first
kept (`KeptWay.rev`) and the plan would go another way; a dispatched train's followed grant is kept where nothing is kept
yet (the router: `keepGranted`). With no edit since, the plan is as before (kept everywhere, it cost the reference set
99 stops: a meeting's road kept as the line's way). Jams bar identical on every map (no edits there).

**Tests (b)/(c)** assert the dispatcher's equivalent when it's on, off as before: the harness reports `dispatched`
(ticks held where it stands, `Dispatcher.awaiting`) for "the follower waited" and "held by sections"; "in-way" for the
room rule's and the signals' stalls; the follow hint skipped (no follower waits for a stretch); followers' stretch with
no signal not asserted empty.

Gates: `npm test` on 27 → **11** failed (the 10 (a) tests left, and "fair off" now asserting none starved, which waits on the ring with two loops); off 0 failed. fz40 0 broke / 2 stalled; fz200 the same 33 seeds; balance 0–200:
61 seeds' lines differ (the play-through edits track), misses 12 → **6**, invariants held. bench:tick on/off within noise
(6 rounds, medians 676/663 on, 842/856 off). Trajectory hashes off: 1852 sims, 1 differs, `dispatcher-setting.test.ts`'s
"on and off mid-game" (its off part after 180 s on: the ways kept while on are the router's memory after).

### Step 2: hand-run trains booked into a loop's road (`HAND_BOOKED`)

The design note (`docs/superpowers/specs/2026-12-14-dispatcher-q9-stop-and-hand-run-owner.md`) traced: in "boxed in on a
line with a passing loop" sections booked the westbound hand-run train's move (`moves.ts`, a train on no line at a
loop) into the side road at 101.7 s, the main road held by the other hand-run train; at 102 s the dispatcher granted the
routed train into that same side road from the other end. Now the dispatcher takes the loop road a hand-run train's move
is booked into (`Sections.handBooked`: its move's slot when that's a loop's road, and the piece past its last step) as
taken in its decisions, as a grant. Only loop roads: its whole booked way on a ring held the routed trains to half their
stops (ring fuzz seeds 1, 6).

`npm test` on 11 → **8** (boxed in on a line with a passing loop ×3 pass). Jams bar, simple and reference sets identical
(no hand-run trains there). fz40 0 broke / 2 stalled; fz200 the same breaks (64, 186 with signals, + one), stalls as
main's (66 gone, main's fix; 68 5 → 6 stalls, main's); balance 0–200 identical (6 miss). Off: `npm test` 0 failed;
trajectory hashes 1854 sims, 7 differ, all dispatcher-on runs (cases-on, step6's dispatcher-on ring).

### Step 3: a hand-run train coming back out of the dead end the routed one goes in to (`HAND_OUT`, `DISP_WAITS`)

(b)(2) traced "a hand-run train given way by a road that didn't take" (6 stops of the 8 needed, dispatcher on). It isn't
the loop's last road: off, the routed train waits in the loop's road while the hand-run one ahead of it goes in to B's
dead end and comes back by the other road; on, it was granted out of the loop behind it onto the line before the
siding points (the hand-run train still on that line, heading the same way, so no single-line rule refused it), met it
coming back there, and dodged into the siding, then went back to A and turned behind the other at A's stop (Q9): a stop
lost each cycle. The dispatcher sees a hand-run train only where it stands (`buildTrain`: no way ahead), so
`comingBackBy` (`DEAD_COME`) passed it over, and `singleLineBy`'s `HAND_COME` looks 6 pieces ahead only.

- `HAND_OUT` (dispatcher, in `comingBackBy`, no signals): a hand-run train on a dead end's single line, under way or
  turning at its buffer, comes back out through its points and on by the one way from there to the next facing points;
  a move onto that track the other way isn't granted, when the dead end is the one this train goes in to next
  (`deadTarget`). Unrestricted, it held the routed train short of a stop right before points while a hand-run train was
  in another dead end off them ("a stop right before points, a hand-run train…": 0 stops), and "boxed in" said stuck.
- `DISP_WAITS` (sections, `moves.ts` `waitsFor`): with `HAND_OUT` the boxed-in scenario's timings moved and a ring held
  5 s: a hand-run train kept off the loop's free road (`loop-same-way`) beside the routed train standing at its stop in
  the other road, as going out the same way, while that one waited on it. Sections read the train standing there by
  its sections row, which goes stale for a train the dispatcher holds. Now `waitsFor` reads that train (the one asked
  of only) by the dispatcher's wait (`Dispatcher.waitsOnFor`, host `dispatchedWaitsOn`). Followed on through the chain,
  it let the second hand-run train into the loop's last road while the routed one was still to come back out of B
  (given way: all three stood for good).

`npm test` on 8 → **7** (given way passes; the 3 known cases, fair off, ring with two loops, follower same road and
step6 fuzz 22 left). Jams bar identical: simple 2083.3, reference 8957.7. fz40 as before (0 broke / 2 stalled, 37 and 39).
fz200 the same seeds broke (64, 186 with signals, + 66's greenHeld) and stalled (29) as e3370b4; seed 92 stalls for good as
before, one cycle sooner (stops 0/2/2 → 0/1/1). Balance 0–200 identical, seed by seed (6 miss). bench:tick within noise
(6 rounds, last three maps' means summed, medians: branch 288 on / 316 off, main 281 / 310). Off: `npm test` 0 failed;
trajectory hashes 1854 sims, 3 differ, all dispatcher-on routing cases (line1+siding 3×mix).

### (a) The follower needing the same road: no step, a question

Traced from `q9stop3.patch`. Off's follower doesn't turn short of its stop: X's stop is short of the buffer, the first
calls and runs on to the buffer to turn, the follower runs in behind it, calls at X, and turns where it stands once the
first faces it (the sim's follow turn), leading out. So the Q9 turn before an uncalled stop (`Q9_STOP_RUN`,
`Q9_STOP_END`) isn't needed, and with the others it livelocked two trains of one line on a line with no passing place
(line0/siding/double 2×own same, 39 cases: each turned behind the other short of its own stop, its stop kept, round
for good, said nothing: "silent-dead"). What the case needs is the let in, to a stop short of the train ahead:

- `Q9_IN` (`evidence/2026-12-14-dispatcher/q9in.patch`, one flag): `DEAD_BACK`'s Q9 exemption and `comingBackBy` let a
  train in behind one in the dead end it goes in to when its next stop comes before that train (`stopShortOf`); the
  search's buffer piece past a train turned there is no room (only past one turned already: fuzz seed 190, one still
  facing the buffer at its stop, the other let in onto that stop, both stood unsaid); a turn behind one turned already is
  safe where that one waits on this one.

Routing cases with it: the known 3 only (37 and 63 with the earlier combinations). The follower passes. But "a follower
of another line needing the same road (single-line working)", the same layout as the game runs it (sections), asserts
the opposite: the follower waits for X's siding, which holds one train ([1, 0]; off, sections hold it at its slot's end).
The dispatcher already does that. "A follower needing the same road" is harness-only (`ownLines`: nothing keeps the two
apart), so off's run there isn't the game's. Not committed: the question is which off the dispatcher matches.

### (d) step6 fuzz 22: traced, no step

40 stops on, 51 off (48 wanted). The same layout family as given-way (A's dead end, a loop with a stop in its side road,
the siding points, the siding and B), three routed trains. Off they go round with short waits; on, each in turn
stands 15–43 s at the loop's stop, held "order": the search's best plan has it wait behind the other two (plain 0/3,
1/3), not a single-line rule (`DEAD_COME` let past its way back to the siding changes nothing). The same ordering limit
as (c), where reweighting changed nothing: no step without a deeper search.

### Step 4: the follower needing the same road matches the game's off (test only)

The coordinator's call on (a): match the game's off. "A follower needing the same road" (harness-only, `ownLines`)
asserts with the dispatcher on what its game twin (single-line working, sections) does: the follower held for X's
siding, stops [1, 0]. `Q9_IN` stays evidence only. `npm test` on 7 → **6** failed; off 0 failed. No behaviour change.

### The 3 known cases and fair-off: traced, no step

- fuzz 37, 125: a deeper search changes nothing (horizon 2, cap 2000: the same 44 and 41 stops); see the design note.
- ring1 2×mix opposed and fair-off: a train the dispatcher doesn't run starved by one it does, going round. Off, sections
  alternate them (ring1: 11 routed stops in 300 s, both moving about half the time). `HAND_TURN`
  (`evidence/2026-12-14-dispatcher/handturn.patch`: a hand-run train sections have held 20 s for a section the
  dispatched train is named in gets it, taken in that train's decisions while it stands off it) clears the deadlock break,
  but the hand-run train then keeps the ring: 3 routed stops. Handing the turn back by letting the routed train past
  `HAND_COME` once it had waited met the hand-run train head on. Not committed.

Design note: `docs/superpowers/specs/2026-12-15-dispatcher-search-ordering.md` (cost of a deeper search, measured, and an
owed-turn alternative).

### Owed turns and the hand-back: tried, no step

- **`OWED`** (`evidence/2026-12-14-dispatcher/owed.patch`, the design note's alternative, built the other way round:
  the lone train's moves are refused by the safety rules (single line, head on) or taken, not by the search's order, so
  an extra search for it can't help; instead the longest-stood train's way to its next passing place or stop is taken in
  the others' decisions while nobody stands on it or is granted over it). Ring with two loops: at `OWED_S` 60 it never
  fires (the lone train's longest stand is 55 s): 105/105/26 as before. At 30: 6/5/1. The way is free only in the
  moments the pair are off it; one then stops just short of it on the ring, the lone one is still refused for the train
  on its line, and the three stand. Fuzz 22, 37, 125: unchanged. Not committed.
- **`HAND_TURN` with the hand-back** (`handturn2.patch`): the routed train let past `HAND_COME` once it has stood
  `HAND_TURN_S` while the hand-run one is wholly in a loop's road with nothing booked on out of it. ring1 unchanged (3
  routed stops): at those moments the routed one is refused by the loop's points, locked by the hand-run train passing
  through (`lockedBy`), not by `HAND_COME`. Needs the lock's release and sections' hold at the road's end traced
  together. Not committed.

### Step 5: a hand-run train's turn, given and handed back (`HAND_TURN`, `DISP_TURN`)

ring1 2×mix opposed (a ring with one loop, a routed train and a hand-run one going opposite ways round): only one can
go round at a time. Off, sections alternate them (11 routed stops in 300 s, both moving about half the time). On, the
routed one went round on grant after grant and the hand-run one stood in the loop for good (the deadlock break).

- `HAND_TURN` (dispatcher): a hand-run train sections have held `HAND_TURN_S` (20 s) for a section the dispatched train
  is named in gets it: that section is taken in the dispatched train's decisions while it stands off it, so it waits
  short of it (`Sections.handWaits`: the section a hand-run train is held for, kept on its state as `waitSection`).
  Alone, the hand-run train then kept the ring (3 routed stops).
- `DISP_TURN` (sections, `moves.ts`): a train on no line at its loop road's end gives way to a train the dispatcher
  holds in the loop's other road, waiting on it `DISP_TURN_S` (20 s, host `dispatchedStood`): it stands in its road,
  off the line, and the routed one goes. The hand-back's other forms didn't take: letting the routed train past
  `HAND_COME` while the hand-run one passed through the loop (refused at the loop's points, locked by it), a grant cut
  short of locked points (the first locked point is the one in front of it).

ring1 off `KNOWN_ON`: 12 routed stops in 300 s, both moving about half the time, no stall. Fair-off and the ring with
two loops (all routed) unchanged: the routed form of the hand-back (`LOOP_TURN`, a train in a loop road held while one
in the other road has waited on it) changed nothing there (the lone train's waits name the pair in turn).

`npm test` on 6 → **5** failed (fuzz 37, 125, fair-off, ring with two loops, step6 fuzz 22); off 0 failed. Jams bar
identical (simple 2083.3, reference 8957.7). fz40 as before (0 broke, 37 and 39 stalled), fz200 the same seeds, seed
by seed. Balance 0–200 identical. bench:tick within noise (medians: branch 306 on / 341 off, main 312 / 331). Off:
trajectory hashes 1854 sims, 2 differ, both ring1 dispatcher-on (its name and its run).

### simple-11 (figure of eight): the jams bar's put-back

Seed 1, 900 s: off 4 jams then settled (30 stops), on 7 and more (17). Both meet head on at the start (they start
facing opposite ways round; no passing place). After each clear the bar puts the train back "at its line's first stop
where it fits, else the next stop, either way round". Off, after the fourth clear the other train had just left the
first stop: put back there, the same way round, and they run on behind each other. On, the other train stood at that
stop a few seconds longer (its dwell, then the grant), so the cleared one went to the next stop, the other way round,
and they met again. Not the dispatcher's: a put-back the way round its line's other trains run (`src/play/jams.ts`) would
settle both, and changes off's numbers and the baselines too.

### The jams bar puts a cleared train back the way round its line runs (`src/play/jams.ts`)

A cleared train was put back "at its line's first stop where it fits, else the next stop, either way round": which way
round turned on where the reset happened to land, and on a figure of eight (simple-11) that decided the run: put back
facing the other train, the two met again each lap. Now the spots where the train, its way ahead by the points as they
lie, would come onto one of its line's other trains head on (`facesMate`) are tried after the rest. The bar measures the
routing, not the reset.

Means, 3 seeds, both modes, before (253a0d6) → after:

| set | off stops | on stops | off jams | on jams |
|---|---|---|---|---|
| simple (22 maps) | 2114.7 → **2187.7** | 2083.3 → **2184.3** | 40.3 → 30.3 | 43.3 → 28.0 |
| reference (24 maps) | 7833.7 → **7890.7** | 8957.7 → **8957.3** | 361.7 → 364.0 | 256.0 → 254.7 |

Moved: simple-11 off 75.7 → 85.0, on 43.0 → 79.3; simple-17 (chain oval) off 152.3 → 216.0, on 150.7 → 215.3;
own-11 off 168.3 → 223.0; own-07 off 140.3 → 146.0, on 173.3 → 161.3; own-12 on 89.3 → 101.0. The simple set on is now
3.4 stops of 2187.7 short of off.

New baselines: `baseline.json` (`--update`), `baseline-off-seeds.json`, `baseline-on-seeds.json` (these two trimmed
to their fields as before).

One new break, off: own-12 (2 seeds of 3) breaks `oneOwner` at 779 s ("train 211 and train 206 both on points 33").
Not a put-back: the last were 20 s before, elsewhere. A routing break off that this run reaches and the old didn't;
on, own-12 breaks `standstill` as before.

### own-08 at 62a6eaa: knot 1 again, a try, no step

Seed 1 on: 11 jams (first at 272 s, all "signals"), off 4 (first at 688 s). The first is round 3's knot 1: Onto the
branch granted east out of loop 1 to 31, bound for the branch, while the Shuttle is going in to it (or standing at its
stop there); the Shuttle's way out of the branch runs back over 31; the two face each other at a block boundary, and
Through one and Through two queue behind. own-08 has 22 signals, so `comingBackBy` leaves a move past a signal into a
plain block to the signals, and `HAND_OUT` is for hand-run trains only.

Tried `ROUTED_OUT` (`evidence/2026-12-14-dispatcher/routedout.patch`): for a train bound into a dead end, no move onto
that dead end's way out (from its points by the one way on) the other way while another routed train is bound into it
or standing in it, ahead of the signal rule. It refuses the grant at 222 s, but own-08 only goes 82.7 → 83.0 (jams 11.7
→ 10.7): the next knots (round 3's knot 2, the Shuttle held "order" out of the branch) take its place. complex-1,
own-07, own-10 identical. Not committed.

own-10: round 3's finding stands (throughput over every wait, no single rule).

### Safety bug, dispatcher off: two trains on points 33 at once (own-12)

The default routing (dispatcher off) lets two trains onto the same points: `oneOwner` "train 211 and train 206 both on
points 33". Found by the jams bar on own-12 (seeds 2 and 3, at 779 s, after the put-back change moved the run), but it
needs no clearing to happen: a save of the seed 2 run at 740 s reaches it on a plain replay.

Reproduce (7 trains, the break 40.8 s in):

```
npm run replay -- docs/superpowers/specs/evidence/2026-12-14-dispatcher/own-12-oneowner-points-33.txt
```

`first break: oneOwner at 40.8 s: train 211 and train 206 both on points 33 (engine 211) (piece 33)`. Not traced
further here.

**Fixed** on `claude/oneowner-own12`. Train 206 (routed) trailed through points 33 (so it held no lock on them) and
stood at a red signal (held by train 64) with its last car over them. Train 211 (routed), next on its road, ran on up to
its tail and onto the points. The router's `fouledUnder` refused points only for a car on a road that *fouls* the one
asked for; a car on that road itself was "the locks' and the sim's business", and the sim pulls a follower up close
behind. Now a routed train's ask (`ask`, and `walk` at trailing points) is refused, too, by a train standing (speed 0)
with a car over the points on that road. It waits short of them, naming that train, and follows it through once it
moves, as before. Hand-run trains' asks are unchanged: refused there, a hand-run train stood back out of its short look,
and the free road (`freeRoad`) that takes it round a routed train standing there was never thrown (step 6's "a routed
train among hand-run ones", the dispatcher on, went 58+ moves to 1). Regression: `src/routing/standing-over-points.test.ts`
(a parked train's tail over trailing points, a routed train behind; on main the follower stands on the points 2037
ticks). The replay holds every invariant for 600 s.

Gates (main `bd552c8` → branch, the dispatcher off unless said):
- Trajectory hashes (`--base origin/main -- src/economy src/routing`): 1854 sims, all identical; the one more on the
  branch is the new test.
- `npm test`: off 0 failed (8854 passed). On: the same 5 fail on main and branch (cases fuzz seeds 37 and 125, harness's
  "Red's two stand…" and "two lines round a ring with two loops" payoff, step 6's "fuzz seed 22").
- fz40: 0 broke / 1 stalled (39), both. fz200: 0 broke / 20 stalled, seed for seed the same.
- Jams, reference maps × 3 seeds: own-12-big breaks 2/3 → 0/3 (stops 74 → 75, jams 50.7 → 49.3); complex-2 456 →
  473 stops (jams 16.7 → 15.7), dandelion 639 → 640; the other 21 identical. `--set simple`, 3 seeds: identical.
- balance:sweep 0–200: every seed line identical (7 miss a band, on both).
- bench:tick (µs/tick summed over the 10 bug maps, main and branch alternately): off, six runs each, median 1055.1 main /
  1025.7 branch; on, four each, 884.8 / 891.6. Noise.

### A starvation backstop (`STARVE`): tried, no step

`evidence/2026-12-14-dispatcher/starve.patch`: a dispatched train held with no grant `STARVE_S` is handed to sections
alone (a third kind of `handedOff`, back when its route moves on, `ASIDE_MAX_S`, or the track changes), its sections
move taken in the dispatcher's decisions (`Sections.movesOf`).

| `STARVE_S` | the five failing tests | other harness/cases | own-08 / own-10 | simple set |
|---|---|---|---|---|
| off | 5 fail | — | 82.7 / 80.7 | 2184.3 stops, 28.0 jams |
| 90 | the same 5, same numbers | + routedHeadOnRing (stalls begun 2, ≤ 1) | 81.0 / 80.7 | 2177.3, 20.0 |
| 60 | the same 5, same numbers | + routedHeadOnRing (3) | 82.3 / 80.7 | 2179.7, 20.0 |
| 30 | ring two loops 0 stops, fair-off 8 | 15 fail (deadlocks, beats-oracle on dead rings) | — | — |

At 60 and 90 it never reaches the starving trains: the ring's lone train stands at most 55 s at a time, fuzz 22's waits
are 15–43 s, fuzz 37's and 125's stalls come sooner. Shorter, it hands off trains the dispatcher was rightly holding,
and they run into dead layouts or each other. Not committed.

### Round 4 summary: the case for and against default-on (head 5145b45)

On vs off, the same head (dispatcher code as 253a0d6, jams bar as 62a6eaa). Means of 3 seeds, 1800 s.

**Stops and jams.**

| set | off stops | on stops | off jams | on jams |
|---|---|---|---|---|
| simple (22 maps) | 2187.7 | 2184.3 (−0.2%) | 30.3 | 28.0 |
| reference (24 maps) | 7890.7 | **8957.3** (+13.5%) | 364.0 | **254.7** (−30%) |

Biggest gains on (reference): user-2026-11-21 313 → 536 (jams 20.3 → 0.7), wren 333 → 553 (18.3 → 0.3), dandelion
639 → 817 (12.3 → 0), rowan-3 686 → 819, rowan-1 421 → 500, rowan-2 647 → 705, own-04 78 → 110, own-11 223 → 255.

**Maps where on is worse** (more than 3% of stops): own-08 105.7 → 82.7 (jams 4.0 → 11.7: a head-on knot past a
dead-end branch, then a shuttle held "order"); own-10 94.0 → 80.7 (throughput, no jams); complex-3 549.3 → 523.3 (fewer
jams, 7.3 → 2.3); simple-11 85.0 → 79.3; simple-15 67.0 → 63.3.

**Fuzz.** fz40: off 0 broke / 1 stalled, on 0 broke / 2 stalled (37, 39). fz200: off 0 broke / 20 stalled, on 3 broke /
29 stalled. On's three breaks, all with signals: `heldFree` on 64 and 186 (a train stood 5 s where the booking core books
it on: a shadow check, no trains meet) and `greenHeld` on 66 (a train stood 5 s at a signal showing clear).

**Balance 0–200**: off 7 seeds miss a band (49, 53, 74, 75, 91, 106, 176), on 6 (the same less 49).

**bench:tick** (CPU µs a tick, the bench's last three maps summed, median of 6 rounds): on 306, off 341.

**`npm test` with the dispatcher on: 5 failures** (off: none). What a player would see:
1. *fuzz seed 37*: three trains on a small branchy layout that could all keep running; two of them stop for good in
   each other's way (a card says so) because one queued to turn short of a stop at the line's end.
2. *fuzz seed 125*: the same shape: within 15 s two of three trains stand stuck in each other's way; one never reaches a
   stop.
3. *fair-off* (two lines round a ring with two loops, 5 min, sections' fairness off): the lone train makes 4 stops while
   the other line's two go round; it sits in a loop.
4. *the ring with two loops* (30 min): the same lone train makes 26 stops to the pair's 105 each (40 wanted); it isn't
   said stuck, just keeps waiting in a loop.
5. *step6 fuzz 22* (three trains, one loop and two dead ends, 10 min): nothing sticks, but each train in turn waits
   15–43 s at the loop's stop; 40 stops to off's 51.

**Safety invariants.** On, in the jams bar, the fuzz and balance runs: no `oneOwner`, no `wrongRoad`, no derail or
collision break. own-12 on breaks `standstill` (a train stood 300 s unsaid; 3 of 3 seeds, as before this round). Off
breaks `oneOwner` on own-12 (two trains on points 33: the safety bug written up above, replay file in evidence) and
`wrongRoad` on complex-2.

**The ordering limit, and what fixing it takes.** All five failures, own-08's second knot and fuzz 22 are trains the
search's best plan puts last. Its objective is the most stops within the horizon (the next stop each); a train that is
always the cheapest one to delay is delayed every decision, and nothing in the objective remembers that. Tried this
round, and not enough: weights by time waited (no effect), a longer horizon (worse: 105/105/26 → 51/97/0 at horizon 2),
owed turns as taken track (never fires at 60 s, jams at 30), a sections backstop (the same), `HAND_TURN`/`DISP_TURN`
(fixed it for a hand-run train: ring1). The fix is an objective change in `search` (`src/routing/stretch.ts`): plans
scored by fairness first, for example lexicographic on the worst-served member (its stops plus seconds waited, carried
across decisions on the hold), then total stops. Size: medium. The value function and the three values built from it
(`plain`, `first`, `detourValue`) change, and every rule that compares them (`first >= plain`, `FAIR_TURNS`,
`TAKEN_FIRST_SHORT`, `HEAD_TRUST`, the knot check) needs reweighing. Then a full sweep (routing cases, both jams sets,
fz200, balance), about a round. The risk is throughput: the reference maps' +13.5% is the search maximising stops.

**The case.** For: on the reference maps the dispatcher delivers 13.5% more with 30% fewer jams, on the simple maps
it's level with off, it's cheaper per tick, it misses one balance seed fewer, and it breaks no safety invariant where
off breaks two. Against: five starvation and ordering cases in the test suite, where a player would see one train kept
waiting (two of them said stuck); two reference maps 13–22% worse (own-08, own-10); more stalls in fz200 (29 vs 20)
and three signal-check breaks there.
