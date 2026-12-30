# Play stats: plain counts, and "Help improve Woodrail"

Two kinds (split 2026-11-25, so the numbers cover everyone who plays and not only the one in ten who said yes):

- **Plain counts**, on unless the player turns them off in ☰: a game started, a goal ticked, a step reached (below),
  how long a stretch of play lasted, with the build, host, device and language. **No id of any kind and nothing kept on the device** (only an "off",
  if they choose it): every count goes under the one index `anon`, so nothing tells one player's from another's. No
  errors. They answer how many games start, how far games get through the goals and how long people play.
- **Shared stats ("Help improve Woodrail")**, opt-in: the same events and errors under a random id made on the device,
  so one player's progress can be followed (players counted, their furthest goal). The same yes shares railway
  snapshots: now and then a copy of the player's railway, to see what people build (below). With a yes, a player's
  events go under the id and not as counts too, so the two add up to everyone.

Why counts need no question: storing or reading an id on the device is what the EU's ePrivacy rule asks consent for,
and a persistent id is personal information under COPPA; counts store and send neither. (Not legal advice: the
reasoning behind the split, to be checked by someone qualified.) The ☰ card says what's counted and turns it off.

## What the player sees

- Once their first goods are delivered in Game mode ("Deliver planks to a town", the seventh goal), or 20 minutes
  into Sandbox (which has no goals), once: a card, "Help improve Woodrail? Share your play stats under a random number
  made on this device (…) and now and then a copy of your railway…", with **No thanks** and **Yes, share**. (Until
  2026-12-02 it was asked at the first goal, before a player had seen what the game is: about half of games never got
  that far, and those that did were asked in their first minutes.)
- A player who said yes before the question mentioned railways (`woodrail.stats` is `yes`, `woodrail.stats.maps`
  unset) is asked once more, at their next goal: "Can we also have a copy of your railway now and then?", with **Just
  stats** and **Yes, share it**. Until they answer, no snapshots.
- In the ☰ menu: **💛 Help improve Woodrail**, which shows the choice and changes it: **Stop sharing** (both), or while
  sharing, **Not my railway** / **Share my railway too**; and below, what plain counts are, **Stop counting** /
  **Count again** (`woodrail.stats.counts`: `off`, `on`).
- Before an answer, events go up as plain counts (errors wait in memory for a yes). Nothing goes under an id before a
  yes. A no today leaves counts as they were (stored `on`); a no from before counts existed, when the question said
  "anonymous play stats", is kept as counts off (`woodrail.stats` `no` with no counts key, on load).
- Counts off and no answer yet: events wait in memory, sent under the id on a yes, as before counts.
- The menu item and the question show only in a build with somewhere to send stats (below).

## What's sent

The game's side is `src/stats/stats.ts`; the Worker's is `cloud/src/stats.ts`.

| Event | When | Data |
| --- | --- | --- |
| `start` | a mode opened | mode, a new game or carried on |
| `goal` | a goal ticked (Game mode) | the goal's id, how many are done |
| `step` | a moment between goals reached, once a railway (Game mode; below) | the step's id |
| `end` | a stretch of play over (back to the title, or the page hidden) | mode, minutes; active minutes (of those, the time between inputs, each gap counted up to 3 minutes: not a game left open in view; `src/stats/active.ts`); in Game mode the goals done by then |
| `error` | an uncaught error (3 a session at most) | its message, cut to 200 characters |

A shared batch also carries a random id made on the device on a yes (dropped on a no); a counts batch carries
`anon: true` and no id, and no `error` events. Each carries the build, the host (`itch`,
`pages`, `local`, `other`) the device (`phone`, `tablet`, `desktop`), the language played in (`lang`) and the one the browser asks
for first (`browser`): `en`, `de`, `fr`, `es`, or `other` for any the game isn't offered in, never the browser's own tag
(`browserLanguage`, `src/i18n/choose.ts`). The game opens in English unless a player picks another language, so the two together
say how many could play in their own and how many do. A new language is added to the Worker's `STATS_LANGUAGES` too (a
test says so). No railways (those are snapshots, below), town names, sync codes or IP
addresses are stored.

Events go up in one small POST a minute after the first, or as a beacon when the page hides. An idle game sends
nothing.

## Steps

