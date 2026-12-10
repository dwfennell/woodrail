# Feature audit: what rarely matters to a player (2026-12-10)

Branch `claude/feature-audit`, from `origin/main` 716517b. A review only: no product code changed. The user's ask: "we
don't need another feature that does nothing most of the time. If anything we should do an audit of the features like
that that we already have." This audit also reviews the held spec
`docs/superpowers/specs/2026-12-10-town-everyday-goods.md` (on `claude/station-signs-town-needs`).

## The short list

### Biggest "does nothing" offenders

| # | Feature | Why it does nothing (measured) | Recommend |
| ---: | --- | --- | --- |
| 1 | **Smile places** (fire, police, park, sports field, swimming, hospital, clock tower) | One smile saves **0 of 20** goods for Town → City, **1 of 44** for City → City ★ and **1 of 82** for City ★ → ★★, because each good is rounded up separately. Four smiles save 12–18%. Each costs 80–300 coins, 4–8 goods and a town hall first. **Built on 0 of 29 saved Game maps.** | Make it meaningful: fold into town needs (below) |
| 2 | **Visitor places** (cinema, theatre, beach, sailing, golf, funfair, museum, stadium) | Coins only, and coins aren't scarce after hour 2: the owner held 4–43 k. Only a town's best place counts. **Built on 0 of 29 maps.** | Fold into 2–3 places, or cut |
| 3 | **Coins-only goods chains** (orchard, juice, creamery, ice cream, sugar, jam, chocolate, toys, cars, oil, water, post; flowers only for paint) | No town level wants them; they sell at half price into a purse that is already full. 12 industry kinds were never built in the owner's 10.5 h game. Post office: **0 of 29 maps**. | Make meaningful: needs that **gate** the star levels (the spec, reshaped) |
| 4 | **Treats** (playground … street party) | Looks only. 0 bought with 40 k coins to spare (coin-sinks spec). | Fold: a met need puts its treat in town, free |
| 5 | **1.1× speed upgrades** (caboose, Better boilers, engine shed top-up, fuel stop) | +10% top speed, less once crane time counts. **0 cabooses on 29 maps.** The harness builds none. | Fold into one, or make the caboose +1 wagon |
| 6 | **Road bonus** (joined towns count 1 in 9 twice) | −10% goods to grow (measured below). Towns joined by road on **0 of 29 maps**, so delivery vans and buses never run either. | Cut the bonus, or make joining visible |
| 7 | **Study hall** | Halves tier-1 study, 20 s → 10 s. That's at most ~150 s over a whole game, nearly all of it in the first 20 minutes. | Cut, or fold into College |
| 8 | **Breakdown crane, re-rail job** | Trains derail only when the player edits track under them (`sim.ts:932`), and the HUD's free Re-rail already fixes that at once. Lifting a stuck train off the line is its one real use. About 1,000 lines with its tests. | Keep the lift; stop investing |
| 9 | **Stickers tab** | Earned from the start, but the tab only appears once every core goal is done (`main.ts:2320`). No outside player has reached goal 18. | Keep; show the tab from goal ~8 (cheap) |

### Best "make it meaningful" opportunities

1. **Everyday needs that gate the star levels** (the held spec, reshaped; see its review below). From City ★, each star asks for one **kind** of everyday good met lately, besides the ×1.5 bulk goods. It gives the 12 sell-only chains a job and makes the late game ask for something new, as the game-arc spec's "specialties per star" (§4, chosen by the user, not built) already proposes. It is one system, not a second bonus.
2. **Smiles as a need, not a percentage.** A city's level asks for "a place that makes it smile" (any one of fire, police, park, sports field, hospital). This replaces a 0–3% cut nobody builds for with a clear "build one of these". Or, the cheapest fix: round the cut on the level's total, so one smile is a visible −5% (and say "2 fewer planks" on the card).
3. **Caboose: +1 wagon, not +10% speed.** A train you can see is longer is a toy-like reward. Brake vans are tier 1, so it lands in the first hour, where outside players actually are.
4. **Fold the leisure places into one "Day out" row per town** (cinema / beach / theatre as looks, one rule: visitors ×1.5, ×2 in its season). That's one tile instead of eight on the card, and an outing the needs system can count.
5. **Show stickers earlier.** It's the only reward loop with no economy behind it that works for children, and outside players never see it today.

## Who meets what: the evidence behind "most of the time"

