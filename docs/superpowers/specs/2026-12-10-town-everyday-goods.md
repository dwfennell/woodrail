# Towns grow faster on everyday goods (2026-12-10)

Status: design, not built. Branch `claude/station-signs-town-needs`.

## The idea

A city's growth depends on being supplied several **kinds** of goods: besides what each level asks for, it wants
everyday goods (food, the post, treats, toys), and grows faster for each kind it is getting. Its card shows which it's
getting and which it lacks. A missing kind makes it grow slower than a well-supplied city, never slower than today,
and never takes anything away. Only the mechanic is taken from the game that suggested it.

## How towns grow today (Game mode)

- **What counts:** `growthOf(world, town)` (`src/game/town-life.ts`) = everything the town has received
  (`Economy.deliveredGoods`, planks in `Economy.delivered`), plus its road bonus (`roadBonus`: while joined by road to
  another town, 1 in 9 of what arrives counts twice, credited into `Economy.roadGot` as it arrives, never taken back),
  plus a grand project's gift (`grandGift`, the Exhibition).
- **The level:** `townStatus(growthOf(…), smiles, cut)` (`src/game/towns.ts`) walks `TOWN_LEVELS`: a level is reached
  when what counts **covers every good** of every level so far (cumulative). Hamlet → Village 4 planks; Village → Town
  8 planks; Town → City 14 planks, 6 flour; City → City ★ 22 planks, 12 flour, 10 stone; past the table each level
  ×1.5, with iron and furniture from City ★ and tools from City ★★ (`townLevel`). Smiles (places, fairs, a royal
  visit) cut each want by a twentieth each, the Cathedral a tenth (`wantsWith`). Pure: a save holds only what was
  received.
- **So a town already needs several kinds, as a hard gate:** missing one wanted good (say stone) stops growth
  entirely, however much else arrives. That is the research spine (flour gates the mid-game, stone the city) and the
  balance play-through's bands rest on it. This spec leaves it alone.
- **What a town takes and pays** (spec 2026-11-27-towns-buy-what-they-need.md, `payFor`, `STAPLES`): what its next
  level wants (full price), what a place or grand project lacks (unpaid), and the **staples** at half price at any
  level: everyday food (`FOODS`: milk, bread, fruit, juice, cheese, ice cream, fish, sugar, jam, chocolate), cars,
  oil, water, toys, and the post (full price). Staples pay coins but **count toward nothing**: a town that gets bread
  grows no faster than one that doesn't.
- **On screen:** the town card's header ("12 of 40 goods to become a city" and its bar), the Grow tab's bar per wanted
  good over the wagon that brings it, "what holds it back" with Find a mill › / Learn … ›, and "Also buys, at half
  price: …" (`src/ui/town-ledger.ts`, `src/game/town-ledger.ts`); the board's badge (the first good still wanted); the
  map label's "City · wants …". The growth sheet (`src/ui/growth-sheet.ts`) offers three reward cards when a town grows.
- **Sandbox:** towns don't level (TownLife is Game mode's); signs count plank bundles.

## The change

### Everyday needs, by level

A city asks for **kinds** of everyday goods, more as it grows. Each need is a group of staples; any good of the group
meets it.

| Need | Goods that meet it | Asked from (growing out of) | Its makers, learned at |
| --- | --- | --- | --- |
| 🍞 Food | milk, bread, fruit, cheese, fish | City (to City ★) | Dairy farm or Orchards (t2, a City) |
| ✉️ Post | post | City | Post office (t2, a Town) |
| 🍫 Treats | juice, jam, chocolate, ice cream, sugar | City ★ | Juice works, Creamery… (t2 after a City) |
| 🧸 Toys and cars | toys, cars | City ★★ | Toy workshop (t3), Car factory (after Foundry) |

Hamlets, villages and towns ask for none: the early game and the City band are untouched. Every group is made from
goods the town already takes (staples), so no `accepts` rule changes and no good starts riding past a town.

### How a need counts

- **Met:** a need is met while the town has had at least one unit of its group **this game month or the two before**
  (`MONTH_S` = 120 s of game time, so 4–6 minutes at normal speed). Kept per town per need as the month index of the
  last unit (`Economy.needsLast`), set in `Economy.receive` through a `month()` hook (as `joinedByRoad` is), so being
  met changes only on a delivery or a month's turn, never per frame.
