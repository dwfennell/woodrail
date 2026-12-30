// A smoke run in Playwright's WebKit, Safari's engine (`npm run e2e:webkit`; review T10: every suite ran Chromium, and
// the game is played on iPhones). Small on purpose: does the game boot, take a player's clicks and taps, run a train,
// open a card, and keep a save, in WebKit? (What breaks only in Safari, a missing API or a WebGL difference, breaks here.)
//   sandbox  1200×800, a mouse (Safari on a Mac): a new Sandbox; two straights from the tray laid by click-and-click,
//            joined to a station's free end; an engine from the Trains tab clicked onto the station's track; a click on
//            it opens its card; Go, and it runs (along the track); a reload and Continue: the track and the train kept.
//   phone    390×844, touch, an iPhone's page: Game mode from the title; a tap on Research opens the board, a tap on the
//            goals' button opens them and News by its tab; 0 frames drawn idle; a reload and Continue, back in Game mode.
// WebKit has no CDP, so nothing here drags by touch (lib/fast.mjs's moves): the tray's "click, then click the map" lays
// and places. `E2E_BROWSER=chromium` runs the same in Chromium (to tell WebKit's breakage from the suite's own).
// CI installs WebKit and its system packages only on the shard that runs this (.github/workflows/e2e.yml, `webkit`).
//
// Usage: npm run e2e:webkit [-- <out dir>]   (default out: e2e-out/webkit)
import { boot } from "./lib/boot.mjs";

// On lib/boot.mjs's defaults (the test clock, Battery saver, DPR 1, the clocks held still), in WebKit.
const e2e = boot("webkit", { out: process.argv[2], browser: process.env.E2E_BROWSER ?? "webkit" });
const { check, suite } = e2e;

/** A world point's place on screen (CSS px). */
const onScreen = (p, pt) =>
  p.evaluate(({ x, y, z }) => {
    const w = window.woodrail;
    const v = new w.camera.position.constructor(x, y, z).project(w.camera);
    const r = w.canvas.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  }, pt);

