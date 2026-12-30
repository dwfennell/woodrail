# Playing Woodrail in other languages (2026-12-24)

Status: the layer and a first slice (☰, an industry's card, the train status lines) are built on
`claude/localization`. The user chose **German, French and Spanish** first (2026-12-24). All three have that slice,
translated by machine and not checked by a native speaker. The whole game has followed (§9), and the three are offered in
☰ Language since 2026-12-29 (the user), for who picks them: the browser's own language doesn't (§5).

**Goal:** players can play in their own language, English unchanged, and adding a language is mostly adding a file.

## 1. What there is to translate

Counted from the source's syntax tree on 2026-12-24 (main at 5e13d2c), leaving out tests, debugging and QA code. "Built"
strings are templates with something filled in. The count is by a rule of thumb for what reads as words, so take it as
±10%, and it includes some that players never see (materials' names, a few error messages).

| Kind | Where | About |
|---|---|---|
| The game's own text | `src/game`, `src/ui`, and a little in `main.ts`, `economy`, `persist`, `landscape`, `roads`, `props` | **3,150 different strings, 22,000 words**; 1,050 of the uses are built from parts |
| … of it, research, goals, stickers, explainers, toy box names and details | `blueprints.ts` (405), `piece-info.ts` (255), `tray-catalogue.ts` (169), `things.ts`, `stickers.ts`, `explainers.ts`, `grand.ts` … | about 1,300 |
| … of it, sentences built from parts | `engine-status.ts` (106), `line-sheet.ts` (83), `research-text.ts`, `routes-controller.ts`, `situation-tips.ts` … | the hard part: names, numbers, "a"/"an", "it"/"them" |
| Catalogue models | `src/catalogue/assets` | about 340 names. Sandbox's tray shows the names; their notes and tags (most of the 850 strings there) are only on our own catalogue page, so are **not** in scope |
| Words drawn in the 3D world | `station-touches.ts` | "Trains due", "None just now", and the rows of a departures board. Every other sign shows a name, a number or a picture. The WOODRAIL blocks are the game's name and stay |
| Words in the CSS | `style.css` `content:` | "ready", "placing", "New", "More", "Less" (and "Menu", moved already) |
| Page | `index.html` | the title, "Loading" for screen readers |
| Wiki | `src/wiki` | about 110 strings of its own; the rest is the game's own tables |
| Devlogs | `docs/devlogs` | 100–600 words a release, written by hand |
| itch page | on itch.io, not in this repo | |
| Town, engine and halt names | `TOWN_NAMES`, engines' names | proper names: they stay as they are |

### What must not change with the language

- **Ids are safe.** Goods, depots, research, goals, stickers and pieces are saved and looked up by id ("log",
  "sawmill"), never by their English.
- **Saved as words:** town names, engine names, halt names ("Rookhurst West"), line names ("Red line 2"), a saved game's
  name, and the journal's entries (up to 50). A name is made once, in the language of the moment, and is the player's
  from then on: it isn't translated when the language changes. Old journal entries stay in the language they were
  written in and scroll away. Saving ids and parameters instead would change the save format for little gain.
- **English read back as data.** Found so far:
  - Send the crane was offered when the status *started with "Stuck"*, and "Starting" was compared by its word. Both
    now go by `engineView`'s `says`.
  - `lineTrain` looks for a line name ending in "line"; `setStatedTitle` splits a title at " · "; `grand.ts`,
    `wonders.ts` and `depot-footprint.ts` lower-case a leading "The"; "it"/"them" goes by a label ending in "s"
    (by the English label, so it still holds). Each is dealt with in its slice.
- **Tests:** unit tests and 108 of the 120 e2e scripts read words off the page, and 89 lines select by an English title
  or label. They go on working, because English is what tests run in (§8).

## 2. How a sentence is written

The English sentence, where it's said, is its own key:

```ts
tr("Loading at {place}", { place })                                     // a sentence
trn(n, "{n} train has gone first", "{n} trains have gone first")        // one that changes with a number
const FIX = msg("A longer loop lets them pass");  …  say(FIX)           // words in a table or constant
mid(goodsName(kind))                                                    // a label inside a sentence: "logs"
```

**Why not made-up keys (`status.loading`)?** They are the usual way, and they'd be worse here:

- Several agents change this game's words every day. With the English in place they go on writing sentences as they do
  now; with keys, every change is in two files, and every branch would clash in one big English file.
- When an English sentence changes, its translation is out of date. Here it is no longer found, so the player gets the
  new English until it's translated. With a key, the old translation would stay, wrong, and no one would know.
- Tests, `git grep`, and `diff-kind.mjs`'s "words only" check go on seeing the words.
- English costs nothing extra to look up or download.

The price: one English word with two meanings needs telling apart. `tr("Open||a shop's sign, not the verb")` does it:
what follows `||` is a note for the translator and never shown.

**Checked by the type checker:** a missing, extra or misspelt parameter, a key that isn't a literal, `say` on words not
marked. **Checked by a test** (`scripts/i18n/messages.test.mjs`): a sentence said while its module loads (before the
language is in); in each language file, a `{name}` its sentence hasn't got, or a plural form that language needs and
lacks. `npm run i18n` counts what's left, and `npm run i18n -- --todo de` lists it.

**New text is always translated** (the user, 2026-12-25: "how are we going to be sure any new text gets translated?").
Two more checks in the same test, from slice 2 on:

- *No new words outside `tr`.* `scripts/i18n/unmoved.mjs` reads every string in the game's code and picks out what reads as
  words. The 2,250 or so that were there before are listed in `unmoved.json`; any other fails the test. An old one that's
  edited is a new one, so it moves then. The list only shrinks, and must be empty before a language is offered.
- *No sentence missing from a language.* Whoever writes or changes a sentence translates it in the same change. It costs
  them a few minutes; left for later, it would be missed.

What this can't see: a word that doesn't look like one (a lone lower-case "fast" in a table), and whether a translation is
good. For the first there's the pseudo-language, on each screen `e2e:languages` opens; for the second, players' reports.

### Word order, plurals and grammar

- Whole sentences, not pieces: `{place}` can go anywhere. The slice turned "…line" + " to X" + "s have" into sentences.
- Plurals by the browser's own `Intl.PluralRules`: a language gives as many forms as it has (`one`, `few`, `many`,
  `other`). No library. Our whole layer is under 2 KB; `intl-messageformat` and its like are many times that, and
  would add a second syntax to learn.
- **Cases and genders.** "The mill" is "die Mühle" but "bei der Mühle". A translation can ask for a form,
  `"Lädt {place:bei}"`, and the language's file has a small function for each form it uses: French `de` makes "du
  moulin", "de la scierie" and "d'Ashby", for any town. (A list of each noun's forms was the first idea; drafting the
  three languages showed it couldn't cover the towns.) A phrase whose adjective changes too gives its own forms. A
  form with no function fails the check.

## 3. Numbers and dates

Today: `toLocaleString("en-GB")` or `("en")` in eight places, the browser's own language for the times in Cloud save
(so a German already sees "24. Dez." in English text), and `MONTHS_SHORT` for the game's calendar. All go through one
small helper on `Intl`, by the game's language and not the browser's; English stays as it is ("1,200"). In slice 2.

## 4. Fetching a language

A language is `src/i18n/lang/<code>.ts`, a chunk of its own, fetched beside the models while the loading screen is up.
If it can't be fetched the game plays in English.

| | before | with the slice |
|---|---|---|
| First download | 3,072 KB (960 KB gzipped) | 3,079 KB (962 KB) |
| All JS | 3,702 KB | 3,710 KB |

The budget (`bundle.firstJsKB`) was 3,020 KB with a 5% margin, so 3,171 (3,100 since the whole game's text moved, when the
first download measured 3,182 KB). Main was already past the 3,020 and inside the
margin; the slice uses 7 KB of what's left. The whole move to `tr` could add 30–50 KB of the same kind (`tr(` and
parameter names; about 10 KB gzipped), which would use most of the margin, so that budget will need raising for it, with
the numbers, in the slice that crosses it.

