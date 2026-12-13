# The dispatcher on simple maps (2026-12-13)

Branch `claude/dispatcher-simple-maps`, off main `e265aa0b`. The question: is the train dispatcher (☰ "Train dispatcher
(beta)", `ROUTING_DISPATCHER=1 BALANCE_DISPATCHER=1 TICK_DISPATCHER=1 JAMS_DISPATCHER=1`) as good as off on the small
layouts most players build, early in the game above all? The 24 jams reference maps are mostly busy and tight. No
dispatcher code is changed here: this measures. "Off" is new games' default (sections and the router), "on" the
dispatcher.

## Verdict

**Not yet as good as off on simple maps. Where it differs, it's mostly worse, and the worst case is the one most players
meet first.**

- **One train: identical.** Every one-train map, hand-built or from the play-through (7 maps × 3 seeds), makes the same
  stops, first delivery and stands, on and off.
- **Two trains, plain cases: the same within ±1.3 stops.** An oval with a passing loop (with or without signals, one
  line or two), a 1- and a 2-platform terminus, farm → mill → bakery on a single line.
- **Worse:**
  - **The play-through's own early two-train line** (just after the player lays a passing loop and adds a second train):
    158 → 42 and 160 → 23 stops. The two trains stand nose to nose on single track for the rest of the run (1351 s and
    1792 s), with "Waiting for the line" on both cards. **No jam is counted and no invariant breaks: a silent
    standstill.** Traced below (cause 1).
  - **A 2-track yard** (oval-yard): 106 → 66 stops. Its two yard roads serve one train at a time (cause 2).
  - **A figure of eight with two trains**: 75.7 → 43.0 stops, 4 → 10.7 jams (cause 3).
  - **Point to point with two trains**: a jam at 41 s that off doesn't have (cause 4).
  - **Two trains on a single line with no loop**: −3.7 stops, and the card no longer says the line needs a passing loop
    (off: "needs a loop" for 638 train-seconds; on: "stuck: in the way" for 1045).
- **Better:** a branch off an oval, +14.3 stops (first jam 97 → 177 s); farm → mill → bakery round an oval, +8.0 (first
  jam 55 → 167 s).
- **Totals, 22 maps × 3 seeds:** stops 2114.7 → 1804.7 (−14.7%), jams 40.3 → 46.0. The 17 hand-built maps alone:
  1545.3 → 1487.7 (−3.7%).
- **No invariant breaks** on the simple maps in either mode. The play-through with two trains a line does break one
  (balance:sweep below): `twoOwners` on 3 of 20 seeds and `deadlock` on 1, with the dispatcher on; none off.
- **Cards:** no train stood without a reason on its card in either mode (0 s "unexplained"). The on-mode standstill
  (cause 1) is explained, but wrongly: "Waiting for the line" on both trains, for good.
- **Decision cost** (each map alone on an idle machine): p98 0.3–1.3 ms on the hand-built maps, under the 1.5 ms bar.
  On the play-through's starter map it's 1.2–1.7 ms, and three of its five maps are over the bar. Its p50 is about 3×
  the hand-built maps'.

**The simple maps add one thing to the default-on bar.** A layout an early player has (one line, two trains, one
passing loop, no signals) must not stand still. The player has no signals to add, and the card gives them nothing to act
on. Cause 1 is the case to fix first.

On the reference-style own-01..12 maps the dispatcher is well ahead (+11.2% stops), as the reference report has it, but
own-07, own-08 and own-10 still lose (below).

## What was built

`npm run jams -- --set simple --seeds 3` runs the maps in `src/play/bugmaps/simple/` (22 maps). `scripts/jams.mjs`
passes `JAMS_SET=simple` and `src/play/jams.test.ts` globs that folder in place of the reference maps.

**17 hand-built layouts** (`src/play/own-maps/simple.ts`, written by `SIMPLE_MAPS=1 npx vitest run
src/play/own-maps/simple-maps.test.ts`):
- Laid by `Build` as the own-NN maps are: every piece goes through the Editor and the tray's placement rules, depots are
  made as a drop makes them, trains come out of the box, and lines are made as the line sheet makes them.
- No signals, as an early player has none (the goals player never places one). simple-18 is simple-03 with a pair at
  each loop road.
- Trains are an engine and three wagons.

| map | what |
|---|---|
| simple-01-oval-one | an oval, forest and sawmill, 1 train |
| simple-02-oval-two | the oval, 2 trains on one line, no loop (both the same way round) |
| simple-03-oval-loop-two | an oval with 1 passing loop, 2 trains on one line |
| simple-04-oval-loop-two-lines | the same, 2 lines of 1 train (logs, grain) |
| simple-05-p2p-runround-one | point to point, a run-round loop at each end, 1 train |
| simple-06-p2p-runround-two | the same, 2 trains on one line |
| simple-07-terminus-one | a 1-platform terminus, single line with 1 loop in the middle to a far stop, 2 trains |
| simple-08-terminus-two | a 2-platform terminus behind points, single line with 1 loop to a 2-road far end, 2 lines of 1 train |
| simple-09-branch-off-oval | an oval with a branch to a dead-end farm, 1 train round the oval, 1 shuttle from the branch |
| simple-10-figure-eight-one | a figure of eight over a diamond, 1 train |
| simple-11-figure-eight-two | the same, 2 trains on one line |
| simple-12-oval-yard | an oval with a passing loop, the forest a 2-track yard under one crane, 2 trains on one line |
| simple-14-single-line-one | two stations on a single line, no loop, 1 train |
| simple-15-single-line-two | the same, 2 trains on one line |
| simple-16-chain-line | farm → mill → bakery on a single line with 2 loops, a grain train and a flour train |
| simple-17-chain-oval | farm → mill → bakery round an oval with 1 loop, 2 grain trains and a flour train |
| simple-18-oval-loop-signals | simple-03 with a signal pair at each end of each loop road |

**5 worlds from the balance play-through**:
- What they are: the starter map, the player's own track, its line and trains. Written by the new
  `BALANCE_MAP_AT=<minutes> BALANCE_MAP_DIR=<dir>` in `balance.test.ts`.
- Before routes are learned (about minute 45–55), the play-through runs its train by hand, which the dispatcher doesn't
  hold. So these are taken just after routes are learned.
- `balance-s{1,2,3}-t1-m{60,90,105}`: one train on a line of 16–22 stops.
- `balance-s{1,3}-t2-m{62,65}`: `BALANCE_TRAINS_PER_LINE=2`, two trains just after the player laid a passing loop (9
  pieces) and put the second train on. With the dispatcher off, the play-through itself jams that second train at
  minute 66 and picks it up, so this two-train state is what an early player has.

**Measures added to every jams run** (the reference set too):
- `firstDelivery`: the first goods unloaded at a depot.
- `cards`: each second, each lever-on routed train that stands and isn't busy by its own choice. Its card's kind is
  counted. "Unexplained" is a card with no reason to stand (Running, Starting, Slowing, or Held up naming no train) for
  3 s or more. Also counted: waits naming no train.

Every map is in `src/persist/corpus.test.ts`'s glob (`bugmaps/**`): each loads and round-trips.

## Simple maps, off → on

Seeds 1–3 (`startsOf`: trains set going 0–9 s late), 1800 s each, means over seeds, judged as the jams bar does.

| map | stops off → on | Δ | jams off → on | 1st jam s off → on | longest stand s off → on | 1st delivery s off → on | breaks off / on |
|---|---|---|---|---|---|---|---|
| balance-s1-t1-m60 | 86.7 → 86.7 | +0.0 | 0.0 → 0.0 | none → none | 0 → 0 | 10 → 10 | 0/3 / 0/3 |
| balance-s1-t2-m62 | 158.0 → 42.0 | -116.0 | 0.0 → 0.0 | none → none | 38 → 1351 | 42 → 43 | 0/3 / 0/3 |
| balance-s2-t1-m90 | 72.0 → 72.0 | +0.0 | 0.0 → 0.0 | none → none | 0 → 1 | 267 → 267 | 0/3 / 0/3 |
| balance-s3-t1-m105 | 93.0 → 93.0 | +0.0 | 0.0 → 0.0 | none → none | 0 → 0 | 85 → 85 | 0/3 / 0/3 |
| balance-s3-t2-m65 | 159.7 → 23.3 | -136.3 | 0.0 → 0.0 | none → none | 38 → 1792 | 49 → 631 (1 none) | 0/3 / 0/3 |
| simple-01-oval-one | 90.7 → 90.7 | +0.0 | 0.0 → 0.0 | none → none | 0 → 0 | 66 → 66 | 0/3 / 0/3 |
| simple-02-oval-two | 183.0 → 183.0 | +0.0 | 0.0 → 0.0 | none → none | 0 → 1 | 50 → 50 | 0/3 / 0/3 |
| simple-03-oval-loop-two | 64.7 → 64.0 | -0.7 | 0.0 → 0.0 | none → none | 76 → 76 | 111 → 114 | 0/3 / 0/3 |
| simple-04-oval-loop-two-lines | 79.0 → 78.0 | -1.0 | 0.0 → 0.0 | none → none | 55 → 59 | 149 → 153 | 0/3 / 0/3 |
| simple-05-p2p-runround-one | 52.0 → 52.0 | +0.0 | 0.0 → 0.0 | none → none | 0 → 0 | 53 → 53 | 0/3 / 0/3 |
| simple-06-p2p-runround-two | 78.7 → 79.0 | +0.3 | 0.0 → 1.0 | none → 41 | 19 → 37 | 60 → 128 | 0/3 / 0/3 |
| simple-07-terminus-one | 133.0 → 133.0 | +0.0 | 0.0 → 0.0 | none → none | 9 → 9 | 65 → 65 | 0/3 / 0/3 |
| simple-08-terminus-two | 91.3 → 90.0 | -1.3 | 0.0 → 0.0 | none → none | 14 → 13 | 71 → 71 | 0/3 / 0/3 |
| simple-09-branch-off-oval | 88.0 → 102.3 | +14.3 | 11.0 → 8.0 | 97 → 177 | 36 → 155 | 61 → 61 | 0/3 / 0/3 |
| simple-10-figure-eight-one | 43.0 → 43.0 | +0.0 | 0.0 → 0.0 | none → none | 0 → 0 | 127 → 127 | 0/3 / 0/3 |
| simple-11-figure-eight-two | 75.7 → 43.0 | -32.7 | 4.0 → 10.7 | 60 → 65 | 36 → 94 | 135 → 160 | 0/3 / 0/3 |
| simple-12-oval-yard | 106.0 → 66.0 | -40.0 | 0.0 → 0.0 | none → none | 50 → 34 | 63 → 68 | 0/3 / 0/3 |
| simple-14-single-line-one | 81.0 → 81.0 | +0.0 | 0.0 → 0.0 | none → none | 0 → 0 | 67 → 67 | 0/3 / 0/3 |
| simple-15-single-line-two | 67.0 → 63.3 | -3.7 | 17.3 → 17.0 | 40 → 41 | 42 → 67 | 82 → 83 | 0/3 / 0/3 |
| simple-16-chain-line | 95.3 → 95.0 | -0.3 | 0.0 → 0.0 | none → none | 11 → 16 | 95 → 103 | 0/3 / 0/3 |
| simple-17-chain-oval | 152.3 → 160.3 | +8.0 | 8.0 → 9.3 | 55 → 167 | 88 → 155 | 102 → 74 | 0/3 / 0/3 |
| simple-18-oval-loop-signals | 64.7 → 64.0 | -0.7 | 0.0 → 0.0 | none → none | 76 → 76 | 111 → 114 | 0/3 / 0/3 |
| **all** | 2114.7 → 1804.7 | -310.0 (-14.7%) | 40.3 → 46.0 | | | | |

How the table is read:
- "Longest stand" is the longest any lever-on train stood not busy. On jammed maps it includes the stand up to the jam's
  clearing (155 s is a jam's 30 s plus its put-back).
- simple-07 here is the fixed build (logs to a sawmill; its first build carried quarry stone, which a sawmill doesn't
  take). Re-run in both modes.

Decision p98 (ms), each map run alone, seed 1, dispatcher on. The machine had the balance sweep running at nice 19, so
these are high against an idle machine (see Decision cost):

| map | decisions | p50 | p98 | max |
|---|---|---|---|---|
| balance-s1-t1-m60 | 324 | 0.368 | 3.682 | 8.546 |
| balance-s1-t2-m62 | 307 | 0.401 | 4.323 | 10.929 |
| balance-s2-t1-m90 | 296 | 0.371 | 4.394 | 10.022 |
| balance-s3-t1-m105 | 465 | 0.35 | 1.775 | 7.668 |
| balance-s3-t2-m65 | 249 | 0.431 | 3.975 | 14.996 |
| simple-01-oval-one | 1098 | 0.2 | 1.086 | 5.489 |
| simple-02-oval-two | 2199 | 0.22 | 0.872 | 9.939 |
| simple-03-oval-loop-two | 2851 | 0.09 | 0.426 | 6.7 |
| simple-04-oval-loop-two-lines | 2707 | 0.084 | 0.267 | 7.682 |
| simple-05-p2p-runround-one | 262 | 0.189 | 0.607 | 4.529 |
| simple-06-p2p-runround-two | 1241 | 0.1 | 0.726 | 6.057 |
| simple-07-terminus-one | 923 | 0.234 | 1.176 | 8.702 |
| simple-08-terminus-two | 1748 | 0.118 | 0.663 | 7.931 |
| simple-09-branch-off-oval | 2561 | 0.098 | 0.324 | 13.694 |
| simple-10-figure-eight-one | 1009 | 0.116 | 0.772 | 9.638 |
| simple-11-figure-eight-two | 1565 | 0.118 | 1.009 | 7.818 |
| simple-12-oval-yard | 1619 | 0.119 | 0.455 | 9.054 |
| simple-14-single-line-one | 163 | 0.241 | 0.678 | 4.503 |
| simple-15-single-line-two | 1055 | 0.118 | 0.442 | 4.432 |
| simple-16-chain-line | 949 | 0.209 | 1.131 | 4.658 |
| simple-17-chain-oval | 3001 | 0.18 | 1.424 | 10.487 |
| simple-18-oval-loop-signals | 2841 | 0.1 | 0.449 | 10.702 |
| own-01-single-loops | 4990 | 0.114 | 1.939 | 14.5 |
| own-02-figure-eight | 9109 | 0.669 | 1.932 | 24.665 |
| own-03-terminus | 7629 | 0.101 | 2.038 | 20.271 |
| own-04-wye | 5731 | 0.086 | 1.044 | 12.505 |
| own-05-double-track | 6364 | 0.077 | 0.843 | 11.141 |
| own-06-double-close | 6275 | 0.082 | 0.915 | 8.681 |
| own-07-ring-opposite | 2747 | 0.099 | 0.743 | 10.245 |
| own-08-branch | 5362 | 0.11 | 1.474 | 12.716 |
| own-09-hill | 7456 | 0.081 | 1.022 | 13.38 |
| own-10-depots | 5834 | 0.111 | 1.721 | 13.185 |
| own-11-one-way | 7092 | 0.131 | 0.894 | 9.558 |
| own-12-big | 67109 | 0.116 | 1.063 | 24.97 |

**What standing trains' cards said** (train-seconds, mean over seeds; maps with 5 s or more of a kind):

| map | off | on |
|---|---|---|
| balance-s1-t2-m62 | line-wait 401 | line-wait-for 96, **line-wait 2647** |
| balance-s3-t2-m65 | line-wait 408 | line-wait-for 57, **line-wait 3113** |
| simple-03-oval-loop-two | line-wait 1698 | line-wait-for 1712, held-up 5 |
| simple-04-oval-loop-two-lines | line-wait 1677 | line-wait-for 1689 |
| simple-06-p2p-runround-two | line-wait 503 | line-wait-for 377, stuck:in-way 62, held-up 7 |
| simple-07-terminus-one | line-wait 9 | line-wait-for 23, held-up 11 |
| simple-08-terminus-two | line-wait 417 | line-wait-for 432, held-up 10 |
| simple-09-branch-off-oval | points-wait 97, held-up 108, stuck:in-way 682 | line-wait-for 1001, stuck:in-way 248 |
| simple-11-figure-eight-two | held-up 40, stuck:in-way 248, points-wait 7 | line-wait-for 456, stuck:in-way 661 |
| simple-12-oval-yard | line-wait 519 | line-wait-for 1063, held-up 6 |
| simple-15-single-line-two | full-wait 124, **needs-loop 638**, stuck:too-many 544 | line-wait-for 352, **stuck:in-way 1045**, stuck:too-many 16 |
| simple-16-chain-line | line-wait 36 | line-wait-for 92, held-up 5 |
| simple-17-chain-oval | line-wait 526, stuck:in-way 715, held-up 7 | line-wait-for 519, stuck:in-way 534 |
| simple-18-oval-loop-signals | line-wait-for 1699 | line-wait-for 1712 |

The card kinds:
- `line-wait`: sections' "Waiting for the line". It names no train.
- `line-wait-for`: the dispatcher's (or the signal working's) wait. It names the train.
- With the dispatcher on, a `line-wait` card means sections hold the train: its line was handed to them (`HANDOFF`).
- No map, in either mode, had a train standing 3 s or more with no reason on its card.

## The traced causes (dispatcher on)

Seed 1 unless said. Engine ids and piece ids are as the map loads in the jams run. The probe used to get these (a
second-by-second log of each train's piece, card and the dispatcher's notes, `debug` on) isn't committed. The
dispatcher's notes come from `Dispatcher.notes` with `debug = true`.

### Cause 1: the play-through's two-train line stands still for good (balance-s1-t2-m62; balance-s3-t2-m65 is the same)

The line: 16 stops (forest → town → workshop → town → school → sawmill → town → mill → farm and back), one passing loop,
no signals. Trains Clover (engine 15, 5 cars) and Hazel (engine 20, 3 cars).

- 437–441 s: Hazel is held at piece 327098 ("held order", its next stop the sawmill on piece 5). Clover is granted on,
  a node at a time, through 1880 → 1878 → 1876 → 1874 → 2.
- 443 s: Hazel is granted to the sawmill (327098, 327096, 2384, 2182, 5).
- **445–446 s: Clover is granted on to node 7: 2 → 1886 → 20 → 315518.** That's single track toward the mill, its next
  stop. **Hazel's way after the sawmill comes back over that track:** sawmill → school (1885) → the line beyond.
- 447 s: Hazel is granted from the sawmill to the school: 2182, 5, 1865, 1863, 1861, 1793, 1885.
- 448 s on: Clover stands at 315518 / 20 / 1886, "held blocked", taken by Hazel's hold. Its card says "Waiting for Hazel".
- 462 s: Hazel is granted 1793 → 1885 → 1, through the school stop and on. It is worked at the school (463–468 s), then
  runs on to piece 1 (its front) and stands at 471 s, "held blocked" by Clover. Each now stands on the other's way:
  nose to nose on single track.
- **475 s: `HANDOFF` hands both to sections** (a line of two trains, all standing `HANDOFF_S`, a spare end and no
  signals: `couldSwap`). Sections can't separate two trains nose to nose. From then on both cards say "Waiting for the
  line" (sections' `line-wait`) until the run ends at 1800 s.
- **Nothing counts it.** Stalls never say these trains are stuck, so the jams bar never clears them. The `deadlock`
  invariant takes `line-wait` as explained. The line isn't handed back: `handBack` waits for the track to change, or for
  the swap planner to say it failed, and it does neither.

With the dispatcher off, sections run the same start for 1800 s: 158 stops, longest stand 38 s, never a jam.

**The same knot, sooner: balance-s3-t2-m65, seed 3 (0 stops in 1800 s).**
- 5 s: Clover (next stop the farm) is granted one move of 11 pieces: 327098 → 327096 → 2384 → 2182 → 5 → 1865 → 1863 →
  1861 → 1793 → 1885 → 1.
- Hazel (next stop the mill) stands at 315777 / 316027 the other way, held from 8 s ("held blocked" by Clover's hold,
  "plain 0/2": neither delivers).
- 23 s: Clover stands at 1 / 1885 (by the school, as in seed 1), waiting on Hazel.
- 25 s: `HANDOFF`. Both cards say "Waiting for the line" to the end.

Seeds 1 and 2 of the same map stand for the last 1472 s (from about 330 s), after 35 stops each.

**For the tuning session:**
- (a) The grant at 445–446 s is the §13.6 kind: it lets Clover reach toward its goal and dooms Hazel's leg after the
  sawmill. Two stops on (sawmill, school) Hazel's way meets Clover's on single track with no passing place between.
  Hazel's booked way is in hand (its next stops are the sawmill, then the school), so a lookahead over the legs past
  the next stop would see it.
- (b) Independent of (a): a line handed to sections that then stands, both trains on `line-wait`, should come back (or
  be said stuck) after a while. Today a hand-off that sections can't untie is a permanent, silent standstill. The
  jams bar, the `deadlock` invariant and the stalls all miss it.

**A measure that catches a silent standstill (suggested, not built).** The jams bar counts a jam only when stalls say
a train is stuck, and this standstill never is. The run already records the longest stand (`longestStand`: a lever-on
train standing, not busy by its own choice, whatever its card says): 1351 s and 1792 s here, against 38 s off. So:
- **A standstill:** any routed train standing over `STANDSTILL_S` (suggest 300 s: off, no simple map stands over 88 s and
  no own map over 271 s, own-05/06) with its lever on, whatever its card says.
- **In the bar:** counted per map beside jams (`standstills`, and the first's time), shown in `jams.mjs`'s table, and a
  seed with one counted in `--against` as lower, as a break is.
- **In play:** the same rule as an invariant (`standstill`, dev builds) would have flagged these runs and the
  play-through. Unlike `deadlock`, it wouldn't take an explaining card as an excuse past that time.
- **Data already in hand:** dispatcher on, the maps with a stand over 300 s are balance-s1-t2-m62, balance-s3-t2-m65
  and own-12 (train 11, 1799 s, held with no way on: a real "can't go" the player must fix). Off, none.

### Cause 2: a 2-track yard serves one train at a time (simple-12-oval-yard: 106 → 66 stops)

One line (forest → sawmill) with two trains. The forest is a 2-track yard: its main road (piece 53) and a second road
(84–87) joined by Splits.

- 455 s: Logs one (engine 1) is granted 51 → 53 → 55, over the forest's main road and past it.
- From 458 s it stands at 55 / 53, its front past the forest's piece, **not worked**. It is "held blocked" at node 6,
  its booked way to the forest stop going on to node 17 (11 nodes ahead), through the yard throat Logs two (engine 5)
  holds (61, 59, then 87, 85, 84: the second road).
- 459 s: Logs two is granted onto the second road and stands there from 467 to 485 s for line spacing ("spacing").
- 485 s: Logs two leaves. Logs one then stands on the main road for spacing itself (488 s).

So each train waits 12–34 s on the other at the yard, every lap: 14 such stands of 8 s or more in the first 600 s. Off
has 9, of 8–16 s but one of 50 s at the start. In the stands the train waited on moved only about 3 s, being worked or spaced in the yard.

**For the tuning session:** both trains are booked to the forest stop by a way that runs through the yard throat and
onto the second road. Logs one, standing on the main road, is neither worked there nor let on. The yard's two roads
(`Economy.setTracks`) aren't two places to stop at for the dispatcher. Off, sections send each train in on its own road.

### Cause 3: a figure of eight with two trains (simple-11-figure-eight-two: 76 → 43 stops, 4 → 10.7 jams)

One line (forest on the east lobe, sawmill on the west) with two trains. No loop.

- 0 s: Logs one (engine 1) is granted 17 pieces in one move: 19 → 21 → … → 49 → 51 (node 21). That runs straight up
  to Logs two (engine 5).
- Logs two stands at 73 / 75 from 1 s, "held order", wanting node 9 through 49 / 51.
- 24 s: Logs one wants node 28 through 75 / 73, where Logs two stands. They're nose to nose. Both are said stuck at
  33 s, and the first jam is cleared at 62 s.
- Off jams too (first at 56 s, "in the way"). But after 4 jams the two trains it ends up with run the same way round
  and settle (34 and 33 stops).
- On, the put-back trains meet again every 120–150 s: 10 jams, 2–3 stops each, until the last pair (13 and 10 stops).

**For the tuning session:**
- The 17-piece grant at 0 s takes Logs one onto the only track Logs two can leave by, while Logs two is already
  standing and asking.
- Then, after each put-back, whatever the dispatcher plans (its booked way for a train put back facing either way)
  keeps the two meeting head on, where sections' plans let them fall in behind each other.

### Cause 4: two trains run apart, each refused for the other (simple-06-p2p-runround-two: a jam at 41 s that off doesn't have)

One line (forest ↔ sawmill), a run-round loop at each end. At the start the two trains stand back to back on the middle
single line: Logs one (engine 1) heading west for the forest, Logs two (engine 5) heading east for the sawmill.

- Off, both set off at 7–10 s and run apart (forest at 19 s, sawmill at 22 s).
- On, from 7–8 s each is refused by the single-line rule for the other ("why … s5line" / "s1line", "plain 1/1",
  "members 1", every few seconds). Each one's leg after its next stop comes back over the same single line. So each
  reads the other as coming at it.
- It isn't a head-on refusal, so the head-on tie-break (`HEAD_TIE_S`) never applies. Both stand until stalls say stuck
  (16 s) and the jam (41 s). After the put-back the line runs as off (79 stops both).

**For the tuning session:** the single-line rule judges two trains whose next moves run apart as conflicting, because
it looks at their legs past their next stops. It wants a tie-break like the head-on one (both refused for each other,
both standing: one goes), or a check that the two moves themselves don't meet.

### Not traced

simple-15-single-line-two (−3.7) and the card there (above): two trains on one single line with no loop can't both run,
in either mode. The finding is the card: off tells the player the line needs a passing loop; on says the trains are
stuck in each other's way.

## The reference-style own maps (own-01..12), off → on

Main `e265aa0b`, 3 seeds, 1800 s, the same tool.

| map | stops off → on | Δ | jams off → on | 1st jam s off → on | longest stand s off → on | 1st delivery s off → on | breaks off / on |
|---|---|---|---|---|---|---|---|
| own-01-single-loops | 54.0 → 65.7 | +11.7 | 17.0 → 20.0 | 43 → 42 | 102 → 95 | 280 → 289 | 0/3 / 0/3 |
| own-02-figure-eight | 132.0 → 136.0 | +4.0 | 0.0 → 0.0 | none → none | 18 → 32 | 80 → 85 | 0/3 / 0/3 |
| own-03-terminus | 73.0 → 82.0 | +9.0 | 16.0 → 25.7 | 65 → 60 | 127 → 114 | 229 → 113 | 0/3 / 0/3 |
| own-04-wye | 78.0 → 107.0 | +29.0 | 27.0 → 15.3 | 58 → 134 | 131 → 113 | 130 → 239 | 0/3 / 0/3 |
| own-05-double-track | 69.3 → 93.0 | +23.7 | 29.0 → 28.0 | 53 → 66 | 271 → 118 | 212 → 161 | 0/3 / 0/3 |
| own-06-double-close | 72.3 → 87.0 | +14.7 | 30.0 → 30.0 | 51 → 66 | 271 → 118 | 210 → 161 | 0/3 / 0/3 |
| own-07-ring-opposite | 140.3 → 121.7 | -18.7 | 3.7 → 19.3 | 168 → 168 | 155 → 155 | 115 → 134 | 0/3 / 0/3 |
| own-08-branch | 105.7 → 83.3 | -22.3 | 4.0 → 12.0 | 693 → 137 | 61 → 97 | 133 → 178 | 0/3 / 0/3 |
| own-09-hill | 118.3 → 119.0 | +0.7 | 33.0 → 32.0 | 43 → 53 | 163 → 155 | 281 → 272 | 0/3 / 0/3 |
| own-10-depots | 96.0 → 71.3 | -24.7 | 1.7 → 6.7 | 615 → 304 | 90 → 256 | 156 → 285 | 0/3 / 0/3 |
| own-11-one-way | 168.3 → 255.3 | +87.0 | 13.3 → 8.0 | 44 → 179 | 165 → 155 | 73 → 50 | 0/3 / 0/3 |
| own-12-big | 73.7 → 91.7 | +18.0 | 42.3 → 28.7 | 65 → 136 | 207 → 1799 | 314 → 282 | 0/3 / 0/3 |
| **all** | 1181.0 → 1313.0 | +132.0 (11.2%) | 217.0 → 225.7 | | | | |

- On is ahead on 9 of 12. It's behind on own-07 (−18.7, jams 3.7 → 19.3), own-08 (−22.3, first jam 693 → 137 s) and
  own-10 (−24.7, first jam 615 → 304 s), as the reference report had them.
- own-03 is now ahead (+9.0), where the brief listed it as behind.
- own-12's 1799 s longest stand with the dispatcher on is train 11. The map puts it down facing away from its next
  stop with no way back (round 2, step 5): held, its card says why, explained.
- No breaks in either mode.

## balance:sweep 0–200, off and on

`npm run balance:sweep` (seeds 0–200, 180 min, one train a line, the play-through's default), off and on, main
`e265aa0b`.

| | off | on |
|---|---|---|
| seeds missing a band | 7: 49, 53, 74, 75, 91, 106, 176 | 12: 9, 21, 53, 74, 75, 91, 95, 106, 120, 137, 171, 176 |
| BANDS line identical | | 72 of 201 seeds |
| City ★ (min), mean / median | 78.5 / 77 | 78.5 / 77 (identical on all 201) |
| researched by 180, mean | 12.9 | 12.9 (on more on 17 seeds, fewer on 9) |
| coins at 180, mean / median | 1228 / 1208 | 1206 / 1209 (on more on 71, fewer on 49) |
| longest gap in planks to towns (min), mean | 26.0 | 25.9 |
| longest research stall (min), mean | 15.6 | 14.7 |

The misses:
- Off's seven are the reference report's.
- On's twelve are the reference report's round-2 twelve. Six are off's own (all but 49).
- The other six (9, 21, 95, 120, 137, 171) are the research stall short of flour (18.4 min), which round 2 traced to a
  run that is ahead of off, not a fault.

**How long the goals take** (minute each goal was met; the 180-minute play reaches 20 of the 25):

| goal | seeds reaching off / on | median min off → on | mean min off → on |
|---|---|---|---|
| Join two towns | 201 / 201 | 0.0 → 0.0 | 0.0 → 0.0 |
| Put an engine on the track | 201 / 201 | 0.0 → 0.0 | 0.0 → 0.0 |
| Get a train moving | 201 / 201 | 0.1 → 0.1 | 0.1 → 0.1 |
| Run a train into a station | 201 / 201 | 0.1 → 0.1 | 0.1 → 0.1 |
| Make up a flatbed train | 201 / 201 | 0.1 → 0.1 | 0.1 → 0.1 |
| Load logs at the forest | 201 / 201 | 0.7 → 0.7 | 0.7 → 0.7 |
| Deliver planks to a town | 201 / 201 | 2.5 → 2.5 | 2.5 → 2.5 |
| Grow a town into a village | 201 / 201 | 3.7 → 3.7 | 3.7 → 3.7 |
| Place a school by a town | 201 / 201 | 4.0 → 4.0 | 4.0 → 4.0 |
| Deliver 10 bundles of planks | 201 / 201 | 4.9 → 4.9 | 4.9 → 4.9 |
| Research switches | 201 / 201 | 6.5 → 6.5 | 6.5 → 6.5 |
| Place your workshop | 201 / 201 | 7.0 → 7.0 | 7.0 → 7.0 |
| Make a switch | 201 / 201 | 10.2 → 10.2 | 10.2 → 10.2 |
| Lay a switch | 201 / 201 | 11.0 → 11.0 | 11.0 → 11.0 |
| Connect three towns | 201 / 201 | 12.0 → 12.0 | 12.0 → 12.0 |
| Build a bridge | 189 / 189 | 13.0 → 13.0 | 38.7 → 38.7 |
| Open a farm | 201 / 201 | 31.0 → 31.0 | 31.0 → 31.0 |
| Give a train a route | 201 / 201 | 46.0 → 46.0 | 45.9 → 45.9 |
| Open a quarry | 197 / 200 | 116.0 → 116.0 | 116.4 → 117.5 |
| Open a mine | 18 / 24 | 170.0 → 170.0 | 170.0 → 170.2 |

Every goal up to "Give a train a route" (minute 46) is met at the same minute on all 201 seeds. That's everything a
player does before a train has a route, so the dispatcher holds nothing until then. Past it, on is as quick or quicker:
- the quarry: 197 → 200 seeds, median 116 min both;
- the mine: 18 → 24 seeds by minute 180.

**One train a line, then, the early game is the same; the sweep doesn't reach cause 1.** Its player runs one train a
line (`BALANCE_TRAINS_PER_LINE=1`). Cause 1's knot needs the second train it adds with
`BALANCE_TRAINS_PER_LINE=2`:

`BALANCE_TRAINS_PER_LINE=2 npm run balance:sweep -- --from 0 --to 19`, off and on. The player lays a passing loop
(9 pieces) and adds a second train at minute 44–70. (The bands aren't checked with two trains a line, so the sweep
says "0 missed" either way.)

| | off | on |
|---|---|---|
| "Run two trains at once" met | 17 of 20 (not 2, 10, 13) | **20 of 20** |
| the second train jammed and picked up by the player | 20 of 20, 1–16 min after it was added | 20 of 20, 1–8 min after |
| invariant breaks | none | **4 seeds:** `twoOwners` on 0 (×2), 8, 15; `deadlock` on 12 |
| coins at 180, mean / median | 1043 / 999 | 1057 / 1017 (on more on 10 seeds, fewer on 7) |

- **`twoOwners`** on seeds 0, 8 and 15, each at 129–144 min. For example seed 0, at 7740.3 s: "train 23 held by the
  dispatcher while sections' swap planner has its line" (and train 31 at 8460.3 s). That's the `HANDOFF` of cause 1
  seen from the other side: a line handed to sections, with one of its trains held by the dispatcher too.
- **`deadlock`** on seed 12, at 4207.3 s (minute 70): "train 10 still for 60 s on piece 327039".
- Off breaks none on these seeds.
- The play-through's second train jams in both modes: its line is the 16-stop starter line with one passing loop.
  The pick-up comes sooner on (seeds 5, 6, 9, 13 and 17 at minute 54 against 57).
- The trajectories part at once: no seed's log is the same in the two modes past minute 44–70.

## e2e:dispatcher

`npm run e2e:dispatcher` (a phone-sized game on rowan-3, the ☰ switch off → on → reload → off) passes whole. On: 30 stops
in 60 s of game time; after the reload, still on: 9 in 30 s; off again: 13 in 60 s. No page errors, no invariant notes.

## Decision cost

The dispatcher's decision times (`Dispatcher.decisionMs`) swing several-fold with machine load: the same run reads
1.0 ms p98 alone on an idle machine and 3–7 ms with the 4-shard jams beside it. The 4-shard numbers in `--seeds 3` runs
aren't a measure of cost. Each map run alone:

Seed 1, dispatcher on, nothing else running (the balance sweep paused):

| map | decisions | p50 ms | p98 ms | max ms |
|---|---|---|---|---|
| balance-s1-t1-m60 | 324 | 0.327 | 1.196 | 4.358 |
| balance-s1-t2-m62 | 307 | 0.369 | 1.328 | 5.306 |
| balance-s2-t1-m90 | 296 | 0.387 | **1.676** | 7.577 |
| balance-s3-t1-m105 | 465 | 0.368 | 1.426 | 7.539 |
| balance-s3-t2-m65 | 249 | 0.405 | **1.721** | 3.942 |
| simple-03-oval-loop-two | 2851 | 0.1 | 0.395 | 7.102 |
| simple-11-figure-eight-two | 1565 | 0.125 | 0.76 | 5.127 |
| simple-12-oval-yard | 1619 | 0.106 | 0.325 | 5.252 |
| simple-17-chain-oval | 3001 | 0.185 | 1.322 | 5.125 |
| own-01-single-loops | 4990 | 0.111 | 1.335 | 7.342 |
| own-12-big | 67109 | 0.123 | 1.169 | 8.062 |

- **The play-through's starter map is the costliest per decision:** p50 0.33–0.41 ms, against 0.10–0.19 on the hand-built
  maps and own-01/own-12. Its p98 is 1.2–1.7 ms, three of the five over the 1.5 ms bar.
- There are few decisions on those maps (250–465 in 1800 s): one or two trains on a long line. So the p98 is the 6th to
  9th slowest decision.
- The hand-built simple maps are 0.3–1.3 ms, under the bar.
- What makes the starter map dearer isn't traced. It has a 16–22-stop line through towns, and the booked way is planned
  leg by leg over all of it.

## Dispatcher off is unchanged

Trajectory hashes (`scripts/trajectory/trajectory.mjs --base origin/main`):
- `-- src/economy src/routing src/play/own-maps`: 1852 sims (351,055 simulated s) in base and head, **identical**.
- `--env BALANCE=1 --env BALANCE_SEED=1 -- src/play/balance.test.ts`: 1 sim (10,800 s), **identical**.

The jams reference set with the dispatcher off is untouched in what it runs (only the new measures are added to its
rows).

What changed in code:
- `scripts/jams.mjs`: `--set`, columns.
- `src/play/jams.test.ts`: `JAMS_SET`, `firstDelivery`, `cards`. The run drains the economy's crane events each
  second; nothing in the sim reads them.
- `src/play/balance.test.ts`: `BALANCE_MAP_AT`.
- `src/play/own-maps/maps.ts`: `secondTrack` exported.
- New: `simple.ts`, `simple-maps.test.ts` and the maps.

Nothing in the game reads any of it.
