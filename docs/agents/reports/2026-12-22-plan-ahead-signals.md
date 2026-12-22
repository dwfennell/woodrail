# Plan ahead with signals

Follows `2026-12-22-plan-ahead-small.md`. Branch `claude/plan-ahead-signals`, from 82f1ab5. Behind ☰ "Train dispatcher
(beta)", off by default.

## The ceiling, before any change

Does a plan exist in which every train keeps delivering, with the signals obeyed? The oracle asked from each start
(`oracle(…, "spare", 60,000, signals)`). It knows the block rule (past a plain signal only with no other train in its block)
but not the one-way rule, so it's an upper bound.

- **simple-18:** yes, both trains (520 states; 521 without signals).
- **Of the 14 fuzz seeds that stall only with signals laid** (600 s, dispatcher on; 18, 22, 34, 60, 70, 89, 94, 125, 141,
  165, 171, 182, 186, 198): **11 have one**. Not:
  - 18 and 171: one of the two trains is hand-run. A plan takes only routed trains.
  - 60: none by the oracle with signals or without. (A plan has one without signals, by turning where its routed way does.)
- 12 more stall with a "signals" card where they don't without; the fuzz test excuses those, or lists them as known (19,
  30, 37, 44, 66, 90, 100, 105, 126, 136, 152, 189). The oracle has a plan for all on 7 of them; not on 100, 105 and 136 (the
  signals take it away), 44 and 66 (hand-run).
- **The three that break a check:** 186 is three routed trains, and has a plan. 64 and 66 have a hand-run train each, so no
  plan can take them.
- **Reference maps with 3 trains or fewer:** none for all trains on own-07 (2 of 3 at best) or user-2026-11-22-two-train (1 of
  2), with signals obeyed or not.

## What was built

A network of 2 or 3 routed trains with signals on it is planned like any other.

- **`plan-graph.ts`** knows what each signal asks of a train crossing its joint:
  - *Works by itself, plain block beyond:* no other train anywhere in the block. *Points beyond:* only its own way through.
  - *Held at red:* never passed. *Always green:* holds nothing.
  - *One-way:* a train that can make its rounds against none has no such move. One that can't goes against as few as each
    leg to its next stop needs, so its places also know which stop it's bound for (merged where that changes nothing).
    None goes into a branch past a lone signal just to let another by, to come back out against it. (The user's rule,
    read strictly.)
  - A train turned at a line's end can have a signal within its own length: what that one asks is asked as it leaves.
  - Only a graph searched whole (20,000 states) is used where there are signals.
- **`plan-ahead.ts`** grants a move past a signal once the block is clear of trains and of other grants, and lets no other in till
  the train is past. A signal held, let go, turned, added or removed ends the plan, and it's made again; a change of style
  doesn't.
- **The wait:** with signals, the dispatcher grants a network's trains nothing new for up to 4 s while the first plan is
  worked out (fuzz 186 was tied up in the first second otherwise). At most once in 60 s, so building doesn't keep trains
  standing.
- **Old signal pieces:** a network with one is not planned. It was before (they aren't counted as signals), though trains
  stop short of such a piece's end, where the plan has no place.
- **Fixed on the way:** on a ring of under 16 pieces a train claimed the whole ring (its front looked for a lap back).

## Tried and dropped

- **Not counting one-way signals on a joint that's the only link between two parts of the track** (a branch, a single line)
  where there's no plan otherwise. It let a train step into a branch and come back against the signal. Dropped on
  review as against the user's rule; what it was worth is below.
- **Never against where a longer round avoids it, whatever the leg:** halved the stops of 38, 89, 137 and 170.
- **A plan from a graph cut short:** fuzz 30 then had trains standing over 60 s for others. Whole, its graph is 48,000 states.

## A choice for the user: one-way read strictly, or more widely

Fuzz with signals, 200 seeds, 600 s, dispatcher on.

| | today | wider | strict (built) |
|---|---|---|---|
| seeds planned | 0 | 87 | 73 |
| seeds stalled | 46 | 31 | 35 |
| of the 14 stalling only with signals, still stalling | 14 | 5 | 8 |
| stops, all seeds with signals | 5,055 | 5,870 | 5,709 |
| stops, the 14 seeds that lose their plan | 355 | 519 | 356 |

Lost by the strict reading: 4, 7, 52, 93, 94, 104, 125, 151, 158, 159, 189, 192, 197 and 198. Of them 94, 125, 189 and 198 stall again
as today; the rest run as today, within a stop.

## With the dispatcher off, trains do run against one-way signals (not fixed here)

Fuzz 34 with signals, off (what players have). The loop's main road (pieces 6 and 7) has a lone signal facing each way,
so it's shut both ways; its side road (8, 9, 10) has none.

- Tick 3180: engine 7, on piece 3 and bound for stop 21, is granted the main road. The side road was taken by a train
  coming the other way.
- Tick 3580: it crosses the joint from 6 to 7 against the signal there.
- The other way: 5, 8, 9, 10, 11, against no signal, which is what the router's own `plan` gives. It had only to wait.
- **What sent it: sections**, choosing a loop's road (`src/economy/moves.ts`, about lines 518 to 545: the other road when the
  planned one is taken), which doesn't ask `againstOneWay`. The dead-end choice just above it does.

In 10 minutes this happened about 21 times on 34 and on 125, and 23 on 182. The dispatcher and the plan: 0.
