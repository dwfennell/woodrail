// Pictures of the late Game map from two builds at the same views, and how many pixels differ: for geometry changes
// that should look the same (welding, quantising, fewer segments, far versions). Both builds are served and drawn the
// same way (390×844 phone at DPR 2 held, the clock's time fixed, paused from the start, the HUD hidden; the trains, boats and road
// vehicles hidden, as they'd stand anywhere along their way after a load). Each view: the pixels that differ by more
// than 24 (of 255) in a channel, by more than 8, and the triangles of one full frame in each build.
//
//   node tools/shots/geometry-diff.mjs --before <dir with dist/> --after <dir with dist/> [--out <dir>] [--map late]
//   [--trains]
//
// `--trains`: for changes to when frames are drawn as trains move. The trains, boats and road vehicles stay in sight,
// the views are a train close up and at a normal distance and the map far out, and before each picture the sim is
// stepped a tick a frame for 40 frames with the camera still, then left to settle; then a full frame (and shadow pass)
// is asked for. In each build, the settled picture against the redrawn one: a frame the build skipped, or one it owed
// and didn't draw, is a train drawn where it isn't. (Across builds the trains aren't comparable: where they stand after
// a load depends on its first ticks.)
//
// `--show-trains`: the trains' views, the trains kept in sight where the save puts them (paused from the start, the sim
// never stepped), compared across builds as the static views are: for changes to how trains are drawn or cast shadows.
//
// PNGs in <out> (default e2e-out/geometry-diff), and geometry-diff.json. Run the same build twice for the noise floor.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { preview } from "vite";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const args = process.argv.slice(2);
const opt = (name, d) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? d : args[i + 1];
};
const BEFORE = opt("before", ROOT);
const AFTER = opt("after", ROOT);
const OUT = opt("out", "e2e-out/geometry-diff");
const TRAINS = args.includes("--trains");
const SHOW_TRAINS = args.includes("--show-trains");
const KEEP_TRAINS = TRAINS || SHOW_TRAINS;
const MAP_FILE = { late: "late-game.txt", sandbox: "big-sandbox.txt", warehouse: "warehouse.txt" }[opt("map", "late")];
mkdirSync(OUT, { recursive: true });
const MAP = readFileSync(`${ROOT}/tools/perf/maps/${MAP_FILE}`, "utf8").trim();

/** Views round a spot: `on` a town's middle, an industry, or the land's middle; `dist` from it (mm), as track-far's. */
const VIEWS = [
  { name: "town-close", on: "town", dist: 450, phi: 0.85, theta: 0.6 },
  { name: "town-normal", on: "town", dist: 1200, phi: 0.8, theta: 0.6 },
  { name: "town-low", on: "town", dist: 900, phi: 1.15, theta: 2.2 },
  { name: "industry-close", on: "industry", dist: 500, phi: 0.85, theta: 1.4 },
  { name: "industry-normal", on: "industry", dist: 1200, phi: 0.8, theta: 1.4 },
  { name: "wide", on: "middle", dist: 3500, phi: 0.7, theta: 0.6 },
  { name: "far", on: "middle", dist: 9000, phi: 0.5, theta: 0.6 },
];
const TRAIN_VIEWS = [
  { name: "train-close", on: "train", dist: 450, phi: 0.85, theta: 0.6 },
  { name: "train-normal", on: "train", dist: 1500, phi: 0.8, theta: 0.6 },
  { name: "train-far", on: "middle", dist: 12000, phi: 0.5, theta: 0.6 },
];

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium",
  headless: false,
  args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});

