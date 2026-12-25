// End-to-end Landscaping and buying land in Game mode (`npm run e2e:landscaping [-- <out dir>]`), on a phone at 390×844
// with touch. Landscaping is two tools on the Track tab's Landscaping shelf, Raise and Lower. Before it's learned they're
// Locked: a tap says what unlocks them, and Show in Research opens the board; the Add land card is only for adding land.
// Learned: Lower, a tap on a hill square shows "Level 1 → flat" and "Lower it · 200🪙"; Lower it pays, the square is a
// step lower (and saved so), and a straight that the hill refused ("The hill is a level up here") goes down flat there.
// Raise, a tap on a flat square shows "Flat → level 1" and "Raise it · 200🪙"; a second tap on it pays and raises it.
// Then a plot is bought by taps (its badge, Add this land): its price paid and the plot the land's.
//
// Setup shortcuts (named, not what's under test): Landscaping learned through the game's own `learned` (the study
// skipped); coins given as towns would pay them. The straight is put down by the editor after the placement check the
// tray's drop makes (`interaction.placement`). The Track tab is opened on its Landscaping shelf as Show me opens a shelf
// (`hud.openTray`), and the tile scrolled into view; the tile itself is tapped.
//
// Starts its own dev server (on 5395, or the next free port). Chromium: $CHROMIUM_PATH, else /opt/pw-browsers/chromium
// if present, else Playwright's own.
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/landscaping";
mkdirSync(OUT, { recursive: true });
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5395, strictPort: false }, logLevel: "error" });
await server.listen();
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});
await p.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
let failures = 0;
const check = (what, ok, detail = "") => {
  if (!ok) failures++;
  console.log(ok ? "PASS" : "FAIL", what, detail);
};
const shot = (n) => p.screenshot({ path: `${OUT}/${n}.png`, timeout: 120000 }).catch((e) => console.log(`(no picture ${n}: ${e.message.split("\n")[0]})`));
const settle = () => p.evaluate(() => Promise.race([window.woodrail.settled(3), new Promise((r) => setTimeout(r, 20000))]));
const glided = () => p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 120000, polling: 250 }).catch(() => console.log("  (the camera was still gliding after 120 s)"));
/** Tap the middle of the first visible button with this title (or whose text starts with `text`). */
const tapButton = async ({ title, text }) => {
  const box = await p.evaluate(
    ({ title, text }) => {
      const el = [...document.querySelectorAll("button")].find((e) => (title ? e.title === title || e.getAttribute("aria-label") === title : e.textContent.trim().startsWith(text)) && e.getBoundingClientRect().width > 0 && !e.hidden);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    },
    { title, text },
  );
  if (!box) return false;
  await p.touchscreen.tap(box.x, box.y);
  await p.waitForTimeout(400);
  return true;
};
const card = () => p.evaluate(() => {
  const c = document.querySelector(".land-card");
  if (!c || c.hidden) return null;
  const buttons = [...c.querySelectorAll("button")].filter((x) => !x.hidden).map((x) => x.textContent.trim());
  const enabled = [...c.querySelectorAll("button")].filter((x) => !x.hidden && !x.disabled).map((x) => x.textContent.trim());
  return { title: c.querySelector(".land-title")?.textContent.trim() ?? null, text: c.querySelector(".land-body")?.textContent ?? "", buttons, enabled };
});
/** The Track tab's Landscaping shelf open, and a tap on its Raise or Lower tile. */
const tapTool = async (tool) => {
  await p.evaluate(() => window.woodrail.hud.openTray("track", "Landscaping"));
  await p.waitForTimeout(500);
  const box = await p.evaluate((tool) => {
    const b = document.querySelector(`.tray-tool[data-tool="${tool}"]`);
    if (!b) return null;
    b.scrollIntoView({ inline: "center", block: "nearest" });
    const r = b.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, locked: b.classList.contains("locked"), label: b.textContent.trim() };
  }, tool);
  if (!box) return null;
  await p.waitForTimeout(300);
  await p.touchscreen.tap(box.x, box.y);
  await p.waitForTimeout(500);
  return box;
};
const lockNote = () => p.evaluate(() => {
  const n = document.querySelector(".lock-note");
  return n && !n.hidden ? n.textContent : null;
});
/** The screen point of square `i`'s top, glided to above the card. */
const squarePoint = async (i) => {
  const c = await p.evaluate((i) => {
    const g = window.woodrail.world.landscape.grid;
    return { x: g.centreX(g.colOf(i)), z: g.centreZ(g.rowOf(i)), y: g.height[i] * 48 };
  }, i);
  // (In the room above the card, as every glide to something on the map is: the middle of the screen is behind it.)
  await p.evaluate(({ x, y, z }) => window.woodrail.director.glideTo(new window.woodrail.camera.position.constructor(x, y, z), 700, { duration: 0.1, inRoom: true }), c);
  await glided();
  await settle();
  return p.evaluate(({ x, y, z }) => {
    const w = window.woodrail;
    const v = new w.camera.position.constructor(x, y, z).project(w.camera);
    const r = w.canvas.getBoundingClientRect();
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
  }, c);
};

