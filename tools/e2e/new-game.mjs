// End-to-end the new-game screen (`npm run e2e:new-game [-- <out dir>]`), on a 390×844 phone, by taps: the title's New
// game opens the screen, a page of its own filling the window (Back top left, New game, a Hills row of four chips,
// Gentle picked, Start at the foot, each 44 px or more, nothing drawn while it's open); Mountainous picked and Back:
// no game, the title back; New game again,
// Flat and Start: a Game-mode map with no hills at its start, saved as Flat, its land kept after a reload (Continue);
// ☰ New game asks with the screen (saying in two lines that this game is kept in Your games), Back returns to the game as it was; then on a
// phone on its side (844×390) the same screen with everything in reach; Mountainous and Start: a map with more hills than
// before, kept after a reload; Sandbox's New map asks too ("Make the map"). Then the starting area of the first game
// (the starter map, one seed) at each step, a picture each: Hilly (the land as it was), Gentle, Flat and Mountainous,
// each with the hills its step says, fewest to most. Last, every chip's name fits it (none spilling out, each row in a
// line) on its side at 844×390, 740×360, 667×375 and 932×430, upright at 390×844 and 360×740, and at 1280×800 (about 5 min).
//
// Groups (each on fresh phones, so each can run alone: E2E_ONLY): `sheet` (the title's sheet, Back, Flat, ☰ New game,
// on its side, Mountainous, Sandbox's New map), `seed-water` (the seed and the water rows, kept; every chip's name
// fits at seven sizes), `modes` (Game to Sandbox and back by the title: each railway as it was left), `water-steps` and
// `hill-steps` (the starter map at each step, a picture each).
//
// On lib/boot.mjs's defaults (the test clock, DPR 1): nothing here waits on game time, and every check is of layout
// in CSS pixels or of the land made.
//
// Usage: npm run e2e:new-game [-- <out dir>]   (default out: e2e-out/new-game)
import { boot } from "../../scripts/e2e/lib/boot.mjs";

// (A resource the page asks for and doesn't get, as a seed's map preview may: not the game's error.)
const e2e = boot("new-game", { out: process.argv[2], ignoreConsole: /Failed to load resource/ });
const { check, suite, OUT } = e2e;
/** A picture for the record, not a check (lib/shot.mjs: bounded, and one that doesn't come is said and passed over). */
const picture = async (p, path) => {
  await e2e.calm(p);
  await e2e.shot(p, path.replace(`${OUT}/`, "").replace(/\.png$/, ""), { type: "png" });
};

/** A fresh phone (no save: its first game is the starter map), on the title. */
async function phone() {
  const p = await e2e.page({ goto: false });
  return { ctx: p.context(), p };
}

/** Tap the first visible element matching `selector` (whose text includes `text`, if given) with a finger, once it
 * stands still (the ☰ menu pops in: lib/still.mjs), scrolled to as a finger would (the ☰ menu runs past the bottom on
 * a phone on its side). */
const tap = (p, selector, text) => e2e.tap(p, selector, text);

const titleUp = (p) => p.waitForFunction(() => window.woodrail?.title?.shown && !window.woodrail.title.root.classList.contains("placing") && document.querySelector(".title-card.mode-game .title-buttons .primary:not([hidden])"), null, { timeout: 240000 });
const inGame = (p, mode = "game") => p.waitForFunction((mode) => window.woodrail?.mode?.() === mode && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), mode, { timeout: 240000 });
const settle = (p) => e2e.settle(p, 3, 30000);
async function skipCoach(p) {
  await p.evaluate(() => document.querySelector(".coach:not([hidden]) .coach-skip")?.click());
  await p.keyboard.press("Escape");
}
/** Mark the map in play, then wait for Start to have made another and loaded it (`madeNew`). */
const markLand = (p) => p.evaluate(() => (window.__e2eLand = window.woodrail.landscape));
const madeNew = (p) => p.waitForFunction(() => window.woodrail.landscape !== window.__e2eLand && !!document.querySelector("#loading.done"), null, { timeout: 120000 });