async function shoot(root, tag) {
  const server = await preview({ root, preview: { port: 0 }, logLevel: "warn" });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => console.log(tag, "pageerror", e.message));
  await p.clock.setFixedTime(new Date("2026-11-05T10:10:00"));
  await p.addInitScript(() => {
    localStorage.setItem("woodrail.helpSeen", "1");
    localStorage.setItem("woodrail.stats.asked", "1");
    // Paused as soon as the game is there, so both builds show the map as saved (nothing grown or carried since).
    const pause = setInterval(() => {
      if (!window.woodrail) return;
      window.woodrail.paused = true;
      clearInterval(pause);
    }, 2);
  });
  await p.goto(`${server.resolvedUrls.local[0]}?dev#load=${MAP}`);
  await p.waitForFunction(() => window.woodrail?.title?.shown !== undefined, null, { timeout: 300000 });
  await p.evaluate(() => window.woodrail.title.shown && [...document.querySelectorAll(".title-card button")].find((x) => !x.hidden && x.offsetParent && x.classList.contains("primary"))?.click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
  await p.waitForFunction(() => !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 300000 });
  await p.evaluate(() => Promise.race([window.woodrail.settled(5), new Promise((r) => setTimeout(r, 60000))]));
  await p.keyboard.press("Escape");
  await p.addStyleTag({ content: "body > *:not(#scene) { visibility: hidden !important }" });
  const spots = await p.evaluate((keepTrains) => {
    const w = window.woodrail;
    w.paused = true;
    // The full resolution throughout: the governor would draw slow frames (a busy machine) coarser, every edge apart.
    w.resolution.frameDrawn = () => null;
    w.resolution.ratio = 2;
    w.renderer.setPixelRatio(2);
    if (!keepTrains) for (const g of [w.trainView.group, w.boats.group, w.roadVehiclesView.group]) if (g) g.visible = false;
    const land = w.landscapeView.land;
    const towns = [...land.towns].sort((a, b) => b.houses?.length - a.houses?.length || a.id - b.id);
    const town = towns[0].centre;
    const ps = [...w.layout.pieceIds()].map((id) => w.layout.getPiece(id));
    const ind = ps.filter((q) => /sawmill|mill|mine|quarry|farm|forest|dairy|bakery/.test(q.type)).sort((a, b) => a.id - b.id)[0] ?? ps[0];
    const mx = ps.reduce((s, q) => s + q.pose.x, 0) / ps.length;
    const mz = ps.reduce((s, q) => s + q.pose.z, 0) / ps.length;
    // (A train with its lever set: the lowest id's engine.)
    const running = w.sim.trainIds().map((id) => w.sim.getTrain(id)).filter((t) => t.cars.some((c) => c.kind === "engine" && c.lever !== 0)).sort((a, b) => a.id - b.id)[0];
    const train = running ? { x: running.world[0].x, z: running.world[0].z } : { x: mx, z: mz };
    return { town: { x: town.x, z: town.z }, industry: { x: ind.pose.x, z: ind.pose.z, type: ind.type }, middle: { x: mx, z: mz }, train };
  }, KEEP_TRAINS);
  const out = {};
  for (const v of KEEP_TRAINS ? TRAIN_VIEWS : VIEWS) {
    const c = spots[v.on];
    const info = await p.evaluate(
      async ({ v, c, trains, step }) => {
        const w = window.woodrail;
        // (A train view: on where its train is now, the steps before having moved it on.)
        if (v.on === "train") {
          const t = w.sim.trainIds().map((id) => w.sim.getTrain(id)).filter((t) => t.cars.some((k) => k.kind === "engine" && k.lever !== 0)).sort((a, b) => a.id - b.id)[0];
          if (t) c = { x: t.world[0].x, z: t.world[0].z };
        }
        w.director.glideTo(new w.camera.position.constructor(c.x, 0, c.z), v.dist, { duration: 0.05, phi: v.phi, theta: v.theta });
        await new Promise((r) => setTimeout(r, 400));
        await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 30000))]);
        if (!trains) for (const g of [w.trainView.group, w.boats.group, w.roadVehiclesView.group]) if (g) g.visible = false;
        if (w.renderer.getPixelRatio() !== 2) throw new Error(`drawn at ${w.renderer.getPixelRatio()}, not 2`);
        // One full frame's triangles (shadows too), drawn again until they stop changing: far versions are made when the
        // page is idle after the first frame that wants them, and drawn on the next.
        const info = w.renderer.info;
        const frame = async () => {
          info.autoReset = false;
          info.reset();
          const f0 = w.framesDrawn;
          w.renderer.shadowMap.needsUpdate = true;
          w.invalidate();
          while (w.framesDrawn === f0) await new Promise((r) => requestAnimationFrame(r));
          const n = info.render.triangles;
          info.autoReset = true;
          return n;
        };
        // (Far versions are asked for once wanted while the camera moves, as by a camera moving out: the view nudged a
        // millimetre and back, frame by frame, then left where it was.)
        for (let k = 0; k < 16; k++) {
          const f = w.framesDrawn;
          // (A millimetre off first, back last: each step a move, so each draws a frame.)
          w.director.glideTo(new w.camera.position.constructor(c.x + (k % 2 === 0 ? 1 : 0), 0, c.z), v.dist, { duration: 0.01, phi: v.phi, theta: v.theta });
          w.invalidate();
          while (w.framesDrawn === f) await new Promise((r) => requestAnimationFrame(r));
        }
        await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 30000))]);
        let triangles = await frame();
        for (let k = 0; k < 8; k++) {
          await new Promise((r) => setTimeout(r, 1500));
          const n = await frame();
          if (n === triangles) break;
          triangles = n;
        }
        await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 30000))]);
        if (step) {
          // The sim stepped a tick a frame (paused: these steps only), the camera still; then left to come to rest.
          const dt = 1 / 30;
          for (let k = 0; k < 40; k++) {
            w.sim.tick();
            w.economy.tick();
            w.simSeconds += dt;
            await new Promise((r) => requestAnimationFrame(r));
          }
          await Promise.race([w.settled(5), new Promise((r) => setTimeout(r, 30000))]);
        }
        return { triangles };
      },
      { v, c, trains: KEEP_TRAINS, step: TRAINS },
    );
    const file = `${OUT}/${v.name}-${tag}.png`;
    const png = await p.screenshot({ path: file, timeout: 0, animations: "allow", caret: "initial" });
    out[v.name] = { ...info, file, png: png.toString("base64") };
    if (TRAINS) {
      // The same view drawn again in full (a frame and its shadow pass asked for), the sim still: what the settled
      // picture should already show. A frame the build skipped or owed and didn't draw differs here.
      await p.evaluate(async () => {
        const w = window.woodrail;
        const f0 = w.framesDrawn;
        w.renderer.shadowMap.needsUpdate = true;
        w.invalidate();
        while (w.framesDrawn === f0) await new Promise((r) => requestAnimationFrame(r));
        await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 30000))]);
      });
      const redrawn = `${OUT}/${v.name}-${tag}-redrawn.png`;
      out[v.name].redrawn = { file: redrawn, png: (await p.screenshot({ path: redrawn, timeout: 0, animations: "allow", caret: "initial" })).toString("base64") };
    }
  }
  await ctx.close();
  await server.close();
  return { spots, shots: out };
}