/** Into Sandbox from the title (its first button: a new Sandbox, or Continue), in play with the tray up. */
async function intoSandbox(p) {
  await e2e.titleShown(p);
  await p.evaluate(() => document.querySelector(".title-card.mode-sandbox .title-buttons .primary").click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
  await e2e.inPlay(p, "sandbox");
  await e2e.until(p, () => !!document.querySelector(".tray .scroller .tray-item"), null, 60000);
  await e2e.viewStill(p);
}

/** Click (the mouse) the middle of the first visible element matching `selector`, `text` in it if given. */
const click = (p, selector, text) => e2e.tap(p, selector, text);

const sandbox = async () => {
  const p = await e2e.page({ desktop: true });
  await intoSandbox(p);
  const gl = await p.evaluate(() => {
    const w = window.woodrail;
    const g = w.renderer.getContext();
    return { webgl2: typeof WebGL2RenderingContext !== "undefined" && g instanceof WebGL2RenderingContext, frames: w.framesDrawn, ua: navigator.userAgent };
  });
  check("sandbox: the game boots into Sandbox and draws (WebGL)", gl.frames > 0, JSON.stringify(gl));
  // Close in on the first station (set-up: a player would pan there).
  const station = await p.evaluate(async () => {
    const w = window.woodrail;
    const { frameDistance } = await import("/src/game/camera-director.ts");
    const id = [...w.stations.values()][0];
    const q = w.layout.getPiece(id);
    w.director.glideTo(new w.camera.position.constructor(q.pose.x, q.y, q.pose.z), frameDistance(1100, w.camera.fov, w.camera.aspect), { duration: 0.2 });
    return id;
  });
  await e2e.viewStill(p);
  /** A free end of piece `id`, just past it (a world point), or null. */
  const freeEnd = (id) =>
    p.evaluate(async (id) => {
      const w = window.woodrail;
      const { connectorRef } = await import("/src/track/layout.ts");
      const piece = w.layout.getPiece(id);
      const c = { x: 0, y: 0, z: 0, heading: 0 };
      for (let i = 0; i < 2; i++) {
        if (w.layout.joinedConnector(connectorRef(id, i)) !== -1) continue;
        w.layout.worldConnector(connectorRef(id, i), c);
        // (Half a medium straight out from the end, along the way it faces: where the carried piece's middle goes.)
        const o = { x: 0, y: 0, z: 0, heading: 0 };
        w.layout.worldConnector(connectorRef(id, 1 - i), o);
        const len = Math.hypot(c.x - o.x, c.z - o.z) || 1;
        return { x: c.x + ((c.x - o.x) / len) * 72, y: piece.y, z: c.z + ((c.z - o.z) / len) * 72, piece: id };
      }
      return null;
    }, id);
  const joinedPieces = () => p.evaluate(() => [...window.woodrail.layout.pieceIds()].length);

  // Track: a medium straight from the Track tab's favourites, clicked, then clicked at the station's free end, twice.
  const item = await p.evaluate(() => {
    const e = document.querySelector('.scroller .tray-item[data-key="piece:straight-144"]');
    const r = e?.getBoundingClientRect();
    return r ? [r.x + r.width / 2, r.y + r.height / 2] : null;
  });
  if (item) await p.mouse.click(item[0], item[1]);
  await e2e.frames(p);
  check("sandbox: a click on a straight in the tray carries it", await p.evaluate(() => !!window.woodrail.interaction.carried), JSON.stringify(item));
  let end = station;
  let laid = 0;
  for (let k = 0; k < 2; k++) {
    const at = await freeEnd(end);
    if (!at) break;
    const [x, y] = await onScreen(p, at);
    await p.mouse.move(x, y, { steps: 3 });
    await e2e.frames(p);
    const n0 = await joinedPieces();
    await p.mouse.click(x, y);
    await e2e.frames(p);
    const made = await p.evaluate(
      async ({ n0, end }) => {
        const w = window.woodrail;
        const { connectorRef, pieceOfRef } = await import("/src/track/layout.ts");
        const ids = [...w.layout.pieceIds()];
        const id = Math.max(...ids);
        const joined = [0, 1].some((i) => {
          const o = w.layout.joinedConnector(connectorRef(id, i));
          return o !== -1 && pieceOfRef(o) === end;
        });
        return { n: ids.length - n0, id, type: w.layout.getPiece(id).type, joined };
      },
      { n0, end },
    );
    if (made.n === 1 && made.type === "straight-144" && made.joined) {
      laid++;
      end = made.id;
    } else console.log(`  (straight ${k + 1}: ${JSON.stringify(made)})`);
  }
  check("sandbox: two straights laid by clicks, joined on from the station", laid === 2);
  await p.keyboard.press("Escape");
  await e2e.frames(p);

  // A train: an engine from the Trains tab, clicked onto the station's track.
  await click(p, ".tray .tabs .tab", "Trains");
  await e2e.until(p, () => !document.querySelector(".scroller .tray-loading"), null, 30000);
  let engine = null;
  for (let k = 0; k < 12 && !engine; k++) {
    engine = await p.evaluate(() => {
      const e = document.querySelector('.scroller .tray-item[data-key^="train:Engine"]');
      if (!e) return null;
      e.scrollIntoView({ inline: "center" });
      const r = e.getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    });
    if (engine) break;
    if (await p.evaluate(() => !!document.querySelector(".scroller .tray-back"))) await click(p, ".scroller .tray-back");
    const shelf = await p.evaluate((k) => {
      const e = document.querySelectorAll(".scroller .tray-group")[k];
      if (!e) return null;
      e.scrollIntoView({ inline: "center" });
      const r = e.getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    }, k);
    if (!shelf) break;
    await p.mouse.click(shelf[0], shelf[1]);
    await e2e.frames(p);
  }
  if (engine) await p.mouse.click(engine[0], engine[1]);
  await e2e.frames(p);
  const onTrack = await p.evaluate((id) => {
    const q = window.woodrail.layout.getPiece(id);
    return { x: q.pose.x, y: q.y + 10, z: q.pose.z };
  }, station);
  const [tx, ty] = await onScreen(p, onTrack);
  await p.mouse.move(tx, ty, { steps: 3 });
  await e2e.frames(p);
  await p.mouse.click(tx, ty);
  await e2e.frames(p);
  const trains = await p.evaluate(() => window.woodrail.sim.trainIds().length);
  check("sandbox: an engine from the Trains tab clicked onto the station's track", trains === 1, `trains ${trains}; engine in tray ${JSON.stringify(engine)}`);
  await p.keyboard.press("Escape");
  await e2e.settle(p);

  // Its card: a click on it.
  const at = await p.evaluate(async () => {
    const w = window.woodrail;
    const { cursorWorld, createWorldSample } = await import("/src/sim/index.ts");
    const t = w.sim.getTrain(w.sim.trainIds()[0]);
    const a = cursorWorld(w.layout, t.bogies[0], createWorldSample());
    const b = cursorWorld(w.layout, t.bogies[t.bogies.length - 1], createWorldSample());
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + 8, z: (a.z + b.z) / 2 };
  });
  const [ex, ey] = await onScreen(p, at);
  await p.mouse.click(ex, ey);
  const card = await e2e.until(p, () => !document.querySelector(".engine-card")?.hidden, null, 30000);
  check("sandbox: a click on the engine opens its card", card);
  await e2e.shot(p, "sandbox-card");
  // Go: it runs.
  const where = () => p.evaluate(() => { const t = window.woodrail.sim.getTrain(window.woodrail.sim.trainIds()[0]); return `${t.bogies[0].pieceId}:${Math.round(t.bogies[0].s)}`; });
  const w0 = await where();
  await click(p, ".engine-card .go");
  const ran = await e2e.until(p, (w0) => { const t = window.woodrail.sim.getTrain(window.woodrail.sim.trainIds()[0]); return `${t.bogies[0].pieceId}:${Math.round(t.bogies[0].s)}` !== w0; }, w0, 60000);
  check("sandbox: Go on its card, and the engine runs along the track", ran, `${w0} → ${await where()}`);
  await p.keyboard.press("Escape");
  // Kept through a reload (saved on the way out, as a player's reload).
  const before = await p.evaluate(() => ({ pieces: [...window.woodrail.layout.pieceIds()].length, trains: window.woodrail.sim.trainIds().length }));
  await e2e.reloadPage(p);
  await intoSandbox(p);
  const after = await p.evaluate(() => ({ pieces: [...window.woodrail.layout.pieceIds()].length, trains: window.woodrail.sim.trainIds().length }));
  check("sandbox: after a reload and Continue, the track and the engine are kept", after.pieces === before.pieces && after.trains === 1, `${JSON.stringify(before)} → ${JSON.stringify(after)}`);
  await e2e.close(p);
};

