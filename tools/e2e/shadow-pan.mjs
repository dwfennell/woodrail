// End-to-end: panning costs a shift of the shadows, not the whole shadow pass, and looks the same (`npm run
// e2e:shadow-pan [-- <out dir>]`). On a phone (412×915, DPR 2.625, touch: the mobile tier, whose shadow map is drawn in
// two parts, `ShadowSplit`), in Game mode, on an older Game map (two-platform-conveyor). The view is dragged across the
// map by a finger, as a player pans, several times over, then back. During the drags: no shadow pass draws every
// caster (`ShadowPass` "all"): the shadow camera moved by whole texels with the view, and its kept depth was moved with
// it (`"shift"`), what came into view drawn over it (`"added"`). After: the picture against the same view with every
// caster drawn again (no shadow missing, none where it shouldn't be, nothing moved), the same; a zoom fits the shadow
// camera afresh (an "all" pass), and the view then still draws nothing.
//
// Harness shortcuts (named; not what's tested): the world held still by the pause flag (a running train draws, and
// moves between the two pictures); a full shadow pass during the drags is allowed for each frame drawn for an
// `invalidate` (something settling on its own after load, on a slow machine), none for the pan; the every-caster redraw is asked for by `invalidate` with a shadow pass, as any
// change to the world asks for it; each drag starts where the game's own press test (`Interaction.pick`) finds nothing, out in
// the country, so it pans.
//
// Usage: npm run e2e:shadow-pan [-- <out dir>]   (default out: e2e-out/shadow-pan). Starts its own dev server.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { pinClocks } from "../../scripts/e2e/pin-clocks.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/shadow-pan";
mkdirSync(OUT, { recursive: true });
const MAP = readFileSync(`${ROOT}/docs/agents/reports/2026-11-29-two-platform-conveyor.txt`, "utf8").trim();

let failures = 0;
const check = (what, ok, detail = "") => {
  if (!ok) failures++;
  console.log(ok ? "PASS" : "FAIL", what, detail);
};

