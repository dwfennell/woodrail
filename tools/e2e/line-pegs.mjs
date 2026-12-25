// Line pegs on station signs (spec docs/superpowers/specs/2026-12-10-station-line-pegs.md), in Game mode on a 390×844
// phone, by taps (`npm run e2e:line-pegs [-- <out dir>]`):
//  1. ☰ Lines, + New line, two towns' houses tapped (their stations): a line of two stops, no train. No peg yet (a line
//     with no train serves nobody).
//  2. A train put on the first town's station track (a harness shortcut, as the tray would: what's tested is the pegs),
//     Done, the line tapped in the list, Add a train: the train runs the line. The payoff: both towns' name boards are
//     painted with a peg in the line's colour (read back from the board's own picture, pixel by pixel), and a third
//     town's has none; the Map view's labels for the two towns carry a peg of that colour, the third's none.
//  3. The line recoloured on its sheet (its swatch, then Blue): both boards' and both labels' pegs turn blue.
//  4. The train taken off the line (its row, Take off line): the pegs go from the boards and the labels.
//  5. Six lines with a train each through the first town (a harness shortcut: lines made and trains put on them by the
//     game's own functions): its board shows 4 pegs and "+2", its full map label 3 and "+3".
//  6. 0 frames drawn idle with pegs on the boards (paused); no page errors.
// Pictures in the out dir (line-pegs-*.png). Starts its own dev server.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/line-pegs";
mkdirSync(OUT, { recursive: true });
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5413, strictPort: false }, logLevel: "error" });
await server.listen();
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});
await p.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
let failures = 0;
let checks = 0;
const check = (what, ok, detail = "") => {
  checks++;
  if (!ok) failures++;
  console.log(ok ? "PASS" : "FAIL", what, ok ? "" : detail);
};
const shot = (n) => p.screenshot({ path: `${OUT}/line-pegs-${n}.png`, timeout: 120000 }).catch((e) => console.log(`(no picture ${n}: ${e.message.split("\n")[0]})`));
const settle = () => p.evaluate(() => Promise.race([window.woodrail.settled(3), new Promise((r) => setTimeout(r, 20000))]));
const frames = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const still = async () => {
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
  await frames();
};
/** Tap the first visible element matching `selector` (its text starting with `text`, if given). */
const tap = async (selector, text) => {
  const at = await p.evaluate(
    ({ selector, text }) => {
      const el = [...document.querySelectorAll(selector)].find((e) => e.getBoundingClientRect().width > 0 && !e.closest("[hidden]") && (!text || e.textContent.trim().startsWith(text)));
      if (!el) return null;
      el.scrollIntoView({ block: "nearest" });
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    },
    { selector, text },
  );
  if (!at) return false;
  await p.touchscreen.tap(at.x, at.y);
  await p.waitForTimeout(450);
  await frames();
  return true;
};
/** Where a world point is on the screen. */
const onScreen = (pt) =>
  p.evaluate((pt) => {
    const w = window.woodrail;
    const c = new w.camera.position.constructor(pt.x, pt.y ?? 0, pt.z).project(w.camera);
    const r = w.canvas.getBoundingClientRect();
    return { x: r.left + ((c.x + 1) / 2) * r.width, y: r.top + ((1 - c.y) / 2) * r.height };
  }, pt);
/** Look at a world point from above (the map's room above the sheet), then tap it. */
const tapWorld = async (pt, dist = 1600) => {
  await p.evaluate(
    ({ pt, dist }) => {
      const w = window.woodrail;
      w.director.glideTo(new w.camera.position.constructor(pt.x, pt.y ?? 0, pt.z), dist, { duration: 0.1, phi: 0.7, inRoom: true });
    },
    { pt, dist },
  );
  await p.waitForTimeout(400);
  await still();
  const at = await onScreen(pt);
  await p.touchscreen.tap(at.x, at.y);
  await p.waitForTimeout(500);
  await frames();
};
const sheetLine = () =>
  p.evaluate(() => {
    const w = window.woodrail;
    const id = w.lines?.sheetLine?.() ?? -1;
    const l = w.economy.lines.get(id);
    return l ? { id, colour: l.colour, stops: l.stops.map((s) => s.depotId), trains: [...w.economy.lineIdOf].filter(([, x]) => x === id).map(([e]) => e) } : null;
  });