/** The sheet as it stands: open, its title, chips (picked one, sizes), its words, its buttons. */
const sheet = (p) =>
  p.evaluate(() => {
    const s = document.querySelector(".new-game-sheet");
    const box = (e) => {
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) };
    };
    // (`spill`: how far a chip's picture or name runs past its sides, in px: 0 when it fits. "Mountainous" once ran 8 px
    // out of its chip at 740×360 and 17 px at 667×375.)
    const spillOf = (c) => {
      const r = c.getBoundingClientRect();
      const parts = [...c.children].map((e) => e.getBoundingClientRect());
      return Math.max(0, ...parts.map((q) => Math.round(Math.max(r.left - q.left, q.right - r.right))), c.scrollWidth - c.clientWidth);
    };
    const chipsOf = (row) => [...s.querySelectorAll(`.row-${row} .new-game-step`)].map((c) => ({ value: c.dataset[row], hills: c.dataset.hills, label: c.textContent.trim(), on: c.getAttribute("aria-checked") === "true", spill: spillOf(c), ...box(c) }));
    const chips = chipsOf("hills");
    const water = chipsOf("water");
    const coast = chipsOf("coast");
    const seed = s.querySelector(".new-game-seed");
    return {
      open: !s.hidden,
      title: s.querySelector(".new-game-title")?.textContent,
      warn: s.querySelector(".new-game-warn")?.hidden ? "" : s.querySelector(".new-game-warn")?.textContent,
      // (How many lines the warning takes as drawn: its height over its line height.)
      warnLines: (() => { const w = s.querySelector(".new-game-warn"); if (!w || w.hidden) return 0; const cs = getComputedStyle(w); return Math.round((w.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)) / parseFloat(cs.lineHeight)); })(),
      label: s.querySelector(".row-hills .new-game-label")?.textContent,
      blurb: s.querySelector(".row-hills .new-game-blurb")?.textContent,
      labels: [...s.querySelectorAll(".new-game-label")].map((e) => e.textContent),
      chips,
      water,
      coast,
      all: [...chips, ...water, ...coast],
      picked: chips.find((c) => c.on)?.hills,
      pickedWater: water.find((c) => c.on)?.value,
      pickedCoast: coast.find((c) => c.on)?.value,
      seed: seed ? { value: seed.value, bad: seed.classList.contains("bad"), ...box(seed) } : null,
      seedNote: s.querySelector(".new-game-seed-note")?.textContent,
      dice: box(s.querySelector(".new-game-dice")),
      startDisabled: !!s.querySelector(".new-game-start")?.disabled,
      bodyScroll: (() => { const b = s.querySelector(".new-game-body"); return b ? b.scrollHeight - b.clientHeight : 0; })(),
      start: { text: s.querySelector(".new-game-start")?.textContent, ...(box(s.querySelector(".new-game-start")) ?? {}) },
      back: box(s.querySelector(".new-game-back")),
      card: box(s),
      scrollW: document.documentElement.scrollWidth,
    };
  });

/** The map in play: its hills setting, raised squares (all, and about the start's middle), and a sum of its heights. */
const land = (p) =>
  p.evaluate(() => {
    const l = window.woodrail.landscape;
    const g = l.grid;
    let raised = 0;
    let middle = 0;
    let sum = 0;
    for (let i = 0; i < g.cellCount; i++) {
      const h = g.height[i];
      sum = (sum * 31 + h + i) % 1000000007;
      if (h === 0) continue;
      raised++;
      if (Math.hypot((g.colOf(i) + 0.5) / 31, (g.rowOf(i) + 0.5) / 23) <= 0.5) middle++;
    }
    return { hills: l.hills ?? "(none)", seed: l.seed, starter: l.starter, towns: l.towns.length, raised, middle, sum };
  });

