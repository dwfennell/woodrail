# Routing redesign: one reservation table instead of five guards (2026-11-07)

## Status

Research and design only. No game code has changed. This was written for the user's concern: "I am a little concerned
about our inability to build a good routing system... we are improving but things break too often. I wonder if you
could take a look at the OpenTTD routing code for inspiration."

**Firm rule (the user):** trains never turn round except at the end of their line.

**Second look (2026-11-07):** §6 lists what the first round missed (forgiving placement, booking units, save, retry) and adds a step 2b.

**Built (2026-11-07, the user: "yes start steps 0-2"):** step 0 (the new invariants, the #31/#32 bug maps and a
liveness check, known lists) and step 2 (the reservation table in shadow, `src/routing/shadow.ts`, and
`npm run shadow:report`). Step 1 is built on its own branch. What each found is in §4.1 below.

**Built (2026-11-07, the user: "Yes absolutely. And let's try to centralize this code"):** step 1 merged in, step 2b
(the shadow corrected) and the first part of step 3 (a train keeps the track under it; points and crossings under
another train's car are refused). The shared modules: `track/points.ts`, `sim/track-walk.ts`, `sim/occupancy.ts`,
`routing/bookings.ts`, and `walkOn` in `routing/graph.ts`. What each found is in §4.2.

**Built (2026-12-09, step 4, branch `claude/routing-step-4`):** signals show the table (§4.4). Each train gets one
answer at a signal (`Sim.bookedPast`), from sections' or the dispatcher's leave and its own way past; a signal it can't
wait at clear of points is passed and its card says why. The gate, `pathFor`, `STAND_SLOP`, `MARK_STAND` and
`loop-signal.ts` are gone. Jams against main: dispatcher off −0.2% stops, dispatcher on identical; fuzz seed for seed
as main in both modes. What was built differs from the plan in three places (§4.4, "As built"); numbers in
`docs/agents/reports/2026-12-09-routing-step-4.md`.

**Built (2026-12-10, step 5, branch `claude/routing-step-5`):** sections grant by booking (§4.5). A granted move is
booked in the table the router and sections share, all or none, and given back behind the tail; `sectionUser` reads it.
With the dispatcher off, the full fuzz breaks no invariant (heldFree's known lists are empty) and the jams make 1.5% more
stops with fewer jams; with it on, everything is as main. The shadow now models the core as built. Where it differs from
the plan: §4.5, "As built"; numbers in `docs/agents/reports/2026-12-10-routing-step-5.md`.

**Built (2026-12-11, step 7, branch `claude/routing-step-7`):** one cap and one table of holds (§4.7). Every hold says
where it ends, and the sim brakes to stand `STAND_SHORT` short of the nearest (`reachCap`); a granted move runs to its
booking's end; a piece a train has booked is its own for `crossCap`; sections', the router's and the dispatcher's holds
are rows of one table that `TrainIntent` reads. `CLAIM_TICKS` and `capWith` are gone; `foreign`, `zoneOf` and
`clearCap` wait for trains on no line to book their own way. Fuzz, fz40, shadow and balance as main in both modes; jams
with the dispatcher off +2 stops, +2 jams, on identical. Rule 3's following, retried, still loses (−107 stops) and stays
off. Numbers in `docs/agents/reports/2026-12-11-routing-step-7.md`.

**Built (2026-12-11, step 8, branch `claude/routing-step-8`):** one answer to who a train waits on (§4.8). The hold
table gives it (`HoldTable.waitOn`, `TrainIntent.waitsOn`), and stall detection follows it. The four-source merge is
gone, and sections' clear-ahead wait is a row of the table. No train runs differently. The give-way, `thrownTaken` and
`boxed.ts` stay: each is needed until trains on no line book their own way (§3.10), which moves to step 9 with
`foreign`, `zoneOf` and `clearReach`. F10's choice penalty needs its own A/B. Numbers in
`docs/agents/reports/2026-12-11-routing-step-8.md`.

**Built (2026-12-11, step 9, branch `claude/routing-step-9`):** every train books, the give-way goes (§4.9). Trains
that booked nothing (on no line off a line's network, lines sections don't manage) book their own way just ahead in the
table, and a line's trains read other trains there; a hand-run train takes a free road as it comes to the points (thrown
and locked for it), or is booked onto a loop's free road. Deleted: `Stalls.giveWay`, `Router.giveWayRoad`, `thrownTaken`,
the dispatcher's `HAND_AHEAD`, `clearReach`, `zoneOf` and the zone, `LineInfo.foreign`. `boxed.ts` stays (fuzz seeds 74
and 79 still need it). Dispatcher off: jams −5 stops and −1.7 jams on one map, the rest as main; dispatcher on: jams and
balance identical, fz200 5 fewer seeds break and one more stalls. Numbers in
`docs/agents/reports/2026-12-11-routing-step-9.md`.

**Built (2026-12-12, step 9's cleanup, branch `claude/sections-split`):** `sections.ts` split into modules, a pure move
(§3.14's "rename what remains"): a 1,856-line coordinator (the trains' states, `line`, each train's reach, granting and
holding, the public calls) and `waiting-points.ts` (the topology), `room.ts` (the room rule), `moves.ts` (what's left of
the move logic: `wayOn`, `ask`, `recover`), `networks.ts`, `circuits.ts`, `swap-lines.ts`, `signal-pass.ts`,
`feasible.ts`, `booked-reach.ts`, `own-way.ts` and `sections-memo.ts`. Trajectory hashes, fuzz, jams and balance
identical to main in both modes. Numbers in `docs/agents/reports/2026-12-12-sections-split.md`.

**Sources.** OpenTTD's source on GitHub (master, read 2026-11-07 through raw.githubusercontent.com): `src/pbs.cpp`,
`src/pbs.h`, `src/signal.cpp`, `src/train_cmd.cpp`, `src/pathfinder/yapf/yapf_rail.cpp`,
`src/pathfinder/yapf/yapf_costrail.hpp`, `src/pathfinder/follow_track.hpp`, and
`src/table/settings/pathfinding_settings.ini` for defaults. The OpenTTD wiki (wiki.openttd.org) was blocked by this
session's network proxy, so nothing here comes from it.

**Licence.** OpenTTD is GPL-2.0 and Woodrail is ISC. This doc describes OpenTTD's mechanisms in my own words and names
its files and functions so they can be looked up. It quotes no OpenTTD code. Nothing built from this plan may copy,
translate or closely paraphrase OpenTTD code. We take the ideas (path reservation, safe waiting positions) and write our
own code for our own track model, which is quite different anyway: pieces and joints, not tiles and trackdirs.

---

## 1. How OpenTTD does it

### 1.1 Blocks and signals

- **Track** is tiles. Each tile carries up to six short "tracks" (straights and quarter-curves). Points are just a tile
  with more than one track. A diamond crossing is two tracks on one tile that overlap.
- **A block** (`signal.cpp`, `ExploreSegment`) is everything you can reach from a signal without passing another signal,
  through points and all.
- **Block signals** (plain, entry, exit, combo) are red while any train is in the block beyond them.
  `UpdateSignalsAroundSegment` sets them from a flood fill of the block.
- **Path signals** don't care whether a train is in the block. They care whether a path through it is free:
  - At rest a path signal shows red (`UpdateSignalsAroundSegment` leaves reserved path signals alone, and turns path
    signals red if their block has a junction or more than one way in).
  - A path signal turns green only when a train reserves a path through it, and only for that train.
  - Two trains can be in one path-signal block at once, on routes that don't overlap.
- **One-way path signals** can't be passed from behind. **Two-way** ones can be passed from behind, and then act as
  nothing.
- A block that holds any path signal is a "path" block (`SigSegState::Path`). Trains there must hold a reservation.

### 1.2 Path reservation

The heart of it is `pbs.cpp` plus the reservation parts of `train_cmd.cpp` and `yapf_rail.cpp`.

- **What is held.** Each track on each tile has a reserved bit. One bit, no owner stored. The owner is recovered when
  needed by following the reservation to its ends and looking for a train (`GetTrainForReservation`).
- **Taking one track** (`TryReserveRailTrack`) fails if that track, or any track it crosses on the same tile, is already
  reserved. That one rule is what stops two trains holding the same piece of rail, or two crossing tracks, or two routes
  through one set of points.
- **A safe waiting position** (`IsSafeWaitingPosition`) is where a reservation may end. It is one of:
  - a depot;
  - a tile with a block signal facing the train;
  - the tile just before a path signal facing the train, on track with no choice of way;
  - the end of the line (buffers), when allowed.

  It is never inside a junction. A train that stops there can't be standing on track another route needs.
- **The free check** (`IsWaitingPositionFree`) says a waiting position is usable only if it and the next tile aren't
  reserved, so reservations never join up end to end.
- **Reserving a path.** When a train comes to a path signal, or leaves a station or depot in a path block:
  1. The pathfinder (YAPF, `CYapfFollowRailT::ChooseRailTrack`) finds the best route to the train's destination. On the
     way it marks the first safe waiting position along that route (`FindSafePositionOnNode`). It never looks further
     than two signals ahead for it.
  2. `CYapfReserveTrack::TryReservePath` reserves every track from the train to that position, one track at a time.
  3. If any track can't be taken, it un-reserves everything it took in that attempt, puts back any signals it turned,
     and reports failure.

  So a reservation is **all or nothing**. The game is single-threaded and does the whole attempt inside one tick, so
  nothing can slip in halfway.
- **Extending.** `ExtendTrainReservation` walks on from the end of an existing reservation along track with no choice
  of way, until it reaches a safe position (done), a choice of way (handed to the pathfinder), or a reserved track
  (failure, and everything is rolled back). `CheckNextTrainTile` tries to extend as the train enters each tile, and
  every `path_backoff_interval` ticks (default 20).
- **Lifetime:**
  - Reserved ahead, up to the safe position.
  - Reserved under the train (`ReserveTrackUnderConsist`).
  - **Released behind as the last vehicle leaves each tile** (`TrainController`, which calls `ClearPathReservation`).
    The track frees tile by tile behind the tail, so a follower can reserve it at once.
  - Released ahead only in special cases: the train reverses, crashes, is sold, or the track is rebuilt
    (`FreeTrainTrackReservation` walks the reservation from the train's front, un-reserving and turning path signals
    back to red).
- **What a signal shows.** Reserving through a path signal sets it green. The train turns it red as it passes. Signals
  facing the other way along a reserved path are set red. So a path signal is green exactly when a reservation runs
  through it. It can't disagree with the train, because it isn't computed separately: it is part of the reservation.
- **Cost of reserved track to the pathfinder.** YAPF adds `rail_pbs_cross_penalty` per reserved tile (default 3 tiles'
  worth) and a station penalty for reserved platforms (`ReservationCost` in `yapf_costrail.hpp`). This only counts
  for the first few signals of the search. The pathfinder still finds routes through reserved track, but it prefers a
  free road at a loop or a free platform: giving way by choice of road, for free.

### 1.3 When a train can't reserve

- **It stops at the signal.** It doesn't creep into the block. `ChooseTrainTrack` and `TryPathReserve` fail, and
  `MarkTrainAsStuck` sets the `Stuck` flag and stops the train.
- **It retries.** Each tick a stuck train counts `wait_counter`, and retries `TryPathReserve` every
  `path_backoff_interval` ticks (`TrainLocoHandler`).
- **It might turn round.** Only if the player turned on `reverse_at_signals` (off by default). Then the train reverses
  after `wait_for_pbs_path` days (default 30). At block signals the waits are `wait_oneway_signal` (15) and
  `wait_twoway_signal` (41). With the setting off, a train in a path block never turns for a blockage.
- **After long enough it tells the player.** "Train is stuck" news after twice `wait_for_pbs_path`.
- **Lost trains** with no route still reserve to *any* safe position (`TryReserveSafeTrack`, which calls
  `YapfTrainFindNearestSafeTile`). A reservation is never left ending in the open.
- **Turning at a line end** is separate. A train at buffers turns round there (`TrainCheckIfLineEnds` and
  `ReverseTrainDirection`). After turning it drops its old reservation ahead and reserves afresh from where it stands.
  `train_flip_reverse_allowed` decides whether it flips or backs up.

### 1.4 What this guarantees, and what it doesn't

- **No two trains on the same track.** A track bit is held by one reservation at a time. A train moves only onto track
  it holds, and stands only on track it holds. Taking a track fails if any overlapping track is held. So two trains
  can't claim the same rail, the same points or crossing paths.
- **No train commits to a stretch it can't leave.** It enters a path block only once it holds a way through it to a
  safe position. A safe position is never inside a junction, so a train waiting there blocks no route but the plain
  track it stands on. A train never stands on points waiting for a train that waits for it.
- **The signal can't lie.** A path signal's aspect is the reservation.
- **What it does *not* guarantee: freedom from deadlock.** Two-way path signals in the middle of single track, or more
  trains than places to wait, can still jam. OpenTTD's answers are design (one-way signals, enough passing places),
  the opt-in turn-round, and the "stuck" news. It doesn't solve gridlock. It makes it visible and local.
- **The price.** Trains stop at path signals until a whole way to the next safe spot is free. On short blocks that is
  cheap. A badly signalled network just runs slowly, or jams in a place the player can see.

---

## 2. How Woodrail does it today

### 2.1 Five guards, each able to hold a train

Today a train's speed each tick is the minimum of several caps (`economy.ts:2380` `capFor`, then `Sim.move`
`sim.ts:2311`). Every cap is a "stop within braking distance" speed. Nothing reserves track ahead except the router's
locks on points.

