// Screenshots of the line sheet on a copied map (`node tools/e2e/line-sheet-shots.mjs <map.txt> <out dir> [label]`): the
// map opened by the dev-only #load= link, then on a 390×844 phone and a 1440×900 desktop, four of its lines opened
// (the most stops, the most trains, a short one, none), each sheet pictured. For before/after reports, not a test.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MAP = readFileSync(process.argv[2] ?? `${ROOT}/docs/agents/reports/2026-12-06-warehouse-lines-here.txt`, "utf8").trim();
const OUT = process.argv[3] ?? "e2e-out/line-sheet-shots";
const LABEL = process.argv[4] ?? "now";
mkdirSync(OUT, { recursive: true });
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5431, strictPort: false }, logLevel: "error" });
await server.listen();
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
for (const [dev, vp] of [
  ["phone", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
  ["desktop", { viewport: { width: 1440, height: 900 } }],
]) {
  const ctx = await b.newContext({ ...vp, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => console.log("pageerror", e.message));
  await p.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
  await p.goto(`${PAGE}#load=${encodeURIComponent(MAP)}`);
  // (The load can reload the page once it has put the map in: waited for again till the game holds still.)
  for (let i = 0; i < 3; i++) {
    try {
      await p.waitForFunction(() => !!window.woodrail?.mode && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 240000 });
      await p.waitForTimeout(2000);
      await p.evaluate(() => (window.woodrail.paused = true));
      break;
    } catch (e) {
      if (i === 2) throw e;
    }
  }
  const lines = await p.evaluate(() => {
    const w = window.woodrail;
    const e = w.economy;
    const on = new Map();
    for (const [eng, id] of e.lineIdOf) on.set(id, [...(on.get(id) ?? []), eng]);
    return [...e.lines.values()].map((l) => ({ id: l.id, name: l.name, stops: l.stops.length, trains: (on.get(l.id) ?? []).length }));
  });
  if (dev === "phone") writeFileSync(`${OUT}/lines.json`, JSON.stringify(lines, null, 1));
  // (The line with one train and the most stops; the busiest line; one with a train and few stops; one with none.)
  const by = (f, s) => lines.filter(f).sort(s)[0];
  const picks = [
    ["most-stops", by((l) => l.trains >= 1, (a, b) => b.stops - a.stops)],
    ["most-trains", by((l) => l.trains > 1, (a, b) => b.trains - a.trains)],
    ["short", by((l) => l.trains === 1 && l.stops >= 2, (a, b) => a.stops - b.stops)],
    ["no-train", by((l) => l.trains === 0, (a, b) => b.stops - a.stops)],
  ];
  for (const [tag, l] of picks) {
    if (!l) continue;
    await p.evaluate((id) => window.woodrail.lines.open(id), l.id);
    await p.waitForFunction(() => !document.querySelector(".line-sheet")?.hidden, null, { timeout: 60000 });
    await p.waitForTimeout(1500);
    await p.screenshot({ path: `${OUT}/${LABEL}-${dev}-${tag}.png`, timeout: 120000 });
    console.log(dev, tag, l.name, `${l.stops} stops`, `${l.trains} trains`);
    await p.evaluate(() => document.querySelector(".ls-done")?.click());
    await p.waitForTimeout(500);
  }
  await ctx.close();
}
await b.close();
await server.close();
