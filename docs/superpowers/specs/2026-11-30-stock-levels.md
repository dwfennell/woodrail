# Stock levels: standing orders at a warehouse (2026-11-30)

The user: "in general it would be nice to have standing 'orders' for a certain amount of things... e.g. in a warehouse
too, if it could try to keep bricks/planks/etc at a certain level. Lets us build more of a hub system if we want to."

A store (a warehouse, or a river landing: `isStore`) gets a **stock level** per good, set on its card (Keep stocked).
Below its level it's a place that wants the good, so routed trains bring it there just as they would to a stop that
uses it. At its level it stops asking. Anything over it is free for trains to pick up and carry on. With no level set
(0, every store in every save today), nothing changes.

Harbour imports get standing orders separately (`src/game/harbours.ts`, the sea audit); this doesn't touch harbours.

## 1. Routing's wants and takes

For a good `k` at store `d` with level `L` and pile `p`. `short = L − p` when the store is Automatic and lets `k` in;
otherwise 0. `over = p − L`, so with no level all of the pile is over. What changes in `src/economy/economy.ts`:

- **Taker (room ahead).** At any stop that picks `k` up, a later store short of its level counts as a taker with room
  `short` (`roomTaker`, `roomCount`), in line order with the other takers, as a stop that uses `k` does. A store with a
  level that's at or over it counts no room, so a feeder line stops loading for it. With no level, the old rule holds:
  it's a buffer if a later stop uses `k`, and a taker with all its free pile room if none does.
- **Drop.** A train leaves `k` at its Automatic stop at `d` while `d` is short (`stocksAt`), unless the car loaded that
  `k` at `d` (`stockFrom`, below). The old rules still apply on top. It keeps what no later stop uses (a leftover, even
  over its level: nothing rides round for ever). It also buffers what the users ahead have no room for (`buffersAt`).
