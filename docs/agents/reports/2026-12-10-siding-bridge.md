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

## Follow-up: the Goods engine flour trap (double-heading)

**Verdict: a player can get out, so this is the play-through's choice, not a game issue.** A classic engine pulls 4
cars. Once the quarry opens, the play-through's goods train wants flatbed, flatbed, hopper (farm), van (mill), hopper
(quarry), and the quarry's hopper is the one left off. So one hopper carries grain and stone, and the Goods engine
research (6 planks + 6 flour) waits on flour. But the player has spare engines in the toy box: Routes' present at 43.5
and a reward card's engine at about 80 on these seeds, or 6 planks at the workshop. The game sums the pulls of a train's
engines (`load`, `src/game/engines.ts`), so two classic engines pull 8. The engine card's "Too heavy: … Add an engine
or take a car off" message points the player to it.

**Fix (`src/play/balance.test.ts` only): `doubleHeadFor`.** The player puts a second engine at the front of the goods
train when all of these hold:
- the research has waited `DOUBLE_HEAD_WAIT` = 3 minutes on a good;
- a car the one engine leaves off carries that good, or carries what an industry makes it from (the hopper carries
  grain, which the mill turns into flour);
- the extra engine and cars can be had now, from the box or the workshop's yard.

The train takes the left-off cars only up to the one the research needs: the hopper, not the two coaches after it.
Taking the coaches too cost 8 planks the yard didn't have on seeds 15 and 17, and put the second engine off by 40
minutes. The train goes through the same make-and-recompose path as before, with the game's prices, so no state is
written. The second engine goes back to the box when the goods engine is learned. `BALANCE_NODOUBLE=1` turns it off.
The log line is `DOUBLE-HEAD: the research waits on flour, …`.

It fires on 36 of 41 seeds (0–40), always for flour and the quarry's hopper, at minute 80–160. So main has the same
trap too; on main's paths the stall just stays under 15 minutes.

### Proof (after merging origin/main at 9c81fde; branch head 9bc75fa)

| sweep | main (9c81fde) | branch, bridge fix only (af90846, from the section above) | branch + double-heading |
|---|---|---|---|
| 0–40, dispatcher off | 0 misses | 4 misses (9, 15, 17, 21) | **1 miss: seed 17** (stall 51.9, Goods engine, flour) |
| 0–40, dispatcher on | 0 misses (BANDS identical to off) | 4 misses (9, 15, 17, 21, from the section above) | **1 miss: seed 17** (BANDS identical to off on all 41) |
| 49, 53, 74, 75, 91, 106, 176 (dispatcher off) | 49 misses the stall band; 53–176 miss City by 90 (the 0–200 sweep) | 49 misses | **all ok**: 49 stall 16.3 (exempt); 53, 74, 75, 91, 106, 176 City 73 |

- Seeds 9, 15 and 21 pass. Their longest stall is now 16–17 minutes on Junctions or Goods engine, with planks short,
  which the band exempts as the plank famine. Seed 49 is the same (16.3).
- **The other bands move as well.** More seeds' longest stall is now the plank famine (exempt): 0, 3, 6, 15, 16, 21,
  26, 28, 32, 34, 35, 37 and 40, among others. On seed 3 it went from 10.6 to 25.4 minutes, on seed 35 from 10.6 to
  52.0. The second hopper costs 3 planks, and an 8-car train runs a slower lap. City comes the same or earlier (several
  at 68), and coins at 180 are mostly up. No band is newly missed apart from seed 17. Still, the plank famine
  exemption now covers more seeds than before, and that's worth knowing when the planks economy is next looked at.
- **Seed 17 still misses.** The Goods engine waits from 122 to 174, for two reasons:
  1. The yard holds only 1–2 planks from 120 to 160, so the second hopper (3 planks) can't be made until minute 160.
  2. After that the two hoppers still bring no grain. On that line the quarry is the stop just before the farm on the
     way to the mill, so both hoppers fill with stone at the quarry and pass the farm full. The mill stays empty from
     125 to 180.

  A player could set the quarry's stop to "Only drop" while the research waits on flour. The engine card's stop
  actions are per stop, so stone would stop for that time. The play-through doesn't do that yet: the time box ran out.
  It's a play-through choice, not a game issue, and the next thing to try for this seed. A small game change would also
  cover it, without the player having to know the trick: a hopper could prefer the good the research is waiting on
  when it has a choice of loads.

**Net:** on 0–40, main has no misses and this branch has one (seed 17), with the dispatcher off and on. The six City
seeds and seed 49 are fixed. By the "zero new misses" bar it isn't ready to land until seed 17 is dealt with. 0–200
not run.

`npx vitest run src/play`: 22 files passed, 6 skipped (96 tests), run on the first version of this fix (before the
hopper-only change). `npm run typecheck` and `npm run lint`: clean on the current code.

