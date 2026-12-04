// Signal placing, measured as a player meets it (not a pass/fail suite: a table of hit rates and failure modes, for a
// before-and-after). On the user's map and a simple line, by mouse on desktop pages and by touch on a phone:
//   - taps with the Signal and the One way tools at a grid of screen offsets around joints (straight, curve, by points,
//     by another signal): did a signal land, on the joint nearest the tap, facing which way, or what was said;
//   - drags from the Signals shelf onto joints, straight from the tile with a little shake at the end: the ghost before
//     release, where it went, which way a one-way one faces.
// "Right way" for a one-way signal: the way the map's trains cross that joint (seen by running the sim a while first);
// a joint trains cross both ways (or none) counts either facing.
//
// Usage: node tools/e2e/signal-probe.mjs [--maps user,line] [--views m1440,m1920,t390] [--joints 4] [--out dir]
//   the user's map: docs/agents/reports/2026-11-29-two-platform-conveyor.txt (or --user-map <file>)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { pinClocksIn, stillIndustriesIn } from "../../scripts/e2e/pin-clocks.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? dflt : process.argv[i + 1];
};
const OUT = arg("out", "e2e-out/signal-probe");
const MAPS = arg("maps", "user,line").split(",");
const VIEWS = arg("views", "m1440,m1920,t390").split(",");
const PER_CLASS = Number(arg("joints", "2"));
/** Selection only (`--only-select`): the placing taps and drags skipped. */
const ONLY_SELECT = process.argv.includes("--only-select");
const USER_MAP = arg("user-map", `${ROOT}/docs/agents/reports/2026-11-29-two-platform-conveyor.txt`);
mkdirSync(OUT, { recursive: true });

/** Each page: its size, input, and the camera distances (mm) it's measured at (close, and zoomed out on a desktop). */
const VIEW = {
  m1440: { viewport: { width: 1440, height: 900 }, touch: false, dists: [900, 2200, 4500] },
  m1920: { viewport: { width: 1920, height: 1080 }, touch: false, dists: [2500, 5000] },
  t390: { viewport: { width: 390, height: 844 }, touch: true, dists: [700, 1300, 2200] },
};
/** Tap offsets (screen px) from a joint: rings of 8 at 10, 20, 30 and 40 px, and the joint itself. */
const RINGS = [10, 20, 30, 40];
const OFFSETS = [[0, 0], ...RINGS.flatMap((r) => [0, 1, 2, 3, 4, 5, 6, 7].map((k) => [Math.round(r * Math.cos((k * Math.PI) / 4)), Math.round(r * Math.sin((k * Math.PI) / 4))]))];

const dbg = (...a) => process.env.PROBE_DEBUG && console.log("   ·", ...a);
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5420, strictPort: false }, logLevel: "error" });
await server.listen();
await server.warmupRequest("/src/main.ts");
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
pinClocksIn(b);
stillIndustriesIn(b);

const report = { when: new Date().toISOString(), rings: RINGS, runs: [] };

