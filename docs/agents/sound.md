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
  master (1.5; 0 when muted or driven by automation) → compressor → out.
- **Clips** (`clips.ts`): `SHOTS` lists the one-shots and how many takes each has (`public/sounds/<name>-<n>.m4a`; the
  same take is never heard twice running). `ClipBank.want` fetches and decodes once; a failure is quiet and final.
  One-shots and engine loops load after the first tap; a background layer when it's first in view.
- **Loops** (`loop-<name>.m4a`): the file is the loop with `LOOP_MARGIN_S` more of itself at each end, played between
  the margins, so AAC's gap at a file's ends is never heard. Decoded at `LOOP_RATE` (24 kHz) to save memory: the
  meadow 4.6 MB, the other layers 2 to 2.5 MB, the three engines 3.2 MB together. All of different lengths, so what's
  heard together never comes round together.
- **Background** (`ambience.ts`): 63 points of the view are looked up on the land (`placeOf`), and the mix (`mixOf`)
  sets each layer's level, less when zoomed out, when the whole background also grows duller (`setDistance`: a lowpass). The meadow is always there. Worked out only when the view or land has
  changed, `LOOK_MS` apart at most. A layer unheard for `DROP_LAYER_MS` lets its memory go.
- **It rests** when paused, and after `REST_MS` with no touch, camera move or running train.
- **Trains and the world** (`src/game/train-calls.ts`): `listen(kind, x, z)` gives volume (by size on screen,
  `hearing.ts`, 0.6 at most) and pan. Engines: a rolling loop per kind (`setEngine`), by its
  nearest train and a little for each other (`rolling`), falling away fast with distance. Cranes: `load(cargo, …)`.
- **Good news** (`news(kind)`): `NEWS` ranks it (done, goal, learned, grew, land). Within `NEWS_GAP_MS` only a bigger one
  is heard, and the smaller fades under it. Use `done` for anything bought or made.
- **Gaps:** deliveries `SOLD_GAP_MS`, routed switches `SOFT_SWITCH_GAP_MS`, guards `GUARD_WHISTLE_GAP_MS`, crane
  loads `LOAD_GAP_MS`, crossings `CROSSING_BELL_GAP_MS`.
- **Sleep:** every sound calls `wake`; one timer suspends the context `IDLE_SUSPEND_MS` after the last, unless a loop is
  playing. (One asked for whose clip isn't there doesn't count; the clip arriving wakes it.) Muting or hiding the page suspends it at once.

## 3. Testing
- `npx vitest run src/audio src/game/train-calls.test.ts`. `clips.test.ts` checks that every file is there, none is left
  over, and each is in the credits.
- e2e suites hook `audio.whistle`, `guardWhistle` and `softSwitchClunk`: keep those names.
- **What a player hears:** `node tools/perf/sound.mjs --view town|river|far|train --rec out.webm` records the built game
  (muted to the room), and `--cpu` measures sound on, off and paused. Judge a change by A/B-ing two recordings, blind.
- **By ear:** a person has to judge a new sound in the game, on a phone's speaker as well. Astra (Codex) and Gemini can
  both hear a file and are good at spotting what's harsh; keep the request blind.

## 4. Making a sound
Made with Codex's Sound tool; prompts and how each was cut are in `docs/sound-credits.md`. One-shots: mono, peak -3 dB,
silence trimmed from the front (a late one feels broken). Loops: steady wash taken down (raising a quiet take raises
its hiss), what jumps out held to 3 dB over the rest, the end crossfaded into the start, then the margins added.

## 5. Gotchas
- **iOS:** the context must be created or resumed in a gesture: keep the pointerdown, pointerup and keydown listeners.
  While the system has it stopped ("interrupted": Siri, an alarm), one-shots are let go: saved up, they'd all sound at once.
- A pitched sound isn't varied in pitch (`vary` is for wood only).
- A page driven by automation fetches no clips and is silent (`navigator.webdriver`).