// ---- The sheet from the title, Back, Flat, a reload ----
suite.add("sheet", async () => {
  const { ctx, p } = await phone();
  await p.goto(await e2e.url());
  await titleUp(p);
  await settle(p);
  // (What the still title draws by itself in a while, to hold the sheet to.)
  const t0 = await p.evaluate(() => window.woodrail.framesDrawn);
  await p.waitForTimeout(1200);
  const titleFrames = (await p.evaluate(() => window.woodrail.framesDrawn)) - t0;
  check("the title's New game is a tap", await tap(p, ".title-card.mode-game .title-buttons .chip", "New game"));
  let s = await sheet(p);
  check("…it opens the new-game sheet, titled New game, with its Hills row", s.open && s.title === "New game" && s.label === "Hills", JSON.stringify({ open: s.open, title: s.title, label: s.label }));
  check("…four steps, flattest to highest: Flat, Gentle, Hilly, Mountainous", s.chips.map((c) => c.label).join(",") === "Flat,Gentle,Hilly,Mountainous", s.chips.map((c) => c.label).join(","));
  check("…Gentle (the default) picked, saying so", s.picked === "gentle" && /Open ground/.test(s.blurb), JSON.stringify({ picked: s.picked, blurb: s.blurb }));
  check("…its rows: Map seed, Hills, Rivers and lakes, Sea", s.labels.join(",") === "Map seed,Hills,Rivers and lakes,Sea", s.labels.join(","));
  check("…the seed shown: the starter map's (7) for a first game, with the dice", s.seed?.value === "7" && !s.seed.bad && !!s.dice, JSON.stringify(s.seed));
  check("…water: None, Some, Lots, Some picked (as maps always were); the sea on", s.water.map((c) => c.label).join(",") === "None,Some,Lots" && s.pickedWater === "some" && s.pickedCoast === "true", JSON.stringify({ water: s.water.map((c) => c.label), w: s.pickedWater, c: s.pickedCoast }));
  const small = [...s.all, s.start, s.back, s.seed, s.dice].filter((c) => c.h < 44 || c.w < 44);
  check("…every chip and button 44 px or more each way", small.length === 0, JSON.stringify(small));
  check("…a page of its own: the whole window, Back at the top left, Start at the foot", s.card.l === 0 && s.card.t === 0 && s.card.w === 390 && s.card.h === 844 && s.back.l < 40 && s.back.t < 70 && s.start.b > 844 - 90 && s.start.b <= 844, JSON.stringify({ card: s.card, back: s.back, start: s.start }));
  check("…every chip's picture and name inside it", s.all.every((c) => c.spill === 0), JSON.stringify(s.all.filter((c) => c.spill).map((c) => [c.label, c.spill])));
  check("…all on the screen, no sideways scroll", s.scrollW <= 390 && s.all.every((c) => c.l >= 0 && c.r <= 390 && c.b <= s.start.t), JSON.stringify({ scrollW: s.scrollW, scroll: s.bodyScroll }));
  check("…Start says Start", s.start.text === "Start", s.start.text);
  await picture(p, `${OUT}/new-game-1-sheet.png`);
  await settle(p);
  const drawn0 = await p.evaluate(() => window.woodrail.framesDrawn);
  await p.waitForTimeout(1200);
  const drawn1 = await p.evaluate(() => window.woodrail.framesDrawn);
  check("…it draws nothing more while it's open than the still title does", drawn1 - drawn0 <= titleFrames + 1, `${drawn1 - drawn0} frames (the title alone: ${titleFrames})`);

  await tap(p, ".new-game-step", "Mountainous");
  s = await sheet(p);
  check("a tap on Mountainous picks it (and only it)", s.picked === "mountains" && s.chips.filter((c) => c.on).length === 1 && /High hills/.test(s.blurb), JSON.stringify({ picked: s.picked, blurb: s.blurb }));
  await picture(p, `${OUT}/new-game-2-mountainous.png`);
  await tap(p, ".new-game-back");
  s = await sheet(p);
  const still = await p.evaluate(() => ({ title: window.woodrail.title.shown }));
  check("Back closes the screen: no game started, the title back", !s.open && still.title, JSON.stringify({ open: s.open, ...still }));

  await tap(p, ".title-card.mode-game .title-buttons .chip", "New game");
  s = await sheet(p);
  check("New game again: the sheet's back on Gentle (Back kept nothing)", s.open && s.picked === "gentle", s.picked);
  await tap(p, ".new-game-step", "Flat");
  check("…Flat picked", (await sheet(p)).picked === "flat");
  await tap(p, ".new-game-start");
  await inGame(p);
  await settle(p);
  await skipCoach(p);
  const flat = await land(p);
  check("Start: a Game-mode game on the starter map, its hills Flat", flat.hills === "flat" && flat.starter && flat.towns >= 2, JSON.stringify(flat));
  check("…no hills at its start", flat.middle === 0, JSON.stringify(flat));
  const goals = await p.evaluate(() => document.querySelector(".goals-panel, .goals")?.textContent ?? "");
  check("…the first goal is up (Join two towns)", /Join two towns/.test(goals), goals.slice(0, 80));
  // (Saved on the way out, pagehide, as a player's reload is.)
  await p.reload();
  await titleUp(p);
  check("after a reload, Continue (no sheet: it's the same game)", await tap(p, ".title-card.mode-game .title-buttons .chip", "Continue"));
  check("…no sheet opened", !(await sheet(p)).open);
  await inGame(p);
  await settle(p);
  const flatBack = await land(p);
  check("…the same map: Flat, every square's height as it was", flatBack.hills === "flat" && flatBack.sum === flat.sum && flatBack.seed === flat.seed, JSON.stringify({ flat, flatBack }));

  // ---- ☰ New game in play ----
  await skipCoach(p);
  await tap(p, ".hud button[title='Menu'], button[aria-label='Menu']");
  check("☰ New game is a tap", await tap(p, ".menu .menu-item", "New game"));
  s = await sheet(p);
  check("…it asks with the screen: New game, saying in two lines that this game is kept in Your games and the new one starts afresh", s.open && s.title === "New game" && /This game is kept in Your games\.\nThe new one starts from scratch\./.test(s.warn) && s.warnLines === 2, JSON.stringify({ open: s.open, warn: s.warn, lines: s.warnLines }));
  await picture(p, `${OUT}/new-game-3-in-play.png`);
  await tap(p, ".new-game-back");
  const backIn = await p.evaluate(() => ({ open: !document.querySelector(".new-game-sheet").hidden, mode: window.woodrail.mode(), title: window.woodrail.title.shown, hills: window.woodrail.landscape.hills }));
  check("…Back returns to the game as it was (nothing new made)", !backIn.open && backIn.mode === "game" && !backIn.title && backIn.hills === "flat", JSON.stringify(backIn));
  // A phone on its side: the same screen, Back, every chip and Start on it without a scroll.
  await p.setViewportSize({ width: 844, height: 390 });
  await e2e.frames(p);
  await tap(p, ".hud button[title='Menu'], button[aria-label='Menu']");
  await tap(p, ".menu .menu-item", "New game");
  s = await sheet(p);
  const side = [s.back, s.start, s.seed, s.dice, ...s.all].filter((c) => c.t < 0 || c.b > 390 || c.l < 0 || c.r > 844 || c.h < 44);
  check("on its side (844×390): the screen fills it, Back, the seed, every row's chips and Start all on it without a scroll, 44 px or more, the warning kept", s.open && s.card.w === 844 && s.card.h === 390 && side.length === 0 && s.bodyScroll <= 1 && /This game is kept in Your games\.\nThe new one starts from scratch\./.test(s.warn) && s.warnLines >= 1 && s.warnLines <= 2, JSON.stringify({ card: s.card, side, scroll: s.bodyScroll, lines: s.warnLines }));
  await picture(p, `${OUT}/new-game-3b-in-play-sideways.png`);
  await tap(p, ".new-game-back");
  await p.setViewportSize({ width: 390, height: 844 });
  await e2e.frames(p);
  await tap(p, ".hud button[title='Menu'], button[aria-label='Menu']");
  await tap(p, ".menu .menu-item", "New game");
  await tap(p, ".new-game-step", "Mountainous");
  // (Some game years into the old one.)
  await p.evaluate(() => (window.woodrail.simSeconds = 50000));
  // (And Tunnels and Roads learned in it: the handle's `learn`, a shortcut for the research, which isn't what's checked.)
  await p.evaluate(() => (window.woodrail.learn("tunnels"), window.woodrail.learn("roads")));
  const learnedOld = await p.evaluate(() => ({ tunnels: window.woodrail.tunnels, roadsTab: !!document.querySelector('.tab[data-tab="roads"]') }));
  check("(the old game has Tunnels and its Roads tab)", learnedOld.tunnels && learnedOld.roadsTab, JSON.stringify(learnedOld));
  await tap(p, ".new-game-start");
  await p.waitForFunction(() => window.woodrail.landscape.hills === "mountains", null, { timeout: 120000 });
  const fresh = await p.evaluate(() => {
    const w = window.woodrail;
    return { tunnels: w.tunnels, roadsTab: !!document.querySelector('.tab[data-tab="roads"]'), learned: [...w.progress().learned].filter((t) => t === "tunnels" || t === "roads"), roads: w.progress().roads };
  });
  check("…none of the old game's research with it: no tunnels, no Roads tab", !fresh.tunnels && !fresh.roadsTab && fresh.learned.length === 0, JSON.stringify(fresh));
  const clock = await p.evaluate(() => window.woodrail.simSeconds);
  check("…its calendar starts afresh, not on the old game's date", clock < 5000, `${clock} s`);
  await settle(p);
  const high = await land(p);
  check("…Mountainous and Start: a new map, Mountainous, with far more hills than Flat's", high.hills === "mountains" && high.raised > flat.raised * 4 && high.middle > 0, JSON.stringify(high));
  await p.reload();
  await titleUp(p);
  await tap(p, ".title-card.mode-game .title-buttons .chip", "Continue");
  await inGame(p);
  const highBack = await land(p);
  check("…kept after a reload", highBack.hills === "mountains" && highBack.sum === high.sum, JSON.stringify(highBack));

  // ---- Sandbox's New map ----
  await p.goto(await e2e.url());
  await titleUp(p);
  check("Sandbox's New map is a tap", await tap(p, ".title-card.mode-sandbox .title-buttons .chip", "New map"));
  s = await sheet(p);
  check("…it asks too: New map, Make the map, on the last pick (Mountainous)", s.open && s.title === "New map" && s.start.text === "Make the map" && s.picked === "mountains", JSON.stringify({ title: s.title, start: s.start.text, picked: s.picked }));
  await tap(p, ".new-game-step", "Gentle");
  await tap(p, ".new-game-start");
  await inGame(p, "sandbox");
  const sand = await land(p);
  check("…a Sandbox map, Gentle", sand.hills === "gentle" && !sand.starter, JSON.stringify(sand));
  await ctx.close();
});