const openAddLand = async () => {
  // (A toast over the top bar takes the first tap: try again till the card is open.)
  for (let k = 0; k < 4 && !(await card()); k++) {
    if (!(await tapButton({ title: "Choose land to add to the map" }))) {
      await tapButton({ title: "Menu" });
      await tapButton({ title: "Choose land to add to the map" });
    }
    await p.waitForTimeout(800);
  }
  await glided();
  await settle();
};

await p.goto(PAGE);
await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.classList.contains("primary")).click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 180000 });
await settle();
await p.keyboard.press("Escape");

// 1. Not learned: the Add land card is for adding land only; Raise and Lower are Locked on the Track tab, and a tap says
// what unlocks them, with Show in Research.
await openAddLand();
const before = await card();
check("the Add land card: adding land only (no Lower hills)", before?.title === "Add land" && !before.buttons.some((x) => /Lower|Raise/.test(x)), JSON.stringify(before));
await tapButton({ text: "Done" });
const unlock = await p.evaluate(async () => {
  const { unlockHow } = await import("/src/game/research-text.ts");
  return unlockHow(window.woodrail.progress(), "landscaping").text;
});
const lowerTile = await tapTool("lower");
const raiseLocked = await p.evaluate(() => document.querySelector('.tray-tool[data-tool="raise"]')?.classList.contains("locked") ?? null);
check("not learned: Raise and Lower on the Track tab's Landscaping shelf, both Locked", lowerTile?.locked === true && raiseLocked === true, JSON.stringify({ lowerTile, raiseLocked }));
const note = await lockNote();
check("…a tap on Lower: what unlocks it, and Show in Research", !!note && note.includes(unlock) && /Landscaping/.test(unlock) && note.includes("Show in Research"), JSON.stringify({ note, unlock }));
const notChosen = await p.evaluate(() => !document.querySelector(".tray-tool.active") && document.querySelector(".land-card").hidden);
check("…and the tool isn't taken up (no card, no cursor)", notChosen);
await shot("0a-locked");
// (The note goes after 9 s on its own: a slow runner's picture above can outlast it (CI). Then it's opened again as a
// player would, with a tap on the locked tile, before its Show in Research is tapped.)
if ((await lockNote()) === null) {
  console.log("  (the note had gone by itself during the picture: Lower tapped again)");
  await tapTool("lower");
}
const tappedShow = await tapButton({ text: "📘 Show in Research" });
if (!tappedShow) console.log("  (no Show in Research button on screen to tap)");
const board = await p
  .waitForFunction(() => {
    const b = document.querySelector(".board-panel");
    return !!b && !b.hidden && b.getBoundingClientRect().width > 0;
  }, null, { timeout: 20000, polling: 200 })
  .then(() => true)
  .catch(() => false);
check("…Show in Research opens the research board", board, JSON.stringify({ tapped: tappedShow }));
await p.keyboard.press("Escape");
await p.waitForTimeout(500);
await p.evaluate(() => document.querySelector(".board-panel:not([hidden]) button.close")?.click());
await p.waitForTimeout(300);

// 2. A hill square that a straight can't go flat over now, and could once it's a step lower.
const target = await p.evaluate(async () => {
  const { LandEditor } = await import("/src/landscape/edit.ts");
  const w = window.woodrail;
  const land = w.world.landscape;
  const g = land.grid;
  const editor = new LandEditor(land, w.world.layout);
  for (let i = 0; i < g.height.length; i++) {
    if (g.height[i] !== 1 || editor.check(i, -1) !== null) continue;
    for (const heading of [0, Math.PI / 2]) {
      // A straight centred on the square.
      const pose = { x: g.centreX(g.colOf(i)) - 108 * Math.cos(heading), z: g.centreZ(g.rowOf(i)) - 108 * Math.sin(heading), heading };
      const now = w.interaction.placement("straight-216", false, pose, 0, -1).reason;
      if (now !== "hill") continue;
      g.height[i] = 0;
      const flat = w.interaction.placement("straight-216", false, pose, 0, -1).reason;
      g.height[i] = 1;
      if (!flat) return { i, pose, x: g.centreX(g.colOf(i)), z: g.centreZ(g.rowOf(i)) };
    }
  }
  return null;
});
check("found a hill square a straight is refused on, that would be flat a step lower", !!target, JSON.stringify(target));

