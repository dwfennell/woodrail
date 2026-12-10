# Line pegs on station signs (2026-12-10)

Status: design, not built. Branch `claude/station-signs-town-needs`.

## The idea

Each stop's sign carries a small painted peg in the colour of every line that calls there, so a player sees at a
glance which lines serve which stop without opening the Lines list or a town card. Only the mechanic is taken from the
game that suggested it; the look is Woodrail's own: painted domes, as the toy box already uses for "done / ready /
under way" (DESIGN.md, *peg*).

## What the player sees and does

Nothing new to do: pegs appear as the player makes lines and puts trains on them, and change as lines change.

**In the world (phone and desktop).** The green name board on the station house roof (`drawSign`,
`src/render/town-sign.ts`) gets a row of pegs along its bottom rim, under the name, one per line in that line's
colour, a dome with a light top-left and a dark cut, as `--peg-*` paints them. On a board with a Game mode badge (the
good it wants and its count), the pegs sit under the name in the board's left part, so the badge is untouched.

- Up to **5** pegs. A sixth line or more: the first **4** and a stamped "+N" (N = the rest), so the row never grows
  wider than five pegs and the name's room never shrinks.
- Order: by line id (the order the lines were made), so a peg never jumps when another line is edited.
- One peg per line, not per colour: two lines of one colour (past eight lines the colours come round again) show two
  pegs of it; the count is the point.
- No lines at the station: the board is as today.

**In the Map view (the ☰ Map overlay, `src/ui/map-view.ts`).** Each marker that is a stop (a town's station, a halt,
a map depot, an industry the player put down) shows its pegs right after its name, inside the bold title line, 11 px
pegs with a 3 px gap (the mock's 9 px read too small at 390 px wide).

- Full label: up to **4**, else 3 and "+N".
- Compact label (the short band, a phone on its side: `compactBand`): up to **3**, else 2 and "+N", so the compact
  label stays one short line.
- The pegs are part of the label's box: `layoutMarkers` and `declutterLabels` already read each label's measured size,
  so a pegged label is decluttered as any other. A label hidden by the declutter hides its pegs with it.
- `aria-label` on the marker adds "Red line, Blue line" (screen readers don't see colour).

**The town card** already lists its lines as chips on the Station tab (`ledger-lines`): unchanged, and the same
colours, so the card and the sign agree.

### Which lines count

A line **calls at** a stop when one of its `stops` is that depot (`RouteStopDef.depotId`); a `via` (passed, not
stopped at) does not count. A town's board shows the lines calling at its **station** (its halts have no board; each
halt has its own map label with its own pegs).

A line with **no trains** serves nobody: it shows no peg. Putting the first train on a line is what makes its pegs
appear, a small payoff for that step. (Open question 2.)

### When it shows by zoom

- The board's pegs are painted into its texture, so they scale with the board: close up they read clearly, zoomed out
  they shrink with the name and cost nothing more. No zoom rule and no per-frame test, as with the name itself.
- The Map view shows them whenever it shows a label (it opens framed on the whole map, where they are most useful).
- In Game mode lines exist only once Train routes is learned, so pegs appear from then on; Sandbox has lines from the
  start and shows them the same way.

## What exists today and what changes

| Today | Change |
| --- | --- |
| `drawSign(canvas, name, badge)` paints the board: name, or name and badge. | `drawSign(canvas, name, badge, pegs)`: `pegs` is a list of colours (already collapsed: `pegRow`); painted in the bottom rim's band. The name's baseline moves up ~6 px when there are pegs; `fit` keeps it inside the rim. |
| `LandscapeView.setSignBadge` repaints a sign only when `sameBadge` says it changed. | `setSignPegs(townId, colours)` beside it, the same pattern: compares a joined key, repaints only that sign (`paintSign`), returns true (draw a frame) only if it painted. The icon-font wait (`repaintWithFont`) is not needed for pegs (no glyphs but "+N" in Nunito, already loaded for the name). |
| `MapMarker` has `title`, `detail`, `glyph`, `fill`. | `MapMarker.lines?: string[]` (colours, collapsed), included in `MapView.show`'s key so the layer is rebuilt only when pegs change. |
| `mapMarkers(world, statusOf)` builds every marker each refresh (once a second while the map is open). | It takes `callsAt: ReadonlyMap<number, readonly string[]>` (depot id → colours), built once per lines version, not per refresh. |
| Lines are changed in `src/game/lines.ts` (start, create, delete, edit, join, take off, recolour, restore, load). | `Economy.linesVersion` (not saved), bumped by each of those that can change which lines call where, their colour or their trains. A new pure `callsAt(economy)` in `src/game/lines.ts` maps depot id → colours, and `pegRow(colours, max)` collapses a list to what's drawn (`{ pegs, more }`). |

Nothing touches `src/routing` or `src/economy/sections.ts`.

## Cost: near zero when idle

- **Per frame: nothing.** The pegs are pixels of an existing texture and DOM inside existing labels. No new mesh,
  material, draw call or shader program; no per-frame test.
- **On a line change** (a player action, rare): `callsAt` walks every line's stops once (a few dozen entries), then
  each town's colour key is compared; only a sign whose key changed is repainted: one 512×128 canvas draw (well under
  1 ms) and one texture re-upload (256 KB) for that sign. A change that moves no caster asks for a frame with
  `redraw()`, not `invalidate()`, unless the board itself is a shadow caster whose shape is unchanged (it is: only its
  picture changes), so the shadow pass is not redrawn.
