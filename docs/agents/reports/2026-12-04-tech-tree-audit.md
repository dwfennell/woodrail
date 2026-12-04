# Tech tree audit: every card, its payoff, its gate and its price (2026-12-04)

Asked for by the user: "Let's do an audit of our tech tree ... look at each card and make sure things make sense. I
wonder if we want to adjust the cost/requirements as well of some of them." It's read against what the user has said
before: money is tight early and too easy late, and the game lacks an arc (specs `2026-11-28-late-game-coin-sinks.md`
and `2026-11-28-game-arc.md`). Audited at `b33f33a`. This is a report only: no game code was changed.

## How it was measured

- **The cards**: all 127 rows of `BLUEPRINTS` (`src/game/blueprints.ts`). Prices are what a school takes, so tier-3
  coins are already doubled by `TIER3_COINS` (except Quarries and Mines, `CITY_FIRST`). Every tier-3 card also
  requires "a school beside a city".
- **What each gives**: traced to the code through `THING_RULES`, places.ts, yards.ts, upgrades.ts and the earlier
  feature audit (`2026-11-29-feature-audit.md` on `claude/feature-audit-2026-11-29`). Since that audit, yard machines
  (Loading kits, Big cranes), engine top-ups (Engine shed, Fuel stop), the dead signal kits, the shipyard's tools line
  and the Observatory and Diesel text have all been fixed. Those cards are OK here.
- **Ready (PT)**: the minute the card could be researched (`canResearch`: needs learned, requires met) in the balance
  play-through. It's the median of three 300-minute runs (`BALANCE=1 BALANCE_MINUTES=300`, seeds 2027, 3 and 11), using
  a temporary per-minute probe that wasn't committed. ">300" means not by minute 300. **Learned PT** is the median
  minute the play-through's player learned it. It learns only 14–16 cards in 300 minutes, so it measures the early game.
- **Learned (user)**: the exact minute the user learned each card in their own game (seed 770187, 2.2 h to 13.8 h:
  every report and reference map of it in the repo), read from the "Learned …!" lines of the saved journal. 126 of 127
  were learned. The one never learned is Metro. Caveat: some rows were added during that game (Roads, the town
  places, Halts), so their minute marks when they appeared as much as when the user chose them.
- **Income**: the play-through earns 500–1 000 coins an hour after hour 2 (LATE 519, 741 and 911 an hour on the three
  seeds). The user earned about 1.5 k an hour at 2–4.5 h, 2.9 k at 5–6.5 h, 4.4 k at 6.5–8.5 h, and 9–20 k an hour
  after that (coin-sinks spec §1). At 828 min they had 88 300 coins in hand.

## The picture

![The tech tree by branch, each card at the minute the user learned it](2026-12-04-tech-tree-audit.svg)

`2026-12-04-tech-tree-audit.svg`: one lane per branch. Each card sits at the minute the user learned it. Fill shows
the tier (1 green, 2 blue, 3 purple), the ring shows this audit's verdict (red req, orange cost, blue text, brown
place), and the lines are `needs`. The grey band is the play-through's 300 minutes. What it shows:

- **Two speeds.** The user learned 36 cards in the first 5 h, then 90 in the next 9 h, most of them in bursts once
  coins stopped mattering: 25 cards between 600 and 680 min, about 4 a minute of income. Late, the tree is something
  you sweep, not climb.
- **Wide, not deep.** 70 of 127 cards are needed by nothing. The longest chain is 7. The Leisure and Town life lanes
  are fans of leaves off Town hall and Park.
- **The red rings are early.** Barges, Goods engine and Diesel sit in hours 2–4, asking for goods (iron, flour) that
  nothing in their chain makes yet.

## Summary

| Verdict | Cards | What it means |
| --- | ---: | --- |
| OK | 82 | It does what it says, the text is true, and the gate and price fit |
| req | 15 | A requirement or need is wrong: a good asked for before its maker (11), a requirement that asks nothing (Circus, Roads), or the wrong order (Car carrier) |
| cost | 22 | Too cheap for its payoff (Smithy), a grind for little (Metro, Hospital), the early pinch (5 tier-2 cards), or planks-only late cards that could pull the chains (11) |
| text | 13 | The card says more, or other, than the code does |
| place | 8 | The wrong branch, or a prerequisite that makes no sense |

A card can have more than one verdict, so the counts add to more than 127. **No card is unreachable**, and none is
circular: `tech.test.ts` "every requirement can be met" and `blueprints.test.ts` "no loops" hold, and Circus's
two-towns fix is in. But that guard only checks a maxed-out progress. **It can't see a card whose goods nobody can
make yet**, which is this audit's biggest finding.

### The headline numbers

- **Late coins are pocket change.** All 127 cards cost 26 460 coins together (tier 2: 6 540, tier 3: 19 920). The
  user learned 64 cards after hour 8 for 15 910 coins, about an hour of their income then. No card cost the user more
  than **13 minutes** of income when they learned it: University at 332 min was the dearest. Every card after hour 8
  cost them under 3 minutes. In the play-through, the same tier-3 prices are 30–90 minutes of income. **Coins can't be
  the late gate without breaking the slow player.** Made goods can.
- **The early pinch is real, and research is in it.** The play-through's coins in hand fall to 85 at minute 105
  (seed 2027) as Goods engine's 80 is paid, and sit at 184–472 from minute 30 to 120. The first tier-2 cards a new
  player takes (Routes 60, Mills 40, Warehouses 80, Carpentry 60, Goods engine 80) all fall in hours 1–2.
- **Goods before their maker.** 11 cards ask, at research or at build, for iron, flour or tools that no card in their
  chain makes. The worst is **River barges**: ready about minute 72, but the first tug needs 4 iron, and iron needs a
  Foundry at City ★. The user learned it at 131 min and Foundry at 366, so the card was useless for four hours. That
  may be why "Float goods down the river" goes undone.
