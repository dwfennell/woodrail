// The Add land card and the Landscaping tools in Game mode, on a phone (390×844, touch) and a desktop (1440×900):
// `node tools/shots/add-land.mjs <out dir> [<map file>]`. With a map file (a "woodrail-map:" text, as ☰ Copy map gives),
// it's loaded by `#load=` and Landscaping is learned (setup); without one, a fresh Game map (not learned). Shots: the
// card open, a plot for sale chosen; then the Track tab's Lower (locked: its note; learned: a hill square chosen) and
// Raise (a square chosen).
//
// Waits for the land around to be drawn before the shots. Setup shortcuts (not what's shown): Landscaping learned through the game's own `learned`, coins given as towns would
// pay them. Starts its own dev server. SHOT_VIEW=phone|desktop for one view; SHOT_DEBUG=1 prints the camera and where
// each plot for sale's badge falls on screen.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/add-land";
const MAP = process.argv[3] ? readFileSync(process.argv[3], "utf8").trim() : null;
const ONLY = process.env.SHOT_VIEW; // "phone" or "desktop"
mkdirSync(OUT, { recursive: true });
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5396, strictPort: false }, logLevel: "error" });
await server.listen();
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });

const VIEWS = [
  { name: "phone", viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
  { name: "desktop", viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
].filter((v) => !ONLY || v.name === ONLY);

for (const view of VIEWS) {
  const { name, ...opts } = view;
  const p = await b.newPage(opts);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
  const tap = async (x, y) => (opts.hasTouch ? p.touchscreen.tap(x, y) : p.mouse.click(x, y));
  const shot = (n) => p.screenshot({ path: `${OUT}/${name}-${n}.png`, timeout: 120000 }).catch((e) => console.log(`(no picture ${n}: ${e.message.split("\n")[0]})`));
  const settle = () => p.evaluate(() => Promise.race([window.woodrail.settled(3), new Promise((r) => setTimeout(r, 20000))]));
  const glided = () => p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 120000, polling: 250 }).catch(() => {});
  const tapButton = async (match) => {
    const box = await p.evaluate((match) => {
      const el = [...document.querySelectorAll("button")].find((e) => (e.title === match || e.textContent.trim().includes(match)) && e.getBoundingClientRect().width > 0 && !e.hidden && !e.closest("[hidden]"));
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, match);
    if (!box) return false;
    await tap(box.x, box.y);
    await p.waitForTimeout(500);
    return true;
  };
  const cardOpen = () => p.evaluate(() => !document.querySelector(".land-card")?.hidden);

  await p.goto(MAP ? `${PAGE}#load=${encodeURIComponent(MAP)}` : PAGE);
  if (!MAP) {
    await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
    await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.classList.contains("primary")).click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
  }
  await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 240000 });
  await settle();
  await settle();
  await p.keyboard.press("Escape");
  if (MAP) {
    await p.evaluate(() => {
      const w = window.woodrail;
      if (!w.progress().learned.has("landscaping")) w.learn("landscaping");
      if (w.progress().coins < 1500) (w.progress().coins = 1500), w.hud.setCoins(1500);
    });
    await p.waitForTimeout(2500);
  }
  // The land around (the plots for sale) is made and drawn a slice at a time, about 75 s on SwiftShader, and is made
  // again when a world is set (a #load= map can be set more than once): waited for before each shot of a plot, so a
  // chosen plot shows what's on it rather than the bare backdrop.
  const aroundDrawn = () =>
    p
      .waitForFunction(
        async () => {
          const { plotsAround } = await import("/src/game/world.ts");
          const w = window.woodrail;
          const v = w.game?.landscapeView ?? w.landscapeView;
          // (Each plot made ready, then all of it swapped in together: `aroundPreparing` false.)
          return !w.aroundPreparing && plotsAround(w.world.landscape).every((a) => v.aroundReady(a.px, a.pz));
        },
        null,
        { timeout: 240000, polling: 2000 },
      )
      .catch(() => console.log(`${name}: the land around wasn't all drawn after 240 s`));
  await aroundDrawn();
  await settle();
  // Open Add land (a toast over the top bar can take the first tap).
  for (let k = 0; k < 4 && !(await cardOpen()); k++) {
    if (!(await tapButton("Choose land to add to the map")) && !(await tapButton("Add land"))) {
      await tapButton("Menu");
      await tapButton("Choose land to add to the map");
    }
    await p.waitForTimeout(800);
  }
  await glided();
  await aroundDrawn();
  await settle();
  await shot("1-open");
  if (process.env.SHOT_DEBUG)
    console.log(
      await p.evaluate(async () => {
        const { plotsForSale } = await import("/src/game/world.ts");
        const { PLOT_WIDTH, PLOT_DEPTH } = await import("/src/landscape/grid.ts");
        const w = window.woodrail;
        const V = w.camera.position.constructor;
        const r = w.canvas.getBoundingClientRect();
        const t = w.controls.target;
        const plots = plotsForSale(w.world.landscape).map((q) => {
          const v = new V((q.px + 0.5) * PLOT_WIDTH, 320, (q.pz + 0.5) * PLOT_DEPTH).project(w.camera);
          return [q.px, q.pz, Math.round(((v.x + 1) / 2) * r.width), Math.round(((1 - v.y) / 2) * r.height), v.z < 1];
        });
        return JSON.stringify({ dist: Math.round(w.camera.position.distanceTo(t)), max: w.controls.maxDistance, target: [Math.round(t.x), Math.round(t.z)], extent: w.world.landscape.grid.extent(), plots });
      }),
    );

  // A plot for sale: tap its badge.
  const badge = await p.evaluate(async () => {
    const { plotsForSale } = await import("/src/game/world.ts");
    const { PLOT_WIDTH, PLOT_DEPTH } = await import("/src/landscape/grid.ts");
    const w = window.woodrail;
    const r = w.canvas.getBoundingClientRect();
    const card = document.querySelector(".land-card").getBoundingClientRect();
    const top = document.querySelector(".topbar, .top-bar")?.getBoundingClientRect().bottom ?? 80;
    const V = w.camera.position.constructor;
    let best = null;
    for (const q of plotsForSale(w.world.landscape)) {
      const v = new V((q.px + 0.5) * PLOT_WIDTH, 320, (q.pz + 0.5) * PLOT_DEPTH).project(w.camera);
      const x = r.left + ((v.x + 1) / 2) * r.width;
      const y = r.top + ((1 - v.y) / 2) * r.height;
      const tray = document.querySelector(".tray")?.getBoundingClientRect().top ?? r.height;
      if (v.z > 1 || x < 24 || x > r.width - 24 || y < top + 24 || y > Math.min(card.top, tray) - 24) continue;
      const d = Math.hypot(x - r.width / 2, y - r.height * 0.4);
      if (!best || d < best.d) best = { x, y, d };
    }
    return best;
  });
  if (badge) {
    await tap(badge.x, badge.y);
    await p.waitForTimeout(800);
    await aroundDrawn();
    await settle();
    await shot("2-plot");
  } else console.log(`${name}: no plot badge on screen`);

  // Done, then the Track tab's Landscaping shelf (as Show me opens a shelf): Lower, then Raise, each with a square chosen
  // by a tap; not learned, a tap on Lower shows its lock note.
  await tapButton("Done");
  const tool = async (which) => {
    await p.evaluate(() => window.woodrail.hud.openTray("track", "Landscaping"));
    await p.waitForTimeout(600);
    const box = await p.evaluate((which) => {
      const b = document.querySelector(`.tray-tool[data-tool="${which}"]`);
      if (!b) return null;
      b.scrollIntoView({ inline: "center", block: "nearest" });
      const r = b.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, locked: b.classList.contains("locked") };
    }, which);
    if (box) await tap(box.x, box.y);
    await p.waitForTimeout(700);
    return box;
  };
  /** The square to raise (up) or lower nearest the view, glided to above the card; its screen point. */
  const square = async (up) => {
    const at = await p.evaluate(async (up) => {
      const { LandEditor } = await import("/src/landscape/edit.ts");
      const w = window.woodrail;
      const g = w.world.landscape.grid;
      const editor = new LandEditor(w.world.landscape, w.world.layout);
      const t = w.controls.target;
      let best = null;
      for (let i = 0; i < g.height.length; i++) {
        if (!up && g.height[i] < 1) continue;
        let ok = false;
        try {
          ok = editor.check(i, up ? 1 : -1) === null;
        } catch {
          // (A slot of the grid's arrays that isn't a square of the land.)
        }
        if (!ok) continue;
        const x = g.centreX(g.colOf(i));
        const z = g.centreZ(g.rowOf(i));
        const d = Math.hypot(x - t.x, z - t.z) - (up ? 0 : g.height[i] * 200);
        if (!best || d < best.d) best = { x, z, y: g.height[i] * 48, d };
      }
      if (!best) return null;
      w.director.glideTo(new w.camera.position.constructor(best.x, best.y, best.z), 900, { duration: 0.1, inRoom: true });
      return best;
    }, up);
    if (!at) return null;
    await glided();
    await settle();
    return p.evaluate(({ x, y, z }) => {
      const w = window.woodrail;
      const v = new w.camera.position.constructor(x, y, z).project(w.camera);
      const r = w.canvas.getBoundingClientRect();
      return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
    }, at);
  };
  const lower = await tool("lower");
  if (lower?.locked) await shot("3-lower-locked");
  else if (lower) {
    await settle();
    await shot("3-lower");
    const sq = await square(false);
    if (sq) {
      await tap(sq.x, sq.y);
      await p.waitForTimeout(800);
      await settle();
      await shot("4-lower-square");
    } else console.log(`${name}: no hill square on screen`);
    await tool("raise");
    const up = await square(true);
    if (up) {
      await tap(up.x, up.y);
      await p.waitForTimeout(800);
      await settle();
      await shot("5-raise-square");
    } else console.log(`${name}: no square to raise on screen`);
  }
  if (errors.length) console.log(`${name} page errors:`, errors.slice(0, 3));
  await p.close();
}
await b.close();
await server.close();
console.log("done");