- **Map view:** `callsAt` is cached by `linesVersion`; the 1 s refresh compares keys and touches no DOM unless a peg
  changed. A pegged label is ~40 px wider: the O(n²) declutter is unchanged in cost.
- **Memory:** a colour array per stop with lines (strings shared with `LINE_COLOURS`). No new textures.
- **Measure:** `npm run perf` before and after on the three maps, with lines made on each (idle CPU, frame time, draw
  calls, heap). Expected: no change in idle or draw calls; note the numbers in the commit. `perf:check` budgets should
  not move; if a map with many lines re-uploads at load, that shows in load time only.

## Tests: the player's path, the payoff asserted

- **Unit:**
  - `callsAt` (lines.test.ts): via stops don't count, a line with no trains doesn't, two lines of one colour give two
    entries, order by line id.
  - `pegRow`: 0, 1, 5, 6 and 9 lines at max 5, 4 and 3 ("+N" right).
  - `town-sign.test.ts`: `drawSign` with pegs keeps the name inside the rim at its longest names, with and without a
    badge.
  - `LandscapeView.setSignPegs` repaints only on a change (paint count) and not at all for a town with no board.
  - `map-view.test.ts`: `layoutMarkers` with pegged labels still never overlaps, and the compact band's collapse.
- **E2E `e2e:line-pegs`** (new, 390×844 touch and 1440×900; add its rule to `scripts/e2e/affected.mjs` for
  `town-sign.ts`, `map-view.ts`, `map-markers.ts`, `lines.ts`): on the starter map in Game mode, learn Train routes
  the player's way (research setup shortcut allowed: it isn't what's tested), then through the UI: ☰ Lines, + New line,
  tap two stations, put a train on it from the tray. Assert the **payoff**: the two stations' boards show one peg of
  the line's colour (read back from the sign's canvas pixels at the peg's centre through the game's debug hook) and the
  Map view's two labels carry a peg of that colour; a third station not on the line has none. Recolour the line on its
  sheet: both pegs change colour. Take the train off: pegs gone. Make six lines through one station: "+2" shown. A
  screenshot per step at deviceScaleFactor 2 for the review.
- **Perf:** `npm run perf:check` after the build, with the new map having lines (the perf maps already do).

## Open questions (with a recommendation)

1. **Pegs on the 3D board, or only on the Map view?** *Recommend both.* The board is the "sign on the map" a player
   actually looks at while playing; the Map view is where comparing many stops pays. The board costs nothing per frame.
2. **Does a line with no trains show a peg?** *Recommend no:* it serves nobody, and the peg appearing when the first
   train goes on is a payoff. (Alternative: a hollow ring for a line with no trains; more to read on a small board.)
3. **How many before it collapses?** *Recommend 5 on the board, 4 on a full map label, 3 on a compact one, then
   "+N" replacing the last peg.* Five fills the board's room under a name at the largest font; more makes the pegs too
   small to tell colours apart from the normal play zoom.
4. **Industries and warehouses on the map: pegs too?** *Recommend yes* (it's the same question: which lines stop
   here?), and only towns get them on a 3D board, since only stations have one.
5. **A tap on a peg?** *Recommend no:* pegs are 11 px, under the 44 px target; the label's tap already goes to the
   place, and its town card's Station tab lists the lines as chips that open the Lines view.

## As built (2026-12-10, `claude/line-pegs`)

The user picked the recommendations: pegs on both the boards and the Map view, none until a line's first train, and
5 / 4 / 3 before "+N".

- `src/game/line-pegs.ts`: `callsAt(economy)` (depot id → the lines calling there, by line id: with a train, not a
  call home, a via not counted), `pegRow(colours, max)` and `pegKey`; `BOARD_PEGS` 5, `LABEL_PEGS` 4, `COMPACT_PEGS` 3.
- `Economy.linesVersion` (not saved): `lines` and `lineIdOf` are counted maps, and `editLineById`, `recolourLine` and
  `renameLine` count their edits in place (`linesEdited`).
- The boards: `drawSign(…, pegs)` paints the pegs under the name (the name a little smaller and higher with them);
  `LandscapeView.setSignPegs` repaints a sign only when its row's key changed. `Game.paintLinePegs`, each frame,
  compares `linesVersion`, the economy, the landscape view and the station count, and only on a change works the rows
  out again and asks for a frame with `redraw()`.
- The Map view: `MapMarker.lines` / `lineNames` from `callsAt` (cached by `linesVersion` in the map view controller),
  `pegsHtml` draws the full and the compact row and css shows the one for the band; the colours read out in the
  marker's `aria-label`.
- Checks: `line-pegs.test.ts`, `town-sign.test.ts`, `map-view.test.ts`; `npm run e2e:line-pegs` (33 checks).
- Perf (`node tools/perf/run.mjs --maps fresh,late`, 390×844, 4× throttle, SwiftShader; origin/main → this branch):
  draw calls a frame 299 / 288 → 299 / 288 (fresh / late); triangles 1160k / 1255k → 1160k / 1254k; programs 38 / 53
  → 38 / 54, textures 33 / 30 → 33 / 36 (late: a run-to-run difference in what's in view, not new materials: the pegs
  are pixels of each board's existing texture); heap after GC 32.7 / 41.9 → 32.7 / 42.1 MB; idle frames drawn 0 / 43
  → 0 / 45 (late: trains running), paused 0 frames, idle DOM writes 0; HUD timer 0.46 / 1.73 → 0.47 / 1.72 ms.
