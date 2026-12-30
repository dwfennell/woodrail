// End-to-end languages (`npm run e2e:languages [-- <out dir>]`; docs/superpowers/specs/2026-12-24-localization-design.md)
// at 360×740, the narrowest phone, by touch:
//
//   english   in English unless another language is picked, a browser in German too; ☰ has Language, in English; the
//             words of ☰, a sawmill's card and an engine's card are written to <out>/english.json (to set beside
//             another build's: that's how the move to `tr` was shown to change nothing).
//   pseudo    in the pseudo-language (`?lang=xx`: ⟦brackets⟧, accents, 40% longer) the same three screens have no English
//             left, and nothing is cut off or pushed out of its card or the screen; ☰ Language goes back to English,
//             and that's kept over a reload.
//   choose    a player's way to their own language: ☰ Language, Deutsch, and the game's in German, kept over a reload,
//             ☰ saying the words are a machine's.
//   de fr es  each language's draft on the same three screens: nothing cut off, no sentence with a gap left open;
//             ☰ says the words are a machine's, and a report of a mistake from there says the language.
//   cards-…   the cards (an engine's, a wagon's, a signal's, land, a warehouse's, the workshop's, a boat's, …) in each
//             language and the pseudo-language (xx): the same checks.
//   lines-…   lines and routes: the line sheet, the Lines list, an engine's route, History: the same.
//   title-…   the title, a new game's sheet, the camera tutorial, a first goal, and ☰'s sheets (help, credits, your
//             games, Cloud save, stats, a "Learn more"): the same.
//   late-…    a late game's screens (the prepared `late` map): the Research picker, the Journal's tabs, a town's card and
//             its tabs, a wonder's and a secret's cards, the growth sheet, the map view: the same.
//
// Harness shortcuts (named, none of them what's tested): a new Sandbox by its map's link, the cards opened by the game's
// own calls (a tap on the map is other suites'), and the train put down by the sim.
import { writeFileSync } from "node:fs";
import { boot } from "../../scripts/e2e/lib/boot.mjs";

// (Report a bug or give feedback, in ☰, needs somewhere to send to: answered here, below, never a real server.)
const WORKER = "http://localhost:9";
process.env.VITE_FEEDBACK_URL = WORKER;
const e2e = boot("languages", { out: process.argv[2], port: 5431 });
const { check, suite, OUT } = e2e;
const PHONE = { viewport: { width: 360, height: 740 }, touch: true, hash: "#seed-24" };

/** The words of what's inside `root`: each element's own text and its spoken names, and the boxes that can't hold them. `later`: parts left out. */
const read = (p, root, later = "") =>
  p.evaluate(({ root, later }) => {
    const box = document.querySelector(root);
    const said = [];
    const words = [];
    const tight = [];
    const push = (s) => s?.trim() && said.push(s.trim());
    /** In a row that scrolls sideways (the tray's), out of sight isn't out of place. */
    const scrolls = (e) => { for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) if (a.scrollWidth > a.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(a).overflowX)) return true; return false; };
    for (const e of [box, ...box.querySelectorAll("*")]) {
      // (What isn't moved to `tr` yet, or is a name.)
      if (later && e.closest(later)) continue;
      const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join("").trim();
      push(own);
      push(e.title);
      const label = e.getAttribute("aria-label");
      if (label !== e.title) push(label);
      const r = e.getBoundingClientRect();
      if (!own || !/\p{L}/u.test(own) || r.width === 0) continue;
      words.push(own);
      const range = document.createRange();
      range.selectNodeContents(e);
      const t = range.getBoundingClientRect();
      const why = t.right > r.right + 1 || t.left < r.left - 1 ? "out of its box" : (r.right > innerWidth + 0.5 || r.left < -0.5) && !scrolls(e) ? "off the screen" : e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "visible" ? "cut off" : "";
      if (why) tight.push(`${why}: ${own}`);
    }
    // (A word broken in two with no hyphen: a box too narrow for it.)
    for (const e of box.querySelectorAll("*")) {
      if (e.getBoundingClientRect().width === 0 || (later && e.closest(later))) continue;
      for (const n of e.childNodes) {
        if (n.nodeType !== 3) continue;
        for (const m of n.data.matchAll(/[\p{L}\p{M}]{4,}/gu)) {
          const w = document.createRange();
          // (After a soft hyphen, from its second letter: the hyphen's own box, a line up, counts with the first.)
          w.setStart(n, m.index + (n.data[m.index - 1] === "\u00ad" ? 1 : 0));
          w.setEnd(n, m.index + m[0].length);
          if (new Set([...w.getClientRects()].map((r) => Math.round(r.top))).size > 1) tight.push(`broken: ${m[0]}`);
        }
      }
    }
    // (Figures side by side: a word wider than its own column runs into the next.)
    for (const e of box.querySelectorAll(".ls-tile")) if (e.scrollWidth > e.clientWidth + 1) tight.push(`into the next: ${e.textContent}`);
    // (A town's card: its panes reach past its padding by design, in English too.)
    if (box.scrollWidth > box.clientWidth + 1 && !box.matches(".town-card")) tight.push(`wider than its card: ${box.scrollWidth} in ${box.clientWidth}`);
    return { said, words, tight };
  }, { root, later });