// ---- The seed and the water: typed, rolled, made, shown in ☰, kept; the screen on its side from the title ----
/** The map's rivers and lakes and its sea: river squares (all, and in the start region's plots), sea squares. */
const wet = (p) =>
  p.evaluate(() => {
    const l = window.woodrail.landscape;
    const g = l.grid;
    let river = 0;
    let start = 0;
    let sea = 0;
    let sum = 0;
    for (let i = 0; i < g.cellCount; i++) {
      const sf = g.surface[i];
      sum = (sum * 31 + sf + g.height[i] + i) % 1000000007;
      if (sf === 5) sea++;
      if (sf !== 1) continue;
      river++;
      const c = g.colOf(i);
      const r = g.rowOf(i);
      if (c >= -31 && c < 31 && r >= -23 && r < 23) start++;
    }
    return { seed: l.seed, water: l.water ?? "(none)", coast: !!l.coast, river, start, sea, sum };
  });
suite.add("seed-water", async () => {
  const { ctx, p } = await phone();
  await p.goto(await e2e.url());
  await titleUp(p);
  await tap(p, ".title-card.mode-game .title-buttons .chip", "New game");
  let s = await sheet(p);
  const first = s.seed.value;
  await tap(p, ".new-game-dice");
  s = await sheet(p);
  check("the dice: a new seed in the box", s.seed.value !== first && /^\d+$/.test(s.seed.value), `${first} → ${s.seed.value}`);
  // Typed, as a player would: the box emptied and the digits keyed.
  const typeSeed = async (text) => {
    await p.locator(".new-game-seed").fill("");
    await p.locator(".new-game-seed").pressSequentially(text, { delay: 20 });
  };
  await typeSeed("12x");
  s = await sheet(p);
  check("a seed that isn't one is marked, said so, and Start waits", s.seed.bad && s.startDisabled && /number/.test(s.seedNote), JSON.stringify({ seed: s.seed, note: s.seedNote }));
  await typeSeed("4242-mountains-water-lots");
  s = await sheet(p);
  check("a map code typed in picks its settings too: Mountainous, Lots of water", !s.seed.bad && !s.startDisabled && s.picked === "mountains" && s.pickedWater === "lots" && s.pickedCoast === "true", JSON.stringify({ picked: s.picked, water: s.pickedWater, coast: s.pickedCoast }));
  await typeSeed("4242");
  await tap(p, ".row-hills .new-game-step", "Gentle");
  await tap(p, ".row-water .new-game-step", "None");
  await tap(p, ".row-coast .new-game-step", "No sea");
  s = await sheet(p);
  check("…then 4242, Gentle, no water, no sea picked by taps", s.seed.value === "4242" && s.picked === "gentle" && s.pickedWater === "none" && s.pickedCoast === "false", JSON.stringify({ seed: s.seed.value, picked: s.picked, water: s.pickedWater, coast: s.pickedCoast }));
  await picture(p, `${OUT}/new-game-1b-all-rows.png`);
  await tap(p, ".new-game-start");
  await inGame(p);
  await settle(p);
  await skipCoach(p);
  const dry = await wet(p);
  check("Start: seed 4242, no rivers or lakes on the start, no sea", dry.seed === 4242 && dry.water === "none" && !dry.coast && dry.start === 0 && dry.sea === 0, JSON.stringify(dry));
  const goalsDry = await p.evaluate(() => { const g = window.woodrail.goals(); return { total: g.total, locked: g.lockedCount }; });
  await tap(p, ".hud button[title='Menu'], button[aria-label='Menu']");
  const codeItem = await p.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((b) => /Map seed/.test(b.textContent))?.textContent ?? "");
  check("☰ shows the map's seed as a code to share: 4242-gentle-water-none-nocoast", codeItem === "Map seed: 4242-gentle-water-none-nocoast", codeItem);
  await p.keyboard.press("Escape");
  // (Saved on the way out, pagehide, as a player's reload is.)
  await p.reload();
  await titleUp(p);
  await tap(p, ".title-card.mode-game .title-buttons .chip", "Continue");
  await inGame(p);
  const dryBack = await wet(p);
  check("…kept after a reload: the same seed, water and land", dryBack.seed === 4242 && dryBack.water === "none" && !dryBack.coast && dryBack.sum === dry.sum, JSON.stringify(dryBack));
  // The same seed and choices again, by the code typed in a new game: the same world.
  await skipCoach(p);
  await tap(p, ".hud button[title='Menu'], button[aria-label='Menu']");
  await tap(p, ".menu .menu-item", "New game");
  await typeSeed("4242-gentle-water-none-nocoast");
  await markLand(p);
  await tap(p, ".new-game-start");
  await madeNew(p);
  await settle(p);
  const again = await wet(p);
  check("the code typed into a new game makes the same world", again.seed === 4242 && again.sum === dry.sum, JSON.stringify(again));
  // The same seed with the sea, by its code: harbours and ships counted among the goals again.
  await tap(p, ".hud button[title='Menu'], button[aria-label='Menu']");
  await tap(p, ".menu .menu-item", "New game");
  await typeSeed("4242-gentle");
  await tap(p, ".new-game-start");
  await p.waitForFunction(() => !!window.woodrail.landscape.coast, null, { timeout: 120000 });
  await settle(p);
  const goalsSea = await p.evaluate(() => { const g = window.woodrail.goals(); return { total: g.total, locked: g.lockedCount }; });
  const withSea = await wet(p);
  // Float goods down the river (the barge's) is a sticker since 2026-11-28 (spec 2026-11-28-game-arc.md): the harbour and ship goals are what come back.
  check("…with the sea and Some water: rivers and the sea, and the harbour and ship goals counted again (2 more to come than with neither)", withSea.coast && withSea.river > 0 && goalsSea.locked === goalsDry.locked + 2, JSON.stringify({ withSea, goalsSea, goalsDry }));
  // The screen with all its rows on a phone on its side, from the title.
  await p.setViewportSize({ width: 844, height: 390 });
  await p.goto(await e2e.url());
  await titleUp(p);
  await tap(p, ".title-card.mode-game .title-buttons .chip", "New game");
  s = await sheet(p);
  const side = [s.back, s.start, s.seed, s.dice, ...s.all].filter((c) => c.t < 0 || c.b > 390 || c.l < 0 || c.r > 844 || c.h < 44);
  check("on its side from the title (844×390): every row and Start on it without a scroll", s.open && side.length === 0 && s.bodyScroll <= 1, JSON.stringify({ side, scroll: s.bodyScroll }));
  await picture(p, `${OUT}/new-game-1c-sideways.png`);
  // Every chip's name fits it, on phones on their side and upright and on a desktop: each row's steps in a line on
  // its side (upright, the four hills two by two), none spilling out of its chip, none under 44 px.
  for (const [w, h] of [[844, 390], [740, 360], [667, 375], [932, 430], [390, 844], [360, 740], [1280, 800]]) {
    await p.setViewportSize({ width: w, height: h });
    await e2e.frames(p);
    await p.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
    s = await sheet(p);
    const lines = (cs) => new Set(cs.map((c) => c.t)).size;
    const spilt = s.all.filter((c) => c.spill > 0 || c.w < 44 || c.h < 44 || c.l < 0 || c.r > w);
    const want = w <= 440 ? [2, 1, 1] : [1, 1, 1];
    const got = [lines(s.chips), lines(s.water), lines(s.coast)];
    check(`at ${w}×${h}: every chip's name fits it (Mountainous too), each row's steps ${want.join("/")} line(s)`, spilt.length === 0 && got.join() === want.join() && s.scrollW <= w, JSON.stringify({ spilt: spilt.map((c) => [c.label, c.spill, c.w]), got, scrollW: s.scrollW }));
  }
  await ctx.close();
});

