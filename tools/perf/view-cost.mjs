// What a drawn frame costs, per view, and who it's spent on: for cutting the graphics cost of a big map.
//
//   npx vite build --minify false --outDir perf-out/b/dist && node tools/perf/view-cost.mjs --root perf-out/b
//   [--map warehouse] [--throttle 4] [--frames 6] [--seconds 20] [--views close,normal,wide,far,running] [--out f.json]
//
// Views (the phone page, 390×844 at DPR 2, the drawing ratio held at 2): `close` (450 mm over the biggest town),
// `normal` (1.2 m over it), `wide` (3.5 m over the track's middle), `far` (9 m), all paused with trains as they stand;
// and `running` (the view the map opens with, the game running at 1×, trains in sight) and `running-far` (the same,
// zoomed out to 95% of the farthest). Gestures, paused, from the opening view, a step every frame drawn (as a phone
// drawing every frame of a finger's move, whatever SwiftShader's frames cost here): `pan` (across the screen, a fiftieth
// of the shadow camera's radius a frame, curving a little), `zoom` (out by 2% a frame, then back in), `--gesture-frames`
// frames each: renderer JS a frame, shadow passes by kind (`ShadowSplit.passes`), and the shadow pass's draws and
// triangles a frame (counted in a second run of the same gesture, the counting's cost kept out of the profile).
//
// For each: one full frame (its shadow pass drawn) counted draw by draw (three's `renderBufferDirect` and `info.update`
// wrapped for that frame only): triangles and draw calls in the shadow pass and the main pass, the programs each uses,
// and both split by owner (the game's views, as `geometry.mjs` and `view-triangles.mjs` name them) and by material.
// Then the renderer's own JS (everything under the frame's `post.render`, CPU throttled, from a CPU profile): per frame
// drawn, by function (self time, top 20), and the main pass (`renderScene`), the shadow pass (three's
// `WebGLShadowMap.render`), the list building (`projectObject`) and matrices (`updateMatrixWorld`) inclusive. Static
// views draw `--frames` full frames (each with its shadow pass, as a change would); the running ones whatever the game
// draws in `--seconds`.
//
// The GPU's own time can't be measured here (SwiftShader draws on the CPU, in the GPU process): triangles, draw calls,
// programs and what's drawn with blending (overdraw) stand in for it.
import { preview } from "vite";
import { chromium } from "playwright-core";
import { readFileSync, writeFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const ROOT = resolve(opt("root", "."));
const MAP = opt("map", "warehouse");
const THROTTLE = Number(opt("throttle", 4));
const FRAMES = Number(opt("frames", 6));
const SECONDS = Number(opt("seconds", 20));
const OUT = opt("out", null);
const WANT = opt("views", "close,normal,wide,far,running,running-far,pan,zoom").split(",");
/** Frames drawn in a gesture (`pan`, `zoom`). */
const GESTURE_FRAMES = Number(opt("gesture-frames", 40));

const STATIC = [
  { name: "close", on: "town", dist: 450, phi: 0.85, theta: 0.6 },
  { name: "normal", on: "town", dist: 1200, phi: 0.8, theta: 0.6 },
  { name: "wide", on: "middle", dist: 3500, phi: 0.7, theta: 0.6 },
  { name: "far", on: "middle", dist: 9000, phi: 0.5, theta: 0.6 },
].filter((v) => WANT.includes(v.name));

const server = await preview({ root: ROOT, preview: { port: 0 }, logLevel: "warn" });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium",
  headless: false,
  args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.clock.setFixedTime(new Date("2026-11-05T10:10:00"));
await page.addInitScript(() => {
  localStorage.setItem("woodrail.helpSeen", "1");
  localStorage.setItem("woodrail.stats.asked", "1");
  const pause = setInterval(() => {
    if (!window.woodrail) return;
    window.woodrail.paused = true;
    clearInterval(pause);
  }, 2);
});
const cdp = await ctx.newCDPSession(page);
const map = readFileSync(`${HERE}/maps/${MAP}.txt`, "utf8").trim();
await page.goto(`${server.resolvedUrls.local[0]}?dev#load=${map}`);
await page.waitForFunction(() => window.woodrail?.title?.shown !== undefined, null, { timeout: 300000 });
await page.evaluate(() => {
  if (!window.woodrail.title.shown) return;
  [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.offsetParent && x.classList.contains("primary"))?.click();
});
await page.waitForFunction(() => !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 300000 });
await page.evaluate((ms) => Promise.race([window.woodrail.trayThumbnailsSaved(), new Promise((r) => setTimeout(r, ms))]), 120000);
await page.keyboard.press("Escape");
await page.evaluate(() => Promise.race([window.woodrail.settled(5), new Promise((r) => setTimeout(r, 60000))]));