**Outside players never reach the mid-game.** The Activity dashboard's goal data covers the last 90 days, the owner's play left out: 15 players, 157 sessions, 3,793 minutes (24 min a session).

| Goal (dashboard order) | Ticked it | Reached it or later |
| --- | ---: | ---: |
| join-two (1) | 8 | 12 |
| deliver-planks (7) | 4 | 8 |
| grow-town (8) | 4 | 8 |
| join-three (15) | 5 | 7 |
| buy-land (16) | 2 | 4 |
| deliver-ten (17) | 4 | 4 |
| two-trains (18), give-route (19) | 0 | 0 |

In the goals play-through (`BALANCE_GOALS_LOG=1`, a quick player), Give a train a route ticks at minute 43 and the first City comes at 35. So **everything that opens at a City** (dairy, orchard, every town place, treats, paint, landscaping, grand projects, wonders, tier 3) has been met by exactly one player: the owner. Their saves are the only evidence for the late game, and they are in the repo.

**What the owner's saves use** (`FEATURE_AUDIT=1 npx vitest run --silent=false src/play/feature-audit.test.ts`: every Game map under `src/play/bugmaps/`, 29 maps, many of them the same game at different times; best level up to City ★★★, up to 95 rows learned, up to 42,829 coins):

| Feature | Maps using it (of 29) |
| --- | ---: |
| Town hall | 15 |
| Bank | 7 (every late save) |
| Any smile or visitor place | **0** |
| Grand projects | 11 |
| Dairy / bakery | 7 |
| Orchard, juice, creamery, ice cream, sugar, jam, chocolate, toys, cars, oil, water, post office | **0** |
| Harbour | 15 |
| Caboose | **0** |
| Towns joined by road (`roadGot`) | **0** |
| Painted engines | 6 (one game, one engine) |

**Coins aren't scarce after the second hour.** The balance play-through ran 300 min on the nine standard seeds (`BALANCE=1 BALANCE_JSON=1 BALANCE_MINUTES=300`, read by `node tools/audit/balance-curve.mjs <logs>`). It is a thrifty player: one train a line, 13–18 rows learned, no chains past the mill and quarry.

| Seed | Coins @60 | @120 | @180 | @300 | First City | City ★ | Minutes under 100 coins (20–300) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2027 | 395 | 623 | 1,021 | 2,007 | 76 | 179 | 0 |
| 1 | 477 | 714 | 1,437 | 2,591 | 80 | 157 | 0 |
| 2 | 82 | 296 | 504 | 1,270 | 88 | 278 | 17 |
| 3 | 349 | 346 | 1,179 | 1,281 | 80 | 182 | 0 |
| 4 | 79 | 891 | 970 | 1,118 | 90 | — | 15 |
| 5 | 469 | 503 | 700 | 1,082 | 76 | 186 | 0 |
| 6 | 419 | 453 | 276 | 516 | 76 | 189 | 18 |
| 9 | 309 | 735 | 1,097 | 1,605 | 76 | 260 | 5 |
| 10 | 272 | 486 | 891 | 1,602 | 88 | 294 | 0 |

- **Coins bind only in the first hour or so.** The pinch is minutes 20–150, on 4 of 9 seeds. After that, even this thrifty player holds 500–2,600 coins with nothing it wants to buy.
- **The owner's game is the same story, larger.** It held 4,131 coins at 2.2 h and 42,829 at 10.5 h. The coin-sinks spec (2026-11-28) found that everything still on sale that changes play cost under 2 h of income.
- **So an effect paid in coins, unlocked after the first City, changes no decision.** That covers half-price staples, visitor fares, the bank's quarter off, sleeper, observation, lookout and stargazer fares, the airport, the airship and the radio mast.
- **One aside.** Seed 6 fails the late band (244 an hour against 300–1,500), as it does on main. That is not this audit's subject.

**How much each growth modifier moves a town** (`feature-audit.test.ts`, pure arithmetic on `wantsWith` / `townLevel`). The figures are all goods to reach the level from a hamlet:

| Reach | Goods | Road bonus (1 in 9 twice) | 1 smile | 4 smiles | 6 smiles | Spec: 1 need met (1/8) | Spec: 4 needs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| City | 32 | 29 (−10%) | 32 (0%) | 28 (−12%) | 24 (−25%) | 28 (−11%) | 21 (−33%) |
| City ★ | 76 | 68 (−10%) | 75 (−1%) | 64 (−16%) | 56 (−26%) | 68 (−11%) | 51 (−33%) |
| City ★★ | 158 | 142 (−10%) | 156 (−1%) | 131 (−17%) | 116 (−27%) | 140 (−11%) | 105 (−33%) |
| City ★★★ | 286 | 257 (−10%) | 280 (−2%) | 236 (−17%) | 208 (−27%) | 254 (−11%) | 191 (−33%) |

