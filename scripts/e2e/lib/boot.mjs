// One start-up for an e2e suite: the dev server, the browser with the speed levers on, the page set up as the game
// wants it, and the helpers nearly every suite wrote for itself (check, tap, settle, idle, reload, finish). See
// docs/agents/e2e.md, "Writing a suite on boot.mjs".
//
//   import { boot } from "../../scripts/e2e/lib/boot.mjs";
//   const e2e = boot("grand", { out: process.argv[2] });           // nothing started yet (`--list` starts nothing)
//   const { check, suite } = e2e;
//   suite.add("exhibition", async () => {
//     const p = await e2e.page();                                   // a 390×844 phone page, touch, DPR 1
//     await e2e.openGame(p);
//     await e2e.tap(p, ".goals-tab", "Achievements");               // still first, then a finger at its middle
//     check("…", ok, detail);
//     await e2e.idleCheck(p, "5. …");                               // "0 frames drawn idle"
//     await e2e.reload(p);                                          // saved on the way out, as a player's reload
//   });
//   await e2e.finish();                                             // groups run, "no page errors", N/N passed, exit
//
// On by default (each makes frames cheaper or game time keep up with real time, without changing what a check sees;
// docs/agents/e2e.md, "Speed"). A suite turns one off only with a comment saying why:
//   clock: true        the game's test clock (lib/fast.mjs `testClockIn`); { speed: n } to run game time faster
//   saver: true        "Battery saver" on desktop pages (lib/fast.mjs `batterySaverIn`)
//   dpr: 1             phone pages at a device scale of 1 (E2E_PHONE_DPR=2: as before)
//   pinClocks: true    the clocks' hands held still (an idle check would count a clock's minute)
//   stillIndustries    off by default: true holds the industries' axes and saws still (e2e:life tests them)
//   helpSeen: true     the first-run help card not shown
//   ignoreConsole      a RegExp of console errors that aren't the page's (a resource the suite means to be missing)
//   browser            "chromium" (default), or "webkit": Playwright's WebKit, Safari's engine (e2e:webkit, the iPhone's
//                      smoke; its own software GL, no CDP: a suite on it taps and clicks, it doesn't drag by touch).
//                      WEBKIT_PATH points at a WebKit of your own; else Playwright's (`npx playwright-core install webkit`)
// The env knobs of lib/fast.mjs (E2E_CLOCK=0, E2E_SPEED, E2E_SAVER=0, E2E_PHONE_DPR) still turn each back.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, webkit } from "playwright-core";
import { pinClocksIn, stillIndustriesIn } from "../pin-clocks.mjs";
import { batterySaverIn, testClockIn } from "./fast.mjs";
import { groups, ROOT } from "./groups.mjs";
import { watchBrowser, watchServer } from "./page-watch.mjs";
import { shot as takeShot } from "./shot.mjs";
import { still } from "./still.mjs";

