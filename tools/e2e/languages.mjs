// End-to-end languages (`npm run e2e:languages [-- <out dir>]`; docs/superpowers/specs/2026-12-24-localization-design.md)
// at 360×740, the narrowest phone, by touch:
//
//   english   a browser asking for a language the game hasn't got is played to in English, with no Language in ☰; the
//             words of ☰, a sawmill's card and an engine's card are written to <out>/english.json (to set beside
//             another build's: that's how the move to `tr` was shown to change nothing).
//   pseudo    in the pseudo-language (`?lang=xx`: ⟦brackets⟧, accents, 40% longer) the same three screens have no English
//             left, and nothing is cut off or pushed out of its card or the screen; ☰ Language goes back to English,
//             and that's kept over a reload.
//   de fr es  each language's draft on the same three screens: nothing cut off, no sentence with a gap left open;
//             ☰ says the words are a machine's, and a report of a mistake from there says the language.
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

/** The words of what's inside `root`: each element's own text and its spoken names, and the boxes that can't hold them. */
const read = (p, root) =>
  p.evaluate((root) => {
    const box = document.querySelector(root);
    const said = [];
    const words = [];
    const tight = [];
    const push = (s) => s?.trim() && said.push(s.trim());
    /** In a row that scrolls sideways (the tray's), out of sight isn't out of place. */
    const scrolls = (e) => { for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) if (a.scrollWidth > a.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(a).overflowX)) return true; return false; };
    for (const e of [box, ...box.querySelectorAll("*")]) {
      const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join("").trim();
      push(own);
      push(e.title);
      const label = e.getAttribute("aria-label");
      if (label !== e.title) push(label);
      const r = e.getBoundingClientRect();
      if (!own || r.width === 0) continue;
      words.push(own);
      const range = document.createRange();
      range.selectNodeContents(e);
      const t = range.getBoundingClientRect();
      const why = t.right > r.right + 1 || t.left < r.left - 1 ? "out of its box" : (r.right > innerWidth + 0.5 || r.left < -0.5) && !scrolls(e) ? "off the screen" : e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "visible" ? "cut off" : "";
      if (why) tight.push(`${why}: ${own}`);
    }
    return { said, words, tight };
  }, root);

/** A new Sandbox, its map's sawmill joined to nothing, and a train of the wrong wagons at the forest yard. */
async function open(query) {
  const p = await e2e.page({ ...PHONE, query });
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

suite.add("english", async () => {
  const p = await open("");
  check("in English for a browser in English, the page saying so", (await p.evaluate(() => document.documentElement.lang)) === "en");
  check("no Language in ☰: there's one to choose from", (await languageItem(p)) === null);
  const out = await screens(p, "english");
  check("the engine's status says what it needs", out.status.words.join() === "Needs a flatbed for logs: add one to this train", out.status.words.join());
  check("the ☰ menu has its heading", out.menu.heading === '"Menu"', out.menu.heading);
  writeFileSync(`${OUT}/english.json`, `${JSON.stringify({ menu: [...out.menu.said, out.menu.heading], ...Object.fromEntries(Object.entries(out).filter(([k]) => k !== "menu").map(([k, v]) => [k, v.said])) }, null, 1)}\n`);
  await e2e.close(p);
});

suite.add("pseudo", async () => {
  const p = await open("?lang=xx");
  const out = await screens(p, "pseudo");
  // (What isn't a sentence: numbers, pictures, ✕, and Language, said in English too for a player who can't read the rest.)
  const plain = (s) => {
    if (NAMES.includes(s)) return "";
    let bare = s.replace("(Language)", "");
    for (let was = ""; was !== bare; ) [was, bare] = [bare, bare.replace(/⟦[^⟦⟧]*⟧/g, "")];
    return bare;
  };
  for (const [name, screen] of Object.entries(out)) {
    const left = screen.said.filter((s) => /[A-Za-z]{2}/.test(plain(s)) && !OURS.test(s));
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
