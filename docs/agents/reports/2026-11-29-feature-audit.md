# Feature audit: what everything does in Game mode (2026-11-29)

Asked for after the user placed a Conveyor (Big cranes, tier 3) and asked "does this do anything?" In Game mode it
doesn't. This audit covers every research row (`src/game/blueprints.ts`, 127 rows), every thing they unlock
(`THING_RULES`, `src/game/things.ts`), every Game-mode tray item (`src/ui/tray-catalogue.ts`), every kit
(`src/track/kits.ts`), and the civic places, treats, liveries, stickers and grand-project rewards. Each was classed by
reading the code that uses it, not its text. Audited at `d8fb663`. Report only: no game code changed.

Classes:

- **a**: a real gameplay effect.
- **b**: a partial or weak effect, or text that says more than the code does.
- **c**: looks only, while its text, price or research promises function.
- **d**: looks only, and honestly decoration.
- **e**: broken or unreachable: can't be placed, never unlocks, a dead workshop row, or a gate that can't be met.

"R" is the research cost; the thing's own cost follows the semicolon. 🪵 planks, 🪨 stone, ⛓ iron, 🪙 coins (tier-3
coins are already doubled by `TIER3_COINS`).

## Summary

| Class | Rows | Of what |
| --- | ---: | --- |
| a: real | 109 | most of the game: every industry chain, every rate upgrade, every engine and coach, every civic and leisure place, the grand rewards |
| b: partial or overclaimed | 15 | the shipyard's ungated builds; glass and bricks with almost no buyers; the dropped two-platform station and terminus; the metro's power; crates and the workshop list; non-stacking visitors and the smile cap; four overclaiming texts (observatory, diesel, breakdown crane, theatre) |
| c: looks only, promises function | 17 | the **10 cargo machines** (Loading kits, Big cranes), the 5 engine services (water, coal, fuel), the track cleaner, Crossing gates |
| d: honest decoration | 14 | the engine shed, roundhouse, loop-the-loop, castle gate, lamp buffer, weighbridge, train wash, station clock, whistle post, zebra crossing, treats, liveries, stickers, Paint your trains |
| e: broken or unreachable | 4 | the signal gantry, semaphore and colour-light kits (no tray entry, yet still made at the workshop and given in crates), and the Signal's dead 2🪵 workshop row |

These are rows of the tables below (159 in all). A row that groups things of one kind (four halts, seven smiling
places, five treats, ten liveries) counts once. No gate in the 127 research rows is unreachable.

**Worst offenders**

1. **Big cranes** (t3, a College in a city, 10🪵 + 400🪙): all six things it brings are scenery in Game mode, and
   their cards promise loading ("A belt that loads goods onto trains"). **Loading kits** (t1) is the same with four
   more machines, though its research blurb is honest ("to dress your yards").
2. **Engine services**: Engine shed (100🪙) and Fuel stop (60🪙) sell kits that make trains stop for 3 s and give
   nothing back. There's no water, coal or fuel in the game. It's research with negative value.
3. **Signal skins**: Junctions promises a signal gantry and Electricity a colour-light signal. Neither can be placed in
   Game mode (no tray entry), and the colour-light look is free on every Signal from the start. Their workshop rows
   still take planks and iron, and town-growth crates still hand them out.
4. **Shipyard**: its card offers Cargo ship and Train ferry with no research check, so a player can spend 30⛓ and
   tools on a ship before Cargo ships is learned, and it does nothing. Ships also need tools, which only a Smithy
   makes, and none of the three water rows says so or requires it.
5. **Reward crates** (`crateFor`) draw from every known thing, including all of the above: "2 Conveyors, 1 Signal
   gantry" is a possible town-growth reward.

**The two-platform station** (details below). Upgraded in place from a town's station card, it's a real bigger
station: two trains board and unload goods at once. Dropped from the tray, it's a **halt**: a passenger-only stop of
the nearest town within 23 squares, and goods trains run through. **The user's one** stands between Dimbleby (9.0
squares) and Rookhurst (8.5), so it's a stop of **Rookhurst**, which the player can't tell. All four of its ends are
unjoined, so no train can reach it and it does nothing. It's named "Rookhurst station" on routes, beside the town's own
"Rookhurst". The second platform does let two trains stop at once (measured: twice the boardings, both goods trains
emptied together). But it only helps if the player lays points at both ends to make a passing loop, and nothing says
so.

**Top recommendations** (details and effort under Recommendations):

1. Make the cargo machines real **yard machines**: joined to an industry's, warehouse's or station's yard track, a
   machine speeds the crane for the goods it suits, 2× for Big cranes and 1.5× for Loading kits. It's throughput, not
   coins.