/** A new Sandbox, its map's sawmill joined to nothing, and a train of the wrong wagons at the forest yard. */
async function open(query, more = {}) {
  const p = await e2e.page({ ...PHONE, ...more, query });
  await e2e.inPlay(p, "sandbox", 240000);
  await e2e.settle(p);
  await p.keyboard.press("Escape");
  await p.evaluate(() => document.querySelector(".coach:not([hidden]) .coach-skip")?.click());
  return p;
}

/** The three screens, read and pictured: ☰, the sawmill's card, an engine's. */
async function screens(p, tag) {
  const out = {};
  await e2e.tap(p, `button[aria-expanded], .actions .chip:last-child`);
  await e2e.until(p, () => !document.querySelector(".menu").hidden);
  await e2e.calm(p);
  out.menu = await read(p, ".menu");
  out.menu.heading = await p.evaluate(() => getComputedStyle(document.querySelector(".menu"), "::before").content);
  await e2e.shot(p, `${tag}-menu`);
  await p.evaluate(() => window.woodrail.hud.closeMenu());

  const ids = await p.evaluate(() => Object.fromEntries(window.woodrail.economy.allDepots().map((d) => [d.role, d.id])));
  await p.evaluate((id) => window.woodrail.interaction.openDepotCard(id), ids.sawmill);
  await e2e.pass(p, { n: 2 });
  await e2e.settle(p);
  await e2e.calm(p);
  out.sawmill = await read(p, ".depot-card");
  await e2e.shot(p, `${tag}-sawmill`);

  await p.evaluate((id) => {
    const w = window.woodrail;
    const r = w.sim.addTrain(["engine", "hopper"], { pieceId: w.economy.depot(id).pieceId, pathIndex: 0, reversed: false, s: 180 });
    if (r.kind !== "placed") throw new Error(`no train: ${r.kind}`);
    w.interaction.openEngineCard(w.sim.getTrain(r.trainId).cars[0].id);
  }, ids.forest);
  await e2e.until(p, () => document.querySelector(".engine-status")?.textContent);
  await e2e.sleep(1000);
  await e2e.settle(p);
  await e2e.calm(p);
  out.status = await read(p, ".engine-status");
  await e2e.shot(p, `${tag}-engine`);
  // The tray: its tabs, and a shelf open (their names, and the tiles' under their pictures).
  await p.evaluate(() => window.woodrail.hud.hideCards());
  for (const [k, tab] of [[0, "track"], [1, "trains"], [2, "industries"]]) {
    await p.evaluate((k) => document.querySelectorAll(".tray .tab")[k].click(), k);
    await e2e.frames(p);
    if (k < 2) await e2e.tap(p, ".tray .scroller .shelf, .tray .scroller [data-shelf]");
    await e2e.settle(p);
    await e2e.calm(p);
    out[`${tab} tab`] = await read(p, ".tray");
    // (Its names. The tools beside the tabs, and the tiles' stars, aren't moved to `tr` yet.)
    out[`${tab} tab`].said = await p.evaluate(() => [...document.querySelectorAll(".tray .tab, .tray .label")].map((e) => e.textContent.trim()).filter(Boolean));
    await e2e.shot(p, `${tag}-${tab}`);
  }
  return out;
}

/**
 * The cards: an engine's whole card and a wagon's, the swap and paint sheets, a signal's and a track piece's, a
 * warehouse's goods; and, with made-up contents drawn by the game's own card code (Game mode's, which a Sandbox hasn't:
 * a harness shortcut), the land card, the workshop's, a boat's and the power and harbour lines.
 */