The same, one level's wants at a time (smiles 0 to 6). Rounding each good up makes the first smile worth almost nothing:

| Growing out of | 0 | 1 | 2 | 3 | 4 | 5 | 6 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Town | 20 | 20 | 19 | 18 | 17 | 16 | 15 |
| City | 44 | 43 | 40 | 39 | 36 | 34 | 32 |
| City ★ | 82 | 81 | 76 | 73 | 67 | 64 | 60 |
| City ★★ | 128 | 124 | 118 | 111 | 105 | 99 | 92 |

A spec need met (−11%) is the same size as the road bonus (−10%). The road bonus is live today and used on 0 of 29 maps.

## Per-feature detail

Line counts are source + test + its render/ui files, from `wc -l`, e2e suites left out unless said. `src/` holds 244,128 lines of TypeScript.

### Town places and treats (`src/game/places.ts`; 931 lines with place-row, ui and tests; `npm run e2e:civic`)

- **Smiles** (`SMILE_CUT` 0.05, `MAX_SMILES` 4, `MOST_SMILES` 6 with a hospital or clock tower; places.ts:60–64). `wantsWith` (towns.ts:55) multiplies **each good** and rounds it up, never below one. So 1 smile at City saves one plank and no flour or stone. The tile still says "+1 😊", and the card shows no goods saved, so the player can't see it either way.
- **Visitors** (`visitorFactor`, places.ts:162): only a town's best place counts. Fares are about half of late income (coin-sinks spec: 5.2 k of about 10 k an hour on the owner's late maps), but nothing needs more coins by then.
- **Bank**: built on every late save. It's the one place with a decision behind it (land prices keep rising: `DEAR_PLOTS`). **Keep.**
- **Treats**: looks only; 0 bought (coin-sinks spec §2).
- **Recommendation:**
  - Smile places: **make meaningful** by folding them into town needs. A star level asks for one civic place, or a smile is a level's total share, rounded once.
  - Leisure places: **fold** eight into two or three: a Day out place per town (its look chosen from cinema / beach / theatre), the stadium and the museum one a map.
  - Treats: **fold** into needs. A need kept met puts its treat in town.
- **Saves.** A place is a town `Building` with a `landmark` id. A retired id must still load: map it to its fold target, or keep the building as a plain house with no landmark, as `retireStyles` does for plain civic buildings. Smiles feed `townStatus`, which is pure: removing a smile can lower a town's computed level on load. So a fold must keep the old smiles' share for towns already past the level, or clamp to `bestLevel`. With 0 smile places on any saved map, the risk is small but the corpus test must prove it.
- **Goals.** No core goal reads them. Stickers Happy town, Day out and Civic pride do (`stickers.ts`): re-point them at the folded rows.

### Coins-only goods chains (towns.ts `STAPLES`, `FULL_PAY`; recipes in economy.ts; next-nodes, post, dairy-chain tests)

- **What uses each good** (the blueprint inventory; prices are `PRICES`, towns.ts):
  - **Only sold:** autos, oil, water, jam, chocolate, toys.
  - **Inputs only:** sugar (to jam), flowers (to paint).
  - **One or two late sinks:** bread (funfair research, the Exhibition, the Summit), juice (the ferris wheel), cheese (Ice cream research), fish (the ferris wheel), ice cream (the ferris wheel, the Summit).
- **Staples' share of late income:** 0–24% on the owner's maps (towns-buy spec, `INCOME_MAPS=1`), all of it bread.
- **The post:** towns post mail once a post office stands. It's a 1 Hz fraction per town (`postMail`), cheap. Post is the one staple at full pay (8). It's on 0 maps.
- **Recommendation: make meaningful,** as below (needs that gate stars). Don't add sellers. A bonus on top of coins changes nothing, because the coins don't matter by then.

### Speed and study multipliers

| What | Effect | Where | Used |
| --- | --- | --- | --- |
| Caboose (Brake vans, t1) | ×1.1 top speed, at a train's end | `CABOOSE_BONUS` engines.ts:76 | 0 of 29 maps |
| Better boilers (t2, 150 coins) | ×1.1 every engine | engines.ts:79 | learned or not, unseen: the engine card shows no speed |
| Engine shed / fuel stop | ×1.1 for 120 s after a stop | kit-stops.ts:30 | not measured |
| Study hall (t1) | tier-1 study 20 → 10 s | research.ts:88–92 | — |