| Woodrail | What it does | Nearest OpenTTD idea |
|---|---|---|
| **Sections** (`economy/sections.ts`, `Sections.cap` :670, `ask` :1726, `grant` :1971) | Token working for lines. A move holds the sections from one slot to the next. Release is implicit: other askers scan for the move or for bogies on the pieces. | A reservation from one safe position to the next, kept as a list of sections and found again by scanning. |
| **Slots** (`Slot` :70: loop roads, line ends, signal waiting points) | Places where one train can stand without blocking anyone. | Safe waiting positions. |
| **Room rule** (`line()` :2217: trains ≤ loops + 1, sticky admission) | Stops a line taking more trains than it has places to pass. | None. OpenTTD leaves this to the player. |
| **Router locks** (`routing/router.ts`, `speedCap` :346, `pathLocks` :989) | All-or-none locks on points within `SET_LOOK`, to the next clear point. Released behind the last axle. | Reservation, but only of points, not of the plain track between them. |
| **Sim guards** (`sim.ts`: `followCap` :2528, `crossCap` :2659, `resolveContacts` :2463) | Physical gaps: follow, nose, crossings and switch fouling. | Block signals on every joint. Here they're a last line, not a reservation. |
| **Signals** (`updateSignals` :2006, `signalCap` :2154, `pathFor` :2087) | Plain blocks go red on occupancy. Junction blocks act as path signals, worked out per approaching train from the router's locks. Sections' `gateAt` adds a red for a train without a grant. | Block and path signals, but the aspect is *computed* from three other systems, not *being* the reservation. |
| **"Auto blocks" with no signals** | Don't exist as such. Separation comes from slots and sections for lines, locks for points, and `followCap`/`crossCap` for everyone else. Hand-run and lineless trains are "foreign" or "loose" users with a `zoneOf` (:2656) guessed ahead of them. | None. In OpenTTD, no signals means no blocks. |
| **Waits and stalls** (`BlockWait` :108; `economy/stalls.ts` `tick` :174) | A wait graph built from four sources (router, sections, `sim.heldBy`, `clearWait`). Rings found are reported. | The `Stuck` flag. |
| **Give-way** (`Stalls.giveWay` :280; `routing/give-way.ts`; `Router.giveWayRoad` :884) | On a ring of waits, throws facing points to another road, or **turns a train round where it stands** (`sim.turnNow`, `stalls.ts:319`). | `reverse_at_signals`, which is off by default. |

### 2.2 Where it goes wrong

The problem isn't one bug. **No single structure says who holds which track.** Each of the five guards keeps its own
idea of it, and they agree only as far as the patches between them reach. Each new bug report finds another place where
two of them disagree.