// The counting hooks, installed once, on only while `__count.on`.
const spots = await page.evaluate(() => {
  const w = window.woodrail;
  w.paused = true;
  w.resolution.frameDrawn = () => null;
  w.resolution.ratio = 2;
  w.renderer.setPixelRatio(2);
  const r = w.renderer;
  const C = (window.__count = { on: false, pass: "main", obj: null, mat: null, rows: [] });
  // Who owns an object: the game's views and their named groups (as view-triangles.mjs).
  const owners = new Map();
  for (const k of Object.keys(w)) {
    try {
      const v = w[k];
      if (!v || typeof v !== "object") continue;
      if (v.isObject3D) owners.set(v, k);
      for (const kk of Object.keys(v)) if (v[kk]?.isObject3D && !owners.has(v[kk])) owners.set(v[kk], kk === "group" ? k : `${k}.${kk}`);
    } catch {}
  }
  const label = (x) => owners.get(x) ?? (x.name || "");
  const ownerCache = new WeakMap();
  C.owner = (o) => {
    let s = ownerCache.get(o);
    if (s) return s;
    const p = [];
    for (let x = o.parent; x && x !== w.scene; x = x.parent) {
      const l = label(x);
      if (l && p[0] !== l) p.unshift(l);
    }
    if (o.name && !owners.has(o)) p.push(o.name);
    else if (owners.has(o)) p.push(owners.get(o));
    const kind = o.isInstancedMesh ? "Inst" : o.isBatchedMesh ? "Batch" : o.isLine || o.isLineSegments ? "Line" : o.isPoints ? "Points" : o.isSprite ? "Sprite" : "Mesh";
    s = `${p.slice(0, 3).join("/") || "(scene)"} ${kind}`;
    ownerCache.set(o, s);
    return s;
  };
  const rbd = r.renderBufferDirect.bind(r);
  r.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
    if (C.on) {
      C.obj = object;
      C.mat = material;
    }
    return rbd(camera, scene, geometry, material, object, group);
  };
  const upd = r.info.update.bind(r.info);
  r.info.update = (count, mode, inst) => {
    if (C.on && C.obj) {
      const gl = r.getContext();
      const tris = mode === gl.TRIANGLES ? (count / 3) * inst : mode === gl.TRIANGLE_STRIP || mode === gl.TRIANGLE_FAN ? (count - 2) * inst : 0;
      const prog = r.properties.get(C.mat)?.currentProgram?.id ?? -1;
      C.rows.push([C.pass, C.owner(C.obj), C.mat.type + (C.mat.transparent ? "~" : ""), tris, prog, C.mat.transparent ? 1 : 0]);
    }
    return upd(count, mode, inst);
  };
  const sm = r.shadowMap;
  const wrapShadow = () => {
    const sr = sm.render;
    if (sr.__counted) return;
    // (Named, for the CPU profile: the shadow pass is everything under `shadowPass`.)
    const f = function shadowPass(...a) {
      const was = C.pass;
      C.pass = "shadow";
      try {
        return sr(...a);
      } finally {
        C.pass = was;
      }
    };
    f.__counted = true;
    sm.render = f;
  };
  C.wrapShadow = wrapShadow;
  wrapShadow();
  const land = w.landscapeView.land;
  const towns = [...land.towns].sort((a, b) => b.houses?.length - a.houses?.length || a.id - b.id);
  const ps = [...w.layout.pieceIds()].map((id) => w.layout.getPiece(id));
  const mx = ps.reduce((s, q) => s + q.pose.x, 0) / ps.length;
  const mz = ps.reduce((s, q) => s + q.pose.z, 0) / ps.length;
  const t = w.controls.target;
  return { town: { x: towns[0].centre.x, z: towns[0].centre.z }, middle: { x: mx, z: mz }, opening: { x: t.x, z: t.z, dist: w.camera.position.distanceTo(t) } };
});