if (target) {
  // 3. Learned, and coins: Lower taken up from the tray.
  await p.evaluate(() => {
    const w = window.woodrail;
    w.learn("landscaping");
    w.progress().coins = 1000;
    w.hud.setCoins(1000);
  });
  await p.waitForTimeout(1500);
  await shot("0-learned");
  const lowerOn = await tapTool("lower");
  const lowering = await card();
  check("learned: Lower is no longer Locked, and a tap takes it up: its card, a step's price from each level", lowerOn && !lowerOn.locked && lowering?.title?.includes("Lower hills") && lowering.text.includes("Level 1 → flat") && lowering.text.includes("Tap a hill square on your land"), JSON.stringify({ lowerOn, lowering }));
  await shot("0b-lower");

  // The camera to the square, then a tap on its top.
  const at = await squarePoint(target.i);
  await p.touchscreen.tap(at.x, at.y);
  // (The card answers on the game's handling of the tap, a frame or more later: waited for, not a fixed 600 ms, which a
  // loaded machine, at seconds a frame, overran in the full e2e:affected run.)
  await p.waitForFunction(() => !!document.querySelector(".land-card .land-square"), null, { timeout: 30000, polling: 100 }).catch(() => {});
  const asked = await card();
  check("a tap on the hill: \"Level 1 → flat\", one step for 200, \"Lower it · 200🪙\", and the coins you have", asked?.text.includes("Level 1 → flat") && asked.text.includes("One step: 200🪙") && asked.text.includes("You have 1000🪙") && asked.enabled.includes("Lower it · 200🪙"), JSON.stringify(asked));
  const noCard = await p.evaluate(() => [...document.querySelectorAll(".card")].filter((c) => !c.hidden && !c.classList.contains("land-card")).map((c) => c.className));
  check("…and no other card opened by the tap (a piece or signal on the square)", noCard.length === 0, JSON.stringify(noCard));
  await shot("1-asked");

  // 4. "Lower it": paid, a step lower, saved so.
  await tapButton({ text: "Lower it" });
  await settle();
  const after = await p.evaluate(async ({ i, pose }) => {
    const { serializeWorld, deserializeWorld } = await import("/src/persist/save.ts");
    const w = window.woodrail;
    const back = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w.world))));
    return {
      coins: w.progress().coins,
      height: w.world.landscape.grid.height[i],
      saved: back.ok ? back.value.landscape.grid.height[i] : "not ok",
      reason: w.interaction.placement("straight-216", false, pose, 0, -1).reason ?? null,
    };
  }, target);
  const done = await card();
  check("\"Lower it\": 200 coins paid, the square a step lower, and saved so", after.coins === 800 && after.height === 0 && after.saved === 0, JSON.stringify(after));
  check("…the card says so, and no Lower it (it's flat)", (done?.text ?? "").includes("Lowered: it's flat now") && !done.buttons.some((x) => x.startsWith("Lower it")), JSON.stringify(done));
  await shot("2-lowered");

  // 5. Track now goes down flat there.
  check("a straight that the hill refused now fits flat", after.reason === null, JSON.stringify(after));
  const laid = await p.evaluate(({ pose }) => {
    const w = window.woodrail;
    if (w.interaction.placement("straight-216", false, pose, 0, -1).reason) return null;
    const id = w.editor().place("straight-216", pose, 0, false);
    w.invalidate();
    return id === undefined || id === null ? null : { id, y: w.world.layout.getPiece(id).y ?? 0 };
  }, target);
  check("…and goes down, on the ground", !!laid && laid.y === 0, JSON.stringify(laid));
  await tapButton({ text: "Done" });
  await settle();
  check("Done puts Lower away (its card gone)", await p.evaluate(() => !document.querySelector(".tray-tool.active") && document.querySelector(".land-card").hidden));
  await shot("3-track-on-it");

  // 6. Raise: a flat square near the hill, chosen by a tap, raised by a second tap on it (as the card's Raise it).
  const flat = await p.evaluate(async () => {
    const { LandEditor } = await import("/src/landscape/edit.ts");
    const w = window.woodrail;
    const g = w.world.landscape.grid;
    const editor = new LandEditor(w.world.landscape, w.world.layout);
    for (let i = 0; i < g.height.length; i++) if (g.height[i] === 0 && editor.check(i, 1) === null) return i;
    return -1;
  });
  check("found a flat square that can be raised", flat !== -1, String(flat));
  if (flat !== -1) {
    const raiseOn = await tapTool("raise");
    const raising = await card();
    check("Raise: its card, a step's price to each level", raiseOn && raising?.title?.includes("Raise land") && raising.text.includes("Flat → level 1"), JSON.stringify(raising));
    const up = await squarePoint(flat);
    await p.touchscreen.tap(up.x, up.y);
    await p.waitForFunction(() => !!document.querySelector(".land-card .land-square"), null, { timeout: 30000, polling: 100 }).catch(() => {});
    const askedUp = await card();
    check("a tap on a flat square: \"Flat → level 1\", \"Raise it · 200🪙\"", askedUp?.text.includes("Flat → level 1") && askedUp.enabled.includes("Raise it · 200🪙"), JSON.stringify(askedUp));
    await shot("3b-raise-asked");
    const coins0 = await p.evaluate(() => window.woodrail.progress().coins);
    await p.touchscreen.tap(up.x, up.y);
    await p.waitForFunction((c0) => window.woodrail.progress().coins < c0, coins0, { timeout: 30000, polling: 100 }).catch(() => {});
    await settle();
    const raised = await p.evaluate(async (i) => {
      const { serializeWorld, deserializeWorld } = await import("/src/persist/save.ts");
      const w = window.woodrail;
      const back = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w.world))));
      return { coins: w.progress().coins, height: w.world.landscape.grid.height[i], saved: back.ok ? back.value.landscape.grid.height[i] : "not ok" };
    }, flat);
    check("a second tap on it: 200 coins paid, the square a level up, and saved so", raised.coins === coins0 - 200 && raised.height === 1 && raised.saved === 1, JSON.stringify({ coins0, raised }));
    const upCard = await card();
    check("…the card says so, and why not another step there (its neighbours flat: too steep)", (upCard?.text ?? "").includes("Raised a step, for 200 coins. Too steep") && !upCard.buttons.some((x) => x.startsWith("Raise it")), JSON.stringify(upCard));
    await shot("3c-raised");

    // 7. Coins short: another flat square chosen, its price against the coins, the button greyed; a second tap pays
    // nothing.
    await p.evaluate(() => {
      const w = window.woodrail;
      w.progress().coins = 50;
      w.hud.setCoins(50);
    });
    const other = await p.evaluate(async (flat) => {
      const { LandEditor } = await import("/src/landscape/edit.ts");
      const w = window.woodrail;
      const g = w.world.landscape.grid;
      const editor = new LandEditor(w.world.landscape, w.world.layout);
      for (let i = 0; i < g.height.length; i++) if (i !== flat && g.height[i] === 0 && editor.check(i, 1) === null) return i;
      return -1;
    }, flat);
    const there = await squarePoint(other);
    await p.touchscreen.tap(there.x, there.y);
    await p.waitForFunction(() => !!document.querySelector(".land-card .land-square"), null, { timeout: 30000, polling: 100 }).catch(() => {});
    const short = await card();
    check("coins short: chosen, Raise it greyed, the coins short stamped (\"150 more\")", short?.buttons.includes("Raise it · 200🪙") && !short.enabled.includes("Raise it · 200🪙") && short.text.includes("You have 50🪙: 150 more"), JSON.stringify(short));
    await shot("3d-short");
    await p.touchscreen.tap(there.x, there.y);
    await p.waitForTimeout(800);
    const still = await p.evaluate((i) => ({ coins: window.woodrail.progress().coins, height: window.woodrail.world.landscape.grid.height[i] }), other);
    check("…a second tap pays nothing and raises nothing", still.coins === 50 && still.height === 0, JSON.stringify(still));
    await tapButton({ text: "Done" });
  }
}

