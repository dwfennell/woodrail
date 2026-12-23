# Dispatcher: the search's ordering limit (ring starvation, fuzz 22)

Status: design note, not built. 2026-12-15, round 4 of dispatcher-clean (`docs/agents/reports/2026-12-12-dispatcher-clean.md`).

## The cases

- **Ring starvation (c)**: "two lines round a ring with two loops: two trains one way, one the other"
  (`ringLinesBothWays`), 30 min: 105/105/**26** stops (40 wanted each). The lone train is held "order": the search's
  best plan has it deliver after the pair, and by the time the pair have delivered, the next pair-first plan holds it
  again. Fair-off ("a train kept waiting by one going round non-stop") is the same shape.
- **step6 fuzz 22**: 40 stops (off 51, 48 wanted). Each of three trains in turn stands 15–43 s at the loop's stop, held
  "order" (plain 0/3, 1/3), not by a single-line rule.
- fuzz 37 and 125 (`KNOWN_ON`, filed as "a queued turn short of a stop at the line's end, its fix a deeper search").

## What a deeper or longer search costs, and does

Measured with `search` timed in a harness run (`HORIZON` = goal stops ahead, `DISPATCH_STATES` = cap), the dispatcher on:

| case | horizon / cap | stops | search calls | ms / call | states / call |
|---|---|---|---|---|---|
| fuzz 22, 600 s | 1 / 500 (now) | 16/10/14 (40) | 3072 | 0.043 | 10 |
| | 1 / 2000 | 40 | 3072 | 0.043 | 10 |
| | 2 / 2000 | 40 | 4449 | 0.043 | 16 |
| | 3 / 2000 | 40 | 4456 | 0.052 | 24 |
| ring, 1800 s | 1 / 500 (now) | 105/105/26 | 7945 | 0.045 | 14 |
| | 2 / 2000 | 51/97/**0** | 8169 | 0.069 | 45 |
| | 3 / 4000 | 16/17/4 | 7500 | 0.040 | 22 |
| fuzz 37, 600 s | 1 / 500 → 2 / 2000 | 44 → 44 | 380 → 549 | 0.05 | 5 → 10 |
| fuzz 125, 600 s | 1 / 500 → 2 / 2000 | 41 → 41 | 195 → 198 | 0.05 | 4 → 5 |

- **Cost.** The search is cheap and far below its cap: 4–45 states a call, about 0.05 ms, 5 calls a game second, so
  about 0.25 ms of CPU per game second (under 0.01 ms per 30 Hz frame). Horizon 2 is +45% search time, horizon 3 +75%;
  even ten times that would be within the frame budget. Cost isn't what stops it.
- **Effect.** None on fuzz 22, 37 or 125. On the ring it's worse: a longer-sighted search maximises deliveries harder,
  and the lone train is the one it can always put last (0 stops at horizon 2). The cap is never reached, so a bigger
  one changes nothing.

So the limit is the objective, not the depth: the search maximises stops in the horizon, and a starved train is never
the cheapest one to serve. Weighting by time since last stop (`WEIGH_STOP`, `weights.patch`) didn't help either: the
weight raises its value within the horizon, but the pair-first plan still wins each decision, and the next decision
starts over.

## A cheaper alternative: a turn owed, checked by one fixed-first search

Fairness as a constraint, not a weight:

1. **Debt.** Each held member keeps the seconds it has stood held "order" with a free first move (the search had a plan
   that moved it, and preferred another). `FAIR_TURNS` counts passes instead; at 4 or 2 it deadlocked the ring (it
   forces the move without checking the others can still go).
2. **Owed turn.** When a member's debt passes `OWED_S` (say 60 s), search once more with its first move fixed (the
   `order` option, as `TAKEN_FIRST_SHORT`'s second search is run). Take that plan if every member still delivers in it
   (`plain === of`), or if it loses at most one delivery (the `FAIR_TURNS` bound), else keep the best plan and the debt.
3. **Reset** the debt when the train delivers.

Cost: one extra search call (about 0.05 ms) for an overdue member only, at most one a decision. It doesn't change who
is considered or the search itself, so it leaves every case without an overdue member as it is (and dispatcher-off
untouched). It wouldn't reach starvation of a train the dispatcher doesn't run: ring1 2×mix opposed and fair-off with a
hand-run train need the dispatcher to hand a turn to sections' held train (`evidence/2026-12-14-dispatcher/handturn.patch`
gives the hand-run one its lap but never takes it back: 3 routed stops in 300 s, off 11; the take-back must wait until
the hand-run train is heading into the loop, off the line, or the two meet head on).

Estimate: small to medium. The debt is a field on the hold; the second search is the `TAKEN_FIRST_SHORT` pattern.
The sweep is the cost (routing cases, jams sets, fz200).