/** One full frame (a shadow pass drawn) counted draw by draw. */
const countFrame = () =>
  page.evaluate(async () => {
    const w = window.woodrail;
    const C = window.__count;
    C.wrapShadow();
    C.rows = [];
    C.on = true;
    const f0 = w.framesDrawn;
    w.renderer.shadowMap.needsUpdate = true;
    w.invalidate();
    while (w.framesDrawn === f0) await new Promise((r) => requestAnimationFrame(r));
    C.on = false;
    C.obj = null;
    const sum = (pass) => {
      const rows = C.rows.filter((x) => x[0] === pass);
      const by = (k) => {
        const m = new Map();
        for (const x of rows) {
          const e = m.get(x[k]) ?? { calls: 0, tris: 0 };
          e.calls++;
          e.tris += x[3];
          m.set(x[k], e);
        }
        return [...m].sort((a, b) => b[1].tris - a[1].tris).map(([n, e]) => [n, e.calls, Math.round(e.tris / 100) / 10]);
      };
      return {
        calls: rows.length,
        trianglesK: Math.round(rows.reduce((s, x) => s + x[3], 0) / 1000),
        programs: new Set(rows.map((x) => x[4])).size,
        blended: { calls: rows.filter((x) => x[5]).length, trianglesK: Math.round(rows.filter((x) => x[5]).reduce((s, x) => s + x[3], 0) / 1000) },
        byOwner: by(1),
        byMaterial: by(2),
      };
    };
    const info = w.renderer.info;
    return { main: sum("main"), shadow: sum("shadow"), programsLinked: info.programs?.length ?? 0, geometries: info.memory.geometries, textures: info.memory.textures };
  });

const r1 = (x) => Math.round(x * 10) / 10;
/** The renderer's JS in a profile: everything under `post.render` (the first `render` under `Game.frame`). */
function rendererJs(profile, frames) {
  const byId = new Map(profile.nodes.map((x) => [x.id, x]));
  const parent = new Map();
  for (const x of profile.nodes) for (const c of x.children ?? []) parent.set(c, x.id);
  const selfMs = new Map();
  for (let i = 0; i < profile.samples.length; i++) selfMs.set(profile.samples[i], (selfMs.get(profile.samples[i]) ?? 0) + (profile.timeDeltas[i] ?? 0) / 1000);
  const name = (x) => x.callFrame.functionName || "(anonymous)";
  const label = (x) => `${name(x)} ${x.callFrame.url.split("/").pop()}:${x.callFrame.lineNumber + 1}`;
  const self = new Map();
  const incl = { all: 0, frame: 0, renderScene: 0, shadow: 0, projectObject: 0, updateMatrixWorld: 0, renderBufferDirect: 0, setProgram: 0 };
  for (const [id, ms] of selfMs) {
    // The stack, leaf first.
    const stack = [];
    for (let x = id; x !== undefined; x = parent.get(x)) stack.push(byId.get(x));
    const fi = stack.findIndex((x) => name(x) === "frame");
    if (fi >= 0) incl.frame += ms;
    // `post.render`: the `render` nearest under `frame`.
    let ri = -1;
    for (let i = fi - 1; i >= 0; i--)
      if (name(stack[i]) === "render") {
        ri = i;
        break;
      }
    if (fi < 0 || ri < 0) continue;
    incl.all += ms;
    const inner = stack.slice(0, ri + 1);
    const has = (n) => inner.some((x) => name(x) === n);
    if (has("renderScene")) incl.renderScene += ms;
    if (has("shadowPass")) incl.shadow += ms;
    for (const k of ["projectObject", "updateMatrixWorld", "renderBufferDirect", "setProgram"]) if (has(k)) incl[k] += ms;
    const l = label(stack[0]);
    self.set(l, (self.get(l) ?? 0) + ms);
  }
  const per = Object.fromEntries(Object.entries(incl).map(([k, v]) => [k, r1(v / Math.max(1, frames))]));
  const top = [...self].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, v]) => [k, r1(v / Math.max(1, frames))]);
  return { perFrame: per, top };
}

async function profileFrames(fn) {
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: THROTTLE });
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
  await cdp.send("Profiler.start");
  const frames = await fn();
  const { profile } = await cdp.send("Profiler.stop");
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  return { frames, ...rendererJs(profile, frames) };
}

