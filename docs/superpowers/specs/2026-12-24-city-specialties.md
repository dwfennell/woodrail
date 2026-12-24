# City specialties, and a wonder for each

Status: agreed with the user 2026-12-24. Step 1 built (`claude/compassionate-fermi-9ln2dc`); steps 2-4 to come.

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
| Workshop | tools, paint, glass | engines and wagons a third less to make, everywhere | the Flyer (step 2) |
| Resort | juice, ice cream, chocolate | twice the riders at its stations | World's Fair wheel |
| University | furniture, glass, paint | schools study 1.5x as fast | the Observatory (step 3) |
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
2. **The Flyer**, a Workshop city's: the fastest train (`2026-11-28-game-arc.md` §3.2, as a grand project).
3. **The Observatory**, a University city's.
4. **The Bridge to the Far Shore**, a Port's: new land. Its own design note first (§3.3, §9.6 there).