## Second follow-up: feeding the research first, and stalls against main (head aba3b47)

Asked for: no new misses against main on 0–40 (dispatcher off and on), and no seed's longest stall more than about
5 minutes worse than main's, exempt or not. **Not reached.** Where it stands:

**What changed in the play-through (`src/play/balance.test.ts`):**
- `starved()`: a good the research waits on is *starved* when the industry that makes it has none of it and none of
  its input, and a stop that gives the input sits full (the mill empty, the farm at 12 grain). Seeds 3 and 35
  double-headed 3 minutes into the Goods engine with the mill holding flour. The hopper's 3 planks and the longer lap
  then left the research short of planks 15 and 40 minutes longer. Both triggers now wait for starved, and seeds 3
  and 35 are back to main's stall exactly (10.6).
- `doubleHeadFor`: after 3 starved minutes (`DOUBLE_HEAD_WAIT`).
- `feedFirst`: after 5 starved minutes (`FEED_FIRST_WAIT`). The stops whose goods ride in the input's cars (the
  quarry) are set to "Only drop". A car of the input still holding those goods is emptied (its card's Empty). The
  input loads at every visit again (not only the one `unstick` chose), and `unstick` leaves it so. All set back once
  the research has the good. `BALANCE_NOFEEDFIRST=1` turns it off. It never pauses the stops that make the starved
  good: a first version paused the sawmill while the research waited on planks, and seed 3's stall went to 106.

**Sweep, 0–40, dispatcher off.** Longest stall per seed, only where one is >5 min worse than main or misses:

| seed | main | bridge fix only (flour rules off) | first double-heading (9bc75fa) | now (aba3b47) |
|---|---|---|---|---|
| 3 | 10.6 | 10.6 | 25.4 | 10.6 |
| 4 | 10.5 | 16.6 | 14.7 | 16.4 |
| 8 | 12.9 | 12.9 | 11.9 | **25.6** |
| 9 | 19.0 | **24.0 miss** | 16.3 | 16.3 |
| 13 | 10.2 | 10.2 | 12.4 | **19.3** |
| 15 | 9.0 | **40.4 miss** | 17.1 | **42.2 miss** |
| 17 | 14.2 | **49.9 miss** | **51.9 miss** | **37.0 miss** |
| 20 | 9.7 | 14.9 | 14.9 | 14.9 |
| 21 | 19.0 | **24.0 miss** | 16.3 | 16.3 |
| 22 | 9.3 | 19.7 | 11.7 | 19.7 |
| 23 | 13.1 | 13.1 | 11.9 | **25.5** |
| 27 | 10.5 | 16.6 | 14.7 | 16.4 |
| 28 | 12.4 | 12.4 | 39.1 | 12.4 |
| 32 | 6.8 | 23.6 | 23.6 | 23.6 |
| 35 | 10.6 | 10.6 | 52.0 | 10.6 |
| 37 | 11.7 | 11.7 | 36.8 | 11.7 |
| 38 | 10.3 | 15.7 | 11.7 | 12.3 |

The other 24 seeds are within 5 minutes of main in every column. "Now": 2 misses (15, 17), 21 seeds with main's stall
exactly.

**Read it this way:**
1. **The bridge fix alone already makes five seeds' stalls more than 5 min worse** (4, 20, 22, 27, 32; 32 goes from
   6.8 to 23.6), besides the four flour misses. None of the flour rules touch those five. The 5-minute bar needs a
   look at the bridge fix's own wait (`BRIDGE_ORDER_WAIT` = 3), or the bar for them, not only the flour.
