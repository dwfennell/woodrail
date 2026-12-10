# Routing step 5: sections grant by booking (2026-12-10)

Branch `claude/routing-step-5`. The plan is §4.5 of `docs/superpowers/specs/2026-11-07-routing-redesign.md`, written
before the code. Main for every comparison is `74ecc01` (step 4). The code is `16cc9cf`. Both modes are gated:
**dispatcher off** (new games' default: sections and the router) and **dispatcher on** (☰ "Train dispatcher (beta)").

## What players see

- **Fewer trains held for no reason, more delivered.** Over the 24 reference maps × 3 seeds with the dispatcher off:
  - stops are up 1.5% (7717 → 7829);
  - jams are down (383.7 → 371.3);
  - the longest stand is shorter (362 s → 271 s).

  rowan-2 gains most (+113 stops, jams 28 → 18), then own-04 (+9) and user-2026-11-21 (+10).
- **Two trains whose ways through a stretch don't meet go together.** Before, a granted move held the whole section,
  junctions and all, until the train reached its next loop.
- **A train behind another on the same track gets each piece as the other's last car clears it.** Before, the whole
  move's way was held until the train in front reached its next loop.
- **A stopped train holds no track ahead.** Lever off, its booking goes back at once (§6 F11).
- **Closer following on single track is not in yet.** A booking must still reach a loop, a line end or a signal.
  Following piece by piece needs step 6's one-way waiting points.
- **Dispatcher on:** nothing changes for players. Every map's stops and jams are identical to main.

## What changed in the code

- **One booking table** (`TrackBookings`, `routing/bookings.ts`). It holds what's under every train, end to end (step
  3's holds, moved out of the router), and each train's booking ahead. The router and sections share it.
  - Sections work it out during the sim's tick, before the trains move. The router takes a fresh look after they move,
    as it did with its own table.
  - It's kept up every tick while anything is booked, so a booking goes back behind the tail in order: a piece is
    released once the train has been over it and is off it, and only after every piece before it. A move that comes
    back round to where the train stands (a balloon, a ring) keeps its way until the train gets there.
- **A grant is a booking** (`Sections.grant`). It covers the move's pieces and paths, from the first piece past the
  slot to the end of the slot it goes to, all or none.
  - A piece another train holds (under its cars, or booked) on a road that fouls refuses the move. The train waits for
    that one, which is named on its card.
  - The one exception is today's deliberate sharing (`sharesWith`): a train sections let follow one going the same way,
    or a line-mate into a line end it turns behind (§16 Q9).
- **`sectionUser` reads the table** (`holdsIn`). Another train is in the section if it has an axle there (as before)
  or holds a piece of it booked ahead.
  - Before, any move through the section counted. Now a move holds only its own road through the section.
  - A booking under the train's own overhang doesn't count: the axles say where it stands.
  - A train sections no longer limit (the dispatcher's again) keeps its last move as before.
- **Release.** A booking goes back:
  - whole, when the move is given up (off its way, turned, the track changed);
  - whole, when the lever goes off;
  - whole, when sections stop limiting the train or it leaves the track (`sweepBooked`);
  - behind the tail, piece by piece (F8), when it reaches its slot.
- **`cutMoves` is narrowed, not gone** (a change from the plan). Its one case that does work stays: a train standing
  on a granted move's way ahead gives the move up, and it asks again. That covers:
  - a line-mate it was let follow that has stopped;
  - one with no room;
  - one put down there (F11);
  - one on no line.

  Taken out entirely, the town-ring fuzz with depots (seeds 2 and 3) and the routing cases `branch 2×own same/opposed
  stops:far` jammed. The followed train stood waiting for what the follower had booked past it. What went is its
  guessed zones of trains not on the line: those no longer cut a move.
- **Sections' own rules are named** (`Sections.policyHold`). A hold is tagged with the rule that made it:
  - room, a loop's last road, a convoy, the swap planner, stepping aside;
  - a dead end one train at a time, single-line working past a signal, `feasible`, first come, a lap, facing.

  A hold for want of track carries no tag.
- **The shadow models the core as built** (`routing/shadow.ts`).
  - A train held by one of those rules books nothing, as one held by the room rule always did. Those rules stay in
    the core (§3.4, §3.11).
  - Rule 3 learned from the way trains have run is off (`LEARNED_ONE_WAY`). §6 F9 rules learning out, and step 6 brings
    rule 3 back, declared from routes.
- **`wrongRoad` knows `mouthWay`.** Coming out of a dead end, the router takes a road no train faces it on (§5 rule 8).
  The invariant now checks that with the same function (below).
- **New test** `src/routing/booking-save.test.ts` (§6 F7). Two trains on a line with one loop are saved while one runs
  on single track with its move booked. After loading, neither stands facing the other, and both keep making stops.
  It passes as built: sections' `recover` gives the stretch back to the train in it, so **the booking needs no save
  format**.

### Not done here, and why

- **F1** (fit by half a car, the long-train card) and **F5** (one entry point, the clear-the-points move): they change
  which slots exist and where trains stand. That belongs with step 6's waiting points.
- **F6**, the 1 s retry: sections still ask every 0.1 s, so no wake can be lost yet.
- **The router's locks as table holds**: kept as their own store. Sections' bookings and the router's locks now share
  the table's cover; folding the locks in comes with step 7's one cap.
- **`SECTION_ALONG=1`** (`sectionUser` counting only what's on the asker's own way) is in, off, for measuring. It
  isn't measured yet.

## The FREE seeds

Before any code, the 21 FREE seed-variants in the fuzz's known lists were traced at their first `heldFree` (§4.5):

| What the shadow did | Seeds | Why the shadow was wrong |
|---|---|---|
| Rule 3 learned from the ways trains had run | 34, 68, 69, 74, 127, 183; with signals 34, 68, 69, 77, 127, 171 | It booked a train onto single track that a train coming the other way needed. §6 F9 rules learning out. |
| Filled a loop's last road, or a signal's waiting point, while the one train that must come the other way was still at the line end beyond | 104, 113; with signals 89, 113, 152 | A deadlock: sections' last-road and single-line rules are there for exactly this. |
| A convoy hold listed as FREE | with signals 126, 136 | The same hold as plain 126, which was listed CONVOY. |
| A dead end that is one tree of two line ends past one switch | 22, plain and with signals | §3.9: one train at a time in a dead end. |

Seed 22 is the one where players could gain. The free line end beside the one taken would let a train go and turn
there. That needs §3.9 changed to "one train per line end in a dead-end tree", which is the user's decision (below).
A first try sending such trains to the other line end never fired, because the whole tree is one dead end at its mouth,
so it was taken out.

## Numbers

### fuzz:long, 200 seeds × 1800 s (on `16cc9cf`)

| | main, dispatcher off | branch, dispatcher off | main, dispatcher on | branch, dispatcher on |
|---|---|---|---|---|
| seeds breaking any invariant | 37 | **0** | 74 | 58 |
| heldFree, plain | 18 (= the list) | **0** | 47 | 37 |
| heldFree, with signals | 19 (= the list) | **0** | 26 | 19 |
| stalled (said stuck) | 21 | the same 21, cause for cause | 35 | the same 35 |
| time on 4 cores | 47 min | 28 min | 52 min | 30 min |

- **Dispatcher off.** Every listed seed came off, FREE, CONVOY and SWAP alike. Both heldFree lists in
  `harness-fuzz.test.ts` are now empty, with why. CONVOY's and SWAP's seeds are sections' policy holds, now taken as
  the core's. The other invariants broke on no seed, on main or on the branch.
- **Dispatcher on.** The known lists are written for the dispatcher off; main fails the same 4 shards on heldFree.
  Against main seed for seed: 18 breaks came off, and the stalls are identical. Two breaks went on:
  - seed 111 (heldFree at 57.8 s);
  - seed 30 with signals (heldFree at 29.3 s).

  In both, every train's place and speed, every 0.25 s from the start to the break (60 s and 30 s), are identical to
  main's. The trains run the same. The shadow now finds a way for a train the dispatcher holds: without learned rule 3,
  the other trains' shadow bookings end elsewhere.

### fuzz:long, 40 seeds × 600 s

| | main | branch |
|---|---|---|
| dispatcher off: heldFree plain / signals | 7, 19, 22, 34, 38 / 7, 22, 34, 38 | none / none |
| dispatcher off: stalls | seed 39 (too-many) | seed 39, the same |
| dispatcher on: heldFree plain | 4, 7, 13, 19, 21, 22, 30, 34, 37, 38 | the same without 7 |
| dispatcher on: heldFree signals | 13, 38 (and 7) | 13, 30, 38 (30: as above) |
| dispatcher on: stalls | 22, 37, 39 | the same |

### Jams, 24 maps × 3 seeds × 1800 s (one machine)

| | dispatcher off: stops | jams | longest stand | dispatcher on: stops | jams |
|---|---|---|---|---|---|
| main | 7717 | 383.7 | 362 s | 8847 | 290.7 |
| branch | **7829** | **371.3** | **271 s** | 8847 | 290.7 |

Dispatcher off, by map (branch − main, mean of three seeds):

| Map | Change | Seeds' range |
|---|---|---|
| rowan-2 | +113 (jams 28.0 → 18.0) | main 433–672, branch 592–712 |
| user-2026-11-21 | +10 | |
| own-04 | +9 | |
| rowan-3 | +5 | |
| wren | +3 | |
| own-12 | +2 | |
| rowan-1 | −13 | main 422–446, branch 419–423 |
| dandelion | −11 | main 583–691, branch 591–675 |
| own-10 | −4 | |
| own-07 | −3 | |

Every other map is within ±1.

Breaks, by each seed's first:
- complex-2's `wrongRoad`: 1 of 3 seeds, as main.
- own-12's `lockRun`: 3 of 3 seeds on main, 1 of 3 on the branch.
- No new break: no `oneOwner`, `blockOne` or `greenHeld` anywhere.

Dispatcher on: every map identical to main.

**Found by the jams: rowan-1 seed 2, `wrongRoad` at points 301.** On `14061d9` a train coming out of a dead end took
the road no train faced it on. That is the router's rule (§5 rule 8, `mouthWay`), which the invariant didn't know. The
invariant now applies the same rule. The break is gone, and so is the one-tick-stale cover the router read (above).

### bench:tick (the sim + economy tick, µs, two runs each, main and branch alternately)

| Map | Trains | main | branch |
|---|---|---|---|
| dandelion-red-signal | 9 | 278, 261 | 267, 256 |
| far-train | 4 | 26, 26 | 31, 31 |
| goals-long-ran-through-stop | 1 | 13, 13 | 13, 13 |
| hand-made-shuttle | 1 | 6, 6 | 6, 6 |
| issue-31-green-ahead | 5 | 78, 78 | 71, 76 |
| issue-32-signal-added | 5 | 75, 72 | 75, 76 |
| route-stuck | 4 | 31, 31 | 33, 34 |
| signal-added-still-stuck | 5 | 79, 77 | 72, 73 |
| signal-green-held | 5 | 74, 70 | 72, 70 |
| signals-mill-wait | 4 | 59, 59 | 56, 57 |
| **sum** | | **717, 693** | **695, 691** |

At least as cheap overall. far-train is about 5 µs dearer: its parked train is under the table's eye each tick (a
stamp compare per train). The busiest map is cheaper.

### shadow:report (dispatcher off)

The shadow itself changed (above), so its counts aren't like for like with main's.

| | main | branch |
|---|---|---|
| fuzz: held-free | 10 | 0 |
| fuzz: follow-close | 299 | 355 |
| signals: held-free | 8 | 0 |
| signals: green-unbooked | 249 | 289 |
| signals: red-booked | 21 | 0 |
| ring: follow-close | 5480 | 1161 |
| maps: held-free | 177 | 27 (line-wait-for 25, stuck:in-way 2) |
| maps: green-unbooked | 91 | 749 |
| maps: red-booked | 246 | 82 |
| maps: shared-points / held-on-points | 18 / 28 | 18 / 26 |

- **Why the counts moved:** with no learned rule 3, the shadow's bookings end only at slots and line ends. A train
  standing at a signal mid-line on two-way track, or following round a ring, is unbooked there. green-unbooked is a
  signal a train is let past with no slot booked beyond it. That's step 6's class (one-way waiting points), not this
  step's.
- **The maps' 27 held-free are left:** trains held for a line-mate (`line-wait-for`) that the shadow would book on.
  They are what to look at first in step 6.

### balance:sweep

Main and branch, 201 seeds each: the same. 34 seeds miss a band on both, the same seeds for the same bands:
- 33 with no planks into a town for 45 min;
- 6 without a City by minute 90 (53, 74, 75, 91, 106, 176);
- 181 under 100 coins at minute 180.

All 201 seed lines (research, City minute, gap, stall, coins) are identical between the two logs. It took 101.4 min on main and 101.7 min on the branch.

## What it changes for the dispatcher default-on question (§14.4 of the dispatcher spec)

With the dispatcher on, nothing changes: every map, fuzz stall and case is the same as main. With it off, sections got
better, so the gap the dispatcher must close moved:

| Map | Off, main | Off, branch | On (both) | On − off, main | On − off, branch |
|---|---|---|---|---|---|
| complex-3 | 549 | 549 | 488 | −61 | −61 |
| own-07 | 143 | 140 | 122 | −21 | −19 |
| own-08 | 104 | 106 | 84 | −20 | −22 |
| own-10 | 100 | 96 | 75 | −24 | −20 |
| complex-1 | 474 | 474 | 482 | +8 | +8 |
| own-12 | 72 | 75 | 92 | +19 | +17 |

- **The §14.4 loss maps:** the dispatcher still loses on complex-3, own-07, own-08 and own-10. The gaps move by a few
  stops either way, within the maps' seed spread. complex-1 is now at or above the off baseline on both sides.
- **own-12:** still deadlocks with the dispatcher on, 3 of 3 seeds, as on main. With it off, its `lockRun` drops from
  3 seeds to 1.
- **Fuzz seed 39:** still stalls with the dispatcher on (in-way, 1794 s), as on main, and with it off (too-many).
- **Where it leaves default-on:** the dispatcher's lead elsewhere shrinks where sections gained. rowan-2 is 705 on,
  against 647 off now (534 before). Nothing here argues for turning it on by default yet.

## A decision for the user

**§3.9, dead-end trees.** A dead end that branches into two line ends past one switch is one unit for entry today. A
train waits at the loop while another stands in one of the line ends, though the other line end is free for it to turn
in (fuzz seed 22). Splitting it to one train per line end is safe with bookings: each train books the stem and its own
line end, and the stem is given back behind its tail. Players would see trains turn in the free siding instead of
waiting.

**Recommendation:** yes, in step 6, with the waiting points. **Decided (2026-12-10, the coordinator, the user having
left it to them):** yes, one train per line end in a branching dead end, in step 6.

## Checks

- **Unit:** `npm test` passes on `16cc9cf` (8616 tests: 483 files, 8 skipped). `npm run typecheck` (in `build`, and
  `tsc --noEmit`) passes, and `npm run lint` is clean.
  - The routing cases, dispatcher off and on (`cases-*.test.ts`, `cases-on-*.test.ts`), pass with the known lists
    unchanged.
  - `sections-memo.test.ts` (SECTIONS_MEMO kept and fresh the same, verify on) passes. The table caches nothing
    `SECTIONS_MEMO` keeps.
- **Bug maps:** heldFree came off #31's map (`issue-31-green-ahead.txt`) and route-stuck's known lists (`bugmaps.test.ts`).
- **CI e2e:** run 48416908238 on `16cc9cf` (the affected suites, 12 shards) is green. Run 48407393090 on `14061d9`
  was green too.
- **Local `e2e:affected` groups**, on `16cc9cf`'s code, all pass:
  - touch, the 23 routing groups (trap, dead-end, routes, defaults, restore, wait, wye, stuck, stuck-lines, forward,
    hand-wait, via, follow, route-keep, blocker, route-ux, route-ux-more, route-reorder, route-share, route-ring, slips,
    double-three-way, split): 172 of 172 checks, 23.9 min;
  - `e2e:click` routes: 6 of 6;
  - `e2e:signals`: 147 of 147, 17.4 min.
  - No page errors in any of them. The dev server's console logs "ResizeObserver loop" notices during touch.
- **balance:sweep:** main and branch the same (above).