A complete language is about 270 KB (90 KB gzipped), fetched only by those who play in it. `bundle.jsKB` counts every
chunk, so each language adds that much there: languages should be counted on their own. If 90 KB proves too much, a
build step can replace the English keys with short hashes and roughly halve it. Not needed yet.

## 5. Choosing the language

In order: `?lang=` in the link (for testing), the player's choice in ☰, the first of the browser's languages the game
takes from it (`byBrowser` in `src/i18n/choose.ts`: only English, while the rest are a machine's words few have read),
English. The choice is kept on the device (`woodrail.language`), not in the save: a railway shared with someone
opens in theirs. ☰ shows **Language** only once there's more than one, with the word in English too, so someone who
lands in the wrong language can find it. Changing it saves and reloads, as Graphics does. A tap opens a list, each
language by its own name (the user asked for a way to change it in the settings, 2026-12-24).

Anything missing is said in English, sentence by sentence.

## 6. Fonts

Read from the font files:

| | Nunito (body) | Lilita One (titles, numbers) |
|---|---|---|
| German, French, Spanish, Portuguese, Italian, Dutch, Nordic | yes | yes |
| Polish, Czech, Turkish, Hungarian, Romanian | yes | **no**: ą ę ś ż, ř ů ě, ğ ş ı, ő ű, ș ț are missing |
| Ukrainian, Russian, Vietnamese | yes | **no** |
| Greek, Japanese, Korean, Chinese, Arabic | no | no |

(Lilita does have ł.) A missing letter comes from Nunito in the middle of a Lilita word, which looks broken. A language
in the second or third row should set its titles in Nunito's heaviest weight, or another heavy font that has the
letters: one CSS variable (`--display`) and a look at every title. Japanese, Korean and Chinese would use the system's
font, as their web fonts are megabytes. The web page gets fonts from Google Fonts, which sends only the alphabets a page
uses; the Android/iOS app carries every alphabet Nunito has. The icon font is only pictures and is not affected.

## 7. Longer text on a phone

German and French run 30–40% longer, short labels up to double. The pseudo-language (§8) makes every sentence about 40%
longer. At 360 px, ☰, the sawmill's card and the status line hold: nothing is cut off. Seen on the way: the Wiki link and
the title almost touch in the card's head, and Wait for a full load nearly fills its row. Where to expect trouble: the
tray's tabs and tiles, the engine card's row of buttons, the research picker, the goals bar, and `POINTS_NAME`-style
limits counted in English letters.

**Right to left** (Arabic, Hebrew) is a later step: `dir` on the page, and left/right in the CSS made start/end. Nothing
here stands in its way, but no slice below does it.

## 8. Tests

- **English is the default**, with nothing set up: every existing test reads the words it read before.
- **English unchanged, shown:** `src/i18n/english.golden.json` holds 1,460 sentences written by the code from *before*
  the layer (main at 5e13d2c, and e78a787 for two that came since) for every branch of the status lines and the card's text; `english.test.ts` compares. The words of
  the three screens, hidden menu items and spoken labels included, were also read from the page in both builds and were
  the same. Changing English on purpose: `npx vitest run src/i18n/english.test.ts -u`.
- **The pseudo-language**, `?lang=xx`: ⟦Šáwmíll ~~~~⟧. Text without brackets hasn't been moved; text cut off won't fit.
  It can be played in. `npm run e2e:languages` checks the three screens at 360 px for both, and grows with each slice.
- For real languages, `npm run e2e:languages` can run the same overflow check in each.

## 9. The rest, in slices

Each lands on its own; the game is whole after each, since what's not moved is in English. "Time" is this session's own:
the writing, then the checks of `/check` for that area (mostly waiting for browser suites). A review and landing by the
coordinator come on top. The counts are strings, as in §1.

| # | Slice | Strings | Time |
|---|---|---|---|
| 1 | *Done here:* the layer, ☰, an industry's card, status lines, `npm run i18n`, the pseudo-language | 360 | – |
| 2 | *Done:* names every other text uses: pieces and toy box (`piece-info`, `tray-catalogue`, `things`, `kits`), the icons' titles, numbers and dates | 700 | 1–1.5 h |
| 3 | *Done:* cards for trains, pieces, land, boats, signals; the warehouse, harbour, workshop and power parts of a place's card | 550 | 1.5–2 h |
| 4 | *Done:* lines and routes: line sheet, lines list, planning, history | 250 | 1–1.5 h |
| 5 | *Done:* Towns and big projects: town card, growth, grand projects, wonders, secrets. *After the city specialties branch lands* | 350 | 1–1.5 h |
| 6 | *Done:* Research, goals, stickers, explainers, tips, tutorial | 900 | 1.5–2 h |
| 7 | *Done:* Title, new game, Your games, Cloud save, feedback, credits, loading and error screens, the page, CSS words | 300 | 1 h |
| 8 | *Done:* What's left in `main.ts`, toasts, journal, signs in the world; a sweep in the pseudo-language of every screen, fixing what overflows | 250 | 2–3 h |
| 9 | *Done:* German, French and Spanish, *drafted for slice 1 already and with each slice as it lands*: a draft of the rest, their forms, screenshots for the reviewer | 22,000 words each | 30–45 min each to draft and check |
| 10 | *Done:* Models' names in Sandbox's tray | 340 | 30 min |

**What a slice leaves.** A name inside a sentence that hasn't moved stays in English with it, so nothing reads half and
half. To list those places, take `string &` out of `Msg` in `src/i18n/index.ts` for a moment and run `npm run typecheck`:
each error is a marked word used without `say` (about 50 after slice 2). When none is left, take it out for good.

To avoid clashes: one area's files at a time, never `economy.ts`, `routing/` or `sim/` (they hold almost no text), and
each slice merged from main just before it's handed over. New English written elsewhere meanwhile
goes through `tr`, translated, once this has landed (§2); what lands before it, the merge's test run finds.

## 10. Quality of translations

The user, 2026-12-24: "I think at our scale we are going to just let folks report bugs if they see mistranslations". So no
native speaker checks a language before it's offered. What stands in for it:

- **A second pass** on every slice in each language: each sentence read afresh against its English and where it's used.
  On the first slice it found real mistakes ("Kopf an Kopf", neck and neck, for two trains head on).
- **One word for one thing:** `docs/agents/languages.md` has each language's words for the game's, and
  `scripts/i18n/glossary.mjs` checks that sentences keep to them.
- **Reporting is easy:** in a language translated by machine, ☰ says so beside Language, "Translated by machine: report a
  mistake", which opens Report a bug or give feedback (that sheet is translated too). A report says which language the
  game was in, and nothing new about the player.

**A language is offered** (`offered` in `src/i18n/choose.ts`, and `OFFERED_EARLY` in `early.ts`) once the whole game's text is moved and in it, and the checks
pass: placeholders, plurals, forms and glossary (`npm test`), and nothing cut off at 360 px (`npm run e2e:languages`).

## 11. Decisions

1. **Which languages first?** German, French and Spanish (the user, 2026-12-24). There was no evidence of where players
   are: play stats record no country or language.
2. **Who checks the translations?** Players, by reporting mistakes (§10).
3. **The wiki and devlogs?** Not for now (the user: "Don't include the devlog and wiki for now"). The itch page wasn't
   mentioned, so it's left as it is.
4. **Is a finished language picked by the browser's, or only from ☰?** Only from ☰ (the user, 2026-12-29). To be asked
   again once players have reported what's wrong: `byBrowser` turns it on, a language at a time.
5. **When do the next slices start?** After v1.1.14 is released (the user, 2026-12-24).