// 8. A plot bought by taps: Add land, a plot's + badge, Add this land. Its price paid, the plot the land's.
await p.evaluate(() => {
  const w = window.woodrail;
  w.progress().coins = 2000;
  w.hud.setCoins(2000);
});
await openAddLand();
const badge = await p.evaluate(async () => {
  const { plotsForSale } = await import("/src/game/world.ts");
  const { PLOT_WIDTH, PLOT_DEPTH } = await import("/src/landscape/grid.ts");
  const w = window.woodrail;
  const r = w.canvas.getBoundingClientRect();
  const card = document.querySelector(".land-card").getBoundingClientRect();
  const top = Math.max(...[...document.querySelectorAll(".hud .goals, .hud .actions, .hud .brand")].map((e) => e.getBoundingClientRect().bottom), 0);
  const V = w.camera.position.constructor;
  for (const q of plotsForSale(w.world.landscape)) {
    const v = new V((q.px + 0.5) * PLOT_WIDTH, 320, (q.pz + 0.5) * PLOT_DEPTH).project(w.camera);
    const x = r.left + ((v.x + 1) / 2) * r.width;
    const y = r.top + ((1 - v.y) / 2) * r.height;
    if (v.z < 1 && x > 24 && x < r.width - 24 && y > top + 12 && y < card.top - 12) return { x, y, px: q.px, pz: q.pz };
  }
  return null;
});
check("Add land opened: a plot's + badge in view above the card, clear of the top bar", !!badge, JSON.stringify(badge));
if (badge) {
  await p.touchscreen.tap(badge.x, badge.y);
  await p.waitForFunction(() => !!document.querySelector(".land-card .land-facts"), null, { timeout: 30000, polling: 100 }).catch(() => {});
  const plot = await card();
  const price = await p.evaluate(async () => {
    const { plotPrice } = await import("/src/game/towns.ts");
    return plotPrice(window.woodrail.world.landscape.grid.plots.length);
  });
  check("a tap on the badge: what's on the plot, its price stamped against the coins, Add this land", !!plot?.text && plot.text.includes(`${price}🪙`) && plot.text.includes("You have 2000🪙") && plot.enabled.includes(`Add this land · ${price}🪙`), JSON.stringify({ plot, price }));
  await glided();
  await settle();
  // The whole plot framed above the card: its four corners on the ground and its badge in the map's room (the game's
  // own: below the top bar, clear of the card), drawn big enough to see what's on it (at least half the room's width or
  // height).
  const framed = await p.evaluate(async ({ px, pz }) => {
    const { PLOT_WIDTH, PLOT_DEPTH } = await import("/src/landscape/grid.ts");
    const w = window.woodrail;
    const r = w.canvas.getBoundingClientRect();
    const room = w.director.roomOf();
    const card = document.querySelector(".land-card").getBoundingClientRect();
    const V = w.camera.position.constructor;
    const x0 = px * PLOT_WIDTH;
    const z0 = pz * PLOT_DEPTH;
    const pts = [
      [x0, 0, z0],
      [x0 + PLOT_WIDTH, 0, z0],
      [x0, 0, z0 + PLOT_DEPTH],
      [x0 + PLOT_WIDTH, 0, z0 + PLOT_DEPTH],
      [x0 + PLOT_WIDTH / 2, 320, z0 + PLOT_DEPTH / 2],
    ].map(([x, y, z]) => {
      const v = new V(x, y, z).project(w.camera);
      return { x: Math.round(((v.x + 1) / 2) * r.width), y: Math.round(((1 - v.y) / 2) * r.height), front: v.z < 1 };
    });
    const inside = !!room && pts.every((q) => q.front && q.x >= room.left && q.x <= room.right && q.y >= room.top && q.y <= Math.min(room.bottom, card.top - r.top));
    const xs = pts.map((q) => q.x);
    const ys = pts.map((q) => q.y);
    const big = !!room && ((Math.max(...xs) - Math.min(...xs)) / (room.right - room.left) >= 0.5 || (Math.max(...ys) - Math.min(...ys)) / (room.bottom - room.top) >= 0.5);
    return { inside, big, room, cardTop: Math.round(card.top - r.top), pts };
  }, badge);
  check("…the camera frames the whole plot above the card: its corners and badge in the map's room, clear of the top bar and the card", framed.inside, JSON.stringify(framed));
  check("…near enough to see what's on it: the plot spans at least half the room", framed.big, JSON.stringify(framed));
  await shot("4-plot");
  const which = await p.evaluate(() => {
    const w = window.woodrail;
    return { coins: w.progress().coins, plots: w.world.landscape.grid.plots.length };
  });
  await tapButton({ text: "Add this land" });
  await p.waitForTimeout(1500);
  const bought = await p.evaluate(({ px, pz }) => {
    const w = window.woodrail;
    return { coins: w.progress().coins, plots: w.world.landscape.grid.plots.length, owned: w.world.landscape.grid.hasPlot(px, pz) };
  }, badge);
  // (The first plot bought ticks "Buy some land", whose reward is paid too.)
  const { BUY_LAND_COINS } = await p.evaluate(async () => ({ BUY_LAND_COINS: (await import("/src/game/goals.ts")).BUY_LAND_COINS }));
  check("Add this land: the plot is the land's, its price paid", bought.owned && bought.plots === which.plots + 1 && (bought.coins === which.coins - price || bought.coins === which.coins - price + BUY_LAND_COINS), JSON.stringify({ which, bought, price }));
  await shot("5-bought");
}

check("no page errors", errors.length === 0, errors.slice(0, 5).join(" | "));
await b.close();
await server.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