Moments between the goals that the player never sees, so the dashboard can tell where games get to and where they
stop (`src/stats/steps.ts`). Each is sent once a railway: the list of those sent is kept beside the railway's goals
(`woodrail.game.steps.v1`, part of the game's slot), and a railway loaded with one already there marks it without
sending it.

| Step | When |
| --- | --- |
| `second-engine` | a second engine on the map (the way to "Run two trains at once") |
| `two-switches` | two switches laid (a passing loop needs both) |
| `learn:<row>` | a research row learned |
| `explainer:<id>` | a "Learn more" sheet opened |
| `show-me` | Show me tapped on a goal |
| `jam:<detector>` | a jam that lasted (`situation-tips.ts`' detectors), whether or not its tip showed |

In Analytics Engine a step is `blob1 = 'step'`, its id in `blob3`. An `end`'s `double2` is the goals done by then.

## Railway snapshots

The game's side is `src/stats/snapshots.ts`; the Worker's is `cloud/src/snapshots.ts`.

- **Game mode only**, and only once **Join two towns** and **Put an engine on the track** are both done: someone who
  opens the game and doesn't play sends none.
- Then one a minute after a goal ticks (the first as the engine goes on), of the railway then: goals ticked within
  that minute share one, since a new game ticks several in seconds. And one a minute into a stretch of building, at
  most every 15 minutes. **8 in any 24 hours** a device (the times in `woodrail.stats.maps.times`), counted only when
  the Worker took one (a 2xx: one its per-IP limit turned away isn't counted), so a player who keeps playing keeps
  sending. The Worker keeps a device's **newest 60** (about a week of a keen player's; a map is 14 KB on average, 50 KB
  for a big one, so 3 MB a device at most): each past that deletes the oldest. Nothing on a timer of its own: an idle
  game sends nothing. (Until 2026-12 it was 20 a device for life and the Worker refused past 30, so the players who
  played most went quiet after their first two hours.)
- What's sent: the "Copy map for a bug report" text (Game mode's save: the railway, its session, goals, stickers and
  progress; gzipped), the goals done, why (`goal:<id>` or `building`), the stats' device id, build, host and device.
  The save holds the town names the game gave them, never the player's.
- `POST /v1/snapshots`, from the game's own pages (feedback's origin check: itch, the GitHub site, claude.ai, local),
  a few a minute per IP. Stored in R2 (`snapshots/<id>/…`).
- **Reading them** (admin only, `ADMIN_KEY`; see `cloud/README.md`):

  ```sh
  export WOODRAIL_CLOUD_URL=https://woodrail-cloud.<subdomain>.workers.dev ADMIN_KEY=…
  npm run snapshots                      # the latest 100, across devices
  npm run snapshots -- <device id>       # one device's, oldest first, each a file
  npm run replay -- snapshots-<id>/01-goal-place-train.txt
  ```

  Or load one in a dev server with `#load=<the text>` (`src/persist/bug-map.ts`). The device id is the stats' one, so
  a device's snapshots line up with its goals and minutes in Analytics Engine (`index1`).

## Where it goes

`POST /v1/stats` on the cloud Worker (`cloud/`), from any page (it's write-only and anonymous; itch serves every game
from one shared origin). Each event is a data point in Workers Analytics Engine, dataset `woodrail_stats` (binding
`STATS` in `cloud/wrangler.toml`): free within Cloudflare's limits, kept 3 months.

| Column | Holds |
| --- | --- |
| `index1` | the device's random id, or `anon` for plain counts |
| `blob1` | event: `start`, `goal`, `step`, `end`, `error` |
| `blob2` | mode |
| `blob3` | the goal's or step's id, or the error |
| `blob4` | build |
| `blob5` | host |
| `blob6` | device |
| `blob7` | the language played in (empty from builds before languages were sent, late December 2026) |
| `blob8` | the language the browser asks for, or `other` (empty as `blob7`) |
| `double1` | goals done (`goal`), minutes (`end`) |
| `double2` | 1 for a new game (`start`); the goals done by then (`end`, Game mode) |
| `double3` | active minutes (`end`) |
| `double4` | 1 when an `end` carries active minutes (builds before 2026-12-10 send none) |

The game sends to `VITE_STATS_URL`, or else `VITE_CLOUD_URL`. The GitHub Pages build has `VITE_CLOUD_URL` (the
`WOODRAIL_CLOUD_URL` repository variable). The itch release workflow passes the same variable as both
`VITE_STATS_URL` and `VITE_CLOUD_URL`. The artifact build sends none. Neither set (the Worker not deployed yet): no stats, and
nothing is asked.

## Reading them

```sh
cd cloud
export CLOUDFLARE_ACCOUNT_ID=…  CLOUDFLARE_API_TOKEN=…   # a token with Account Analytics: Read
npm run stats             # the last 30 days
npm run stats -- 7        # the last 7
```

It prints players a day, hosts and devices, modes, languages, minutes played, how many players reach each goal, errors and
builds. Any other question is a SQL query to the same API (`cloud/stats-report.mjs` has the pattern). Analytics Engine
samples at high volume: weight counts with `_sample_interval`, as the report does.

itch.io's own analytics (views, browser plays, referrers) count everyone who opens the page, sharing or not.

## Tests

- `npm test` (`src/stats/stats.test.ts`, `snapshots.test.ts`): consent (and the second question), batching, caps;
  snapshots' gate, goals in a minute sharing one, building, the day's cap, and counting only what the Worker took.
- `npm --prefix cloud test` (`cloud/test/stats.test.ts`, `snapshots.test.ts`): the endpoints, their checks, the admin
  reads, keeping a device's newest 60, and that saves' CORS is unchanged.
- `npm run e2e:stats`: on a phone, a game past its first delivery, the next goal, the question, a yes, the batch the Worker reads (a `goal` point
  for join-two), no snapshot yet; an engine dragged from the tray, and the snapshot the Worker's check takes, which
  reads back as the railway; the menu's Stop sharing, and no question after a reload.
