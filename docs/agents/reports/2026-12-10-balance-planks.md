# Balance sweep: "no planks into a town for 45 min" (seeds 12 and 36)

Branch `claude/balance-planks`. The question: why do seeds 12 and 36 go 45+ minutes with no planks into a town? Is it
the play-through's player making a poor but legal choice, a map shape the game handles badly, or a routing jam?

## Short answer

- **Not a routing jam.** The dispatcher off and on give the same play: gap 45.6 min on both seeds, and every SUMMARY
  field the same. Neither seed has a stuck train, section wait or head-on (`stuck 0.0min`, `sectionWait 0.0min`,
  `headOn 0`).
- **It's a line shape the game handles badly, and a player would hit it.** One goods train runs there and back on a
  16-stop line. The planks are loaded on the way back from the sawmill toward the forest, so the Research-first school
  and the workshop's 7-plank spare take them first. A town past the sawmill (Thimble Cross) gets planks only when
  nothing nearer wants them. It sat at **8/14 from minute 33 to 79**.
- **The harness made it worse by reacting too narrowly.** The play-through's player sets the school to Shares with
  towns only for a town at **0** planks (`schoolThrough`). A town stuck at 8/14 never counted, though its card shows the
  same bar for 46 minutes. The workshop rule (`shopThrough`) already counts a town as starved after 15 minutes with
  no planks in.
