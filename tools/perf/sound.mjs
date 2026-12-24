// The sound of the built game, as a player gets it: what it costs, and what it sounds like. After `npm run build`:
//   CHROMIUM_PATH=… node tools/perf/sound.mjs [--dist dist] [--map tools/perf/maps/late-game.txt] [--secs 12] [--cpu] [--rec out.webm] [--view town|river|far|train]
// The page is told it isn't automated (or the game would fetch and play nothing); the browser itself is muted, so nothing
// reaches the speakers. `--cpu` compares sound on, sound off and paused (CPU of the browser's processes, from `ps`: Mac
// or Linux); `--rec` records what the game sends out.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { chromium } from "playwright-core";

const arg = (name, or) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : or);
const DIST = arg("dist", "dist");
const SECS = Number(arg("secs", 12));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".m4a": "audio/mp4", ".wav": "audio/wav", ".json": "application/json", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".wasm": "application/wasm" };
const server = createServer((q, r) => {
  const path = normalize(decodeURIComponent(new URL(q.url, "http://x").pathname)).replace(/^\/$/, "/index.html");
  try {
    const body = readFileSync(join(DIST, path));
    r.setHeader("content-type", TYPES[extname(path)] ?? "application/octet-stream");
    r.end(body);
  } catch {
    r.statusCode = 404;
    r.end();
  }
});
await new Promise((done) => server.listen(0, done));

const profile = mkdtempSync(join(tmpdir(), "woodrail-sound-"));
const b = await chromium.launchPersistentContext(profile, { executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium", args: ["--mute-audio"], viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
const page = await b.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("response", (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
await page.addInitScript(() => {
  Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false });
  for (const k of ["woodrail.helpSeen", "woodrail.stats.asked"]) localStorage.setItem(k, "1");
  // Everything sent out is also sent to a recorder.
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to === this.context.destination) {
      window.__ctx = this.context;
      window.__out = this.context.createMediaStreamDestination();
      connect.call(this, window.__out);
    }
    return connect.call(this, to, ...rest);
  };
});
await page.goto(`http://localhost:${server.address().port}/?dev#load=${readFileSync(arg("map", "tools/perf/maps/late-game.txt"), "utf8").trim()}`);
await page.waitForFunction(() => window.woodrail?.title && !window.woodrail.title.shown && document.querySelector("#loading.done"), null, { timeout: 60000 });
const view = arg("view", "town");
await page.evaluate((view) => {
  const w = window.woodrail;
  const { grid, towns } = w.landscape;
  const river = [...grid.surface].findIndex((s) => s === 1);
  const c = towns[0].centre;
  const at = view === "river" && river !== -1 ? { x: grid.centreX(grid.colOf(river)), z: grid.centreZ(grid.rowOf(river)) } : c;
  w.director.glideTo(new w.camera.position.constructor(at.x, 0, at.z), view === "far" ? 9000 : 1500, { duration: 0.1 });
  w.paused = false;
  // (With a train: the camera goes along with the first one running.)
  if (view === "train") {
    let id = -1;
    setInterval(() => {
      const t = w.sim.getTrain(id);
      const go = t && t.speed > 5 ? t : [...w.sim.trains()].find((x) => x.speed > 20);
      if (!go) return;
      id = go.id;
      w.director.glideTo(new w.camera.position.constructor(go.world[0].x, 0, go.world[0].z), 1100, { duration: 1 });
    }, 1000);
  }
}, view);
await page.waitForTimeout(500);
await page.touchscreen.tap(3, 420); // a gesture starts the sound
await page.keyboard.press("Escape"); // (whatever it opened)
await page.waitForTimeout(4000);
const state = () => page.evaluate(() => window.__ctx?.state ?? "no context");

if (process.argv.includes("--cpu")) {
  const secs = (t) => t.split(/[:-]/).reduce((s, x) => s * 60 + Number(x), 0);
  const used = () => {
    const sum = { all: 0, audio: 0 };
    for (const line of execFileSync("ps", ["-axo", "time=,command="], { encoding: "utf8", maxBuffer: 1 << 26 }).split("\n")) {
      if (!line.includes(profile)) continue;
      const t = secs(line.trim().split(/\s+/)[0]);
      sum.all += t;
      if (line.includes("AudioService")) sum.audio += t;
    }
    return sum;
  };
  const measure = async (name) => {
    await page.waitForTimeout(9000); // (faded, and the context asleep if it's going to)
    const a = used();
    await page.waitForTimeout(SECS * 1000);
    const z = used();
    const pct = (k) => `${(((z[k] - a[k]) / SECS) * 100).toFixed(1)}%`;
    console.log(`${name.padEnd(9)} browser ${pct("all").padStart(6)} of a core, its audio process ${pct("audio").padStart(5)}, context ${await state()}`);
  };
  await measure("sound on");
  await page.evaluate(() => window.woodrail.audio.setMuted(true));
  await measure("sound off");
  await page.evaluate(() => (window.woodrail.audio.setMuted(false), (window.woodrail.paused = true)));
  await measure("paused");
  await page.evaluate(() => (window.woodrail.paused = false));
}
const rec = arg("rec");
if (rec) {
  const data = await page.evaluate(async (ms) => {
    const r = new MediaRecorder(window.__out.stream, { audioBitsPerSecond: 128000 });
    const parts = [];
    r.ondataavailable = (e) => parts.push(e.data);
    r.start();
    await new Promise((d) => setTimeout(d, ms));
    await new Promise((d) => ((r.onstop = d), r.stop()));
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
    let s = "";
    for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(s);
  }, SECS * 1000);
  writeFileSync(rec, Buffer.from(data, "base64"));
}
console.log("sounds fetched", await page.evaluate(() => performance.getEntriesByType("resource").filter((e) => e.name.includes("/sounds/")).length), "errors", errors.length ? errors : "none");
if (arg("shot")) await page.screenshot({ path: arg("shot") });
await b.close();
server.close();
rmSync(profile, { recursive: true, force: true });
