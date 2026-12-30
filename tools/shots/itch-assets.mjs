// The itch.io page's screenshots (itch-assets/, docs/itch-builds.md): drawn by the game headless on this machine's GPU,
// at twice the page's pixels (the game's own top drawing resolution), so the HUD's stamps, its icon font and the text
// come out sharp. Each under itch's 3 MB.
//
//   screenshot-1-title.png        the title, a first visit, on a 1280×720 desktop page (2560×1440)
//   screenshot-2-towns.jpg        a town in rows by its station, a train in, the river and a bridge, no HUD (2560×1440)
//   screenshot-3-game.jpg         Game mode with its HUD on the same map, a desktop page (2560×1440)
//   screenshot-4-phone.jpg        Game mode on a 390×844 phone held upright, the tray folded by its pull (780×1688)
//   screenshot-5-phone-title.png  the title on that phone (780×1688)
//
// The map is the perf harness's late Game map with the newer features built on it (tools/perf/maps/features.txt:
// towns in rows, the river, a bridge, hills, a railway of 200 pieces), opened with the dev-only `?dev#load=` and paused
// at once, so each run draws the same picture. Harness shortcuts, for looks only: a train put on a station's track by
// the sim (`addTrain`), the goals' tips dismissed by their own Got it, and for the towns picture the HUD hidden.
//
// `node tools/shots/itch-assets.mjs [<out dir>] [--only=title,towns,game,phone,phone-title] [--lang=de]` (default out: itch-assets;
// its own dev server; every browser muted).
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith("--")) ?? `${ROOT}/itch-assets`;
const ONLY = args.find((a) => a.startsWith("--only="))?.slice(7).split(",");
/** Another language's (`--lang=de`): its pictures are named for it. */
const LANG = args.find((a) => a.startsWith("--lang="))?.slice(7);
const want = (name) => !ONLY || ONLY.includes(name);
const MAX_BYTES = 3 * 1024 * 1024;
mkdirSync(OUT, { recursive: true });

const MAP = readFileSync(`${ROOT}/tools/perf/maps/features.txt`, "utf8").trim();
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5460, strictPort: false }, logLevel: "error" });
await server.listen();
const BASE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const gl = process.platform === "darwin" ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] : ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--mute-audio", ...gl] });

const DESKTOP = { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };

/** A fresh page (nothing saved): the help already seen, so nothing stands over the title. */
async function page(ctxOpts) {
  const ctx = await b.newContext(ctxOpts);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => console.log("pageerror", e.message));
  await p.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
  return { ctx, p };
}

const settle = (p) => p.evaluate(() => Promise.race([window.woodrail.settled(3), new Promise((r) => setTimeout(r, 20000))]));

/** Waits for the page's fonts (the icon font and the HUD's lettering) and its pictures. */
const fontsReady = (p) => p.evaluate(() => document.fonts.ready.then(() => document.fonts.status));

async function save(p, name, opts = {}) {
  const path = `${OUT}/${LANG ? name.replace(".", `-${LANG}.`) : name}`;
  await p.screenshot({ path, ...(name.endsWith(".jpg") ? { type: "jpeg", quality: 90 } : { type: "png" }), ...opts });
  const bytes = statSync(path).size;
  const size = await p.evaluate(() => [innerWidth * devicePixelRatio, innerHeight * devicePixelRatio]);
  console.log(`${name}: ${size.join("×")}, ${(bytes / 1024 / 1024).toFixed(2)} MB${bytes > MAX_BYTES ? "  ✗ over itch's 3 MB" : ""}`);
  if (bytes > MAX_BYTES) process.exitCode = 1;
}

async function title(ctxOpts, name) {
  const { ctx, p } = await page(ctxOpts);
  await p.goto(BASE);
  await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
  await fontsReady(p);
  await p.waitForTimeout(2500); // the title's train drawn, its blocks settled
  await save(p, name);
  await ctx.close();
}

