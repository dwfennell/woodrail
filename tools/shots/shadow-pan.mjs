// A pan, recorded frame by frame, in one or two builds: for changes to how the sun's shadow camera follows the view.
// Paused, the HUD and everything that moves hidden (as geometry-diff.mjs), the phone page (390×844 at DPR 2), the
// warehouse map. Each view (`normal`: 1.2 m over the biggest town; `close`: 450 mm) is panned across the screen in
// `--steps` steps (each `--step` of the shadow camera's radius: a refit, or a shift, every few steps), then back the
// same way, a frame drawn and pictured at every step. Then the view is drawn again in full (every caster: `invalidate`
// and a shadow pass asked for).
//
//   node tools/shots/shadow-pan.mjs --before <dir with dist/> [--after <dir with dist/>] [--out <dir>]
//   [--steps 12] [--step 0.04] [--views normal,close]
//
// For each build and view:
// - **there and back**: each step's picture on the way out against the same view on the way back. The view is the
//   same, so any difference is the shadows having moved under it (shadow swimming: the shadow map's texels landing
//   elsewhere on the ground after a refit) or casters missing from the map.
// - **back vs redrawn**: the last picture against the same view with every caster drawn again: what a pan kept and
//   moved against the whole map drawn afresh.
// - shadow passes by kind over the pan (`ShadowSplit.passes`, where the build has them).
// With two builds, each step's picture in one against the other.
//
// PNGs in <out> (default perf-out/shadow-pan/<view>/<tag>-<out|back>-<k>.png), shadow-pan.json.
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
const AFTER = opt("after", null);
const OUT = opt("out", "perf-out/shadow-pan");
const STEPS = Number(opt("steps", 12));
const STEP = Number(opt("step", 0.04));
const WANT = opt("views", "normal,close").split(",");
const MAP = readFileSync(`${ROOT}/tools/perf/maps/warehouse.txt`, "utf8").trim();
const VIEWS = [
  { name: "normal", dist: 1200, phi: 0.8, theta: 0.6 },
  { name: "close", dist: 450, phi: 0.85, theta: 0.6 },
].filter((v) => WANT.includes(v.name));

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium",
  headless: false,
  args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});

/** Pixels differing between two pictures (PNG buffers): by more than 24 (of 255) in a channel, by more than 8, the most. */
async function differ(page, a, b) {
  return page.evaluate(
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
    { a: a.toString("base64"), b: b.toString("base64") },
  );
}