- **Pick up at a store** (`picksAt`):
  - *For later users* (non-store stops that take `k`): as before, but on a line that also **feeds** `k` (another stop's
    depot gives it by recipe, or a harbour's quay), only from `over`. The store fills first, as a stop that uses it
    would, and passes on only what's over its level. On a line that doesn't feed `k` (a supply line from the hub), it
    gives freely, below its level too. That's the hub's job.
  - *For later stores* (`Later.stocks`): only from `over`, and only while one of them is short (its `short` is the room).
    So goods move between stores only from one over its level to one under its own.
- **The current buffer rule stays.** A warehouse on a line between a producer and its users still keeps what the users
  have no room for, up to its cap, and gives it back when they have room. A level only adds a floor that's filled first.

`Later` gains two cached masks per stop, `feeds` and `stocks`, worked out with the rest of `laterStops` (stops²
once per change). Setting a level bumps `stopsStamp` (the cache) and `wantsStamp` (`plansVersion`: the line sheet's plan
says the store drops `k` and, on a feeding line, doesn't give it below the level).

`stockFrom` (car → store) marks goods a car loaded at a store, so it never drops them back there for its level on the
same visit. It's cleared when the car empties or loads anywhere that isn't a store. It isn't saved: after a load, a car
mid-visit may hand back what it just took and pick it up again (the marker is set again on the next pick).

## 2. A line with a producer, a hub and a town

**One line: Brickworks → Hub (keep 12) → Town.** The brickworks loads bricks while the hub's shortfall plus the town's
room is more than the train carries. At the hub, the train leaves bricks until it has 12. It takes none back for the
town, because this line feeds bricks, so the hub gives only what's over 12. The rest ride on to the town. Once the hub
has its 12, bricks ride straight past to the town, and the hub buffers what the town has no room for, as today.

**The hub layout: two lines.** Line A is Brickworks ↔ Hub (keep 12) and fills the hub to 12, then stops loading.
Line B is Hub ↔ Town and draws on the hub for the town, below its level too. The hub drops, and line A tops it up again.
Several producers on A (or several A lines) and several towns on B (or several B lines) make a hub. One routing case
has a hub fed by two producers that supplies two sawmills.

## 3. No ping-pong between two hubs

Goods pass from store A to store B only while A is over its level and B is short of its own. The pick-up counts only
B's shortfall as room (`roomTaker` with `toStores`). After any number of trips A ends at or over its level and B at or
under its own. A move from B back to A would need B over and A short, and neither move can make that true. Both
distances only shrink, so it settles.

Two more guards:

- A car that loaded `k` at a store for a later store doesn't leave it back there as goods no later stop uses
  (`forStoreAhead`). The buffer rule also counts later stores' shortfall (`buffersAt`), so it doesn't call it extra.
- A supply line that runs through two hubs (Hub A → Town → Hub B, no producer) gives freely to the town from both.
  Leftovers the town couldn't take are left at the next hub only up to its level. A pick-up loads only what the town has
  room for (`roomAhead`), so leftovers are rare.

Routing cases (`src/routing/cases/hub.test.ts`), on a ring with two or three trains the same way round, run by the
game's sim, sections and economy:

- the hub fed by two producers that supplies two sawmills;
- the hub with nothing downstream fills to exactly its level;
- two hubs on one line, both ways: only the extra moves, then nothing for 10 minutes;
- a plain warehouse → a hub → a sawmill: one way only, and the plain warehouse never goes up again;
- two hubs with levels, fed by a producer: the first keeps its level, and the second gets only the first's extra.

Each checks that every train keeps coming to its stops and that, once settled, no crane moves at all.

## 4. The card

Each good's row on a store's card (`src/ui/store-rows.ts`) gets a line under it: **"Keep stocked 3/12"**, held over
level ("Keep stocked: off" with none), then **−** and **+**, 44 px each, right-aligned. It's a line of its own, because
the row already carries the name, the count and four 44 px mode buttons on a 360 px phone. The step is `STOCK_STEP` (2),
from 0 to the pile's cap (`capAt`: 24, 72 with Lift and load). − is disabled at 0 and + at the cap. There's no line for
a good set to Gives only or Closed: the store won't take it in, so it can't be stocked.

To stock a good it doesn't hold yet: **+ Add a good** lists it, then +. Setting a level lists the good (`setStock`), so
its row and level stay while the store holds none. Taking a good off the list (✕) clears its level.

Taps go `Hud.storeClick` → `handlers.storeStock` → `Interaction.stepStoreStock` → `TrainHand.stepStoreStock` →
`Economy.setStock`. The card redraws only when what it shows changes. The per-frame check's key (`storeKey`) now hashes
the levels in. It was a number in base 5 over 32 goods' modes, past what a double holds exactly, so it's now a hash of
the modes and the levels. Before that, a tap's new level showed only once a pile changed (found by the e2e).

When a train won't load at a producer because the store it would carry to is at its level, its engine card says
"Not loading planks at the sawmill: Warehouse has all it keeps stocked" (`TakerRoom` "stocked"), not "is full".

## 5. Save state

`DepotState.stock: Int32Array` (by cargo index). It's saved as `depots[].stock`, a partial record of kind → level ≥ 1,
only the levels that are set (`stockOf`), on stores only. It's optional, as `keeps` was: no save version bump, since an
older save simply has none. On load, a level is held to the most the store's piles may stack (`capAt` × `LIFT_STACK`
for a warehouse; `LoadReport.clamped` "stock levels" if over). A level for a good the store doesn't take is dropped
(`LoadReport.dropped`).

- **Fixture at maximum:** `save-maxima.test.ts` sets every store's level for every good to the most + reaches
  (`setStock(…, MAX_SAFE_INTEGER)`, held to the cap). It saves and loads back unchanged. `save-limits.test.ts` knows the
  new bound.
- **Corpus fixture:** `src/persist/fixtures/2026-11-30-stock-levels-game.json` holds the bulk-barges map with two river
  landings' levels set. It loads with nothing clamped or dropped and round-trips.

## 6. Cost per tick

Nothing runs per tick or per frame. The new checks run only where the old ones did: as a crane decides a unit at a stop
(`keepWhy`, `loadKind` → `picksAt` → `roomAhead`). Each adds an array read (`stock`, `piles`) and a `Map` lookup
(`stockFrom`). The cached `Later` masks make `feeds` and `stocks` a lookup. `laterStops` does one more pass over a
line's stops (stops × goods for the store levels), only when the cache is rebuilt. With no level set, every new branch
is one comparison to 0. Nothing allocates.

Measured: `npm run bench:tick`, before and after, in the commit and §8.

## 7. Economy balance

Levels are opt-in, and no goal, research or reward needs them, so the core path is unchanged. The play-through never
sets a level, and with none set the rules are the old ones exactly. Its income bands (late income 300–1500/h) are the
check that nothing moved: `BALANCE=1 npx vitest run src/play/balance.test.ts`, before and after, numbers in §8.

What a level can change for a player: it lets a hub hold goods near the towns, so they're delivered sooner and more
steadily. That's the same goods, sold for the same prices, so it doesn't make new income. It can also hold goods back:
a hub on a line that brings goods keeps its level before passing any on. That's the player's choice, said on the card
and in the line's plan.

## 8. Results

Measured on a 4-core cloud box, this branch against its base (fbc8109) in a worktree:

- **Tick cost** (`npm run bench:tick`, µs a tick, before → after): dandelion 662 / 611 (two runs) → 649, issue-31
  135 / 137 → 125, signals-mill-wait 100 / 98 → 101, the rest the same within noise. No reference map sets a level, so
  nothing new runs there.
- **Balance** (`BALANCE=1 npx vitest run src/play/balance.test.ts`): late income 682/h over 0.5 h before and after (band
  300–1500); income, research, City and coins lines identical.
- **Jams** (`npm run jams -- --check`, 24 maps × 1800 s): every map the same as its baseline but
  `user-2026-11-26-sprocket-farm.txt`, 1180 stops against 1193. The base commit gives the same 1180, so that's drift
  on main, not this change.
- **Long fuzz** (`npm run fuzz:long -- --seeds 40 --seconds 600`, 2.4 min): all shards pass. The output is line for
  line the same as the base commit's: 9 `heldFree` notes (the booking core in shadow), and seed 39's one stall, said
  stuck ("too many").
- **Routing cases**: the hub cases (`hub.test.ts`, 5) pass. The 414 existing cases, both lists, are in `npm test`: 8348
  passed, 121 skipped.
- **e2e:stock-levels**: 15/15.
