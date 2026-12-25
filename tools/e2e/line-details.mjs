// End-to-end the line sheet's details (`npm run e2e:line-details [-- <out dir>]`; line details, 2026-12-06), on the
// user's map (docs/agents/reports/2026-12-06-warehouse-lines-here.txt: 46 lines, 17 run by a train, by the dev-only
// #load= link: setup, not what's tested), on a 390×844 phone with touch, by taps as a player would (☰, Lines, a row):
// 1. A line with a train: its summary says how many trains and stops it has (the economy's own), its health; the train's
//    row draws its cars as a strip, each car's load on its badge as the economy has it; tapped, the row lists each car's
//    kind and load in words, with Train card, Show and Take off line.
// 2. A line no train runs: the sheet says so first ("No train runs it yet"), with Add a train and Delete line on top;
//    + a free train tapped puts it on the line (the summary counts it, its row rides the spine), and it runs: it comes to
//    a stop of the line and goes on.
//
// Starts its own dev server (on 5433, or the next free port). Chromium: $CHROMIUM_PATH, else /opt/pw-browsers/chromium
// if present, else Playwright's own.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { testClockIn } from "../../scripts/e2e/lib/fast.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/line-details";
mkdirSync(OUT, { recursive: true });
const MAP = readFileSync(`${ROOT}/docs/agents/reports/2026-12-06-warehouse-lines-here.txt`, "utf8").trim();
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5433, strictPort: false }, logLevel: "error" });
await server.listen();
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
// (A frame may step 2 s of game time, the most the game allows: on CI's runner a frame of this map took about 8 s, and at
// 1 s a frame step 2's free train ran 77 game seconds in 10 min, short of its stop, 2026-12-12.)
const b = testClockIn(await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] }), { speed: 4, maxDt: 2 });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => {
  if (m.type() === "error" && !m.text().startsWith("[invariants]")) errors.push(`console: ${m.text()}`);
});
await p.addInitScript(() => {
  localStorage.setItem("woodrail.helpSeen", "1");
  window.__clicks = 0;
  // (And what the last click went to, for a check's detail.)
  document.addEventListener(
    "click",
    (e) => {
      window.__clicks++;
      const t = e.target;
      // (Whether it went to what `tap` aimed at: `__tapWant`, its selector.)
      window.__tapHit = t instanceof Element && !!window.__tapWant && !!t.closest(window.__tapWant);
      window.__lastClick = t instanceof Element ? `${t.tagName.toLowerCase()}.${[...t.classList].join(".")} "${(t.textContent ?? "").trim().slice(0, 30)}" at ${Math.round(e.clientX)},${Math.round(e.clientY)}` : String(t);
    },
    true,
  );
});
let failures = 0;
const check = (what, ok, detail = "") => {
  if (!ok) failures++;
  console.log(ok ? "PASS" : "FAIL", what, ok ? "" : detail);
};
const shot = (n) => p.screenshot({ path: `${OUT}/${n}.png`, timeout: 120000 }).catch((e) => console.log(`(no picture ${n}: ${e.message.split("\n")[0]})`));
const inGame = () => p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 240000 });
/**
 * Tap the first visible element matching `selector` (whose text starts with `text`, if given), as a finger would. Aimed
 * once its box holds still, and tapped again (up to three times in all) if the click went to something else: the line
 * sheet lays itself out again as it fills (a row's cars, its summary), and a tap aimed at a box that moved meanwhile
 * landed on what took its place (CI, 2026-12-12: Take off line aimed at y 774, the button by then at 818 to 864).
 */
