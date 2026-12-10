# The siding bridge: seeds 53, 74, 75, 91, 106, 176 (2026-12-10)

Follow-up to `2026-12-10-balance-planks.md`. On main (9d83facd), seeds 0–200 with the dispatcher off, six seeds miss
"City by 90" (and "no planks into a town for 45 min"), all with the same BANDS line: City 93, gap 47.7 min. Each logs
"COULDN'T lay a bridge on the siding". Seed 49 misses the research stall band (24.0 min, waiting on flour).

## Verdict: a harness problem, not the map

The map has a legal spot for the bridge. `siding()` checked it with `bridgeRoom` when the siding went in at minute 11,
and with the fix the same ramp, bridge and ramp go down there at minute 15 on all six seeds. The player script was
failing for two reasons:

1. **It made all three pieces at once.** The bridge goal called `P.make({bridge: 1, ramp: 2})`, which is 8 planks
   (4 + 2 + 2) from the workshop's yard in one go. While a town further along the line wants planks, the yard keeps
   only `WORKSHOP_SPARE` = 7 (`src/game/crafting.ts`, `yardKeeps`), and the rest ride on to the towns. So the yard
   never holds 8, and the goal waits until a planks card tips it over. The idle stretches on seed 53 show this:
   "a bridge for the goal: needs 1 plank / needs 7 planks" from minute 14 to 146, with the yard at 7. The passing
   seeds (0–3, 49, …) took Thimble Cross's "+8 planks" card at 12.8 min and laid the bridge at 13. The six failing
   seeds took the coins card and didn't get 8 planks until Elderwick's +23 planks card at minute 147. "Build a bridge"
   stays the current goal all that time, and everything after it waits too: City 93, planks gap 47.7.

   A player doesn't need 8 planks at once. The tray makes each piece as it goes down, and the workshop's card takes
   orders that are made one at a time, each when its own planks are in (as the play-through already does for "Make a
   switch").
2. **When it did try (minute 147), the room had gone.** The up-ramp was refused with "headroom": track laid later
   (piece 62599, a straight at 6,−105) now crosses its path, and `bridgeRoom` on that end said false. Also, `layOn`
   took the first way round that joined and climbed, without the placement rules, and checked the rules only
   afterwards. `bridgeRoom` tries both ways round against the rules. So the lay could miss a legal turn that
   `bridgeRoom` had found.

## Fix (src/play/balance.test.ts only)

- The bridge goal first tries the tray as before (`P.make`, all three at once). If the yard is still short after
  `BRIDGE_ORDER_WAIT` = 3 minutes (so a planks card arriving soon keeps the old path), it orders the missing bridge
  and ramps at the workshop (`P.crafting.order`, the card's order button). It waits for the orders, then lays the
  pieces from the toy box. The game's rules decide everything: the workshop's own order queue, its yard and keep
  rules, and the same prices. No state is written.
- `layOn(…, legal = true)` for the bridge's three pieces: it tries each way round against `rulesFor`, as the tray's
  drag shows a refused one and the player turns it (the same as `bridgeRoom`).
- `BALANCE_BRIDGE_TRACE=1` logs each try's pieces, what refused them, and the piece a ramp ran into.

The wait matters. With no wait (ordering at minute 12), every seed whose yard was briefly short changes path. On
seeds 7 and 8 that caused new misses: 7's stall went to 15.1 min, and 8's coins fell to 73 because Foundry's 480 coins
were paid at minute 179. Waits of 5 and 3 minutes both leave seeds 0, 7 and 8 exactly as on main. Three gives the six
seeds City 73 (five gave City 90, on the band's edge).

## Seed 49: path noise, with a real weak spot underneath (and the fix lands four more seeds in it)

Seed 49's bridge goal is untouched: it gets the planks card and lays the bridge at 13, as on main, so its 24-min stall
is the same with this fix. The stall is on Goods engine (6 planks + 6 flour), minute 99.8 to 124.5. The farm sits at
12 grain and the mill at nothing all that time. The one goods train (24 stops) has a single hopper, and from minute 94
it carries the new quarry's stone ("STUCK: the goods train's cars come by full of stone"). So grain rarely reaches the
mill, and flour comes 3 at a time at 99 and 120. On main before the plank fix, the stall was 14.0 min, just under the
band. The plank fix moved the path into this, so the miss is noise from that change. The weak spot is real, though:
one goods train sharing one hopper between grain and stone on a long line. The second hopper only comes with the goods engine, which is the very
research that's stuck, so the line can't get out of it by itself. It belongs with routing and economy work (cars per
cargo, or a second goods train), or with a play-through choice to add a hopper earlier, not with the bridge.

**The bridge fix walks four more seeds into the same trap.** On 0–40, 17 of 41 seeds now order the bridge at about
minute 15 instead of waiting for a planks card. Four of them (9, 15, 17, 21) then miss the research stall band, each
on Goods engine waiting on flour, with "STUCK: … full of stone" (or grain) after the quarry opens. Seed 49 has the
same mechanism. A 5-minute wait still leaves 9 and 21 failing (15 and 17 pass), so the wait doesn't fix it. These
are new misses compared with main's 0–40, which had none.

## Proof

Sweeps with `npm run balance:sweep`. "Before" is main's 0–200 sweep, dispatcher off, from the planks report:
7 seeds miss (53, 74, 75, 91, 106, 176: City by 90 and planks gap; 49: research stall).

| seeds | main | this branch (`BRIDGE_ORDER_WAIT` = 3) |
|---|---|---|
| 53, 74, 75, 91 (dispatcher off and on) | City 93, gap 47.7: miss City by 90 and planks gap | **ok**: City 73, gap 35.0–39.2 |
| 106, 176 (dispatcher on; off on main: same lines) | same as above | **ok**: City 73, gap 35.0 / 39.2 |
| 49 | stall 24.0 (flour): miss | unchanged (same path): miss |
| 0–40 (dispatcher off) | 0 misses (the planks report's 0–200) | **4 misses**: 9, 15, 17, 21, research stall 24.0–49.9 min (flour, above) |
| 9, 15, 17, 21 (dispatcher on) | — | the same 4 misses, identical lines |
| 0, 7, 8 | ok | ok, BANDS identical to main |

Dispatcher on and off give identical BANDS lines on every seed I ran in both modes. I didn't finish a 0–200 sweep on
the final version: I stopped the first one (on the no-wait version) after seeds 7 and 8 missed, and ran out of time.

**Net:** the six City seeds are fixed, but 0–40 goes from 0 misses to 4, all in the Goods engine flour trap. Land this
together with a fix for that trap, not alone.

`npx vitest run src/play`: 22 files passed, 6 skipped (96 tests passed). `npm run typecheck` and `npm run lint`: clean.