const glide = (c, v) =>
  page.evaluate(
    async ({ c, v }) => {
      const w = window.woodrail;
      w.director.glideTo(new w.camera.position.constructor(c.x, 0, c.z), v.dist, { duration: 0.05, phi: v.phi, theta: v.theta });
      await new Promise((r) => setTimeout(r, 400));
      await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 30000))]);
      // (Far versions asked for as by a camera moving out: nudged a millimetre and back, frame by frame.)
      for (let k = 0; k < 16; k++) {
        const f = w.framesDrawn;
        w.director.glideTo(new w.camera.position.constructor(c.x + (k % 2 === 0 ? 1 : 0), 0, c.z), v.dist, { duration: 0.01, phi: v.phi, theta: v.theta });
        w.invalidate();
        while (w.framesDrawn === f) await new Promise((r) => requestAnimationFrame(r));
      }
      await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 30000))]);
      await new Promise((r) => setTimeout(r, 3000));
      await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 30000))]);
    },
    { c, v },
  );

const results = { map: MAP, root: ROOT, throttle: THROTTLE, views: {} };
const report = (name, res) => {
  results.views[name] = res;
  const f = res.frame;
  console.log(`\n== ${name}: main ${f.main.calls} calls ${f.main.trianglesK}k tris ${f.main.programs} programs (blended ${f.main.blended.calls} calls ${f.main.blended.trianglesK}k); shadow ${f.shadow.calls} calls ${f.shadow.trianglesK}k tris ${f.shadow.programs} programs; programs linked ${f.programsLinked}`);
  console.log(`   renderer JS per frame (${res.js.frames} frames, ${THROTTLE}×):`, JSON.stringify(res.js.perFrame));
  console.log("   main by owner:");
  for (const [k, c, t] of f.main.byOwner.slice(0, 18)) console.log(`     ${String(t).padStart(7)}k ${String(c).padStart(4)}  ${k}`);
  console.log("   shadow by owner:");
  for (const [k, c, t] of f.shadow.byOwner.slice(0, 12)) console.log(`     ${String(t).padStart(7)}k ${String(c).padStart(4)}  ${k}`);
  console.log("   main by material:", f.main.byMaterial.slice(0, 10).map(([k, c, t]) => `${k} ${c}/${t}k`).join(", "));
  console.log("   renderer self (ms/frame):");
  for (const [k, v] of res.js.top) console.log(`     ${String(v).padStart(6)}  ${k}`);
};

for (const v of STATIC) {
  const c = spots[v.on];
  await glide(c, v);
  const frame = await countFrame();
  const js = await profileFrames(() =>
    page.evaluate(async (n) => {
      const w = window.woodrail;
      for (let k = 0; k < n; k++) {
        const f0 = w.framesDrawn;
        w.renderer.shadowMap.needsUpdate = true;
        w.invalidate();
        while (w.framesDrawn === f0) await new Promise((r) => requestAnimationFrame(r));
      }
      return n;
    }, FRAMES),
  );
  report(v.name, { view: v, frame, js });
}

for (const name of ["running", "running-far"].filter((n) => WANT.includes(n))) {
  const o = spots.opening;
  const dist = name === "running" ? o.dist : await page.evaluate(() => window.woodrail.controls.maxDistance * 0.95);
  await page.evaluate(
    async ({ o, dist }) => {
      const w = window.woodrail;
      w.paused = true;
      const t = new w.camera.position.constructor(o.x, 0, o.z);
      const dir = w.camera.position.clone().sub(w.controls.target).normalize();
      w.controls.target.copy(t);
      w.camera.position.copy(t).addScaledVector(dir, dist);
      w.camera.lookAt(t);
      w.controls.update?.();
      w.invalidate();
      await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 30000))]);
    },
    { o, dist },
  );
  await page.evaluate(() => {
    window.woodrail.timeScale = 1;
    window.woodrail.paused = false;
  });
  await page.waitForTimeout(3000);
  const frame = await countFrame();
  const js = await profileFrames(async () => {
    const f0 = await page.evaluate(() => window.woodrail.framesDrawn);
    await page.waitForTimeout(SECONDS * 1000);
    return (await page.evaluate(() => window.woodrail.framesDrawn)) - f0;
  });
  await page.evaluate(() => (window.woodrail.paused = true));
  report(name, { view: { name, dist: Math.round(dist) }, frame, js });
}