2. **The flour rules fix 9 and 21** (16.3, under main's 19.0), **and keep 3, 28, 35, 37 at main's** (the first
   double-heading's regressions are gone). **They make 8, 13 and 23 worse by 7–12 min**, and 15 still misses.
3. **Seed 17's real cause is the line's stop order, not the stone.** With the quarry paused, the hopper loads 3 grain
   at the farm at 137.1. At 138.0 it runs through the mill's depot at full speed and drops nothing: the track passes
   the mill several times a lap, but the line (`mill → town → … → farm → quarry and back`) stops there only once, as
   stop 0. Flour comes once a lap. The player choice that fits is to add a mill stop just after the farm while flour is
   starved (the line sheet's stops). I didn't write it in the time box. It isn't a game issue: the game lets the
   player add the stop.

**Not run:** the dispatcher-on sweep on aba3b47 (on every earlier version, on and off gave identical BANDS), and
`src/play` on the final code (aba3b47). Typecheck and lint: clean.

**Recommendation:** don't land as is. The next steps, in order:
1. Seed 17: the mill stop after the farm while flour is starved.
2. Seeds 8, 13, 23: see which of feedFirst and doubleHeadFor moves them (`BALANCE_NOFEEDFIRST=1` /
   `BALANCE_NODOUBLE=1` on those three).
3. Seeds 4, 20, 22, 27, 32: these come from the bridge fix.

## Third follow-up: the mill stop, the plank-spare rule, and the bridge order (head 5104cfd)

Same bar (0–40, dispatcher off and on, no new misses against main, no longest stall >5 min worse than main's). **Still
not reached;** stopped at the 90-minute box as asked.

**Changes since aba3b47 (`src/play/balance.test.ts`):**
- **feedFirst, step 1:** while the research's good is starved and its input's cars come by loaded with something
  else, the player also adds the maker's stop, then the school's, straight after each of the giver's stops (farm →
  mill → school). It starts after 2 starved minutes (`FEED_FIRST_WAIT`). A version without the "loaded with something
  else" condition also fired for planks (a sawmill stop after each forest stop). That made 13 seeds worse, so it
  isn't kept.
- **doubleHeadFor, step 2:** the second engine goes on only when the yard keeps its spare (`WORKSHOP_SPARE`, 7
  planks) after paying for the cars. Seeds 8, 13 and 23 had put the hopper's 3 planks in with the yard at 6. With
  this rule they're within 5 min of main (8 and 13 exactly main's, 23 at 12.1). Runs with each rule off confirmed it
  was the second engine, not feedFirst, on 8 and 13.
- **The bridge order, step 3:** the bridge is ordered only while the research isn't short of planks
  (`BALANCE_BRIDGE_ANYTIME=1`: as before). **It changes nothing on 0–40.** Seventeen seeds still order at about
  minute 15, when no research is waiting on planks. See the bridge seeds below for why.

**Sweep, 0–40 (dispatcher off and on: BANDS identical on all 41).** Longest stall, where any column is >5 min worse
than main or misses:

| seed | main | bridge fix only | now (5104cfd) |
|---|---|---|---|
| 4 | 10.5 | 16.6 | 16.4 |
| 9 | 19.0 | 24.0 miss | 15.7 |
| 15 | 9.0 | 40.4 miss | **26.6 miss** |
| 17 | 14.2 | 49.9 miss | **26.2 miss** |
| 20 | 9.7 | 14.9 | 14.9 |
| 21 | 19.0 | 24.0 miss | 15.7 |
| 22 | 9.3 | 19.7 | 19.7 |
| 27 | 10.5 | 16.6 | 16.4 |
| 32 | 6.8 | 23.6 | 23.6 |
| 38 | 10.3 | 15.7 | 12.1 |

Main: 0 misses. Now: 2 misses (15, 17), and 7 seeds >5 min worse (4, 15, 17, 20, 22, 27, 32). 22 of 41 have main's
stall exactly. Against the bridge fix alone, the flour rules turn 4 misses into 2 and make no stall worse.

**Seeds 15 and 17: where the time goes now.** Seed 17: the flour is starved from 122, the stops are set at 127, and
the hopper's last stone is emptied at 135 (its card's Empty works only while the train stands). Grain first reaches
the mill at 142, and flour then comes 3 a lap from the one hopper, until 148. The second engine and hopper can't be
had: the yard holds 2 planks from 110 to 180, as the towns take every plank. A player on that map with one hopper and
2 planks has no quicker way to 6 flour that I could find. Main's path for this seed doesn't hit the trap at all,
because its cards and choices differ from minute 4. Seed 15 is the same story (5 planks in the yard).

**The bridge seeds (4, 20, 22, 27, 32) are path effects, not a plank fight.** On these seeds the bridge fix's run
splits from main's at the reward cards in minutes 4–5, before any bridge order. The stall that grows is a later
research, mostly the Goods engine, which the branch reaches earlier. On seed 4 it reaches it at 137 against main's
168, so main's wait there is cut off by minute 180. Seed 32's grows on Quarries, from 95. None of them is waiting on
planks the bridge took, which is why ordering it only when the research isn't short of planks changes nothing. Making
these five pass the 5-minute bar means taking the bridge fix out (`BALANCE_BRIDGE_ORDER_WAIT`-style tuning moved
seeds 7 and 8 before, see above), or judging them by the bands rather than by main's exact stall.

**Checks:** typecheck and lint are clean. `npx vitest run src/play` on 5104cfd: 96 passed, 46 skipped.

**Where it stands:** the City seeds (53, 74, 75, 91, 106, 176) and the flour trap on 9, 21 and 49 are fixed. Two
flour misses are left (15, 17), with no player move found that fits a 2-plank yard. Five seeds' stalls are 6–17 min
longer than main's from the bridge fix's path, not from planks it takes. Whether to land a partial version is the
lander's call. Two partial versions are possible:
- the bridge fix with the flour rules: 2 misses, 7 seeds slower;
- the flour rules alone, without the bridge fix: not swept on its own; the six City seeds would miss again.
