# Seaport control: what boats export, and tugs at the harbour (2026-11-30)

The user: "In general I'd like more control at the seaport... I'd like river tugs to be able to pick stuff up and take
it to river landings (and vice versa). So some stuff there we might not want to export."

Today a harbour's visiting boat (rowing boat or cargo ship) takes whatever spare goods are on the quay (`loadBoat`:
the biggest piles first), and the player has no say over it. Tugs can drop goods at a harbour but pick up nothing
there: a harbour's recipe gives nothing (`RECIPES.harbour.gives = []`). Only trains have a special case for the quay
(`laterStops`: `ALL_GOODS_MASK`). The goal is a harbour that works as a port you control.

## 1. Export: a toggle per good

Each harbour keeps a set of goods marked **keep** (`DepotState.quayKeep`, a cargo bitmask; 0 by default, so everything
is exported, as today). Boats don't take kept goods: `loadBoat` skips them, as it already skips landed goods. Kept
goods stay on the quay for trains and tugs, up to the quay's room (`capAt`). Once a pile is full, trains stop leaving
that good there, as at any full pile.

- `Economy.setQuayKeep(d, kind, keep)` sets it (harbours only) and calls `acceptsChanged`.
- **On the card**, one row per good on the quay or on order, beside the import rows: the good, its price, import − / +
  (the sea session's standing orders), and an **Export on / Keep** toggle. Goods not on the quay and not kept get no
  row, so the card stays short. Checked with `/impeccable adapt` at 390×844.
- The card's boat line says what's kept ("Boats leave 🪵 logs on the quay").

## 2. Tugs at the seaport

**Water bodies: no new rule needed.** I checked twelve seeds with their coast plot bought. Map generation already
runs every river in a region with sea down to the sea (`joinRivers`: "By the sea, every river runs down to it"), laying
river squares through the sand right up to the sea squares. River and sea are then one region in `waterOf`, so
`Fleet.reaches` lets a tug on that river add the harbour as a stop. On seeds 6, 7 and 9 the river and the sea were
already one body. On the starter map (2027) and seeds 1, 2, 3, 5 and 8, the bought coast plot had no river of its
own, and the start's rivers left the region on another side (18–40 squares from the sea). Those rivers don't flow into
the sea, and a tug there rightly can't reach the harbour. Joining them by distance to the sea ("a harbour within reach
of a river mouth") would let a tug sail over land. So the rule stays the water's own: a tug reaches a harbour when its
river runs into the sea. The tests pin this with a seed whose river runs into the sea (`seaport.test.ts`).

**What a tug does at a harbour** (`Fleet.serve`):

- **Drop:** as now, any freight good (`RECIPES.harbour.takes`). The harbour then exports it, unless it's kept.
- **Pick up:** only goods a boat won't take: **landed goods** (imports bought, fish, cocoa: `Economy.landed`) and
  **kept goods**. Goods for export are the boat's. A Drop and pick up stop also follows the usual rules: only goods
  another stop on the route takes, and not goods just dropped here. A landed unit picked up comes off `landed` (as a
  train's does: `Economy.takeLanded`), so a boat never sees it as spare.
- **Never back:** a tug doesn't drop at a harbour goods it picked up there (whatever the stop's action), as a train
  doesn't hand landed goods back to their quay.
- **Mooring:** a tug ties up at its own spot along the quay (`HARBOUR_TUG_MOOR`), clear of the visiting boat's and the
  cargo ship's, so the two never sit in the same place.
- Its card's "Waiting for a route" line says "landings on this river, or the harbour it runs to".

A Drop and pick up stop at both a landing and the harbour, with a good kept, carries that good one way a lap. The tug
drops before it picks up and won't take back what it just dropped, so goods don't shuttle in a steady state. They do
change direction when one end's pile runs dry, as between two landings today. The landing's Takes, or the stop's
action, settles that if the player wants.

## 3. Saved state

`quayKeep` is saved on the harbour's depot entry as `quayKeep: CargoKind[]` (only when not empty), with no version
bump: an old save has none, and loads with everything exported. Unknown goods are dropped on load and reported
(`LoadReport`). `save-maxima.test.ts` sets every freight good kept on its harbour. A new fixture,
`src/persist/fixtures/seaport-keep.json`, holds a harbour with kept goods and a tug routed to it.

## 4. Balance

Nothing changes until the player keeps a good, and the balance player never does. So the harbour's export income in
the play-through is unchanged, and stays in the late band. The play-through's SUMMARY and BANDS lines must match main.

## 5. Checks

- `src/game/seaport.test.ts`: kept goods stay on the quay through a boat visit, and are still sold once toggled back.
  A tug on a river that runs into the sea reaches the harbour, picks up landed and kept goods there and delivers them
  at a landing, and drops goods there that the next boat sells. It never picks up export goods, or hands back what it
  picked up. A tug on a river that doesn't reach the sea can't add the harbour.
- e2e `npm run e2e:seaport`, by the player's path: tap the harbour's Keep toggle for a good, and a boat visit leaves
  it on the quay while it sells the rest. A tug's route planned by taps (landing, then the harbour) carries the kept
  good to the landing, and a town's goods dropped at the harbour are sold by the next boat. The payoff is checked at
  the far end: the landing's pile grows, and coins come in for the sale.
- `/check` sim/routing tier.