export { ROOT };
export const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
/** Chromium's flags for WebGL on SwiftShader, headless (every suite's). */
export const LAUNCH_ARGS = ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
export const PHONE = { width: 390, height: 844 };
export const DESKTOP = { width: 1200, height: 800 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * A suite's start-up, lazily: the server and browser start with the first `page()` (or `start()`), so `--list` and an
 * all-cached run start nothing. `name` is the suite's (its cache folder, its default out dir `e2e-out/<name>`).
 */
export function boot(name, opts = {}) {
  const o = { clock: true, saver: true, dpr: 1, pinClocks: true, stillIndustries: false, helpSeen: true, ...opts };
  const OUT = o.out ?? `e2e-out/${name}`;
  const results = [];
  const errors = [];
  /** A check: printed PASS or FAIL, and counted. */
  const check = (what, ok, detail = "") => {
    results.push({ name: what, ok: !!ok });
    console.log(ok ? "PASS" : "FAIL", what, detail);
    return !!ok;
  };
  const suite = groups(name, { results, errors, check });
  let started = null;
  let launched = false;
  const pages = new Set();
  /** Pages with touch (a tap is a finger there, the mouse elsewhere). */
  const touchPages = new WeakSet();

  /** The dev server and the browser (once). */
  const start = () =>
    (started ??= (async () => {
      launched = true;
      mkdirSync(OUT, { recursive: true });
      const { createServer } = await import("vite");
      const server = await createServer({ root: ROOT, configFile: join(ROOT, "vite.config.ts"), server: { port: o.port ?? 5400, strictPort: false }, logLevel: "error" });
      await server.listen();
      watchServer(server);
      const browser = o.browser === "webkit" ? await webkit.launch({ executablePath: process.env.WEBKIT_PATH, headless: true }) : await chromium.launch({ executablePath: CHROMIUM, headless: false, args: LAUNCH_ARGS });
      watchBrowser(browser);
      if (o.clock) testClockIn(browser, o.clock === true ? {} : o.clock);
      if (o.saver) batterySaverIn(browser);
      if (o.pinClocks) pinClocksIn(browser);
      if (o.stillIndustries) stillIndustriesIn(browser);
      return { server, browser, url: server.resolvedUrls.local[0] };
    })());

  const e2e = {
    name,
    OUT,
    results,
    errors,
    check,
    suite,
    start,
    /** The dev server's address (after `start()`). */
    url: async () => (await start()).url,
    /**
     * A new page in a context of its own. `phone` (default) is 390×844 with touch at DPR `o.dpr`; `desktop` is
     * 1200×800 with a mouse; or give `viewport` (and `touch`; a page with touch is a phone's, `isMobile`, unless
     * `mobile: false`). `deviceScaleFactor` overrides the scale (say why).
     * `init`: a function (and `arg`) run in the page before the game loads. The page's errors go to `errors`.
     */
    async page({ desktop = false, viewport, touch, mobile, deviceScaleFactor, init, arg, goto = true, hash = "", query = "" } = {}) {
      const { browser, url } = await start();
      const phone = !desktop && !viewport;
      const hasTouch = touch ?? phone;
      const dpr = deviceScaleFactor ?? (phone ? Number(process.env.E2E_PHONE_DPR ?? o.dpr) : 1);
      const ctx = await browser.newContext({ viewport: viewport ?? (desktop ? DESKTOP : PHONE), deviceScaleFactor: dpr, hasTouch, isMobile: mobile ?? hasTouch });
      const p = await ctx.newPage();
      pages.add(p);
      if (hasTouch) touchPages.add(p);
      p.on("close", () => pages.delete(p));
      p.on("pageerror", (e) => errors.push(e.message));
      p.on("console", (m) => {
        if (m.type() === "error" && !(o.ignoreConsole && o.ignoreConsole.test(m.text()))) errors.push(`console: ${m.text()}`);
      });
      if (o.helpSeen) await p.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
      // (The game's interval timers counted by period as they run (main.ts: every 250 ms the research pill, the study
      // clock and rewards; every second the toasts kept), so a check can wait for the next pass (`pass`) instead of a
      // guessed time.)
      await p.addInitScript(() => {
        const set = window.setInterval.bind(window);
        const passes = (window.__e2ePasses = {});
        window.setInterval = (fn, ms, ...a) =>
          set(
            typeof fn === "function"
              ? (...b) => {
                  try {
                    fn(...b);
                  } finally {
                    passes[ms] = (passes[ms] ?? 0) + 1;
                  }
                }
              : fn,
            ms,
            ...a,
          );
      });
      if (init) await p.addInitScript(init, arg);
      if (goto) await p.goto(`${url}${query}${hash}`);
      return p;
    },
    /** Close a page and its context. */
    async close(p) {
      pages.delete(p);
      await p.context().close().catch(() => {});
    },
    /** Wait for the scene to be still `ticks` ticks running (the game's `settled`), at most `ms`. */
    settle: (p, ticks = 3, ms = 20000) => p.evaluate(({ ticks, ms }) => Promise.race([window.woodrail.settled(ticks), new Promise((r) => setTimeout(r, ms))]), { ticks, ms }),
    /**
     * The view at rest: the camera's glide over, the land around made, models fetched, then two frames. Not the whole
     * scene still (`settle`): where trains run in view that never comes, and `settle` runs out its time. For a tap aimed
     * at a point of the map.
     */
    viewStill: async (p, ms = 60000) => {
      await e2e.until(p, () => { const w = window.woodrail; return !w.director.busy && !w.aroundPreparing && !(w.propLibrary?.loading > 0); }, null, ms);
      await e2e.frames(p);
    },
    /**
     * Open prepared map `name` (tools/e2e/maps/<name>.txt: tools/e2e/make-maps.mjs) in `p`, as the dev-only `#load=` link
     * opens a copied map, and wait till it's in play with the view at rest. For set-up that isn't what's tested. `query`: more of the address (`&lang=de`).
     */
    async openMap(p, name, query = "") {
      const text = readFileSync(join(ROOT, "tools/e2e/maps", `${name}.txt`), "utf8").trim();
      await p.goto(`${await e2e.url()}?map=${name}${query}#load=${encodeURIComponent(text)}`);
      await e2e.inPlay(p, "game", 240000);
      await e2e.viewStill(p);
      await p.keyboard.press("Escape");
    },
    /** The title up (the game loaded). */
    titleShown: (p, ms = 240000) => p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: ms }),
    /** In play in `mode` ("game" or "sandbox"): the title gone, the loading bar done. */
    inPlay: (p, mode = "game", ms = 180000) => p.waitForFunction((mode) => window.woodrail?.mode?.() === mode && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), mode, { timeout: ms }),
    /**
     * From the title into Game mode as a player starts it (its first button: Continue, or a new game, hilly), then the
     * coach skipped and the scene settled.
     */
    async openGame(p) {
      await e2e.titleShown(p);
      await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.classList.contains("primary")).click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
      await e2e.inPlay(p, "game");
      await e2e.settle(p);
      await p.keyboard.press("Escape");
      await p.evaluate(() => document.querySelector(".coach:not([hidden]) .coach-skip")?.click());
    },
    /**
     * Tap the first visible element matching `selector` (its text including `text`, if given): scrolled into view,
     * waited till it stands still (lib/still.mjs: no animation running on it or above it, its box the same on two
     * reads), then a finger (or the mouse, on a page without touch) at its middle. False if there's no such element.
     */
    async tap(p, selector, text, { scroll = true } = {}) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const there = await p.evaluate(
          ({ selector, text, scroll }) => {
            const el = [...document.querySelectorAll(selector)].find((e) => e.getBoundingClientRect().width > 0 && !e.closest("[hidden]") && (!text || e.textContent.includes(text)));
            if (!el) return false;
            if (scroll) el.scrollIntoView({ block: "center" });
            return true;
          },
          { selector, text, scroll },
        );
        if (!there) return false;
        await still(p, selector, text, 15000);
        // (Past the cards' guard: a tap on a button that came up or moved within 150 ms is dropped, as for a finger that
        // meant what was there before (src/ui/moved-buttons.ts). Two frames standing still can be sooner than that.)
        await e2e.until(
          p,
          ({ selector, text }) => {
            const el = [...document.querySelectorAll(selector)].find((e) => e.getBoundingClientRect().width > 0 && !e.closest("[hidden]") && (!text || e.textContent.includes(text)));
            const b = el?.closest("button");
            const t = b ? window.woodrail?.hud?.buttonMovedAt?.get(b) : undefined;
            return t === undefined || performance.now() - t >= 200;
          },
          { selector, text },
          10000,
        );
        // (Found again: a card redraws a row when what it shows changes, and the one found before may have gone.)
        const at = await p.evaluate(
          ({ selector, text }) => {
            const el = [...document.querySelectorAll(selector)].find((e) => e.getBoundingClientRect().width > 0 && !e.closest("[hidden]") && (!text || e.textContent.includes(text)));
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          },
          { selector, text },
        );
        if (!at) continue;
        if (touchPages.has(p)) await p.touchscreen.tap(at.x, at.y);
        else await p.mouse.click(at.x, at.y);
        return true;
      }
      return false;
    },
    /** Frames drawn over `ms` after the scene has settled: an idle game draws none. */
    idle: (p, ms = 3000) =>
      p.evaluate(async (ms) => {
        const w = window.woodrail;
        await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 20000))]);
        const n0 = w.framesDrawn;
        await new Promise((r) => setTimeout(r, ms));
        return w.framesDrawn - n0;
      }, ms),
    /** Check "<label>: 0 frames drawn idle" (`idle`). */
    async idleCheck(p, label = "0 frames drawn idle", ms = 3000) {
      const n = await e2e.idle(p, ms);
      return check(label, n === 0, `${n} frames`);
    },
    /**
     * The tray's start-up pictures all drawn and saved, at most `ms` (said, if they never are). They're drawn a few at
     * a time after the title's up, nothing on screen changing, so a still scene doesn't mean they're done.
     */
    async picturesDrawn(p, ms = 120000) {
      const done = await p.evaluate((ms) => Promise.race([window.woodrail.trayThumbnailsSaved().then(() => true), new Promise((r) => setTimeout(r, ms, false))]), ms);
      if (!done) console.log(`  (the tray's pictures still not all drawn after ${ms / 1000} s)`);
      return done;
    },
    /**
     * The page reloaded (`p.reload()`). In WebKit, the tray's pictures are waited for first:
     * each is read by a FileReader (src/render/thumbnails.ts), and WebKit reports one cut off by a reload as a page
     * error, "Cannot load blob:http://… due to access control checks." (Playwright cuts it to "ttp://…"). A player sees
     * nothing of it: the page is going, and a picture not saved is drawn on the next visit. The error itself is never
     * let off: at any time, it fails "no page errors".
     */
    async reloadPage(p) {
      if (o.browser === "webkit") await e2e.picturesDrawn(p);
      await p.reload();
    },
    /**
     * A player's reload: the game saves on the way out (`pagehide`, synchronously, as any reload), then back into
     * `mode` as a player comes back (Continue), settled.
     */
    async reload(p, mode = "game") {
      await e2e.reloadPage(p);
      if (mode === "game") await e2e.openGame(p);
      else {
        await e2e.titleShown(p);
        await e2e.inPlay(p, mode);
        await e2e.settle(p);
      }
    },
    /** A picture under OUT (never a check: lib/shot.mjs bounds it and carries on). */
    shot: (p, n, opts = {}) => takeShot(p, `${OUT}/${n}.${opts.type === "png" ? "png" : "jpg"}`, opts.type === "png" ? opts : { type: "jpeg", quality: 82, ...opts }),
    /** Wait in the page for `fn(arg)` to be truthy, at most `ms`: false (not thrown) if it never is. */
    until: (p, fn, arg, ms = 30000) =>
      p.waitForFunction(fn, arg, { timeout: ms }).then(
        () => true,
        () => false,
      ),
    sleep,
    /**
     * The game's `every`-ms interval run `n` more times from now (default: main.ts's 250 ms pass, which writes the
     * research pill, runs the study clock and the rewards). After a change the HUD shows on its next pass.
     */
    pass: (p, { every = 250, n = 1 } = {}) =>
      p
        .evaluate(
          ({ every, n }) =>
            new Promise((done) => {
              const count = () => window.__e2ePasses?.[every] ?? 0;
              const want = count() + n;
              const end = performance.now() + 10000 + every * n * 4;
              const look = () => (count() >= want || performance.now() > end ? done() : requestAnimationFrame(look));
              look();
            }),
          { every, n },
        )
        .catch(() => {}),
    /** `n` animation frames drawn by the browser (layout after a resize, a class set: what a frame shows). */
    frames: (p, n = 2) => p.evaluate((n) => new Promise((done) => { const f = (k) => (k ? requestAnimationFrame(() => f(k - 1)) : done()); f(n); }), n),
    /** Every CSS animation on the page at rest (at most `ms`): before a picture of something that pops in. */
    calm: (p, ms = 10000) =>
      p
        .waitForFunction(() => !document.getAnimations().some((a) => a.pending || (a.playState === "running" && a.effect?.getComputedTiming().iterations !== Infinity)), null, { timeout: ms })
        .then(() => true, () => false),
    /**
     * Run the groups (`around(group, go)` as groups.mjs's), check "no page errors", close everything, print N/N passed
     * and exit. A suite with checks of its own after its groups puts them in `last`.
     */
    async finish({ around, last } = {}) {
      await suite.run(around);
      if (last) await last();
      if (launched) {
        check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
        const { browser, server } = await started;
        await Promise.race([browser.close(), sleep(10000)]).catch(() => {});
        await Promise.race([server.close(), sleep(10000)]).catch(() => {});
      }
      suite.finish();
    },
  };
  return e2e;
}