- **Why they don't show.** A 10% top speed is smaller in trip time, because cranes, stops and acceleration don't change, and nothing on screen says it. A player can't feel it or plan around it.
- **Recommendation:**
  - Caboose: **make it +1 wagon** for its train, which you can see and which matters on the one-goods-train lines that are the game's bottleneck (game-mode.md §5).
  - Boilers, shed and fuel stop: **fold** into one row, or leave as is and stop adding more.
  - Study hall: **cut, or fold into College.** Its id stays learnable through `RENAMED` (as turntable-controls was).
- **Saves.** Car kinds and learned ids already have rename paths. No level depends on speed.

### Roads' growth bonus, delivery vans, buses (town-life.ts:45 `ROAD_BONUS_EVERY`; vans 841, buses 403 lines)

- **The bonus:** −10% goods (table above). Its only signs are the card line "Joined by road to Fernby: grows faster" and a sticker.
- **Vans and buses** need a town off the line within 8 road squares. They are real but rare.
- **Recommendation:**
  - **Cut the bonus,** or make a road link say what it gives in numbers.
  - **Keep roads, vans and buses** as the way to reach a town the track can't. That's a decision.
- **Saves.** `roadGot` is part of `growthOf`. To keep levels, keep reading the saved `roadGot` and stop adding to it, or fold it into `grandGift` once. 0 maps hold any.

### Breakdown crane (economy/breakdown.ts 554 + catalogue 97 + tests 370; e2e crane 265)

- **The re-rail job:** derailments come only from editing track under a train (sim.ts:924–932, the only caller of `derail`), and Re-rail on the HUD is free and instant.
- **The lift job:** "Send the crane" lifts a stuck train off the line. That's a real, if rare, use.
- **Running cost:** with no job, it looks for derailed trains every 60 ticks. Frames are drawn only while it works.
- **Recommendation: keep as is; no more investment.** If anything, the situation tips for jams could offer the crane where one is on the map.

### Stickers and feature tips (stickers 794, tips 523 lines)

- **Stickers:** the cost is fine (9 µs a check, only when a dep key changes). The value is hidden until the endgame. **Show the tab earlier.**
- **Feature tips:** each leads to an action. **Keep.**

### Late passenger destinations

These are the airport (173 + 171 test), airship, circus, fairs, royal visits, lookout (×2), observatory (×3), radio mast (riders ×1.5), sleeper (×2.5), observation (×1.5) and the Central station (×1.25).

- **Each is a destination**, so it is a decision: lay a line there.
- **But the payoff is coins**, after City, when coins are no constraint.
- **Recommendation: keep what's built, add no more fare multipliers.**
  - When one is touched, give riders a non-coin use. Riders already unlock the passenger rows, and the Summit's last stage takes riders.
  - Example: trips out count as a town's "Outings" need in the reshaped spec below.

### Looks-only life (`touches`, `station-touches`, `industry-motes`, clocks, wonder day)

These are deliberately looks only (game-mode.md §3), cheap, and they are the toy's charm. **Keep.** Two costs are worth watching:

- **Every frame trains moved:** the kids' wave loop checks kids × all cars with `Math.hypot`, with no cull first (touches-view.ts:184–205). A waving kid also asks for a mover shadow pass (game.ts:1672).
- **About 30 `show*` pollers in `onFrame`** (main.ts:5085–5225) run 30 times a second, paused too, each returning early. Not measured here; `npm run perf --profile` would say whether either matters.

### Text that promises what the code doesn't do

These are wording fixes for the owner to approve:

- **The found stones** (secrets.ts:166) say "Visitors come from every town, most at midsummer". But a secret's pull is a flat `SIGHT_PULL` with no month (passengers.ts:159–164). Either drop "most at midsummer" or give stones a summer peak.
- **The Royal Train**'s reward text says "Its riders pay double" (grand.ts:139, 141, 143), but `ROYAL_FARE` is 3 (passengers.ts:33).
- **`FISH_CATCH`'s comment** (harbours.ts:20–23) says towns buy fish "at full pay". Fish is a staple, paid half (towns.ts:135).

### Keep as is (looked at, matters)