const phone = async () => {
  const p = await e2e.page();
  await e2e.openGame(p);
  check("phone: the game boots into Game mode on an iPhone-sized page", await p.evaluate(() => window.woodrail.mode() === "game" && window.woodrail.framesDrawn > 0));
  await e2e.tap(p, 'button[aria-label="Research: learn new things"]');
  check("phone: a tap on Research opens the board", await e2e.until(p, () => { const b = document.querySelector(".board-panel"); return !!b && !b.closest("[hidden]") && b.getBoundingClientRect().height > 0; }, null, 30000));
  await e2e.shot(p, "phone-board");
  await p.keyboard.press("Escape");
  await p.evaluate(() => document.querySelector(".board-panel .close")?.click());
  await e2e.frames(p);
  // The goals and news: opened by its button, then News by a tap on its tab.
  if (!(await p.evaluate(() => [...document.querySelectorAll(".goals-tab")].some((t) => t.getBoundingClientRect().width > 0)))) await e2e.tap(p, ".goals-head");
  const news = await e2e.tap(p, ".goals-tab", "News");
  check("phone: the goals open by a tap, and a tap on News shows it", news && (await e2e.until(p, () => [...document.querySelectorAll(".goals-tab")].some((t) => t.textContent.includes("News") && t.getAttribute("aria-selected") === "true") && !document.querySelector(".news-pane")?.hidden, null, 20000)));
  await e2e.idleCheck(p, "phone: 0 frames drawn idle");
  const coins = await p.evaluate(() => window.woodrail.progress().coins);
  await e2e.reload(p);
  check("phone: after a reload and Continue, back in Game mode with the same coins", await p.evaluate((c) => window.woodrail.mode() === "game" && window.woodrail.progress().coins === c, coins));
  await e2e.close(p);
};

suite.add("sandbox", sandbox);
suite.add("phone", phone);
await e2e.finish();