2. **Name and label every extra stop**: which town it serves, or why it serves none. Give it a name of its own and a
   name board (the user's request).
3. Drop the dead signal-skin rows and the Signal's dead workshop row. Gate the colour-light look on Electricity, so
   that promise comes true.
4. Gate the shipyard's builds on their research, and say the ships need tools.
5. Keep looks-only things out of reward crates.
6. "Topped up" engines: a water, coal or fuel stop gives that engine 1.1× for 2 minutes. Or say "for looks" and leave
   it.

## Kits and stations

| Item | From | Cost | Class | What it really does in Game mode | Proposed fix |
| --- | --- | --- | --- | --- | --- |
| Conveyor (`kit-cargo-conveyor`) | Big cranes (t3, College) | R 10🪵 400🪙; 6🪵 | c | Its Sandbox role, `loader-grain`, is dropped in Game mode (`syncIndustries(w, true)`, src/game/world.ts:221). It has no depot and no `stop`, so trains run straight through. Card: "A belt that loads goods onto trains" (src/ui/piece-info.ts:148) | **Rec:** yard machine: crates (planks, furniture, bread, toys…) 2× |
| Gantry crane | Big cranes | 8🪵 | c | As above (`loader-planks` dropped). Card: "lifts goods on and off" | **Rec:** yard machine: stone, iron, planks 2× |
| Magnet crane | Big cranes | 8🪵 | c | As above. Card: "A crane with a magnet for iron" | **Rec:** yard machine: iron and ore 2× (mine, foundry, smithy, car works) |
| Harbour crane | Big cranes | 8🪵 | c | As above. Card: "Lifts goods between ships and trains" | **Rec:** beside a harbour or landing: its train-side crane 2× |
| Wagon tipper | Big cranes | 6🪵 | c | `unloader` dropped. Card: "Tips wagons over to empty them" | **Rec:** yard machine, unloading only: coal, ore, stone 2× |
| Coal chute | Big cranes | 5🪵 | c | `loader-coal` dropped. Card: "Pours coal into hoppers" | **Rec:** yard machine, loading: coal 2× |
| Log loader | Loading kits (t1) | R 5🪵; 5🪵 | c | `loader-log` dropped. The research blurb is honest ("Loaders to dress your yards"); the card says "Loads logs onto trains" | **Rec:** yard machine: logs 1.5×. Or honest card text and the Lineside shelf |
| Grain elevator | Loading kits | 5🪵 | c | `loader-grain` dropped. Card: "Loads grain into hoppers" | **Rec:** yard machine: grain 1.5× |
| Drop hopper | Loading kits | 4🪵 | c | `unloader` dropped. Card: "Wagons drop their load through the floor" | **Rec:** yard machine, unloading: grain, coal, stone 1.5× |
| Goods shed | Loading kits | 6🪵 | c | `unloader` dropped. Card: "Trains load and unload goods inside" | **Rec:** yard machine: crates 1.5× (station, warehouse) |
| Water tower | Engine shed (t2) | R 10🪵 100🪙; 4🪵 | c | Steam engines halt 3 s, once a minute (`STEAM_SERVICE`, kits.ts:146; kit-stops.ts:165, 211). Engines carry no water or coal, so the stop costs time and gives nothing | **Rec:** "topped up": that engine runs 1.1× for 2 min (kit-stops already records `served`). Or say "for looks" |
| Coal stage | Engine shed | 5🪵 | c | As the water tower | As the water tower |
| Water crane | Engine shed | 3🪵 | c | As the water tower | As the water tower |
| Coaling crane | Engine shed | 5🪵 | c | As the water tower | As the water tower |
| Fuel station | Fuel stop (t2) | R 5🪵 60🪙; 5🪵 | c | Diesels halt 3 s, nothing gained. It's the research row's only thing | **Rec:** "topped up" 1.1× for diesels |
| Engine shed | Engine shed | 12🪵 | d | Two buffered roads with doors that open: a place to park. "A home for engines to rest in" is honest | — |
| Roundhouse | Turntable and roundhouse (t2) | 12🪵 | d | Three buffered stalls round a turntable | — |
| Turntable | Turntable and roundhouse | 10🪵 | a | A real deck: a tap turns it, and trains turn back at a road it isn't on (kits.ts:797) | — |
| Transfer table | Turntable and roundhouse | 8🪵 | a | A real sliding deck across three roads | — |
| Train lift | Fun track (t1) | 10🪵 | a | Carries a train up or down a level | — |
| Lift bridge | Lift bridge (t3) | R 10🪵 8⛓ 360🪙; 6🪵 2⛓ 60🪙 | a | Crosses a river at the ground and rises for boats; trains wait (lift-bridges.ts) | — |
| Loop-the-loop | Fun track | 8🪵 | d | A show: the train crawls for 5.4 s while a toy copy of it runs the loop | — |
| Buffer stop with lamp | Fun track | 2🪵 | d | The lamp lights while a train stands at it | — |
| Castle gate | Scenery kit (t1) | 8🪵 | d | The portcullis rises as a train comes | — |
| Weighbridge | Scenery kit | 4🪵 | d | Trains crawl over it at 30 mm/s (about 3.6 s lost); nothing is weighed. "Weighs the wagons as they roll over" is a description | Optional: "Trains slow down over it" |
| Train wash | Scenery kit | 5🪵 | d | Crawl at 40 mm/s, brushes spin. Nothing in the game gets dirty | — |
| Country halt, mountain station, harbour station, platform | Halts (t1) | 6/8/8/4🪵 | a | A passenger stop of the nearest town within 23 squares (`HALT_KITS`, `haltTown`, world.ts:241-307). People wait, board and get off; goods trains run through. Refused further out; reach rings show while one is held (main.ts:769) | Name and label it (Recommendation 2) |
| Lookout halt | Mountain railway (t2) | 6🪵 40🪙 | a | A hilltop stop; riders from any town pay 2× (passengers.ts:50) | — |
| Observatory | Observatory (t3) | R 14🪵 10⛓ 600🪙; 10🪵 4⛓ 120🪙 | b | A hilltop stop with fares 3× (real). But the research blurb says "The first step toward the rocket", and no rocket exists and no row needs `observatory` | Cut the rocket sentence |
| Metro stop | Metro (t3) | R 10🪵 40⛓ 800🪙; stop 10🪵 25⛓ 600🪙 | b | A stop of the town over it, with riders of its own (metro.ts). The metro train stands unless a **coal** power station is working; wind sparks don't count (engines.ts:55-66), though Wind says "a spark of power each". "The town grows over the line" is unverified | Say "needs a working power station" on the card, or count turbines in `powered()` |
| River landing, boatyard, shipyard, ferry slip | Barges / Shipyards / Train ferry | see Water | a | Kept as Game-mode depots (world.ts:221). Effects are in the Water table | — |
| Two-platform station, upgraded in place | Big stations (t2) | R 6🪵 120🪙; 10🪵 | a | Retypes the town's station (station-upgrade.ts), keeping its depot, routes and trains. Both roads board and unload goods at once (measured below). The new road starts unjoined | Say "Lay points at both ends to make it a passing loop" on the button and card |
| Two-platform station, dropped from the tray | Big stations | 10🪵 | b | A **halt**: a passenger stop on each road for the nearest town within 23 squares. It takes **no goods**. The card says only "A station on two lines" (piece-info.ts:134). On routes it's "Rookhurst station", beside the town's own "Rookhurst" | Recommendation 2. Its card should say "Passengers only: goods trains run through" |
| Grand terminus, upgraded or dropped | Big stations | 14🪵 | b | As the two-platform station, with three buffered roads, only at a line's end. Dropped, it's passengers only, with the same unclear card | As above |
| Grand Central (3 stages) | grand project | gift | a | Three through roads, a stop on each, fares 1.25× (grand.ts:244) | — |
| Signal gantry (`kit-signal-gantry`) | Junctions and loops (t1) | 6🪵 | e | No Game-mode tray entry (deliberate: kit-unlocks.test.ts:103) and not one of the Signal's styles (signal-hand.ts:39). Yet the workshop still makes it (main.ts:4345 lists every known `THING_RULES` row), crates can give 2 (rewards.ts:93), and Junctions still lists it | **Rec:** drop the row and the word in Junctions' brings |
| Semaphore signal kit | Signals and routes (t2) | 3🪵 | e | Can't be placed. Every Signal can take the semaphore look anyway (signal-hand.ts:484-499). Still made at the workshop and given in crates | **Rec:** drop the row |
| Colour-light signal kit | Electricity (t3) | 2🪵 1⛓ | e | Can't be placed. The colour-light look is free from the start, so Electricity's "brings: …colour-light signal" sells nothing. Still made at the workshop (for iron) and given in crates | **Rec:** drop the row; offer the colour-light look only once Electricity is learned |
| Signal (`piece:signal`) | Signals and routes | 2🪵 | e | A Signal is a mark, free once learned (main.ts:2596, signals spec §4). Its row has a cost and no `free`, so the workshop offers "Signal · 2🪵" that makes nothing anyone uses, and a crate can give "2 Signals" | **Rec:** `free: true` on the row |

## Track, trains, logistics, learning

| Item | From | Cost | Class | What it really does | Proposed fix |
| --- | --- | --- | --- | --- | --- |
| Switch, Y switch | Switches (t1) | R 3🪵; 3🪵 | a | Real pieces | — |
| Ramps, bridges, risers, underpass | Bridges and ramps (t1) | R 10🪵; 1-5🪵 | a | Real pieces; an underpass digs itself | — |
| Three-ways, crossings, crossover, split, wye, double track, balloon loops | Junctions and loops (t1) | R 6🪵; 2-5🪵 | a | Real pieces (the gantry: above) | — |
| Signal box, lever frame | Signal boxes (t2) | R 4🪵 80🪙; 4/2🪵 | a | A tap works the points and signals within 400 mm (lineside.ts:18, prop-hand.ts:441) | — |
| Tunnel mouths | Tunnels (t2) | R 12🪵 120🪙; 1-2🪵 20-30🪙 | a | Lines go under hills (`game.setTunnels`, main.ts) | — |
| Double three-way | t2 | R 6🪵 60🪙; 6🪵 | a | Real piece | — |
| Single slip, double slip | Slips (t2) | R 8🪵 120🪙; 5-6🪵 | a | Real pieces | — |
| Turntable controls | t2 | R 4🪵 80🪙 | a | A tap on a road turns the deck to it (interaction.ts:4561) | — |
| Landscaping | t2, a City | R 6🪵 200🪙 | a | Lower hills from Add land, priced by height (landscaping.ts) | — |
| Stone viaduct | t3 | R 10🪵 12🪨 320🪙; 4🪵 4🪨 30🪙 | a | A long bridge on four arches | — |
| Rack, short rack, rack engine | Mountain railway (t2) | R 8🪵 120🪙; 3🪵 20🪙 / 2🪵 10🪙 | a | Only the rack engine (2 cars, 0.7×) climbs a rack | — |
| Metro train | Metro (t3) | 6🪵 15⛓ 400🪙 | b | As the metro stop: stands without a coal power station | As the metro stop |
| Tank engine | t1 | R 4🪵 | a | Pulls 3, starts in half the time (engines.ts:25) | — |
| Goods engine | t2, 200 loads | R 6🪵 6 flour 80🪙 | a | Pulls 8 at 0.8× | — |
| Diesel | t2, a Town | R 7🪵 8 flour 120🪙 | b | Pulls 6 at 1.2× (real). "Drives as well backwards" means nothing: every engine runs at the same speed either way (sim.ts:2575) | Drop the clause |
| Electric engine | t3, University | R 20🪵 10⛓ 200🪙 | a | 6 at 1.4× with a spark, speed 1 without | — |
| Breakdown crane | t2 | R 8🪵 120🪙; 8🪵 | b | Works (economy/breakdown.ts). But trains derail only when the player moves track under them (sim.ts:915), and the card's Re-rail and Remove do the same for free | Honest text ("the toy way to put a train back on"), or the crane keeps the train's route where Re-rail stops it |
| Tank wagon, oil well, water pump | Tank wagons (t2) | R 6🪵 120🪙; car 3🪵, wells 160-220🪙 | a | The only car for oil and water; towns buy both | — |
| Cold van | t2 | R 4🪵 100🪙; 4🪵 | a | The only car for ice cream | — |
| Sorting van | t2 | R 6🪵 140🪙; 5🪵 | a | Mail turns to post on the move (economy.ts:3851) | — |
| Caboose, bay caboose | Brake vans (t1) | R 4🪵; 2🪵 | a | 1.1× at a train's tail | — |
| Better boilers | t2, 400 loads | R 6🪵 150🪙 | a | Every engine 1.1× | — |
| Car carrier | t3, College | R 6🪵 320🪙; 3🪵 2⛓ | a | The only car for cars, though there's nothing to carry until the Car factory (University) | Card: "for the Car factory's cars" |
| Signals and routes | t2 | R 4🪵 60🪙 | a | Signal marks (free) and routes on the engine card | (the dead rows: above) |
| Warehouse | Warehouses (t2) | R 8🪵 80🪙; 9🪵 280🪙 | a | A routed store | — |
| Sidings | t2 | R 6🪵 120🪙 | a | A second and third track at industries (depot-tracks.ts) | — |
| Quicker cranes | t1 | R 4🪵 | a | 0.6 → 0.45 s a load (upgrades.ts:69) | — |
| Two-arm cranes | t2, 200 loads | R 7🪵 80🪙 | a | 0.3 s | — |
| Grab cranes | t3, University | R 12🪵 400🪙 | a | Two loads a lift | — |
| Lift and load | t3 | R 10🪵 440🪙 | a | Warehouses 3× room, 2 loads a lift | — |
| Study hall | t1 | R 4🪵 | a | Tier-1 study 20 → 10 s | — |
| College | t2, 10 blueprints | R 10🪵 120🪙 | a | Study 2× at a town's school | — |
| Reading room | t2 | R 6🪵 120🪙 | a | Schools collect for the next research too | — |
| Telegraph pole | Telegraph (t2) | R 6🪵 120🪙; 1🪵 | a | Chains a signal box's reach 700 mm a pole; Call home (telegraph.ts) | — |
| Power station | Electricity (t3) | R 10⛓ 10 coal 480🪙; 12🪵 6⛓ 380🪙 | a | 4 sparks while it has coal: electric engines, masts, yards at 1.5× | — |
| University | t3, 20 blueprints | R 14🪵 600🪙 | a | Tier-3 goods ×⅔; every row shown | — |
| Wind turbine | Wind farm (t3) | R 16🪵 6⛓ 320🪙; 4🪵 2⛓ 60🪙 | a | One spark each, hilltop only (not the metro: above) | — |
| Radio mast | t3 | R 16🪵 6⛓ 300🪙; 4🪵 3⛓ 120🪙 | a | With a spark, its town's riders come 1.5× as often | — |
| Clockmaker | t3, College | R 20🪵 10⛓ 300🪙 | a | 2× speed by Pause (3× with a clock tower) | — |

Gates: no `needs` cycles or missing ids across the 127 rows. Every `count` stat is collected, and all three school
landmarks are produced (landmarks.ts:162-178). No gate is unreachable.

## Industry, food, craft, water

Every industry has a tech-gated row and keeps its role in Game mode. Every good has a wagon and at least one buyer.
Every rate upgrade's factor is real, and its "brings" machine is drawn (upgrades.ts:12-25, depot-view.ts:453-530).

| Item | From | Cost | Class | What it really does | Proposed fix |
| --- | --- | --- | --- | --- | --- |
| Workshop | start | 12🪵 | a | Builds every ordered thing (crafting.ts) | — |
| School | start | 40🪙 | a | The research sink, one per town | — |
| Engine, flatbed wagon | start | 6🪵 / 3🪵 | a | Pulls; carries logs, planks, iron, fruit, bricks, flowers | — |
| Forest yard | Harvesters (t1) | R 5🪵; 5🪵 150🪙 | a | Logs by the trees in reach | — |
| Harvesters II, III | t2 / t3 | R 6🪵 80🪙 / 10🪵 400🪙 | a | 1.5× / 2×, machine drawn | — |
| Sawmill | Sawmills (t2) | R 8🪵 40🪙; 10🪵 300🪙 | a | Log → plank every 8 s | — |
| Sawmills II, III | t2 / t3 | R 7🪵 80🪙 / 12🪵 400🪙 | a | 1.5× / 2× | — |
| Quarry | Quarries (t3) | R 8🪵 6 flour 80🪙; 7🪵 180🪙 | a | Stone on hillsides; cities want it | — |
| Quarries II | t3 | R 12🪵 400🪙 | a | 1.5× | — |
| Brickworks | t3, College | R 12🪵 360🪙; 10🪵 320🪙 | b | Stone and coal → bricks. No town ever wants bricks; the only buyers are three grand stages, about 40 bricks a game (grand.ts:91, 108, 140), then boats at half | **Rec:** bricks in a city's star wants, as tools are (towns.ts:34) |
| Mine | Mines (t3) | R 6🪵 10🪨 160🪙; 10🪵 310🪙 | a | Coal and ore | — |
| Foundry | t3, City ★ | R 10🪨 10 coal 480🪙; 15🪵 480🪙 | a | Iron; City ★ wants it | — |
| Mines II, Foundry II | t3 | R 440🪙 / 520🪙 | a | 1.5× | — |
| Car factory | t3, University | R 12🪵 440🪙; 12🪵 4⛓ 420🪙 | a | Cars, carried only by car carriers. "Towns pay more for them than for anything else": a staple always pays half (12), less than wanted tools (14) | Text: "the dearest goods on the list" |
| Farm yard, hopper, fields | Farming (t1) | R 6🪵; 6🪵 90🪙 | a | Grain from fields | — |
| Farming II | t2 | R 6🪵 80🪙 | a | 1.5× | — |
| Mill, van | Mills (t2) | R 6🪵 6 grain 40🪙; 8🪵 400🪙 | a | Flour; towns want it | — |
| Mills II | t2 | R 8🪵 100🪙 | a | 1.5× | — |
| Dairy, milk tanker | t2, a City | R 10🪵 80🪙; 8🪵 180🪙 | a | Milk | — |
| Orchard | t2, a City | R 8🪵 60🪙; 6🪵 150🪙 | a | Fruit | — |
| Bakery | t2 | R 12🪵 120🪙; 10🪵 260🪙 | a | Flour + milk → bread | — |
| Creamery | t2 | R 10🪵 140🪙; 10🪵 240🪙 | a | Cheese | — |
| Juice works | t2 | R 8🪵 120🪙; 8🪵 200🪙 | a | Juice | — |
| Sugar beet | t2, a City | R 6🪵 80🪙; 6🪵 150🪙 | a | Sugar | — |
| Jam kitchen | t2 | R 10🪵 160🪙; 10🪵 260🪙 | a | Fruit + sugar → jam | — |
| Ice cream factory | t3, College | R 10🪵 400🪙; 12🪵 360🪙 | a | Milk + fruit, cold vans only. "Towns pay the most for it" is false: 20, below toys (22) and cars (24) | Text: "the most of any food" |
| Fishing boats | t3, College | R 8🪵 320🪙 | a | 3 fish a boat on the quay | — |
| Chocolate factory | t3, College | R 10🪵 440🪙; 12🪵 380🪙 | a | 3 cocoa a boat; cocoa + milk. Cocoa has no price, so leaving it at a harbour or ferry earns 0 | Give cocoa a price (3) |
| Carpenter's yard | Carpenter's bench (t2) | R 7🪵 60🪙; 7🪵 210🪙 | a | Furniture; City ★ wants it | — |
| Joinery | t2 | R 6🪵 140🪙 | a | 1.5× (its gate of 30 furniture delivered needs a City ★: slow, but met) | — |
| Flower field, dye works | Dye works (t2) | R 8🪵 120🪙; 150 / 240🪙 | a | Flowers → paint for toys, grand stages, paint coats | — |
| Glassworks | t3, City ★ | R 12🪵 400🪙; 10🪵 6🪨 300🪙 | b | Coal → glass. The only buyer is the Cathedral's stained glass (16, grand.ts:110), then boats at half. A comment promises "towns' windows" (cargo.ts:56) that no code buys | **Rec:** glass in a city's star wants (★★★). Or honest text |
| Toy workshop | t3, University | R 12🪵 520🪙; 14🪵 440🪙 | a | Planks + paint → toys | — |
| Paint your trains | t2 | R 6🪵 120🪙 | d | Your own colours, a pot of paint a coat: looks, honestly, and a real goods sink | — |
| Smithy | t3, College | R 10⛓ 120🪙; 8🪵 4⛓ 260🪙 | a | Tools; wagons hold 5 | — |
| Tool works | t3, University | R 10🪵 600🪙 | a | 1.5× | — |
| Harbour, rowing boats | Harbours (t3) | R 30🪵 20🪨 300🪙; 15🪵 10🪨 480🪙 | a | A boat every 150 s takes 6 loads at half price | — |
| Dock sheds | t3, College | R 6🪵 160🪙 | a | 30🪙 a shed, up to 3, +12 room each | — |
| River landing, boatyard | River barges (t2) | R 6🪵 120🪙; 160 / 180🪙 | a | Tugs and barges built from goods, 4 loads a barge. The blurb says "to buy": they're built | Text: "to build" |
| Shipyard | Shipyards (t3) | R 12🪵 10⛓ 320🪙; 12🪵 8🪨 360🪙 | b | Its card offers Cargo ship and Train ferry with no research check (water-controls.ts:131, yards.ts:61). A ship built before Cargo ships does nothing (harbours.ts:273), and a ferry before Train ferry has no slip. Both need tools, which only a Smithy makes, and no water row says so | **Rec:** show each build once its row is learned; say "needs tools from a smithy" |
| Ferry slip, train ferry | Train ferry (t3) | R 12🪵 10⛓ 320🪙; 10🪵 6🪨 300🪙 | a | A routed train rides abroad, sells at full price, brings goods back | — |
| Lighthouse | t3 | R 8🪵 10🪨 160🪙; 6🪵 6🪨 | a | Boats call every 75 s instead of 150 at a harbour near it | — |
| Cargo ships | t3 | R 10🪵 10⛓ 400🪙 | a | Once one is built, every harbour's boat takes 24 loads at full price. **Balance:** any good, no limit: a harbour of toys with a lighthouse buys about 528🪙 every 75 s | For the coin-sinks spec: full price only for goods a town on the map wants |
| Airport | t3, University | R 30🪵 20⛓ 600🪙; 16🪵 8⛓ 450🪙 | a | Planes take riders at 12🪙 each and leave visitors | — |
| Airship mast | t3 | R 20🪵 400🪙; 8🪵 4⛓ 250🪙 | a | Tour fares by sights in range | — |

## Town life, leisure, passengers, roads

| Item | From | Cost | Class | What it really does | Proposed fix |
| --- | --- | --- | --- | --- | --- |
| Town hall | t2, a City | R 4🪵 80🪙; 60🪙 6🪵 | a | Opens a town's Places row | — |
| Post office, mail van | t2 | R 10🪵 120🪙; 8🪵 180🪙 | a | Towns post mail; sorted post pays full | — |
| Fire station, police, hospital, park, sports field, swimming, clock tower | their rows | 60-300🪙 R; 80-240🪙 each | a | +1 😊 each: 5% fewer goods to grow (towns.ts:59). Sports field and swimming bring visitors too; the clock tower opens 3× with the Clockmaker | — |
| Smiles past four | the smiling places | — | b | `MAX_SMILES = 4` (places.ts:60): a 5th to 7th smiling place still says "+1 😊" and gives none | The tile says "(this town has the most)" |
| Bank | t3, one a map | R 6🪵 400🪙; 300🪙 5🪨 3⛓ | a | Land and lowering hills ×0.75 | — |
| Museum | t3, one a map | R 6🪵 400🪙; 300🪙 | a | Visitors ×1.5 all year | — |
| Beach, sailing club | t2 / t3 | R 120🪙 / 300🪙 | a | Visitors ×2 in summer | — |
| Stadium | t3, one a map | R 10🪵 20🪨 600🪙; 500🪙 10🪨 3⛓ | a | Visitors ×2.5, pull from every town. Fits a 2×2 lot only (places.ts:94) | Optional: "needs a big lot" on the tile |
| Golf, cinema, funfair | t3 | R 300-400🪙 | a | ×2 / ×1.5 (×2 in winter) / ×1.5 and food ×1.25 | — |
| Theatre | t3 | R 6🪵 360🪙; 260🪙 | b | Visitors ×2 all year; "from far away" isn't enforced | Text: "riders from other towns pay twice" |
| Visitor places together | all of them | — | b | Only a town's best visitor factor counts (places.ts:150). A second one still says "(×2)" | An honest tile note (not stacking, which would print coins) |
| Circus | t3, College | R 16🪵 400🪙; two cages (a gift) | a | Big top for 3 months: fares ×2 there | — |
| Coach | Passengers (t1) | R 6🪵; 4🪵 | a | 4 seats, fares by distance | — |
| Dining car, first class, double-decker | t1 / t2 | R 4-8🪵, 0-200🪙 | a | ×1.5 a train / 3 seats ×2 / 8 seats | — |
| Busy stations | t2 | R 8🪵 160🪙 | a | People come twice as often, twice as many wait | — |
| Express engine | t2 | R 10🪵 240🪙 | a | 1.5× | — |
| Night sleepers | t3 | R 10🪵 520🪙 | a | ×2.5 for stations 40 squares apart (straight line) | — |
| Observation car | t2 | R 8🪵 200🪙 | a | ×1.5 after a bridge or raised track. The flag stays with the coach, so later boarders get it too | Low priority |
| Roads | t2 | R 2🪵 60🪙; 2🪙 a square | a | The Roads tab; towns joined by road also grow a bit faster (town-life.ts:41), which the blurb doesn't say | Optional: say it |
| Crossing gates: level and gated crossings | t2 | R 2🪵 40🪙; free | c | Only a look. Every level crossing already holds vans and buses for trains (vans.ts:112, 182), but the blurb says "Gates that close the road when a train comes" | Text: "Barriers and gates for your level crossings, and a zebra crossing" |
| Zebra crossing | Crossing gates | 2🪙 a square | d | Blinking beacons; nobody crosses | — |
| Road bridges and ramps | t2 | R 3🪵 80🪙 | a | Roads over rivers and up hills | — |
| Delivery vans | t2 | R 4🪵 150🪙 | a | Goods by road to a town off the line | — |
| Buses, bus stop | t2 | R 3🪵 120🪙; free | a | A bus brings up to 4 people from a town off the line | — |
| Station clock | Scenery kit | 2🪵 | d | Its hands show the time | — |
| Whistle post | Scenery kit | 1🪵 | d | Engines whistle past it | — |
| Track cleaner | Scenery kit | 3🪵 | c | "Brushes the track clean as it runs", but nothing gets dirty, and it takes one of the engine's pulls | **Rec:** honest text ("its brushes spin: for looks"); keep it out of crates |

## Rewards, treats, liveries, tray

| Item | From | Cost | Class | What it really does | Proposed fix |
| --- | --- | --- | --- | --- | --- |
| Playground, fountain, flower clock, engine statue, street party | treats by level | 100 + 50 × treats on the map | d | Looks, plus a place's +10% pull | — |
| Liveries (10) | paint shop | 60-600🪙 | d | Recolour only ("looks only, never pay", paint-shop.ts:8) | — |
| Stickers | stickers.ts | — | d | Give nothing, by design | — |
| Great Exhibition | grand project | 400🪙 + 4 stages | a | Every town gets what it lacks for its next level | — |
| Cathedral | grand project | 450🪙 + 4 stages | a | 10% fewer goods for every town; its city's riders ×1.5 | — |
| Royal Train | grand project | 300🪙 + 3 stages | a | An engine and two royal coaches, riders ×2 | — |
| World's Fair wheel | grand project | 350🪙 + 3 stages | a | 60🪙 a game month, forever: the only income that needs no trains (small) | Watch with the coin-sinks spec |
| Growth crates (`crateFor`) | a town grows | — | b | Drawn from every known thing (rewards.ts:93), including the dead signal kits, the looks-only cargo machines, the cleaner and the 2🪵 Signal | **Rec:** leave out looks-only and dead things |
| Workshop list | the workshop card | — | b | Lists every known `THING_RULES` row (main.ts:4345), so it offers the four e rows above | Fixed by dropping those rows |

## The two-platform station

**How you get one.** Busy stations (100 riders), then Big stations (t2, 6🪵 + 120🪙, a Town) brings the two-platform
station (10🪵) and the terminus (14🪵). There are two ways to use one:

1. **Upgrade a town's station in place.** The town card has "⬆ Two-platform station · 10🪵 (moves 2 houses)"
   (station-upgrade.ts). The station piece is retyped to the kit: the same piece, the same depot, the same routes and
   lines, and any train on it stays. Its old track becomes the kit's first road, with the joints kept. Houses in the
   way move to free lots. It's still the town's station, with its goods crane and piles, now on two roads. **The
   second road starts unjoined.**
2. **Drop one from the tray (Railway kit, Stations).** It becomes a **halt** (`HALT_KITS`, world.ts:241): an extra
   passenger stop of the nearest town within `HALT_REACH`, 23 squares from the town's middle. It has a stop on each
   road and is kept linked to whichever town is nearest as it moves. People of that town wait there; riders from
   other towns get off there and pay. **It takes no goods**: goods trains run through. Further than 23 squares from
   every town it can't be put down ("Build halts within 23 squares of a town"), and reach rings show while one is
   held.

**Does a free-standing one do anything?** Only if a line reaches it. **The user's map**
(`docs/agents/reports/2026-11-29-two-platform-conveyor.txt` on `claude/gallant-carson-m0wrsu`, loaded with the game's
own `deserializeWorld` and `syncIndustries(w, true)`):

- Its platform's middle is at (0.3, −3.0) squares: **9.0 squares from Dimbleby's middle and 8.5 from Rookhurst's**. So
  it's a halt of **Rookhurst**, by half a square, though it looks like it belongs to Dimbleby.
- All four ends are **unjoined**. No train can reach it, so it does nothing.
- On a route it would be named "Rookhurst station", next to the town's own "Rookhurst". Nothing on the station
  itself or its card says which town it serves.
- The Conveyor on the same map (37.8, 9.5) is unjoined too, and has no depot, as every cargo machine in Game mode.

**Does the second platform let two trains stop at once?** Yes. Measured on a small harness layout (the game's `Sim`,
`Economy` and `attachPassengers`; each road with two straights and a turnback either side; coaches emptied as they
fill, so boarding never stops; 300 s):

| Station | Trains | Boarded | Time two trains stood at once |
| --- | ---: | ---: | ---: |
| plain town station | 1 | 989 | 0 s |
| plain town station | 2 (one road) | 1 000 | 0 s: the second waits behind |
| two-platform, upgraded | 1 | 989 | 0 s |
| two-platform, upgraded | 2 (one a road) | **1 978** | 297 s |
| two-platform, dropped (halt) | 2 | **1 978** | 297 s |

Goods (upgraded station, a flatbed of 3 planks): unloaded on road 0 and on road 1 alike, 4.5 s after the start, the
same as a plain station. Two goods trains of 2 flatbeds each, one per road: **both emptied at 8.3 s**, so each road
has its own crane. A dropped one takes no goods on either road.

**Does it help throughput?** At one busy town, yes: a second train boards or unloads while the first does, instead of
queuing behind it. On a single line it also works as a passing loop, since the routing treats a two-road stop with
points at both ends as a loop's two roads (sections.ts:438 counts the big kits as stops). But the help comes only
after the player lays points at both ends. The game never says so: the upgrade button doesn't, the card ("A station on
two lines") doesn't, and the research ("Big stations with room for more trains") doesn't. That loop wasn't measured on
a full routed layout here; the routing cases cover passing loops in general.

**Is it clear to players?** No:

1. The two ways look the same on the tray but differ a lot (the town's goods station versus a passengers-only halt).
2. A dropped one doesn't say which town it serves, or that it serves none.
3. Its route name clashes with the town's own station.
4. Nothing says the second road needs points.
5. A comment in things.ts:194 still says big stations are "looks only for now: not a town's halt", which is out of
   date.

## Recommendations

In order of value for effort. Effort is for one agent, with tests and e2e.

1. **Cargo machines become yard machines** (c → a; about 2-3 days). A machine joined to an industry's, warehouse's or
   station's yard track counts: spliced onto the yard's track or one of its sidings (`Economy.setTracks` roads), found
   by walking joints from the yard's piece. It speeds that depot's crane for the goods it suits. Big cranes give 2×:
   conveyor and gantry for crates and heavy goods, magnet for iron and ore, tipper and coal chute for coal, ore and
   stone, the harbour crane at a harbour or landing. Loading kits give 1.5×: log loader logs, grain elevator grain,
   drop hopper bulk unloading, goods shed crates. The best machine at a depot counts, and they don't stack. Cache the
   per-depot factor by `piecesVersion` and `jointsVersion`, so nothing runs per frame. It's throughput, not coins:
   production still limits income. Card text then says what it suits and that it must join a yard. A balance sweep
   should check it (`npm run balance:sweep`); the balance player picks none today. Cheaper fallback (half a day):
   honest card text ("For looks: Game mode's cranes do the loading"), the Big cranes blurb to match, and both rows
   moved to a Lineside/scenery shelf.
2. **Name and label every extra stop** (the user's request; about 1-2 days). For every halt, dropped big station,
   terminus, metro stop and lookout:
   - **Its card** says the town it serves ("A stop of Rookhurst: passengers only, goods trains run through"), or that
     it serves none and why. "Not joined to the track" is cheap: its connectors all free, as the harness above
     checks. "Too far" can't happen for a placed one, but can after a town moves.
   - **A name of its own** from `placeName` in route-stops.ts, by the card-polish place-name rules: the town and where
     it stands, "Rookhurst West" or "Rookhurst Halt" by kind, numbered when there are more. That ends the "Rookhurst
     station" versus "Rookhurst" clash on routes. A choice, worth asking: when two towns are nearly as near (the
     user's case, 8.5 against 9.0 squares), say so on the card ("nearer Rookhurst than Dimbleby"), or let a tap
     choose.
   - **A name board on the model**: cheap by reusing the engine name plates' canvas atlas (src/render/name-plates.ts:
     one atlas slot per stop, one material, no new shader), drawn only when a name changes. About half a day of the
     two. It adds draw calls for halts only; `npm run perf:check` needs to confirm.
3. **The dead signal rows** (e → gone; about 2 hours). Drop the `THING_RULES` rows for the gantry, semaphore and
   colour-light kits (kit-unlocks.test.ts's lists change with them). Add `free: true` to `piece:signal`. Take "signal
   gantry" out of Junctions' brings. Offer the colour-light look only once Electricity is learned, which makes
   Electricity's line true. Saves holding those kits in the toy box need a check (`corpus.test.ts`): drop the counts
   quietly.
4. **The shipyard's builds** (b → a; about 2 hours). Each build shows once its row is learned, through `whyNotOrder`
   ("Needs Cargo ships"). Say "ships need tools from a smithy" in the Shipyards and Cargo ships blurbs, or add
   `smithy` to their `needs`.
5. **Crates without looks-only things** (b → a; 1 hour). A `looksOnly` flag on `THING_RULES`, or a set of ids, kept
   out of `crateFor`.
6. **Engine services** (c → a or d; half a day). "Topped up": an engine served there runs 1.1× for 2 minutes, with a
   puff to see it. `KitStops.served` already holds when each engine was last served. Or the honest version: "Steam
   engines stop here for a drink of water (for looks)".
7. **Two-platform clarity** (about half a day, besides item 2). The upgrade button and card say "Lay points at both
   ends to make it a passing loop". The dropped kit's card says "Passengers only". Fix the stale things.ts:194
   comment.
8. **Text fixes** (about 1 hour all together):
   - the Observatory's rocket;
   - the Diesel's "backwards";
   - the Theatre's "far away";
   - Ice cream and Car factory "pay the most";
   - barges "to buy";
   - Crossing gates;
   - the track cleaner;
   - the metro needs a coal power station;
   - Breakdown crane;
   - Car carrier "for the Car factory's cars";
   - the smile cap and non-stacking visitors on place tiles.
9. **Bricks and glass** (b → a; about a day with a balance sweep). Put them in a city's star wants, as tools are,
   so the two chains last a game.
10. **For the coin-sinks spec**: cargo ships buy any good at full price with no limit, and that's the largest coin
    source found here. That's a balance question, not a class one.

## How the counts were made

The summary counts the Class column of every table row between "Kits and stations" and "The two-platform station"
(a `node -e` over this file). A row that groups things of one kind counts once.

The harness for the station measurements was a throwaway vitest file built on the game's own classes (the same
helpers as `src/game/halts.test.ts`), not committed. Its layout and numbers are above.
