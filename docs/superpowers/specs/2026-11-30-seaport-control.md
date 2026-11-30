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
- **On the card**, there's one list, harbour-imports' order rows (`main.ts` `harbourOrder`, helpers in
  `src/ui/harbour-quay.ts`). Each good gets one row: those the boats sell, and those on the quay or kept. A row has
  the good's name, with "6 on the quay" and its price both ways under it ("buy 8🪙 · sells 2🪙": a unit to import, a
  load to the next boat, less as the market fills, `loadPays`). Then come import − count + (blank for a good the
  boats don't sell), and last its **Export** switch: the game's `.chip.toggle`, pill only, green and on by default.
  Column heads "Import" and "Export" sit over the rows, and a line under them says what the switches mean. It goes
  under the rows so they stand where the order's rows always were: above them, it pushed the planks' + behind the
  tray in `e2e:water`'s standing-order taps. At
  390 px the card leaves about 326 px: − count + take 128, the switch 58, and the name keeps about 100 on two lines.
  The rows are made again only when the goods, a switch, a price or the order changes. The quay counts change as
  cranes work, so they're set in place (`quayCounts`), and a tap is never lost to a row being made again. Checked
  with `/impeccable adapt` at 390×844.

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
- **Mooring:** a tug ties up alongside the quay's line, parallel to the track (`harbourMoor`). Its hull (`TUG_HULL`,
  70 × 30) is on water and clear of track (`berth.ts`' `hullFits`), and 12 mm clear of the cargo ship's berth
  (`berthFor`, the biggest boat that calls), preferably clear of the ship's lanes in and out too. It takes the
  first such spot nearest the quay's ends, then further out. On the user's lighthouse harbour, the old fixed spot
  (quay middle + 170) lay inside the slid ship's hull, and this one clears it (`seaport.test.ts`). It's cached by
  the land's revision, the pieces' version and the pose, since `mooring` is asked for on every frame drawn.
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
- e2e `npm run e2e:seaport` (`tools/e2e/seaport.mjs`), by the player's path on the starter map (its coast plot's river
  runs into the sea). A tap on the harbour opens its card, and a tap on the planks' Export switch keeps them. The
  next boat takes the stone and pays, and leaves the planks. A tug at a landing up that river gets its route by taps:
  its card, the harbour tapped on the map (a stop), and the landing's chip tapped to Drop and pick up. It carries the
  kept planks up to the landing (payoff: the landing's pile, `boatDelivered`), and logs from the landing down to the
  quay, where the next boat sells them (payoff: coins). Named setup shortcuts: research learned, the coast plot
  bought, the harbour and landing placed, the tug launched, the goods put on the piles. Each of those is another
  suite's path (`e2e:water`), and none is what this suite tests.
- `/check` sim/routing tier.
