# The train dispatcher steps in only once a train is stuck

The user, 2026-12-24: "Build step-in version". Approved to build, not to turn on for everyone: a player who hasn't touched ☰ Train
dispatcher (beta) stays on today's routing. Why: `docs/agents/reports/2026-12-24-dispatcher-default-ready.md`. Always on, it helps
railways that jam and slows some that run well.

## What it does

- **On means stepping in.** Every network starts on today's routing. When a train on it is said stuck (`Stalls.stuckOf`: the "Stuck"
  card's own rule), that network goes to the dispatcher, as its trains stand.
- **A network** is the track joined to a piece, whatever its size. Others stay on today's routing.
- **One way.** It stays the dispatcher's till its own track or its signals' places change, or the game is loaded again. Then today's routing has
  5 s with the new track before it can be taken again. Points thrown, a signal tapped, or track laid elsewhere don't count.
- **Till the first stuck train there is no dispatcher at all** (`Traffic.dispatcher` null), so the game runs as with it off, tick for tick.
  Once every network it had is given back, it's gone again.
- **The rules after it:** trains turn round only at line ends; none steps aside past a one-way signal. Before it, and on networks it
  hasn't taken, today's routing as it is.

## How

- `src/routing/step-in.ts` (`StepIn`): the networks taken, each with a key of its track. Looked at after `Stalls.tick`.
- `Traffic.useStepIn(on)`: the game's switch. `Traffic.useDispatcher(on)` stays, always on: tests, the bars and the scripts.
- The dispatcher already leaves some networks to sections (`HAND_NET`). Those not taken go the same way, by `DispatcherHost.leaves`;
  the plan (`plan-ahead.ts`) doesn't look at them.
- What asked "is the dispatcher on?" for a train (its card, `strictAside`) asks "does it run this one?".

## The setting and saves

- `dispatcher: true` stays "on" (it now means stepping in). `dispatcherOff: true` is new: the player turned it off. Neither: never touched.
  A field of its own, not `dispatcher: false`, which an older version of the game would refuse.
- Old saves load as they did. What it had taken isn't saved: loaded, the game starts on today's routing.
- No second choice for players: always on is better only where a railway jams, and there stepping in soon follows.

## What the player is told

Nothing new. The "Stuck" card is there when it steps in; if the trains come free it goes, and if not it says why, as now.

## Measured before it's called ready

Off, always on, step-in: the 138 saves, 14 maps from 12 moments, the reference and simple maps, 200 seeds plain, with signals and
loading; every run 5% or more under off; how long from the first stuck train to moving again, and how often it doesn't come free.
