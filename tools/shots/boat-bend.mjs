// A tug and three barges round a bend of the river, for the devlog (v1.1.16): the starter map, the HUD hidden, paused.
// Harness shortcuts, for looks only: two landings put down along the river, a tug launched with goods aboard, and the
// fleet run on till its tow bends the most.
//
//   node tools/shots/boat-bend.mjs <out dir>      (env VIEWS: "[[dist, pitch, yaw], …]")
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2];
mkdirSync(OUT, { recursive: true });
const VIEWS = JSON.parse(process.env.VIEWS ?? "[[1100,0.75,0.5],[700,0.6,-0.6],[1500,0.55,2.4]]");
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5490, strictPort: false }, logLevel: "error" });
await server.listen();
const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined), headless: false, args: ["--headless=new", "--mute-audio", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const p = await (await b.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 })).newPage();
p.on("pageerror", (e) => console.log("pageerror", e.message));
await p.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
await p.goto(`${server.resolvedUrls.local[0]}?map=starter`);
await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 60000 });
await p.evaluate(() => {
  [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.classList.contains("primary")).click();
  document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click();
});
await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 60000 });
const at = await p.evaluate(async () => {
  const w = window.woodrail;
  w.paused = true;
  const { landingWhy, waterAt } = await import("/src/game/boats.ts");
  const { syncIndustries } = await import("/src/game/world.ts");
  const g = w.landscape.grid;
  // Landings on the −z bank wherever one fits, on the largest water; the two farthest apart.
  const fits = [];
  for (let i = 0; i < g.cellCount; i += 1) {
    const pose = { x: g.centreX(g.colOf(i)) - 120, z: g.centreZ(g.rowOf(i)) - 100, heading: 0 };
    const mid = { x: pose.x + 120, z: pose.z + 100 };
    const water = waterAt(w.landscape, mid);
    if (water !== -1 && landingWhy(w.landscape, pose) === null) fits.push({ pose, water });
  }
  let best = null;
  for (const a of fits) for (const c of fits) if (a.water === c.water) {
    const d = Math.hypot(a.pose.x - c.pose.x, a.pose.z - c.pose.z);
    if (!best || d > best.d) best = { d, a, c };
  }
  const ids = [best.a, best.c].map((s) => w.layout.addPiece("kit-landing", s.pose, 0));
  syncIndustries(w.world, true);
  w.depotView.setWorld(w.economy, w.layout);
  const [A, B] = ids.map((id) => w.economy.depotAtPiece(id).id);
  const boat = w.fleet.launch(A);
  boat.barges = 3;
  boat.load = { log: 4, plank: 4, stone: 4 };
  const why = w.fleet.addStop(boat.id, B);
  const turn = () => {
    const q = w.fleet.poses(boat);
    let sum = 0;
    for (let i = 1; i < q.length; i++) sum += Math.abs(Math.atan2(Math.sin(q[i].heading - q[i - 1].heading), Math.cos(q[i].heading - q[i - 1].heading)));
    return { sum, q };
  };
  while (boat.docked) w.fleet.tick(0.25);
  const length = w.fleet.wayBetween(A, B).length;
  let top = { sum: -1 };
  for (let t = 15; t < 400 && !boat.docked; t += 0.25) {
    w.fleet.tick(0.25);
    if (boat.t * 60 > 900) { const now = turn(); if (now.sum > top.sum) top = { sum: now.sum, t: boat.t, q: now.q }; }
  }
  boat.from = 0; boat.docked = false; boat.t = top.t; boat.load = { log: 4, plank: 4, stone: 4 };
  w.invalidate();
  return { why, fits: fits.length, d: Math.round(best.d), length: Math.round(length), bend: top.sum, x: top.q[1].x, z: top.q[1].z };
});
console.log(JSON.stringify(at));
await p.evaluate(() => { for (const el of document.body.querySelectorAll("*")) if (el.tagName !== "CANVAS" && !el.querySelector("canvas")) el.style.visibility = "hidden"; });
for (const [i, v] of VIEWS.entries()) {
  await p.evaluate(async ([x, z, d, ph, th]) => {
    const w = window.woodrail;
    w.hud.hideCards?.();
    w.lookAt(new w.camera.position.constructor(x, 0, z), d, ph, th);
    w.invalidate();
    await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 15000))]);
  }, [at.x, at.z, ...v]);
  await p.waitForTimeout(1000);
  await p.screenshot({ path: `${OUT}/boat-${i + 1}.jpg`, type: "jpeg", quality: 90 });
}
await b.close();
await server.close();
process.exit(0);