- **Stalls in the play-through:** 55 min on Goods engine's goods (seed 2027: planks shared with towns), 58 min on
  Foundry (seed 3: 9 of 10 coal while the mine's coal went to towns), and 13.5 min on Signal boxes (seed 11).

## Top 10 recommended changes

In order of value for the user's three complaints (early pinch, easy late money, no arc) and for players' trust in
the cards. Each lands with the play-through, the balance sweep at 180 and 300 minutes, and the tree tests.

1. **No good before its maker (req, plus a guard test).** Eleven cards ask for a good that no card in their `needs`
   makes: Electricity (10 iron, and its power station 6 iron, with seven cards hanging off it), Lift bridge (iron),
   Shipyards (iron, and its ships need tools), Bank, Funfair and Stadium (iron in their town places), Goods engine and
   Diesel (flour, before Mills), plus Barges (#2). The player sees a card ready, picks it, and the school waits with
   nothing to say why. **Fix:** add the maker to `needs` (Electricity + Foundry, Lift bridge + Foundry, Shipyards +
   Smithy, Goods engine and Diesel + Mills), or change the good (Bank, Funfair and Stadium places: stone, not iron).
   **Guard:** a test in `blueprints.test.ts` that every good a card's research asks for, and every good its things
   and places cost, is made by a card among its needs, or is stone on a card that needs a City. A new card can't slip
   past it.
2. **River barges without iron (req, text).** The tug costs 20 planks + 4 iron. Make it 24 planks, so barges work
   from about minute 72, where the card unlocks, as an early second way to carry goods. That's the river goal the user
   says they never do. The blurb says "tugs with barges to buy": they're built at the boatyard, so say "to build".
3. **Late research asks for made goods (cost, arc).** Eleven tier-3 cards take planks only, so late research is a coin
   sweep. Ask for the goods of the chains in their own needs (the table below): tools for Grab cranes and Tool works,
   furniture for University (adding Carpentry to its needs), bricks for Glassworks, cheese for Ice cream, bread for
   Funfair, and so on. That gives the unused chains a buyer, which is the arc spec's "deeper goods" aim. The late gate
   becomes logistics (trains to the school from several industries), not coins that late players have plenty of. Coins
   stay as they are, so the slow player's pace doesn't change.
4. **Fewer coins for the first tier-2 cards (cost, early pinch).** Routes 60 → 30, Mills 40 → 20, Warehouses 80 → 50,
   Carpentry 60 → 30, Goods engine 80 → 40: 150 coins back in hours 1–2, where the play-through holds 85–300. Check it
   against the coin-sinks spec's target (coins in hand at least 150 from minute 20).
5. **Smiles past the cap (cost).** Seven places give +1 😊 but a town counts four (`MAX_SMILES`). The four tier-2 ones
   (Park 60, Fire station 100, Police 100, Sports field 100) fill it, so Hospital (tier 3, 300 coins), and the 😊 of
   Swimming baths and Clock tower, do nothing in that town. **Fix:** Hospital and Clock tower each raise their town's
   cap by one (to 6 with both), so the tier-3 places are an upgrade, not a duplicate. Their tiles say so.
6. **Visitor places don't stack: say so (text).** A town's best visitor place counts (`visitorFactor`). Theatre (×2
   all year) makes Beach, Sailing club, Golf, Cinema and Funfair pointless in its town, and every tile still says "×2".
   Each card and tile should say "a town's best visitor place counts: build different ones in different towns". Making
   them stack would mint coins, which the late game has too many of.
7. **Circus: 3 places at City size (req).** "2 places at Town size" is met long before its College in a city (the
   play-through has two Towns by minute 40–100), so it asks nothing. A touring circus wants a line of cities: 3 places
   at City size. The play-through reaches that by about minute 120–245, and the user's game long before 806.
8. **Car carrier after Car factory (req, place).** Today the wagon comes a step before the factory that makes its
   cargo, so it carries nothing until a University. Car factory: needs Foundry (was Car carrier). Car carrier: needs
   Car factory, tier 2 (a wagon), 4 planks + 120 coins.
9. **College and Study hall say what they do (text, req).** College's "research 2× as fast" halves only study time
   (45 or 90 s) once the goods are in, and the goods take 10–60 minutes. Its real value is the College in a city that
   16 cards need. Blurb: "Schools by towns become colleges: lessons are studied twice as fast once their goods are in,
   and a college in a city teaches the hard lessons." Study hall needs Farming for no reason: it should need nothing.
10. **Four cards in the right place (place).** Telegraph: Learning → Track, beside Signal boxes. Clockmaker: Crafting →
    Learning. Scenery kit: needs nothing (not Carpentry and its 50 planks delivered). Fun track: needs Bridges only.
    Turntable controls (an 80-coin card for one tap) folded into Turntable and roundhouse, with old saves keeping it
    learned through `RENAMED`.

### Proposed prices and requirements for those

Coins are those a school takes (tier 3 already doubled). Only the changed parts are shown.

| Card | Now | Proposed | Item |
| --- | --- | --- | --- |
| `electricity` | needs mines, college | needs mines, college, **foundry** | 1 |
| `lift-bridge` | needs bridges, harbours | needs bridges, harbours, **foundry** | 1 |
| `shipyards` | needs harbours, barges | needs harbours, barges, **smithy** | 1 |
| `goods-engine` | needs tank | needs tank, **mills**; coins 80 → **40** | 1, 4 |
| `diesel` | needs tank | needs tank, **mills** | 1 |
| Bank place | 300🪙 5🪨 3⛓ | 300🪙 **8🪨** | 1 |
| Funfair place | 240🪙 6🪵 3⛓ | 240🪙 **9🪵** | 1 |
| Stadium place | 500🪙 10🪨 3⛓ | 500🪙 **14🪨** | 1 |
| Tug (boatyard) | 20🪵 4⛓ | **24🪵** | 2 |
| `toolworks` | 10🪵 600🪙 | 6🪵 **12 tools** 600🪙 | 3 |
| `cranes3` | 12🪵 400🪙 | 8🪵 **8 tools** 400🪙 | 3 |
| `clockmaker` | 20🪵 10⛓ 300🪙 | 10🪵 6⛓ **6 tools 6 furniture** 300🪙 | 3 |
| `toys` | 12🪵 520🪙 | 8🪵 **8 furniture 6 paint** 520🪙 | 3 |
| `glassworks` | 12🪵 400🪙 | 6🪵 **12 bricks** 400🪙 | 3 |
| `foundry2` | 12🪵 520🪙 | 6🪵 **12⛓** 520🪙 | 3 |
| `car-factory` | 12🪵 440🪙 | 6🪵 **12⛓** 440🪙 | 3 |
| `quarries2` | 12🪵 400🪙 | 6🪵 **20🪨** 400🪙 | 3 |
| `mines2` | 12🪵 440🪙 | 6🪵 **20 coal** 440🪙 | 3 |
| `ice-cream` | 10🪵 400🪙 | 6🪵 **8 cheese** 400🪙 | 3 |
| `funfair` | 6🪵 360🪙 | 4🪵 **10 bread** 360🪙 | 3 |
| `university` | 14🪵 600🪙; needs college | 8🪵 **10 furniture** 600🪙; needs college, **carpentry** | 3 |
| `routes` | 4🪵 60🪙 | 4🪵 **30🪙** | 4 |
| `mills` | 6🪵 6 grain 40🪙 | 6🪵 6 grain **20🪙** | 4 |
| `warehouses` | 8🪵 80🪙 | 8🪵 **50🪙** | 4 |
| `carpentry` | 7🪵 60🪙 | 7🪵 **30🪙** | 4 |
| Hospital, Clock tower | +1 😊 (cap 4) | +1 😊 **and the town's cap +1** | 5 |
| `circus` | 2 places at Town size | **3 places at City size** | 7 |
| `car-factory` | needs car-carrier | needs **foundry** | 8 |
| `car-carrier` | t3 college, needs foundry, 6🪵 320🪙 | **t2**, needs **car-factory**, 4🪵 **120🪙** | 8 |
| `study-hall` | needs farming | needs **nothing** | 9 |
| `telegraph` | Learning | **Track** | 10 |
| `clockmaker` | Crafting | **Learning** | 10 |
| `scenery` | needs carpentry | needs **nothing** | 10 |
| `fun-track` | needs bridges, scenery | needs **bridges** | 10 |
| `turntable-controls` | its own card, 4🪵 80🪙 | **folded into `turntable`** | 10 |

What to check when it's built: the play-through and its goal guard (Barges' tug must now be reached by the player's
path, or allowlisted with a reason), `npm run balance:sweep` at 180 (bands) and at `BALANCE_MINUTES=300` (late band),
`tech.test.ts` and `blueprints.test.ts` with the new goods guard, the save corpus (moved and folded rows), and
`e2e:affected` for the research board.

## Also worth doing (not in the top 10)

- **Smithy is too cheap for its payoff:** 10 iron + 120 coins for every wagon holding 5, not 3. Coins 120 → 400.
- **Metro, never learned in 13.8 h:** research iron 40 → 20, and the blurb names the coal power station it needs.
- **Text, still open from the 11-29 audit:** Big stations (points at both ends; dropped from the tray means
  passengers only), Breakdown crane (Re-rail does it for free), Crossing gates (looks: every crossing holds vans),
  cocoa's price (0), Roads (towns joined by road grow faster). The locked-tile words for `coalDug` and `ironCast` are
  missing in `research-text.ts`'s `needToDo`, so Mines II and Foundry II read "60 coalDug (n so far)".
- **Roads' "a place at Village size"** is met by minute 4–5. Drop it.
- **Electric engine** needs a University though Electricity needs a College. Its school could be College.
- **Tank wagons** brings an oil well and a water pump: Industry fits it better than Trains.

## Gaps and dead ends

- **70 leaves.** Most cards give one thing and nothing builds on them. The arc's wonder stems (Summit: Rack, Tunnels;
  Flyer: Express, Routes; Bridge: Viaduct, Harbours, Glassworks) and item 3's made-goods prices turn some into roads.
  Every food and craft product is still an end good.