async function cards(p, tag) {
  const out = {};
  const take = async (name, root, later) => {
    await e2e.frames(p);
    await e2e.settle(p);
    await e2e.calm(p);
    await p.evaluate((root) => document.querySelector(root).querySelector(".make-now")?.scrollIntoView(), root);
    out[name] = await read(p, root, later);
    await e2e.shot(p, `${tag}-card-${name.replaceAll(" ", "-")}`);
  };
  const ids = await p.evaluate(() => {
    const w = window.woodrail;
    const forest = w.economy.allDepots().find((d) => d.role === "forest");
    w.hud.hideCards();
    let car = [...w.sim.trains()][0]?.cars;
    if (!car) {
      const r = w.sim.addTrain(["engine", "hopper"], { pieceId: forest.pieceId, pathIndex: 0, reversed: false, s: 180 });
      if (r.kind !== "placed") throw new Error(`no train: ${r.kind}`);
      car = w.sim.getTrain(r.trainId).cars;
    }
    return { engine: car[0].id };
  });
  await p.evaluate((id) => window.woodrail.interaction.openEngineCard(id), ids.engine);
  await e2e.until(p, () => document.querySelector(".engine-status")?.textContent);
  // (Its route's row is the lines' slice.)
  await take("engine", ".engine-card", ".engine-extra, .engine-name");
  await e2e.tap(p, ".engine-card .swap-engine");
  await e2e.until(p, () => document.querySelector(".engine-sheet:not([hidden]) .engine-choice"));
  await take("swap engine", ".engine-sheet");
  await p.evaluate(() => (document.querySelector(".engine-sheet .close").click(), window.woodrail.hud.hideCards()));
  await p.evaluate(async (engine) => {
    const { PaintSheet } = await import("/src/ui/paint-sheet.ts");
    const progress = { coins: 100, learned: new Set(["paint"]), towns: new Map(), research: { held: new Map(), current: null, queue: [] } };
    const s = new PaintSheet({ paint: () => false, progress: () => progress, liveryOf: () => "", nameOf: () => "Elder", ownOpen: () => true, wagonsOf: () => [2, 3], pots: () => 1, paintOwn: () => false });
    s.show(engine);
    window.__sheet = s;
  }, ids.engine);
  await take("paint", ".paint-sheet:not([hidden])");
  await p.evaluate(() => window.__sheet.root.remove());

  await p.evaluate(() => window.woodrail.hud.showCarCard());
  await take("wagon", ".car-card");
  await p.evaluate(async () => {
    const w = window.woodrail;
    const { connectorRef } = await import("/src/track/index.ts");
    w.hud.hideCards();
    // (Two straights end to end, put down by the layout, and a signal on their joint.)
    const at = w.layout.getPiece(w.economy.allDepots().find((d) => d.role === "forest").pieceId).pose;
    const [, b] = [0, 216].map((x) => w.layout.addPiece("straight-216", { x: at.x + x, z: at.z + 700, heading: 0 }));
    w.interaction.selectMark(w.layout.addSignal(connectorRef(b, 0)));
  });
  await take("signal", ".piece-card");
  await p.evaluate(() => window.woodrail.hud.showGroupCard(3, true));
  await take("pieces picked", ".piece-card");

  await p.evaluate(async () => {
    const { hud } = window.woodrail;
    hud.hideCards();
    const fact = (await import("/src/game/map-sites.ts")).landFacts(window.woodrail.landscape);
    hud.setLandCard({ job: "add", coins: 40, note: null, plot: { facts: fact.facts, hidden: true }, price: 900, square: null, steps: [] });
  });
  await take("land", ".land-card");
  await p.evaluate(() => window.woodrail.hud.setLandCard({ job: "lower", coins: 40, note: null, plot: null, price: null, square: { height: 3, price: 400, total: 900 }, steps: [200, 300, 400] }));
  await take("lower a hill", ".land-card");
  await p.evaluate(() => window.woodrail.hud.setLandCard(null));

  // A warehouse's goods and the workshop's list, in a place's card.
  await p.evaluate(async (role) => {
    const w = window.woodrail;
    w.interaction.openDepotCard(w.economy.allDepots().find((d) => d.role === role).id);
    const text = await import("/src/game/warehouse-text.ts");
    const { say } = await import("/src/i18n/index.ts");
    w.hud.updateDepotCard([], true, false, "", false, say(text.STORE_HELP));
    w.hud.setStore({ rows: [{ kind: "flour", count: 3, cap: 12, mode: "in", listed: true, level: 6, most: 12 }, { kind: "furniture", count: 0, cap: 12, mode: "both", listed: true, level: 0, most: 12 }], others: "off", addable: ["coal"] });
  }, "sawmill");
  await take("warehouse", ".depot-card");
  await p.evaluate(async () => {
    const w = window.woodrail;
    w.hud.setStore(null);
    const { WorkshopPanel } = await import("/src/ui/workshop-panel.ts");
    const { thingName } = await import("/src/game/things.ts");
    const { goodsName } = await import("/src/economy/cargo.ts");
    const box = w.hud.depotExtra;
    box.hidden = false;
    const row = (id, more) => ({ id, label: thingName(id), cost: "3🪵", have: 1, queued: 0, shelf: "Track", ...more });
    new WorkshopPanel(box, { order() {}, cancel() {} }).show({ label: thingName("piece:switch"), fill: 0.4, waiting: "3🪵" }, [row("piece:switch", { queued: 2 }), row("car:timber", { shelf: "Trains" })], {
      takesAll: false, keeps: 8, keptFor: thingName("piece:depot-mill"), cap: 30, school: true,
      keepRows: [{ kind: "planks", label: goodsName("planks"), n: 7, set: true, max: 30 }, { kind: "iron", label: goodsName("iron"), n: 30, set: false, max: 30, all: true }],
    });
  });
  await take("workshop", ".depot-card");
  await p.evaluate(async () => {
    const w = window.woodrail;
    w.hud.hideCards();
    const { BoatCard } = await import("/src/ui/boat-card.ts");
    const { tr } = await import("/src/i18n/index.ts");
    const c = new BoatCard({ close() {}, plan() {}, cycleStop() {}, removeStop() {}, goStop() {}, history() {} });
    c.el.classList.add("e2e-boat");
    w.hud.addCard(c.el);
    c.show({ id: 1, name: "42", barges: 2, maxBarges: 3, load: tr("Empty: barges carry any goods"), status: tr("Going to {place}", { place: "42" }), stops: [{ label: "1", action: "both", current: true }, { label: "2", action: "drop", current: false }], planning: false, more: tr("More barges: build them at a boatyard (each carries 4 loads)."), going: true });
  });
  await take("boat", ".e2e-boat");
  await p.evaluate(() => document.querySelector(".e2e-boat").remove());
  return out;
}