// ---- Game to Sandbox and back, by the title: a railway opened isn't changed by the other mode's rules ----
/** The railway in play: the depots at kit pieces, and Game mode's coins and squares dug. */
const railway = (p) =>
  p.evaluate(() => {
    const w = window.woodrail;
    const depots = w.economy.allDepots().map((d) => `${d.role}:${w.layout.getPiece(d.pieceId)?.type ?? "gone"}`);
    return { depots: depots.length, kits: depots.filter((d) => d.includes(":kit-")), coins: Math.floor(w.progress().coins), dug: w.progress().dug };
  });
/** The last layout edit of each mode's railway, as cloud saves note it (null: a build with no cloud, `VITE_CLOUD_URL`). */
const layoutEdits = (p) =>
  p.evaluate(() => {
    const m = JSON.parse(localStorage.getItem("woodrail.cloud.v1") ?? "null")?.modes;
    return m ? { game: m.game.layoutAt, sandbox: m.sandbox.layoutAt } : null;
  });
const toTitle = async (p) => {
  await tap(p, ".hud button[title='Menu'], button[aria-label='Menu']");
  await tap(p, ".menu .menu-item", "Title");
  await titleUp(p);
};
suite.add("modes", async () => {
  const { ctx, p } = await phone();
  await p.goto(await e2e.url());
  await titleUp(p);
  await tap(p, ".title-card.mode-game .title-buttons .chip", "New game");
  await tap(p, ".new-game-start");
  await inGame(p);
  await skipCoach(p);
  // (A shortcut in setup: the pieces put straight on the layout, not bought. A gantry crane is a yard machine in Game
  // mode and a depot that's never empty in Sandbox.)
  await p.evaluate(() => {
    const w = window.woodrail;
    const at = w.landscape.towns[0].centre;
    w.layout.addPiece("kit-gantry-crane", { x: at.x + 1500, z: at.z + 1500, heading: 0 });
    w.progress().coins = 1000;
  });
  const game = await railway(p);
  await toTitle(p);
  await tap(p, ".title-card.mode-sandbox .title-buttons .chip", "New map");
  await tap(p, ".new-game-start");
  await inGame(p, "sandbox");
  // (Track two levels under a town, dug for coins in Game mode; a halt, a town's stop there and only track here.)
  await p.evaluate(() => {
    const w = window.woodrail;
    const at = w.landscape.towns[0].centre;
    w.layout.addPiece("straight-216", { x: at.x - 108, z: at.z, heading: 0 }, -96);
    w.layout.addPiece("kit-country-halt", { x: at.x + 1500, z: at.z + 1500, heading: 0 });
  });
  const sandbox = await railway(p);
  await toTitle(p);
  const edits = await layoutEdits(p);
  await tap(p, ".title-card.mode-game .title-buttons .chip", "Continue");
  await inGame(p);
  const game2 = await railway(p);
  check("Game after Sandbox: its gantry crane is still a yard machine, not a depot that's never empty; the coins as they were", JSON.stringify(game2) === JSON.stringify(game), JSON.stringify({ game, game2 }));
  await toTitle(p);
  await tap(p, ".title-card.mode-sandbox .title-buttons .chip", "Continue");
  await inGame(p, "sandbox");
  const sandbox2 = await railway(p);
  check("Sandbox after Game: its halt is still only track", JSON.stringify([sandbox2.depots, sandbox2.kits]) === JSON.stringify([sandbox.depots, sandbox.kits]), JSON.stringify({ sandbox, sandbox2 }));
  check("…and its track under a town cost Game mode's railway nothing", sandbox2.coins === game.coins && sandbox2.dug === game.dug, JSON.stringify({ game, sandbox2 }));
  if (edits) check("…neither railway noted as edited by being opened", JSON.stringify(await layoutEdits(p)) === JSON.stringify(edits), JSON.stringify({ edits, now: await layoutEdits(p) }));
  await toTitle(p);
  await tap(p, ".title-card.mode-game .title-buttons .chip", "Continue");
  await inGame(p);
  await p.reload();
  await titleUp(p);
  await tap(p, ".title-card.mode-game .title-buttons .chip", "Continue");
  await inGame(p);
  const kept = await railway(p);
  check("…and the same after a reload", JSON.stringify(kept) === JSON.stringify(game), JSON.stringify({ game, kept }));
  await ctx.close();
});