const before = await shoot(BEFORE, "before");
const after = await shoot(AFTER, "after");
const page = await browser.newPage();
const results = { spots: before.spots, views: {} };
/** Pixels differing between two pictures (PNG, base64). */
const differ = (a, b) =>
  page.evaluate(
    async ({ a, b }) => {
      const load = async (b64) => {
        const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const c = new OffscreenCanvas(img.width, img.height);
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0);
        return g.getImageData(0, 0, img.width, img.height).data;
      };
      const [x, y] = await Promise.all([load(a), load(b)]);
      let over24 = 0;
      let over8 = 0;
      let max = 0;
      for (let i = 0; i < x.length; i += 4) {
        const d = Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2]));
        if (d > 24) over24++;
        if (d > 8) over8++;
        if (d > max) max = d;
      }
      const n = x.length / 4;
      return { over24Pct: Math.round((over24 / n) * 100000) / 1000, over8Pct: Math.round((over8 / n) * 100000) / 1000, max };
    },
    { a, b },
  );
for (const v of KEEP_TRAINS ? TRAIN_VIEWS : VIEWS) {
  const a = before.shots[v.name];
  const b = after.shots[v.name];
  const diff = await differ(a.png, b.png);
  if (TRAINS) {
    // (Across two loads the trains stand where each load's first ticks left them: only within one page is it exact.)
    const own = { before: await differ(a.png, a.redrawn.png), after: await differ(b.png, b.redrawn.png) };
    results.views[v.name] = { ...v, settledVsRedrawn: own, files: [a.file, a.redrawn.file, b.file, b.redrawn.file] };
    console.log(`${v.name.padEnd(16)} settled vs redrawn: before >24 ${own.before.over24Pct}% (max ${own.before.max}), after >24 ${own.after.over24Pct}% (max ${own.after.max})`);
    continue;
  }
  results.views[v.name] = { ...v, triangles: { before: a.triangles, after: b.triangles }, pixelsDiffering: diff, files: [a.file, b.file] };
  console.log(`${v.name.padEnd(16)} triangles ${a.triangles} -> ${b.triangles}; pixels differing >24: ${diff.over24Pct}%, >8: ${diff.over8Pct}%, max ${diff.max}`);
}
writeFileSync(`${OUT}/geometry-diff.json`, JSON.stringify(results, null, 1));
await browser.close();