/**
 * A town's name board as painted: the pegs it holds (`signPegs`), and how many pixels of its picture's peg row are
 * within reach of each colour asked (`near`), read from the board's own canvas.
 */
const board = (townId, colours) =>
  p.evaluate(
    ({ townId, colours }) => {
      const w = window.woodrail;
      const canvas = w.landscapeView.signCanvas(townId);
      if (!canvas) return null;
      const data = canvas.getContext("2d").getImageData(0, 80, canvas.width, 28).data;
      const rgb = (hex) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16));
      const near = colours.map((c) => {
        const [r, g, bl] = rgb(c);
        let n = 0;
        for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - r) + Math.abs(data[i + 1] - g) + Math.abs(data[i + 2] - bl) < 60) n++;
        return n;
      });
      return { pegs: w.landscapeView.signPegs(townId), near };
    },
    { townId, colours },
  );
/** A town's map label's pegs as shown (their colours, as css computes them, and a +N), or null with no label. */
const label = (townId) =>
  p.evaluate((townId) => {
    const m = document.querySelector(`.map-marker[data-key='town:${townId}']`);
    if (!m) return null;
    const row = [...m.querySelectorAll(".map-pegs")].find((r) => getComputedStyle(r).display !== "none");
    if (!row) return { colours: [], more: null, aria: m.getAttribute("aria-label") };
    const hex = (c) => `#${c.match(/\d+/g).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0")).join("")}`;
    return { colours: [...row.querySelectorAll(".map-peg")].map((e) => hex(getComputedStyle(e).backgroundColor)), more: row.querySelector(".map-pegs-more")?.textContent ?? null, aria: m.getAttribute("aria-label") };
  }, townId);
/** A town's station from a little way off (its board on the roof in view), and the board's own picture, as pictures. */
const boardShot = async (town, name) => {
  await p.keyboard.press("Escape");
  // (Facing the board square on: it stands along its heading, both faces painted.)
  await p.evaluate(async (id) => {
    const w = window.woodrail;
    const { signPose } = await import("/src/landscape/sign.ts");
    const pose = signPose(w.world.landscape.towns.find((t) => t.id === id));
    w.director.glideTo(new w.camera.position.constructor(pose.x, 60, pose.z), 520, { duration: 0.1, phi: 1.2, theta: -pose.heading, inRoom: true });
  }, town.id);
  await still();
  await settle();
  await shot(name);
  const png = await p.evaluate((id) => window.woodrail.landscapeView.signCanvas(id)?.toDataURL("image/png") ?? "", town.id);
  if (png) writeFileSync(`${OUT}/line-pegs-${name}-picture.png`, Buffer.from(png.split(",")[1], "base64"));
};
const openMap = async () => {
  check("map: its button tapped", await tap("button[title^='Map'], button[data-tip^='Map']"));
  await p.waitForFunction(() => window.woodrail.mapSettled?.() ?? true, null, { timeout: 120000, polling: 250 }).catch(() => console.log("  (the map hadn't settled after 120 s)"));
  await settle();
};
const closeMap = async () => {
  await tap(".map-bar button", "Back");
  await settle();
};
/** Open the line's sheet from ☰ Lines. */
const openSheet = async () => {
  if (!(await p.evaluate(() => !document.querySelector(".line-sheet")?.hidden))) {
    await tap('button[aria-label="Menu"]');
    await tap(".menu button", "Lines");
    await p.waitForFunction(() => !document.querySelector(".lines-view")?.hidden, null, { timeout: 15000 }).catch(() => {});
    await tap(".lines-row");
  }
  await p.waitForFunction(() => !document.querySelector(".line-sheet")?.hidden, null, { timeout: 15000 }).catch(() => {});
};
const closeSheets = async () => {
  for (let k = 0; k < 3; k++) {
    if (!(await tap(".ls-done"))) await p.keyboard.press("Escape");
    await p.waitForTimeout(300);
  }
  await p.evaluate(() => document.querySelector(".lines-view:not([hidden]) .lines-close")?.click());
  await settle();
};