- **Routes, warehouses, depot tracks, signals:** the owner's play changed around them (game-arc spec §4b).
- **Grand projects:** used on 11 of 29 maps; the one late goal players took.
- **Bank:** used on every late save.
- **Harbours.**
- **Crane, forest, sawmill, mill and quarry upgrades:** throughput on the bottleneck.
- **Landscaping:** a tool.
- **Paint shop:** a look the player picks, cheap; 6 maps have one engine painted. Keep, but don't count it as a coin sink.

## The held spec: towns grow faster on everyday goods

**As written, it is the feature the user describes.** It adds a bonus most players would barely notice:

- **The size is small and hidden.** One need met is −11% goods, the same size as the road bonus that 0 of 29 maps use. Four needs are −33%, but they need Toy workshop and Car factory (university rows).
- **It starts at City.** No outside player has reached that.
- **It never gates anything.** "A missing kind makes it grow slower than a well-supplied city, never slower than today", so a player can ignore it with no cost.
- **It pays in the wrong currency.** The bonus is growth, which is right. But the chains it rewards are built late, when a player is already deciding by goals and grand projects, not by a −11%.
- **It costs a lot to show.** Two save fields, a card group, map-label icons, a News line, a goal, an e2e and a balance pass.

**Recommendation: don't build the bonus. Either drop it, or reshape it into needs that gate the star levels.** That shape is game-arc §4 ("specialties per star"), which the user already chose:

- **What a level asks for.** From City ★, each star asks for one **kind** of everyday good: City ★ any Food, ★★ Food and Treats, ★★★ adds Toys or cars. Each is met when the town has had some of it lately (the spec's "this month or the two before" is a good rule), besides its bulk goods.
  - Missing one holds the level, as stone holds a City today, and the card's "what holds it back" row already says so, with Find / Learn.
  - To keep the total work the same, trim the bulk ×1.5 by about what one need costs. Then a well-supplied town grows at today's pace, and one missing a kind waits.
- **What a town offers changes.** A met need puts its treat in town, free (Food → market stall or fountain, Treats → ice-cream kiosk, Toys → playground). It shows on the 3D board as a small badge, not a percentage, which makes treats meaningful and ends them as a coin sink nobody buys. Optionally, a city with all its needs met sends more riders (people with things to do), so fares follow.
- **Civic places as a need.** A ★★ also asks for one civic place (fire, police, park, hospital), which makes smiles a gate rather than a hidden 1%.
- **Phone-cheap, as the spec already planned.** Met-ness changes on delivery or a month's turn, the card key gains a bit, and nothing runs per frame.
- **Saves.** Needs are worked out from what was received plus a last-month stamp per need, so no stored level. A town already past a star in an old save keeps it, by reading needs only for the next level. Fixtures as the spec lists.
- **Balance.**
  - The play-through must build an orchard or dairy line by its own path before its first City ★. Its player builds none today.
  - The 9 seeds' City ★ minutes (157–294 above) are the before.
  - The City band can't move (needs start at City ★).
- **If this is too much now, drop the spec.** Its everyday-goods rows can still be shown as information under "Also buys" with no effect (open question 4), which costs nothing.

## Method and reproducing

- **Growth arithmetic and the saved maps' use:** `FEATURE_AUDIT=1 npx vitest run --silent=false src/play/feature-audit.test.ts`. It's skipped in `npm test`. It runs about 3 s for the arithmetic and about 1 min for 29 maps.
- **Coins over 300 minutes:** `BALANCE=1 BALANCE_JSON=1 BALANCE_SEED=<s> BALANCE_MINUTES=300 npx vitest run --silent=false src/play/balance.test.ts > s<s>.log` for the 9 standard seeds, then `node tools/audit/balance-curve.mjs s*.log`.
- **Goal minutes:** `BALANCE_GOALS_LOG=1 npx vitest run --silent=false src/play/balance.test.ts -t goals`. It got 22 of 25 goals in 64 s, invariants held.
- **Outside players' reach:** the Woodrail Activity dashboard's goals and summary datasets (`npm run activity`, as of 2026-12-10, 90 days, the owner's own play left out).
- **Blueprint, goods and UI inventories:** read from `blueprints.ts`, `places.ts`, `towns.ts`, `economy.ts` and main.ts's `onFrame`. The constants cited by file and line were checked against the code.
- **Not measured:**
  - trip-time gain of the 1.1× speeds;
  - per-frame cost of the kids' wave loop and the `onFrame` pollers;
  - fares by kind on the late maps (the coin-sinks spec's `INCOME_MAPS` numbers are used instead).