- **No rate upgrades for the newer chains:** dairy, orchard, sugar, bakery, creamery, brickworks and glassworks have
  no "II", while the first six industries each have two or three. Fine while those chains have no pull. Add them with
  the arc's specialties, when they're needed.
- **No workshop upgrade.** The workshop builds every train car and industry, and the play-through waits on it ("cars
  for the goods train", idle stretches). A "Workshop II: builds 1.5× as fast" at tier 2 would pay off in hours 1–3.
- **Expected but missing (all planned in the arc spec):** steel and the steelworks, sand and the sand pit, parts and
  the engine works.
- **Dead ends that pay nothing back:** Turntable controls (a tap), Double three-way (one piece), Paint your trains
  (looks, by design). Fine as cheap leaves. Only Turntable controls is worth folding (#10).

## Every card

"Ready (PT)": median minute it could be researched in three 300-minute play-throughs. "Learned PT / user": the
play-through's median minute (— if it never did), and the minute the user learned it in their game. Prices are what
a school takes: 🪵 planks, 🪨 stone, ⛓ iron, 🪙 coins.

### Track

| Card | Gives | Tier | Price (research) | Requires | Ready (PT) | Learned PT / user | Verdict | Finding and suggested change |
| --- | --- | --- | --- | --- | ---: | ---: | --- | --- |
| `switches` Switches (key) | Switch, Y switch | 1 | 3🪵 | — | 1 | 7 / 6 | OK | — |
| `bridges` Bridges and ramps (key) | Ramps, bridges, risers | 1 | 10🪵 | — | 1 | 9 / 28 | OK | — |
| `junctions` Junctions and loops (key) | Crossings, wye, three-way, double track, balloon loops | 1 | 6🪵 | needs switches | 7 | 156 / 33 | OK | — (the play-through learns it late only because its one line never needs it) |
| `signal-boxes` Signal boxes | Signal box, lever frame | 2 | 4🪵 80🪙 | needs routes | 44 | 202 / 133 | OK | — |
| `tunnels` Tunnels | Tunnel mouth, short tunnel mouth | 2 | 12🪵 120🪙 | needs bridges | 10 | — / 106 | OK | — (a Summit stem) |
| `engine-shed` Engine shed | Engine shed, water tower, coal stage, water crane, coalin… | 2 | 10🪵 100🪙 | needs junctions | 157 | — / 116 | OK | — (the topping-up the 11-29 audit asked for is in: `TOPPED_UP`) |
| `turntable` Turntable and roundhouse | Turntable, roundhouse, transfer table | 2 | 12🪵 160🪙 | a place at Town size; needs engine-shed | >300 | — / 147 | OK | Fold Turntable controls into it (#10) |
| `double-three-way` Double three-way | Double three-way | 2 | 6🪵 60🪙 | needs junctions | 157 | — / 149 | cost | A whole row for one piece. Minor: fold it into Slips, or leave it |
| `slips` Slips | Single slip, double slip | 2 | 8🪵 120🪙 | needs junctions, routes | 157 | — / 44 | OK | — |
| `turntable-controls` Turntable controls | Tap a road to turn a turntable to it | 2 | 4🪵 80🪙 | needs turntable | >300 | — / 196 | cost, place | An 80🪙 row for one tap. Fold it into Turntable and roundhouse (#10) |
| `landscaping` Landscaping | Lower hills (Add land card) | 2 | 6🪵 200🪙 | a place at City size; needs bridges | 68 | — / 194 | OK | — |
| `big-stations` Big stations | Two-platform station, grand terminus | 2 | 6🪵 120🪙 | a place at Town size; needs stations | >300 | — / 643 | text | The blurb doesn't say the second road needs points at both ends, or that one dropped from the tray takes passengers only (11-29 audit, still open) |
| `fun-track` Fun track | Train lift, loop-the-loop, buffer stop with a lamp | 1 | 5🪵 | needs bridges, scenery | >300 | — / 671 | place | Needs Scenery kit, which needs Carpentry (50 planks delivered): a train lift behind a furniture chain. Needs Bridges only (#10) |
| `viaduct` Stone viaduct | Stone viaduct | 3 | 10🪵 12🪨 320🪙 | a school beside a city; needs bridges, quarries | 98 | — / 322 | OK | — (a Bridge stem) |
| `lift-bridge` Lift bridge | Lift bridge | 3 | 10🪵 8⛓ 360🪙 | a school beside a city; needs bridges, harbours | >300 | — / 643 | req | Asks 8 iron (research and kit), and Foundry isn't among its needs (#1). Add Foundry, or ask stone |
| `rack` Mountain railway | Rack, short rack, rack engine, lookout halt | 2 | 8🪵 120🪙 | a place at Town size; needs bridges, tank | 96 | — / 195 | OK | — (a Summit stem) |
| `metro` Metro | Metro stop, metro train | 3 | 10🪵 40⛓ 800🪙 | a place at City ★ size; a school beside a city; needs tunnels, electricity | >300 | — / never | cost | The one card the user never learned in 13.8 h. Research 40 iron, the stop 25 iron and 600🪙, the train 15 iron and 400🪙, and it runs only with a coal power station. Research iron 40 → 20, and the blurb names the power station |

### Trains

| Card | Gives | Tier | Price (research) | Requires | Ready (PT) | Learned PT / user | Verdict | Finding and suggested change |
| --- | --- | --- | --- | --- | ---: | ---: | --- | --- |
| `tank` Tank engine (key) | Tank engine (Trains tab) | 1 | 4🪵 | — | 1 | 96 / 107 | OK | — |
| `goods-engine` Goods engine | Goods engine (Trains tab) | 2 | 6🪵 6flour  80🪙 | 200 loads moved; needs tank | 96 | 126 / 244 | req, cost | Asks 6 flour, and Mills isn't among its needs (#1). The 80🪙 falls in the second hour's pinch (#4). The play-through waits 55 min on its goods (seed 2027) |
| `diesel` Diesel | Diesel (Trains tab) | 2 | 7🪵 8flour  120🪙 | a place at Town size; needs tank | 96 | — / 193 | req | Asks 8 flour, and Mills isn't among its needs (#1) |
| `breakdown` Breakdown crane | Breakdown crane | 2 | 8🪵 120🪙 | needs goods-engine, cranes1 | 126 | — / 557 | text | Trains only derail when track is moved under them, and the engine card's Re-rail does the same for free. Honest blurb ("the toy way to put a train back on") |
| `tankers` Tank wagons | Tank wagon, oil well, water pump | 2 | 6🪵 120🪙 | needs dairy | >300 | — / 540 | place | Brings an oil well and a water pump, which are industries, and needs Dairy. Minor: Industry would be a better branch |
| `reefer` Cold van | Cold van | 2 | 4🪵 100🪙 | needs creamery | >300 | — / 545 | OK | — |
| `mail` Sorting van | Sorting van | 2 | 6🪵 140🪙 | needs post-office | >300 | — / 557 | OK | — |
| `electric` Electric engine | Electric engine (Trains tab) | 3 university | 20🪵 10⛓ 200🪙 | a University; needs diesel, electricity | >300 | — / 561 | req | The engine needs a University, but Electricity only needs a College. Its iron comes through Electricity, which gets Foundry in #1. Minor: school college |
| `brake-vans` Brake vans | Caboose | 1 | 4🪵 | needs tank | 96 | — / 193 | OK | — |
| `fuel-stop` Fuel stop | Fuel station | 2 | 5🪵 60🪙 | needs diesel | >300 | — / 354 | OK | — |
| `boilers` Better boilers | Every engine 1.1× as fast | 2 | 6🪵 150🪙 | 400 loads moved; needs goods-engine | 126 | — / 323 | OK | Cheap (150🪙) for every engine 1.1×, but earned by 400 loads moved. Fine |
| `car-carrier` Car carrier | Car carrier | 3 college | 6🪵 320🪙 | a College in a city; needs foundry | >300 | — / 645 | req, place | A wagon for cars, learned a University step before the Car factory that makes them: nothing to carry (#8) |

### Logistics

| Card | Gives | Tier | Price (research) | Requires | Ready (PT) | Learned PT / user | Verdict | Finding and suggested change |
| --- | --- | --- | --- | --- | ---: | ---: | --- | --- |
| `routes` Signals and routes (key) | Routes on the engine card | 2 | 4🪵 60🪙 | needs switches | 7 | 43 / 41 | OK, cost | Key and right. Its 60🪙 falls in the pinch (#4) |
| `warehouses` Warehouses (key) | Warehouse | 2 | 8🪵 80🪙 | needs routes | 44 | — / 50 | OK, cost | 80🪙 in the pinch (#4) |
| `sidings` Sidings | More tracks at industries | 2 | 6🪵 120🪙 | needs warehouses, junctions | >300 | — / 66 | OK | — |
| `cranes1` Quicker cranes (key) | Cranes load in 0.45 s | 1 | 4🪵 | — | 1 | 71 / 129 | OK | — |
| `cranes2` Two-arm cranes | Cranes load in 0.3 s | 2 | 7🪵 80🪙 | 200 loads moved; needs cranes1 | 72 | — / 467 | OK | — |
| `cranes3` Grab cranes | Cranes lift two at once | 3 university | 12🪵 400🪙 | a place at City ★ size; a University; needs cranes2, smithy | >300 | — / 562 | cost | Planks only, at City ★ and a University. Ask tools (#3) |
| `loading-kits` Loading kits | Log loader, grain elevator, drop hopper, goods shed | 1 | 5🪵 | needs cranes1 | 72 | — / 438 | OK | — (yard machines are real now: `yard-machines.ts`) |
| `big-cranes` Big cranes | Gantry, magnet and harbour cranes, conveyor, wagon tipper… | 3 college | 10🪵 400🪙 | a College in a city; needs cranes2, mines | >300 | — / 589 | OK | — (real now, 2×) |
| `lift-load` Lift and load | Warehouses: 3× room, 2× loading | 3 | 10🪵 440🪙 | a school beside a city; needs warehouses, cranes2 | >300 | — / 530 | OK | — |

### Industry

| Card | Gives | Tier | Price (research) | Requires | Ready (PT) | Learned PT / user | Verdict | Finding and suggested change |
| --- | --- | --- | --- | --- | ---: | ---: | --- | --- |
| `harvesters` Harvesters (key) | Forest yard | 1 | 5🪵 | — | 1 | 102 / 31 | OK | — |
| `harvesters2` Harvesters II | Forest yards 1.5× as fast | 2 | 6🪵 80🪙 | 100 logs cut; needs harvesters | 102 | — / 122 | OK | — |
| `harvesters3` Harvesters III | Forest yards twice as fast | 3 college | 10🪵 400🪙 | 400 logs cut; a College in a city; needs harvesters2 | >300 | — / 336 | OK | — |
| `sawmills` Sawmills (key) | Sawmill | 2 | 8🪵 40🪙 | — | 1 | — / 98 | OK | — |
| `sawmills2` Sawmills II | Sawmills 1.5× as fast | 2 | 7🪵 80🪙 | 100 planks sawn; needs sawmills | >300 | — / 119 | OK | — |
| `sawmills3` Sawmills III | Sawmills twice as fast | 3 college | 12🪵 400🪙 | 400 planks sawn; a College in a city; needs sawmills2 | >300 | — / 438 | OK | — |
| `quarries` Quarries (key) | Quarry | 3 | 8🪵 6flour  80🪙 | a school beside a city; needs mills | 75 | 98 / 250 | OK | — (key; a City's first, coins not doubled) |
| `quarries2` Quarries II | Quarries 1.5× as fast | 3 college | 12🪵 400🪙 | 60 stone cut; a College in a city; needs quarries | >300 | — / 443 | cost | Planks only. Ask stone (#3) |
| `brickworks` Brickworks | Brickworks | 3 college | 12🪵 360🪙 | a College in a city; needs quarries, mines | >300 | — / 387 | OK | Bricks still have few buyers: grand stages and the Summit. The arc's ★★ specialty is the fix |
| `mines` Mines | Mine | 3 | 6🪵 10🪨 160🪙 | 20 stone delivered; a school beside a city; needs quarries, goods-engine | 163 | 176 / 336 | OK | — |
| `foundry` Foundry | Foundry | 3 | 10🪨 10coal  480🪙 | a place at City ★ size; a school beside a city; needs mines | 176 | — / 366 | OK | The play-through waits 58 min with 9 of 10 coal (seed 3): coal goes to towns first. A balance note, not the card's |
| `mines2` Mines II | Mines 1.5× as fast | 3 college | 12🪵 440🪙 | 60 coal dug; a College in a city; needs mines | >300 | — / 461 | cost | Planks only. Ask coal (#3) |
| `foundry2` Foundry II | Foundries 1.5× as fast | 3 college | 12🪵 520🪙 | 40 iron cast; a College in a city; needs foundry | >300 | — / 671 | cost | Planks only. Ask iron (#3) |
| `car-factory` Car factory | Car factory | 3 university | 12🪵 440🪙 | 20 iron delivered; a University; needs car-carrier | >300 | — / 672 | req, cost | Needs Car carrier, the wrong way round (#8). Planks only: ask iron (#3) |

### Food

| Card | Gives | Tier | Price (research) | Requires | Ready (PT) | Learned PT / user | Verdict | Finding and suggested change |
| --- | --- | --- | --- | --- | ---: | ---: | --- | --- |
| `farming` Farming (key) | Farm yard, hopper, fields | 1 | 6🪵 | — | 1 | 16 / 67 | OK | — |
| `farming2` Farming II | Farm yards 1.5× as fast | 2 | 6🪵 80🪙 | 60 grain grown; needs farming | 115 | — / 650 | OK | — |
| `mills` Mills (key) | Mill, van | 2 | 6🪵 6grain  40🪙 | needs farming | 16 | 39 / 95 | OK, cost | 40🪙 in the pinch (#4) |
| `mills2` Mills II | Mills 1.5× as fast | 2 | 8🪵 100🪙 | 60 flour ground; needs mills | 160 | — / 649 | OK | — |
| `dairy` Dairy farm | Dairy farm, milk tank wagon | 2 | 10🪵 80🪙 | a place at City size; needs farming | 68 | — / 527 | OK | — |
| `orchard` Orchards | Orchard | 2 | 8🪵 60🪙 | a place at City size; needs farming | 68 | — / 626 | OK | — |
| `bakery` Bakery | Bakery | 2 | 12🪵 120🪙 | needs mills, dairy | >300 | — / 527 | OK | — (no town needs bread yet: the arc's ★ specialty) |
| `creamery` Creamery | Creamery | 2 | 10🪵 140🪙 | needs dairy | >300 | — / 534 | OK | — (as bakery) |
| `juice` Juice works | Juice works | 2 | 8🪵 120🪙 | needs orchard | >300 | — / 646 | OK | — (as bakery) |
| `sugar` Sugar beet | Sugar beet field | 2 | 6🪵 80🪙 | a place at City size; needs farming | 68 | — / 534 | OK | — |
| `jam` Jam kitchen | Jam kitchen | 2 | 10🪵 160🪙 | needs juice, sugar | >300 | — / 675 | OK | — (as bakery) |
| `ice-cream` Ice cream factory | Ice cream factory | 3 college | 10🪵 400🪙 | a College in a city; needs reefer, orchard | >300 | — / 649 | cost | Planks only. Ask cheese (#3) |
| `fishing` Fishing boats | A catch of fish with every boat | 3 college | 8🪵 320🪙 | a College in a city; needs harbours | >300 | — / 334 | OK | — |
| `chocolate` Chocolate factory | Cocoa with every boat | 3 college | 10🪵 440🪙 | a College in a city; needs harbours, dairy | >300 | — / 647 | text | Cocoa still has no price, so cocoa left at a harbour earns 0 (11-29 audit). Minor |

### Crafting

| Card | Gives | Tier | Price (research) | Requires | Ready (PT) | Learned PT / user | Verdict | Finding and suggested change |
| --- | --- | --- | --- | --- | ---: | ---: | --- | --- |
| `carpentry` Carpenter's bench (key) | Carpenter's yard, furniture | 2 | 7🪵 60🪙 | 50 planks delivered | 28 | 82 / 325 | OK, cost | 60🪙 in the pinch (#4) |
| `joinery` Joinery | Carpenters 1.5× as fast | 2 | 6🪵 140🪙 | 30 furniture delivered; needs carpentry | >300 | — / 493 | OK | — |
| `paint` Dye works | Flower field, dye works | 2 | 8🪵 120🪙 | a place at City size; needs farming | 68 | — / 328 | OK | — |
| `glassworks` Glassworks | Glassworks | 3 | 12🪵 400🪙 | a place at City ★ size; a school beside a city; needs brickworks | >300 | — / 480 | cost | Planks only. Ask bricks (#3). Glass has one buyer, the Cathedral (arc: sand, jars, ★★★) |
| `toys` Toy workshop | Toy workshop | 3 university | 12🪵 520🪙 | 20 furniture delivered; a University; needs carpentry, paint | >300 | — / 487 | cost | Planks only. Ask furniture and paint (#3) |
| `scenery` Scenery kit | Castle gate, train wash, weighbridge, track cleaner, line… | 1 | 5🪵 | needs carpentry | 83 | — / 529 | place | Decorations gated on Carpentry (50 planks delivered). Needs nothing (#10) |
| `paint-trains` Paint your trains | Your own colours (an engine's paint shop) | 2 | 6🪵 120🪙 | needs paint | >300 | — / 493 | OK | — |
| `smithy` Smithy | Wagons hold 5 | 3 college | 10⛓ 120🪙 | a College in a city; needs foundry, carpentry | >300 | — / 410 | cost | 10 iron + 120🪙 for wagons that hold 5, not 3 (two thirds more on every wagon), plus tools. The cheapest big payoff in the tree. Coins 120 → 400 |
| `toolworks` Tool works | Smithies 1.5× as fast | 3 university | 10🪵 600🪙 | 30 tools delivered; a University; needs smithy | >300 | — / 588 | cost | Planks only. Ask tools (#3) |
| `clockmaker` Clockmaker | The clock by Pause: 2× | 3 college | 20🪵 10⛓ 300🪙 | a College in a city; needs smithy, college | >300 | — / 486 | cost, place | Planks and iron. Ask tools and furniture (#3). A game-speed clock in Crafting: Learning fits better (#10) |

### Learning

| Card | Gives | Tier | Price (research) | Requires | Ready (PT) | Learned PT / user | Verdict | Finding and suggested change |
| --- | --- | --- | --- | --- | ---: | ---: | --- | --- |
| `study-hall` Study hall | Tier-1 study 2× at any school | 1 | 4🪵 | needs farming | 16 | — / 123 | req, place | Needs Farming for no reason. It saves 10 s a tier-1 lesson, and there are 15 of them. Needs nothing (#9) |
| `college` College | Research 2× at a town's school | 2 | 10🪵 120🪙 | 10 blueprints learned; needs routes | 90 | — / 126 | text | "Research 2× as fast" only halves study time (45 s or 90 s) once the goods are in, and the goods take 10–60 min. Its real job is the College in a city that 16 cards need. Say both (#9) |
| `reading-room` Reading room | Schools collect for the next research too | 2 | 6🪵 120🪙 | needs college | >300 | — / 174 | OK | — |
| `telegraph` Telegraph | Signal boxes reach along the wires, and call trains home | 2 | 6🪵 120🪙 | needs signal-boxes | 202 | — / 166 | place | Signal-box wiring under Learning. Move it to Track, beside Signal boxes (#10) |
| `electricity` Electricity | Colour-light signals | 3 college | 10⛓ 10coal  480🪙 | a College in a city; needs mines, college | >300 | — / 516 | req | Asks 10 iron (and the power station 6 iron), and Foundry isn't among its needs. Seven cards hang off it (#1) |
| `university` University | Tier-3 research: a third fewer goods | 3 college | 14🪵 600🪙 | 20 blueprints learned; a College in a city; needs college | >300 | — / 332 | cost | Planks only. Ask furniture, and add Carpentry to its needs (#3) |
| `wind` Wind farm | Wind turbine (Industries tab, on a hilltop) | 3 college | 16🪵 6⛓ 320🪙 | a College in a city; needs electricity | >300 | — / 602 | OK | — (iron through Electricity once #1 is done) |
| `radio` Radio mast | Radio mast (Industries tab, in a town) | 3 college | 16🪵 6⛓ 300🪙 | a College in a city; needs electricity | >300 | — / 604 | OK | — (as wind) |
| `observatory` Observatory | Observatory | 3 | 14🪵 10⛓ 600🪙 | a school beside a city; needs university, foundry | >300 | — / 479 | OK | — (the rocket line is gone) |

### Town life

| Card | Gives | Tier | Price (research) | Requires | Ready (PT) | Learned PT / user | Verdict | Finding and suggested change |
| --- | --- | --- | --- | --- | ---: | ---: | --- | --- |
| `town-hall` Town hall | Town hall (built from a town's card) | 2 | 4🪵 80🪙 | a place at City size | 68 | — / 337 | OK | — |
| `post-office` Post office | Post office, mail van | 2 | 10🪵 120🪙 | a place at Town size; needs routes | 44 | — / 152 | OK | — |
| `fire-station` Fire station | Fire station (on a town's card) | 2 | 4🪵 100🪙 | needs town-hall | >300 | — / 616 | OK | — (stone for its place: a City has a quarry by then) |
| `police` Police station | Police station (on a town's card) | 2 | 4🪵 100🪙 | needs town-hall | >300 | — / 622 | OK | — |
| `hospital` Hospital | Hospital (on a town's card) | 3 | 6🪵 300🪙 | a school beside a city; needs college, town-hall | >300 | — / 618 | cost | +1 😊 like Fire station or Police, at 3× the coins, and nothing at all in a town that already has four (`MAX_SMILES`) (#5) |
| `bank` Bank | Bank (on a town's card) | 3 | 6🪵 400🪙 | a school beside a city; needs warehouses, town-hall | >300 | — / 338 | req | Its place needs 3 iron, and Foundry isn't among its needs. The user learned Bank at 338 min and Foundry at 366. Ask stone for the place (#1) |
| `museum` Museum | Museum (on a town's card) | 3 | 6🪵 400🪙 | a school beside a city; needs university, town-hall | >300 | — / 619 | OK | — |
| `clock-tower` Clock tower | Clock tower (on a town's card) | 3 | 6🪵 10⛓ 300🪙 | a school beside a city; needs foundry, town-hall | >300 | — / 614 | OK | Its 😊 does nothing at the cap (#5). Its 3× clock is the real payoff |

### Leisure

| Card | Gives | Tier | Price (research) | Requires | Ready (PT) | Learned PT / user | Verdict | Finding and suggested change |
| --- | --- | --- | --- | --- | ---: | ---: | --- | --- |
| `park` Park and bandstand | Park (on a town's card) | 2 | 4🪵 60🪙 | needs town-hall | >300 | — / 620 | OK | — |
| `beach` Beach and pier | Beach (on a town's card) | 2 | 4🪵 120🪙 | needs stations, park | >300 | — / 656 | text | Visitor places don't stack: a town's best one counts (`visitorFactor`). Nothing says so (#6) |
| `sports-field` Sports field | Sports field (on a town's card) | 2 | 4🪵 100🪙 | needs park | >300 | — / 660 | OK | — |
| `swimming` Swimming baths | Swimming baths (on a town's card) | 3 | 6🪵 300🪙 | a school beside a city; needs park, electricity | >300 | — / 651 | text | Doesn't stack (#6), and its 😊 does nothing at the cap (#5) |
| `stadium` Football stadium | Stadium (on a town's card) | 3 | 10🪵 20🪨 600🪙 | a school beside a city; needs sports-field, stations | >300 | — / 677 | req | Its place needs 3 iron, and Foundry isn't among its needs. Minor: ask stone (#1) |
| `golf` Golf course | Golf course (on a town's card) | 3 | 6🪵 400🪙 | a school beside a city; needs park, bank | >300 | — / 702 | text | Doesn't stack (#6) |
| `cinema` Cinema | Cinema (on a town's card) | 3 | 6🪵 300🪙 | a school beside a city; needs electricity, park | >300 | — / 660 | text | Doesn't stack (#6) |
| `theatre` Theatre | Theatre (on a town's card) | 3 | 6🪵 360🪙 | a school beside a city; needs college, stations, park | >300 | — / 657 | text | Doesn't stack (#6). ×2 all year makes Beach, Sailing, Golf and Funfair pointless in its town |
| `circus` Circus | Circus cages (Trains tab, Wagons) | 3 college | 16🪵 400🪙 | 2 places at Town size; a College in a city; needs goods-engine, first-class | >300 | — / 806 | req | "2 places at Town size" is always met long before its College in a city, so it asks nothing. Make it 3 places at City size (#7) |
| `funfair` Funfair | Funfair (on a town's card) | 3 | 6🪵 360🪙 | a school beside a city; needs park, bakery | >300 | — / 661 | req, cost | Its place needs iron, and Foundry isn't among its needs (#1). Planks only: ask bread (#3) |
| `sailing` Sailing club | Sailing club (on a town's card) | 3 | 6🪵 300🪙 | a school beside a city; needs harbours, park | >300 | — / 662 | text | Doesn't stack (#6) |

### Water and air

| Card | Gives | Tier | Price (research) | Requires | Ready (PT) | Learned PT / user | Verdict | Finding and suggested change |
| --- | --- | --- | --- | --- | ---: | ---: | --- | --- |
| `harbours` Harbours | Harbour, rowing boats | 3 | 30🪵 20🪨 300🪙 | a school beside a city; needs warehouses, bridges | >300 | — / 295 | OK | — (30 planks + 20 stone is a real haul for the Bridge stem. Fine) |
| `dock-sheds` Dock sheds | Dock sheds (on a harbour's card) | 3 college | 6🪵 160🪙 | a College in a city; needs harbours | >300 | — / 341 | OK | — |
| `barges` River barges | River landing, boatyard (tugs and barges built from plank… | 2 | 6🪵 120🪙 | needs routes, cranes1 | 72 | — / 131 | req, text | Ready at about minute 72, but the first tug needs 4 iron, and iron needs Foundry (City ★). The user had it at 131 min and Foundry at 366: four hours of a card that can't build a boat. The blurb says "to buy"; they're built (#2) |
| `shipyards` Shipyards | Shipyard | 3 | 12🪵 10⛓ 320🪙 | a school beside a city; needs harbours, barges | >300 | — / 386 | req | Asks 10 iron, and its ships need tools. Neither Foundry nor Smithy is among its needs (#1) |
| `ferry` Train ferry | Ferry slip, train ferry | 3 | 12🪵 10⛓ 320🪙 | a school beside a city; needs shipyards, junctions | >300 | — / 463 | OK | — (once Shipyards gets Smithy in #1) |
| `lighthouse` Lighthouse | Lighthouse | 3 | 8🪵 10🪨 160🪙 | a school beside a city; needs harbours | >300 | — / 678 | OK | — |
| `cargo-ships` Cargo ships | Cargo ships at every harbour | 3 | 10🪵 10⛓ 400🪙 | a school beside a city; needs shipyards | >300 | — / 454 | OK | — (the any-good, full-price balance question belongs to the coin-sinks spec) |
| `airport` Airport | Airport, planes | 3 university | 30🪵 20⛓ 600🪙 | 400 carried; a University; needs electricity, harbours | >300 | — / 516 | OK | — (iron through Electricity once #1 is done) |
| `airship` Airship | Airship mast | 3 university | 20🪵 400🪙 | a University; needs airport | >300 | — / 523 | OK | — |

### Passengers

| Card | Gives | Tier | Price (research) | Requires | Ready (PT) | Learned PT / user | Verdict | Finding and suggested change |
| --- | --- | --- | --- | --- | ---: | ---: | --- | --- |
| `passengers` Passengers (key) | Coach | 1 | 6🪵 | — | 1 | 18 / 37 | OK | — |
| `halts` Halts | Country halt, mountain station, harbour station, platform | 1 | 6🪵 | needs passengers | 19 | 63 / 663 | OK | — |
| `dining` Dining car (key) | Dining car (Trains tab) | 1 | 4🪵 | 20 carried; needs passengers | 28 | — / 128 | OK | — |
| `first-class` First class | First-class coach (Trains tab) | 2 | 6🪵 120🪙 | 60 carried; needs dining | >300 | — / 153 | OK | — |
| `stations` Busy stations | More people at stations | 2 | 8🪵 160🪙 | 100 carried; needs first-class | >300 | — / 464 | OK | — |
| `double-decker` Double-decker | Double-decker coach (Trains tab) | 2 | 8🪵 200🪙 | 160 carried; needs stations | >300 | — / 592 | OK | — |
| `express` Express engine | Express engine (Trains tab) | 2 | 10🪵 240🪙 | 250 carried; needs double-decker | >300 | — / 592 | OK | — (a Flyer stem) |
| `sleeper` Night sleepers | Sleeper coach (Trains tab) | 3 | 10🪵 520🪙 | 400 carried; a school beside a city; needs express | >300 | — / 596 | OK | — |
| `observation` Observation car | Observation car (Trains tab) | 2 | 8🪵 200🪙 | 200 carried; needs first-class, bridges | >300 | — / 663 | OK | — |

### Roads

| Card | Gives | Tier | Price (research) | Requires | Ready (PT) | Learned PT / user | Verdict | Finding and suggested change |
| --- | --- | --- | --- | --- | ---: | ---: | --- | --- |
| `roads` Roads | Roads tab: 2🪙 a square | 2 | 2🪵 60🪙 | a place at Village size; needs passengers | 19 | — / 806 | req, text | "A place at Village size" is met by minute 4–5, so it asks nothing: drop it. Say that towns joined by road grow a bit faster |
| `road-crossings` Crossing gates | Level crossing, gated crossing, zebra crossing | 2 | 2🪵 40🪙 | needs roads | >300 | — / 812 | text | "Gates that close the road when a train comes": every crossing already holds vans and buses, so the gates are looks. Say so |
| `road-bridges` Road bridges | Road bridge and ramps (Roads tab) | 2 | 3🪵 80🪙 | needs roads, bridges | >300 | — / 808 | OK | — |
| `vans` Delivery vans | A van at a station joined by road to a town off the line | 2 | 4🪵 150🪙 | needs roads, warehouses | >300 | — / 810 | OK | — |
| `buses` Buses | Bus stop (Industries tab, Stations): beside a station, a … | 2 | 3🪵 120🪙 | needs vans, halts | >300 | — / 810 | OK | — |
