// End-to-end: nothing in the sky zoomed all the way out (`npm run e2e:sky [-- <out dir>]`).
//
// A bug report (2026-12-01, docs/agents/reports/2026-12-01-sky-shapes-zoomed-out.txt and
// docs/agents/shots/sky-shapes-before-user.jpg): "yo there is something still up in the sky at high zoom": huge
// land-coloured shapes (a pale bevelled band, olive-brown faces) between the camera and the map, moving as the view
// zoomed and turned. For each map below, by the dev-only #load= link, the view is pulled out to its limit as a player
// does it (the wheel over the map on a desktop, two-finger pinches on a phone), then turned to four headings at the
// lowest tilt the far view allows; then, as the user had it, an engine's card opened by a tap on it close up (an engine
// whose body is a merged Blender model: its selection shells are made from the parts kept apart, `shellParts`) and the
// view pulled out again with the card open. At each: no mesh, and no instance of an instanced or batched one, stands over the
// land's ceiling or deep under the ground covering more than a sliver of the screen (`skyIntruders`,
// src/render/sky-check.ts); the view is held to the land (its distance and tilt within the far limits:
// `holdFarView`); and once still, no frames are drawn. (The cause, found: a selected train's shells lost their parts'
// place and scale, `shellMatrix` in src/render/train-view.ts, and stood metres across over the zoomed-out view.) Pictures: docs/agents/shots/sky-*.jpg (SHOTS=1 writes them).
//
// Maps: without the summit (a new Sandbox, which has no secrets: every Game map has one, an older save's planned as it
// loads), an older Game map (two-platform-conveyor, its summit planned on load), with it planned on the land for sale
// (the view's room widened to it: research-empty-2), found on the land (summit-halt-not-a-stop), and the user's own.
//
// Usage: npm run e2e:sky [-- <out dir>]   (default out: e2e-out/sky). Each map a group: -- --list, E2E_ONLY=<map,…>.
// Starts its own dev server (on 5491, or the next free port).
import { mkdirSync, readFileSync } from "node:fs";
import { boot, ROOT } from "../../scripts/e2e/lib/boot.mjs";
import { shot } from "../../scripts/e2e/lib/shot.mjs";

// On lib/boot.mjs's defaults: the test clock (the glides and the far view's hold run on the game's own time; each
// check waits for the view at rest), Battery saver on the wide pages (the mobile tier: no ambient occlusion or depth of
// field, a smaller shadow map; the checks look at the meshes in the sky, `skyIntruders`, not at pixels), the phone at
// DPR 1, the clocks held still (this counts idle frames).
const e2e = boot("sky", { out: process.argv[2] });
const { check, suite, OUT } = e2e;
const SHOTS = process.env.SHOTS ? `${ROOT}/docs/agents/shots` : OUT;
mkdirSync(SHOTS, { recursive: true });
const CASES = [
  // (Every Game map has its summit: an older save's is planned as it loads. Sandbox has none: a new one, no trains.)
  { name: "no-summit", sandbox: true, size: "wide" },
  { name: "older-map", map: "2026-11-29-two-platform-conveyor.txt", size: "wide" },
  { name: "summit-for-sale", map: "2026-11-30-research-empty-2.txt", size: "wide" },
  { name: "summit-found", map: "2026-11-30-summit-halt-not-a-stop.txt", size: "phone" },
  { name: "user", map: "2026-12-01-sky-shapes-zoomed-out.txt", size: "phone" },
];
const SIZES = {
  wide: { viewport: { width: 2000, height: 1272 }, touch: false },
  phone: {},
};

/** The view: its distance, tilt (from straight down) and heading, the far limits now, and what's up in the sky. */
const view = (p) =>
  p.evaluate(() => {
    const w = window.woodrail;
    const t = w.controls.target;
    const s = w.camera.position.clone().sub(t);
    const d = s.length();
    return {
      d: Math.round(d),
      phi: +Math.acos(s.y / d).toFixed(3),
      theta: +Math.atan2(s.x, s.z).toFixed(2),
      max: Math.round(w.controls.maxDistance),
      maxPhi: +w.controls.maxPolarAngle.toFixed(3),
      sky: w.skyIntruders().slice(0, 5),
    };
  });

