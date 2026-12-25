// A cargo ship tied up at a harbour, on the user's map (docs/agents/reports/2026-11-30-summit-halt-not-a-stop.txt: the
// harbour by the lighthouse, 2026-11-30 "docking looks pretty trash too"), on a 390×844 phone and at 1440×900. Prints
// where the drawn hull lies (on water? clear of track?) and takes a picture of each.
//
// Usage: node tools/shots/ship-berth.mjs [<out dir>] [--prefix=after]   (ROOT=<checkout> to picture another checkout's
// game, e.g. main's for "before"). Out: docs/agents/shots/ by default.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { testClockIn } from "../../scripts/e2e/lib/fast.mjs";

const HERE = fileURLToPath(new URL("../..", import.meta.url));
const ROOT = process.env.ROOT ?? HERE;
const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith("--")) ?? `${HERE}/docs/agents/shots`;
const PREFIX = (args.find((a) => a.startsWith("--prefix=")) ?? "--prefix=after").slice(9);
mkdirSync(OUT, { recursive: true });
const MAP = readFileSync(`${HERE}/docs/agents/reports/2026-11-30-summit-halt-not-a-stop.txt`, "utf8").trim();
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5470, strictPort: false }, logLevel: "error" });
await server.listen();
await server.warmupRequest("/src/main.ts");
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
testClockIn(b);
for (const [name, view] of [["phone", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }], ["desktop", { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }]]) {
  const ctx = await b.newContext(view);
  await ctx.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
  const p = await ctx.newPage();
  p.on("pageerror", (e) => console.log("pageerror", e.message));
  await p.goto(`${PAGE}?map=user#load=${encodeURIComponent(MAP)}`);
  await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 240000 });
  await p.keyboard.press("Escape");
  // (Setup: Cargo ships learned and a ship built, as the shipyard would leave it; the next boat is a ship.)
  const harbour = await p.evaluate(() => {
    const w = window.woodrail;
    w.learn("cargo-ships");
    w.economy.shipsBuilt = Math.max(1, w.economy.shipsBuilt);
    w.hud.hideCards();
    const d = [...w.economy.allDepots()].find((x) => x.role === "harbour");
    const pose = w.layout.getPiece(d.pieceId).pose;
    return { id: d.id, pose, mid: { x: pose.x + Math.cos(pose.heading) * 108 - Math.sin(pose.heading) * 150, z: pose.z + Math.sin(pose.heading) * 108 + Math.cos(pose.heading) * 150 } };
  });
  await p.evaluate(([v, dist]) => window.woodrail.director.glideTo(new window.woodrail.controls.target.constructor(v.x, 0, v.z), dist, { duration: 0.2, inRoom: true }), [harbour.mid, name === "phone" ? 1000 : 1200]);
  // Till a ship has sailed in and tied up (a boat already in when the map loaded goes first).
  await p.waitForFunction(() => {
    const w = window.woodrail;
    const boat = w.boats.group.children[0];
    if (!boat || w.boats.sailing.length > 0) return false;
    // (The ship, not a rowing boat already in when the map loaded: its hull's length.)
    let len = 0;
    for (const m of boat.children) {
      m.geometry.computeBoundingBox();
      len = Math.max(len, m.geometry.boundingBox.max.x - m.geometry.boundingBox.min.x);
    }
    return len > 150;
  }, null, { timeout: 600000, polling: 500 });
  await p.evaluate(() => (window.woodrail.paused = true));
  const lies = await p.evaluate(async () => {
    const w = window.woodrail;
    const { hullOnWater, hullClearOfTrack, SHIP_HULL } = await import("/src/game/berth.ts").catch(() => ({}));
    const boat = w.boats.group.children[0];
    const at = { x: boat.position.x, z: boat.position.z };
    const heading = -boat.rotation.y;
    return { at, heading, onWater: hullOnWater?.(w.landscape, at, heading, SHIP_HULL) ?? null, clear: hullClearOfTrack?.(w.layout, at, heading, SHIP_HULL) ?? null };
  });
  console.log(name, PREFIX, JSON.stringify(lies));
  await p.waitForTimeout(1500);
  await p.screenshot({ path: `${OUT}/ship-berth-${PREFIX}-${name}.jpg`, quality: 82 });
  await ctx.close();
}
await b.close();
await server.close();