const tap = async (selector, text) => {
  await p.waitForFunction(({ selector, text }) => [...document.querySelectorAll(selector)].some((e) => e.getBoundingClientRect().width > 0 && (!text || e.textContent.trim().startsWith(text))), { selector, text }, { timeout: 120000 }).catch(() => {});
  const aim = () =>
    p.evaluate(
      ({ selector, text }) => {
        const el = [...document.querySelectorAll(selector)].find((e) => e.getBoundingClientRect().width > 0 && (!text || e.textContent.trim().startsWith(text)));
        if (!el) return null;
        el.scrollIntoView({ block: "nearest" });
        const r = el.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      },
      { selector, text },
    );
  for (let attempt = 0; attempt < 3; attempt++) {
    let at = await aim();
    if (!at) {
      console.log(`(nothing to tap: ${selector} ${text ?? ""})`);
      return false;
    }
    // (Its box still for 300 ms, or 3 s gone by.)
    for (let k = 0; k < 10; k++) {
      await p.waitForTimeout(300);
      const now = await aim();
      if (!now) break;
      const still = Math.abs(now.x - at.x) < 1 && Math.abs(now.y - at.y) < 1;
      at = now;
      if (still) break;
    }
    const before = await p.evaluate((want) => {
      window.__tapWant = want;
      window.__tapHit = false;
      return window.__clicks;
    }, selector);
    await p.touchscreen.tap(at.x, at.y);
    const landed = await p
      .waitForFunction((n) => window.__clicks > n, before, { timeout: 60000 })
      .then(() => true)
      .catch(() => false);
    if (!landed) console.log(`(no click landed on ${selector})`);
    const hit = await p.evaluate(() => window.__tapHit);
    await p.waitForTimeout(600);
    if (!landed || hit) return true;
    console.log(`(the tap on ${selector} went to ${await p.evaluate(() => window.__lastClick)}: again)`);
  }
  return true;
};
/** ☰, Lines: the Lines list open (a town's growth offer that came up meanwhile closed first, as a player would). */
const openLines = async () => {
  while (await p.evaluate(() => [...document.querySelectorAll(".growth-sheet")].some((g) => !g.hidden && g.getBoundingClientRect().width > 0))) await tap(".growth-sheet .close");
  if (await p.evaluate(() => document.querySelector(".menu")?.hidden !== false)) await tap('button[aria-label="Menu"]');
  if (!(await tap(".menu button", "Lines")))
    console.log(
      "(menu:",
      JSON.stringify(await p.evaluate(() => ({ hidden: document.querySelector(".menu")?.hidden, items: [...document.querySelectorAll(".menu button")].map((b) => `${b.textContent}${b.hidden ? "(hidden)" : ""}`), title: window.woodrail.title.shown, url: location.hash.slice(0, 20) }))),
      ")",
    );
  await p.waitForFunction(() => document.querySelectorAll(".lines-row").length > 0, null, { timeout: 120000 });
};
/** A line's row in the Lines list tapped (by its id): its sheet open. (The list is sorted again as trains run, so a row
 * can move between finding it and the tap: a tap that opened another line goes back and taps again.) */
const openLine = async (id) => {
  for (let i = 0; i < 3; i++) {
    await tap(`.lines-row[data-line='${id}']`);
    await p.waitForFunction(() => !document.querySelector(".line-sheet")?.hidden, null, { timeout: 120000 });
    await p.waitForTimeout(800);
    if ((await p.evaluate(() => window.woodrail.lines.sheetLine())) === id) return;
    await tap(".line-sheet .ls-done");
    await openLines();
  }
};
const sheetLine = () => p.evaluate(() => window.woodrail.lines.sheetLine());
/** The summary's figures as the sheet says them. */
const tiles = () => p.evaluate(() => Object.fromEntries([...document.querySelectorAll(".line-sheet .ls-tile")].map((t) => [t.dataset.key, t.querySelector(".ls-tile-v")?.textContent ?? ""])));
/** What the economy has on line `id`: its stops and engines. */
const lineFacts = (id) =>
  p.evaluate((id) => {
    const e = window.woodrail.economy;
    const line = e.lines.get(id);
    return { name: line?.name, stops: line?.stops.length ?? -1, engines: [...e.lineIdOf].filter(([, l]) => l === id).map(([eng]) => eng) };
  }, id);
