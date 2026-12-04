// Tray shelves, pictured (spec 2026-12-01-tray-shelves.md): Game mode's Industries tab at the top level and on each
// shelf, on a new game and with everything learned, at 390×844, 360×740 and desktop.
//
// Usage: node tools/shots/tray-shelves/shots.mjs [<out dir>]   (default out: e2e-out/tray-shelves)
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/tray-shelves";
mkdirSync(OUT, { recursive: true });
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5391, strictPort: false }, logLevel: "error" });
await server.listen();
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const VIEWS = [
  { tag: "390", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  { tag: "360", viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  { tag: "desktop", viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
];
for (const v of VIEWS) {
  const ctx = await b.newContext(v);
  const p = await ctx.newPage();
  await p.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
  await p.goto(PAGE);
  await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
  await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-game button")].find((b) => !b.hidden && b.classList.contains("primary")).click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
  await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 180000 });
  await p.evaluate(() => Promise.race([window.woodrail.settled(3), new Promise((r) => setTimeout(r, 20000))]));
  await p.keyboard.press("Escape");
  const tab = (t) => p.evaluate((t) => [...document.querySelectorAll(".tabs button")].find((e) => e.textContent.trim().startsWith(t) || e.getAttribute("aria-label") === t || e.title === t)?.click(), t);
  const shot = async (n) => {
    await p.waitForTimeout(700);
    await p.screenshot({ path: `${OUT}/${v.tag}-${n}.png` });
  };
  await tab("Industries");
  await shot("1-new-game");
  await p.evaluate(async () => {
    const { BLUEPRINTS } = await import("/src/game/blueprints.ts");
    for (const bp of BLUEPRINTS) window.woodrail.learn(bp.id);
  });
  await tab("Track");
  await tab("Industries");
  await shot("2-all-learned");
  // Scrolled to the end of the shelves.
  await p.evaluate(() => { const s = document.querySelector(".tray .scroller"); s.scrollLeft = s.scrollWidth; });
  await shot("3-all-learned-end");
  const shelves = await p.evaluate(() => [...document.querySelectorAll(".scroller .tray-group")].map((g) => ({ shelf: g.dataset.shelf, n: g.querySelector(".count")?.textContent, w: g.getBoundingClientRect().width, h: g.getBoundingClientRect().height })));
  console.log(v.tag, JSON.stringify(shelves));
  if (v.tag === "390") {
    for (const [k, s] of shelves.entries()) {
      await p.evaluate((name) => { const g = document.querySelector(`.scroller .tray-group[data-shelf="${name}"]`); g.scrollIntoView({ inline: "center" }); }, s.shelf);
      const box = await p.evaluate((name) => { const r = document.querySelector(`.scroller .tray-group[data-shelf="${name}"]`).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, s.shelf);
      await p.touchscreen.tap(box[0], box[1]);
      await shot(`4-shelf-${k}-${s.shelf.replace(/\W+/g, "-")}`);
      await p.evaluate(() => document.querySelector(".scroller .tray-back")?.click());
      await p.waitForTimeout(300);
    }
  }
  await ctx.close();
}
await b.close();
await server.close();
