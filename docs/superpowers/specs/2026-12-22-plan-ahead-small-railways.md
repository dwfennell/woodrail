# Plan-ahead routing on small railways (a trial)

Status: approved as a trial by the user, 2026-12-22. Built, waiting on review: `docs/agents/reports/2026-12-22-plan-ahead-small.md`. Behind the ☰ "Train dispatcher (beta)" switch; off by default.
Signals (unknown 4) are planned too since the follow-up: `docs/agents/reports/2026-12-22-plan-ahead-signals.md`. Hand-run and
parked trains still aren't.

## Why

With the dispatcher on, why routed trains stand (`evidence/2026-12-22-plan-ahead/`, main 0c525b96, 1800 s, 2 seeds; the
reference run was stopped before its end, so its shares are approximate):

| | simple maps | reference maps |
|---|---|---|
| The search's way is taken (partly normal waiting) | 40% | 80% |
| The search said go, a later check refused it | 57% | 17% |
| The search's order ("another goes first") | 3% | 3% |

- The search's goal is each train's next stop (`HORIZON` 1), so it can plan into a knot just past it.
- A refusal by a later check in `decideOne` means "hold": the search isn't asked for another plan.
- This replaces the "worst-served first" objective proposed in the round 4 summary and in
  `2026-12-15-dispatcher-search-ordering.md`: on the ring with two loops the starved train stands 1,409 s of 1,800, 62 s of
  it for the order.

The swap planner (`src/routing/swap-planner.ts`, on `oracle.ts`) plans the other way: it finds a set of states in which
every train keeps delivering for ever, and names the next move inside it. Today it acts only on a stalled line. From each
map's starting positions, cap 20,000 states, on a loaded server (`planner-reach.txt`):

- **Simple maps:** a plan for all trains on 19 of 22, 0.33 s or less each. None on simple-09, simple-11 and simple-15, which
  have 27 of the set's 28 jams (mean of 2 seeds, dispatcher on).
- **The failing cases:** ring with two loops 2,296 states, fuzz 22 4,944, fuzz 37 8,223. Fuzz 125 hit the cap having found
  a set for all three; `planSwap` refuses a capped search today.
- **Reference maps:** no plan for all trains on any of 24 (2-10 trains); most hit the cap. Out of scope here.

## The trial

With the dispatcher on, a small network (start with up to 3 trains; the search's cap decides, not a map list) is run from
a plan made before anything stalls. The plan spans lines, not one line as the swap planner's does. Where there's no plan
(capped, none for all trains, or a case below), the dispatcher runs it as now.

Unknowns, cheapest first; stop and report if one kills it:

1. **Throughput.** The graph has no times: a plan that keeps all delivering may be slow, or move one train at a time. Moves
   that don't conflict must run together, and the plan must be chosen for short time per stop, evenly among trains.
2. **Model against the game.** Rest places, train lengths, crossings, stops on points (`stopOnPoints` was off in the
   measurement), loading times, trains that won't leave until full. When a train isn't where the plan has it: re-plan.
3. **Phone cost.** Sliced as `SWAP_SLICE` is, nothing per frame, nothing while paused or idle; memory for the kept graph.
4. **Hand-run and parked trains, signals.** Fall back to the dispatcher first; include them only if the rest works.
5. **When to re-plan.** Track, points pins, routes, trains added or removed. What runs while the search is under way.

One owner: a network run from a plan is not also decided by the search and its checks. Safety checks may stop a train, but
each such stop is counted, as a disagreement to fix in the model. No new rule switches in `dispatcher.ts` to patch a map.

## Firm rules

Trains turn round only at line ends. Never plan against a one-way signal where another way exists. Read strictly: no train goes into a branch
past a lone signal just to let another by, to come back out against it. With the switch off,
nothing changes (trajectory hashes identical).

## Pass

Dispatcher on, against off (what players have), 3 seeds:

- The failing tests pass: ring with two loops, fair-off, step6 fuzz 22, fuzz 37 and 125.
- Every simple map makes at least as many stops as off (give the seed spread for any that's close), no more jams, and no new
  invariant break.
- Networks it doesn't take: identical to the dispatcher today.
- Planning cost reported: states, total ms, the longest slice, kept memory; bench:tick no worse.

A clear "no, because" with numbers is a good result too.
