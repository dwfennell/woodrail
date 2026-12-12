# Dispatcher clean-up: on toward the default (2026-12-12)

Branch `claude/dispatcher-clean`, off main `e1727898`. A running report: each stage is a set of fixes landed together,
with its gates. "On" is the dispatcher (`ROUTING_DISPATCHER=1 BALANCE_DISPATCHER=1 TICK_DISPATCHER=1 JAMS_DISPATCHER=1`),
"off" is new games' default (sections and the router).

Firm rules kept throughout: trains turn round only at line ends; never planned against a one-way signal where another
way exists.

Where main stood (on vs off): fz40 on 13 broke / 3 stalled, off 0 / 1; fz200 on 53 / 36, off 0 / 21; `npm test` on 57
failures, off 0; balance:sweep 0–200 on 19 seeds miss a band, off 7; jams 24×3 on 8847.3 stops / 290.7 jams, off
7830.0 / 361.7; bench:tick on ~743 µs, off ~954 µs.

## Stage 1: fz40's breaks (all `heldFree`)

All 13 of main's fz40 breaks with the dispatcher on were `heldFree`: a train standing 5 s that the booking core in shadow
would have booked on to a waiting point. Grouped by what held the train:

| cause | seeds (fz40) | kind |
|---|---|---|
| `DEAD_COME` followed only the booked road through a loop | 21, 22, 34 | dispatcher rule wrong |
| `DEAD_COME` read a merge at points as head on | 21 | dispatcher rule wrong |
| `DEAD_COME` walked past the other train's next turn, into another dead end | 19 | dispatcher rule wrong |
| a move refused for where it ends, while a later place on its way was free | 4, 37; 13 and 30 with signals | dispatcher rule too coarse |
| the grant reported to sections kept track the train had left (`grantedWay`) | 18 | stale data |
| the single-line rule judged a move by its booked loop road, another train standing on it | 38 with signals | dispatcher rule wrong |
| the search's order hold / a dead end one at a time, which the shadow takes as given from sections but not from the dispatcher | 38; 13 and 30 with signals | the shadow's model |

### What changed

(Filled in as the stage lands.)