async function record(root, tag) {
  const server = await preview({ root, preview: { port: 0 }, logLevel: "warn" });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => console.log(tag, "pageerror", e.message));
  await p.clock.setFixedTime(new Date("2026-11-05T10:10:00"));
  await p.addInitScript(() => {
    localStorage.setItem("woodrail.helpSeen", "1");
    localStorage.setItem("woodrail.stats.asked", "1");
    const pause = setInterval(() => {
      if (!window.woodrail) return;
      window.woodrail.paused = true;
      clearInterval(pause);
    }, 2);
  });
  await p.goto(`${server.resolvedUrls.local[0]}?dev#load=${MAP}`);
  await p.waitForFunction(() => window.woodrail?.title?.shown !== undefined, null, { timeout: 300000 });
  await p.evaluate(() => window.woodrail.title.shown && [...document.querySelectorAll(".title-card button")].find((x) => !x.hidden && x.offsetParent && x.classList.contains("primary"))?.click());
  await p.waitForFunction(() => !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 300000 });
  await p.evaluate(() => Promise.race([window.woodrail.settled(5), new Promise((r) => setTimeout(r, 60000))]));
  await p.keyboard.press("Escape");
  await p.addStyleTag({ content: "body > *:not(#scene) { visibility: hidden !important }" });
  if (process.env.DEBUG) console.log(tag, "loaded");
  const town = await p.evaluate(() => {
    const w = window.woodrail;
    w.paused = true;
    w.resolution.frameDrawn = () => null;
    w.resolution.ratio = 2;
    w.renderer.setPixelRatio(2);
    const towns = [...w.landscapeView.land.towns].sort((a, b) => b.houses?.length - a.houses?.length || a.id - b.id);
    return { x: towns[0].centre.x, z: towns[0].centre.z };
  });
  const hide = () =>
    p.evaluate(() => {
      const w = window.woodrail;
      for (const g of [w.trainView.group, w.boats.group, w.roadVehiclesView.group]) if (g) g.visible = false;
    });
  const shot = () => p.screenshot({ timeout: 0, animations: "allow", caret: "initial" });
  const out = {};
  for (const v of VIEWS) {
    mkdirSync(`${OUT}/${v.name}`, { recursive: true });
    if (process.env.DEBUG) console.log(tag, v.name, "view");
    // The view, settled, drawn in full.
    const info = await p.evaluate(
      async ({ v, c }) => {
        const w = window.woodrail;
        w.director.glideTo(new w.camera.position.constructor(c.x, 0, c.z), v.dist, { duration: 0.05, phi: v.phi, theta: v.theta });
        await new Promise((r) => setTimeout(r, 400));
        await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 30000))]);
        const f0 = w.framesDrawn;
        w.renderer.shadowMap.needsUpdate = true;
        w.invalidate();
        while (w.framesDrawn === f0) await new Promise((r) => requestAnimationFrame(r));
        await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 30000))]);
        // Across the screen: the camera's right, on the ground.
        const right = new w.camera.position.constructor().setFromMatrixColumn(w.camera.matrixWorld, 0);
        right.y = 0;
        right.normalize();
        return { radius: w.stage.shadowFit.radius, right: { x: right.x, z: right.z } };
      },
      { v, c: town },
    );
    await hide();
    const d = info.radius * STEP;
    /** The view moved by `k` steps from where it started (target and eye together), a frame drawn, then settled. */
    const at = (k) =>
      p.evaluate(
        async ({ k, d, right }) => {
          const w = window.woodrail;
          if (!w.__panFrom) w.__panFrom = { t: w.controls.target.clone(), p: w.camera.position.clone() };
          const off = new w.camera.position.constructor(right.x * d * k, 0, right.z * d * k);
          const f0 = w.framesDrawn;
          w.controls.target.copy(w.__panFrom.t).add(off);
          w.camera.position.copy(w.__panFrom.p).add(off);
          w.camera.lookAt(w.controls.target);
          w.controls.update?.();
          // (Not moved, at the start: a frame all the same, one that asks for no shadow pass.)
          w.redraw();
          while (w.framesDrawn === f0) await new Promise((r) => requestAnimationFrame(r));
          await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 30000))]);
        },
        { k, d, right: info.right },
      );
    const passes0 = await p.evaluate(() => ({ ...window.woodrail.stage.shadowSplit.passes }));
    const there = [];
    const back = [];
    for (let k = 0; k <= STEPS; k++) {
      await at(k);
      const png = await shot();
      writeFileSync(`${OUT}/${v.name}/${tag}-out-${String(k).padStart(2, "0")}.png`, png);
      there.push(png);
    }
    for (let k = STEPS; k >= 0; k--) {
      await at(k);
      const png = await shot();
      writeFileSync(`${OUT}/${v.name}/${tag}-back-${String(k).padStart(2, "0")}.png`, png);
      back[k] = png;
    }
    const passes1 = await p.evaluate(() => ({ ...window.woodrail.stage.shadowSplit.passes }));
    const passes = Object.fromEntries(Object.entries(passes1).map(([k, n]) => [k, n - (passes0[k] ?? 0)]));
    // The same view, every caster drawn again.
    await p.evaluate(async () => {
      const w = window.woodrail;
      const f0 = w.framesDrawn;
      w.renderer.shadowMap.needsUpdate = true;
      w.invalidate();
      while (w.framesDrawn === f0) await new Promise((r) => requestAnimationFrame(r));
      await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 30000))]);
      w.__panFrom = null;
    });
    const redrawn = await shot();
    writeFileSync(`${OUT}/${v.name}/${tag}-redrawn.png`, redrawn);
    const thereBack = [];
    for (let k = 0; k <= STEPS; k++) thereBack.push(await differ(p, there[k], back[k]));
    const backVsRedrawn = await differ(p, back[0], redrawn);
    out[v.name] = { radius: info.radius, step: d, passes, thereBack, backVsRedrawn, there, back };
    const worst = thereBack.reduce((m, x) => (x.over8Pct > m.over8Pct ? x : m), thereBack[0]);
    console.log(
      `${tag} ${v.name}: radius ${Math.round(info.radius)} mm, step ${Math.round(d)} mm; passes ${JSON.stringify(passes)}; there vs back, worst step: >24 ${worst.over24Pct}%, >8 ${worst.over8Pct}%, max ${worst.max}; steps differing (>8 over 0.01%): ${thereBack.filter((x) => x.over8Pct > 0.01).length}/${thereBack.length}; back vs redrawn: >24 ${backVsRedrawn.over24Pct}%, >8 ${backVsRedrawn.over8Pct}%, max ${backVsRedrawn.max}`,
    );
  }
  await ctx.close();
  await server.close();
  return out;
}

const results = { steps: STEPS, step: STEP, builds: {} };
const a = await record(BEFORE, "before");
results.builds.before = a;
let b = null;
if (AFTER) {
  b = await record(AFTER, "after");
  results.builds.after = b;
  const page = await browser.newPage();
  results.across = {};
  for (const v of VIEWS) {
    const diffs = [];
    for (let k = 0; k <= STEPS; k++) diffs.push(await differ(page, a[v.name].there[k], b[v.name].there[k]));
    results.across[v.name] = diffs;
    const worst = diffs.reduce((m, x) => (x.over8Pct > m.over8Pct ? x : m), diffs[0]);
    console.log(`${v.name}: before vs after, worst step: >24 ${worst.over24Pct}%, >8 ${worst.over8Pct}%, max ${worst.max}`);
  }
}
for (const r of [a, b])
  if (r)
    for (const v of Object.values(r)) {
      delete v.there;
      delete v.back;
    }
writeFileSync(`${OUT}/shadow-pan.json`, JSON.stringify(results, null, 1));
await browser.close();
