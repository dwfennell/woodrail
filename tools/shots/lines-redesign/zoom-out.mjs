// Zoomed far out with a line's sheet open (a bug report, 2026-11-29: "zoomed out far enough this looks odd": the map
// small in a corner, most of the screen haze and the countryside beyond the land). The sheet, then the view out to the
// zoom limit (the wheel over the map on a desktop; a pinch's limit on a phone), pushed to the land's corner, tilted to
// the horizon: the far view is held to the table (`heldBounds`, `maxPolarFor`, `landMaxDistance` in
// src/game/camera-director.ts). Pictures: docs/agents/shots/zoom-out-*.jpg.
//
// Usage: SCENES=zoom-out.mjs SIZE=wide node tools/shots/lines-redesign/stage.mjs <out dir>   (SIZE=phone: 390×844)
import { clearToasts, look } from "./scenes.mjs";

const SIZES = ["phone", "wide"];
const state = (p) =>
  p.evaluate(() => {
    const w = window.woodrail;
    const t = w.controls.target;
    const s = w.camera.position.clone().sub(t);
    return { d: Math.round(s.length()), phi: +Math.acos(s.y / s.length()).toFixed(2), t: [t.x, t.z].map(Math.round), max: Math.round(w.controls.maxDistance) };
  });
const phone = (p) => p.evaluate(() => innerWidth < 500);

export default [
  {
    name: "zoom-out-sheet",
    size: SIZES,
    async run(p, s) {
      await look(p, s);
      await p.evaluate((id) => window.woodrail.lines.open(id), s.red);
      await p.waitForTimeout(1500);
      await clearToasts(p);
    },
  },
  {
    name: "zoom-out-limit",
    size: SIZES,
    async run(p) {
      if (await phone(p)) {
        // (A pinch out, as far as the touch camera's limits let it: past the limit, the frame clamps it.)
        await p.evaluate(() => {
          const w = window.woodrail;
          const t = w.controls.target;
          w.camera.position.sub(t).setLength(40000).add(t);
          w.invalidate();
        });
      } else {
        for (let k = 0; k < 24; k++) {
          await p.mouse.move(800, 600);
          await p.mouse.wheel(0, 400);
          await p.waitForTimeout(40);
        }
      }
      await p.waitForTimeout(1800);
      console.log("limit", JSON.stringify(await state(p)));
    },
  },
  {
    name: "zoom-out-corner",
    size: SIZES,
    async run(p) {
      // Pushed far past the land's corner, as a drag would: the frame holds the look-at point in.
      await p.evaluate(() => {
        const w = window.woodrail;
        const t = w.controls.target;
        const d = t.clone().set(-1e5 - t.x, 0, -1e5 - t.z);
        t.add(d);
        w.camera.position.add(d);
        w.invalidate();
      });
      await p.waitForTimeout(1800);
      console.log("corner", JSON.stringify(await state(p)));
    },
  },
  {
    name: "zoom-out-tilt",
    size: SIZES,
    async run(p) {
      // Tilted to the horizon (the close view's limit): far out, held steeper.
      await p.evaluate(() => {
        const w = window.woodrail;
        const t = w.controls.target;
        const v = w.camera.position.clone().sub(t);
        const len = v.length();
        const k = (len * Math.sin(1.42)) / Math.hypot(v.x, v.z);
        v.set(v.x * k, len * Math.cos(1.42), v.z * k);
        w.camera.position.copy(t).add(v);
        w.invalidate();
      });
      await p.waitForTimeout(1800);
      const f0 = await p.evaluate(() => window.woodrail.framesDrawn);
      await p.waitForTimeout(3000);
      console.log("tilt", JSON.stringify(await state(p)), "idle frames in 3 s:", (await p.evaluate(() => window.woodrail.framesDrawn)) - f0);
    },
  },
];
