# Sea and river smoothness: where the water features feel rough (2026-11-30)

The user: "a lot of the sea stuff could be smoother tbh", after the cargo ship launched at a shipyard and vanished
(that launch and the ship's first visit are another session's: left alone here).

How it was played: `npm run e2e:water` on `main` (fbc8109) on a 390×844 phone page with its pictures, and a probe of a
harbour on the starter map at 390×844 and 1440×900 (the water suite's own set-up: the coast bought, a harbour, planks on
its quay; then a rowing boat's visits, paused mid-sail, at 3×, and a cargo ship's). The probe printed where each boat is
drawn against where the game's timetable has it, and where its way starts on screen. Pictures are in
`docs/agents/shots/sea-*.jpg`.

The ranked list. **Fixed** items are on branch `sea-smoothness`, each with an e2e assertion of its payoff in
`tools/e2e/water.mjs` and unit tests.

## 1. Harbour boats sail on the wall clock, the harbour's timetable on game time — fixed

**What's rough.** A harbour's rowing boat or cargo ship is drawn sailing by `performance.now()`, but the harbour's
timetable (when it ties up, takes the goods off the quay and pays, when it leaves) runs on game time. They drift apart
whenever game time isn't real time:

- **Paused**, the boat sails on. Probe: paused while leaving, game time stood at 92.1 s while the boat moved 66 mm in
  3 s (phone) and sailed off the map (desktop).
- **A slow phone** (the sim's steps capped a frame, game time behind real time): the ship is drawn tied up at the quay
  while its card still says "A cargo ship is coming in" and the planks still sit on the quay
  (`docs/agents/shots/sea-1-ship-drawn-tied-card-says-coming.jpg`).
- **At 2× or 3×** (Clockmaker): the goods vanish off the quay and the coins come while the boat is still a third of the
  way in; then "leave" stops it where it is, mid-way, and it sails out backwards from there.

**Cause.** `src/render/boats-view.ts`: `Sailing.start` and `update` use `performance.now()`; `main.ts` sends `arrive`/`leave`
from `HarbourTrade.update` on game seconds (`simElapsed(harbourClock, …)`). The river tugs (`Fleet.poses`) and the ferry
(`ferryPose`) were already on game time; only the harbours' boats weren't.

**Fix (done).** `BoatsView` takes a clock (`() => game.simSeconds`); a boat's run is timed from its `arrive` call (a
slow model load no longer leaves it behind), and a frame where game time stood still asks for nothing.
**Cost:** less than before: paused, a sailing boat drew 15–30 frames a second; now none.
**Checked by:** `boats-view.test.ts` (holds still and asks for no frame paused; ties up on time at 3×), e2e:water
("paused while the cargo ship sails in, it holds still"; "the goods come off the quay as the ship ties up there").

## 2. Boats and the ferry appear and vanish on the open water — fixed