**Bug class A: holds that are too big or reach too far (#29).**
- With no passing place, a network is one big section, so a train is held by a train far away.
- The fix (`332b0cd`, `far-train.txt`) taught `sectionUser` and `heldIn` to count a standing foreign train only if it's
  "along" the asker's way. That's a patch on how a scan reads the section, not a smaller hold.
- Related: a hand-run train circling a ring held the one section for ever (`9fec700`, `clearOfCircling`), and a stale
  wait held a train 11 ticks in 12 (`a0c9d73`).
- In OpenTTD's terms, our holds aren't bounded by the next safe position on the train's own way, and they're found by
  scanning rather than by being recorded.

**Bug class B: a signal that disagrees with its train (#31: "stuck... the signal ahead of it is green").**
- The aspect is put together from block occupancy, the router's `pathLocks` and sections' `gateAt`.
- The gate turns a mark red only when the train stands in *that mark's own* waiting-point slot without a grant.
- A train held by sections anywhere else sees green ahead, while it is being held by the room rule, `firstCome`,
  `facing`, a loop road, a line end, a "too short" signal or a router wait.
- `pathLocks` also treats a line train still waiting for a grant as unrouted (`router.ts:1004-1006`), so the path reads
  clear.
- Earlier versions of the same thing: `e0ab738` (a pair's partner emptied the block, so it was always green), `cc76fbd`
  (a path signal waited on a grant that waited on the signal, signal fuzz seed 11), and `75c7d5a`.

**Bug class C: a signal that makes things worse (#32: "added a signal but all trains are still stuck"; audit B5).**
- A signal splits a section and makes a waiting point that sections and the sim treat differently.
- Audit B5 (`docs/agents/qa/2026-11-06-signals-audit.md`): sections grant a move into a loop road expecting the train to
  run to its far end, but the sim's block working stops it at a red inside the road with its tail on the points. Two
  trains then wait for each other. Still unfixed.
- The mill case (`signals-mill-wait.txt`): a pair at a junction made a waiting point where a line train must ask, and
  it was never granted.
- The signal makes a waiting point that isn't safe, and nothing checks whether it is.

**Bug class D: two holders of one stretch.**
- No structure records an owner, so "double-claimed track" happens in the gaps:
  - a lineless train ran into a loop road a line train was in (QA N2, fixed with `capWith`/`clearCap`);
  - a train waiting for a grant set points (QA B1, `awaitingGrant`);
  - points thrown by a give-way and never taken (`thrownTaken`; seeds 95, 77, 68, 125);
  - `cutMoves` (:2701) cancels a granted move when a train comes to stand on its way. So a grant can be taken back after
    it was given.
- Nothing in `src/sim/invariants.ts` checks "one owner per piece". Head-on contact is stopped only physically by
  `followCap`'s nose gap.

**Bug class E: turning round to break jams (the hacks the firm rule bans).**
- The routing spec's §16 Q3 already says a train turns only at the end of the track. But since `f54d071`,
  `Stalls.giveWay` turns hand-run trains round mid-line when the other road doesn't work (`sim.turnNow`), with
  anti-livelock rules on top: `YIELD_AGAIN_S`, `gaveTo`, and a road give-way retried as a turn (seed 142, `ec76a22`).
- `turnAround` (`sim.ts:2382`) makes a **new train id**, so everything that tracks a train across a turn needs
  `trainKey`.
- Each give-way patch exists because the core let trains into positions they couldn't leave.

**Bug class F: routing-fuzz regressions.**
- The fuzz histories (`harness-fuzz`, `signal-fuzz`, the town-ring fuzz in `economy/give-way.test.ts` with `KNOWN` 15,
  19 and 22 and `KNOWN_LOOP` 8 and 9, and `boxedConvoy` as an excuse) show the same pattern. Each fix moves a stall
  elsewhere, because every guard has to be taught about every other guard.

**What the invariants miss.** I replayed the maps from #29, #31 and #32 on current main (`npm run replay`, 600 s
each). **All the invariants held on all three.** The safety invariants pass, and the bugs the user hits are about
*liveness and truth*: a train held for no visible reason, or a signal that lies. The test net doesn't catch them yet.
(The replays start from the saved state, and the trains made stops, so these jams may not reproduce from a reload on
today's code. I didn't track down #32's exact cause.)

### 2.3 What's good and should stay

- **Slots are the right waiting points** for track used both ways. A loop road or a line end is where a train can stand
  while another passes.
- **The room rule is real deadlock avoidance** that OpenTTD lacks. With trains ≤ loops + 1 on a line, the token argument
  holds.
- **The pieces-and-joints graph, the planner (`plan.ts`, `planWay`), via points and stickiness** are fine. Routing *which
  way* isn't the problem. Keeping trains *apart* is.
- **Locks are all or none and released behind the last axle.** That's half of a reservation already.

---

## 3. The proposal: a reservation core

### 3.1 The one rule

> **A train moves only along track it holds, and it holds track only from where it stands up to a waiting point.**
> It takes the hold all at once or not at all, and gives it back piece by piece as its tail clears.

Everything else (signals, cards, stalls, the router's points) reads the hold. Nothing else keeps its own copy.

### 3.2 The reservation table

- **Unit: the piece.**
  - A plain piece, a switch (all its paths), a crossing (both paths) and a slip are each one unit.
  - Holding a switch or crossing whole is coarser than OpenTTD's per-track bits, but wooden pieces are short, and it
    makes "crossing paths" and "fouling" the same rule as "same piece". That deletes `crossCap`'s fouling logic for
    trains that hold their way.
  - A turntable, lift-bridge deck or ferry deck is one unit, and can't be held while it's moving or raised.
- **Owner stored.** `owner: Int32Array` indexed by piece id (−1 = free), plus per train an ordered list of held pieces
  from tail to reservation end, with the path through each.
  - Unlike OpenTTD we store the owner. JS has no desync concern, and "who holds this" becomes a lookup, not a walk.
- **Train identity is stable.** `turnAround` keeps the train's id (step 0), so a hold survives a line-end turn.
- **Derived, not saved.** On load the table is rebuilt: hold the pieces under each train, then each train reserves
  ahead. No save-format change.
- **The table also stores the path set through each held switch,** so "points are set for the train that holds them"
  is the same fact as the hold. Router `Lock`s become views of it.

### 3.3 Waiting points (safe positions), Woodrail's version

A waiting point is where a reservation may end. It must be a place where the train, standing, blocks no route but
plain track. **And**, because our players run trains both ways on single track with few signals, it must not let two
trains face each other with nowhere to go. So, for a train T:

1. **Slots** (from today's `buildTopology` and `findLoops`): a loop road, a line end (buffer or open end, back to the
   first choice of way), a dead-end siding, and a depot track. T must fit (`trainLength + ROAD_MARGIN`, as now). At a
   loop the pathfinder prefers the free road, as OpenTTD's reserved-track penalty does. That is "giving way by another
   road", done at reservation time instead of after a jam.
2. **A signal facing T,** but only if the track behind it fits T clear of points (so B5's signal inside a loop road is
   not a waiting point for a train whose tail would be on the points), *and* the stretch beyond the signal is one-way
   for the trains that use it (rule 3). A signal that fails either test is passed by the reservation: it shows green
   for the train holding a way through it, and its card says why it isn't a place to wait ("Too close to the points to
   wait here", "Trains come both ways here: a train waiting here would meet one head on").
3. **Automatic waiting points on one-way stretches.** Take a stretch of plain track that every user of the network
   runs the same way: a one-way circuit (today's `oneWayRound`), or a one-way loop road. There, every joint where T fits
   behind clear of points is a waiting point. That gives close following ("moving block", one piece at a time) with no
   signals. It replaces `follows`, `circling`, `clearOfCircling` and `sameWayAhead`. On track used both ways, waiting
   points are slots only. That is what stops two trains meeting head on mid-line, with no signals placed.
4. **The end of T's own line, behind a standing train (§16 Q9).** If T's route turns round at a line end and that end is
   occupied by a stopped train, T may reserve up to that train's tail and turn there. This is only at a line end, where
   T would have turned anyway.

Waiting points are a derived map, keyed by (layout revision, signals version, pins, train-length bucket). It's built
when those change, like today's `topologyOf`. Rule 3's "one-way" set is keyed by the network's users' routes as well,
and rebuilt when a route or a lever changes.

### 3.4 Taking and extending a reservation

- **When:** a train asks only when one of these happens:
  - its front comes within braking distance + `ASK_LOOK` of its reservation's end;
  - something it waits on is freed (a wait list keyed by blocking piece);
  - the layout, its route, the points or its lever change.

  There's no asking every N ticks.
- **How:**
  1. Walk the train's way from its reservation end, via `planWay` at each switch, as now.
  2. Stop at the first waiting point (§3.3) that is free and whose next piece is free (OpenTTD's "reservations never
     join").
  3. Take every piece in one pass. If any is held by another train, take none, and record that train as the blocker.
  4. Bound the walk (`RESERVE_MAX` pieces, about 60). Past that, the way is too long to hold and the train waits with
     the card "No place to wait on the way: add a loop or a signal".
- **Order and fairness:** reservations are tried in order of how long the train has waited (`waitSince`), then by train
  id. That keeps today's `firstCome` fairness as a property of the queue, not a rule inside `ask`.
- **The room rule stays** as admission before the first reservation of a line's train. A held train simply doesn't
  ask. It's the one deadlock-avoidance rule the core keeps, because reservations alone don't prevent too many trains on
  too few slots (§1.4).
- **Points:** taking a switch sets it for the path. Releasing it puts it back to the player's default, as today (§16
  Q1, Q7). A lever tap on held points sets the default for after (as today). A tap on points not held moves them at
  once.

### 3.5 Moving

- **One cap:** `sqrt(2·a·d)`, where `d` is the distance from the front to the reservation's end minus `STAND_SHORT`.
  It's kept as a running number, cut as the front advances and grown when the reservation extends. O(1) per train per
  tick.
- This replaces `Sections.cap`, `Router.speedCap`, `signalCap`, and `crossCap` for any train holding its way.
- **`followCap` and `resolveContacts` stay** as a physical safety net, and as the rule for coupling (a train told to
  couple may run onto the other train's held piece). If the safety net ever has to act, that's a bug: a new invariant
  (§4, step 0) fails.
- **Release:** when the tail bogie leaves a piece and the piece is still held by this train, free it, set its points
  back and wake that piece's waiters. This is detected from the cursor, which already knows piece boundaries.

### 3.6 Signals

- **One kind:** every signal is a path signal in OpenTTD's sense. The player never picks a type, which is already our
  rule.
- **The aspect is the reservation.**
  - A signal with a train coming to it is green if, and only if, that train holds a way past it.
  - At rest (no train coming), it shows green if the pieces just past it are free. That keeps "path signals green at
    rest", the user's earlier pick.
  - Worked out only when the reservation version changes.
  - This deletes `gateAt`, `refreshGate`, `pathFor` and the block flood fill for aspects.
  - A train can't be held at a green signal, because there's nothing else to hold it. That's #31's class gone by
    construction.
- **Held by hand ("Always red", a tap):** no reservation may pass it. If it's a waiting point, a reservation may end at
  it. If not, the reservation fails before it, at the previous waiting point. A train is never left standing on points
  for a held signal.
- **"Always green":** the signal's waiting point doesn't count as one (reservations run through), but the pieces beyond
  must still be free. Green never lets two trains onto one piece.
- **Hand-placed rings of signals** with too many trains still jam. That's a real deadlock, and it shows the stuck card
  "Too many trains for these signals" (as today, B6).

### 3.7 With no signals (what "automatic blocks" become)

There are no block objects. A young kid's layout gets:
- holds from slot to slot on track used both ways (passing at loops, waiting in sidings and at line ends);
- piece-by-piece following on one-way circuits and one-way roads;
- points held only by the train going through them.

That is what sections, the router's locks and `followCap` give today. The difference is that one table gives it, so
the parts can't disagree. A long single line with no loop is one hold from end to end. It's the only safe answer, and
the card says to add a loop.

### 3.8 Junctions and points

- A train never stops on a switch or crossing it doesn't hold, and never waits on one: waiting points are clear of
  points by definition.
- Points are held whole. Two routes through one switch never run at once.
  - At a big junction that serializes a little more than OpenTTD's per-track bits.
  - For toy layouts with short pieces, that's fine. If it ever matters, a switch can later be split into per-path
    units with an "overlaps" table. The rule stays the same.
- Facing points: the reservation picks the way when it's taken (`planWay` plus the free-road preference at loops).
  Trailing points: there's no choice, but the switch must be held and set.
- Diamond crossings, slips and the double three-way: one unit each.

### 3.9 Stations, depots and kit stops

- **A stop on a slot** (a loop road, a line end, a siding, a depot track) is a waiting point. A train can load there for
  as long as it likes ("wait for full load") without blocking anyone.
- **A stop mid-line on track used both ways** isn't a waiting point. The train must hold its way *past* the stop to the
  next waiting point before it enters the stop ("arrive with an exit"), as OpenTTD does at a platform that isn't a safe
  position. So a train standing to load mid-line never blocks a train it is also waiting for.
  - The cost: on a single line with a mid-line station, the next train waits at the loop until the first one has left
    and cleared.
  - That's correct single-line working, and the card can say "Waiting: the line ahead is single track".
- **Depot tracks** (Second and Third track) are slots. The reservation takes the first free one, as OpenTTD picks a
  free platform. The one crane serving a train at a time is an economy rule and is unchanged.
- **Dead ends:** a dead end is one unit for entry, as today (`2411089`): a train holds the mouth and the road to the
  buffer. Convoys into a dead end stay one train at a time, with the "add a passing loop" card (§16 Q10).

### 3.10 Hand-run and lineless trains

- They reserve too, along the points **as they lie**, to the next waiting point. There's no route, so there's no
  choice: like an OpenTTD train with no orders.
- If a switch ahead is held by another train against them, they wait. That's today's `askHand` rule.
- **The lever reversed by the player** is the one turn mid-line, and the player makes it, not the game:
  1. Drop the hold ahead.
  2. Keep the pieces under the train.
  3. Reserve the other way.
  4. If that fails, stand and wait.
- This deletes the "foreign", "loose", `zoneOf`, `clearCap`, `CLAIM_TICKS` and `capWith` cases. Every train is the same
  kind of user of the table.

### 3.11 Deadlock: no mid-line turns

- **Prevention:**
  - slots as the only two-way waiting points;
  - the room rule;
  - "arrive with an exit" at mid-line stops;
  - waiting points never on points.

  Between them these remove the jams the give-way code was written for: the ring of waits on single track, and a tail
  on the points.
- **What remains:** player-made jams. A ring of signals with too many trains, an Always-red signal, a lever left off,
  a route whose way is blocked by a parked train.
- **Detection** gets simple and exact. Every failed reservation names its blocker (the owner of the first piece it
  couldn't take, or the held signal, or the room rule). The wait graph is read straight from that. `stalls.ts` keeps its
  ring and chain reporting and its cards, but it no longer merges four sources or guesses.
- **Nothing turns a train mid-line,** ever. `Stalls.giveWay`'s `turnNow` pass, `otherRoad` after a jam, `letsBy`,
  `thrownTaken` and the anti-livelock timers are all deleted. A true deadlock stands, and the cards say what's wrong and
  the fix, which is the user's own choice (§16 Q3: "better to get stuck so the player sees what's happened").
- **Line-end turns stay:** the automatic flip at buffers and open ends, and the Q9 "standing train is the end of the
  line" turn. "Reverse on a ring line" and "Swap ends" stay too, because the player asked for them.

### 3.12 Toy scale and careless signalling

- Pieces are short and trains are a few pieces long, so holds are small, and following piece by piece is close enough
  to look natural.
- Players place few signals and place them badly. Under this design a badly placed signal **can't make things
  unsafe**: §3.3 ignores it as a waiting point, and its card says why. At worst it does nothing. Today it can create B5
  or the mill jam.
- Slots carry the network with no signals, so a kid never needs one.

### 3.12a Forgiving placement: never too particular about where a train stands

**The user (2026-11-07, on #31's map):** "I feel like we are being too particular about exactly where our trains are
positioned." In #31, a signal placed inside a loop road stopped a train with its tail over the points, and that made a
real jam. Players lay track and signals roughly. The game makes them work, and the rules say so:

- **A waiting point is a stretch, not a spot.** It's the length of plain track a train stands on clear of points: a
  slot, a signal's approach, a one-way run (§3.3). Where on it the train's nose comes to rest doesn't matter.
- **Tolerances are in train lengths and pieces, never millimetres.** A rule asks "does the train fit, clear of points,
  with a piece to spare?". It never asks "is the nose within 6 mm of the joint?". No behaviour may hinge on fractions of
  a millimetre: rounding in where a train came to rest must never decide whether it may go. That kind of rounding, and
  stop points worked out to the millimetre, are #31's class.
- **A train held at a signal stands clear of points.** If its tail would be over points behind it:
  1. **Pull forward:** if the track past the signal, up to the next points, is free and fits the rest of the train, its
     booking ends there instead (the signal is passed, shown green for it, and its card says so).
  2. **Else stop short:** the booking ends at the last joint behind those points where the whole train fits, as if the
     signal stood there. In effect the signal's stop point snaps back to where the train fits.
  3. **Else the signal can't hold a train here:** for trains of that length it's passable (§3.6). Its card says why
     ("Too close to the points to stop a train here") and the Signal tool's tint shows it while placing.
- **Points are never a place to wait.** A booking never ends with a car over points or a crossing (§3.3). So a train
  held anywhere blocks only the plain track it stands on. The shadow counts how often today's guards break this
  (`held-on-points`, §4.1).
- **Line ends and stops forgive too.** A train that fits a slot with room to spare stops anywhere in it. One a few mm
  too long for a loop road isn't sent in to foul the far points: it's treated as not fitting (decided in pieces, with
  `ROAD_MARGIN`), and its card says the loop is too short for it.
- **Cases this covers:**
  - a signal inside a loop road (audit B5, #31);
  - a signal just past points;
  - a signal on a short spur;
  - a train a little longer than the gap between two signals;
  - two signals on adjacent joints;
  - a train coming to rest a hair past a stop point;
  - a stop piece right beside points;
  - a depot track shorter than the train.

  In each the train ends up clear of points or isn't sent in, and nothing depends on where within a piece it stopped.

### 3.13 Phones' CPU budget

- **Per train per tick:** one cap from a running distance, plus a piece-boundary check on the tail for release. That's
  cheaper than today's `Sections.cap` path, which has O(trains) scans per ask (`inDeadEnd`, `inWayOf`,
  `standingOn`).
- **Event-driven asks:**
  - near the end of the hold;
  - woken by a release of the piece waited on;
  - on a layout, route or points change.

  A jammed or idle network asks nothing. That suits "not while paused or idle".
- **A reservation walk** is bounded by `RESERVE_MAX` pieces. With a typical 5–20 pieces per walk and asks a few times
  a second per moving train, it's well under a millisecond on a phone. This needs measuring in step 1, as AGENTS.md
  asks.
- **Signals' aspects** are worked out on the reservation version only. One number to compare per frame.
- **Memory:** one `Int32Array` per layout (the piece count) plus small per-train arrays. No per-tick allocation.
- **Waiting points** are rebuilt only on layout, signals or routes change, and cached like `topologyOf`.

### 3.14 What stays and what's deleted

**Stays:**
- `routing/graph.ts`, `plan.ts` (`plan`, `planWay`, costs, stickiness), `via.ts`, `dead-ends.ts` (as waiting-point and
  dead-end input).
- Sections' topology: `findLoops`, `buildTopology`, `signalSlots`, `roadTo`, which become the waiting-point builder.
- The room rule (`line()`'s admission), simplified.
- `followCap` and `resolveContacts` as a safety net.
- Stall *detection* and the stuck cards (`stalls.ts` reporting, `engine-status.ts`).
- Line-end turning (`turnAround`, `endOfLineBehind`).
- All tests and tools: harness, scenarios, invariants, fuzz, bug maps, the stall scan, e2e.

**Deleted, a little at a time (§4):**
- In `sections.ts`: `Move`, `ask`, `grant`, `recover`, `cutMoves`, `sectionUser`, `firstCome`, `facing`, `follows`,
  `circling`, `clearOfCircling`, `walkAlong`, `zoneOf`, `clearCap`, `capWith`, `foreign`/`loose`, `CLAIM_TICKS`,
  `inDeadEnd`, `inWayOf`, `refreshGate`, `gateAt`. That's most of the 2,971 lines.
- The router's `Lock` table as its own store (it becomes a view of the hold), `speedCap`, `pathLocks`, `awaitingGrant`,
  `steerSoon`.
- In `sim.ts`: `signalCap`, `pathFor`, the junction-block logic, and `crossCap` for trains holding their way.
- `Stalls.giveWay` (both passes), `Router.giveWayRoad`, `routing/give-way.ts`, `boxed.ts` (once no fuzz seed needs the
  excuse), and `thrownTaken`.

---

## 4. Migration in safe steps

Each step lands alone, behind the same gates:
- `npm test` (harness fuzz, signal fuzz, town-ring fuzz, bug maps);
- `npm run fuzz:long` for the larger steps;
- the bug-map replays (`src/play/bugmaps`);
- the e2e touch routing groups (`npm run e2e:affected -- --run` picks `TOUCH_ROUTES`: trap, dead-end, routes, wait,
  wye, stuck, stuck-lines, follow, blocker, route-ring, slips and the rest, plus `click:routes`, `e2e:signals`);
- `npm run balance:sweep` where throughput could change.

Trajectory hashes will change from step 3 on. Each step says what it expects to move.

| # | Step | What changes | Gate / known risk | Size |
|---|---|---|---|---|
| 0 | **Better nets first.** Add #31 and #32 as bug maps with *liveness* checks (each train makes progress or is said stuck by a named cause), not only invariants. New invariants: `oneOwner` (no piece under two trains' bogies unless coupling), `greenHeld` (a train standing at a green signal it faces), `midTurn` (a turn not at a line end and not asked for by the player), `netActed` (`followCap` or `resolveContacts` stopped a train that the core let go). Keep train ids across `turnAround`. | Tests, plus one sim change (stable ids). | The new invariants will fail today on some fuzz seeds. Record them as `KNOWN` lists, which shrink in later steps. Risk: low. | S–M |
| 1 | **Ban mid-line turns now** (the firm rule). Remove `Stalls.giveWay`'s turn pass and the "road give-way retried as a turn". Keep the road give-way for the moment. | Jams that were turned out of become stuck cards. | Run fuzz:long and the town-ring fuzz. Count seeds that become stuck and add them to `KNOWN`. These are what the core must fix. Risk: visible stuck trains in players' maps until step 6. Ship it together with step 6, or behind a flag until then, if that count is high. | S |
| 2 | **Reservation table in shadow.** Build the table and the waiting-point map (§3.2, §3.3). Each tick, compute what the core *would* hold. Hold nothing. Log where today's system lets a train onto a piece the shadow says another train holds, and where a train is held although the shadow would let it go. | No behaviour change. Hashes identical. | Measure walk times, asks per second and memory (perf harness). The disagreement log is a map of today's bugs. Risk: low. | M |
| 2b | **Correct the shadow** (second look, §6.3): book by piece and path, bookings never join, hold by car ends, `heldFree`. Rerun the report. | No behaviour change. | the shadow-units test flips. Risk: low. | S |
| 3 | **Points held by reservation.** The router's locks write into the table and read it. A routed train's hold to the next clear point is the reservation; hand-run `askHand` uses the table. | Points only. Behaviour is near identical. | touch `wye`, `slips`, `double-three-way`, `route-keep`, `blocker`. Risk: the lever-tap rules (§16 Q1). | M |
| 4 | **Signals show the table.** Aspect = reservation past it (§3.6). Delete `gateAt`, `refreshGate`, `pathFor`. A signal that isn't a safe waiting point is passed, and its card says why (fixes B5 by rule, not by refusing placement). | #31's class goes. | e2e:signals, signal-fuzz (`greenOnTrain`, `redForNothing`, `greenHeld`), `signals-mill.test.ts`. Risk: aspects at rest look different, so the shots need retaking. | M |
| 5 | **Sections grant by reserving.** `grant` takes the move's pieces in the table, all or none, and `sectionUser` reads owners instead of scanning. Release follows the tail. `cutMoves` goes, since a hold can't be cut. | Following gets closer, because pieces free behind the tail. | fuzz:long, the town-ring fuzz and the bug maps. `oneOwner` must pass everywhere. Risk: throughput changes, so run `balance:sweep`. | L |
| 6 | **Every train reserves.** Hand-run and lineless trains reserve as the points lie (§3.10). Delete `foreign`, `loose`, `zoneOf`, `clearCap`, `capWith`, `CLAIM_TICKS`. One-way stretches get automatic waiting points (§3.3 rule 3). Delete `follows`, `circling` and `clearOfCircling`. | The biggest behaviour change. | The `route-stuck`, `far-train` and `hand-made-shuttle` maps; touch `follow`, `route-ring`, `hand-wait`, `trap`, `dead-end`. Step 1's `KNOWN` list should be empty here. Risk: hand-run layouts players built that relied on loose following. | L |
| 7 | **One cap.** The movement cap is distance to the reservation's end (§3.5). Delete `Sections.cap`, `Router.speedCap`, `signalCap`, and `crossCap` for holders. `followCap` stays as the net, and `netActed` must stay clean. | Speeds near points and signals change slightly. | `e2e:clockmaker` (time scales), perf (`npm run perf:check`; budgets updated with numbers if they move). Risk: 3× time with long trains, so test at `timeScale` 3. | M |
| 8 | **Stalls read the table.** Waits come from failed reservations. Delete the four-source merge, `giveWay`'s road pass, `Router.giveWayRoad`, `give-way.ts`, `thrownTaken`, and `boxed.ts` if no seed needs it. | Cards name the exact blocker. | touch `stuck`, `stuck-lines`, the `engine-status` tests. Risk: wording of cards. | M |
| 9 | **Delete what's left** of sections' move logic. Rename what remains (topology plus room rule) to `waiting-points.ts` and `room.ts`. Update the routing and signals specs to point here. | Cleanup only. Hashes identical to step 8. | Full gates plus fuzz:long. | M |

Rough total: two to three weeks of focused work, with steps 5 and 6 the risky middle. Steps 0–2 can start at once and
are useful even if we stop there: they make today's bugs visible and measured.

**Risks across the whole plan:**
- **Throughput.** Holds from slot to slot on single track are no looser than today's sections. Piece-by-piece release
  is tighter. Expect equal or better deliveries. `balance:sweep` decides.
- **Long trains spanning many pieces,** and trains on bridges, lifts, ferries and turntables. Their pieces must be held
  for the whole train. A raised lift bridge or a moving turntable is simply unreservable.
- **The breakdown crane:** a derailed train frees its holds ahead, keeps the ones under it, and the crane reserves its
  way like any train.
- **Determinism:** fixed ask order (`waitSince`, then id). The trajectory tool (`scripts/trajectory`) checks it.
- **Mixed states while migrating:** from step 3 to step 7 the table and the old guards both act. The rule is that the
  table only *adds* holds until step 7. The old caps still apply, so a step can make a train wait more but never run
  where it couldn't before.

---

### 4.1 What steps 0 and 2 found (2026-11-07)

**Step 0, the new invariants** (`src/sim/invariants.ts`: `oneOwner`, `greenHeld`, `midTurn`, `netActed`). They found:

- **The long fuzz** (`npm run fuzz:long`: 200 seeds × 30 game minutes, plain and with signals):
  - The old invariants held on every seed. `oneOwner` and `netActed` broke on none.
  - `midTurn` broke on 11 seeds, the same in both variants: 42, 66, 77 (×7), 94, 96, 110, 111, 152, 157, 161 (×46) and
    190. Each is a stall giving way by turning a train round mid-line, which step 1 takes out.
  - `greenHeld` broke on 11 seeds with signals: 14, 30, 37, 66, 69, 76, 105, 119, 160, 174 and 192. In each, a train
    stands 5 s or more at a signal showing clear, held by a sections slot or section wait, with no red ahead. That's
    #31's class.
  - All are listed in `harness-fuzz.test.ts` (`KNOWN_NEW`, `KNOWN_NEW_SIGNALS`).
- **Bug maps:** two new maps, `issue-31-green-ahead.txt` and `issue-32-signal-added.txt`.
  - In both, four trains (engines 30, 34, 44, 52) never move in 600 s. They're in a ring of sections' slot waits at
    red path signals, and two of them stand with points under them. Only the hopper train runs.
  - `oneOwner` breaks on #29's map: train 15 follows train 1 onto points 176 and stands on them when train 1 stops.
    This is the same class as following through points on `route-stuck.txt`.
  - `netActed` breaks on `signals-mill-wait.txt`: a grant through points the unmanaged hopper shuttle holds.
- **Unit tests:** the 7 giving-way harness cases and 6 sections-QA worlds break `midTurn`; 2 put-down QA worlds break
  `oneOwner`.
- **What it all shows:** every known break is a deadlock-breaking turn, a green that lies, or two trains sharing points.
  Those are the three things the reservation core rules out by construction.

**Step 2, the shadow** (`npm run shadow:report`, 40 seeds × 600 s each part, and the 7 bug maps; 127 runs in 1.2 min on
4 cores):

| | fuzz | with signals | rings | bug maps |
|---|---|---|---|---|
| held-free (held, the core would let it go) | 14 (3 runs) | 16 (5) | 0 | 23 (4 of 7) |
| green-unbooked (shows clear, the core couldn't book past) | 0 | 67 (6) | 0 | 15 (3) |
| red-booked (shows red, the core would book past) | 0 | 1 | 0 | 23 (3) |
| held-on-points (held with points under it) | 0 | 4 (2) | 0 | 42 (5) |
| shared-points (two trains on one set of points) | 0 | 0 | 5 (5) | 8 (2) |
| ran-unbooked (ran into a stretch with no way on) | 0 | 0 | 0 | 8 (2) |
| follow-close (granularity: following a piece or less behind) | 203 | 171 | 16564 | 214 |
| shared-piece (granularity: onto a plain piece another is on) | 0 | 0 | 303 | 80 |

- **What holds a held-free train today:** sections' slot waits (fuzz: 14 of 14; with signals: 15 of 16). On the maps,
  `line-wait-for` 13, a red signal 8 and `line-wait` 2. Today's holds are too big, and the core is looser; that's #29's
  class.
- **held-on-points by what holds the train:**
  - On the maps: "held-up", with nothing on its card, 20 times (all on #29's map); a red signal it stands at 11 times; a
    line wait 8 times.
  - In #31 and #32, engines 34 and 44 are held at signals with points under them from 1.9 s. That's the user's "too
    particular about where trains are positioned", in numbers. §3.12a's forgiving placement is the fix.
- **#31 and #32:**
  - The shadow would let engine 52 go at once (4 pieces on), and on #32 engine 44 too (11 pieces on, past the red
    signal the player added). So the core might break that ring.
  - A snapshot can't prove it: that needs step 4's signals on the table, or step 5.
- **Rings are mostly granularity:** close following, a piece or less behind a moving train. The core frees track a
  piece at a time, so it would keep followers a piece further back. That's a small throughput cost to measure in step
  6 (`balance:sweep`), not a fault.
- **The shadow's own cost:**
  - 10 µs a booking on the fuzz layouts, and 22 µs on the bug maps (the game's own maps, with real stops).
  - That's 1.5 µs and 6.3 µs a sim tick, with every train booking 10 times a second.
  - The core, asking only as §3.4 says (near its booking's end, or woken), would book far less often than that.
  - The shadow is test-only. Nothing in the game imports it, so it costs a production build nothing.
- **It holds nothing.** Trajectory hashes are identical to the branch point (`7b59224`) over the harness scenarios,
  the fuzz, the signal fuzz, sections QA and the town-ring fuzz: 476 sims, 175813 simulated seconds. The #29 and #31
  maps' 600 s replays match too (`scripts/trajectory`).
- **Not done:** keeping train ids across a turn round (step 0's table). It would change the trajectory hashes, so it
  moves to step 3. The shadow keys trains by their first engine's car id, which survives a turn.

### 4.2 Steps 2b and 3 (2026-11-07)

**What changed for trains (step 3):**
- Every train holds the pieces and paths its cars cover, buffer face to buffer face (`routing/bookings.ts`, filled by
  `sim/occupancy.ts`'s `UnderCache`; §6 F1, F8). The router reads it: a routed or hand-run train asking for points,
  or coming to a crossing or trailing points, that another train's car is over on a road that fouls its own is
  refused and waits short of them (the points-wait card). Before, it was let on and the sim's crossing guard stopped it
  there, on the points (the `netActed` breaks).
- A lock on points is let go once the last car's body is off them, not its last axle (F8).
- A path signal shows what the *nearest* train coming to it sees (F2, a first part of step 4). Before, whichever train
  looked first that tick: a farther train's red showed in front of a nearer one that held its way past, and it ran it.
- Nothing else: no train turns, slots and sections are as they were.

**Step 2b, the shadow:** booked by (piece, path) with an overlaps table (F3), a waiting point isn't free when the piece
past it is another train's (F4), trains hold what their cars' ends cover (F8). The evidence test is
`src/routing/shadow-units.test.ts`: on double track 1675 of 6000 bookings were refused by the other train; now none.
The `heldFree` invariant (F6) runs the shadow beside the checks (opt-in: the fuzz and the bug maps).

**Not done here, and why:**
- **Stable train ids across a turn: done (2026-11-08, the user: "Stable ids seem like something that is very good to
  have").** `Sim.turnAround` keeps the id. State kept per run (automatic servicing's visit, the school run's pass,
  kit-stop visits, sections' clear-ahead hold, stalls' stand, points thrown and not taken, the sim's own per-stand
  marks, the invariants' last front) is cleared by its owner on `Sim.onTurnedRound`, as a new id used to clear it. The
  first try without that notice lost two goals in the play-through; with it every goal is met, and the full long fuzz
  is the same seed for seed. `trainKey` stays for coupling and splitting.
- **The router's locks as table holds.** The locks keep their own store (state, entry, holders) and the table holds
  what's under trains; the locks move into it with step 5, when sections grant by booking.
- **Signals showing the booking** (step 4), **the 1 s retry** and **saving bookings** (step 5, F6/F7): held trains
  already re-ask a few times a second today (the router every 8 ticks, sections every 12), so a retry matters only
  once asks are event-driven.

**Numbers** (the merged base, steps 0-2 and 1, against step 3; same machine):

| | before | after |
|---|---|---|
| `fuzz:long -- --seeds 40 --seconds 600` | 0 old invariants broken; 5 seeds stalled (7, 19, 34, 37, 39: a train too many); greenHeld on 37 (known) | the same 5 stalled, the same greenHeld; heldFree (new) on 22, 34, 37 |
| bug maps (7, 300-600 s) | known: netActed ×2 (mill, #32), oneOwner (route-stuck) | netActed gone from both; heldFree (new) known on 4 |
| sections QA known breaks | 2 | 1 (a spare put right behind a train in a loop road no longer runs onto its points) |
| full `fuzz:long` (200 seeds × 1800 s) | old invariants held; 53 seeds stalled (said stuck: a train too many, or head on now nothing turns); greenHeld on 7 | the same 53 stalled, seed for seed and cause for cause; the same 7 greenHeld; midTurn on none; heldFree (new) on 18 plain and 19 with signals |
| greenHeld long-fuzz list | 11 seeds | 7 (14, 30, 76 and 160 don't break on the merged base) |
| shadow:report maps: shared-points | 9 (1 run) | 13 (1 run) (step 2b's car ends count more; 15 in 2 runs with 2b alone) |
| shadow:report rings: follow-close | 16564 | 5480 (2b: a follower's nose and a leader's tail on one plain piece is shared-piece now, 303 → 1716) |
| shadow:report signals: green-unbooked | 66 | 155 (2b: bookings never join, so more greens are seen with no booking behind them: step 4's class) |
| router, busiest bug map (signal-added-still-stuck, 5 trains) | 6.6 µs a tick | 10.1 µs a tick |
| sim + economy, same map | 193 µs a tick | 205 µs a tick (the trains move differently too; a profile puts the new code at about 1%) |

A profile of that map says where a tick goes: sections' `loopsOn` and `line` are 22% of it, before and after. That is
the next thing to make cheaper, and step 5 deletes most of it.

### 4.3 Book to the next signal (2026-11-09)

**The user:** "it's like the trains claim as far as they can to their next destination, but they should just claim to
the next signal." Then: "don't do the safe version, do the full version".

**What was wrong.** Sections' signal waiting points were one-way, sized for the network's longest train, and of a pair
at one joint (as the tray places them) only the first placed could be one. On the user's maps most signals were passed:
#31/#32's 44 marks made 13 waiting points, the user's 2026-11-09 map's 54 made 13. A move ran on to the next loop,
line end or far waiting point.

**What changed (`economy/sections.ts`, `signalSlots`):**
- Each stretch of plain track between signal joints (or a signal and points) is a waiting point for every mark whose
  approach it is (`Slot.ways`): a pair makes it one both ways. Its whole length is kept; a train that doesn't fit,
  clear of points, runs through it. Shorter than an engine alone: none.
- Waiting points may be next to each other: a move out of one straight into the next has no section.
- `convoy` asks of a loop what it asked of a line end: no train between the signal and the loop coming the other way.
  Without it the simplest signalled line (one pair mid-line, two trains starting toward each other) stood nose to nose
  from the start. Between two loops opposing trains can never pass, so it costs no running. Not the "safe version" the
  user turned down: followers going the same way get in behind block by block.
- With no signals, nothing changes.

**Numbers (against main at `b50d28c`):**

| | main | branch |
|---|---|---|
| user's 2026-11-09 map, 600 s: stops | 81 | 148 |
| #31 / signal-green-held, 600 s: stops (longest stand) | 58 (600 s, four trains stuck) | 99 (42 s) |
| #32 / signal-added-still-stuck | 100 (41 s) | 91 (72 s) |
| signals-mill-wait | 110 (20 s) | 104 (31 s) |
| other bug maps | | the same |
| `pairedFollowers`: both in the stretch / arrivals | 76 s / 35 + 34 | 280 s / 39 + 39 |
| `pairOpposed` (one pair, trains toward each other) | 20 + 20 | 21 + 21 |
| full `fuzz:long` | 53 stalled | the same 53, cause for cause; heldFree with signals 74 off, 165 on |

`bench:tick`: a probe past a signal that reaches no slot walks its whole search; asked far more often now, it cost
about +25% on #32 until kept for 2 s (`probedNone`). After: within the bench's noise (signal maps −15% to +14%,
maps with no signals ±30%).

### 4.4 Step 4: signals show the table (plan, 2026-12-09)

Written before the code. Main at `c84d26d` (since 2026-11-09: one-way signals as a planning cost `0087959`/`331f402`;
the sim-tick caches `c8a1107`/`6ed641f`/`2ada819` with `SECTIONS_MEMO`; aspects re-posing only their signals `776d04f`;
none of it changes what a signal shows). Steps 5 and 6 aren't built, so at this step a train's **booking past a
signal** is three things, all read, none new:

1. **Its leave to go on.** Sections' granted move runs past the joint, or the joint is inside the slot it stands in
   (a signal inside a loop road or a line end it's in). With the dispatcher on, its hold, as now. A train neither
   manages (hand-run, lineless) needs none: that's step 6.
2. **Its way past the joint is free,** up to the first place it may wait: the next signal that is a waiting point for
   it, or the clear point past points (as the router asks). Free: no other train's car on it, and points on it with a
   choice locked for it by the router.
3. **Not held by hand.**

**What changes:**
- One answer for a train at a signal (`Sim.bookedPast`), for plain and path signals alike. It replaces `pathFor`, the
  plain block's aspect for a train, and the gate. A signal shows the answer for the nearest train coming to it; with
  none coming, green while the track up to the next signal is free and it isn't held (as now).
- Sections give (1) as an owner: `Sim.signalOwner.clearFor` says false (no move past) or nothing. `Sections.gateAt`,
  `refreshGate`, `gateMark`, `Sim.signalGate` and its version go. The dispatcher's gate folds into its owner the same
  way (its `gateAt`/`refreshGate` go too).
- **A signal is a waiting point for a train** if the plain track behind its joint, back to points, fits the train
  (length + `ROAD_MARGIN`: sections' `plainBehind` test, so both agree). One that doesn't is passed: the train's booking
  runs through it to the next waiting point, it shows green for the train once that's free, and its card says why
  ("too close to the points for a train to wait"). That fixes B5 and #31 by rule, so `loop-signal.ts` (its stuck kind,
  card, tip and tint) goes.
- **F2:** "at the signal" is "standing with its front axle short of the joint". `STAND_SLOP` and `MARK_STAND` go; the sim
  and sections share one stand distance (`STAND_SHORT`, now the sim's). `greenHeld` drops `GREEN_NEAR` the same way.
- `SHOWN_RED` (`Sim.shownRed`, red painted over a green for a held train) goes: the aspect is red for it.
- `blockOne` doesn't count a train against its own tail (a lone signal on a ring: the block is the whole ring).

**In each mode** (the dispatcher spec, `2026-11-18-dispatcher.md` §13–15):
- *Dispatcher off (new games' default: sections and the router).* Leave past a signal is sections' (`Sections.mayPass`:
  the train's move runs past the joint, or the joint is inside the slot it stands in). The owner says false or nothing,
  never true, so the way past is always checked as well (sections' grants aren't exclusive: followers share a section
  block by block).
- *Dispatcher on (☰ "Train dispatcher (beta)").* Its signal reading of its holds stays as it was, but goes through the
  same owner. The gate's hold-ends (`gateAt`, renamed `holdEndAt`) answer false for the train whose hold ends at that
  signal. `clearFor` (`OWNER`) answers true past a hold, so the dispatcher vouches for the way. A train handed to
  sections (`ASIDE_GATE`) gets sections' `mayPass`. Trains it doesn't hold get its null and the way check, as before.
  `aspect` gives the rest aspect as before.
- Either way the sim has one answer per train (`bookedPast`); only the owner differs. Every gate below runs both ways:
  routing cases with `ROUTING_DISPATCHER` off and on (`known.ts`, `known-on.ts` may only shrink), fuzz on and off, and
  jams 24 maps × 3 seeds on and off, against main.

**What players will see:**
- A train waiting for its turn on its line stands at a red signal, always (before: painted red over a green the sim
  kept, and not for every kind of wait).
- Plain signals answer per train, as path signals already do. At rest nothing changes: green while the line ahead is
  clear.
- A signal laid where a train can't wait clear of points (inside a passing loop's road, just past points) no longer
  stops a train there with its tail over the points. The train runs on to the next place it can wait, so a train
  following it waits at the last good signal instead. Its card says the signal is too close to the points.

**Risk.** `HELD_RED` (§15.2 of the dispatcher spec) made the sim's aspect red for any held train and cost own-12 57 → 10
stops. There the router's own holds fed a red that stopped the router locking, a ring. Here only sections' and the
dispatcher's leave makes red; the router's locks stay part of the way, as now. Per-train walks for plain signals cost a
walk per train coming per change: `bench:tick` on the signal maps.

**Gate** (§4 and the task): `npm test` (harness fuzz, signal fuzz with `greenOnTrain`/`redForNothing`/`greenHeld`,
town-ring fuzz, bug maps, `signals-mill`); `fuzz:long` 40 × 600 s and the full 200 × 1800 s against main (known lists
may only shrink; every changed seed explained); jams against main on one machine; `shadow:report`; `balance:sweep`;
`e2e:affected --run` (e2e:signals, the touch routing groups, click:routes); a green CI e2e run.

**As built (2026-12-09).** Three changes from the plan:
- **The router's hold is shown, not acted on.** A train standing at a signal while the router holds it short of points
  beyond reads red there (no `greenHeld`), but the red is display only (`redFor`), not part of `bookedPast`. Made part
  of the answer it cost −209 stops in the jams with the dispatcher off (rowan's pairs held each other on sections'
  waits); shown only, −66 (−0.9%). With the points-exit rule below, −13 (−0.2%).
- **The clear point past points ends a booking** unless the booking has passed a signal the train can't wait at, or
  comes to one on the plain track past it: then it goes on to the next place it can wait. Going on past every clear
  point made path signals' blocks whole ones (routing case `ring1 3×one same sig:loopEnds` waited at red).
- **A signal on points' exit counts the plain track from its joint** to the clear point, when its block has points in
  it (a passing loop's entry): its train has crossed those points once past it. Counted only from the next points, the
  booking ran on over a loop road the train fits on into the line end beyond (fuzz seed 85 with signals). A plain
  block's signal (no points in its block) books its whole block wherever it stands (`blockOne`).
- Found by the jams: a train took goods back on the visit it left them (a warehouse's buffer). It no longer does.

### 4.5 Step 5: sections grant by booking (plan, 2026-12-10)

Written before the code. Main at `74ecc01` (step 4).

**What it builds:**
- **One table for both.** The router's booking table (step 3: what's under each train, end to end) moves to a shared
  `TrackBookings` that the router and sections both use. Sections write a granted move into it as the train's `ahead`
  holds.
- **A grant is a booking.** `grant` takes the move's pieces and paths in the table, from the first piece past its slot to
  the end of the slot it's going to, all or none. A piece another train holds on a road that fouls refuses the move, and
  that train is named. The one exception is today's deliberate sharing: a train sections let follow another going the
  same way (a one-way circuit, a hand-run train, a line-mate turning behind one at a line end, Q9). Its booking takes
  the pieces up to the train ahead, and the rest as that train gives them back, so it follows as it does now.
- **`sectionUser` reads owners.** A section is in a train's way when another train holds a piece of it, on its way where
  that way is known. Today it's any move through the section or any axle in it. Moves then hold only their own road
  through a section, not all of it (a junction inside a section can serve two moves that don't foul).
- **Release follows the tail (F8).** An `ahead` hold goes as the train's last car leaves the piece. It also goes when the
  move is given up: the train turns, comes off its way, its lever goes off (F11: a parked train holds no far track) or it
  leaves the track.
- **`cutMoves` goes.** A booking is never taken back, and a route change never shortens one (F11).

**From §6.3, and what waits:**
- F1's "safety by holding what's under the train" is in already: step 3's under holds.
- F6's 1 s retry: sections still ask every `CHECK_TICKS` (0.1 s), so no wake can be lost yet. It comes with event-driven
  asks.
- F7: a save round-trip test mid-stretch (two trains on one single line, saved while the first is in it). If sections'
  `recover` already gives the line back to the train in it, the booking needs no save format. If not, the booking is
  saved.
- Waits for steps 6–8: F1's fit by half a car and the long-train card, F5's one entry point, F9's rule 3, and F10's
  booked-track penalty (one case of it is below).

**What players will notice:**
- Two trains whose ways through one stretch of plain track and points don't meet go at once. Before, the first one's move
  held the whole stretch, junctions and all, until it was through.
- A train waiting behind another for the same track gets it piece by piece as the other's tail clears, not when the
  other has reached its next loop. Closer following on single track needs step 6's waiting points: a booking still has to
  reach a loop, a line end or a signal.
- No train stops short because its grant was taken back mid-way.
- Throughput is judged by the jams (24 maps × 3 seeds, both modes) and `balance:sweep`.

**The fuzz's FREE seeds, looked at before the code.** At each seed's first `heldFree`, 21 seed-variants were traced:
- In 12 of them the shadow's booking is one the spec rules out. Rule 3 is *learned* from the way trains have run (F9:
  never). It books a train onto single track that a train coming the other way needs (34, 68, 69, 74, 127, 183; with
  signals 34, 68, 69, 77, 127, 171).
- In 5 the shadow fills a loop's last road, or a signal's waiting point, while the one train that must come the other way
  is still at the line end past it. That's a deadlock sections' policy is there to avoid (104, 113; with signals 89,
  113, 152).
- In 2 it's a convoy hold, listed as FREE by mistake (126 and 136 with signals: the same hold as plain 126).
- In 2 the shadow is right: a train waits for a line end that's taken when the other line end at the same points is free
  for it to turn in (22, plain and with signals).

So the step makes two changes besides the table:
1. The shadow models the core as built. No learned rule 3 until step 6 declares it. A train sections hold by policy (the
   room rule as now, a loop's last road, a convoy, the swap planner, single-line working past a signal) is the core's
   own hold, not a lost wake. `heldFree` then flags only bookings refused though the way is free.
2. Sections send a train for its turn to another line end at the same points when the planned one is taken (the loop
   roads' free-road rule, for line ends). Each seed's change is explained in the report.

**Gates (both modes, against main):** `npm test`, typecheck and lint; routing cases; fz40 and the full fuzz (known lists
only shrink); jams 24 × 3 (`oneOwner` everywhere, no new `blockOne` or `greenHeld`); `shadow:report`; `balance:sweep`;
`bench:tick`; `e2e:affected --run`; a green CI e2e run. The sim-tick caches (`SECTIONS_MEMO`) stay held to the fresh
answer by `sections-memo.test.ts`.

**As built (2026-12-10).** Changes from the plan:
- **`cutMoves` is narrowed, not gone.** A train standing on a granted move's way still makes it give the move up and
  ask again: a stopped train it was let follow, one with no room, one put down there. Without that, the town-ring fuzz
  with depots and the `branch 2×own` routing cases jammed: a followed train stood waiting for what its follower had
  booked past it. Its guessed zones for trains not on the line went.
- **`sectionUser` counts axles, plus what's booked ahead.** Counted by cars, a nose overhanging the first piece past a
  slot took the section (Fern's map).
- **The table is kept up every tick while anything is booked,** and gives back in order (a piece once the train has
  been over it and is off it, after every piece before it). Worked out only when asked, a booking was never given back
  past a piece no one looked at while the train was on it. Given back by "before the first piece it's over", a move
  round a balloon back to its own slot lost its way.
- **The router takes a fresh look after the trains move.** Sections look during the sim's tick, before they move.
- **No other line end in a dead-end tree.** Seed 22's free line end sits in one dead-end region with the taken one
  (§3.9), so the plan's second change never fired and was taken out. It's a decision for the user (the report).
- **The FREE seeds** came off with the shadow modelling the core as built (as planned), and so did CONVOY's and SWAP's.
- **`wrongRoad` knows `mouthWay`'s road** out of a dead end: found by the jams (rowan-1 seed 2).
- **F7 needs no save format:** the save test passes, since sections' `recover` gives a stretch back to the train in it.

### 4.6 Step 6: one-way stretches, dead-end trees, clear of the points (plan, 2026-12-10)

Written before the code. Main at `8f2cba9` (step 5). What step 5 left for it: F1 and F5 with the one-way waiting
points, rule 3 declared (the shadow learns nothing since step 5), closer following on single track. Decided by the
coordinator (the user having left it to them): one train per line end in a dead end that branches (§3.9, fuzz seed 22).
Firm rules: no turn but at the end of a line; never planned against a one-way signal when there's another way.

**What it builds:**
1. **Rule 3, declared (F9).** A piece is one-way when every train working its network runs it one way only: a routed
   train by its route (the plan's way to each stop in turn, a lap, turning only at line ends), a hand-run train by the
   points as they lie. Worked out from routes, points and track, never from where trains have run; kept by those, so a
   route edit, a lever or a points tap changes it at once. Today's test is the whole network's (`oneWayRound`: every
   train goes round a circuit). The new one is per move.
2. **Following on one-way track.** A move whose whole way lies on one-way pieces, and doesn't end at a line end (trains
   turn there), may follow a train going the same way: its booking takes the track up to that train's tail and the rest
   as it gives it back (step 5's `sharesWith`). Every joint on it is in effect a waiting point (§3.3 rule 3). So a train
   no longer waits at a loop or a signal until the one ahead has reached the next one. On two-way track nothing changes:
   slots only.
3. **Dead-end trees (§3.9 changed).** A dead end that branches past its mouth into several line ends takes one train per
   line end, not one for the whole tree. A train going in books the stem and its own line end; one coming out books the
   stem back to the mouth; the table keeps them apart on the stem, and the stem goes back behind each tail. A train going
   in only to turn takes a free line end at the same points when its planned one is taken (as a loop's free road is
   taken), never against a one-way signal.
4. **Clear of the points (F5).** A train standing with points or a crossing under it whose move is refused books just
   far enough on to clear them, if that track is free and nobody's booked it: never past a red or held signal, never
   onto a slot another train holds, never turning. It then stands clear and the points are free for everyone else; its
   card still says what it waits for. The same for a train put down, loaded or coupled there (one entry point: where it
   stands, then its booking on).
5. **The long train (F1).** A train held with its tail over points (it doesn't fit where it stands, and there's no
   clear place) keeps those points, as it does today, and its card says so ("Long train: its tail is over the points")
   with the fix (a longer loop or siding, or a shorter train).
6. **The shadow** books rule 3 as declared (the same function), so `heldFree` judges followers the way the core lets
   them run.

**What players will notice:**
- On a one-way circuit, a one-way loop road and any stretch all routes run the same way, trains follow each other close,
  instead of one waiting at the loop or signal until the one ahead is through to the next.
- In a branching siding (two line ends past one set of points), a train turns or calls in the free line end while
  another stands in the other, instead of waiting at the loop.
- A train left standing on points steps forward off them when it can, so the train it blocked gets by.
- Two-way single track works as before: passing at loops, waiting at line ends and signals.

**Kept for later steps, and why:** deleting `foreign`, `zoneOf`, `clearCap` and `capWith` needs every hand-run train
booking its own way to the next waiting point; hand-run trains are kept apart today by the sim's following and the
router's hand rule, and a ring of two hand-run trains with one loop would hold each other at the loop under slot-only
booking (F9 takes their rule 3 off). Done here only if the gates allow; else step 7 with the one cap. F6's 1 s retry
waits for event-driven asks (sections still ask every 0.1 s).

**Gates (both modes, against main):** `npm test`, typecheck, lint; routing cases; fz40 and the full fuzz (known lists
only shrink; every changed seed explained); jams 24 × 3 (`oneOwner` everywhere; no new `blockOne`, `greenHeld` or
`lockRun`); `shadow:report`; `balance:sweep`; `bench:tick` (no dearer); `e2e:affected --run`; a green CI e2e run.
`SECTIONS_MEMO` caches stay held to the fresh answer (`sections-memo.test.ts`), and any new cache joins them.

**Decided during the step (2026-12-10, the coordinator):** §6 F9 changed. A hand-run train's way is declared by the
points as they lie (state, not history), so rule 3 holds where every train, routed by its route and hand-run by the
points, runs a piece one way; a lever reversal or a points tap is worked out again the same tick. F9 as written (any
hand-run train takes rule 3 off its network) would have held two hand-run trains on a ring with one loop at the loop for
each other. Proved by `ringTwoHandRun`, `ringRoutedAmongHandRun` and `ringLeverReversed` (`step6.test.ts`, both modes).

**As built (2026-12-10).** Changes from the plan:
- **Rule 3's following is off by default** (`RULE3=1` turns it on; the coordinator's call). Built as planned (each
  train's cover from its route, or the points as they lie; a move all one-way may follow a train going its way), it
  cost the jams (24 maps × 3 seeds, dispatcher off, `7aa94b4`): 7729 stops and 376.0 jams with it, against main's 7829
  and 371.3, and 7835 and 367.0 without it (rowan-2 −75, jams 18 → 27; user-2026-11-21 −20; dandelion −18). Traced on
  rowan-2 seed 2, no follow was wrong: the traffic runs differently after one early follow and sticks in an ordinary
  sections ring. To be tried again after step 7's one cap. Off, the shadow books no rule 3, as in step 5.
- **Following on two-way single track** (behind a train going on past the way) was tried and taken out: a loop holds
  two trains only to pass, so the one behind still waited for the next loop, and on rowan-1 it let a train into a
  signal's block with one in it (`blockOne`). Two-way single track stays slot to slot (§3.3).
- **A cover must come to every aim going on.** A route that turns at a stop on through track (`turnAtLineEnds`) has no
  cover (rule 3 off there): the walk doesn't follow that turn.
- **Room for every train of a line that runs only one-way track** (`ROOM3`, with rule 3): no change on any map (own-11's
  Branch train runs part of its ring the other way).
- **Stepping aside** into a refuge in a branching dead end still needs the whole dead end free (the boxed-in loop line:
  else the train stepped aside where the one in the other line end would have come out anyway).
- **F5** is in for a train held in a section with no points ahead to stand short of (`clearPointsCap`): held elsewhere,
  sections already stand a train short of the next points, so it moves off those behind. One entry point for put down,
  load and coupled, and F1's long-train card, are left for later.
- **The dispatcher** keeps its own dead-end rule (`deadEndBy`, by single-line segments); with it on, sections' dead-end
  change applies to the trains it doesn't hold.

### 4.7 Step 7: one cap, one table of holds (2026-12-11)

Written with the code (main `3a21d0d`: step 6, C1 `Traffic`, C2 `TrainIntent`). Firm rules kept: no turn but at the end
of a line; never planned against a one-way signal when there's another way.

**What it builds:**
1. **One cap (§3.5).** Every hold now says where it ends, as a reach: how far (mm) ahead of the train's nose. Sections
   (its slot's end; the points it waits short of; the end of its booking on a move it's granted; its own holds: facing,
   the convoy's mark, a swap, aside), the dispatcher (its hold's end), the router (`OVERLAP` short of the points it waits
   for) and a red signal (its stop point) each give theirs; the sim takes the nearest and brakes to stand `STAND_SHORT`
   short of it: `reachCap(d) = sqrt(2·a·(d − STAND_SHORT))`, in one place (`sim.ts`). `Sections.cap`,
   `Router.speedCap`, `Dispatcher.cap` and `Sim.signalCap` are gone as caps (`reach`, `signalReach`). The economy's
   cranes, depots and kit stops stay a speed cap of their own (`extraCap`), as the lifts and bridges do: they aren't
   holds.
2. **A granted move runs to its booking's end.** Before, a train with its move granted ran with no cap at all until its
   front came into the slot it was going to. Now its reach is the end of what it has booked (`bookedReach`: each booked
   piece's distance to the booking's end, worked out once a booking). Booked to the end of the track (a line end's
   buffer), it isn't a hold's end: the train runs up to the buffer and turns there, as before.
3. **`crossCap` for holders.** A piece a train has booked ahead (sections' booking table) is its own: it doesn't stand
   short of it for another train's claim, only for a train on it by a path that meets its own (the net). Facing points
   another train has just left still hold it a moment, booked or not: the player's chance to throw them between the two
   (the user, 2026-11-05). A train the dispatcher holds books nothing in the table, so it keeps `crossCap` whole.
4. **One table of holds (`routing/holds.ts`).** Sections' waits (`block`), the router's waits short of points (`points`)
   and the dispatcher's holds (`dispatched`, its `holdsBy`) are rows of one table, one per sim; each holder keeps no copy
   of its own. `TrainIntent` (C2) reads its `held`, `noWay`, `points` and `block` from it. Step 8 replaces `waitedOn`.
5. **`CLAIM_TICKS` is gone.** A dead end found free on a train's way in stays its claim until it asks again (or comes onto
   another piece, or stops being sections'), not for 3 s: granted, its booking keeps it; refused, its next ask claims it
   again.

**As built** (numbers in `docs/agents/reports/2026-12-11-routing-step-7.md`):
- **Not deleted: `foreign`, `zoneOf`, `clearCap` (now `clearReach`).** They keep a line's trains clear of trains that
  book nothing (trains on no line off its network, another line's train that isn't its peer, parked trains). Deleting
  them needs those trains to book their own way to a waiting point (§3.10). Left for step 8 or 9.
- **`capWith` is deleted:** with it off, the jams are identical with the dispatcher off, and fz40 never bound it.
- **Rule 3's following stays off.** Retried after the one cap (`RULE3=1`), it loses as in step 6: 7730 stops and 378.0
  jams against 7837 and 369.0 with the dispatcher off (rowan-2 −75); identical with it on.
- **`crossCap` for holders keeps two limits,** each found by a test: facing points another train has just left still
  hold a holder (`oneOwner` on `route-stuck.txt` otherwise), and a train the dispatcher holds keeps `crossCap` whole
  (it books nothing in the table: fuzz seed 17, dispatcher on).

### 4.8 Step 8: one answer to who a train waits on (2026-12-11)

Written with the code (main `9b611f9`: step 7). Firm rules kept: no turn but at the end of a line; never planned against
a one-way signal when there's another way.

**What it builds:**
1. **One answer (§3.11's detection).** Who a train waits on comes from the hold table (`HoldTable.waitOn`,
   `routing/holds.ts`), served as `TrainIntent.waitsOn`. Stall detection follows its chains of that and nothing else.
   For each of its engines it reads, in order:
   - sections' wait naming a train (not for a train the dispatcher holds);
   - then the dispatcher's hold or, with none, the router's wait short of points;
   - else the sim's net (`heldBy`), or, for a train on no line, the line's train it stands short of.

   The four-source merge (`waitedOn` in `intent.ts`, step 7's stand-in) is gone, and so are `StallsHost.behind` and
   `Sections.clearWait`. What `clearWait` read, sections' own `clearBy`, is the table's `clear` row now. The order is the
   one stall detection always took, so no train runs differently and no stall is said differently.
2. **The cards keep their own order of the fields** (`held`, `points`, `block`). They say what kind of wait it is, not
   only who: the dispatcher's hold first, then the points, then sections'. Where those disagree with `waitsOn`, a stuck
   card still names the stall's `by`, which is `waitsOn`'s.

**As built** (numbers in `docs/agents/reports/2026-12-11-routing-step-8.md`):
- **Not deleted: the give-way (`Stalls.giveWay`, `Router.giveWayRoad`), `thrownTaken`, `boxed.ts`.** Each is needed
  until trains on no line book their own way (§3.10):
  - With giving way and the out-of-dead-end throws off, 17 tests fail. Among them are the user's 2026-11-05 sawmill
    map (Willow and Clover jam on the points), `boxedOnLoopLine`, `boxedPastLoop`, the town-ring's all-hand-run seeds
    6 and 12 and its seed 11 with a loop, and three dispatcher-on routing cases (`line1 3×mix opposed` and two like
    it). The 24 reference maps don't notice (dispatcher off, 3 seeds: 7836.7 stops, 369.0 jams either way): the
    give-way is for hand-run trains, which they barely have.
  - `thrownTaken` also puts back the points `outOfDeadEnd` throws.
  - Without `boxedConvoy`'s excuse, fuzz seeds 74 and 79 (1800 s) fail "a route never makes it worse": the user's
    decision (4) still makes those stalls.
- **Not built: §3.10, and with it deleting `foreign`, `zoneOf` and `clearReach`.** That's the same work the give-way
  waits for, and the biggest behaviour change in the plan, so it goes to step 9 with them. One fact for it:
  `clearReach`'s row never named a train in 300 s on any harness scenario or any of the 24 reference maps.
- **Not built: F10's choice penalty (§6.3).** `planWay` is cached per layout and is the one choice for sections, the
  router and the drawn line. A penalty for booked and occupied track makes it live (per tick, uncached: §3.13's CPU
  budget) and changes every plan, so it needs its own A/B, as rule 3 had. Town-ring `AGAINST` (seed 9, with a loop)
  stays on `KNOWN_LOOP` till then.

### 4.9 Step 9: every train books, the give-way goes (2026-12-11)

Written with the code (main `5caa58b`: step 8). Firm rules kept: no turn but at the end of a line; never planned against
a one-way signal when there's another way. This is the behaviour part of the step table's row 9 (and what rows 6 and 8
left for it); the pure split of `sections.ts` into modules is a branch of its own after it.

**What it builds:**
1. **§3.10, trains that booked nothing book their own way** (`Sections.ownWay`). A train sections book nothing for (on
   no line off a line's network; a line sections don't manage, a non-peer) books its way just ahead, the points as they
   lie, from its front to its stopping distance and a little more, in the table the line's trains book in, up to the
   first piece another train holds. A line's train sees it there as a hold: its grant is refused, and its waits name
   it. A train on no line stands where its booking ends, short of the train that holds the next piece (on points or a
   crossing, short of the whole piece: §3.8), which is what `clearReach` did by a walk of its own; a line's train
   sections don't manage is booked but runs as before. A hand-run train on a line's network was already booked by
   sections, slot to slot (`LineInfo.loose`): that is its way to the next waiting point.
2. **Line trains read other trains from the table** (`otherOn`, `othersOf`): under their cars where they stand, and
   their own way ahead where they run. Gone: `LineInfo.foreign` (a list kept a line a tick), and the zone (`zoneOf`,
   `zoneFor`, `zoneMarks`: a guess at the slots and sections a running train not on the line might go to next, any way
   at the points). The room rule still counts the trains standing on a line's loops that aren't its own, from the
   trains where they stand.
3. **The free road taken at booking, not after a jam (§3.3, §3.11).** A hand-run train coming to facing points takes
   the way they lie, unless a train stands or comes on that road facing it and another road is free for it, clear of
   the points, not against a one-way signal: then the points are thrown and locked for it at once (`Router.freeRoad`;
   the dead end's mouth as `mouthWay` had it). The lock is its hold: let go behind it, or after `THROWN_TAKE_TICKS` if
   it stands short of them, and the points go back to the player's way. Sections may book a hand-run train onto a
   loop's other road where the router can throw the facing points for it (`SectionsHost.mayThrow`, `Move.thrown`); the
   router sets and locks them as it comes (its booked way, `walkHand`). With the dispatcher on, a road onto a routed
   train's grant is the taken one (the dispatcher's `HAND_AHEAD`, folded in); the facing rule stays off there, since the
   dispatcher plans round hand-run trains going as the points lie.
4. **Deleted:** `Stalls.giveWay` (and `YIELD_S`, `YIELD_RETRY_S`, `gaveWay`, `StallsHost.otherRoad`, `routed`,
   `goal`), `Router.giveWayRoad`, `GIVE_WAY_LOOK`, `thrownAt` and `thrownTaken`, the dispatcher's `HAND_AHEAD` and
   `giveWayAhead`, `clearReach` and `clearHeld`, `zoneOf` and the zone, `LineInfo.foreign`.

**As built** (numbers in `docs/agents/reports/2026-12-11-routing-step-9.md`):
- **Every test the give-way held passes without it,** on what the player sees: the user's 2026-11-05 sawmill map
  (Willow takes the mill spur, Clover makes 6 stops in 3 min, never stuck), `boxedOnLoopLine` and `boxedPastLoop` (7 and
  6 routed stops, nobody stuck), the town ring's hand-run seeds, `crossing-merge`, stall seed 161, and the dispatcher-on
  routing cases. Town ring seed 6 (stuck with the route) came off its known list.
- **Stays: `boxed.ts`.** Fuzz seeds 74 and 79 at 1800 s still need its excuse: all hand-run 169 stops, routed 1 stop,
  each one boxed-in convoy (the user's decision (4): a true deadlock the route makes, no free road out).
- **Stays: `LineInfo.loose`** (a hand-run train on a line's track books slot to slot: §3.10's way to the next waiting
  point) and the room rule's count of other trains standing on a line's loops (the room rule, not a hold).
- **§3.10 as built books a train's stopping look, not to the next waiting point,** off a line's network: there it meets
  a line's train only by coming onto its track, where sections book it slot to slot.
- **With the dispatcher on, the free road's facing rule applies only when the facing train waits on the hand-run one,**
  and sections book a hand-run train onto a loop's other road only clear of routed trains' track: the dispatcher plans
  round hand-run trains going as the points lie, and the wye 2×mix cases and fuzz seed 18 broke otherwise.
- **The gates:** with the dispatcher off, everything is as main but own-12-big in the jams (−5 stops, −1.7 jams; its
  `lockRun` on 2 seeds of 3 against main's 1, the router's own walk at points 79, a path main has too) and fewer shadow
  disagreements (`shared-points` 23 → 5). With it on, jams and balance are identical; fz200 53 broke against 58, 36
  stalled against 35 (seeds 92 and 69: a loop full one way, the dispatcher sending a routed train into a loop's other
  road beside a hand-run one going the same way).

## 5. Summary for a non-programmer

- Today five different parts of the game each have their own opinion about which train may use which bit of track, and
  bugs happen where they disagree. That's why a signal can show green while its train is stuck.
- OpenTTD solves this with one rule: before a train moves, it books the track ahead up to a safe place to stop, all of
  it or none, and gives the track back as its last wagon passes.
- We'd do the same: one booking table that every train, signal and set of points reads. A signal is green only when its
  train has booked the way past it.
- Safe places to stop are passing loops, sidings, line ends and well-placed signals, so it works with no signals at
  all. A badly placed signal does nothing instead of causing a jam.
- Trains never turn round to escape a jam. If one truly can't move, it stands still and its card says why and what to
  build.
- It would be done in about nine small steps. Each one is checked by the existing stress tests and bug-map replays
  before it ships, and the first steps change nothing players see.

---

## 6. Second look (2026-11-07): what the first round missed

**The user:** "take a fresh look at our code and the open ttd code and see if we can clean things up one more time...
there could be some subtleties we missed in the first round", and "I feel like we are being too particular about
exactly where our trains are positioned". The firm rule stands: trains turn round only at the end of a line.

**How.** OpenTTD master (commit `ecb0799f`, cloned 2026-11-07) read again, this time `train_cmd.cpp` line by line
around `TryPathReserve`, `ChooseTrainTrack`, `ExtendTrainReservation`, `CheckNextTrainTile`, `TrainLocoHandler`,
`ReverseTrainDirection`, `FreeTrainTrackReservation` and `Train::Crash`, plus `pbs.cpp`, `signal.cpp`, `rail_cmd.cpp`
(what building and removing does to reservations), `station_cmd.cpp` and YAPF's `yapf_rail.cpp`, `yapf_costrail.hpp`
and `yapf_destrail.hpp`. Ideas only, no code (GPL-2, see Status). Against that: this doc, `src/routing/shadow.ts`
(step 2), main's sections, sim signals and router (including `fc14654`, `9b15353` and `b63d5b7`, which landed on main
after this branch was cut), and the give-way removal on `claude/no-turnaround-give-way` (step 1).

**Corrections to §1.** Two small ones:
- The reservation goes to the safe position *nearest* the train along the route found. YAPF walks back from the best
  node and keeps the last safe tile it sees, among nodes whose parent passed fewer than 2 signals
  (`yapf_rail.cpp` `FindSafePositionOnNode`). In practice it never covers a later path signal the train faces.
- Reserved track costs the pathfinder extra only within the first 5 signals of the search (`ReservationCost`). The
  "nearest safe tile" search for lost trains doesn't price reserved track: it leaves it out entirely (`CFollowTrackFreeRail`).

### 6.1 Findings

Each finding gives the OpenTTD behaviour, what we do, what goes wrong in Woodrail, and a recommendation. They're
ordered by how much they matter. F1 and F2 are the "too particular" ones.

**F1. Safety never depends on the train fitting. The tail keeps what it stands on.**
- **OpenTTD:**
  - Tiles under the train are always reserved: `TrainController` reserves each tile the front enters (`:3507`), and
    `ReserveTrackUnderConsist` runs after loading and after a crash.
  - They're freed only as the last vehicle leaves them (`ClearPathReservation`, `:3560`).
  - Only the moving front's tile is ever tested for safety (`IsSafeWaitingPosition`). Nothing checks that the whole
    train fits the block or the platform. A train longer than a platform stops at its far end with its tail out
    behind (`GetTrainStopLocation`).
  - A tail over points at a signal simply keeps those points reserved, and other reservations can't take them
    (`TryReserveTrack`).
- **We:**
  - "Fits" is in the *definition* of a waiting point. Slots and signal waiting points are built per train length,
    rounded to 16 mm (`topologyOf`, `ROAD_MARGIN` = 12 mm). §3.3 and §3.12a keep that.
  - So whether a train may wait, pass or stand somewhere hinges on a sum of millimetres, and on its length bucket.
  - Coupling a wagon at a stop changes the bucket, and with it every slot id the train's state refers to.
- **What goes wrong:**
  - Town-ring fuzz seeds 4, 23, 26 and 30 (`ON_WYE` in `economy/give-way.test.ts` on the step-1 branch): the routed
    train "comes to stand past where it should have stood short of the points", on the wye, and the hand-run train
    behind waits for good.
  - #31: a train held at a signal inside a loop road with its tail on the points.
  - Both happen because "where may it stand" was decided by a mm sum, and the train stood a little off it.
- **Recommendation:** split the two questions §3.12a runs together.
  1. **Safety:** a train always holds every piece under it, whatever its length and wherever it stopped. That alone
     makes any position safe: nothing else can enter what it covers.
  2. **Where a booking may end:** the waiting point is tested only at the train's *front*: a joint (a slot's exit, a
     signal's joint, a line end).
     - "Clear of points" is checked once, when the booking is made, by walking back a train's length from that joint.
     - It's a preference, not a gate: a booking that can't end clear of points may still end there when nothing else
       is free. The train then holds those points until it leaves, and its card says "Long train: its tail is over the
       points" with the fix.
     - That keeps §3.12a's pull-forward and stop-short as choices that cost nothing when they don't apply, never as
       reasons to refuse.
  3. **Fit uses a car's slack, not 12 mm.** Where fit is asked (loop roads for passing, the room rule's loop count),
     margins are about half a car (40 mm), and the topology is keyed per *network* by its longest train, as today's
     `network()` already does. That way two trains on one network never see different slot ids.

**F2. "At the signal" is a fact of the booking, not a distance.**
- **OpenTTD:**
  - A path signal is green only while a reservation runs through it.
  - It turns red when the front *enters* the signal's tile (`TrainController :3553`), a discrete event.
  - A train waits at the edge of the tile before. No code asks how many mm short of the signal the nose is.
- **We have six separate mm tolerances for one idea:**
  - sections' `STAND_SHORT` (6) and `ROAD_MARGIN` (12);
  - the sim's `MARK_STAND` (6) and `STAND_SLOP` (2, added by `b63d5b7` for #31, "a hair past its stop point");
  - the router's `OVERLAP` (30);
  - the `greenHeld` invariant's `GREEN_NEAR` (30), and the shadow's `SIGNAL_NEAR` (300).
- **What goes wrong:** #31 itself. The train stood 1 mm past the stop point, the sim read that as passing, and the
  signal showed green while sections held the train. `STAND_SLOP` papers over that one case. Any two of the six can
  disagree again.
- **Recommendation (step 4):**
  - A signal's aspect for a train is "does its booking pass this joint". "Has passed" is "its front axle crossed the
    joint", a piece-boundary event the cursor already reports.
  - Where the nose comes to rest then changes nothing. Braking aims at the booking's end; stopping a few mm early or
    late is harmless.
  - Delete `STAND_SLOP` and `MARK_STAND`, and the distance tests in `redAhead` for marks. `greenHeld` reads the booking
    instead of `GREEN_NEAR`.

**F3. The booking unit must be a path, with an overlaps table, not a whole piece.**
- **OpenTTD:** one bit per track per tile. `TryReserveRailTrack` fails on the track itself or any track it crosses on
  that tile. Parallel tracks on one tile are independent.
- **We:** §3.2 holds a piece whole, and the shadow does (`owner` keyed by piece id). §3.8 said holding a whole switch
  "serializes a little more" at big junctions. It missed the pieces with two roads that never meet: `double-straight`,
  `double-curve`, the straight roads of a `crossover`, and signal gantries.
- **Evidence:** `docs/superpowers/specs/evidence/2026-11-07-shadow-units.test.ts.txt` (it needs step 2's `shadow.ts`, so it lives as text until the redesign branch merges; copy it to `src/routing/shadow-units.test.ts` there, where it passes). Two shuttles on the two roads of a double-track line never come
  near each other, yet **1675 of 6000 bookings (28%) are refused by the other train**. The shadow also counts them as
  `shared-points` (2) and `follow-close` (13). On double track the core as written would hold an up train for a down
  train. That's throughput lost on every double-track layout, and a ring of waits is possible where two double-track
  lines cross.
- **Two different definitions of "points" disagree here too:**
  - The shadow's `overPoints` counts any piece with more than one path, so a double straight counts.
  - The sim uses geometry (`pathsApart`, `pathsMeet`).
  - sections uses `branches` and `blockEdge`; `oneOwner` uses "paths that meet"; `boxed.ts` uses `waysFrom > 1`.
- **Recommendation (step 2b, before step 3):**
  - The unit is (piece, path). One overlaps table per piece type: paths that share an end or come within a track's
    width, as `pathsMeet` already works out.
  - One shared helper answers both "is this a choice of way" and "do these two paths foul", and every place above uses
    it.
  - Rerun `shadow:report`. The shared-piece and held-on-points counts will drop where they were double track.

**F4. Bookings never join end to end. The shadow doesn't check this yet.**
- **OpenTTD:** `IsWaitingPositionFree` (`pbs.cpp :439`) wants the safe tile *and the tile after it* unreserved
  (except at a depot or block signal). `TryReservePath` gives up on a waiting position that isn't free.
- **We:** §3.4 step 2 says so. `ReservationShadow.walkOn` returns at a slot's exit, an open end or a rule-3 joint
  without looking at the next piece.
- **What goes wrong:** a booking ending at a loop road's far end while the piece past it belongs to a train coming the
  other way. Both stand nose to nose at the switch (the shape of town-ring seed 22, nose to nose on the wye), and nothing breaks
  it without a turn.
- **Recommendation:** add the check to the shadow now (step 2b) and rerun its report, so the held-free counts aren't
  optimistic. Keep it in the core.

**F5. A train can start anywhere. It books from where it stands.**
- **OpenTTD:**
  - `TryPathReserve` follows the train's own reservation (`FollowTrainReservation`). If that ends at a safe tile, it's
    done. If not, it books on from the end.
  - A train with no reservation starts from its own tile.
  - `first_tile_okay` lets a train standing on a safe tile (leaving a station, after a reverse) count as already
    booked.
  - Nowhere does a train have to *be* at a safe position to be allowed to start.
  - When a signal is built on reserved track, the owner's reservation is freed and booked again. That's skipped when
    the train stands stopped or loading at a safe position (`rail_cmd.cpp :1197-1209`).
- **We:**
  - Today `Sections.recover` does the same in spirit for a train in a section with no move.
  - But "put down anywhere", "loaded from a save", "a signal laid under it" and "coupled into a longer train" are four
    paths through four different guards.
- **What goes wrong:** the town-ring `FACING` seeds (6, 13, 21, 24, 29), two trains put down facing each other on the
  ring, and the spur case (Willow back out with its front on the points). With nothing turning now, these stand. Some
  are true deadlocks, and the cards say so.
- **Recommendation:**
  - One entry point: hold what's under the train, then book on from its front.
  - Plus one small forgiving move that OpenTTD doesn't need but we do, since kids drop trains anywhere. A train
    standing with points under it, whose booking fails, may still book **just far enough forwards to clear those
    points**, if those pieces are free and nobody has booked them.
    - That can't make things worse. It's already in the stretch, so moving inside it blocks no way it doesn't block
      now.
    - It frees the points for everyone else.
    - It never passes a held signal and never turns.
  - The card still says it's stuck if the rest of the way stays blocked.

**F6. Keep a slow periodic retry under the event-driven asks.**
- **OpenTTD:** a stuck train retries `TryPathReserve` every `path_backoff_interval` (20 ticks) whatever happened
  (`TrainLocoHandler :4093`). After a signal is removed, the retry picks up the new layout. It doesn't need to be told
  what changed.
- **We:** §3.4 says "There's no asking every N ticks". The asks come only on near-the-end, on a wake from a release,
  and on a layout, route or points change.
- **What goes wrong:** one missed wake (a release through a path the wait list doesn't key, a lever tap, a lift
  bridge lowering, a crane clearing a wreck) is a train that stands for good with its way free. That's exactly the
  class the user notices ("why is this train stuck"), and the invariants don't catch it (§2.2).
- **Recommendation:**
  - Event-driven asks, *plus* a retry every 1 s for any train standing refused. That's a few µs a second (the shadow
    measured 10–22 µs a booking), and nothing at all on an idle map with no refused train.
  - Turn the shadow's `held-free` into an invariant, `heldFree`: refused, but the booking would succeed, for 5 s.
    Every lost wake then becomes a failing seed.

**F7. Bookings survive a save, in OpenTTD by being saved.**
- **OpenTTD:** reservation bits are tile state and are saved. After a load only `ReserveTrackUnderConsist` re-adds
  the tiles under trains (`afterload.cpp :2055`).
- **We:** §3.2 says "derived, not saved": rebuild under trains, then each train books ahead.
- **What goes wrong:** two trains approaching one single-track stretch from opposite loops. The one already in it
  (booked through, moving) is saved mid-stretch. On load, if the other books first, it takes the far end, and the
  first stands mid-line facing it with no waiting point. That's a deadlock made by the save.
  - The shadow orders "moving first" for this reason. But order alone isn't enough: the first train's booking can need
    a road at a loop that the other's booking takes.
- **Recommendation:** save each train's booking as its end joint plus the path chosen through each switch. That's a
  few numbers per train in `lineSaved`, next to sections' `savedPlace`. On load: hold what's under each train, re-take
  each saved booking, and only then book anew. Old saves without it book in the shadow's order. §3.2's "no
  save-format change" is dropped.

**F8. Free track behind the car's end, not the axle.**
- **OpenTTD:** a tile is freed when the last *vehicle* leaves it.
- **We:**
  - `Sim.piecesUnder` stops at the end axles ("a switch just ahead under the front's overhang is still its to throw").
  - Cars overhang their bogies by 18–20 mm (`bogieInset`), plus buffers.
  - §3.5 frees "when the tail bogie leaves a piece".
- **What goes wrong:** a crossing or switch freed while the last car's body still hangs over it. A train booking the
  other path of a diamond runs into the overhang. Today `crossCap` catches that physically. Under the core it would
  be `netActed`.
- **Recommendation:** hold and free by the cars' ends (buffer faces), with the end axles as today only for throwing
  points.

**F9. One-way must be declared, not learned.**
- **OpenTTD:** one-way-ness is explicit. One-way path signals can't be passed from behind, the tile before the back of
  one is safe as an end of line, and followers treat that back as a dead end.
- **We:**
  - §3.3 rule 3 (automatic waiting points on one-way track) is "keyed by the network's users' routes".
  - The shadow learns it from the directions trains have been seen running (`dirs`).
  - Hand-run trains have no route. A lever reversed by the player makes "one-way" track two-way at once, with trains
    already waiting at rule-3 points facing it.
- **Recommendation:** rule 3 only where every train using that track is routed and every route runs it the same way.
  The set is rebuilt when a route, lever or line membership changes. Any hand-run train on the network turns rule 3
  off there, so the network falls back to slots. Never learn it from history.

**F10. Price booked and occupied track when choosing a way, everywhere there's a choice.**
- **OpenTTD:** YAPF adds `rail_pbs_cross_penalty` (3 tiles) per reserved track and `rail_pbs_station_penalty` (8) per
  reserved platform tile, within the first 5 signals. So trains pick a free road or platform by themselves.
- **We:**
  - Main's `fc14654` (#32's root cause) does this at loop roads only: "an empty road before one with a train on it".
  - The shadow uses `ROAD_SLACK` 2000 mm.
  - Stops with two platforms or depot tracks, and the way round a ring, don't do it.
- **What goes wrong:** town-ring `AGAINST` (seeds 8 and 9 with a loop): the routed train plans its way round the ring
  against a hand-run train going round non-stop, so it waits 22 s on seed 8 and is starved on seed 9.
- **Recommendation:** in the core's walk, rank each choice by plan cost plus a penalty per piece booked or stood on by
  another train within the walk. One rule replaces `fc14654`'s special case, `ROAD_SLACK`, and the "first free depot
  track" of §3.9.

**F11. What a booking does on a route change, a lever off, a crash, an edit.** OpenTTD's answers, and ours:

| Event | OpenTTD | Recommendation for Woodrail |
|---|---|---|
| Order changed | Nothing freed; the new destination applies from the reservation's end. | Same. A route edit never shortens a booking. (Today `cutMoves` can take a grant back.) |
| Train stopped | Keeps its reservation. | Lever off: free the booking ahead past its braking distance, keep what's under it. A parked train must not hold a far loop road. Its card says "parked". |
| Crash | Free ahead (unless stuck); the wreck's tiles stay reserved. | As §4's crane note. The wreck holds its pieces until the crane lifts it. |
| Track removed | Refused under a train. Under a reservation: free the owner's ahead, then book again. | Same: taking up a booked piece frees that train's booking from the cut on and books again. Under a train, already refused or derailing as today. |
| Signal built on booked track | Free the owner's ahead and book again, unless it stands stopped at a safe position. | Same. A standing train keeps its booking; the new signal's waiting point applies to its next one. |
| Signal removed | Nothing freed; the train extends from its end. | Same. |
| Reverse | Free ahead unless stuck, flip, book again with `first_tile_okay`. | Only at a line end, or the player's lever (§3.10). |

**F12. OpenTTD reverses in more places than we will. Keep ours stricter.**
- **OpenTTD:** besides end of line, a train may reverse after leaving a station if YAPF finds the way back cheaper
  (`YapfTrainCheckReverse`, `train_flip_reverse_allowed` = All by default), and at red signals with
  `reverse_at_signals`.
- **We:** neither. The firm rule allows only buffers, open ends, a terminus stop, a line's planned reverse, and §3.3
  rule 4 (a standing train at the line's own end).
- **Recommendation:** keep it so. Note that rule 4 uses `END_BEHIND_SLACK` (120 mm). Under F1 it's decided at booking
  time by "the line ends here and a train stands there", not by a distance.

**Agreed with the first round, confirmed by the code:**
- All or nothing.
- Never further than the first safe position.
- Never ending on points.
- A train at a mid-line stop must book its exit first (OpenTTD advances to the next order and pathfinds past the
  platform, `ChooseTrainTrack :2893`).
- Line ends are safe.
- The aspect is the reservation.
- Every signal a path signal. That avoids OpenTTD's mixed-signal trap: block signals look only at trains, never at
  reservations, so a block signal can show green into a block another train has booked (`signal.cpp`
  `UpdateSignalsAroundSegment`). The only "another train is on my reservation" guard is in `TryPathReserve`, and its
  comment blames mixing and edits.

### 6.2 Cleanups: duplicated and dead code

**Duplicated (the booking table makes one copy of each):**
- **"Which train is on these pieces"** is asked about ten ways: sections' `standingOn`, `inWayOf`, `slotUser`,
  `sectionUser`, `heldIn`, `offWay`, `clearOrAhead`; the sim's `onPieces` and `blockOccupant`; `boxed.ts`'s
  `plainToEnd`. All become an owner lookup.
- **Walking the way ahead from a cursor** is written at least seven times: sections' `edgeAhead`, `walkAlong`, `wayOn`;
  the router's lock walk; the sim's `pathFor`, `redAhead`, `endAhead`; `boxed.ts`'s `plainToEnd`; the shadow's
  `walkOn`. One iterator (`routing/graph.ts`, next to `waysFrom`) with a chooser (as the points lie, or by plan) would
  do for all.
- **"Points"**: five definitions (F3). Make it one helper.
- **A train's name**: sections' `nameOf`, stalls' `lineEngine`, `boxed.ts`'s `engineOf`, sections' `lineIdOfTrain`,
  and the sim's `trainKey`/`trainByKey`. `trainKey` exists only because `turnAround` makes a new id. Once ids are
  stable (step 3), delete `trainKey`.
- **Stop distances**: the six mm tolerances (F2) become one, or none.
- **`CHECK_TICKS`** = 12 in both `sections.ts` and `shadow.ts`.
- The redesign's `RESERVE_MAX` (§3.4, about 60) and the shadow's `MAX_WALK` (80) are the same constant. Pick one.

**Dead, or about to be, after step 1 (`claude/no-turnaround-give-way`):**
- `Stalls.gaveWayRoad` now always equals `gaveWay` ("kept for the tests"). Fold it into `gaveWay`.
- `Sim.turnNow` is still used by `continue-on.ts`, the crane's "Continue on". The crane *lifts and turns* a train
  where it stands. Check with the user whether that counts as a mid-line turn. It's the player's tap, so it's like the
  lever, and `midTurn` should treat it so.
- On main, `economy/loop-signal.ts` (`9b15353`) adds a stuck card and a Signal-tool tint: "inside the passing loop, a
  train's tail is over the points. Move it to the loop's end". Under F1 and §3.12a the game forgives that signal
  instead. Delete it in step 4.
  - **Merge note:** step 1's branch predates `9b15353`, and both rewrite `Stalls` around the ring loop. Expect a
    conflict in `stalls.ts` (the `loop-signal` stuck kind) and in `bugmaps.test.ts`.
  - `fc14654` already runs #32's map. The redesign branch's `issue-32-signal-added.txt` entry, which expects four
    trains stuck, will need its `stuck` list emptied after merging.
- The road give-way (`Router.giveWayRoad`, `thrownTaken`, `THROWN_TAKE_TICKS`, `THROWN_AGAIN_TICKS`,
  `GIVE_WAY_LOOK`, `StallsHost.otherRoad`) is a second way to throw points under a hand-run train. It goes in step 8
  as planned. Under the core a hand-run train books as the points lie, and a ring of waits stands, said stuck.
- `boxed.ts` grew on step 1's branch to excuse any boxed-in true deadlock. It stays until step 6's `KNOWN` lists are
  empty. Then delete it.

**Made redundant by the table (in addition to §3.14's list):**
- the room rule's per-length topology (keep one per network, F1);
- `savedPlace`'s admission-only save (it grows into F7's booking save);
- the shadow's own `dirs` (F9).

### 6.3 Changes to the step plan

| # | Change |
|---|---|
| 2b | **New, small, before step 3: correct the shadow and rerun its report.** Book by (piece, path) with an overlaps table (F3, the evidence test flips). Bookings never join (F4). Hold by car ends (F8). One "points" helper. Add `heldFree` as a known-list invariant (F6). Rerun `npm run shadow:report` and update §4.1's table. No behaviour change: hashes identical. |
| 3 | Also: stable train ids (moved here in §4.1), and delete `trainKey`. The router's locks become (piece, path) holds. |
| 4 | Also: the aspect is "booking passes this joint"; "passed" is the front axle crossing it (F2). Delete `STAND_SLOP`, `MARK_STAND` and `loop-signal.ts`'s card and tint. `greenHeld` reads the booking. |
| 5 | Also: safety by holding what's under the train, whatever its length. Fit is a preference with the long-train card (F1), and margins are half a car. One entry point for put down, load, signal laid under it and coupled (F5), with the clear-the-points move. The 1 s retry (F6). The booking saved (F7: a small save-format addition, old saves rebuilt). F11's event table. |
| 6 | Also: rule 3 only where every user is routed the same way, never learned (F9). The lever-off rule (F11). |
| 7 | Release by car ends is already in from 2b. Unchanged otherwise. |
| 8 | Also: the choice penalty for booked and occupied track (F10), replacing `fc14654`'s special case and `ROAD_SLACK`. Town-ring `AGAINST` seeds 8 and 9 come off `KNOWN_LOOP`. |
| 9 | Also: the shared walk iterator and train-name helper (§6.2). |

Gates are unchanged. Step 5 now needs a save round-trip test mid-stretch (two trains, one single line, saved while
the first is in it; on load, neither stands mid-line facing the other). The harness's `saveAndLoad` can script it.

### 6.4 In plain words

- OpenTTD doesn't care whether a train fits. A train always keeps the track it stands on, so wherever it stops it's
  safe. We made "fits, to the millimetre" part of the rules, and that's why trains that stop a little off cause jams.
  Fix: keep what's under the train, always. "Fits" only helps pick a better place to stop.
- A signal should be red or green because of what the train booked, never because its nose is 1 mm one side of a line.
- Double track was being booked as if it were one track. A train on one side held up a train on the other. The test
  shows over a quarter of bookings refused that way.
- Keep a slow retry for stuck trains, as OpenTTD does, so a missed "you can go now" never leaves a train stuck for good.
- Save the bookings, so loading a game can't hand the single line to the wrong train.
- One new small step (2b) fixes the shadow first, so its numbers are right before anything changes for players.