/** Frames drawn while the page is left alone for `ms`. */
const idleFrames = async (p, ms = 3000) => {
  // (After the view's own settling, and a card's last layout frame: then nothing should be drawn.)
  await settle(p);
  await e2e.calm(p);
  await e2e.frames(p);
  const f0 = await p.evaluate(() => window.woodrail.framesDrawn);
  // (The window counted: time is what's measured here.)
  await p.waitForTimeout(ms);
  return (await p.evaluate(() => window.woodrail.framesDrawn)) - f0;
};
/** Wait for the whole scene to come to rest (the frame loop's own settling): before the idle count, the world paused. */
const settle = (p) => e2e.settle(p, 3, 60000);
/**
 * Wait for the view to come to rest: the camera's glide done, the land around made, models fetched. Not the whole
 * scene: on a Game map the trains run in view and it never is (each wait ran out its 60 s).
 */
const viewStill = (p) => e2e.viewStill(p);
/**
 * The camera itself at rest: the view at rest (above), then its position the same over three frames running (at most
 * 30 s). A pinch's or the wheel's zoom eases over frames without a glide, and a distance read mid-ease looked like the
 * limit to `zoomOut` (summit-found stopped at 4000 of 14000).
 */
const cameraStill = async (p) => {
  await viewStill(p);
  await p.evaluate(
    () =>
      new Promise((done) => {
        const w = window.woodrail;
        const end = performance.now() + 30000;
        let last = "";
        let same = 0;
        const look = () => {
          const c = w.camera.position;
          const k = `${c.x.toFixed(1)},${c.y.toFixed(1)},${c.z.toFixed(1)}`;
          same = k === last ? same + 1 : 0;
          last = k;
          if (same >= 3 || performance.now() > end) done();
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      }),
  );
};

/** Out to the limit as a player would: the wheel over the map, or two fingers pinching in, until it goes no further. */
async function zoomOut(p, touch) {
  const vp = p.viewportSize();
  const cdp = touch ? await p.context().newCDPSession(p) : null;
  let last = -1;
  for (let k = 0; k < 40; k++) {
    if (touch) {
      // (Two fingers from 240 px apart to 60 px, high on the map: clear of a card, which on a phone stands over the
      // middle of the screen and takes the touches there. On bare map, the pinch keeps the card open: a press there
      // deselects only on a tap, `Interaction.onUp`.)
      const cx = vp.width / 2;
      const cy = vp.height * 0.2;
      const at = (gap) => [
        { x: cx - gap / 2, y: cy, id: 1 },
        { x: cx + gap / 2, y: cy, id: 2 },
      ];
      // (On open map, as a player pinches: a toast (a game tip) standing where the fingers go took the pinch, and two
      // pinches that moved nothing looked like the limit (summit-found, 4000 of 14000). Waited for, at most 30 s.)
      await e2e.until(p, (pts) => pts.every(({ x, y }) => document.elementFromPoint(x, y)?.tagName === "CANVAS"), at(240), 30000);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(240) });
      for (let g = 220; g >= 60; g -= 20) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(g) });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else {
      await p.mouse.move(vp.width / 2, vp.height * 0.45);
      for (let n = 0; n < 4; n++) await p.mouse.wheel(0, 400);
    }
    await cameraStill(p);
    const v = await view(p);
    if (v.d >= v.max * 0.98 || v.d === last) return v;
    last = v.d;
  }
  return view(p);
}

/**
 * Turned to `theta`, tilted as low as asked (the near view's limit, 1.42): set on the camera as a drag would leave it,
 * and the frame holds it to the far view's limits (named shortcut: a drag's own steps are the e2e:touch suite's).
 */
const turn = (p, theta) =>
  p.evaluate((theta) => {
    const w = window.woodrail;
    const t = w.controls.target;
    const d = w.camera.position.distanceTo(t);
    w.camera.position.set(t.x + d * Math.sin(1.42) * Math.sin(theta), t.y + d * Math.cos(1.42), t.z + d * Math.sin(1.42) * Math.cos(theta));
    w.invalidate();
  }, theta);

