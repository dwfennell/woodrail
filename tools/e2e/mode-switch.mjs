// End-to-end: two railways, one in each mode, gone between from the title (`npm run e2e:mode-switch [-- <out dir>]`;
// 2026-12-25: a switch in one page loaded the coming railway under the other mode's rules and drew its trains as the
// other's: free heaps at a Game railway's cranes, its coins spent on Sandbox's tunnels, a coach drawn as a hopper), on
// a 390×844 phone, by taps:
//   1. the title's New game; a gantry crane and a train on the map; ☰ Title screen;
//   2. Sandbox's New map; a halt, a line two levels under a town, and a train of other wagons; ☰ Title screen;
//   3. Continue on Game's card, ☰ Title screen, Continue on Sandbox's, and back to Game's: each time that railway as it
//      was left: its coins and what it has dug, its yards, its pieces, and each car drawn as the kind it is.
// The setup's pieces and trains are put down in code (named here: laying them isn't what's tested); the title, the
// menu and Continue are the player's; the Game railway is given some coins. About 1.5 min.
//
// Usage: npm run e2e:mode-switch [-- <out dir>]   (default out: e2e-out/mode-switch)
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { batterySaverIn, testClockIn } from "../../scripts/e2e/lib/fast.mjs";
import { shot } from "../../scripts/e2e/lib/shot.mjs";
import { still } from "../../scripts/e2e/lib/still.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/mode-switch";
mkdirSync(OUT, { recursive: true });
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 0, strictPort: false }, logLevel: "error" });
await server.listen();
await server.warmupRequest("/src/main.ts");
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
testClockIn(b);
batterySaverIn(b);
const errors = [];
let failures = 0;
let checks = 0;
const check = (what, ok, detail = "") => {
  checks++;
  if (!ok) failures++;
  console.log(ok ? "PASS" : "FAIL", what, ok ? "" : detail);
};

const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
await ctx.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
const p = await ctx.newPage();
p.on("pageerror", (e) => errors.push(e.message));

/** Tap the first visible element matching `selector` (whose text includes `text`, if given) with a finger. */
async function tap(selector, text) {
  if (!(await still(p, selector, text))) throw new Error(`nothing to tap: ${selector} ${text ?? ""}`);
  const at = await p.evaluate(
    ({ selector, text }) => {
      const el = [...document.querySelectorAll(selector)].find((e) => e.getBoundingClientRect().width > 0 && !e.closest("[hidden]") && (!text || e.textContent.includes(text)));
      el.scrollIntoView({ block: "nearest" });
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    },
    { selector, text },
  );
  await p.touchscreen.tap(at.x, at.y);
}
const settle = () => p.evaluate(() => Promise.race([window.woodrail.settled(3), new Promise((r) => setTimeout(r, 20000))]));
const playing = async (mode) => {
  await p.waitForFunction((mode) => window.woodrail?.mode?.() === mode && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), mode, { timeout: 240000 });
  await p.evaluate(() => document.querySelector(".coach:not([hidden]) .coach-skip")?.click());
  await settle();
};
/** From the title: Continue on a mode's card, or its fresh start (New game, New map). */
async function start(mode, fresh) {
  await tap(`.title-card.mode-${mode} .title-buttons button`, fresh ? "New" : "Continue");
  if (fresh) {
    // (A pinned map: Game's first is the starter map, Sandbox's a random one unless its seed is typed.)
    if (mode === "sandbox") await p.locator(".new-game-sheet .new-game-seed").fill("24");
    await tap(".new-game-sheet .new-game-start");
  }
  await playing(mode);
}
async function home() {
  await tap(".hud button[title='Menu'], button[aria-label='Menu']");
  await tap(".menu .menu-item", "Title screen");
  await p.waitForFunction(() => window.woodrail.title.shown, null, { timeout: 60000 });
}

/**
 * Setup, in code: `line` laid piece to piece on the first clear ground outwards from the middle, a train of `cars`
 * standing on it, and, with `dig`, a straight two levels under a town. True if all of it went down.
 */
const furnish = (line, cars, dig) =>
  p.evaluate(
    async ([line, cars, dig]) => {
      const w = window.woodrail;
      const { TUNNEL_COVER } = await import("/src/track/index.ts");
      const { connectorRef, createWorldConnector } = await import("/src/track/layout.ts");
      const lay = () => {
        for (let r = 0; r <= 3600; r += 216)
          for (let k = 0; k < 24; k++)
            for (const heading of [0, Math.PI / 2]) {
              const a = (k * Math.PI) / 12;
              let at = { x: Math.round((Math.cos(a) * r) / 18) * 18, z: Math.round((Math.sin(a) * r) / 18) * 18, heading };
              const ids = [];
              for (const type of line) {
                if (w.interaction.placement(type, false, at, 0, -1).reason) break;
                ids.push(w.editor().place(type, at, 0, false));
                const c = w.layout.worldConnector(connectorRef(ids.at(-1), 1), createWorldConnector());
                at = { x: c.x, z: c.z, heading: c.heading };
              }
              if (ids.length === line.length) return ids;
              if (ids.length) w.editor().removeGroup(ids);
            }
        return null;
      };
      const ids = lay();
      if (!ids) return false;
      if (w.sim.addTrainAround(cars, { pieceId: ids[1], pathIndex: 0, reversed: false, s: 100 }).kind !== "placed") return false;
      if (dig) {
        const g = w.landscape.grid;
        const cell = w.landscape.towns[0]?.cells[0];
        if (cell === undefined) return false;
        w.editor().place("straight-216", { x: g.centreX(g.colOf(cell)), z: g.centreZ(g.rowOf(cell)), heading: 0 }, -TUNNEL_COVER, false);
      }
      return true;
    },
    [line, cars, dig],
  );

