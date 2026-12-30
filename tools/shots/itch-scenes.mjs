// The itch.io page's later-game stills (itch-assets/, docs/itch-builds.md), beside tools/shots/itch-assets.mjs's: the
// Summit hotel open on its peak, and a cargo ship tied up at a harbour by the lighthouse. Drawn headless at twice a
// 1280×720 page, the HUD hidden, the game paused.
//
// The map is the user's (docs/agents/reports/2026-11-30-summit-halt-not-a-stop.txt: a summit with its halt on the
// line, a harbour by a lighthouse). Harness shortcuts, for looks only: the summit found and its four stages written as
// done (`site.stage = 4`, then `syncSecrets`), Cargo ships learned and a ship counted as built (as ship-berth.mjs does),
// and the game run till the ship has tied up.
//
// And, on a save with the far shore built up (src/persist/fixtures/2026-12-25-far-shore-game.json): the Bridge to the
// Far Shore from the mainland, a town on the far side, and the Dinosaur museum, its finished model put down on clear
// ground by a town (a shortcut, for looks only).
//
//   node tools/shots/itch-scenes.mjs [<out dir>] [--only=summit,harbour,bridge,far-town,museum]
//   env VIEW_SUMMIT / VIEW_HARBOUR / VIEW_BRIDGE / VIEW_FAR_TOWN / VIEW_MUSEUM: "[dx, dz, dist, pitch, yaw]" (dx, dz from the place, in mm)
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith("--")) ?? `${ROOT}/itch-assets`;
const ONLY = args.find((a) => a.startsWith("--only="))?.slice(7).split(",");
const want = (name) => !ONLY || ONLY.includes(name);
const MAX_BYTES = 3 * 1024 * 1024;
mkdirSync(OUT, { recursive: true });

const MAP = readFileSync(`${ROOT}/docs/agents/reports/2026-11-30-summit-halt-not-a-stop.txt`, "utf8").trim();
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5480, strictPort: false }, logLevel: "error" });
await server.listen();
const BASE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const gl = process.platform === "darwin" ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] : ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--mute-audio", ...gl] });
const DESKTOP = { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 };
const view = (name, fallback) => (process.env[`VIEW_${name}`] ? JSON.parse(process.env[`VIEW_${name}`]) : fallback);
const settle = (p) => p.evaluate(() => Promise.race([window.woodrail.settled(3), new Promise((r) => setTimeout(r, 20000))]));

// (As ☰ Copy map packs a railway: src/persist/bug-map.ts.)
const FAR = `woodrail-map:1:${gzipSync(JSON.stringify({ mode: "game", keys: { "woodrail.game.v2": readFileSync(`${ROOT}/src/persist/fixtures/2026-12-25-far-shore-game.json`, "utf8") } })).toString("base64")}`;

async function open(map = MAP) {
  const ctx = await b.newContext(DESKTOP);
  await ctx.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
  const p = await ctx.newPage();
  p.on("pageerror", (e) => console.log("pageerror", e.message));
  await p.goto(`${BASE}?map=user#load=${encodeURIComponent(map)}`);
  await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 120000 });
  await p.keyboard.press("Escape");
  await settle(p);
  return { ctx, p };
}

async function look(p, at, [dx, dz, dist, pitch, yaw]) {
  await p.evaluate(
    async ([x, z, dist, pitch, yaw]) => {
      const w = window.woodrail;
      w.hud.hideCards?.();
      w.lookAt(new w.camera.position.constructor(x, 0, z), dist, pitch, yaw);
      w.invalidate();
      await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 20000))]);
    },
    [at.x + dx, at.z + dz, dist, pitch, yaw],
  );
  await p.waitForTimeout(1500);
}

/** Everything but the game's drawing hidden (the HUD, toasts, cards). */
async function hideHud(p) {
  await p.evaluate(() => {
    for (const el of document.body.querySelectorAll("*")) if (el.tagName !== "CANVAS" && !el.querySelector("canvas")) el.style.visibility = "hidden";
    window.woodrail.invalidate();
  });
  await p.waitForTimeout(800);
}

async function save(p, name) {
  const path = `${OUT}/${name}`;
  await p.screenshot({ path, type: "jpeg", quality: 90 });
  const bytes = statSync(path).size;
  console.log(`${name}: ${(bytes / 1024 / 1024).toFixed(2)} MB${bytes > MAX_BYTES ? "  ✗ over itch's 3 MB" : ""}`);
  if (bytes > MAX_BYTES) process.exitCode = 1;
}