**What's rough.** A harbour boat's way starts only 6 squares past the first open-sea square, about 650 mm from the quay.
On a desktop's view of a harbour that point is on screen (probe at 1440×900: the way's start drawn at y = 28 px), so the
boat pops into being on the water, and on leaving blinks out at the same spot
(`docs/agents/shots/sea-2-boat-way-starts-in-view.jpg`). The train ferry is hidden the moment it's 1400 mm out
(`ferryPose`'s `shown: phase !== "away"`), mid-sea in any wide view.

**Cause.** `waterWay` in `src/game/harbours.ts` (`CELL * 6` past the exit); `FERRY_OUT` in `src/game/ferry.ts`.

**Fix (done).** Over the last 220 mm of the far end of a way (and of the ferry's run out) the boat sinks 90 mm under the
sea's opaque sheet: it comes in over the horizon, its containers first, and goes out the same way
(`docs/agents/shots/sea-2b-ship-over-the-horizon.jpg`). The tallest, the cargo ship, is 57 mm: fully under at the end.
**Cost:** nothing: a y offset in the placement the boat already had each moving frame; no material, no draw call.

## 3. The boat card moves under a finger while planning a route — fixed

**What's rough.** e2e:water fails on `main` (38/39): tapping the first landing while planning a tow's route widens the
card by 20 px (its left edge 22 → 12 px), so Done and the first stop's chip move under the finger
(`docs/agents/shots/sea-3-boat-card-planning.jpg`). The 2026-11-29 fix kept the rows' heights; the width still came
from the longest landing name, and this map's landing names are longer than the boatyard's.

**Cause.** `.card` is centred and shrink-to-fit (`left: 50%; translateX(-50%)`), so `.boat-card` is as wide as its
widest stop row.

**Fix (done).** On an upright screen the boat card has a set width, `min(380px, 100vw − 24px)`
(`src/style.css`); on its side it stays the depot cards' sheet. **Cost:** none. Part of the measured move was also the
check's own timing: its "before" was taken while the card's 0.24 s opening scale (from 0.96) was still playing under
SwiftShader, a moment no finger taps in. The check now measures once the card's animation has finished; it still
catches any move between the taps.

## 4. A train goes aboard the ferry, and comes off, in one frame — fixed

**What's rough.** A train standing at the slip vanishes and its copy is on the ferry's deck, already sailing, the same
frame; back from abroad it blinks from the deck to the slip.

**Cause.** `Ferries.tick` starts a trip at `"out"` and lets the train go at the end of `"back"`; the `"in"` phase
existed in the type but was never used. `FerriesView.dressDeck` drew the deck copy at once.

**Fix (done).** Two short phases, `"in"` and `"off"` (`FERRY_BOARD` = 3 s each), with the ferry tied up: the deck copy
rolls from the slip's end onto the deck (eased), and back off before the train is let go (`deckSlide`). The trip is 6 s
longer (it was 90 s); nothing saved changes (trips aren't saved). **Cost:** frames while it rolls, only in view and big
enough to see (the ferry's existing ambient test); a group's x.
**Checked by:** `ferry.test.ts` (rolls on, then sails; rolls off before it's let go), e2e:water ("rolling aboard first,
its train slid from the slip onto the deck, then sailing").

## 5. A boat's sale is a silent jump in the coins — fixed

**What's rough.** A boat takes the quay's goods and pays, but nothing says what or how much: the planks go, the coins
tick up 40 → 50 in the corner, and the harbour's card says only "A boat is tied up at the quay. Goods put on the quay
now wait for the next boat" (`docs/agents/shots/sea-4-harbour-card-no-payoff.jpg`). With the glut (a twelfth less a
load) the player can't see what a ship is worth.

**Cause.** `main.ts` keeps a sale out of the News on purpose ("routine, as deliveries are"); `HarbourTrade.describe`
didn't keep it.

**Fix (done).** The card says it: "A cargo ship is tied up at the quay: it took 14 planks + 6 stone for 51 coins", then
"The cargo ship is sailing away: it took …", then "Next cargo ship in 2:10. The last one took …". Not saved (boats
aren't). **Cost:** a small map of the last sale a harbour.
**Checked by:** `harbours.test.ts`, e2e:water ("the harbour's card says what the ship took and paid").

## 6. A lighthouse placed out of reach does nothing, and nothing says so — fixed

**What's rough.** A lighthouse doubles a harbour's boats only within about 5 squares of its quay (`LIGHTHOUSE_REACH`),
but the only sign is a sentence on the harbour's card. Dropped a little too far, it's a 6 planks + 6 stone ornament.

**Fix (done).** Its card (open as it's let go, and on a tap) says "Boats come twice as often to Applebury harbour", or
"No harbour near: stand it within 5 squares of a harbour's quay and its boats come twice as often" (`lighthouseWords`).
**Cost:** a look through the depots on a tap. **Checked by:** `harbours.test.ts`, e2e:water ("its card … names the
harbour").

## 7. "A boat is coming in", but not where the player is looking — proposed

**What's rough.** On a phone the harbour's card covers the lower half and the boat comes in from off screen (probe at
390×844: its way's start at x = −361 px). The card says it's coming, but there's nothing to look at for 12 s.

**Proposed.** While a boat is coming in, the card's line becomes a tap target ("A cargo ship is coming in · Watch") that
glides the camera (`director.glideTo(…, { inRoom: true })`) to frame the boat's way above the card. **Cost:** none until
tapped; the glide is the camera's own. About an hour with an e2e tap.

## 8. Goods leave the quay all at once; nothing goes aboard — proposed

**What's rough.** The cargo ship ties up and 24 loads vanish from the quay in one frame; its containers never change.
The river barges show their loads (heaps, or crates on deck by the depots' instanced loads); harbour boats don't.

**Proposed.** Have `BoatsView` implement `BoatLoads` as `RiverBoatsView` does: the rowing boat's few loads and the
ship's (as crates in its hold, by the same instanced units) drawn while it sails out, cleared when it's gone. **Cost:**
no new draw call or material (the depots' instanced units), a matrix a unit only on frames the boat moves in view.
Half a day, with an e2e check that `depotView.units` counts the ship's loads while it leaves.

## 9. The cargo ship lies nose-in, up the beach, over the quay — fixed (branch ship-docking)

The user, with a screenshot: "docking looks pretty trash too". Reproduced on their map
(`docs/agents/reports/2026-11-30-summit-halt-not-a-stop.txt`, the lighthouse harbour):
`docs/agents/shots/ship-berth-before-phone.jpg`, `-desktop.jpg`.

**Cause.** A harbour boat moored with its middle on a fixed point 26 mm past the quay's face (`QUAY`), facing the way
it came in: straight at the quay. The 240 × 56 mm ship's bow ran 94 mm onto the land (on this harbour, a sand beach
stands between the quay and the water: the hull was on land whichever way it faced). Leaving, it turned 180° in one
frame and sailed out the way it came. The derrick's jib was baked into the yard's static mesh, pointing out over the
water, beside the hull.

**Fix.** `src/game/berth.ts`: a boat ties up **alongside** the quay, parallel to its face, at the water's real edge
(found on the water squares out from the quay), its whole hull on water and clear of every piece's track; slid along
the quay or turned end for end where it needs room. It comes in along the quay from a hull's length astern, and goes
out ahead where there's room (else backs out stern first, then turns). Boats face along a look-ahead on their way, so
they swing round bends instead of snapping. The derrick's jib is a moving part: while a boat's tied up it swings, by
game time, between the quay and the nearest point of the boat's hold, under the ambient rule (on screen and big enough,
not while paused). Every harbour site on a generated coast (72) berths the ship and the rowing boat alongside; river
harbours berth the rowing boat. After: `docs/agents/shots/ship-berth-after-phone.jpg`, `-desktop.jpg`.

**Left.** The jib reaches 44 mm: where a beach keeps the ship further out (the user's harbour), it swings toward the
hold but can't reach over it, and the hook doesn't lift or lower. Both need the jib model split into boom, rope and
hook (`tools/blender/dressing.py`, `industry_harbour_jib`) so it can luff out and lower its hook.

## 10. At 3×, tugs and the ferry stutter once a second — proposed

**What's rough (from the code, not measured: SwiftShader's frames are too slow and uneven to time it).** The fleet and
the ferries are ticked once a real second with that second's game time (3 s at 3×). Between ticks the view places them
`extra` game seconds on, but `extra` is capped at 2 (`Math.min(2, simSeconds - fleet.tickedAt)` in `Game.frame`, for
both `riverBoats.update` and `ferriesView.update`). At 3× each boat stands still for the last third of every second,
then jumps a second's travel (a tug: 45 mm) at the tick; the ferry's roll-on (3 s) stops at two thirds and jumps.

**Proposed.** Cap `extra` at `2 * timeScale` (the cap is there so a stalled tick can't run a boat far ahead).
**Cost:** none. Needs a check on a real phone at 3×, or a unit test of the placement against the tick.

## 11. Smaller things, from reading the code (not seen in a picture)

- **A tug's heading snaps at each bend** of its way: `alongWay` faces each segment's own direction (two passes of
  corner cutting over 4-connected squares). On a diagonal river that's small turns a few times a second. Proposed: face
  the direction a few mm ahead (a short look-ahead average). Free.
- **Harbour boats leave a 2½-minute silence** (`BOAT_EVERY` 150 s): the card counts down, the map shows nothing. A
  lighthouse halves it; fine as a rhythm, but worth a small sign at the quay while a boat's due within 20 s
  (proposed with 7).
- **Fish and cocoa land silently** (`caught` is "routine"): fine with the card's catch line, and the crates on the quay.

## What I didn't cover

The shipyard's launch and a new ship's first visit (the other session). Barge routing round islands and lakes (the
starter map's river is one stretch); only the e2e's straight run of river was played.
