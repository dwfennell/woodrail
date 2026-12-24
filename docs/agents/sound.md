# Sound — playbook

## 1. What it should be
The player's brief (2026-12-24): it "suits the vibes of the game", "subtle and pleasant, you barely notice it but it makes
everything more enjoyable" … "barely notice it because it is so nice … there still should be _a_ soundscape". The test:
you'd miss it if it stopped. Design: `docs/superpowers/specs/2026-12-24-new-soundscape-design.md`.

**The rule for a new sound:** what the player touches is plain wood; what the railway tells them is a soft low note (C
major pentatonic, so notes that overlap agree). Rarer may be louder; anything heard several times a minute is quiet, has
several takes and a least gap. Nothing off the screen is heard, except good news. Never: a ping, a buzz, hiss, a motor,
metal clangs, voices, music.

## 2. How it works (`src/audio/`)
- **`ToyAudio`** (`audio.ts`), one instance made in `main.ts`. Every one-shot goes through `shot(name, volume, pan, rate)`;
  its level, and the synthesised tone that stands in if its clip can't load, are in the `MIX` table. Chain: gain → pan →
  master (0.9; 0 when muted or driven by automation) → compressor → out.
- **Clips** (`clips.ts`): `SHOTS` lists the one-shots and how many takes each has (`public/sounds/<name>-<n>.m4a`; the
  same take is never heard twice running). `ClipBank.want` fetches and decodes once; a failure is quiet and final.
  One-shots and engine loops load after the first tap; a background layer when it's first in view.
- **Loops** (`loop-<name>.m4a`): the file is the loop with `LOOP_MARGIN_S` more of itself at each end, played between
  the margins, so AAC's gap at a file's ends is never heard. Decoded at `LOOP_RATE` (24 kHz) to save memory: about
  1.9 MB a background layer, 0.7 MB an engine.
- **Background** (`ambience.ts`): 63 points of the view are looked up on the land (`placeOf`), and the mix (`mixOf`)
  sets each layer's level, less when zoomed out. The meadow is always there. Worked out only when the view or land has
  changed, `LOOK_MS` apart at most. A layer unheard for `DROP_LAYER_MS` lets its memory go.
- **It rests** when paused, and after `REST_MS` with no touch, camera move or running train.
- **Trains and the world** (`src/game/train-calls.ts`): `listen(kind, x, z)` gives volume (by size on screen,
  `hearing.ts`, 0.6 at most) and pan. Engines: a rolling loop per kind (`setEngine`). Cranes: `load(cargo, …)`.
- **Good news** (`news(kind)`): `NEWS` ranks it (done, goal, learned, grew, land). Within `NEWS_GAP_MS` only a bigger one
  is heard, and the smaller fades under it. Use `done` for anything bought or made.
- **Gaps:** deliveries `SOLD_GAP_MS`, routed switches `SOFT_SWITCH_GAP_MS`, guards `GUARD_WHISTLE_GAP_MS`, crossings
  `CROSSING_BELL_GAP_MS`.
- **Sleep:** every sound calls `wake`; one timer suspends the context `IDLE_SUSPEND_MS` after the last, unless a loop is
  asked for. Muting or hiding the page suspends it at once.

## 3. Testing
- `npx vitest run src/audio src/game/train-calls.test.ts`. `clips.test.ts` checks that every file is there, none is left
  over, and each is in the credits.
- e2e suites hook `audio.whistle`, `guardWhistle` and `softSwitchClunk`: keep those names.
- **By ear:** a person has to judge a new sound in the game, on a phone's speaker as well. Astra (Codex) and Gemini can
  both hear a file and are good at spotting what's harsh; keep the request blind.

## 4. Making a sound
Made with Codex's Sound tool; prompts and how each was cut are in `docs/sound-credits.md`. One-shots: mono, peak -3 dB,
silence trimmed from the front (a late one feels broken). Loops: mean about -28 dB, the end crossfaded into the start,
then the margins added.

## 5. Gotchas
- **iOS:** the context must be created or resumed in a gesture: keep the pointerdown, pointerup and keydown listeners.
- A pitched sound isn't varied in pitch (`vary` is for wood only).
- A page driven by automation fetches no clips and is silent (`navigator.webdriver`).
