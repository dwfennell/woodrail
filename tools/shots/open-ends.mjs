// Pictures of raised track's end piers over lower lines (`openEnds`, src/track/open-ends.ts): where two bridges meet
// over a line below, neither puts a column down onto it. Scenes: a line on a stone viaduct over a river with a line of
// bridges two levels above it, their joint over it (a player's layout, 2026-11-29); bridges two levels up meeting over
// a line on the ground square on, and at 45°; curved bridges meeting over one. Built by the editor (a harness
// shortcut, for looking, not testing) on flat open ground (each spot checked by the game's own track rules).
//
// Usage: node tools/shots/open-ends.mjs [<out dir>] [--prefix=open-ends]   (default out: e2e-out/open-ends)
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith("--")) ?? "e2e-out/open-ends";
const PREFIX = args.find((a) => a.startsWith("--prefix="))?.slice(9) ?? "open-ends";
mkdirSync(OUT, { recursive: true });
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5391, strictPort: false }, logLevel: "error" });
await server.listen();
const PAGE = server.resolvedUrls.local[0].replace(/\/$/, "");
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const p = await b.newPage({ viewport: { width: 1000, height: 720 } });
// (The HUD and tray hidden for the pictures: the track is what's looked at.)
const hideHud = () =>
  p.evaluate(() => {
    // Everything but the canvas and what holds it.
    const keep = new Set();
    for (let e = window.woodrail.canvas; e; e = e.parentElement) keep.add(e);
    for (const e of keep) for (const c of e.parentElement?.children ?? []) if (!keep.has(c)) c.style.visibility = "hidden";
  });
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});
await p.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
const snap = (name) => p.screenshot({ path: `${OUT}/${PREFIX}-${name}`, type: "jpeg", quality: 85, timeout: 180000 }).catch((e) => console.log(`(no picture ${name}: ${e.message.split("\n")[0]})`));
const settle = () => p.evaluate(() => Promise.race([window.woodrail.settled(3), new Promise((r) => setTimeout(r, 30000))]));
await p.goto(`${PAGE}/#seed-24`);
await p.waitForFunction(() => !!window.woodrail && document.querySelector(".title-card.mode-sandbox .title-buttons .primary") !== null, null, { timeout: 240000 });
await p.evaluate(() => document.querySelector(".title-card.mode-sandbox .title-buttons .primary").click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
await p.waitForFunction(() => window.woodrail?.mode?.() === "sandbox" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 180000 });
await settle();
await p.keyboard.press("Escape");
await p.evaluate(() => document.querySelector(".coach:not([hidden]) .coach-skip")?.click());

const H = 48;
const D = Math.SQRT1_2;
/** A row of pieces along a heading from a start, each `len` long: their poses. */
const row = (type, x, z, heading, n, len, y) => Array.from({ length: n }, (_, k) => ({ type, pose: { x: x + Math.cos(heading) * len * k, z: z + Math.sin(heading) * len * k, heading }, y }));

// Each scene relative to its joint at (0, 0): the lower line, then the upper, and where to look from.
const SCENES = {
  // A player's layout: the lower line a level up on a stone viaduct (and straights on risers' height either side), a
  // line of bridges three levels up across it, two of them meeting right over it.
  layout: {
    pieces: [
      ...row("viaduct", 0, -216, Math.PI / 2, 1, 432, H),
      ...row("bridge", -432, 0, 0, 4, 216, 3 * H),
    ],
    from: [0.9, 0.62, 0.75],
    dist: 640,
    atY: 70,
  },
  square: {
    pieces: [...row("straight-216", 0, -324, Math.PI / 2, 3, 216, 0), ...row("bridge", -432, 0, 0, 4, 216, 2 * H)],
    from: [0.85, 0.5, 0.8],
    dist: 560,
    atY: 40,
  },
  diagonal: {
    pieces: [...row("straight-216", -324 * D, -324 * D, Math.PI / 4, 3, 216, 0), ...row("bridge", -432, 0, 0, 4, 216, 2 * H)],
    from: [0.3, 0.5, 1],
    dist: 560,
    atY: 40,
  },
  curve: {
    // Two curved bridges meeting over the line: the first ends at the joint facing +x, the second goes on from it.
    curve: true,
    pieces: [...row("straight-216", 0, -324, Math.PI / 2, 3, 216, 0)],
    from: [-0.35, 0.55, -1],
    dist: 600,
    atY: 40,
  },
};

// Flat, open ground: a block of straights round the joint, all passing the rules. Each scene is built there in turn,
// photographed, and taken up again.
const spot = await p.evaluate(async () => {
  const w = window.woodrail;
  const { trackBlock } = await import("/src/game/track-rules.ts");
  const rules = w.interaction.rules;
  const t = w.controls.target;
  for (let d = 0; d < 16000; d += 72) {
    for (let a = 0; a < Math.max(1, Math.round(d / 72) * 6); a++) {
      const X = Math.round((t.x + d * Math.cos(a)) / 18) * 18;
      const Z = Math.round((t.z + d * Math.sin(a)) / 18) * 18;
      let ok = true;
      for (let gx = -432; gx <= 432 && ok; gx += 216) for (let gz = -324; gz <= 324 && ok; gz += 108) ok = trackBlock(rules, "straight-216", false, { x: X + gx - 108, z: Z + gz, heading: 0 }, 0, -1) === null;
      if (ok) return { X, Z };
    }
  }
  return null;
});
if (!spot) throw new Error("no open ground");
await hideHud();

for (const [name, scene] of Object.entries(SCENES)) {
  const at = await p.evaluate(
    async ({ scene, X, Z }) => {
      const w = window.woodrail;
      const { getPieceDef } = await import("/src/track/pieces.ts");
      const ids = scene.pieces.map((q) => w.editor().place(q.type, { x: X + q.pose.x, z: Z + q.pose.z, heading: q.pose.heading }, q.y, false));
      if (scene.curve) {
        // A curved bridge whose far end is at the joint, facing +x, and one on from it: their ends meet over the line.
        const k1 = getPieceDef("bridge-curve", false).connectors[1].pose;
        const h = -k1.heading;
        const c = Math.cos(h);
        const s = Math.sin(h);
        ids.push(w.editor().place("bridge-curve", { x: X - (k1.x * c - k1.z * s), z: Z - (k1.x * s + k1.z * c), heading: h }, 2 * 48, false));
        ids.push(w.editor().place("bridge-curve", { x: X, z: Z, heading: 0 }, 2 * 48, false));
      }
      return { ids, open: ids.map((id) => (id >= 0 && w.openEndsOf ? w.openEndsOf(w.layout.getPiece(id), id) : null)) };
    },
    { scene, ...spot },
  );
  console.log(name, JSON.stringify(at));
  await p.evaluate(
    ({ X, Z, from, dist, atY }) => {
      const w = window.woodrail;
      const V = w.camera.position.constructor;
      const c = new V(X, atY, Z);
      w.controls.target.copy(c);
      w.camera.position.copy(c.clone().add(new V(...from).normalize().multiplyScalar(dist)));
      w.camera.lookAt(c);
      w.controls.update?.();
      w.invalidate?.();
    },
    { ...spot, from: scene.from, dist: scene.dist, atY: scene.atY },
  );
  await settle();
  await p.waitForTimeout(800);
  await settle();
  await snap(`${name}.jpg`);
  await p.evaluate((ids) => {
    for (const id of [...ids].reverse()) if (id >= 0) window.woodrail.editor().remove(id);
  }, at.ids);
}
console.log(errors.length ? `errors:\n${errors.join("\n")}` : "no page errors");
await b.close();
await server.close();
