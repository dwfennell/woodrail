# The line sheet ("Line details"): critique, 2026-12-06

Method: dual-agent Impeccable critique (A: design review; B: detector and browser), on the user's map
(`2026-12-06-warehouse-lines-here.txt`: 46 lines, 17 run by one train each, 29 by none), 390×844 phone.
Before and after screenshots: `docs/agents/reports/2026-12-06-line-sheet/{before,after}-{phone,desktop}-{most-stops,short,no-train}.webp` (Purple line 2: 8 stops, 1 train; Red line 2: 3 stops, a coach train; Pink line 3: 6 stops, none).

## Design health (before)

| # | Heuristic | Score | Key issue |
|---|---|---|---|
| 1 | Visibility of system status | 1 | One stamp in the head. Nothing on loads, coins, a round trip or what waits at a stop. An empty-running train reads "Moving". |
| 2 | Match with the real world | 3 | Plain words and goods icons. A waiting train's reason is cut off ("Waiting for Dandelion (goods…"). |
| 3 | User control and freedom | 3 | Undo, two-tap Delete and Done. |
| 4 | Consistency and standards | 2 | The Lines list stamps "No trains"; the sheet hides its stamp on a line with no train. |
| 5 | Error prevention | 3 | Pass-by rules and lost stops are explained. |
| 6 | Recognition over recall | 2 | To count trains or stops you scroll and count. ⬆/⬇ have no words. |
| 7 | Flexibility and efficiency | 2 | Grips and + pegs are good. No summary for someone checking 46 lines. |
| 8 | Aesthetic and minimalist | 3 | Calm, but the editing foot is always pinned. |
| 9 | Error recovery | 3 | Waiting and stuck trains get a gold or red tile with Show. |
| 10 | Help and documentation | 3 | "Learn more" sits at the very bottom of the scroll. |
| | **Total** | **25/40** | |

Design specificity: strong. The spine in the line's colour, the maple stop pegs, the + pegs and the engine token all
come from DESIGN.md's materials. The trouble is the content: it was a route editor. It said how the line is built, not
how it's doing.

## What a player couldn't learn from it

- Whether the line earns, and how much. There were no coins anywhere on the sheet.
- How long a round trip takes.
- How many trains and stops it has, without scrolling and counting.
- What each train carries: its cars, what's in them, how full they are.
- What's waiting at each stop for the line.
- That a line has no train, from the top of the sheet. On an empty line the stamp was hidden and "No train runs it
  yet: add one" sat below the stops, out of view.
- On a long line (8 stops), the only train sat below the fold, behind the foot.
- That a "Moving" train is running empty.

## Priority issues and what was done

1. **[P0] No summary.** Added a summary tile at the top: trains, stops, round trip (`Spacing.lapSeconds`), loads a
   month (the line tally), coins a month (the trains' delivery history), and the health stamp with why ("Conker:
   waiting for Dandelion…"). The goods the line carries moved up into it.
2. **[P1] An empty line read like a healthy one.** It now says "No train runs it yet" first, followed by Add a train
   (the free trains) and Delete line, above the stops.
3. **[P1] Train rows didn't show the train.** Each train is a row on the spine: its name, its cars as a strip
   (the shared `train-strip` component) with each car's load stamped under it (an empty wagon shows a hole), and where
   it is. Tapped, it lists each car's kind and load in words, with Train card, Show and Take off line. The summary has
   a chip for each train, so a train far down a long line is one tap away.
4. **[P2] Stops said what's planned, not what's there.** Each stop now says "⬇ Drops …" and "⬆ Picks up …" in words,
   with a "Waiting 🪵 72 · …" stamp for the goods (and people, on a coach line) waiting there for the line.
5. **[P3] The editing foot is always pinned.** Left as it is. It holds the line's editing (+ Pass by, where a tap
   goes), which the brief keeps.

## Detector (B)

- `detect src/ui/line-sheet.ts`: clean.
- `src/style.css`, in the line-sheet rules: 45 advisories. They are drift against DESIGN.md's token list (rgba
  shadows, 12.5/21/23px sizes, 12px radii, the game's own icon font), not defects.
- The detector's side-tab flags on `.line-sheet` and `.ls-done` are false positives. That inset is the game's wooden
  block edge.
- Contrast on the phone (beech): the train status, notes and carries text are 7.7:1, green ⬆ 5.6:1, blue ⬇ 7.0:1.
  All pass AA.
- Tap targets: the stop grips are 28×44 (unchanged). Everything else is 44 px or more.
