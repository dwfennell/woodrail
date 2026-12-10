// Heap snapshots between game switches: the late map loaded, then Sandbox and back <rounds> times the player's way (as
// heap-growth.mjs SWITCHES=n), printing what each round leaves and writing rN.heapsnapshot after the rounds named.
// Compare two with tools/perf/heap-split.mjs (what grew: the game's objects or V8's compiled code).
// node tools/perf/switch-snapshots.mjs <root with dist/> <rounds> <rounds to snapshot, e.g. 2,5> <out dir>
import { chromium } from "playwright-core";
import { preview } from "vite";
import { readFileSync, writeFileSync } from "node:fs";
const [root, rounds = "5", snapAt = "2,5", out = "."] = process.argv.slice(2);
const snaps = new Set(snapAt.split(",").filter(Boolean).map(Number));
const server = await preview({ root, preview: { port: 0 }, logLevel: "warn" });
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--enable-precise-memory-info", "--js-flags=--expose-gc"] });
const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, hasTouch: true, isMobile: true });
const page = await ctx.newPage();
await page.addInitScript(() => { localStorage.setItem("woodrail.helpSeen", "1"); localStorage.setItem("woodrail.stats.asked", "1"); });
await page.goto(`${server.resolvedUrls.local[0]}?dev#load=${readFileSync(`tools/perf/maps/late-game.txt`, "utf8").trim()}`);
await page.waitForFunction(() => window.woodrail?.title && window.woodrail.framesDrawn > 3 && document.querySelector("#loading.done") && !window.woodrail.title.shown, null, { timeout: 600000 });
await page.waitForTimeout(20000);
const cdp = await ctx.newCDPSession(page);
const mbOf = (x) => Math.round(((x ?? 0) / 1048576) * 10) / 10;
const look = async (label) => {
  await cdp.send("HeapProfiler.collectGarbage"); await cdp.send("HeapProfiler.collectGarbage");
  const u = await cdp.send("Runtime.getHeapUsage");
  const g = await page.evaluate(() => ({ geometries: window.woodrail.renderer.info.memory.geometries }));
  console.log(JSON.stringify({ at: label, heapMB: mbOf(u.usedSize), arrayBuffersMB: mbOf(u.backingStorageSize), ...g }));
};
const snapshot = async (file) => {
  let chunks = [];
  const h = (e) => chunks.push(e.chunk);
  cdp.on("HeapProfiler.addHeapSnapshotChunk", h);
  await cdp.send("HeapProfiler.enable");
  await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false, captureNumericValue: false });
  cdp.off("HeapProfiler.addHeapSnapshotChunk", h);
  writeFileSync(file, chunks.join("")); chunks = null;
};
const enter = async (mode) => {
  await page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((b) => b.textContent === "Title screen").click());
  await page.waitForFunction(() => window.woodrail.title.shown, null, { timeout: 60000 });
  await page.evaluate((m) => [...document.querySelectorAll(`.title-card.mode-${m} button`)].find((b) => !b.hidden && b.offsetParent && b.classList.contains("primary")).click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()), mode);
  await page.waitForFunction(() => !window.woodrail.title.shown && document.querySelector("#loading.done"), null, { timeout: 600000 });
  await page.evaluate(() => Promise.race([window.woodrail.settled(5), new Promise((r) => setTimeout(r, 60000))]));
  await page.waitForTimeout(5000);
};
await look("loaded");
for (let i = 1; i <= Number(rounds); i++) {
  await enter("sandbox"); await look(`sandbox ${i}`);
  await enter("game"); await look(`game ${i}`);
  if (snaps.has(i)) { await snapshot(`${out}/r${i}.heapsnapshot`); await look(`after snap ${i}`); }
}
await browser.close(); await server.close();
