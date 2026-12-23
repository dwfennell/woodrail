# Dispatcher: turning behind a train at its stop, and one owner per road for hand-run trains

Two of round 4's dispatcher-on test failures need a design decision, not a rule tweak
(`docs/agents/reports/2026-12-12-dispatcher-clean.md`, Round 4). Trials are kept as patches (paths at the end).

## (b) Hand-run trains and dispatcher grants: one owner per road

**Case.** "Boxed in on a line with a passing loop" (`scenarios.ts` `boxedOnLoopLine`): a routed train and two hand-run
trains on one line with a loop. The second hand-run train stands in the loop's main road from about 50 s. At 102 s the
dispatcher grants the routed train into the loop's side road (eastbound). In the same tick sections book the westbound
hand-run train's move up to the loop's far points; at 105 s the router throws those points for it onto the same side
road (`walkHand`, its booked way). The two meet nose to nose in the side road for good.

**Why `routedOn` misses it.** Sections do ask (`moves.ts`, a loose train at a loop: `routed(slot)`), but only to order
the roads: `roads = routed(slot) ? [otherRoad, slot] : [slot, otherRoad]`. The other road holds the standing hand-run
train, so the booking falls back to the routed road all the same. `routedOn` is a preference, never a refusal.

**Is that one fix enough?** No. Making it a refusal (no road a routed train stands on or is granted coming this way) keeps
the hand-run train short of the points, but the routed train's way on east runs over the single line that train stands
on: both wait for good, as before, only further apart. Tried the other half too: the dispatcher reading sections'
hand-run bookings as taken (`Sections.handBooked`, the piece past the last step included). It changes nothing here: the
grant comes first; the booking only reaches the side road three seconds later.

**Proposal.** One owner decides both trains at a loop. Hand-run trains are the player's (they go the way points lie), so
the owner is the dispatcher, and it needs the hand-run train's next move before it grants into a loop:

1. Sections book hand-run moves as now, but a booking onto a road the dispatcher has granted, or that a dispatched train
   stands on, is refused (the `routedOn` order becomes a filter). The hand-run train waits short of the points.
2. The dispatcher treats a hand-run train heading toward a loop as a member of the stretch (as `HAND_COME` does for single
   lines), with its way as the points lie or as sections would book it, so it doesn't grant the loop's last free road
   to a routed train when the hand-run one needs it to pass (`lastRoadBy` for hand-run trains).

(1) alone is small but, tried as written (`hand-refuse.patch`), changes nothing in the boxed case (the same 3 stops, stuck at 115 s): that booking doesn't come through the loop branch of `moves.ts` it changes, so the booking's path needs tracing first; it took the given-way case's routed train from 4 stops to 6 (8 wanted); (2) is what stops the knot. Estimate: (1) a few lines in `moves.ts` plus
its tests; (2) a new member kind in `stretchOf`/`lastRoadBy`, medium.

## (a) Turning behind a train standing at the line's end, with a stop there (§16 Q9)

**Case.** "A follower needing the same road": two trains of one line, a dead end with each one's stop in it. Off, the
follower runs in behind the first, which turns at the buffer; the follower turns where it stands (the sim's `follow`
turn), leads out, and the first follows. Off doesn't count the follower's stop: its route still wants it, and it calls
there on the next cycle (seen in the off trace: back at the stop about 30 s later). So off doesn't avoid the re-plan; it
just runs it.

**Why the dispatcher doesn't do it.** Three blocks, each found:
- the Q9 search's run counts the buffer piece as free past a train that turned there (`q9RunOf`/filled);
- `Q9_FACE` refuses a turn behind a train that has already turned (the trap: the two then face each other);
- `q9End` and `DEAD_BACK`'s Q9 exemption only take a dead end it turns in with no stop of its own (`deadTarget(turnOnly)`).

With all three lifted (and DEAD_COME's let-in for a train with its own stop there), the scenario runs as a convoy for 300 s,
but 37 routing cases go to deadlock or stall, mostly two trains of one line going the same way.

**When a turn behind is safe.**
- The train ahead stands at the line's end facing it (its turn still ahead): always, as now.
- The train ahead has already turned (faces this one): only when it waits on this one (`waitsOn`), that is, it can't
  leave first. Otherwise this one waits: the one ahead leads out, and this one follows it in to its stop.
- With a stop of its own between it and the line's end, only when the train ahead stands over that stop and waits on
  this one; otherwise it waits for its stop.

**The stop.** To match off, it isn't counted: the turned train's route keeps its stop and its way is planned on from where
it now faces (round to the stop again), as off does. Counting it would need a route-advance change gated on the
dispatcher (a Q9 turn behind a train standing on the stop counts as calling there) and isn't proposed.

Estimate: medium. The safe-turn test is one predicate in `q9End` plus the search's `filled`/`Q9_FACE` change; the cost is
the routing cases, which must be swept after each step (about 10 min a sweep).

## Order

(b)(1) first (smallest), then (a), then (b)(2).

## Patches (`evidence/2026-12-14-dispatcher/`, against `acddb3d`)

- `handbooked.patch`: `Sections.handBooked`, `HAND_BOOKED` (taken in decisions).
- `q9stop2.patch`: `Q9_TAIL`, `Q9_STOP_RUN`, `Q9_STOP_END`, `Q9_STOP_BACK`, `Q9_COME`, `COME_IN`, the `waitsOn` condition.
- `weights.patch`: (c) `WEIGH_STOP` (weight by time since its last stop). No effect: the search's best order already has
  the lone train delivering after the pair; it's the next pair that keeps it waiting, beyond the search's horizon.
- `takenfair.patch`, `follower-q9.patch`: earlier trials.