for (const mapName of MAPS)
  for (const viewName of VIEWS) {
    const view = VIEW[viewName];
    const ctx = await b.newContext(view.touch ? { viewport: view.viewport, deviceScaleFactor: 1, hasTouch: true, isMobile: true } : { viewport: view.viewport, deviceScaleFactor: 1 });
    await ctx.addInitScript((d) => (localStorage.setItem("woodrail.helpSeen", "1"), (window.__dbg = d)), !!process.env.PROBE_DEBUG);
    const p = await ctx.newPage();
    p.on("pageerror", (e) => console.log("pageerror", e.message));
    if (process.env.PROBE_DEBUG) p.on("console", (m) => m.text().startsWith("undo") && console.log("   ·", m.text()));
    const cdp = await ctx.newCDPSession(p);
    const frames = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const touch = (type, x, y, t) => cdp.send("Input.dispatchTouchEvent", { type, timestamp: t, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });

    // ---- open the map --------------------------------------------------------------------------------------------
    if (mapName === "user" && !existsSync(USER_MAP)) {
      console.log(`no user map at ${USER_MAP} (it's on the report's branch): pass --user-map <file>`);
      await ctx.close();
      continue;
    }
    if (mapName === "user") await p.goto(`${PAGE}?dev#load=${readFileSync(USER_MAP, "utf8").trim()}`);
    else await p.goto(PAGE);
    // (A map in the link resumes straight into it: no title.)
    await p.waitForFunction(() => window.woodrail?.title?.shown || (window.woodrail?.mode?.() === "game" && !!document.querySelector("#loading.done")), null, { timeout: 400000 });
    await p.evaluate((fresh) => {
      if (!window.woodrail.title.shown) return;
      const buttons = [...document.querySelectorAll(fresh ? ".title-card.mode-game button" : ".title-card button")];
      buttons.find((x) => !x.hidden && x.offsetParent && x.classList.contains("primary"))?.click();
      (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click());
    }, mapName !== "user");
    await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 400000 });
    await p.evaluate(() => Promise.race([window.woodrail.settled(3), new Promise((r) => setTimeout(r, 20000))]));
    await p.keyboard.press("Escape");
    await p.evaluate(() => document.querySelector(".coach:not([hidden]) .coach-skip")?.click());

    console.log(mapName, viewName, "opened");
    // (Setup, not what's measured: Signals learned; on the line map, a line laid by the game's own pathfinder.)
    const setup = await p.evaluate(async (line) => {
      const w = window.woodrail;
      for (const r of ["switches", "signals", "routes"]) w.learn(r);
      if (!line) return { ok: true };
      const { play } = await import("/src/play/player.ts");
      const { rulesFor } = await import("/src/play/rules.ts");
      const { connectorRef } = await import("/src/track/layout.ts");
      const town = w.world.landscape.towns[0].id;
      const station = w.world.stations.get(town);
      const forest = [...w.world.depots.values()].find((id) => w.layout.getPiece(id)?.type === "depot-forest");
      for (const [i, j] of [[1, 0], [1, 1], [0, 0], [0, 1]]) {
        const r = play(w.world.layout, w.editor(), connectorRef(station, i), connectorRef(forest, j), { blocked: rulesFor(w.world), maxPieces: 80, fiddle: 3 });
        if (r.ok) return { ok: true };
      }
      return { ok: false };
    }, mapName === "line");
    if (!setup.ok) {
      console.log(mapName, viewName, "setup failed");
      await ctx.close();
      continue;
    }

    // ---- the way trains run (a while of the sim, then paused), and the joints to try -----------------------------
    const joints = await p.evaluate(async (perClass) => {
      const w = window.woodrail;
      const { connectorRef, pieceOfRef } = await import("/src/track/layout.ts");
      const { getPieceDef } = await import("/src/track/index.ts");
      const { jointPose, hasRoom } = await import("/src/game/signal-place.ts");
      const L = w.layout;
      // Trains' crossings: the joint end each lead bogie left its piece by.
      const crossed = new Set();
      const last = new Map();
      for (let i = 0; i < 120 * 40; i++) {
        w.sim.tick();
        w.economy.tick();
        w.economy.drainEvents();
        // (As the game's frame does after the sim ran: its traffic log, which way trains cross each joint.)
        w.traffic?.observe(w.sim, w.layout);
        for (const t of w.sim.trains()) {
          for (const bg of [t.bogies[0], t.bogies[t.bogies.length - 1]]) {
            if (!bg) continue;
            const k = `${t.id}:${bg === t.bogies[0] ? 0 : 1}`;
            const was = last.get(k);
            if (was !== undefined && was !== bg.pieceId) {
              const def = getPieceDef(L.getPiece(was)?.type ?? "straight-216", L.getPiece(was)?.flipped);
              for (let c = 0; c < (def?.connectors.length ?? 0); c++) {
                const o = L.joinedConnector(connectorRef(was, c));
                if (o !== -1 && pieceOfRef(o) === bg.pieceId) crossed.add(connectorRef(was, c));
              }
            }
            last.set(k, bg.pieceId);
          }
        }
      }
      w.paused = true;
      // (Trains taken off: a train standing on a joint is not what this measures.)
      const kind = (id) => {
        const pc = L.getPiece(id);
        const def = getPieceDef(pc.type, pc.flipped);
        if (def.isSwitch || def.paths.length > 1) return "points";
        if (pc.type.includes("curve")) return "curve";
        return pc.type.startsWith("straight") ? "straight" : "other";
      };
      const signalled = new Set([...L.signals()].map((m) => m.at));
      const all = [];
      for (const id of L.pieceIds()) {
        const pc = L.getPiece(id);
        const def = getPieceDef(pc.type, pc.flipped);
        for (let c = 0; c < def.connectors.length; c++) {
          const ref = connectorRef(id, c);
          const other = L.joinedConnector(ref);
          if (other === -1 || other < ref) continue;
          const j = jointPose(L, ref) ?? jointPose(L, other);
          if (!j) continue;
          const ka = kind(id);
          const kb = kind(pieceOfRef(other));
          let cls = ka === "points" || kb === "points" ? "points" : ka === "curve" || kb === "curve" ? "curve" : ka === "straight" && kb === "straight" ? "straight" : "other";
          if (signalled.has(ref) || signalled.has(other)) continue;
          // (By another signal: one on a joint of either piece.)
          const nearSig = [...L.signals()].some((m) => pieceOfRef(m.at) === id || pieceOfRef(m.at) === pieceOfRef(other) || pieceOfRef(L.joinedConnector(m.at)) === id || pieceOfRef(L.joinedConnector(m.at)) === pieceOfRef(other));
          if (nearSig && cls !== "points") cls = "by-signal";
          const room = hasRoom(L, ref) || hasRoom(L, other);
          const traffic = crossed.has(ref) && crossed.has(other) ? "both" : crossed.has(ref) ? ref : crossed.has(other) ? other : "none";
          all.push({ ref, other, cls, room, traffic, x: j.x, y: j.y, z: j.z, heading: j.heading });
        }
      }
      // A spread of each class (every n-th), valid ones (room for a post) first.
      const out = [];
      for (const cls of ["straight", "curve", "points", "by-signal"]) {
        const of = all.filter((j) => j.cls === cls && j.room);
        const pickOrder = of.filter((j) => j.traffic !== "none").concat(of.filter((j) => j.traffic === "none"));
        const step = Math.max(1, Math.floor(pickOrder.length / perClass));
        for (let k = 0; k < pickOrder.length && out.filter((o) => o.cls === cls).length < perClass; k += step) out.push(pickOrder[k]);
      }
      window.__allJoints = all;
      for (const t of [...w.sim.trains()]) w.sim.removeTrain(t.id);
      w.invalidate();
      return { picked: out, counts: Object.fromEntries(["straight", "curve", "points", "by-signal", "other"].map((c) => [c, all.filter((j) => j.cls === c).length])), crossed: crossed.size };
    }, PER_CLASS);
    console.log(mapName, viewName, "joints", joints.counts, "crossed", joints.crossed, "picked", joints.picked.length);

    // (Harness, for speed: nothing drawn. What's measured is read from the game's state (marks, its hand's target,
    // the card open), not pixels; SwiftShader's frames were seconds each. The camera's matrices kept, as a draw would.)
    await p.evaluate(() => {
      const w = window.woodrail;
      w.renderer.render = () => w.camera.updateMatrixWorld();
    });
    // (What the game said: toasts and refusals, caught as they're asked for.)
    await p.evaluate(() => {
      const h = window.woodrail.hud;
      window.__said = [];
      for (const k of ["toast", "refuse"]) {
        const f = h[k].bind(h);
        h[k] = (msg, ...rest) => (window.__said.push(msg), f(msg, ...rest));
      }
    });

    const screenOf = (v) =>
      p.evaluate((v) => {
        const w = window.woodrail;
        const c = new w.camera.position.constructor(v.x, v.y, v.z).project(w.camera);
        const r = w.canvas.getBoundingClientRect();
        return [r.left + ((c.x + 1) / 2) * r.width, r.top + ((1 - c.y) / 2) * r.height];
      }, v);
    const glideTo = async (v, dist) => {
      await p.evaluate(([v, dist]) => window.woodrail.director.glideTo(new window.woodrail.controls.target.constructor(v.x, v.y, v.z), dist, { duration: 0.05 }), [v, dist]);
      await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
      await frames();
    };
    const tileAt = async (key) => {
      await p.evaluate(() => {
        if (document.querySelector('.scroller .tray-item[data-key="signal"]')) return;
        const tab = [...document.querySelectorAll(".tray-tab")].find((t) => /track/i.test(t.textContent));
        tab?.click();
      });
      await frames();
      const shelf = await p.evaluate(() => {
        if (document.querySelector('.scroller .tray-item[data-key="signal"]')) return null;
        const g = [...document.querySelectorAll(".scroller .tray-group")].find((b) => b.querySelector(".label")?.textContent === "Signals");
        if (!g) return null;
        g.scrollIntoView({ inline: "center" });
        const r = g.getBoundingClientRect();
        return [r.left + r.width / 2, r.top + r.height / 2];
      });
      if (shelf) {
        if (view.touch) await p.touchscreen.tap(...shelf);
        else await p.mouse.click(...shelf);
        await frames();
      }
      await p.evaluate((key) => document.querySelector(`.scroller .tray-item[data-key="${key}"]`)?.scrollIntoView({ inline: "center" }), key);
      await frames();
      return p.evaluate((key) => {
        const e = document.querySelector(`.scroller .tray-item[data-key="${key}"]`);
        if (!e) return null;
        const r = e.getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
      }, key);
    };
    const tap = async (x, y) => {
      if (view.touch) await p.touchscreen.tap(x, y);
      else await p.mouse.click(x, y);
      await frames();
    };
    const toolOn = async (oneWay) => {
      const key = oneWay ? "signal:one-way" : "signal";
      const want = await p.evaluate((oneWay) => {
        const s = window.woodrail.interaction.signals;
        return s.signalReady && s.signalOneWay === oneWay;
      }, oneWay);
      if (want) return true;
      await p.evaluate(() => window.woodrail.interaction.signals.ready(false));
      const at = await tileAt(key);
      dbg("tile", at);
      if (!at) return false;
      await tap(...at);
      return p.evaluate((oneWay) => window.woodrail.interaction.signals.signalReady && window.woodrail.interaction.signals.signalOneWay === oneWay, oneWay);
    };
    /** Read what a tap or drop did, then take it back (harness: the editor's undo). */
    const outcome = (before, aimed) =>
      p.evaluate(
        ([before, aimed]) => {
          const w = window.woodrail;
          const L = w.layout;
          const added = [...L.signals()].filter((m) => !before.includes(m.id)).map((m) => m.at);
          const said = window.__said.splice(0);
          const turned = said.includes("Turned round");
          const n0 = L.signalCount;
          const st0 = w.editor().undoStack?.length;
          if (added.length > 0 || turned) w.editor().undo();
          if (window.__dbg) console.log("undo", n0, "->", L.signalCount, "stack", st0, "->", w.editor().undoStack?.length, JSON.stringify(added));
          w.hud.hideCards?.();
          return { added, said, turned, joint: added.length === 0 ? null : added.every((a) => a === aimed.ref || a === aimed.other) ? "aimed" : "other" };
        },
        [before, aimed],
      );
    const markIds = () => p.evaluate(() => [...window.woodrail.layout.signals()].map((m) => m.id));
    /** The joint nearest a screen point (all joints on the map), in screen px: what a forgiving snap should give. */
    const nearestJointOnScreen = (x, y) =>
      p.evaluate(
        ([x, y]) => {
          const w = window.woodrail;
          const r = w.canvas.getBoundingClientRect();
          const V = w.camera.position.constructor;
          let best = null;
          for (const j of window.__allJoints) {
            const c = new V(j.x, j.y, j.z).project(w.camera);
            const sx = r.left + ((c.x + 1) / 2) * r.width;
            const sy = r.top + ((1 - c.y) / 2) * r.height;
            const d = Math.hypot(sx - x, sy - y);
            if (!best || d < best.d) best = { d, ref: j.ref, other: j.other };
          }
          return best;
        },
        [x, y],
      );

    const run = { map: mapName, view: viewName, counts: joints.counts, taps: [], drags: [] };
    const t0 = Date.now();
    for (const dist of ONLY_SELECT ? [] : view.dists) {
      for (const j of joints.picked) {
        console.log(`  ${mapName} ${viewName} ${dist} mm: ${j.cls} joint ${j.ref} (${Math.round((Date.now() - t0) / 1000)} s)`);
        await glideTo(j, dist);
        const [sx, sy] = await screenOf(j);
        const [ax, ay] = await screenOf({ x: j.x + Math.cos(j.heading) * 100, y: j.y, z: j.z + Math.sin(j.heading) * 100 });
        const pxPerMm = Math.hypot(ax - sx, ay - sy) / 100;
        // (Track's way across the screen, and square to it.)
        const ux = (ax - sx) / (pxPerMm * 100);
        const uy = (ay - sy) / (pxPerMm * 100);
        for (const oneWay of [false, true]) {
          dbg("tool on", oneWay);
          if (!(await toolOn(oneWay))) {
            console.log("no tool", oneWay);
            continue;
          }
          for (const [gx, gy] of OFFSETS) {
              const x = sx + gx;
              const y = sy + gy;
              const target0 = await p.evaluate(() => window.woodrail.controls.target.toArray());
              dbg("near");
              const near = await nearestJointOnScreen(x, y);
              const before = await markIds();
              dbg("tap", x, y, oneWay && process.env.PROBE_DEBUG ? JSON.stringify(await p.evaluate(([x, y]) => {
                const s = window.woodrail.interaction.signals;
                return { aim: s.aim?.(x, y, "one-way", NaN, NaN, false, true), mode: window.woodrail.interaction.mode.kind, ready: s.signalReady, one: s.signalOneWay };
              }, [x, y])) : "");
              await tap(x, y);
              dbg("outcome", await p.evaluate(() => window.woodrail.interaction.mode.kind));
              const o = await outcome(before, near);
              dbg("got", JSON.stringify(o));
              const target1 = await p.evaluate(() => window.woodrail.controls.target.toArray());
              const panned = Math.hypot(target1[0] - target0[0], target1[2] - target0[2]) > 1;
              const along = gx * ux + gy * uy;
              const across = -gx * uy + gy * ux;
              const facing = !oneWay || o.added.length !== 1 ? null : j.traffic === "both" || j.traffic === "none" ? "any" : o.joint === "aimed" ? (o.added[0] === j.traffic ? "right" : "wrong") : "other";
              if (run.taps.length % 25 === 0) console.log(`    tap ${run.taps.length} (${Math.round((Date.now() - t0) / 1000)} s)`);
              run.taps.push({ dist, cls: j.cls, oneWay, gx, gy, r: Math.hypot(gx, gy), along, across, pxPerMm, nearD: near?.d, added: o.added.length, joint: o.joint, facing, said: o.said[o.said.length - 1] ?? null, panned });
              if (panned) await glideTo(j, dist);
            }
        }
        await p.evaluate(() => window.woodrail.interaction.signals.ready(false));
        // Drags from the shelf: straight from the tile to the joint (lifted on touch), a shake of 2 px at the end.
        for (const oneWay of [false, true]) {
          for (const off of [0, 12, -12]) {
            await glideTo(j, dist);
            const [jx, jy] = await screenOf(j);
            const tx = jx - uy * off;
            const ty = jy + ux * off;
            const from = await tileAt(oneWay ? "signal:one-way" : "signal");
            if (!from) continue;
            const before = await markIds();
            const lift = view.touch ? 56 : 0;
            const N = 14;
            const shake = [
              [2, 0],
              [-1, 2],
            ];
            let held;
            if (view.touch) {
              let t = Date.now() / 1000;
              await touch("touchStart", from[0], from[1], t);
              for (let k = 1; k <= N; k++) await touch("touchMove", from[0] + ((tx - from[0]) * k) / N, from[1] + ((ty + lift - from[1]) * k) / N, (t += 0.03));
              for (const [dx, dy] of shake) await touch("touchMove", tx + dx, ty + lift + dy, (t += 0.03));
              await frames();
              held = await p.evaluate(() => ({ target: window.woodrail.interaction.mode.target ?? -1 }));
              await touch("touchEnd", 0, 0, (t += 0.05));
            } else {
              await p.mouse.move(from[0], from[1]);
              await p.mouse.down();
              for (let k = 1; k <= N; k++) await p.mouse.move(from[0] + ((tx - from[0]) * k) / N, from[1] + ((ty - from[1]) * k) / N);
              for (const [dx, dy] of shake) await p.mouse.move(tx + dx, ty + dy);
              await frames();
              held = await p.evaluate(() => ({ target: window.woodrail.interaction.mode.target ?? -1 }));
              await p.mouse.up();
            }
            await frames();
            const o = await outcome(before, j);
            const facing = !oneWay || o.added.length !== 1 ? null : j.traffic === "both" || j.traffic === "none" ? "any" : o.joint === "aimed" ? (o.added[0] === j.traffic ? "right" : "wrong") : "other";
            run.drags.push({ dist, cls: j.cls, oneWay, off, added: o.added.length, joint: o.joint, facing, heldMatches: o.added.length === 0 ? held.target === -1 : o.added.includes(held.target), said: o.said[o.said.length - 1] ?? null });
          }
        }
      }
    }
    // ---- selection: taps and clicks round placed signals, nothing in hand: did its card open, or what instead ----
    run.picks = [];
    const sigs = await p.evaluate(async () => {
      const w = window.woodrail;
      const L = w.layout;
      const { getPieceDef } = await import("/src/track/index.ts");
      const { pieceOfRef } = await import("/src/track/layout.ts");
      const out = [];
      for (const m of L.signals()) {
        const top = w.marksView.topOf(m.id);
        if (!top) continue;
        const pc = L.getPiece(pieceOfRef(m.at));
        const other = L.getPiece(pieceOfRef(L.joinedConnector(m.at)));
        const pts = [pc, other].some((q) => q && getPieceDef(q.type, q.flipped).paths.length > 1);
        out.push({ id: m.id, top, cls: pts ? "points" : L.signalPartner(m.id) ? "pair" : "one-way" });
      }
      return out;
    });
    const pickSigs = ["pair", "one-way", "points"].flatMap((c) => sigs.filter((x) => x.cls === c).slice(0, PER_CLASS));
    for (const dist of view.dists) {
      for (const sg of pickSigs) {
        // (The post's middle: half its height down from its top.)
        const mid = { x: sg.top.x, y: sg.top.y - 12, z: sg.top.z };
        for (const [gx, gy] of OFFSETS) {
          // (Framed again before each tap: a card opening can move the view, and the next tap aims where it now is.)
          await glideTo(mid, dist);
          const [sx, sy] = await screenOf(mid);
          // (Each tap alone: taps 300 ms and 24 px apart are a double tap, which frames the piece instead. A player's
          // taps at one signal are seconds apart.)
          await p.evaluate(() => (window.woodrail.interaction.clearSelection(), window.woodrail.hud.hideCards?.(), (window.woodrail.interaction.lastTap = null)));
          if (process.env.PROBE_DEBUG) dbg("pick", gx, gy, JSON.stringify(await p.evaluate(([x, y, touch]) => {
            const i = window.woodrail.interaction;
            return { near: i.signals.markNear(x, y, touch), press: i.pick(x, y, touch) };
          }, [sx + gx, sy + gy, view.touch])));
          await tap(sx + gx, sy + gy);
          await p.waitForTimeout(150);
          const got = await p.evaluate((id) => {
            const w = window.woodrail;
            const i = w.interaction;
            const card = document.querySelector(".piece-card:not([hidden]) .piece-title, .piece-card:not([hidden]) h2")?.textContent ?? null;
            const what = i.selectedMark === id ? "this signal" : i.selectedMark !== -1 ? "another signal" : i.selectedPiece !== -1 && i.selectedPiece !== undefined ? "track" : document.querySelector(".train-card:not([hidden]), .engine-card:not([hidden])") ? "a train" : card ? `a card: ${card.slice(0, 30)}` : "nothing";
            i.clearSelection();
            w.hud.hideCards?.();
            return what;
          }, sg.id);
          dbg("got", got);
          run.picks.push({ dist, cls: sg.cls, gx, gy, r: Math.hypot(gx, gy), got });
        }
      }
    }
    report.runs.push(run);
    await ctx.close();
    writeFileSync(`${OUT}/probe.json`, JSON.stringify(report, null, 1));
  }