for (const c of CASES)
  suite.add(c.name, async () => {
    const p = await e2e.page({ ...SIZES[c.size], goto: false });
    const ctx = p.context();
    // (Closed however the group ends: a group that throws leaves no page behind for the next.)
    try {
    if (c.sandbox) {
      await p.goto(`${await e2e.url()}?map=${c.name}`);
      await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
      await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-sandbox button")].find((x) => !x.hidden && x.classList.contains("primary")).click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
    } else {
      const text = readFileSync(`${ROOT}/docs/agents/reports/${c.map}`, "utf8").trim();
      await p.goto(`${await e2e.url()}?map=${c.name}#load=${encodeURIComponent(text)}`);
    }
    const mode = c.sandbox ? "sandbox" : "game";
    await p.waitForFunction((mode) => window.woodrail?.mode?.() === mode && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), mode, { timeout: 240000 });
    await viewStill(p);
    await p.keyboard.press("Escape");
    const summit = await p.evaluate(async () => {
      const { summitPoint } = await import("/src/game/world.ts");
      return summitPoint(window.woodrail.landscape);
    });
    const out = await zoomOut(p, c.size === "phone");
    check(`${c.name} (${c.size}${summit ? ", summit at " + [summit.x, summit.z].map(Math.round) : ", no summit"}): pulled out to the limit, nothing in the sky`, out.d >= out.max * 0.98 && out.sky.length === 0, JSON.stringify(out));
    for (const theta of [0.6, 2.2, 3.8, 5.4]) {
      await turn(p, theta);
      await cameraStill(p);
      const v = await view(p);
      check(`${c.name}: turned to ${theta}, as low as it goes: held to the far view, nothing in the sky`, v.d <= v.max + 1 && v.phi <= v.maxPhi + 0.01 && v.sky.length === 0, JSON.stringify(v));
    }
    // An engine's card opened as a player does it, close up: a tap on the engine (one drawn from a Blender model, its
    // paint merged), and out again with the card open.
    const engine = await p.evaluate(() => {
      const w = window.woodrail;
      // (Harness shortcut, not what's tested: the world held still before the view goes to the engine, so it's where
      // the glide ends when it's tapped. On the test clock a train runs on a long way while the camera glides.)
      w.paused = true;
      const ids = [...w.sim.trainIds()].flatMap((t) => w.sim.getTrain(t).cars.filter((c) => c.kind === "engine").map((c) => c.id));
      const id = ids.find((i) => w.trainView.carObject(i)?.getObjectByName("paint")?.userData.shellParts) ?? ids[0] ?? -1;
      const o = id === -1 ? null : w.trainView.carObject(id);
      if (!o) return null;
      const v = o.getWorldPosition(w.camera.position.clone());
      w.director.glideTo(v.clone().setY(0), 900, { duration: 0.2, inRoom: true });
      return { id, merged: !!o.getObjectByName("paint")?.userData.shellParts };
    });
    if (c.sandbox) check(`${c.name}: a new Sandbox, no summit and no trains (no card to open)`, !summit && !engine, JSON.stringify({ summit, engine }));
    else if (engine) {
      await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 60000 }).catch(() => {});
      // (Paused above, as the pause button does: the engine stays where it's seen on a slow headless frame.)
      await settle(p);
      // (Tapped again, aimed afresh, if its card didn't open, as a player taps again when nothing happens: a phone's tap
      // was once lost on a slow frame with the world paused and the view at rest. At most three taps.)
      let open = false;
      for (let attempt = 0; attempt < 3 && !open; attempt++) {
        await cameraStill(p);
        const at = await p.evaluate((id) => {
          const w = window.woodrail;
          const o = w.trainView.carObject(id);
          const v = o.getWorldPosition(w.camera.position.clone());
          v.y += 20;
          const c = v.project(w.camera);
          const r = w.canvas.getBoundingClientRect();
          return [r.left + ((c.x + 1) / 2) * r.width, r.top + ((1 - c.y) / 2) * r.height];
        }, engine.id);
        if (c.size === "phone") await p.touchscreen.tap(at[0], at[1]);
        else await p.mouse.click(at[0], at[1]);
        open = await p.waitForFunction(() => window.woodrail.hud.engineCardOpen, null, { timeout: 10000 }).then(() => true, () => false);
      }
      check(`${c.name}: an engine's card opened by a tap on it${engine.merged ? " (a merged Blender model)" : ""}`, open, JSON.stringify(engine));
      const far = await zoomOut(p, c.size === "phone");
      const still = await p.evaluate(() => window.woodrail.hud.engineCardOpen);
      check(`${c.name}: its card open, pulled out to the limit: nothing in the sky (its train's selection shells its own size)`, still && far.d >= far.max * 0.98 && far.sky.length === 0, JSON.stringify(far));
    } else check(`${c.name}: an engine to open the card of`, false);
    const idle = await idleFrames(p);
    check(`${c.name}: still, 0 frames drawn in 3 s`, idle === 0, `${idle} frames`);
    await shot(p, `${SHOTS}/sky-${c.name}-${c.size}.jpg`, { type: "jpeg", quality: 70, timeout: 300000 });
    } finally {
      await ctx.close();
    }
  }, { about: `${c.size}${c.sandbox ? ", a new Sandbox" : `, ${c.map}`}` });
await e2e.finish();
