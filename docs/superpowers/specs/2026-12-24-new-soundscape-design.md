# A new soundscape

**Why.** The player's brief: "completely redo the soundscape … all the old sounds can go"; it "suits the vibes of the
game"; "I don't want it to be overpowering. I want it subtle and pleasant, you barely notice it but it makes
everything more enjoyable" … "barely notice it because it is so nice … there still should be _a_ soundscape". The test:
you'd miss it if it stopped.

**Goals.** A warm background that is always there while the game runs and follows what's in view; every other sound in
one wooden family, sitting inside it. **Not goals:** music; a sound for everything that moves; new settings.
**Would make it a failure:** a repeated ping, a buzz or hiss, a loop you notice, silence, battery spent on a paused game.

## Approaches

1. *On the table*: plain wood, near silence behind it. Natural, but little reward in the good news (both models: 2–3/5).
2. *Little world*: airy, as from above. Weakest of the three at the big moments (both models).
3. *Tuned wood*: soft low marimba notes for everything. Lovely, but placing track in notes tires.

**Picked: a blend** (Astra's first choice was 1 with 3's notes, Gemini's blind choice 3 with 1's track and wagons).
**What the player touches is plain wood; what the railway tells them is a soft low note** (C major pentatonic, so
sounds that overlap agree), over a background of places. The user left the rest to us ("when you are happy … merge").

## How it works

- **Background** (`src/audio/ambience.ts`): seven layers (meadow, woods, water, harbour, town, farm, works). A few
  points of the view are looked up on the land; what's there sets each layer's level, less (and duller) when zoomed out. The meadow
  is always there. Worked out only when the view or the land changed. Levels glide over a second or so.
- **It rests** when the game is paused, muted or hidden, and when nothing has been touched for a few minutes with no
  train running; then the audio context sleeps as before (0% CPU).
- **Trains**: a rolling-wood loop per kind of engine, in place of the motors. Cranes by what they lift.
- **Good news is ranked**: something done, a goal, something learned, a town grown, new land. Within a moment only a
  bigger one is heard over a smaller one. A delivery is a tiny muted note, only in view, at most one every 2 s.
- **Rarer is louder.** Anything heard several times a minute is quiet, has variants, and has a least gap.
- Nothing off screen is heard, except good news.
- **A one-shot that can't load** falls back to one simple synthesised tone. A loop that can't is silent: a synthesised
  one is the buzz we're replacing.

## Costs

- One-shots and engine loops load after the first tap; a background layer only when it's first in view.
- Loops are AAC with a margin either side of the loop, so the encoder's delay leaves no gap, and are decoded at a low
  rate to keep memory small. A layer long unheard is let go.
- Measured before and after: CPU playing, paused and idle; bundle; decoded memory.

## Where the sounds come from

Made for the game with OpenAI's Sound tool (Codex, `gpt-6.3-astra`), chosen by the same model and Gemini listening
separately. They're AI-generated, so not CC0 recordings: `docs/sound-credits.md` says so. No voices.
