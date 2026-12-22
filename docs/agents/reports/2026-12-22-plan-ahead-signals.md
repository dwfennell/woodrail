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