/** The railway in play, as its player would know it: its coins and digging, yards, pieces, and cars (and as drawn). */
const railway = async () => {
  // (The goals' and yards' once-a-second ticks had, and a frame drawn, so what's read is what stands there.)
  await p.waitForTimeout(1500);
  await p.evaluate(() => window.woodrail.invalidate());
  await settle();
  return p.evaluate(() => {
    const w = window.woodrail;
    const at = (id) => {
      const q = w.layout.getPiece(id);
      return q ? `${q.type}@${Math.round(q.pose.x)},${Math.round(q.y)},${Math.round(q.pose.z)}` : "gone";
    };
    const cars = w.sim.trainIds().flatMap((id) => w.sim.getTrain(id).cars);
    return {
      coins: `${w.progress().coins} coins, ${w.progress().dug} squares dug`,
      yards: w.economy.allDepots().map((d) => `${d.role} ${at(d.pieceId)}`).sort(),
      pieces: [...w.layout.pieceIds()].map(at).sort(),
      cars: cars.map((c) => c.kind),
      drawn: cars.map((c) => w.trainView.carObject(c.id)?.userData.carKind ?? "nothing"),
    };
  });
};
/** What differs, for a failed check: only in `was`, only in `is`. */
const diff = (was, is) => `was ${JSON.stringify([was].flat().filter((x) => ![is].flat().includes(x)))}, is ${JSON.stringify([is].flat().filter((x) => ![was].flat().includes(x)))}`;
const same = (when, was, is) => {
  // (Sandbox has no coins of its own to show: the Game railway's are checked when it's back.)
  if (when.includes("Game")) check(`${when}: its coins as they were`, is.coins === was.coins, diff(was.coins, is.coins));
  check(`${when}: its yards as they were`, JSON.stringify(is.yards) === JSON.stringify(was.yards), diff(was.yards, is.yards));
  check(`${when}: its ${was.pieces.length} pieces as they were`, JSON.stringify(is.pieces) === JSON.stringify(was.pieces), diff(was.pieces, is.pieces));
  check(`${when}: its trains as they were, each car drawn as what it is`, JSON.stringify(is.cars) === JSON.stringify(was.cars) && JSON.stringify(is.drawn) === JSON.stringify(is.cars), `cars ${was.cars} → ${is.cars}; drawn ${is.drawn}`);
};

try {
  await p.goto(PAGE);
  await p.waitForFunction(() => window.woodrail?.title?.shown && !window.woodrail.title.root.classList.contains("placing"), null, { timeout: 240000 });
  // ---- 1. A Game railway ----
  await start("game", true);
  const gameUp = await furnish(["straight-216", "straight-216", "kit-gantry-crane", "straight-216"], ["engine", "hopper", "timber"], false);
  // (Some coins to lose: a new game has none.)
  await p.evaluate(() => void (window.woodrail.progress().coins = 1000));
  const game = await railway();
  check("1. a Game railway: a gantry crane that's no yard of its own, a train", gameUp && !game.yards.some((y) => y.includes("kit-gantry-crane")) && game.drawn.join() === "engine,hopper,timber", JSON.stringify(game));
  await home();
  // ---- 2. A Sandbox railway ----
  await start("sandbox", true);
  const sandboxUp = await furnish(["straight-216", "straight-216", "kit-country-halt", "straight-216"], ["passenger", "engine", "van"], true);
  const sandbox = await railway();
  check("2. a Sandbox railway beside it: a halt, a line dug under a town, a train of other cars", sandboxUp && !sandbox.yards.some((y) => y.includes("kit-country-halt")) && sandbox.cars.join() === "passenger,engine,van", JSON.stringify(sandbox));
  await shot(p, `${OUT}/sandbox.jpg`);
  await home();
  // ---- 3. From one to the other and back ----
  await start("game", false);
  same("3. Continue on Game", game, await railway());
  await shot(p, `${OUT}/game-again.jpg`);
  await home();
  await start("sandbox", false);
  same("4. home, then Continue on Sandbox", sandbox, await railway());
  await home();
  await start("game", false);
  same("5. and back to Game", game, await railway());
} catch (e) {
  check("ran to the end", false, String(e?.stack ?? e));
}
check("no page errors", errors.length === 0, errors.slice(0, 5).join(" | "));
await b.close();
await server.close();
console.log(failures === 0 ? `${checks}/${checks} passed` : `${failures} of ${checks} FAILED`);
process.exit(failures === 0 ? 0 : 1);
