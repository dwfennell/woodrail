// The map's own engine shed (src/render/dressing/buildings.ts `buildShed`), drawn by the game on a new Game map, close
// up from its doors' end and three-quarters on: `node tools/shots/engine-shed.mjs [<out dir>] [--tag=before]`:
// <out>/engine-shed-<tag>-front.jpg, -34.jpg and -side.jpg. For judging a change to its look, before and after.
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith("--")) ?? "e2e-out/engine-shed";
const tag = args.find((a) => a.startsWith("--tag="))?.slice(6) ?? "now";
mkdirSync(OUT, { recursive: true });
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5398, strictPort: false }, logLevel: "error" });
await server.listen();
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const GPU_ARGS =
  process.platform === "darwin"
    ? ["--headless=new", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"]
    : ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: GPU_ARGS });
const p = await b.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
p.on("pageerror", (e) => console.log("pageerror", e.message));
await p.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
await p.goto(server.resolvedUrls.local[0]);
await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.classList.contains("primary")).click());
await p.waitForSelector(".new-game-sheet:not([hidden]) .new-game-start", { timeout: 60000 });
await p.evaluate(() => document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click());
await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 180000 });
await p.evaluate(() => Promise.race([window.woodrail.settled(3), new Promise((r) => setTimeout(r, 20000))]));
await p.keyboard.press("Escape");
await p.evaluate(() => {
  for (const el of document.body.querySelectorAll("*")) if (el.tagName !== "CANVAS" && !el.querySelector("canvas") && !el.closest("canvas")) el.style.visibility = "hidden";
});
// (Yaw: the camera's side as `Game.lookAt` takes it; the doors face along the shed's heading.)
for (const [view, turn, dist, pitch] of [["front", 0, 320, 1.25], ["34", 0.75, 300, 1.1], ["side", Math.PI / 2, 300, 1.15]]) {
  const ok = await p.evaluate(
    async ([turn, dist, pitch]) => {
      const w = window.woodrail;
      const s = w.world.landscape.shed;
      if (!s) return false;
      const y = w.world.landscape.grid.groundY(s.cells[0]);
      const V = w.camera.position.constructor;
      w.lookAt(new V(s.x, y + 40, s.z), dist, pitch, Math.atan2(Math.cos(s.heading), Math.sin(s.heading)) + turn);
      await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 8000))]);
      return true;
    },
    [turn, dist, pitch],
  );
  if (!ok) throw new Error("no engine shed on this map");
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${OUT}/engine-shed-${tag}-${view}.jpg`, type: "jpeg", quality: 84 });
  console.log(`${OUT}/engine-shed-${tag}-${view}.jpg`);
}
await b.close();
await server.close();