for (const name of ["pan", "zoom"].filter((n) => WANT.includes(n))) {
  const o = spots.opening;
  /** The gesture, from the opening view: a step a frame drawn. `count`: the shadow pass's draws counted. */
  const gesture = (count) =>
    page.evaluate(
      async ({ o, name, n, count }) => {
        const w = window.woodrail;
        const C = window.__count;
        w.paused = true;
        const V = w.camera.position.constructor;
        const t0 = new V(o.x, 0, o.z);
        const dir = w.camera.position.clone().sub(w.controls.target).normalize();
        const put = (t, dist) => {
          w.controls.target.copy(t);
          w.camera.position.copy(t).addScaledVector(dir, dist);
          w.camera.lookAt(t);
          w.controls.update?.();
        };
        const frame = async () => {
          const f0 = w.framesDrawn;
          w.invalidate();
          while (w.framesDrawn === f0) await new Promise((r) => requestAnimationFrame(r));
        };
        put(t0, o.dist);
        w.renderer.shadowMap.needsUpdate = true;
        await frame();
        await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 30000))]);
        w.camera.updateMatrixWorld();
        const right = new V().setFromMatrixColumn(w.camera.matrixWorld, 0);
        right.y = 0;
        right.normalize();
        const ahead = new V(-right.z, 0, right.x);
        const radius = w.stage.shadowFit.radius;
        const passes0 = { ...w.stage.shadowSplit.passes };
        const why0 = { ...w.frameWhy };
        if (count) {
          C.wrapShadow();
          C.rows = [];
          C.on = true;
        }
        const f0 = w.framesDrawn;
        for (let k = 1; k <= n; k++) {
          // (Moved, then a frame: the move draws it, as a finger's would, with no shadow pass asked for.)
          const f = w.framesDrawn;
          if (name === "pan") put(t0.clone().addScaledVector(right, radius * 0.02 * k).addScaledVector(ahead, radius * 0.1 * Math.sin(k / 8)), o.dist);
          else put(t0, o.dist * 1.02 ** (k <= n / 2 ? k : n - k));
          while (w.framesDrawn === f) await new Promise((r) => requestAnimationFrame(r));
        }
        const frames = w.framesDrawn - f0;
        C.on = false;
        C.obj = null;
        const passes = Object.fromEntries(Object.entries(w.stage.shadowSplit.passes).map(([k, v]) => [k, v - (passes0[k] ?? 0)]));
        const why = Object.fromEntries(Object.entries(w.frameWhy).map(([k, v]) => [k, v - (why0[k] ?? 0)]));
        const shadowRows = count ? C.rows.filter((x) => x[0] === "shadow") : [];
        return {
          frames,
          passes,
          why,
          shadowCallsPerFrame: count ? Math.round((shadowRows.length / frames) * 10) / 10 : null,
          shadowTrianglesKPerFrame: count ? Math.round(shadowRows.reduce((s, x) => s + x[3], 0) / frames / 100) / 10 : null,
        };
      },
      { o, name, n: GESTURE_FRAMES, count },
    );
  const counted = await gesture(true);
  let info = null;
  const js = await profileFrames(async () => {
    info = await gesture(false);
    return info.frames;
  });
  results.views[name] = { view: { name, frames: GESTURE_FRAMES }, counted, info, js };
  console.log(`\n== ${name}: ${info.frames} frames; shadow passes ${JSON.stringify(info.passes)}; why ${JSON.stringify(info.why)}`);
  console.log(`   shadow pass a frame (counted run: passes ${JSON.stringify(counted.passes)}): ${counted.shadowCallsPerFrame} calls, ${counted.shadowTrianglesKPerFrame}k triangles`);
  console.log(`   renderer JS per frame (${js.frames} frames, ${THROTTLE}×):`, JSON.stringify(js.perFrame));
  console.log("   renderer self (ms/frame):");
  for (const [k, v] of js.top.slice(0, 12)) console.log(`     ${String(v).padStart(6)}  ${k}`);
}

if (OUT) writeFileSync(OUT, JSON.stringify(results, null, 1));
console.log("\nerrors:", errors.length ? errors : "none");
await browser.close();
await server.close();