- **What it gives:** while `k` of the town's asked needs are met, each unit of a good its level wants (planks, flour,
  stone, iron…) also credits `k` into `Economy.needsGot[kind]`, and every **8** credited (`NEEDS_EVERY`) count as one
  more unit toward growth (`needsBonus`, added in `growthOf` beside `roadBonus`). So each met need is worth about an
  eighth more of every delivery: a City ★★ with all four met counts each unit 1.5 times (grows on a third fewer
  goods); with none met, exactly as today.
- **Credited as goods arrive and never taken back**, as the road's bonus: a need that lapses slows the next
  deliveries, it doesn't undo growth. Nothing is taken, no level is lost, no coins are fined.
- **Read the level as `statusOf` / `townStatus(growthOf(…))`**, as already required; `receivedBy` stays raw.

### What the player sees

**Town card, Grow tab (phone and desktop).** A new **Everyday goods** group under the wanted goods' bars, in the
card's own vocabulary (mock: maple tiles with a peg or a hole, as goals and project stages show done and not yet):

- one maple row per need asked: a green **peg** when met ("🍞 Food · bread, milk this month"), a **hole** when not
  ("🍫 Treats · none lately"), and for a missing need whose maker isn't on the map a blue block "Find a juice works ›"
  or "Learn Orchards ›" (the same `findMaker` / `research` actions as the "what holds it back" row);
- the next level's need, faded, "🧸 Toys · asked at City ★★", so the player can plan;
- a stamp: "2 of 3 · grows ⅕ faster" (the bonus said as a plain share).
- One line of help above it: "Each kind it got lately makes it grow faster. None is needed." It never says "starving"
  or "unhappy".
- Rows are 44 px tall where they're a button (the Find / Learn block); the rest is read-only. The card is still
  redrawn only when `ledgerKey` changes: its key gains the needs' met flags (they change on a delivery or a month's
  turn only).

**The "Also buys" line** names the needs ("Also buys, at half price, and grows faster on: 🍞 food, ✉️ post…").

**Map label.** A city's detail line gains its asked needs as icons after its wants, a missing one faded
("City ★ · wants iron 2/10 · 🍞✉️🍫" with 🍫 at half opacity). Compact labels don't show it.

**The board** keeps its badge (the good it wants most) and gets the line pegs of the other spec; no needs on it (the
board is too small for both).

**News.** The first time a city has all its asked needs met: "Rookhurst has everything it needs day to day: it grows
faster". No message when one lapses.

### Game mode's goals and research

- **Goal** `everyday-goods` ("A city's everyday goods": a city with two needs met at once), after `grow-town`'s city
  goals, pointing at the Food row ("Show me" opens the town card on Grow). It must be reached by the play-through's
  own path (below) or be on `GOALS_NOT_REACHED` with a reason.
- **Research:** no new cards. The blurbs of Dairy farm, Orchards, Post office, Juice works and Toy workshop gain "Cities
  grow faster with it" (`blueprints.ts`), and the research ranking in `balance.test.ts` (which scores goods no town
  needs to grow low) learns that a need's goods are worth something once a city asks for it.
- **Grand projects, places, smiles:** unchanged and they stack: smiles cut the wants, the needs' bonus and the road's
  bonus add to what counts.

### Sandbox

Unchanged: Sandbox towns don't level, so there's nothing to speed up. The town card there shows no Everyday goods
group. (Open question 4.)

## Saves

- Two new optional fields on the save's economy, written only when non-empty, exactly like `roadGot`:
  `needsGot: [townId, {kind: n}][]` and `needsLast: [townId, {need: monthIndex}][]` (`save.ts`, `save-schema.ts`,
  ints ≥ 0, needs from a fixed list so an unknown key is a `LoadReport` drop).
- **Old saves load with nothing lost:** with neither field the bonus is zero, so every town's level, wants and got are
  exactly what they were (`townStatus` is pure). The corpus test (`src/persist/corpus.test.ts`) proves it on every
  save in the repo: nothing clamped or dropped, round trip equal.
- **Version:** an optional, additive field needs no bump (as `roadGot` didn't). If the build bumps `SAVE_VERSION` to
  16 anyway (for instance because it lands with something else that does), it adds a v15 save to
  `src/persist/fixtures/` (there is none yet: v12 and v14 only), saved from a v15 game with grown
  cities, and the corpus test loads it.
- **Maxima:** `save-maxima.test.ts` builds a fixture with every town's `needsGot` at its largest and every need's
  `needsLast` set.
- **Cloud merge:** these fields are layout-side economy state, not progress: no merge rule changes.

## Cost: near zero when idle

- **Per frame: nothing.** Met-ness changes only in `Economy.receive` (a delivery) and on a month's turn (checked where the card's key is built, by
  the month index, not by a timer).