const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5493, strictPort: false }, logLevel: "error" });
await server.listen();
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const errors = [];
try {
  const ctx = await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, hasTouch: true, isMobile: true });
  await pinClocks(ctx);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  await p.addInitScript(() => {
    localStorage.setItem("woodrail.helpSeen", "1");
    localStorage.setItem("woodrail.stats.asked", "1");
  });
  await p.goto(`${PAGE}?map=shadow-pan#load=${encodeURIComponent(MAP)}`);
  await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 240000 });
  const settle = () => p.evaluate(() => Promise.race([window.woodrail.settled(3), new Promise((r) => setTimeout(r, 60000))]));
  await settle();
  await p.keyboard.press("Escape");
  const tier = await p.evaluate(() => {
    const w = window.woodrail;
    w.paused = true;
    return { tier: w.quality.tier, size: w.stage.sun.shadow.mapSize.x };
  });
  check("a phone: the mobile tier, its shadow map drawn in two parts", tier.size <= 2048, JSON.stringify(tier));
  await settle();
  const passes = () => p.evaluate(() => ({ ...window.woodrail.stage.shadowSplit.passes }));
  const since = (a, b) => Object.fromEntries(Object.keys(b).map((k) => [k, b[k] - (a[k] ?? 0)]));
  const fit = () => p.evaluate(() => ({ ...window.woodrail.stage.shadowFit }));
  const target = () => p.evaluate(() => window.woodrail.controls.target.toArray().map(Math.round));

  // A finger's drags across the map, from bare ground (a drag from a piece, a road, a train, a load or a prop picks it up instead: the
  // start found by the game's own press test, `Interaction.pick`), in the upper part of the screen (clear of anything
  // a phone shows over its middle). Each drag's mode is looked at halfway: the view's, not something held.
  const vp = p.viewportSize();
  const modes = new Set();
  const drag = async (dx, dy) => {
    const at = await p.evaluate(
      ({ w0, h0, dx, dy }) => {
        const it = window.woodrail.interaction;
        for (let j = 0; j < 12; j++)
          for (let i = 0; i < 8; i++) {
            const x = w0 * (0.15 + 0.1 * i);
            const y = h0 * (0.12 + 0.04 * j);
            const ok = (px, py) => px > 10 && py > 60 && px < w0 - 10 && py < h0 * 0.6;
            if (ok(x, y) && ok(x + dx, y + dy) && !it.pick(x, y, false) && !it.pick(x, y, true)) return [x, y];
          }
        return null;
      },
      { w0: vp.width, h0: vp.height, dx, dy },
    );
    if (!at) throw new Error("no bare ground to start a drag from");
    const [x, y] = at;
    await p.mouse.move(x, y);
    await p.mouse.down();
    for (let i = 1; i <= 12; i++) {
      await p.mouse.move(x + (dx * i) / 12, y + (dy * i) / 12);
      await p.waitForTimeout(30);
      if (i === 6) modes.add(await p.evaluate(() => window.woodrail.interaction.mode.kind));
    }
    await p.mouse.up();
  };
  // Out in the country (the spot in the map's bounds farthest from its track), where a drag finds bare ground to start
  // from; at the view's own distance and tilt.
  await p.evaluate(async () => {
    const w = window.woodrail;
    const b = w.director.bounds;
    const ps = [...w.layout.pieceIds()].map((id) => w.layout.getPiece(id).pose);
    let best = null;
    for (let i = 1; i < 20; i++)
      for (let j = 1; j < 20; j++) {
        const x = b.x0 + ((b.x1 - b.x0) * i) / 20;
        const z = b.z0 + ((b.z1 - b.z0) * j) / 20;
        const d = Math.min(...ps.map((q) => Math.hypot(q.x - x, q.z - z)));
        if (!best || d > best.d) best = { x, z, d };
      }
    const t = w.controls.target;
    w.director.glideTo(new t.constructor(best.x, 0, best.z), w.camera.position.distanceTo(t), { duration: 0.05 });
    await new Promise((r) => setTimeout(r, 400));
  });
  await settle();
  const start = await target();
  const fit0 = await fit();
  const p0 = await passes();
  const why0 = await p.evaluate(() => ({ ...window.woodrail.frameWhy }));
  for (const [dx, dy] of [[160, 0], [160, 40], [0, 120], [-160, -40], [-160, 0], [0, -120]]) {
    await drag(dx, dy);
    await p.waitForTimeout(200);
  }
  await settle();
  const p1 = await passes();
  const panned = since(p0, p1);
  // (Frames drawn for a change that asks for every caster, `invalidate`: something settling on its own after load, on a
  // slow machine. Each may draw a full pass; the pan none.)
  const asked = await p.evaluate((w0) => window.woodrail.frameWhy.invalidate - w0.invalidate, why0);
  const far = await target();
  const fit1 = await fit();
  // (The drags went out and came back: somewhere along the way the view moved by more than a tenth of the shadow
  // camera's radius, a shift.)
  check("the drags panned the view (nothing picked up)", ![...modes].some((m) => m.startsWith("drag-")) && panned.shift > 0, JSON.stringify({ start, far, modes: [...modes] }));
  check("panning shifted the shadows, kept and moved (no caster drawn again but for a change asking for it)", panned.all <= asked && panned.shift > 0, JSON.stringify({ panned, asked, fit0, fit1 }));

  // The picture now against the same view with every caster drawn again.
  const shot = async (name) => {
    const png = await p.screenshot({ timeout: 300000, animations: "allow", caret: "initial" });
    writeFileSync(`${OUT}/${name}.png`, png);
    return png.toString("base64");
  };
  await p.addStyleTag({ content: "body > *:not(#scene) { visibility: hidden !important }" });
  await p.evaluate(() => window.woodrail.redraw());
  await settle();
  const kept = await shot("panned");
  await p.evaluate(async () => {
    const w = window.woodrail;
    const f0 = w.framesDrawn;
    w.renderer.shadowMap.needsUpdate = true;
    w.invalidate();
    while (w.framesDrawn === f0) await new Promise((r) => requestAnimationFrame(r));
  });
  await settle();
  const redrawn = await shot("redrawn");
  const diff = await p.evaluate(
    async ({ a, b }) => {
      const load = async (b64) => {
        const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const c = new OffscreenCanvas(img.width, img.height);
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0);
        return g.getImageData(0, 0, img.width, img.height).data;
      };
      const [x, y] = await Promise.all([load(a), load(b)]);
      let over = 0;
      let max = 0;
      for (let i = 0; i < x.length; i += 4) {
        const d = Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2]));
        if (d > 24) over++;
        if (d > max) max = d;
      }
      return { over24Pct: Math.round((over / (x.length / 4)) * 100000) / 1000, max };
    },
    { a: kept, b: redrawn },
  );
  check("after the pan, the picture is as with every caster drawn again (no shadow missing or moved)", diff.over24Pct < 0.02, JSON.stringify(diff));

  // A zoom: the shadow camera fitted afresh (every caster drawn), then still.
  const p2 = await passes();
  await p.mouse.move(vp.width / 2, vp.height * 0.3);
  for (let k = 0; k < 4; k++) {
    await p.mouse.wheel(0, 300);
    await p.waitForTimeout(100);
  }
  await settle();
  const zoomed = since(p2, await passes());
  check("a zoom out fits the shadow camera afresh: every caster drawn", zoomed.all > 0, JSON.stringify({ zoomed, fit: await fit() }));
  await p.waitForTimeout(1000);
  const f0 = await p.evaluate(() => window.woodrail.framesDrawn);
  await p.waitForTimeout(3000);
  const idle = (await p.evaluate(() => window.woodrail.framesDrawn)) - f0;
  check("still, 0 frames drawn in 3 s", idle === 0, `${idle} frames`);
  check("no page errors", errors.length === 0, errors.slice(0, 5).join(" | "));
  await ctx.close();
} finally {
  await b.close();
  await server.close();
}
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
