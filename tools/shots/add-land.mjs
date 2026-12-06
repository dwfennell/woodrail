// The Add land card in Game mode, on a phone (390×844, touch) and a desktop (1440×900): `node tools/shots/add-land.mjs
// <out dir> [<map file>]`. With a map file (a "woodrail-map:" text, as ☰ Copy map gives), it's loaded by `#load=` and
// Landscaping is learned (setup); without one, a fresh Game map (not learned). Shots: the card open, a plot for sale
// chosen, and (learned) Lower hills with a hill square chosen.
//
// Setup shortcuts (not what's shown): Landscaping learned through the game's own `learned`, coins given as towns would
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
  await p.keyboard.press("Escape");
  if (MAP) {
    await p.evaluate(() => {
      const w = window.woodrail;
      if (!w.progress().learned.has("landscaping")) w.learn("landscaping");
      if (w.progress().coins < 1500) (w.progress().coins = 1500), w.hud.setCoins(1500);
    });
    await p.waitForTimeout(2500);
  }
  // Open Add land (a toast over the top bar can take the first tap).
  for (let k = 0; k < 4 && !(await cardOpen()); k++) {
    if (!(await tapButton("Choose land to add to the map")) && !(await tapButton("Add land"))) {
      await tapButton("Menu");
      await tapButton("Choose land to add to the map");
    }
    await p.waitForTimeout(800);
  }
  await glided();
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
    await settle();
    await shot("2-plot");
  } else console.log(`${name}: no plot badge on screen`);

  // Lower hills (if learned): a hill square near the middle of the screen.
  if (await tapButton("Lower hills")) {
    await settle();
    await shot("3-lower");
    const sq = await p.evaluate(async () => {
      const { LandEditor } = await import("/src/landscape/edit.ts");
      const w = window.woodrail;
      const g = w.world.landscape.grid;
      const editor = new LandEditor(w.world.landscape, w.world.layout);
      const r = w.canvas.getBoundingClientRect();
      const card = document.querySelector(".land-card").getBoundingClientRect();
      const V = w.camera.position.constructor;
      let best = null;
      for (let i = 0; i < g.height.length; i++) {
        if (g.height[i] < 1 || editor.check(i, -1) !== null) continue;
        const v = new V(g.centreX(g.colOf(i)), g.height[i] * 48, g.centreZ(g.rowOf(i))).project(w.camera);
        const x = r.left + ((v.x + 1) / 2) * r.width;
        const y = r.top + ((1 - v.y) / 2) * r.height;
        if (v.z > 1 || x < 30 || x > r.width - 30 || y < 120 || y > card.top - 20) continue;
        const d = Math.hypot(x - r.width / 2, y - r.height * 0.4) - g.height[i] * 40;
        if (!best || d < best.d) best = { x, y, d, h: g.height[i] };
      }
      return best;
    });
    if (sq) {
      await tap(sq.x, sq.y);
      await p.waitForTimeout(800);
      await settle();
      await shot("4-square");
    } else console.log(`${name}: no hill square on screen`);
  }
  if (errors.length) console.log(`${name} page errors:`, errors.slice(0, 3));
  await p.close();
}
await b.close();
await server.close();
console.log("done");