/**
 * (Harness shortcut, setup: a train put on track as the tray would, not what's tested.) The first place it fits, on the
 * pieces nearest `pieceId` (its own first), either way along each: its engine's car id, or -1.
 */
const PLACE_TRAIN = `(w, cars, pieceId) => {
  const at = w.layout.getPiece(pieceId).pose;
  const pieces = [...w.layout.pieceIds()].map((id) => ({ id, d: Math.hypot(w.layout.getPiece(id).pose.x - at.x, w.layout.getPiece(id).pose.z - at.z) })).sort((a, b) => a.d - b.d).slice(0, 40);
  for (const { id } of pieces)
    for (const pathIndex of [0, 1])
      for (const s of [10, 30, 60, 90, 120, 150, 180])
        for (const reversed of [false, true]) {
          let r;
          try {
            r = w.sim.addTrain(cars, { pieceId: id, pathIndex, s, reversed });
          } catch {
            continue;
          }
          if (r.kind === "placed") {
            w.invalidate();
            return w.sim.getTrain(r.trainId).cars[0].id;
          }
        }
  return -1;
}`;

// ---- Setup: a new game, Train routes learned (a harness shortcut: learning isn't what's tested) ---------------------
await p.goto(PAGE);
await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.classList.contains("primary")).click() || (document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 180000 });
await settle();
await p.keyboard.press("Escape");
await p.evaluate(() => document.querySelector(".coach:not([hidden]) .coach-skip")?.click());
const setup = await p.evaluate(() => {
  const w = window.woodrail;
  for (const id of ["switches", "routes"]) w.learn(id);
  const towns = w.world.landscape.towns
    .map((t) => {
      const piece = w.stations.get(t.id);
      const station = piece === undefined ? undefined : w.economy.depotAtPiece(piece);
      const house = [...w.props.all()].find((q) => q.town === t.id && q.building !== undefined);
      return station && house ? { id: t.id, name: t.name, piece, station: station.id, house: { x: house.x, y: house.y ?? 0, z: house.z }, centre: t.centre } : null;
    })
    .filter(Boolean);
  return { towns, lines: w.economy.lines.size, trains: [...w.sim.trains()].length };
});
check("setup: three towns with a station and a house to tap", setup.towns.length >= 3, JSON.stringify(setup));
if (setup.towns.length < 3) process.exit(1);
// (Harness shortcut, setup: track between the two nearest towns' stations laid by the player's own pathfinder, as
// e2e:life does: what's tested is the pegs, not laying track.)
const pair = setup.towns.flatMap((a, i) => setup.towns.slice(i + 1).map((b) => ({ a, b, d: Math.hypot(a.centre.x - b.centre.x, a.centre.z - b.centre.z) }))).sort((x, y) => x.d - y.d);
let A = null;
let B = null;
for (const { a, b } of pair) {
  const laid = await p.evaluate(
    async ({ a, b }) => {
      const { play } = await import("/src/play/player.ts");
      const { rulesFor } = await import("/src/play/rules.ts");
      const { connectorRef } = await import("/src/track/layout.ts");
      const w = window.woodrail;
      for (const [i, j] of [[1, 0], [0, 1], [1, 1], [0, 0]]) {
        const r = play(w.world.layout, w.editor(), connectorRef(a, i), connectorRef(b, j), { blocked: rulesFor(w.world), maxPieces: 120, fiddle: 3 });
        if (r.ok) {
          w.invalidate();
          return true;
        }
      }
      return false;
    },
    { a: a.piece, b: b.piece },
  );
  if (laid) {
    A = a;
    B = b;
    break;
  }
}
check("setup: track laid between two towns' stations", !!A && !!B, JSON.stringify(pair.map((x) => [x.a.name, x.b.name, Math.round(x.d)])));
if (!A || !B) process.exit(1);
const C = setup.towns.find((t) => t !== A && t !== B);

