# Tray shelves: the Industries tab a player understands (Game mode)

The user: "our categories here are not great ... 'industries' has too many things and some of the other categories I
never go to so I don't really know what they do." Their tray, everything learned: Industries 36, Railway 7, Stations 3,
Yard 10, Water 5, Halts 6, Lineside 8.

Goal: shelves a player understands at a glance and actually uses. Built in `src/ui/tray-catalogue.ts`
(`INDUSTRY_GROUPS`, `GAME_KIT_GROUPS`, `GAME_INDUSTRY_TAB`) and the tray's shelf tiles in `src/ui/hud.ts` (`showGroups`).

## Critique of the old tab

- **The tab and its biggest shelf share a name.** "Industries" on the Industries tab holds 36 things from every chain
  (logs, food, stone, the workshop, the school, the harbour, the airport, the warehouse…), padded with Locked tiles.
  Finding the jam kitchen means scrolling past 20 tiles; the learned-first order (QA 2026-11-05 #7) helped but moved
  things about as research came in.
- **Four names are railway words a player doesn't have.** "Railway" (sheds and water towers), "Yard" (cargo machines),
  "Lineside" (scenery, signal boxes, crossings, a bus stop) and "Halts" say nothing about what's in them or what
  they're for. The user never opens them, so never learns what they do.
- **"Stations" vs "Halts" is a split only the code knows.** Both are stops where people board; a player looking for a
  stop has to guess which.
- **"Lineside" mixes the useful with the decorative.** The signal box works points (real), the castle gate is for
  looks, the bus stop brings a bus (real, but a stop), the crossings are looks.
- **No way to see inside a shelf before opening it.** A desktop title listed the items; a phone had nothing.

## Audit: every item on the tab

Tier and research from `THING_RULES` and `BLUEPRINTS`; "Use" is how often a player reaches for it in a game; "Does" is
from the feature audit (docs/agents/reports/2026-11-29-feature-audit.md, on `origin/claude/feature-audit-2026-11-29`;
classes a = real, b = partial, c = looks but promised, d = looks), with the yard machines and engine services real since
(yard-machines spec; `TOPPED_UP`).

### Industries (36)

| Item | Unlocks | What it does in Game mode | Use | New shelf |
| --- | --- | --- | --- | --- |
| Workshop | start | Makes every ordered thing | once, early | Town & power |
| School | start | Research, one a town | once a town | Town & power |
| Harvester | Harvesters t1 | Logs by trees | often | Wood & crafts |
| Sawmill | Sawmills t2 | Logs → planks | often | Wood & crafts |
| Carpenter's yard | Carpenter's bench t2 | Planks → furniture | sometimes | Wood & crafts |
| Flower field | Dye works t2 | Flowers | sometimes | Wood & crafts |
| Dye works | Dye works t2 | Flowers → paint | sometimes | Wood & crafts |
| Toy workshop | Toy workshop t3 | Planks + paint → toys | late | Wood & crafts |
| Farm yard | Farming t1 | Grain from fields | often | Farms & food |
| Mill | Mills t2 | Grain → flour | often | Farms & food |
| Dairy farm | Dairy farm t2 | Milk | sometimes | Farms & food |
| Bakery | Bakery t2 | Flour + milk → bread | sometimes | Farms & food |
| Orchard | Orchards t2 | Fruit | sometimes | Farms & food |
| Juice works | Juice works t2 | Fruit → juice | sometimes | Farms & food |
| Creamery | Creamery t2 | Milk → cheese | sometimes | Farms & food |
| Ice cream factory | t3 | Milk + fruit → ice cream | late | Farms & food |
| Sugar beet field | Sugar beet t2 | Sugar | sometimes | Farms & food |
| Jam kitchen | Jam kitchen t2 | Fruit + sugar → jam | sometimes | Farms & food |
| Chocolate factory | t3 | Cocoa + milk → chocolate | late | Farms & food |
| Quarry | Quarries t3 | Stone | sometimes | Mines & works |
| Mine | Mines t3 | Coal, ore | sometimes | Mines & works |
| Foundry | Foundry t3 | Iron | sometimes | Mines & works |
| Brickworks | t3 | Bricks (b: few buyers) | rare | Mines & works |
| Glassworks | t3 | Glass (b: one buyer) | rare | Mines & works |
| Smithy | Smithy t3 | Tools | sometimes | Mines & works |
| Car factory | t3 | Cars | late | Mines & works |
| Oil well | Tank wagons t2 | Oil | sometimes | Mines & works |
| Water pump | Tank wagons t2 | Water | sometimes | Mines & works |
| Post office | Post office t2 | Mail | sometimes | Town & power |
| Power station | Electricity t3 | Sparks from coal | once or twice | Town & power |
| Wind turbine | Wind farm t3 | A spark, hilltop | rare | Town & power |
| Radio mast | Radio mast t3 | More riders, with a spark | rare | Town & power |
| Warehouse | Warehouses t2 | A routed store | sometimes | Loading |
| Harbour | Harbours t3 | Boats take goods | once or twice | Sea & air |
| Airport | Airport t3 | Planes take riders | once | Sea & air |
| Airship mast | Airship t3 | Tour fares | once | Sea & air |

### The other six shelves

| Old shelf | Item | Unlocks | What it does in Game mode | Use | New shelf |
| --- | --- | --- | --- | --- | --- |
| Railway | Engine shed | Engine shed t2 | Parks engines (d) | rare | Engine sheds |
| Railway | Water tower, coal stage, water crane, coaling crane | Engine shed t2 | Steam engines stop, topped up 1.1× for 2 min | sometimes | Engine sheds |
| Railway | Roundhouse | Turntable t2 | Stalls round a turntable (d) | rare | Engine sheds |
| Railway | Fuel station | Fuel stop t2 | Diesels topped up | sometimes | Engine sheds |
| Stations | Two-platform station, Terminus | Big stations t2 | Dropped: a passenger halt on each road | sometimes | Stations |
| Stations | Grand Central, Royal shed | gifts | Grand project's station; the Royal Train's shed | once | Stations |
| Yard | Log loader, grain elevator, drop hopper, goods shed | Loading kits t1 | Yard machines, 1.5× crane | sometimes | Loading |
| Yard | Gantry, magnet, harbour cranes, conveyor, tipper, coal chute | Big cranes t3 | Yard machines, 2× crane | sometimes | Loading |
| Water | River landing, boatyard | River barges t2 | Barges | sometimes | Sea & air |
| Water | Shipyard | Shipyards t3 | Cargo ships, ferries | once | Sea & air |
| Water | Ferry slip | Train ferry t3 | Trains go abroad | once | Sea & air |
| Water | Lighthouse | Lighthouse t3 | Boats call twice as often | once | Sea & air |
| Halts | Country halt, mountain station, harbour station, platform | Halts t1 | A passenger stop of the nearest town | often | Stations |
| Halts | Lookout halt | Mountain railway t2 | Hilltop stop, fares 2× | rare | Stations |
| Halts | Observatory | Observatory t3 | Hilltop stop, fares 3× | rare | Stations |
| Halts | Metro stop | Metro t3 | The metro's stop | sometimes | Stations |
| Lineside | Bus stop | Buses t2 | Beside a station, brings a bus | sometimes | Stations |
| Lineside | Signal box, lever frame | Signal boxes t2 | A tap works points and signals near it | sometimes | Signal boxes |
| Lineside | Telegraph pole | Telegraph t2 | Chains a box's reach | sometimes | Signal boxes |
| Lineside | Castle gate, train wash, weighbridge, station clock, whistle post | Scenery kit t1 | Looks (d) | rare | Scenery |
| Lineside | Level crossing, gated crossing | Crossing gates t2 | A crossing's look (c → honest "for looks") | rare | Scenery |

## Ideas weighed

- **Split Industries by chain, not by stage.** A player thinks "I want bread": farm, mill, dairy, bakery. Raw producers
  vs makers would put one chain on two shelves. So the shelves are chains: wood and crafts, farms and food, mines and
  works. The town's and the railway's own helpers (workshop, school, post, power) get their own.
- **Merge the small, unclear shelves into names that say what they're for.** Halts + Stations + bus stop → **Stations**
  (keeps the word the Grand Central and Royal shed toasts already use: "Industries tab, Stations"). Yard + warehouse →
  **Loading**. Railway → **Engine sheds**. Water + harbour + airport + mast → **Sea & air**. Lineside splits by what
  it does: **Signal boxes** (they work the line) and **Scenery** (for looks, honestly).
- **Order by how often they're used**: the chains first (placed all game), then Town & power, then stops, loading,
  sheds, sea and air, signal boxes, scenery last.
- **Hide or grey shelves with nothing learned → hide.** A shelf of industries shows once something on it is learned
  (`whenKnown`), its Locked ones with it; kit shelves already hid what wasn't learned. A new game's tab has the one
  shelf, Town & power, so it opens straight onto the workshop and the school as before (no extra tap for the first
  goals). Greyed shelves would have been 6 tiles of mostly nothing at the start: the clutter the user named. Locked
  industries still show on a shelf once its chain has begun, and the research board shows them all.
- **A one-line "what's in here" for every shelf.** `TrayGroup.hint`: a long press (a finger) shows the shelf's name and
  line, as a tray item's details do; hover (a mouse) adds "In it: …" with its items.

Not changed: Sandbox's Industries tab (one shelf, opened straight onto its 28 industries: everything is free there and
there's no shelf level to read), the Track and Trains tabs, the tray counts, the ringed gifts.

## Before and after (Game mode, everything learned)

| Before | Count | After | Count | Its line |
| --- | --- | --- | --- | --- |
| Industries | 36 | Wood & crafts | 6 | Trees to planks, and the crafts that use them: furniture, paint, toys |
| | | Farms & food | 11 | Fields, farms and orchards, and the kitchens that make their food |
| | | Mines & works | 9 | Stone, coal, ore, oil and water from the ground, and the works that use them |
| | | Town & power | 6 | Your workshop and schools, post offices, and power for electric trains |
| Stations + Halts | 4 + 7 | Stations | 12 | Halts and big stations: more stops where people get on, and a bus stop |
| Yard | 10 | Loading | 11 | A warehouse to store goods, and machines that load trains faster beside a yard |
| Railway | 7 | Engine sheds | 7 | Sheds for your engines, and water, coal and fuel stops that top them up |
| Water | 5 | Sea & air | 8 | Harbours, river boats and ferries, airports and airships |
| Lineside | 11 | Signal boxes | 3 | Tap a signal box to work the points and signals near it; poles reach further |
| | | Scenery | 7 | For looks: gates, a train wash, clocks, and barriers for level crossings |

Seven shelves become ten, but the biggest is 12, not 36, and every name says what it's for. At the start one shows; a
mid game shows four to six.

## Words

- Toasts and cards: "Industries tab, Stations" (Grand Central, Royal shed) unchanged and still true. The Buses
  blueprint's feature now says "Industries tab, Stations" (was Lineside).
- The workshop's card lists what it makes under the tray's names: Track, Trains, then the Industries tab's shelves
  (was Industries and Railway).
- Show me opens the shelf an item is on (`shelfOf`, `shelfOfPiece`, `shelfOfRole`): the school's and workshop's goals
  Town & power, Open a quarry or mine Mines & works, a harbour Sea & air, the goods chains' tips their chain, Tank
  wagons Mines & works, Telegraph Signal boxes; a town's "Find a … on the tray" the maker's shelf.

## Phone

At 390 and 360 px the ten tiles (70×80 px; 84×90 on desktop) scroll sideways in the tray, as the Track tab's do; no
name is cut (every name is two short lines at most); every tile is well over 44 px. Checked by `e2e:tray-shelves`.

## Checks

- `src/ui/tray-catalogue.test.ts`: the order, the Stations shelf, every shelf has a hint and a short name, every depot
  is on the tab once, `shelfOf`, the new game's one shelf, learned-first on a chain shelf.
- `npm run e2e:tray-shelves`: by touch at 390×844, each shelf tapped open, its items the catalogue's and unlocked, one
  dragged off each onto the map; the long press; 360×740 fit; desktop hover.
- Suites that tap shelves by name, moved to the new names: kits-game, water, halt-names, post, research, yard-machines,
  roads (X1), grand (Stations, unchanged).

Pictures (the tray, Game mode, everything learned unless said): `docs/agents/shots/tray-shelves-before-390*.jpg`,
`tray-shelves-after-390*.jpg`, `-after-360-end`, `-after-new-game-390`, `-after-stations-390`, `-after-long-press-390`,
`-after-desktop`.