- **When it started:** #89 (69d3a7a, "Stuck players…"). Its bridge goal lays a ramp, a bridge and a ramp on the
  siding's end, which costs about 12 planks early. The farm comes at 31 min, not 26, and the whole first hour shifts.
  Bisect, same seeds, dispatcher off:

  | commit | seed 12 gap | seed 36 gap |
  |---|---|---|
  | 2a661e7 (before #89) | 17.1 min | 25.7 min |
  | 69d3a7a (#89) | **45.6** | **45.6** |
  | main 1f1e8f9 | **45.6** | **45.6** |

  That fits the sweep history: step 4's report (on top of `aae9d8c`, before #89) has 6 seeds missing a band on 0-200;
  step 5's and step 6's (after #89) have 34.

- **Fix (player script only, small).** The play-through's player now also sets the school to Shares with towns when
  every town on the line that wants planks has had none for 15 min (`STARVED`, as `shopThrough` counts it). That is
  no town growing for a quarter of an hour while the engine card says "Keeping planks for the school". Seeds 12 and
  36: gap **45.6 → 35.4 min**, with research by 180 the same as main. Before/after sweeps are below.

## The 34 misses on 0-200, and the branch's

Main's misses are from the step 5 and step 6 reports (main and branch the same there, the dispatcher off and on the
same). The branch's are from this branch's own 0-200 sweep, dispatcher off:

| band | main (0-200) | branch (0-200, dispatcher off) |
|---|---|---|
| no planks into a town for 45 min | 33 seeds | **6**: 53, 74, 75, 91, 106, 176 |
| City by minute 90 | 6: 53, 74, 75, 91, 106, 176 | 6: the same |
| coins at 180 at least 100 | 1: 181 | 0 |
| no research stall over 15 min | 0 | 1: **49** (new) |
| seeds missing a band | **34** | **7** |

(Main's 34 seeds have 40 misses between them, since some miss two bands. I didn't run main's 0-200 here; its plank
seeds aren't listed in those reports.)

**The six left (53, 74, 75, 91, 106, 176)** are another case, the same on main and the branch: City at 93, gap
47.7 min (seeds 53 and 74, run on main here, have identical BANDS). On these seeds the bridge goal never completes.
It's the current goal from about minute 35, and the log says "COULDN'T lay a bridge on the siding" at 93 or 147 min.
Thimble Cross sits at 8/14 as on seeds 12 and 36, but the new rule never fires there; I haven't traced why. That's the
next thing to look at: why the bridge on the siding fails on these seeds (`bridgeRoom` passed when the siding went in),
and whether the school's rule sees a held plank there.

**Seed 49 (new miss):** the longest stall goes 14.0 → 24.0 min, on Goods engine from minute 99.8 to 124.5. That
research was waiting on **flour**, with the school on Research first all that time, so the stall isn't a plank famine
and isn't exempt. The new rule fired once, at 62 min (7 min of sharing). After that the play diverges, and the stall
comes from that divergence, not from the school sharing at the time. On main, seed 49's longest stall is 14.0 min,
just under the band.

## Seed 12, step by step (main, dispatcher off)

Seed 36 is the same player until minute 79, so it has the same gap: same goals, same goods train. Only some reward
cards differ.

- **0-31 min.** The goals as usual. The switch goal's siding and the bridge goal's ramps and bridge on the siding's end
  cost planks: the farm comes at 31 (26 before #89). By 35 min Larkfield and Elderwick are full at 14/14 planks and
  wait for flour. Thimble Cross gets its last planks at about 33 and stands at 8/14.
- **32 min.** The goods train is made up as engine + timber, timber, hopper, coach (a plain engine pulls 4). Two
  flatbeds carry 6 logs a lap. The forest sits full at 12 logs most of the hour, and the log shows "no planks sawn for 5
  minutes" at 45 and 57.
- **The line** (routed from 50 min): forest → town#3 → workshop → town#2 → school → sawmill → **town#4 (Thimble
  Cross)** → mill → farm, and back. Logs go into the sawmill on the way out (stop 5). The planks are ready only by
  the way back (stop 11), and from there the train goes toward the school, the workshop and two full towns. Thimble
  Cross gets planks only if some are left at the sawmill when the train next comes out.
- **Where the planks went** (`BALANCE_CARGO=30-80`):
  - 37.7 min: 6 to the workshop's yard, filling it to its 7-plank spare (`WORKSHOP_SPARE`);
  - 40.5: 5 to the school for Mills;
  - 47.5 → 48.6: 6 to the school;
  - 55.7: 6 to the workshop (its yard was empty after it made the mill at 49.9);
  - 67.1: the workshop to 7, and the train kept 2 for the school. Halts started at 68 with Research first, so those
    2 rode past Thimble Cross at 70.0 (`town#4[] mill#9`) and went to the school at 72.6.
- **79 min.** Larkfield becomes a city and wants planks again (5/22 at 80). The gap closes at 45.6 min.

The harness's existing rules didn't fire:
- `schoolThrough` needs a town at 0 planks for 5 min. Thimble Cross was at 8.
- `shopThrough` needs the workshop's yard at 20 or more. It held 7.
- The research stall band is exempt for this plank famine (one goods train, 20+ stops), but the gap band isn't.

Repro: `BALANCE=1 BALANCE_SEED=12 BALANCE_CARGO=30-80 npx vitest run --silent=false src/play/balance.test.ts` (add
`BALANCE_MINUTES=82` for a shorter run).

## What a player meets here (game issues, not changed on this branch)

1. **On a there-and-back line, a town past the sawmill is fed last.** The train loads the sawmill's planks on the way
   back, and they go to whatever comes first on that leg. A town between the sawmill and the far end gets only what's
   left. Nothing on the cards says that this is why its bar doesn't move.
2. **Research first is now the default for a new school (#89),** so a player who never opens the school's card holds
   planks past every town while research runs. The cue is on the engine card ("Keeping planks for the school") and
   the stuck town bar. #89 made it the default for a good reason: sharing starved the school in players' snapshots.
   It does have this cost on long lines.
3. **Two flatbeds aren't enough supply** for a 16-24 stop line once the hopper and the coach or van take the plain
   engine's other two slots. The harness comments record that a third flatbed in their place, and a second goods
   train, were tried before and made things worse (`starvedFor`'s note: 18 of 19 seeds failed, or the trains jammed).

Each of these is an economy or design decision, bigger than this task. Nothing here is a routing bug.

## The fix

`src/play/balance.test.ts`, `Playthrough.schoolThrough`, player script only:

- A town counts as starving if it's been at 0 planks for 5 min (as before). New: when **every** town on the line that
  wants planks has had none in for 15 min (`STARVED`, from `planksIn`, the record `shopThrough` keeps), all of them
  count. Only then, with the train holding planks for the school (the engine card's "Keeping planks for the school"),
  does the player set the school to Shares with towns, as before.
- The school goes back to Research first when every town it shared for has had planks **since** the share, or after
  10 min (as before). For a town at 0, "has had some" means the same as before.
- After the school goes back, the 15 min start again for those towns, as the 0-plank rule's counter restarts
  (`emptyFor`).

No game rule changed. The player's actions are the game's own card setting (`setTakesAll`), as before.

### A first version that went too far

The first try counted **any one** town whose bar hadn't moved for 15 min. It fixed seeds 12 and 36, but research
paid for it. On the first 15 seeds of the sweep (dispatcher off):

| seed | main: researched, longest stall | any one town stuck |
|---|---|---|
| 0 | 17, 14.0 | 13, 36.3 (exempt) |
| 5 | 16, 14.2 | 12, 46.8 (exempt) |
| 6 | 16, 14.2 | 12, 35.3 (exempt) |
| 8 | 14, 12.9 | 13, 51.1 (exempt) |
| 9 | 12, 18.8 (exempt) | 11, 39.1 (exempt) |

A city's bar often stands still for 15 min while the other towns are fed, so the school kept sharing. Those stalls
pass only through the plank-famine exemption, and seed 0's gap got longer (16.3 → 31.6). Without the 15-min restart,
the same version shared 10 minutes in every 12 late in seed 36: a 55-min stall, 9 researched, not 10. The version on
this branch (every wanting town stuck) leaves seeds 0, 5 and 6 exactly as on main. Seed 8 keeps main's bands (coins
1099 → 1561).

| seed (dispatcher off) | main gap | branch gap | main stall | branch stall | researched (main → branch) |
|---|---|---|---|---|---|
| 12 | 45.6 | 35.4 | 9.3 | 9.4 | 13 → 13 |
| 36 | 45.6 | 35.4 | 24.0 (exempt) | 33.9 (exempt) | 10 → 10 |

## Sweeps, seeds 0-40

`BALANCE=1` play-through per seed (what `npm run balance:sweep -- --from 0 --to 40` runs). "Main" is `1f1e8f9`, the
branch's base; "branch" is this commit. Run four at a time on 4 cores, about 50 s a seed.

| | dispatcher off | dispatcher on (`ROUTING_DISPATCHER=1`) |
|---|---|---|
| main | 2 missed: 12, 36 (no planks into a town for 45 min) | 2 missed: 12, 36 (same) |
| branch | **0 missed** | **0 missed** |

With the dispatcher off and on, every seed's BANDS line is the same, on main and on the branch (41 of 41 each). The
change doesn't touch routing, and the two modes stay the same play.

Over the 41 seeds (dispatcher off):

| | main | branch |
|---|---|---|
| longest gap with no planks into a town | mean 25.0, max 45.6 min | mean 24.1, max 37.6 min |
| gaps of 35 min or more | 12, 36, 38 | 9, 12, 21, 36 (35.4-37.6) |
| researched by 180 | mean 13.02 (534), fewest 10 | mean 12.90 (529), fewest 10 |
| longest research stall | mean 15.9; 17 over 15 min, all exempt (plank famine) | mean 15.8; 11 over 15 min, all exempt |
| coins at 180 | median 1179 | median 1185 |
| City | | the same minute on every seed |

The 28 seeds whose BANDS line changed (`researched, City, gap, stall, coins`; "(ex)": the stall is exempt as the plank
famine):

| seed | main | branch |
|---|---|---|
| 2 | researched 13, City 88, gap 31.6 min, stall 25.6 min (ex), coins 504 | researched 13, City 88, gap 31.6 min, stall 25.6 min (ex), coins 492 |
| 3 | researched 14, City 80, gap 24.6 min, stall 10.3 min, coins 1179 | researched 14, City 80, gap 16.6 min, stall 10.6 min, coins 1043 |
| 4 | researched 12, City 90, gap 24.6 min, stall 7.2 min, coins 970 | researched 12, City 90, gap 24.6 min, stall 10.5 min, coins 1000 |
| 8 | researched 14, City 74, gap 23.2 min, stall 12.9 min, coins 1099 | researched 14, City 74, gap 23.2 min, stall 12.9 min, coins 1561 |
| 9 | researched 12, City 76, gap 24.8 min, stall 18.8 min (ex), coins 1097 | researched 13, City 76, gap 37.6 min, stall 19.0 min (ex), coins 932 |
| 10 | researched 12, City 88, gap 31.6 min, stall 30.4 min (ex), coins 891 | researched 10, City 88, gap 31.6 min, stall 21.0 min (ex), coins 1185 |
| 11 | researched 12, City 88, gap 26.6 min, stall 18.4 min (ex), coins 938 | researched 12, City 88, gap 26.6 min, stall 11.1 min, coins 1001 |
| 12 | researched 13, City 79, gap 45.6 min, stall 9.3 min, coins 1343 | researched 13, City 79, gap 35.4 min, stall 9.4 min, coins 1225 |
| 13 | researched 13, City 76, gap 24.8 min, stall 12.5 min, coins 1316 | researched 13, City 76, gap 24.8 min, stall 10.2 min, coins 1170 |
| 14 | researched 11, City 80, gap 17.6 min, stall 6.5 min, coins 2021 | researched 11, City 80, gap 14.3 min, stall 6.5 min, coins 1971 |
| 18 | researched 12, City 80, gap 17.6 min, stall 18.7 min (ex), coins 1849 | researched 12, City 80, gap 14.3 min, stall 13.3 min, coins 1676 |
| 21 | researched 11, City 76, gap 24.8 min, stall 16.6 min (ex), coins 1622 | researched 13, City 76, gap 37.6 min, stall 19.0 min (ex), coins 932 |
| 23 | researched 15, City 74, gap 23.2 min, stall 15.8 min (ex), coins 139 | researched 14, City 74, gap 23.2 min, stall 13.1 min, coins 117 |
| 25 | researched 12, City 88, gap 26.6 min, stall 18.4 min (ex), coins 908 | researched 12, City 88, gap 26.6 min, stall 10.4 min, coins 1171 |
| 26 | researched 12, City 80, gap 17.6 min, stall 14.7 min, coins 1595 | researched 12, City 80, gap 15.3 min, stall 12.3 min, coins 1426 |
| 27 | researched 12, City 90, gap 24.6 min, stall 7.2 min, coins 1130 | researched 12, City 90, gap 24.6 min, stall 10.5 min, coins 1160 |
| 28 | researched 12, City 74, gap 23.2 min, stall 12.3 min, coins 1964 | researched 12, City 74, gap 23.2 min, stall 12.4 min, coins 1955 |
| 29 | researched 11, City 80, gap 17.6 min, stall 12.4 min, coins 1801 | researched 12, City 80, gap 14.3 min, stall 18.7 min (ex), coins 1976 |
| 30 | researched 12, City 74, gap 23.1 min, stall 16.4 min (ex), coins 1552 | researched 11, City 74, gap 23.2 min, stall 12.5 min, coins 1612 |
| 31 | researched 11, City 74, gap 23.2 min, stall 12.5 min, coins 1832 | researched 11, City 74, gap 23.2 min, stall 12.5 min, coins 1831 |
| 32 | researched 11, City 76, gap 24.8 min, stall 16.6 min (ex), coins 1812 | researched 12, City 76, gap 24.8 min, stall 6.8 min, coins 1741 |
| 33 | researched 13, City 74, gap 33.7 min, stall 12.7 min, coins 1051 | researched 13, City 74, gap 23.2 min, stall 12.7 min, coins 1052 |
| 34 | researched 12, City 80, gap 17.6 min, stall 18.7 min (ex), coins 1709 | researched 12, City 80, gap 15.3 min, stall 12.3 min, coins 1366 |
| 35 | researched 14, City 80, gap 27.7 min, stall 10.3 min, coins 1001 | researched 14, City 80, gap 27.8 min, stall 10.6 min, coins 1179 |
| 36 | researched 10, City 79, gap 45.6 min, stall 24.0 min (ex), coins 2148 | researched 10, City 79, gap 35.4 min, stall 33.9 min (ex), coins 1858 |
| 38 | researched 15, City 86, gap 38.6 min, stall 17.7 min (ex), coins 287 | researched 13, City 86, gap 32.0 min, stall 10.3 min, coins 730 |
| 39 | researched 12, City 74, gap 23.5 min, stall 9.7 min, coins 1577 | researched 12, City 74, gap 23.2 min, stall 10.2 min, coins 1590 |
| 40 | researched 14, City 73, gap 26.3 min, stall 9.5 min, coins 523 | researched 10, City 73, gap 26.3 min, stall 43.0 min (ex), coins 1883 |

What it costs:
- **Seeds 9 and 21:** the gap grows 24.8 → 37.6 min. Still under 45, but it's the branch's longest.
- **Seed 40:** research by 180 goes 14 → 10, and the longest stall 9.5 → 43.0 (exempt). The new rule fires once (72
  min, 10 min of sharing). After that the play differs, and the old 0-plank rule shares four times between 127 and
  178 min.
- **Seed 10:** 12 → 10 researched.

What it gains: the two misses pass; seeds 3, 33 and 38 have shorter gaps; seeds 11, 18, 23, 25, 30, 32 and 34 have
shorter stalls (under 15 min, no exemption needed); seed 38 has 287 → 730 coins.

Overall the branch is about even with main on research (534 → 529 researched over 41 seeds) and coins, and better on
the longest plank gap.

## Checks

- `npm run lint`, `npm run typecheck`: clean.
- `npx vitest run src/play/balance.test.ts` (the goals play-through in `npm test`): 5 passed, 2 skipped.
- Nothing under `src/routing`, `src/economy` or `src/game` changed. The diff is the play-through's player script only.