// ---- 1. A line made by taps, no train: no pegs -------------------------------------------------------------------
await tap('button[aria-label="Menu"]');
check("1. ☰ has Lines", await tap(".menu button", "Lines"));
await p.waitForFunction(() => !document.querySelector(".lines-view")?.hidden, null, { timeout: 15000 }).catch(() => {});
check("1. + New line", await tap(".lines-new"));
await tapWorld(A.house);
await tapWorld(B.house);
const made = await sheetLine();
check(`1. ${A.name}'s and ${B.name}'s houses tapped: a line of their two stations, no train`, !!made && made.stops.join() === [A.station, B.station].join() && made.trains.length === 0, JSON.stringify({ made, A, B }));
await frames();
const none = await board(A.id, [made?.colour ?? "#000000"]);
check("1. no train on it: no peg on the board yet", !!none && none.pegs === null && none.near[0] === 0, JSON.stringify(none));

// ---- 2. A train on the line: pegs on both boards and both labels ------------------------------------------------
// (Harness shortcut, setup: an engine and a passenger coach put on the first town's station track, as the tray would.)
const engine = await p.evaluate(({ fn, pieceId }) => (0, eval)(fn)(window.woodrail, ["engine", "passenger"], pieceId), { fn: PLACE_TRAIN, pieceId: A.piece });
check("2. (setup) a train at the first town's station", engine !== -1);
await tap(".ls-done");
await p.waitForFunction(() => !document.querySelector(".lines-view")?.hidden, null, { timeout: 15000 }).catch(() => {});
await tap(".lines-row");
await p.waitForFunction(() => !!document.querySelector(".ls-add-train"), null, { timeout: 15000 }).catch(() => {});
const offer = await p.evaluate(() => ({ offered: [...document.querySelectorAll(".ls-add-train")].map((b) => Number(b.dataset.engine)), note: [...document.querySelectorAll(".line-sheet .ls-note")].map((n) => n.textContent).join(" | "), open: !document.querySelector(".line-sheet")?.hidden }));
check("2. the line's sheet offers the train", await tap(`.ls-add-train[data-engine='${engine}']`), JSON.stringify({ engine, offer, pieces: await p.evaluate(() => [...window.woodrail.layout.pieceIds()].length) }));
const run = await sheetLine();
check("2. Add: the train runs the line", !!run && run.trains.includes(engine), JSON.stringify(run));
await frames();
await frames();
const colour = run?.colour ?? "";
const [bA, bB, bC] = [await board(A.id, [colour]), await board(B.id, [colour]), await board(C.id, [colour])];
check("2. the payoff: both towns' boards hold one peg in the line's colour", bA?.pegs?.colours.join() === colour && bB?.pegs?.colours.join() === colour, JSON.stringify({ bA, bB, colour }));
check("2. …painted on the boards' own pictures (pixels of that colour in the peg row)", bA?.near[0] > 100 && bB?.near[0] > 100, JSON.stringify({ a: bA?.near, b: bB?.near }));
check(`2. …and none on ${C.name}'s, which the line doesn't call at`, !!bC && bC.pegs === null && bC.near[0] === 0, JSON.stringify(bC));
await closeSheets();
await boardShot(A, "1-board");
await openMap();
const [lA, lB, lC] = [await label(A.id), await label(B.id), await label(C.id)];
check("2. the Map view: both towns' labels carry a peg of the line's colour", lA?.colours.join() === colour && lB?.colours.join() === colour, JSON.stringify({ lA, lB, colour }));
check(`2. …and ${C.name}'s none`, !!lC && lC.colours.length === 0, JSON.stringify(lC));
check("2. …the label says the line's name for a screen reader", !!lA?.aria && lA.aria.includes("line"), JSON.stringify(lA?.aria));
await shot("2-map");
await closeMap();