/**
 * Lines and routes, on a Sandbox's own places: the line sheet (its summary, an open stop, an open train, its menu), a
 * line no train runs, a new one, the Lines list, the route on an engine's card, and History (a made-up log: a harness
 * shortcut, as the lines and the train are, put on by the game's own calls).
 */
async function lines(p, tag) {
  const out = {};
  const take = async (name, root, later) => {
    await e2e.frames(p);
    await e2e.sleep(400);
    await e2e.settle(p);
    await e2e.calm(p);
    out[name] = await read(p, root, later);
    await e2e.shot(p, `${tag}-lines-${name.replaceAll(" ", "-")}`);
  };
  const ids = await p.evaluate(async () => {
    const w = window.woodrail;
    const { createLine, joinLine } = await import("/src/game/lines.ts");
    const e = w.economy;
    const at = (role) => e.allDepots().find((d) => d.role === role).id;
    const r = w.sim.addTrain(["engine", "timber"], { pieceId: e.depot(at("forest")).pieceId, pathIndex: 0, reversed: false, s: 180 });
    if (r.kind !== "placed") throw new Error(`no train: ${r.kind}`);
    const engine = w.sim.getTrain(r.trainId).cars[0].id;
    const stops = [at("forest"), at("sawmill"), at("town")].map((depotId) => ({ depotId, action: "auto" }));
    stops[1].waitFill = true;
    const run = createLine(e, stops);
    const empty = createLine(e, stops.slice(0, 2));
    joinLine(e, engine, run.id);
    return { engine, run: run.id, empty: empty.id };
  });
  for (const n of await p.evaluate(() => [...window.woodrail.landscape.towns.map((x) => x.name), ...[...window.woodrail.sim.trains()].map((x) => window.woodrail.sim.nameOf(x.cars[0].id))])) if (n) PROPER.add(n);
  await p.evaluate((id) => window.woodrail.lines.open(id), ids.run);
  await e2e.until(p, () => document.querySelector(".line-sheet:not([hidden]) .ls-stop"));
  await take("line", ".line-sheet");
  await e2e.tap(p, ".line-sheet .ls-more");
  await e2e.until(p, () => document.querySelector(".line-sheet .ls-menu"));
  await take("menu", ".line-sheet .ls-menu");
  await e2e.tap(p, ".line-sheet .ls-more");
  await p.evaluate(() => document.querySelectorAll(".line-sheet .ls-stop-main")[1].click());
  await e2e.until(p, () => document.querySelector(".line-sheet .ls-opts"));
  await take("stop", ".line-sheet");
  await p.evaluate(() => document.querySelector(".line-sheet .ls-chip-train").click());
  await e2e.until(p, () => document.querySelector(".line-sheet .ls-train.open"));
  await take("train", ".line-sheet");
  await p.evaluate((id) => window.woodrail.lines.open(id), ids.empty);
  await e2e.until(p, () => document.querySelector(".line-sheet .ls-empty"));
  await take("no trains", ".line-sheet");
  await e2e.tap(p, ".line-sheet .ls-done");
  await p.evaluate(() => window.woodrail.hud.linesItem.click());
  await e2e.until(p, () => document.querySelector(".lines-view:not([hidden]) .lines-row"));
  await take("list", ".lines-view");
  await e2e.tap(p, ".lines-view .lines-close");
  await p.evaluate((id) => window.woodrail.interaction.openEngineCard(id), ids.engine);
  await e2e.until(p, () => document.querySelector(".engine-card .route-where"));
  await take("route", ".engine-card .engine-extra");
  await p.evaluate(async () => {
    window.woodrail.hud.hideCards();
    const { historyView } = await import("/src/ui/history-text.ts");
    const { goodsName } = await import("/src/economy/cargo.ts");
    const { RIDERS } = await import("/src/economy/history.ts");
    const ring = [{ depotId: 1, at: 100, lines: [{ good: 0, n: 3, drop: true, place: 1, rode: 90, coins: 12 }, { good: RIDERS, n: 2, drop: false, place: -1, rode: 0, coins: 0 }] }, { depotId: -1, at: 20, lines: [{ good: 1, n: 1, drop: true, place: -1, rode: 0, coins: 0 }] }];
    const view = historyView({ ring, visits: () => ring }, 400, () => goodsName("coal"));
    window.__history = [view.summary, ...view.visits.flatMap((v) => [v.name, v.ago, ...v.lines.map((l) => l.text)])];
  });
  const said = await p.evaluate(() => window.__history);
  out.history = { said, words: said, tight: [] };
  return out;
}