/** The features map in Game mode, paused at once; a passenger train put on Larkfield's station track. */
async function openMap(ctxOpts) {
  const { ctx, p } = await page(ctxOpts);
  await p.goto(`${BASE}?dev${LANG ? `&lang=${LANG}` : ""}#load=${MAP}`);
  await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title?.shown && !!document.querySelector("#loading.done"), null, { timeout: 240000 });
  await p.evaluate(() => {
    window.woodrail.paused = true;
  });
  await settle(p);
  await p.keyboard.press("Escape");
  const r = await p.evaluate(() => {
    const w = window.woodrail;
    const out = {};
    for (const [town, kinds] of [
      ["Larkfield", ["engine", "passenger", "passenger", "caboose"]],
      ["Elderwick", ["engine", "timber", "hopper", "van"]],
    ]) {
      const t = w.world.landscape.towns.find((x) => x.name === town);
      const station = w.world.stations.get(t.id);
      out[town] = w.sim.addTrain(kinds, { pieceId: station, pathIndex: 0, reversed: false, s: 40 }).kind;
    }
    w.invalidate();
    return out;
  });
  console.log("trains put on:", JSON.stringify(r));
  // The goals' feature tips put away by their own Got it (another follows each, a few times), the pointer then taken
  // off the HUD so no tooltip shows; the load's note (an old save's pile cut to today's limit) hidden.
  for (let i = 0; i < 12; i++) {
    const tip = p.locator(".tip-done:visible").first();
    if (!(await tip.count())) break;
    await tip.click();
    await p.waitForTimeout(300);
  }
  if (!ctxOpts.hasTouch) await p.mouse.move(ctxOpts.viewport.width - 2, ctxOpts.viewport.height / 2);
  await p.addStyleTag({ content: ".toast { visibility: hidden !important; }" });
  await fontsReady(p);
  return { ctx, p };
}

async function look(p, [x, z, dist, pitch, yaw]) {
  await p.evaluate(
    async ([x, z, dist, pitch, yaw]) => {
      const w = window.woodrail;
      w.lookAt(new w.camera.position.constructor(x, 0, z), dist, pitch, yaw);
      w.invalidate();
      await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 20000))]);
    },
    [x, z, dist, pitch, yaw],
  );
  await p.waitForTimeout(1500);
}

const view = (name, fallback) => (process.env[`VIEW_${name}`] ? JSON.parse(process.env[`VIEW_${name}`]) : fallback);

if (want("title")) await title(DESKTOP, "screenshot-1-title.png");
if (want("phone-title")) await title(PHONE, "screenshot-5-phone-title.png");

if (want("towns")) {
  const { ctx, p } = await openMap(DESKTOP);
  await look(p, view("TOWNS", [-640, 250, 1350, 0.85, 0.5]));
  await p.evaluate(() => {
    for (const el of document.body.querySelectorAll("*")) if (el.tagName !== "CANVAS" && !el.querySelector("canvas")) el.style.visibility = "hidden";
    window.woodrail.invalidate();
  });
  await p.waitForTimeout(800);
  await save(p, "screenshot-2-towns.jpg");
  await ctx.close();
}

if (want("game")) {
  const { ctx, p } = await openMap(DESKTOP);
  await look(p, view("GAME", [60, 200, 1700, 0.8, 0.3]));
  await save(p, "screenshot-3-game.jpg");
  await ctx.close();
}

if (want("phone")) {
  const { ctx, p } = await openMap(PHONE);
  if (await p.locator(".tray-fold").isVisible()) {
    await p.tap(".tray-fold");
    await p.waitForTimeout(600);
  } else console.log("(no tray pull to fold)");
  await look(p, view("PHONE", [-560, 260, 2700, 0.8, 0.5]));
  await save(p, "screenshot-4-phone.jpg");
  await ctx.close();
}

await b.close();
await server.close();
