# City specialties, and a wonder for each

Status: agreed with the user 2026-12-24. Steps 1 to 3 built; 4 to come.

## Why

The user: "I don't like how you can build the same wonder at multiple cities... we should maybe add more wonders. I think
the cities specialties system could be overhauled." Nothing made one city different from another: the civic places save
about 1 of 44 goods each and were built on 0 of 29 saved maps, and twelve goods chains had no use past half price
(`docs/agents/reports/2026-12-10-feature-audit.md`). This takes the place of "Specialties per star" in
`2026-11-28-game-arc.md` §4 (a good picked at random per star): the player picks, and it does something.

## The rule

A City ★ picks one specialty, for good, on its card's Projects tab. Picking is free. One that hasn't picked grows as ever.

| Specialty | Asks for (one a star, in turn) | Gives | Its own project |
| --- | --- | --- | --- |
| Market | bread, cheese, jam | full price for all food there | Great Exhibition |
| Workshop | tools, paint, glass | engines and wagons a third less to make, everywhere | the Flyer |
| Resort | juice, ice cream, chocolate | twice the riders at its stations | World's Fair wheel |
| University | furniture, glass, paint | schools study 1.5x as fast | the Dinosaur museum |
| Port (a harbour nearer it than any other town) | fish, oil, cars | boats pay 1.5x | the Bridge to the Far Shore (step 4) |

- The good is on top of the star's usual ones: 6 at City ★, half again each star (as furniture).
- Picking never lowers a level: the levels under the city's own want what they did (`Specialised.from`).
- Two cities may pick the same; a perk for the whole railway counts once.
- The Cathedral, Royal Train and Grand Central stay any City ★'s. Every project is one per map. A project already
  started on an older map goes on, whatever its city picks.
- Port first asked for cocoa "from abroad". No town takes cocoa, and the routing reads what a town takes in a dozen
  places, so it asks for oil and cars, which towns take and nothing needed.

## Code

`src/game/specialty.ts` (the table, wants, perks, picking), `src/ui/specialty-row.ts`, `Economy.specialties` (saved as
`specialties`), `Grand.city`. Wants join `townStatus`; prices `payFor`; making `priceOf`; study `researchSpeed`; boats
`portPays`; riders `specialtyRiders`. Tests: `specialty.test.ts`; `e2e:grand` picks two by taps.

## Steps

1. **Specialties and the existing projects.** Built.
2. **The Flyer**, a Workshop city's: the fastest train. Built, as a grand project of three stages and 500 coins (iron and
   tools; planks and furniture; paint and glass) and a gift like the Royal Train's: an engine and three carriages. Twice
   a plain engine's speed (a fully overhauled express is 1.8x), pulls 6, riders pay 1.5x; never made, swapped, painted or
   overhauled. Left out of `2026-11-28-game-arc.md` §3.2: steel and the steelworks (a goods chain of its own, for one
   project) and the record run with its time on a board (a good next addition). Its tile and the Royal Train's are on the
   Trains tab's new Special trains shelf: the Royal Train had no tile, and came only out of its shed.
3. **The Dinosaur museum**, a University city's (the user's pick, 2026-12-24; an Observatory was planned here, but the
   game has one already, a hilltop stop from the tech tree). Built: three stages and 450 coins (stone and bricks; planks
   and tools; glass and paint). It pays `MUSEUM_COINS` (3) a month for each sticker earned (`museumVisitors`): the
   wheel's tickets at 20 stickers. Stickers were hidden till every goal is done, so finishing it opens the sticker book,
   whose page says what they pay. A long hall and a slot-together wooden dinosaur, in `src/catalogue/assets/grand.ts`.
4. **The Bridge to the Far Shore**, a Port's: new land. Its design, proposed: `2026-12-24-far-shore.md`.