// ---- the summary ----------------------------------------------------------------------------------------------------
const pct = (n, d) => (d === 0 ? "-" : `${Math.round((100 * n) / d)}%`);
const lines = [];
for (const r of report.runs) {
  lines.push(`\n## ${r.map} · ${r.view}  (joints: ${JSON.stringify(r.counts)})`);
  for (const dist of [...new Set(r.taps.map((t) => t.dist))]) {
    const ts = r.taps.filter((t) => t.dist === dist);
    lines.push(`  camera ${dist} mm (${ts[0]?.pxPerMm.toFixed(2)} px/mm)`);
    for (const oneWay of [false, true]) {
      for (const [lo, hi] of [
        [0, 5],
        [5, 15],
        [15, 25],
        [25, 35],
        [35, 45],
      ]) {
        const s = ts.filter((t) => t.oneWay === oneWay && t.r >= lo && t.r < hi);
        if (s.length === 0) continue;
        const hit = s.filter((t) => t.added > 0 && t.joint === "aimed").length;
        const nearHit = s.filter((t) => t.added > 0).length;
        const wrong = s.filter((t) => t.facing === "wrong").length;
        const facingKnown = s.filter((t) => t.facing === "right" || t.facing === "wrong").length;
        const panned = s.filter((t) => t.panned).length;
        lines.push(`    ${oneWay ? "one-way" : "signal "} r ${lo}-${hi} px: landed ${pct(nearHit, s.length)}, on the aimed joint ${pct(hit, s.length)}${oneWay ? `, wrong way ${wrong}/${facingKnown}` : ""}${panned ? `, panned ${panned}` : ""} (n ${s.length})`);
      }
      const byCls = {};
      for (const t of ts.filter((t) => t.oneWay === oneWay && t.r < 25)) {
        const c = (byCls[t.cls] ??= { n: 0, hit: 0 });
        c.n++;
        if (t.added > 0) c.hit++;
      }
      lines.push(`      within 20 px by class: ${Object.entries(byCls).map(([k, v]) => `${k} ${pct(v.hit, v.n)}`).join(", ")}`);
    }
    const said = {};
    for (const t of ts) if (t.added === 0) said[t.said ?? "(nothing said)"] = (said[t.said ?? "(nothing said)"] ?? 0) + 1;
    lines.push(`    misses said: ${Object.entries(said).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v}× "${k}"`).join("; ")}`);
    const ds = r.drags.filter((d) => d.dist === dist);
    for (const oneWay of [false, true]) {
      const s = ds.filter((d) => d.oneWay === oneWay);
      if (s.length === 0) continue;
      const landed = s.filter((d) => d.added > 0).length;
      const wrong = s.filter((d) => d.facing === "wrong").length;
      const known = s.filter((d) => d.facing === "right" || d.facing === "wrong").length;
      lines.push(`    drag ${oneWay ? "one-way" : "signal "}: landed ${pct(landed, s.length)}, ghost = result ${pct(s.filter((d) => d.heldMatches).length, s.length)}${oneWay ? `, wrong way ${wrong}/${known}` : ""} (n ${s.length})${s.some((d) => d.added === 0) ? `; misses said: ${[...new Set(s.filter((d) => d.added === 0).map((d) => d.said))].join(" | ")}` : ""}`);
    }
  }
}
for (const r of report.runs) {
  if (!r.picks?.length) continue;
  lines.push(`\n## selection · ${r.map} · ${r.view}`);
  for (const dist of [...new Set(r.picks.map((t) => t.dist))]) {
    const ps = r.picks.filter((t) => t.dist === dist);
    for (const [lo, hi] of [[0, 5], [5, 15], [15, 25], [25, 35], [35, 45]]) {
      const s = ps.filter((t) => t.r >= lo && t.r < hi);
      if (s.length === 0) continue;
      const other = {};
      for (const t of s) if (t.got !== "this signal") other[t.got] = (other[t.got] ?? 0) + 1;
      lines.push(`  camera ${dist} mm, r ${lo}-${hi} px: its card ${pct(s.filter((t) => t.got === "this signal").length, s.length)} (n ${s.length})${Object.keys(other).length ? `; instead: ${Object.entries(other).map(([k, v]) => `${v}× ${k}`).join(", ")}` : ""}`);
    }
    const by = {};
    for (const t of ps.filter((t) => t.r < 25)) {
      const c = (by[t.cls] ??= { n: 0, hit: 0 });
      c.n++;
      if (t.got === "this signal") c.hit++;
    }
    lines.push(`    within 20 px by kind: ${Object.entries(by).map(([k, v]) => `${k} ${pct(v.hit, v.n)}`).join(", ")}`);
  }
}
const text = lines.join("\n");
console.log(text);
writeFileSync(`${OUT}/summary.txt`, text);
await b.close();
await server.close();