- **Per delivery:** one array read and, for a wanted good, one integer add: the same as the road's bonus.
- **`growthOf`** adds one small bag: it is called where it is today (UI and growth checks, not per frame).
- **UI:** the town card and map labels rebuild only when their keys change (a met flag is one bit in the key). No new
  draw calls, materials or textures.
- **Memory:** two small maps keyed by town (a bag and four ints each).
- **Measure:** `npm run bench:tick` before and after (delivery-heavy tick), `npm run perf` idle CPU; both should be
  within noise.

## Tests: the player's path, the payoff asserted

- **Unit** (`towns.test.ts`, and a new `town-needs.test.ts`):
  - with no needs met, a town's status is identical to today's for a long random delivery sequence (golden);
  - each met need adds exactly 1 in 8 of the wanted goods' units; a lapse (three months without) stops new credit but
    takes none back;
  - a need not asked at a level (Food at Town) gives nothing; Food asked at City, Treats at City ★;
  - staples still pay half price and are still taken at every level.
- **Ledger** (`town-ledger.test.ts`): the Everyday goods rows, peg vs hole, the faded next need, the Find / Learn
  actions, the stamp's share; `ledgerKey` changes on a met flag and not otherwise.
- **Play-through** (`src/play/balance.test.ts`): the player learns Orchards (cheap: 8 planks, 60 coins, after the first
  City) and Post office (already in `CIVIC_WISH`) through the research board, puts the orchard down by tray drop,
  adds it to its goods line through the line sheet, and its fruit reaches a city: assert the **payoff**, that the
  city's Food need is met and its `needsBonus` is above zero and it reaches City ★ with fewer wanted goods delivered
  than the same seed without the orchard. The `everyday-goods` goal is reached on that path in the long part; if the
  fast part can't (the orchard comes after its first City), it goes on `GOALS_NOT_REACHED` with that reason, and the
  guard test holds it.
- **E2E `e2e:town-needs`** (new, 390×844 touch; a rule in `scripts/e2e/affected.mjs` for `town-ledger.ts`,
  `town-life.ts`, `towns.ts`): a saved game at a City (fixture shortcut allowed: getting to a City isn't what's
  tested) with Orchards learned; through the UI: drag an orchard from the tray, add it to the line on the line sheet,
  run until fruit is delivered; open the town card: the Food row's peg is green and the stamp says "1 of 2"; then run
  on and assert the town's goods count toward growth faster (the header's "have" rises by more than the units
  delivered).
- **Balance:** `npm run balance:sweep` (seeds 0–200) before and after: every band still met (the City band can't move:
  needs start at City); add to each seed's BANDS line the minute of City ★ and City ★★ and the needs met at each, and
  check that no seed reaches City ★ later than before. `BALANCE_MINUTES=300` for the late-game band (coins an hour
  after the first City ★): coins should not fall (staples are still paid). Summarise both in the commit.

## Open questions (with a recommendation)

1. **Bonus, or slower without?** Either more growth for met needs on today's table (this spec), or raising the city
   wants and letting met needs bring them back. *Recommend the bonus first:* it can't make any town slower than today,
   old saves and the bands don't move, and the sweep shows how much faster supplied cities get. If cities then grow too
   fast, raise the post-City wants by the measured share in a second step.
2. **How strong?** *Recommend 1 in 8 per met need* (all four: a third fewer goods per level), tuned by the sweep.
3. **How fresh is "lately"?** *Recommend this game month or the two before* (4–6 minutes at normal speed): long enough
   for one train on a long line, short enough that a cut line shows on the card.
4. **Sandbox?** *Recommend nothing there*, since its towns don't level. (Alternative: the card's rows as information,
   which kinds it's getting, with no effect.)
5. **Which groups?** *Recommend the four above;* water and oil stay plain staples (they read as industry, not daily
   life). Fish comes in with Food when harbours do.
6. **Show the needs on the 3D board?** *Recommend no:* the board carries the wanted good's badge and the line pegs;
   the card and the map label carry needs.