/** Read and picture a screen, once it's still: into `out`, as `<lang>-<group>-<name>.jpg`. */
const taker = (p, tag, group, out) => async (name, root, later) => {
  await e2e.frames(p);
  await e2e.sleep(300);
  await e2e.settle(p, 3, 6000);
  await e2e.calm(p);
  if (!(await p.evaluate((root) => !!document.querySelector(root), root))) return void (out[name] = { said: [], words: [], tight: [`not there: ${root}`] });
  out[name] = await read(p, root, later);
  await e2e.shot(p, `${tag}-${group}-${name.replaceAll(" ", "-")}`);
};
/** Towns', trains', secrets' own names. */
const learnNames = async (p) => {
  for (const n of await p.evaluate(() => [...window.woodrail.landscape.towns.map((x) => x.name), ...[...window.woodrail.sim.trains()].map((x) => window.woodrail.sim.nameOf(x.cars[0].id))])) if (n) PROPER.add(n);
};

/**
 * The title, a new game and its first minutes, and ☰'s sheets. The camera tutorial and the sheets are opened by the
 * game's own calls (Cloud save's and the stats' cards made here, on a made-up cloud: this page has no Worker; a harness
 * shortcut).
 */
async function title(p, tag) {
  const out = {};
  const take = taker(p, tag, "title", out);
  await e2e.titleShown(p);
  await take("title", ".title-screen");
  await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.classList.contains("primary")).click());
  await e2e.until(p, () => document.querySelector(".new-game-sheet:not([hidden]) .new-game-start"));
  await take("new game", ".new-game-sheet");
  await p.evaluate(() => (document.querySelector('.new-game-sheet [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet .new-game-start").click()));
  await e2e.inPlay(p, "game", 240000);
  await e2e.settle(p);
  await learnNames(p);
  await p.keyboard.press("Escape");
  await p.evaluate(() => document.querySelector(".coach:not([hidden]) .coach-skip")?.click());
  await take("hud", ".topbar");
  await take("first goal", ".goals");
  await p.evaluate(() => window.woodrail.hud.showHelp());
  await take("help", ".help");
  await p.keyboard.press("Escape");
  await p.evaluate(() => window.woodrail.hud.coach.start(false));
  for (let step = 1; step <= 5; step++) {
    await take(`tutorial ${step}`, ".coach");
    // (Each step ticked by hand: the drags themselves are e2e:tutorial's.)
    await p.evaluate(() => {
      const c = window.woodrail.hud.coach;
      if (c.steps.next()) c.steps.done.add(c.steps.next());
      if (!c.steps.next()) c.finished = true;
      c.render();
    });
  }
  await p.evaluate(() => window.woodrail.hud.coach.close(true));
  for (const id of ["signals", "routes", "loops"]) {
    await p.evaluate((id) => window.woodrail.hud.showExplainer(id), id);
    await e2e.until(p, () => document.querySelector(".explainer-sheet:not([hidden]) .explainer-text"));
    await take(`more on ${id}`, ".explainer-sheet");
    await p.evaluate(() => document.querySelector(".explainer-sheet .explainer-x").click());
  }
  const item = (words) => p.evaluate(async (words) => {
    const { tr } = await import("/src/i18n/index.ts");
    const want = tr(words);
    window.woodrail.hud.closeMenu();
    [...document.querySelectorAll(".menu .menu-item")].find((b) => b.textContent.includes(want)).click();
  }, words);
  await item("Credits");
  await e2e.until(p, () => document.querySelector(".credits-sheet:not([hidden])"));
  // (The names of what the game is made with, and their licences.)
  await take("credits", ".credits-sheet", ".credits-by, .credits-link, .credits-licence");
  await p.evaluate(() => document.querySelector(".credits-sheet .credits-close").click());
  await item("Your games");
  await e2e.until(p, () => document.querySelector(".games-sheet:not([hidden]) .games-row"), null, 60000);
  // (A game's own name, cut short with "…" if it must be.)
  await take("your games", ".games-sheet", ".games-name");
  await p.keyboard.press("Escape");
  await p.evaluate(async () => {
    const [{ CloudCard }, { StatsCard }] = await Promise.all([import("/src/ui/cloud-card.ts"), import("/src/ui/stats-card.ts")]);
    const at = window.woodrail.hud.root;
    const cloud = { code: null, onStatus: () => {}, status: { kind: "off" }, earlier: () => Promise.resolve({ savedAt: Date.now() - 7200000 }), backupOf: () => null };
    window.__cloud = cloud;
    window.__cards = [new CloudCard(at, cloud, { mode: () => "game", reload() {}, toast() {}, elsewhere: () => false, where: { itch: true, mayForget: true } }), new StatsCard(at, { consent: "yes", shareMaps: true, asksAboutMaps: false }, () => {})];
    window.__cards[0].show();
  });
  await take("cloud off", ".cloud-card:not(.stats-card)");
  await p.evaluate(() => window.__cards[0].showEntry(() => {}));
  await take("cloud code", ".cloud-card:not(.stats-card)");
  await p.evaluate(() => (Object.assign(window.__cloud, { code: "oak-pine-elm-1234" }), window.__cards[0].hide(), window.__cards[0].show()));
  await take("cloud on", ".cloud-card:not(.stats-card)", ".cloud-code");
  await p.evaluate(() => (window.__cards[0].hide(), window.__cards[1].ask()));
  await take("stats asked", ".stats-card");
  await p.evaluate(() => window.__cards[1].show());
  await take("stats", ".stats-card");
  await p.evaluate(() => window.__cards.forEach((c) => c.root.remove()));
  return out;
}

/** A late game: every research learned but two, every town a City ★ (the prepared `late` map: set-up, not what's tested). */
async function late(p, tag) {
  const out = {};
  const take = taker(p, tag, "late", out);
  await learnNames(p);
  await p.evaluate(() => { const g = window.woodrail.progress(); for (const id of ["routes", "warehouses", "cranes1"]) g.learned.delete(id); });
  await e2e.pass(p, { n: 2 });
  await take("hud", ".topbar");
  await p.evaluate(() => document.querySelector(".research-pill").click());
  await e2e.until(p, () => document.querySelector(".board-body .bp-node"));
  await take("research", ".board-panel");
  for (const [i, k] of [[0, "learned"], [1, "to learn"]]) {
    await p.evaluate((i) => [...document.querySelectorAll(".board-body .bp-node")].filter((n) => !n.classList.contains("learned") === !!i)[0].click(), i);
    await take(`research ${k}`, ".board-sheet");
  }
  await p.keyboard.press("Escape");
  await p.evaluate(() => document.querySelector(".goals-head")?.click());
  for (let i = 0; i < 4; i++) {
    if (!(await p.evaluate((i) => { const t = [...document.querySelectorAll(".goals-tab")].filter((x) => !x.hidden)[i]; t?.click(); return !!t; }, i))) break;
    // (The news in a prepared map is as its save has it, in English.)
    await take(`journal ${i + 1}`, ".goals", ".news-pane");
  }
  await p.evaluate(() => document.querySelector(".ach-row:not(.wonder-row)")?.click());
  await take("achievement", ".goals", ".news-pane");
  await p.evaluate(() => document.querySelector(".goals-close")?.click());
  await p.evaluate(() => {
    const w = window.woodrail;
    const t = w.world.landscape.towns[0];
    w.interaction.openDepotCard(w.world.economy.depotAtPiece(w.world.stations.get(t.id)).id);
  });
  await e2e.until(p, () => document.querySelector(".town-card .town-tab"));
  const tabs = await p.evaluate(() => document.querySelectorAll(".town-card .town-tab").length);
  for (let i = 0; i < tabs; i++) {
    await p.evaluate((i) => document.querySelectorAll(".town-card .town-tab")[i].click(), i);
    await take(`town ${i + 1}`, ".town-card");
  }
  await p.evaluate(() => window.woodrail.hud.hideCards());
  // Secrets: one in the mist, one found, and the wonder.
  const secrets = await p.evaluate(() => (window.woodrail.landscape.secrets ?? []).map((s) => ({ id: s.id, summit: s.kind === "summit" })));
  for (const s of secrets.slice(0, 1).concat(secrets.filter((x) => x.summit).slice(0, 1))) {
    await p.evaluate((id) => window.woodrail.interaction.onSecretTap(id), s.id);
    await take(s.summit ? "wonder" : "secret", s.summit ? ".wonder-card" : ".secret-card");
    await p.evaluate(() => window.woodrail.hud.hideCards());
  }
  await p.evaluate(async () => {
    const w = window.woodrail;
    const [{ GrowthSheet }, { cardFor, cardView }, { tr }] = await Promise.all([import("/src/ui/growth-sheet.ts"), import("/src/game/rewards.ts"), import("/src/i18n/index.ts")]);
    const at = document.createElement("div");
    at.className = "e2e-growth";
    document.body.append(at);
    const s = new GrowthSheet(at, { take() {}, close() {}, reopen() {} });
    window.__growth = (kinds) => s.show({ title: tr("{town} grew! Pick one", { town: w.landscape.towns[0].name }), more: 2, cards: kinds.map((k) => cardFor(w.progress(), w.world, k, 3, () => 0.4)).filter(Boolean).map((c) => cardView(w.progress(), w.world, c)) });
    window.__growth(["planks", "coins", "crate"]);
  });
  await take("growth", ".e2e-growth .growth-sheet");
  await p.evaluate(() => window.__growth(["wagon", "boost", "rare"]));
  await take("growth 2", ".e2e-growth .growth-sheet");
  await p.evaluate(() => document.querySelector(".e2e-growth").remove());
  await p.evaluate(() => window.woodrail.hud.closeMenu());
  await p.evaluate(() => window.woodrail.hud.mapBtn.click());
  await e2e.until(p, () => document.querySelector(".map-view:not([hidden])"));
  await take("map", ".map-view");
  return out;
}

/** Towns' and trains' own names, which no language changes. */
const PROPER = new Set();

/** ☰'s one item that's for us, not players: only in a page that can take our own debugging reports. */
const OURS = /^Send (to Claude…|what you see, your railway and a note to Claude, for debugging)$/;
/** The same three screens in a language's draft: nothing cut off, nor a sentence with a gap left open. */
for (const lang of ["de", "fr", "es"])
  suite.add(lang, async () => {
    const p = await open(`?lang=${lang}`);
    check(`${lang}: the page says so`, (await p.evaluate(() => document.documentElement.lang)) === lang);
    for (const [name, screen] of Object.entries(await screens(p, lang))) {
      check(`${lang}, ${name}: nothing cut off or pushed out at 360 px`, screen.said.length > 0 && screen.tight.length === 0, screen.tight.join(" | "));
      check(`${lang}, ${name}: every {name} filled in`, !screen.said.some((x) => /[{}]/.test(x)), screen.said.filter((x) => /[{}]/.test(x)).join(" | "));
    }
    // A mistake in the words: said to be a machine's beside Language, and reported from there, the report saying which
    // language.
    let sent = null;
    await p.route(`${WORKER}/feedback`, async (r) => {
      if (r.request().method() === "POST") sent = r.request().postDataJSON();
      await r.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" }, contentType: "application/json", body: '{"id":"x","issue":null}' });
    });
    await p.evaluate(() => (window.woodrail.hud.hideCards(), window.woodrail.hud.toggleMenu()));
    await e2e.calm(p);
    check(`${lang}: ☰ says the words are a machine's`, await e2e.tap(p, ".translation-item"));
    await e2e.until(p, () => document.querySelector(".feedback-sheet:not([hidden])"));
    await e2e.calm(p);
    const sheet = await read(p, ".feedback-sheet");
    check(`${lang}, the report's sheet: nothing cut off or pushed out at 360 px`, sheet.words.length > 5 && sheet.tight.length === 0, sheet.tight.join(" | "));
    await e2e.shot(p, `${lang}-report`);
    await p.fill(".feedback-note", "wort");
    await e2e.tap(p, ".feedback-send");
    await e2e.until(p, () => document.querySelector(".feedback-done:not([hidden])"), null, 60000);
    check(`${lang}: the report says the language`, sent?.language === lang, JSON.stringify(sent?.language));
    await e2e.close(p);
  });

/** Each language's own name, never translated: ☰ Language's list. */
const NAMES = ["English", "Deutsch", "Français", "Español"];
const languageItem = (p) => p.evaluate(() => document.querySelector(".language-item")?.textContent ?? null);

/** A browser set to German (the page's own list of languages). */
const GERMAN_BROWSER = { init: () => Object.defineProperty(navigator, "languages", { get: () => ["de-AT", "de", "en"] }) };

suite.add("english", async () => {
  const p = await open("", GERMAN_BROWSER);
  check("in English till another is picked, for a browser in German too, the page saying so", (await p.evaluate(() => document.documentElement.lang)) === "en");
  check("☰ has Language, saying English", (await languageItem(p)) === "Language: English", await languageItem(p));
  check("and nothing about a machine's words: they're ours", (await p.evaluate(() => document.querySelector(".translation-item"))) === null);
  const out = await screens(p, "english");
  check("the engine's status says what it needs", out.status.words.join() === "Needs a flatbed for logs: add one to this train", out.status.words.join());
  check("the ☰ menu has its heading", out.menu.heading === '"Menu"', out.menu.heading);
  writeFileSync(`${OUT}/english.json`, `${JSON.stringify({ menu: [...out.menu.said, out.menu.heading], ...Object.fromEntries(Object.entries(out).filter(([k]) => k !== "menu").map(([k, v]) => [k, v.said])) }, null, 1)}\n`);
  await e2e.close(p);
});

suite.add("choose", async () => {
  const p = await open("");
  const inLanguage = (code) => e2e.until(p, (code) => document.documentElement.lang === code && window.woodrail?.mode, code, 240000);
  await e2e.tap(p, `button[aria-expanded], .actions .chip:last-child`);
  await e2e.until(p, () => !document.querySelector(".menu").hidden);
  await e2e.calm(p);
  await e2e.tap(p, ".language-item");
  await e2e.calm(p);
  const names = await p.evaluate(() => [...document.querySelectorAll(".language-choice")].map((b) => b.textContent));
  check("the list has the languages offered, by their own names, and not the testing one", names.join() === NAMES.join(), names.join());
  const menu = await read(p, ".menu");
  check("the list fits at 360 px", menu.tight.length === 0, menu.tight.join(" | "));
  await e2e.shot(p, "choose-list");
  await e2e.tap(p, ".language-choice", "Deutsch");
  check("Deutsch picked: the game starts again in German, back in the railway", await inLanguage("de"));
  check("with nothing about it in the address", !(await p.evaluate(() => location.search)).includes("lang"));
  await p.reload();
  check("a reload is in German too", await inLanguage("de"));
  await e2e.inPlay(p, "sandbox", 240000);
  await e2e.settle(p);
  check("☰ names it, and says the words are a machine's", (await languageItem(p)) === "Sprache (Language): Deutsch" && (await p.evaluate(() => !!document.querySelector(".translation-item"))), await languageItem(p));
  await e2e.close(p);
});

// (What isn't a sentence: numbers, pictures, ✕, and Language, said in English too for a player who can't read the rest.)
const plain = (s) => {
  if (NAMES.includes(s)) return "";
  for (const n of [...PROPER].sort((a, b) => b.length - a.length)) s = s.replaceAll(n, "");
  // (The game's name, and a month's in the pseudo-language's calendar, which is English's.)
  let bare = s.replace("(Language)", "").replace(/^(Woodrail|[A-Z][a-z]{2} \d{4})$/, "");
  for (let was = ""; was !== bare; ) [was, bare] = [bare, bare.replace(/⟦[^⟦⟧]*⟧/g, "")];
  // (A sentence cut in two, over a card's title and the line under it: each half has one of its brackets.)
  return bare.replace(/^[^⟦⟧]*⟧|⟦[^⟦⟧]*$/g, "");
};
/** The English left in a screen's words, in the pseudo-language. */
const englishLeft = (screen) => screen.said.filter((s) => /[A-Za-z]{2}/.test(plain(s)) && !OURS.test(s));

/** A page for each group: a Sandbox, or (the title's) none yet, or the prepared late map. */
const pageOf = {
  cards: (lang) => open(`?lang=${lang}`),
  lines: (lang) => open(`?lang=${lang}`),
  title: (lang) => e2e.page({ viewport: PHONE.viewport, touch: true, query: `?lang=${lang}` }),
  late: async (lang) => {
    const p = await e2e.page({ viewport: PHONE.viewport, touch: true, goto: false });
    await e2e.openMap(p, "late", `&lang=${lang}`);
    return p;
  },
};
/** Each group in each language and the pseudo-language. */
for (const [group, screensOf] of Object.entries({ cards, lines, title, late })) for (const lang of ["de", "fr", "es", "xx"])
  suite.add(`${group}-${lang}`, async () => {
    const p = await pageOf[group](lang);
    for (const [name, screen] of Object.entries(await screensOf(p, lang))) {
      check(`${lang}, ${name}: nothing cut off or pushed out at 360 px`, screen.said.length > 0 && screen.tight.length === 0, screen.tight.join(" | "));
      check(`${lang}, ${name}: every {name} filled in`, !screen.said.some((x) => /[{}]/.test(x)), screen.said.filter((x) => /[{}]/.test(x)).join(" | "));
      if (lang === "xx") check(`${name}: no English left`, englishLeft(screen).length === 0, englishLeft(screen).join(" | "));
    }
    await e2e.close(p);
  });

suite.add("pseudo", async () => {
  const p = await open("?lang=xx");
  const out = await screens(p, "pseudo");
  for (const [name, screen] of Object.entries(out)) {
    const left = englishLeft(screen);
    check(`${name}: no English left`, screen.said.length > 0 && left.length === 0, left.join(" | "));
    check(`${name}: nothing cut off or pushed out at 360 px`, screen.tight.length === 0, screen.tight.join(" | "));
  }
  check("the ☰ menu's heading too", out.menu.heading.includes("⟦"), out.menu.heading);

  check("☰ Language names the one in use", (await languageItem(p))?.includes("⟦Pseudo⟧"), await languageItem(p));
  await p.evaluate(() => (window.woodrail.hud.hideCards(), window.woodrail.hud.toggleMenu()));
  await e2e.calm(p);
  await e2e.tap(p, ".language-item");
  await e2e.until(p, () => !document.querySelector(".language-list").hidden);
  const list = await p.evaluate(() => [...document.querySelectorAll(".language-choice")].map((b) => ({ name: b.textContent, on: b.getAttribute("aria-pressed") === "true", tall: b.getBoundingClientRect().height })));
  check("a tap opens the list: each language by its own name, the one in use marked, each 44 px", NAMES.every((n) => list.some((l) => l.name === n)) && list.filter((l) => l.on).map((l) => l.name).join() === "⟦Pseudo⟧" && list.every((l) => l.tall >= 44), JSON.stringify(list));
  const menu = await read(p, ".menu");
  check("the list fits at 360 px", menu.tight.length === 0, menu.tight.join(" | "));
  await e2e.shot(p, "language-list");
  await e2e.tap(p, ".language-choice", "Deutsch");
  check("Deutsch picked: the game starts again in German", await e2e.until(p, () => document.documentElement.lang === "de", null, 240000));
  await e2e.inPlay(p, "sandbox", 240000);
  await e2e.settle(p);
  await p.evaluate(() => window.woodrail.hud.toggleMenu());
  await e2e.calm(p);
  await e2e.tap(p, ".language-item");
  await e2e.tap(p, ".language-choice", "English");
  check("English picked: and back in English", await e2e.until(p, () => document.documentElement.lang === "en" && window.woodrail?.mode && !location.search.includes("lang"), null, 240000));
  await e2e.inPlay(p, "sandbox", 240000);
  check("back in the game, in English", (await p.evaluate(() => document.querySelector(".menu").dataset.title)) === "Menu");
  check("and kept on this device", (await p.evaluate(() => localStorage.getItem("woodrail.language"))) === "en");
  await e2e.close(p);
});

await e2e.finish();