// ---- One seed at each water step, a picture each (the first game's starter map, Gentle hills) ----
suite.add("water-steps", async () => {
  const seen = {};
  for (const [water, label] of [["none", "None"], ["some", "Some"], ["lots", "Lots"]]) {
    const { ctx, p } = await phone();
    await p.goto(await e2e.url());
    await titleUp(p);
    await tap(p, ".title-card.mode-game .title-buttons .chip", "New game");
    await tap(p, ".row-water .new-game-step", label);
    await tap(p, ".new-game-start");
    await inGame(p);
    await settle(p);
    await skipCoach(p);
    await settle(p);
    seen[water] = await wet(p);
    await picture(p, `${OUT}/new-game-8-water-${water}.png`);
    await ctx.close();
  }
  const r = seen;
  check("one seed at each water step: rivers fewest to most, None with none on the start", new Set(Object.values(r).map((x) => x.seed)).size === 1 && r.none.start === 0 && r.none.river < r.some.river && r.some.river < r.lots.river, JSON.stringify(r));
});

// ---- The first game's starting area at each step: one seed (the starter map's), a picture each ----
suite.add("hill-steps", async () => {
  const seen = {};
  for (const [hills, label, file] of [["hilly", "Hilly", "4-start-hilly-as-before"], ["gentle", "Gentle", "5-start-gentle-default"], ["flat", "Flat", "6-start-flat"], ["mountains", "Mountainous", "7-start-mountainous"]]) {
    const { ctx, p } = await phone();
    await p.goto(await e2e.url());
    await titleUp(p);
    await tap(p, ".title-card.mode-game .title-buttons .chip", "New game");
    await tap(p, ".new-game-step", label);
    await tap(p, ".new-game-start");
    await inGame(p);
    await settle(p);
    await skipCoach(p);
    await settle(p);
    seen[hills] = await land(p);
    await picture(p, `${OUT}/new-game-${file}.png`);
    check(`the first game on ${label}: the starter map, saved as ${label}`, seen[hills].starter && (seen[hills].hills === hills || (hills === "hilly" && seen[hills].hills === "(none)")), JSON.stringify(seen[hills]));
    await ctx.close();
  }
  const r = seen;
  check("…the same seed every time", new Set(Object.values(r).map((x) => x.seed)).size === 1, JSON.stringify(Object.values(r).map((x) => x.seed)));
  check("…hills fewest to most: Flat < Gentle < Hilly < Mountainous", r.flat.raised < r.gentle.raised && r.gentle.raised < r.hilly.raised && r.hilly.raised < r.mountains.raised, JSON.stringify({ flat: r.flat.raised, gentle: r.gentle.raised, hilly: r.hilly.raised, mountains: r.mountains.raised }));
  check("…Gentle (the new default) has well under two thirds of Hilly's hills, and few about the start's middle", r.gentle.raised < r.hilly.raised * 0.66 && r.gentle.middle < r.hilly.middle / 4, JSON.stringify({ gentle: r.gentle, hilly: r.hilly }));
});

await e2e.finish();