// ---- 3. Recoloured on its sheet ----------------------------------------------------------------------------------
await openSheet();
check("3. the sheet's swatch opens its colours", await tap(".ls-swatch"));
const blue = await p.evaluate(() => {
  const b = document.querySelector(".ls-colour[aria-label='Blue']");
  return b ? b.getAttribute("aria-pressed") : null;
});
const to = blue === "true" ? "Green" : "Blue";
check(`3. ${to} tapped`, await tap(`.ls-colour[aria-label='${to}']`));
const re = await sheetLine();
check("3. the line is recoloured", !!re && re.colour !== colour, JSON.stringify({ re, colour }));
await frames();
await frames();
const rA = await board(A.id, [re?.colour ?? "", colour]);
check("3. the board's peg is the new colour, the old one gone", rA?.pegs?.colours.join() === re?.colour && rA.near[0] > 100 && rA.near[1] === 0, JSON.stringify(rA));
await closeSheets();
await openMap();
const rl = await label(A.id);
check("3. …and the map label's", rl?.colours.join() === re?.colour, JSON.stringify(rl));
await closeMap();

// ---- 4. Taken off: pegs gone -------------------------------------------------------------------------------------
await openSheet();
await tap(`.ls-train[data-engine='${engine}'] .ls-train-main`);
check("4. the train's row: Take off line", await tap(`.ls-train[data-engine='${engine}'] .ls-train-off`));
const off = await sheetLine();
check("4. the line runs no train now", !off || off.trains.length === 0, JSON.stringify(off));
await frames();
await frames();
const oA = await board(A.id, [re?.colour ?? ""]);
const oB = await board(B.id, [re?.colour ?? ""]);
check("4. both boards' pegs are gone (the picture too)", oA?.pegs === null && oB?.pegs === null && oA.near[0] === 0 && oB.near[0] === 0, JSON.stringify({ oA, oB }));
await closeSheets();
await openMap();
const oL = await label(A.id);
check("4. …and the map label's", !!oL && oL.colours.length === 0, JSON.stringify(oL));
await closeMap();

// ---- 5. Six lines through one town: collapsed ------------------------------------------------------------------
// (Harness shortcut: lines made and trains put on them by the game's own functions, not tapped one by one: what's
// tested is how six pegs are drawn.)
const six = await p.evaluate(
  async ({ a, b, piece, fn }) => {
    const w = window.woodrail;
    const L = await import("/src/game/lines.ts");
    const out = [];
    for (let k = 0; k < 6; k++) {
      const line = L.createLine(w.economy, [
        { depotId: a, action: "auto" },
        { depotId: b, action: "auto" },
      ]);
      const engine = (0, eval)(fn)(w, ["engine"], piece);
      if (engine !== -1) L.joinLine(w.economy, engine, line.id);
      out.push({ line: line.id, colour: line.colour, engine });
    }
    w.invalidate();
    return out;
  },
  { a: A.station, b: B.station, piece: A.piece, fn: PLACE_TRAIN },
);
check("5. (setup) six lines with a train each", six.every((l) => l.engine !== -1) && new Set(six.map((l) => l.engine)).size === 6, JSON.stringify(six));
await frames();
await frames();
const cA = await board(A.id, []);
check("5. the board: 4 pegs and +2", cA?.pegs?.colours.length === 4 && cA.pegs.more === 2, JSON.stringify(cA));
await boardShot(A, "3-board-six");
await openMap();
const cL = await label(A.id);
check("5. the full map label: 3 pegs and +3", cL?.colours.length === 3 && cL.more === "+3", JSON.stringify(cL));
await shot("4-map-six");

// ---- 6. Idle costs nothing --------------------------------------------------------------------------------------
await closeMap();
const idle = await p.evaluate(async () => {
  const w = window.woodrail;
  w.paused = true;
  await Promise.race([w.settled(3), new Promise((r) => setTimeout(r, 20000))]);
  const n0 = w.framesDrawn;
  await new Promise((r) => setTimeout(r, 2500));
  const n = w.framesDrawn - n0;
  w.paused = false;
  return n;
});
check("6. 0 frames drawn idle (paused) with pegs on the boards", idle === 0, `${idle} frames`);
check("6. no page errors", errors.length === 0, errors.join(" | "));

console.log(`${checks - failures}/${checks} passed`);
await b.close();
await server.close();
process.exit(failures === 0 ? 0 : 1);