/** Each of an engine's cars as the economy has it, and as its row's strip draws it. */
const carsOf = (engine) =>
  p.evaluate((engine) => {
    const w = window.woodrail;
    const train = w.sim.findCar(engine)?.train;
    const want = (train?.cars ?? []).map((c) => {
      if (c.kind === "passenger") return { kind: c.kind, n: w.economy.ridersOf(c.id).count };
      if (["engine", "caboose", "cleaner", "crane", "cage"].includes(c.kind)) return { kind: c.kind, n: 0 };
      const load = w.economy.cargoOf(c.id);
      return { kind: c.kind, n: load.count };
    });
    const row = document.querySelector(`.line-sheet .ls-train[data-engine='${engine}']`);
    const drawn = [...(row?.querySelectorAll(".ls-train-top .ts-car") ?? [])].map((c) => ({ kind: c.dataset.kind, n: Number((c.querySelector(".ts-load")?.textContent ?? "").replace(/\D/g, "") || 0) }));
    const words = [...(row?.querySelectorAll(".ls-car .ls-car-words") ?? [])].map((x) => x.textContent);
    return { want, drawn, words, more: row?.querySelector(".ls-train-top .ts-more")?.textContent ?? "" };
  }, engine);

try {
  await p.goto(`${PAGE}#load=${encodeURIComponent(MAP)}`);
  await inGame();
  // (The load can reload the page once it has put the map in: the game waited for again, settled.)
  await p.waitForTimeout(4000);
  await p.waitForLoadState("load");
  await inGame();
  const lines = await p.evaluate(() => {
    const e = window.woodrail.economy;
    const on = new Map();
    for (const [, id] of e.lineIdOf) on.set(id, (on.get(id) ?? 0) + 1);
    return [...e.lines.values()].map((l) => ({ id: l.id, name: l.name, stops: l.stops.length, trains: on.get(l.id) ?? 0 }));
  });
  check("the user's map: 46 lines, 29 run by no train", lines.length === 46 && lines.filter((l) => l.trains === 0).length === 29, JSON.stringify({ lines: lines.length, empty: lines.filter((l) => l.trains === 0).length }));

  // ---- 1. A line with a train ---------------------------------------------------------------------------------------
  const busy = lines.filter((l) => l.trains > 0).sort((a, b) => b.stops - a.stops)[0];
  await openLines();
  await openLine(busy.id);
  const id = await sheetLine();
  const facts = await lineFacts(id);
  const t1 = await tiles();
  check("1. the sheet opened by its Lines row is that line's", facts.name === busy.name, JSON.stringify({ busy, facts }));
  check("1. its summary counts its trains and stops (the economy's)", t1.trains === String(facts.engines.length) && t1.stops === String(facts.stops), JSON.stringify({ t1, facts }));
  check("1. …with a round trip, loads and coins a month", "lap" in t1 && "carried" in t1 && /🪙/.test(t1.earned ?? ""), JSON.stringify(t1));
  const health = await p.evaluate(() => ({ pill: document.querySelector(".line-sheet .ls-health .ls-pill")?.textContent ?? "", why: document.querySelector(".line-sheet .ls-why")?.textContent ?? "" }));
  check("1. …and whether it's healthy, why when it isn't", /^(Running well|Waiting|Stuck: needs you)$/.test(health.pill) && (health.pill === "Running well" || health.why.length > 0), JSON.stringify(health));
  await shot("1-line-with-train");
  // (Paused, the loads hold still; the train's row tapped, built again from them: its strip and its cars' words.)
  const engine = facts.engines[0];
  await p.evaluate(() => (window.woodrail.paused = true));
  await tap(`.line-sheet .ls-train[data-engine='${engine}'] .ls-train-main`);
  const cars = await carsOf(engine);
  const shown = cars.more ? cars.want.slice(0, cars.drawn.length) : cars.want;
  check("1. its train's row draws its cars, each car's load on its badge as the economy has it", cars.drawn.length > 0 && JSON.stringify(cars.drawn) === JSON.stringify(shown), JSON.stringify(cars));
  check("1. tapped, the row lists each car's kind and load in words", cars.words.length === cars.want.length && cars.want.every((c, i) => (c.n > 0 ? cars.words[i].includes(String(c.n)) : true)) && cars.words[0] === "Engine", JSON.stringify(cars));
  const acts = await p.evaluate((e) => [...document.querySelectorAll(`.line-sheet .ls-train[data-engine='${e}'] .ls-acts .chip`)].map((x) => x.textContent), engine);
  check("1. …with Train card, Show and Take off line", ["Train card", "Show", "Take off line"].every((a) => acts.includes(a)), JSON.stringify(acts));
  await shot("2-train-opened");
  await p.evaluate(() => (window.woodrail.paused = false));
  await tap(".line-sheet .ls-done");

  // ---- 2. A line no train runs --------------------------------------------------------------------------------------
  // (The first of the empty lines, most stops first, that a free train can reach: its sheet offers + that train. On the
  // user's map 17 of its 18 trains run a line; if no free train reaches any empty line, one is freed as a player would:
  // Take off line on the busy line's train, in its sheet. Then the empty lines are tried again.)
  const emptyLines = lines.filter((x) => x.trains === 0).sort((a, b) => b.stops - a.stops);
  // (Which empty line a free train can reach is found by the dev hook's open (setup, not what's tested: 29 lines by taps
  // took most of an hour on SwiftShader); the one found is then opened by its Lines row, as a player would.)
  const findEmpty = async () => {
    const id = await p.evaluate(async (ids) => {
      const w = window.woodrail;
      for (const id of ids) {
        w.lines.open(id);
        await new Promise((r) => setTimeout(r, 1500));
        const found = !!document.querySelector(".line-sheet .ls-empty .ls-add-train");
        document.querySelector(".line-sheet .ls-done")?.click();
        await new Promise((r) => setTimeout(r, 300));
        if (found) return id;
      }
      return -1;
    }, emptyLines.map((l) => l.id));
    if (id === -1) return null;
    await openLines();
    await openLine(id);
    return emptyLines.find((l) => l.id === id);
  };
  let empty = await findEmpty();
  if (!empty) {
    console.log("(no free train reaches an empty line: the busy line's train taken off it, by its sheet's Take off line)");
    await openLines();
    await openLine(busy.id);
    await tap(`.line-sheet .ls-train[data-engine='${engine}'] .ls-train-main`);
    // (What the row offers before the tap, for the detail when the check fails.)
    const offered = await p.evaluate((e) => [...document.querySelectorAll(`.line-sheet .ls-train[data-engine='${e}'] .ls-acts .chip`)].map((x) => x.textContent), engine);
    await tap(`.line-sheet .ls-train[data-engine='${engine}'] .ls-train-off`);
    const taken = await p.evaluate(
      (e) => ({ line: window.woodrail.economy.lineIdOf.get(e), sheet: window.woodrail.lines.sheetLine(), sheetHidden: !!document.querySelector(".line-sheet")?.hidden, rows: [...document.querySelectorAll(".line-sheet .ls-train")].map((r) => r.dataset.engine), toast: document.querySelector(".toast.show")?.textContent ?? "", clicked: window.__lastClick, button: (() => { const r = document.querySelector(`.line-sheet .ls-train[data-engine='${e}'] .ls-train-off`)?.getBoundingClientRect(); return r ? `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}` : "none"; })() }),
      engine,
    );
    check("2. (setup) the busy line's train taken off it, free", taken.line === undefined, JSON.stringify({ engine, busy: busy.id, offered, ...taken }));
    await tap(".line-sheet .ls-done");
    empty = await findEmpty();
  }
  check("2. an empty line on the map that a free train can reach", !!empty);
  if (empty) {
    const said = await p.evaluate(() => {
      const box = document.querySelector(".line-sheet .ls-empty");
      const body = document.querySelector(".line-sheet .ls-body");
      const stops = document.querySelector(".line-sheet .ls-stops");
      const add = box?.querySelector(".ls-add-train")?.getBoundingClientRect();
      const bb = body?.getBoundingClientRect();
      return {
        pill: document.querySelector(".line-sheet .ls-health .ls-pill")?.textContent ?? "",
        before: !!box && !!stops && !!(box.compareDocumentPosition(stops) & Node.DOCUMENT_POSITION_FOLLOWING),
        inView: !!add && !!bb && add.top >= bb.top && add.bottom <= bb.bottom,
        addH: add?.height ?? 0,
        del: box?.querySelector(".ls-empty-delete")?.textContent ?? "",
        tiles: [...document.querySelectorAll(".line-sheet .ls-tile")].map((t) => t.dataset.key),
      };
    });
    check("2. the empty line says so plainly first: No train runs it yet", said.pill === "No train runs it yet" && said.before, JSON.stringify(said));
    check("2. …Add a train in view at once (44 px), Delete line beside it", said.inView && said.addH >= 44 && said.del === "Delete line", JSON.stringify(said));
    check("2. …its summary only its trains (0) and stops", JSON.stringify(said.tiles) === JSON.stringify(["trains", "stops"]), JSON.stringify(said));
    await shot("3-empty-line");
    const lineId = await sheetLine();
    const free = await p.evaluate(() => Number(document.querySelector(".line-sheet .ls-empty .ls-add-train")?.dataset.engine));
    await tap(".line-sheet .ls-empty .ls-add-train");
    const after = await lineFacts(lineId);
    await p.waitForFunction(() => !document.querySelector(".line-sheet .ls-empty"), null, { timeout: 15000 }).catch(() => {});
    const t2 = await tiles();
    const row = await p.evaluate((e) => !!document.querySelector(`.line-sheet .ls-train[data-engine='${e}'] .train-strip`), free);
    check("2. + the free train: it runs the line now (the economy's)", after.engines.includes(free), JSON.stringify({ free, after }));
    check("2. …the summary counts it, its row with its cars rides the spine, the empty block gone", t2.trains === "1" && row && !(await p.evaluate(() => !!document.querySelector(".line-sheet .ls-empty"))), JSON.stringify({ t2, row }));
    await shot("4-train-added");
    // It runs: comes to a stop of its line (its route's `at`), and goes on to the next.
    const ran = await p.evaluate(async (engine) => {
      const w = window.woodrail;
      if (w.paused) w.paused = false;
      const e = w.economy;
      const r0 = e.routeOf(engine);
      const start = { next: r0?.next ?? -1, ticks: w.sim.ticks };
      let called = false;
      let left = false;
      // (Done as soon as it has been to its stop and gone on: locally 44 game seconds, as many on the clock. Else 240
      // game seconds, or 15 min on the clock: on CI's runner the game ran at about an eighth of real time, and 7 min
      // (the old limit), then 10, ended before the train came to its stop, 2026-12-12. The suite's estimate in
      // durations.json gives ci.mjs's kill (twice it) room for this.)
      const end = w.sim.ticks + 240 * 120;
      const give = performance.now() + 900000;
      while (w.sim.ticks < end && performance.now() < give && !(called && left)) {
        const r = e.routeOf(engine);
        if (r?.at) called = true;
        else if (called) left = true;
        await new Promise((res) => setTimeout(res, 50));
      }
      return { start, called, left, next: e.routeOf(engine)?.next ?? -1, ticks: w.sim.ticks, ms: Math.round(performance.now() - (give - 900000)) };
    }, free);
    console.log(`(the free train's run: ${JSON.stringify(ran)})`);
    check("2. …and it runs: comes to a stop of the line and goes on", ran.called && ran.left, JSON.stringify(ran));
    await shot("5-running");
  }
} catch (e) {
  failures++;
  console.log("FAIL (threw)", e.message);
}
check("no page errors", errors.length === 0, errors.slice(0, 5).join(" | "));
await b.close();
await server.close();
console.log(failures === 0 ? "line-details: all passed" : `line-details: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