if (want("summit")) {
  const { ctx, p } = await open();
  const at = await p.evaluate(async () => {
    const w = window.woodrail;
    w.paused = true;
    const site = w.landscape.secrets.find((x) => x.kind === "summit");
    site.found = true;
    site.stage = 4;
    site.under = undefined;
    w.syncSecrets();
    w.invalidate();
    return { x: site.piece.x, z: site.piece.z };
  });
  await p.waitForFunction(() => (window.woodrail.invalidate(), !!window.woodrail.propLibrary.model("secret-summit-4")), null, { timeout: 60000, polling: 500 }).catch(() => console.log("(the hotel's model didn't arrive)"));
  await p.evaluate(() => window.woodrail.syncSecrets(true));
  console.log("summit at", JSON.stringify(at));
  await hideHud(p);
  await look(p, at, view("SUMMIT", [0, 0, 1500, 0.55, 0.6]));
  await save(p, "screenshot-6-summit.jpg");
  await ctx.close();
}

if (want("harbour")) {
  const { ctx, p } = await open();
  const at = await p.evaluate(() => {
    const w = window.woodrail;
    w.learn("cargo-ships");
    w.economy.shipsBuilt = Math.max(1, w.economy.shipsBuilt);
    w.hud.hideCards();
    const d = [...w.economy.allDepots()].find((x) => x.role === "harbour");
    const pose = w.layout.getPiece(d.pieceId).pose;
    return { x: pose.x + Math.cos(pose.heading) * 108 - Math.sin(pose.heading) * 150, z: pose.z + Math.sin(pose.heading) * 108 + Math.cos(pose.heading) * 150 };
  });
  await look(p, at, [0, 0, 1200, 0.8, 0]);
  await p.waitForFunction(() => {
    const w = window.woodrail;
    const boat = w.boats.group.children[0];
    if (!boat || w.boats.sailing.length > 0) return false;
    let len = 0;
    for (const m of boat.children) {
      m.geometry.computeBoundingBox();
      len = Math.max(len, m.geometry.boundingBox.max.x - m.geometry.boundingBox.min.x);
    }
    return len > 150;
  }, null, { timeout: 600000, polling: 500 });
  await p.evaluate(() => (window.woodrail.paused = true));
  console.log("harbour at", JSON.stringify(at));
  await hideHud(p);
  await look(p, at, view("HARBOUR", [0, 0, 1300, 0.6, 0.5]));
  await save(p, "screenshot-7-harbour.jpg");
  await ctx.close();
}

if (want("bridge") || want("far-town") || want("museum")) {
  const { ctx, p } = await open(FAR);
  const at = await p.evaluate(async () => {
    const w = window.woodrail;
    const { bridgePieces } = await import("/src/game/far-bridge.ts");
    const poses = bridgePieces(w.layout).map((id) => w.layout.getPiece(id).pose);
    const mid = (k) => poses.reduce((n, q) => n + q[k], 0) / poses.length;
    const far = w.landscape.towns.filter((t) => t.far).sort((a, c) => [...w.props.all()].filter((q) => q.town === c.id).length - [...w.props.all()].filter((q) => q.town === a.id).length)[0];
    // (Clear ground for the museum: the nearest to a mainland town with no track, prop or slope under it.)
    let clear = null;
    for (const t of w.landscape.towns.filter((q) => !q.far))
      for (let r = 400; r < 1100 && !clear; r += 72)
        for (let a = 0; a < 24 && !clear; a++) {
          const [x, z] = [t.centre.x + r * Math.cos((a * Math.PI) / 12), t.centre.z + r * Math.sin((a * Math.PI) / 12)];
          const free = [...w.props.all()].every((q) => Math.hypot(q.x - x, q.z - z) > 260) && [...w.layout.pieceIds()].every((id) => { const q = w.layout.getPiece(id).pose; return Math.hypot(q.x - x, q.z - z) > 330; });
          const flat = [-200, 0, 200].every((dx) => [-200, 0, 200].every((dz) => ((i) => i >= 0 && w.landscape.grid.height[i] === 0)(w.landscape.grid.cellAtWorld(x + dx, z + dz))));
          if (free && flat) clear = { x, z };
        }
    if (clear) {
      w.props.add("grand-museum-3", { ...clear, heading: 0, y: 0 });
      w.propsChanged();
    }
    w.paused = true;
    w.invalidate();
    return { bridge: { x: mid("x"), z: mid("z"), heading: poses[0].heading }, "far-town": far.centre, museum: clear };
  });
  await p.waitForFunction(() => (window.woodrail.invalidate(), !!window.woodrail.propLibrary.model("grand-museum-3")), null, { timeout: 60000, polling: 500 }).catch(() => console.log("(the museum's model didn't arrive)"));
  console.log(JSON.stringify(at));
  await hideHud(p);
  for (const [name, views, file] of [
    ["bridge", view("BRIDGE", [0, -300, 2300, 1.12, 0.75]), "screenshot-8-bridge.jpg"],
    ["far-town", view("FAR_TOWN", [100, 60, 1150, 1.05, 0.5]), "screenshot-9-far-town.jpg"],
    ["museum", view("MUSEUM", [0, 0, 800, 1.05, 0.5]), "screenshot-10-museum.jpg"],
  ])
    if (want(name) && at[name]) {
      await look(p, at[name], views);
      await p.waitForTimeout(3000);
      await save(p, file);
    }
  await ctx.close();
}

await b.close();
await server.close();
