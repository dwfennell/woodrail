// End-to-end: the game arc's first wonder, the Summit Railway (docs/superpowers/specs/2026-11-28-game-arc.md;
// src/game/wonders.ts), Game mode on a 390×844 phone with touch, on the starter map.
//   1. The summit's peak is on the land for sale beside the start, its hotel's site in the mist on top, drawn from the
//      start. A tap on it opens its card: what it is, and what opening it needs (a City, Mountain railway, Tunnels), none
//      done yet.
//   2. Idle with it in view: 0 frames drawn.
//   3. Setup (named shortcuts, not what's tested): its plot bought with the game's own `unlockPlot` (the land card's Add
//      this land), Mountain railway and Tunnels learned, a straight laid on the peak's top up to its halt and a line from
//      a town's station up the hill to it by the balance player (`play`, the game's own rules, ramps and all). Not yet
//      open (no City): the track reaching it doesn't find it, and its card says a City is still to come.
//   4. Setup: Larkfield grown into a City (its deliveries written, as e2e:grand does). The summit opens, and the track
//      already there finds it: its toast, its halt laid as track and joined to the line, a stop.
//   5. The player's steps: a tap on the site opens its card, its stages and Start · 🪙 500 (44 px); Start tapped: the
//      coins paid, the foundations under way, the card's bars.
//   6. Setup: the foundations' goods all in but the last few (the counting is the unit tests'), and a train of a flatbed
//      of planks and a hopper of stone on the line short of the halt. The player taps the engine and Go: it runs up to
//      the halt and unloads, and the foundations are built (the payoff): the toast, the hotel's first stage drawn, the
//      next stage to start on its card, the Journal's Wonders row saying so.
//   7. A reload: its stage, its halt and its card as they were.
//   7b. The halt on a line by taps (☰ Lines, + New line, the town's station, the hotel), a coach train added: riders
//      off at the halt count for opening night (the payoff), its card saying to put the halt on a line.
//   8. Opening night: the last loaf brought by a train sent by its card's Go, the hotel opens (the toast), its day plays
//      (fireworks, frames while it plays), a tap ends it, 0 frames after; the Summit Railway sticker; after a reload,
//      not played again.
//   10. The user's map (docs/agents/reports/2026-11-30-summit-halt-not-a-stop.txt), by #load=: + New line, the hotel
//      tapped, its halt the line's stop.
//   9. After: the built hotel's card asks for the month's treats; a train brings the last of them; its bonus paid (said),
//      the order filled. No errors on the page.
//
// Usage: npm run e2e:wonders [-- <out dir>]   (default out: e2e-out/wonders)
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { pinClocksIn, stillIndustriesIn } from "../../scripts/e2e/pin-clocks.mjs";
import { testClockIn } from "../../scripts/e2e/lib/fast.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/wonders";
mkdirSync(OUT, { recursive: true });
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5447, strictPort: false }, logLevel: "error" });
await server.listen();
await server.warmupRequest("/src/main.ts");
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
pinClocksIn(b);
stillIndustriesIn(b);
testClockIn(b);
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
await ctx.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});
let failures = 0;
let checks = 0;
const check = (what, ok, detail = "") => {
  checks++;
  if (!ok) failures++;
  console.log(ok ? "PASS" : "FAIL", what, detail);
};
const shot = (n) => p.screenshot({ path: `${OUT}/${n}.png`, timeout: 120000 }).catch((e) => console.log(`(no picture ${n}: ${e.message.split("\n")[0]})`));
const frames = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const settle = () => p.evaluate(() => Promise.race([window.woodrail.settled(3), new Promise((r) => setTimeout(r, 20000))]));
/** Until `pred(arg)` holds in the page or `seconds` of game time pass (the game's own clock, as slow as the runner's
 * frames make it): whether it held. Capped at 12 real minutes, for a game that stops altogether. */
const gameWait = (pred, arg, seconds) =>
  p.evaluate(({ src, arg, seconds }) => {
    const pred = eval(`(${src})`);
    const t0 = window.woodrail.simSeconds;
    return new Promise((done) => {
      const id = setInterval(() => {
        if (pred(arg)) (clearInterval(id), done(true));
        else if (window.woodrail.simSeconds > t0 + seconds) (clearInterval(id), done(false));
      }, 250);
      setTimeout(() => (clearInterval(id), done(pred(arg))), 12 * 60000);
    });
  }, { src: pred.toString(), arg, seconds });
const screenOf = (v) =>
  p.evaluate((v) => {
    const w = window.woodrail;
    const c = new w.camera.position.constructor(v.x, v.y ?? 0, v.z).project(w.camera);
    const r = w.canvas.getBoundingClientRect();
    return [r.left + ((c.x + 1) / 2) * r.width, r.top + ((1 - c.y) / 2) * r.height];
  }, v);
const look = async (v, dist, phi) => {
  await p.evaluate(
    ([v, dist, phi]) => {
      const w = window.woodrail;
      const V = w.camera.position.constructor;
      // (At its own height: the summit and the line on its top stand three levels up.)
      if (phi !== undefined && w.lookAt) w.lookAt(new V(v.x, v.y ?? 0, v.z), dist, phi);
      else w.director.glideTo(new V(v.x, v.y ?? 0, v.z), dist, { duration: 0.1 });
      w.invalidate();
    },
    [v, dist, phi],
  );
  await p.waitForFunction(() => !window.woodrail.director.busy, null, { timeout: 30000 }).catch(() => {});
  await settle();
};
/** A button by selector, once it's drawn and has stood still past the card tap guard: tapped by touch. */
const tap = async (sel) => {
  const ok = await p.waitForFunction((sel) => [...document.querySelectorAll(sel)].some((e) => e.getBoundingClientRect().width > 0), sel, { timeout: 20000 }).then(() => true, () => false);
  if (!ok) return false;
  await frames();
  await p.waitForTimeout(400);
  const [x, y] = await p.evaluate((sel) => {
    const r = [...document.querySelectorAll(sel)].find((e) => e.getBoundingClientRect().width > 0).getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  }, sel);
  await p.touchscreen.tap(x, y);
  await frames();
  return true;
};
const enterGame = async () => {
  await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
  await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-game button")].find((x) => !x.hidden && x.classList.contains("primary")).click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
  await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 180000 });
  await settle();
  await p.keyboard.press("Escape");
  await p.evaluate(() => document.querySelector(".coach:not([hidden]) .coach-skip")?.click());
};
const card = () =>
  p.evaluate(() => {
    const el = document.querySelector(".wonder-card:not([hidden])");
    if (!el) return null;
    const start = el.querySelector(".wonder-start");
    const r = start?.getBoundingClientRect();
    return {
      state: el.dataset.state,
      title: el.querySelector(".card-title")?.textContent ?? "",
      needs: [...el.querySelectorAll(".wonder-need")].map((n) => n.textContent),
      stages: [...el.querySelectorAll(".grand-stages li")].map((n) => `${n.className}|${n.textContent}`),
      note: el.querySelector(".grand-foot-note")?.textContent ?? "",
      start: start ? { text: start.textContent, disabled: start.disabled, h: r.height } : null,
    };
  });
/** The summit's site's middle: on the map's land, else on its plot's land for sale. */
const sitePoint = (fx = 0, fz = -30) =>
  p.evaluate(async ([fx, fz]) => {
    const { frameOf, frameToWorld } = await import("/src/landscape/secrets.ts");
    const { landForSale } = await import("/src/game/world.ts");
    const w = window.woodrail;
    const land = w.landscape;
    const plan = land.secretPlan.find((q) => q.kind === "summit" && !q.alt);
    const s = (land.secrets ?? []).find((x) => x.kind === "summit") ?? landForSale(land, plan.px, plan.pz).secrets.find((x) => x.kind === "summit");
    return { ...frameToWorld(frameOf(s.piece), fx, fz), y: 3 * 48 + 20 };
  }, [fx, fz]);
/** Wait, as a player would, for the toasts to go (one over the site takes the tap), and close any sheet. */
/** ☰ Lines and + New line, by taps: true once the line sheet is open on a line being made. */
const linesState = () =>
  p.evaluate(() => ({
    menu: !!document.querySelector(".menu:not([hidden])"),
    view: !!document.querySelector(".lines-view:not([hidden])"),
    sheet: !!document.querySelector(".line-sheet:not([hidden])"),
    title: document.querySelector(".line-sheet .ls-name-text")?.textContent ?? "",
    card: !!document.querySelector(".engine-card:not([hidden])"),
  }));
const newLine = async () => {
  await tap('button[aria-label="Menu"]');
  await p.waitForFunction(() => [...document.querySelectorAll(".menu button")].some((b) => b.getBoundingClientRect().width > 0 && b.textContent.trim().startsWith("Lines")), null, { timeout: 15000 }).catch(() => {});
  const at = await p.evaluate(() => {
    const b = [...document.querySelectorAll(".menu button")].find((b) => b.getBoundingClientRect().width > 0 && b.textContent.trim().startsWith("Lines"));
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  });
  if (!at) return false;
  await p.touchscreen.tap(at[0], at[1]);
  await p.waitForFunction(() => !!document.querySelector(".lines-view:not([hidden])"), null, { timeout: 15000 }).catch(() => {});
  if (!(await tap(".lines-new"))) return false;
  await p.waitForFunction(() => !!document.querySelector(".line-sheet:not([hidden])"), null, { timeout: 15000 }).catch(() => {});
  const st = await linesState();
  return st.sheet && !st.card;
};
const clearUi = async () => {
  await p.keyboard.press("Escape");
  // (A town's growth offer, "Pick one", closed by its ✕ as e2e:grand does: it comes back from its badge.)
  for (const sel of [".growth-sheet:not([hidden]) .close"]) if (await p.evaluate((sel) => !!document.querySelector(sel), sel)) await tap(sel);
  await p.waitForFunction(() => !document.querySelector(".toast.show"), null, { timeout: 30000 }).catch(() => {});
  await frames();
};
const summit = () => p.evaluate(() => (window.woodrail.landscape.secrets ?? []).find((x) => x.kind === "summit") ?? null);

await p.goto(PAGE);
await enterGame();
await p.evaluate(() => {
  const h = window.woodrail.hud;
  window.__said = [];
  const f = h.toast.bind(h);
  h.toast = (m, ...a) => (m && window.__said.push(m), f(m, ...a));
});
const said = () => p.evaluate(() => window.__said.splice(0));

// ---- 1. In view from the start, in its mist; its card ----------------------------------------------------------------
const plan = await p.evaluate(async () => {
  const { ringOf } = await import("/src/landscape/secrets.ts");
  const land = window.woodrail.landscape;
  const q = land.secretPlan.find((x) => x.kind === "summit" && !x.alt);
  return q ? { ...q, ring: ringOf(q.px, q.pz), owned: land.grid.hasPlot(q.px, q.pz) } : null;
});
check("1. the starter map plans its summit on the land for sale beside the start", !!plan && plan.ring === 1 && !plan.owned, JSON.stringify(plan));
const middle = await sitePoint();
await look(middle, 1100, 0.95);
await p.waitForFunction(() => (window.woodrail.invalidate(), !!window.woodrail.propLibrary.model("secret-summit-hidden")), null, { timeout: 90000, polling: 500 }).catch(() => {});
await settle();
const drawn = await p.evaluate(() => {
  let n = 0;
  window.woodrail.secretsView.group.traverse((o) => o.isMesh && n++);
  return n;
});
check("1. its site is drawn in the mist on the land for sale", drawn > 0, `${drawn} meshes`);
await shot("1-peak");
{
  const [x, y] = await screenOf(middle);
  await p.touchscreen.tap(x, y);
  await p.waitForFunction(() => !!document.querySelector(".wonder-card:not([hidden])"), null, { timeout: 15000 }).catch(() => {});
  const c = await card();
  check("1. a tap on it opens its card: the Summit Railway, closed, its three needs not done", !!c && c.state === "closed" && c.title.includes("Summit Railway") && c.needs.length === 3 && c.needs.every((n) => n.startsWith("○")), JSON.stringify(c));
  await shot("1-card");
  await tap(".wonder-card .close");
}
// Zoomed all the way out (the camera's far limit, held to the land and the summit's room: `fitBounds`, `holdFarView`
// in game.ts), looking its way as far as the view may go: the summit's on the map, above the tray, not under it.
{
  const far = await p.evaluate((m) => {
    const w = window.woodrail;
    const V = w.camera.position.constructor;
    w.lookAt(new V(m.x, 0, m.z), 1e9, 0.95);
    w.invalidate();
    return { max: w.controls.maxDistance };
  }, middle);
  await frames();
  await settle();
  const dist = await p.evaluate(() => window.woodrail.camera.position.distanceTo(window.woodrail.controls.target));
  const [x, y] = await screenOf(middle);
  const room = await p.evaluate(() => ({ w: innerWidth, top: document.querySelector(".tray")?.getBoundingClientRect().top ?? innerHeight }));
  check("1. zoomed all the way out, looking its way, the summit is on the map above the tray", dist >= far.max * 0.98 && x > 0 && x < room.w && y > 0 && y < room.top, JSON.stringify({ dist: Math.round(dist), max: Math.round(far.max), at: [Math.round(x), Math.round(y)], trayTop: Math.round(room.top) }));
  await shot("1-zoomed-out");
  await look(middle, 1100, 0.95);
  await settle();
}

// ---- 2. Idle -------------------------------------------------------------------------------------------------------
const idle = await p.evaluate(async () => {
  const w = window.woodrail;
  // (Settled first: the look's glide done and nothing asking for frames. A loaded machine, at seconds a frame, took
  // more than 20 s to get there in the full e2e:affected run, and the count then caught the glide's last frame: waited
  // for longer, and said if it never settles.)
  const settled = await Promise.race([w.settled(3).then(() => true), new Promise((r) => setTimeout(() => r(false), 120000))]);
  const n0 = w.framesDrawn;
  await new Promise((r) => setTimeout(r, 3000));
  return { frames: w.framesDrawn - n0, settled };
});
check("2. 0 frames drawn idle with the summit in view", idle.settled && idle.frames === 0, JSON.stringify(idle));

// ---- 3. Setup: its land, its rows, a line up to it; not open yet -----------------------------------------------------
const setup = await p.evaluate(async () => {
  const { play } = await import("/src/play/player.ts");
  const { rulesFor } = await import("/src/play/rules.ts");
  const { connectorRef } = await import("/src/track/layout.ts");
  const { frameOf, frameToWorld } = await import("/src/landscape/secrets.ts");
  const w = window.woodrail;
  const land = w.landscape;
  const q = land.secretPlan.find((x) => x.kind === "summit" && !x.alt);
  if (!w.unlockPlot(q.px, q.pz)) return { error: "its plot not bought" };
  w.learn("rack");
  w.learn("tunnels");
  const s = land.secrets.find((x) => x.kind === "summit");
  if (!s) return { error: "no site on the bought land" };
  const f = frameOf(s.piece);
  // A straight on the peak's top, on its way in, up to the halt's start.
  const a = frameToWorld(f, -216, 170);
  const end = w.editor().place("straight-108", { x: a.x, z: a.z, heading: f.heading }, 3 * 48, false);
  if (end === -1) return { error: "no room for the straight on the top" };
  let r = null;
  for (const id of [...w.world.stations.keys()]) {
    const station = w.world.stations.get(id);
    for (const k of [0, 1]) {
      r = play(w.world.layout, w.editor(), connectorRef(station, k), connectorRef(end, 0), { blocked: rulesFor(w.world), maxPieces: 120, fiddle: 3 });
      if (r.ok && w.layout.joinedConnector(connectorRef(end, 0)) !== -1) return { town: id, station, end, found: !!s.found };
    }
  }
  return { error: `no line up to it: ${r?.why ?? ""}` };
});
check("3. setup: its plot bought, its rows learned, a line from a station up the peak to its halt's way in", !setup.error, JSON.stringify(setup));
await p.waitForTimeout(2500);
{
  const s = await summit();
  check("3. not open yet (no City): the track reaching it doesn't find it", !!s && !s.found, JSON.stringify({ found: s?.found }));
  await look(await sitePoint(), 1000, 0.95);
  await clearUi();
  const [x2, y2] = await screenOf(await sitePoint());
  await p.touchscreen.tap(x2, y2);
  await p.waitForFunction(() => !!document.querySelector(".wonder-card:not([hidden])"), null, { timeout: 15000 }).catch(() => {});
  const c = await card();
  check("3. …its card: the rows ticked, a City still to come", !!c && c.state === "closed" && c.needs.filter((n) => n.startsWith("✓")).length === 2 && c.needs.some((n) => n.startsWith("○") && n.includes("City")), JSON.stringify(c));
  await tap(".wonder-card .close");
}

// ---- 4. Setup: a City. It opens, and is found ---------------------------------------------------------------------
await said();
await p.evaluate(async () => {
  const { townLevel } = await import("/src/game/towns.ts");
  const w = window.woodrail;
  const t = w.world.landscape.towns[0];
  const bag = {};
  for (let k = 0; k < 3; k++) for (const [g, n] of Object.entries(townLevel(k).wants)) bag[g] = (bag[g] ?? 0) + n;
  w.economy.delivered.set(t.id, bag.planks ?? 0);
  w.economy.deliveredGoods.set(t.id, bag);
  w.invalidate();
});
await p.waitForFunction(() => window.woodrail.progress().bestLevel >= 3, null, { timeout: 60000 }).catch(() => {});
const opened = await p.waitForFunction(() => !!(window.woodrail.landscape.secrets ?? []).find((x) => x.kind === "summit")?.found, null, { timeout: 30000, polling: 500 }).then(() => true, () => false);
const halt = await p.evaluate(async () => {
  const { haltPieceOf } = await import("/src/game/secrets.ts");
  const { connectorRef, pieceOfRef } = await import("/src/track/layout.ts");
  const w = window.woodrail;
  const s = w.landscape.secrets.find((x) => x.kind === "summit");
  const h = haltPieceOf(w.layout, s);
  if (h === undefined) return null;
  const joined = w.layout.joinedConnector(connectorRef(h, 0));
  const d = w.economy.depotAtPiece(h);
  return { piece: h, type: w.layout.getPiece(h).type, before: joined === -1 ? null : w.layout.getPiece(pieceOfRef(joined)).type, stop: d ? d.role : null };
});
const msgs = await said();
check("4. a town grown into a City opens it: the track already there finds it, its toast", opened && msgs.some((m) => m.includes("Summit found!")), JSON.stringify(msgs));
check("4. …its halt laid as track, joined to the line on the top, a stop", !!halt && halt.type === "kit-secret-summit" && halt.before === "straight-108" && halt.stop === "town", JSON.stringify(halt));
await p.keyboard.press("Escape");

// ---- 5. Its card; Start --------------------------------------------------------------------------------------------
await p.evaluate(() => {
  const pr = window.woodrail.progress();
  pr.coins = 600;
  window.woodrail.hud.setCoins(pr.coins);
});
await look(await sitePoint(), 900, 0.95);
await p.waitForFunction(() => (window.woodrail.invalidate(), !!window.woodrail.propLibrary.model("kit:kit-secret-summit")), null, { timeout: 60000, polling: 500 }).catch(() => {});
await shot("4-found");
await clearUi();
{
  const [x, y] = await screenOf(await sitePoint(0, -40));
  await p.touchscreen.tap(x, y);
  await p.waitForFunction(() => !!document.querySelector(".wonder-card:not([hidden])"), null, { timeout: 15000 }).catch(() => {});
  const c = await card();
  check("5. a tap on the site opens its card: four stages, Start · 🪙 500 (44 px)", !!c && c.state === "building" && c.stages.length === 4 && !!c.start && c.start.text.includes("500") && !c.start.disabled && c.start.h >= 44, JSON.stringify(c));
  await shot("5-card");
  await tap(".wonder-card .wonder-start");
  await frames();
  const after = await card();
  const s = await summit();
  const coins = await p.evaluate(() => window.woodrail.progress().coins);
  check("5. Start tapped: 500 coins paid, the foundations under way, their goods to bring", coins === 100 && s.under === true && !after.start && after.stages[0].startsWith("now") && after.stages[0].includes("0/24") && after.stages[0].includes("0/20"), JSON.stringify({ coins, under: s.under, stages: after.stages }));
  await shot("5-started");
  await tap(".wonder-card .close");
}

// ---- 6. A train brings the last of the goods: the foundations built ------------------------------------------------
const train = await p.evaluate(async ({ end }) => {
  const w = window.woodrail;
  const s = w.landscape.secrets.find((x) => x.kind === "summit");
  // (Named shortcut: all but the last few in; the counting is the unit tests'.)
  s.got = { stone: 21, planks: 17 };
  const before = new Set(w.sim.trainIds());
  // The train on the line just short of the top's straight, facing up toward the halt.
  const { connectorRef, pieceOfRef } = await import("/src/track/layout.ts");
  const prev = pieceOfRef(w.layout.joinedConnector(connectorRef(end, 0)));
  let placed = { kind: "none" };
  for (const reversed of [false, true]) {
    for (const at of [20, 60]) {
      placed = w.sim.addTrain(["engine", "timber", "hopper"], { pieceId: prev, pathIndex: 0, reversed, s: at });
      if (placed.kind === "placed") break;
    }
    if (placed.kind === "placed") break;
  }
  if (placed.kind !== "placed") return { error: placed.kind };
  const id = w.sim.trainIds().find((t) => !before.has(t));
  const cars = w.sim.getTrain(id).cars;
  w.economy.setCargo(cars.find((c) => c.kind === "timber").id, "planks", 3);
  w.economy.setCargo(cars.find((c) => c.kind === "hopper").id, "stone", 3);
  w.invalidate();
  return { engine: cars.find((c) => c.kind === "engine").id };
}, setup);
check("6. setup: a train of planks and stone on the line below the top, the stage's goods all but these in", !train.error, JSON.stringify(train));
if (!train.error) {
  await said();
  const carAt = () =>
    p.evaluate((id) => {
      const w = window.woodrail;
      const o = w.trainView.carObject(id);
      if (!o) return null;
      const v = o.getWorldPosition(new w.camera.position.constructor());
      return { x: v.x, y: v.y, z: v.z };
    }, train.engine);
  await p.waitForFunction((id) => (window.woodrail.invalidate(), !!window.woodrail.trainView.carObject(id)), train.engine, { timeout: 30000, polling: 300 }).catch(() => {});
  const at = await carAt();
  if (at) await look(at, 520, 0.9);
  await clearUi();
  const on = at && (await screenOf({ ...(await carAt()), y: (at.y ?? 0) + 20 }));
  if (on) await p.touchscreen.tap(on[0], on[1]);
  await p.waitForFunction(() => window.woodrail.hud.engineCardOpen, null, { timeout: 20000 }).catch(() => {});
  await tap(".engine-card .chip.go");
  const going = await p.waitForFunction((id) => window.woodrail.sim.findCar(id)?.train.speed > 0, train.engine, { timeout: 30000 }).then(() => true, () => false);
  check("6. the engine tapped, Go: it sets off", going);
  await p.keyboard.press("Escape");
  let built = await p.waitForFunction(() => (window.woodrail.landscape.secrets.find((x) => x.kind === "summit").stage ?? 0) >= 1, null, { timeout: 240000, polling: 1000 }).then(() => true, () => false);
  if (!built) {
    // (It went the other way, down the hill: its card's way arrow turns it round (at once if it's moving; stood at the
    // end of the line, Go then sets it off), and on up.)
    await p.evaluate((id) => window.woodrail.interaction.openEngineCard(id), train.engine);
    await p.waitForFunction(() => window.woodrail.hud.engineCardOpen, null, { timeout: 20000 }).catch(() => {});
    await tap(".engine-card .chip.way");
    const stood = await p.evaluate((id) => !(window.woodrail.sim.findCar(id)?.train.speed > 0), train.engine);
    if (stood) await tap(".engine-card .chip.go");
    await p.keyboard.press("Escape");
    built = await p.waitForFunction(() => (window.woodrail.landscape.secrets.find((x) => x.kind === "summit").stage ?? 0) >= 1, null, { timeout: 240000, polling: 1000 }).then(() => true, () => false);
  }
  const s = await summit();
  const m = await said();
  check("6. it runs up to the halt and unloads: the foundations built (the payoff), their toast", built && s.stage === 1 && !s.under && m.some((x) => x.includes("foundations built")), JSON.stringify({ stage: s.stage, under: s.under, said: m }));
  await p.waitForFunction(() => (window.woodrail.invalidate(), !!window.woodrail.propLibrary.model("secret-summit-1")), null, { timeout: 60000, polling: 500 }).catch(() => {});
  await look(await sitePoint(), 900, 0.95);
  const stageDrawn = await p.evaluate(() => {
    let n = 0;
    window.woodrail.secretsView.group.traverse((o) => o.isMesh && n++);
    return n;
  });
  check("6. …the hotel's first stage drawn on the peak", stageDrawn > 0, `${stageDrawn} meshes`);
  await shot("6-built");
  await clearUi();
  {
    const [x, y] = await screenOf(await sitePoint(0, -40));
    await p.touchscreen.tap(x, y);
    await p.waitForFunction(() => !!document.querySelector(".wonder-card:not([hidden])"), null, { timeout: 15000 }).catch(() => {});
    const c = await card();
    check("6. …its card: the foundations ✓, Start · 🪙 1,000 for the lodge (short of coins: greyed)", !!c && c.stages[0].startsWith("done") && !!c.start && c.start.text.includes("1,000") && c.start.disabled, JSON.stringify(c));
    await tap(".wonder-card .close");
  }
  // The Journal's Achievements tab: the Wonders row.
  if (await p.evaluate(() => document.querySelector(".goals")?.classList.contains("collapsed"))) await tap(".goals-top > button");
  await tap('.goals-tab[aria-label="Achievements"]');
  const row = await p.evaluate(() => document.querySelector(".wonder-row")?.textContent ?? "");
  check("6. …the Journal's Wonders row: stage 2 of 4, the lodge to start", row.includes("Summit Railway") && row.includes("Stage 2 of 4") && row.includes("lodge"), row);
  await shot("6-journal");
  await p.keyboard.press("Escape");
}

// ---- 7. A reload ---------------------------------------------------------------------------------------------------
await p.evaluate(() => window.woodrail.sim.trainIds().forEach((id) => window.woodrail.sim.setLever(window.woodrail.sim.getTrain(id).cars.find((c) => c.kind === "engine")?.id ?? -1, 0)));
await p.waitForTimeout(3000); // (saved)
await p.reload();
await enterGame();
const back = await p.evaluate(async () => {
  const { haltPieceOf } = await import("/src/game/secrets.ts");
  const w = window.woodrail;
  const s = (w.landscape.secrets ?? []).find((x) => x.kind === "summit");
  return s ? { found: !!s.found, stage: s.stage ?? 0, halt: haltPieceOf(w.layout, s) !== undefined } : null;
});
check("7. after a reload: found, its foundations built, its halt there", !!back && back.found && back.stage === 1 && back.halt, JSON.stringify(back));
// ---- 7b. The halt on a line, by taps: riders up for opening night -------------------------------------------------
// (A user, 2026-11-30: "I don't seem to be able to select the summit railway halt as a stop". While a line was being
// made, a tap on the hotel or its halt opened the wonder's card instead.) Setup (named shortcut, not what's tested):
// opening night under way, its goods all in, so riders are all it lacks; Routes learned; a coach train standing at the
// town's station.
// The player's path: ☰ Lines, + New line, the town's station tapped, the hotel tapped (a stop: its halt), Done, the
// coach train added from the line's sheet. The payoff: riders off at the halt, opening night's count going up.
{
  const ready = await p.evaluate(async ({ station }) => {
    const w = window.woodrail;
    const s = w.landscape.secrets.find((x) => x.kind === "summit");
    s.stage = 3;
    s.under = true;
    s.got = { bread: 10, icecream: 8 };
    s.ridersFrom = s.trips ?? 0;
    for (const id of [...w.sim.trainIds()]) w.sim.removeTrain(id);
    // (Lines, on ☰, come with Routes: learned here, research isn't what's tested.)
    w.learn("routes");
    // (Riders wait at stations once Passengers is learned: learned here too.)
    w.learn("passengers");
    const town = w.economy.depotAtPiece(station);
    const { haltOfSite } = await import("/src/game/secrets.ts");
    const halt = w.economy.depotAtPiece(haltOfSite(w.world, s));
    let placed = { kind: "none" };
    for (const reversed of [false, true]) {
      placed = w.sim.addTrain(["engine", "passenger", "passenger"], { pieceId: station, pathIndex: 0, reversed, s: 20 });
      if (placed.kind === "placed") break;
    }
    if (placed.kind !== "placed" || !town || !halt) return { error: placed.kind, town: town?.id, halt: halt?.id };
    w.invalidate();
    return { town: town.id, halt: halt.id, engine: w.sim.getTrain(placed.trainId).cars[0].id };
  }, setup);
  check("7b. setup: opening night under way, its goods in; a coach train at the town's station", !ready.error, JSON.stringify(ready));
  if (!ready.error) {
    await clearUi();
    const sheetOpen = await newLine();
    check("7b. ☰ Lines, + New line: the line sheet open, a line being made", sheetOpen, JSON.stringify(await linesState()));
    if (!sheetOpen) throw new Error("7b: no line sheet");
    const sheetStops = () => p.evaluate(() => {
      const w = window.woodrail;
      const l = w.economy.lines.get(w.lines?.sheetLine?.() ?? -1);
      return l ? l.stops.map((x) => x.depotId) : [];
    });
    // The town's station, by its yard.
    const yard = await p.evaluate((id) => window.woodrail.depotView.placeSpots().find((x) => x.depotId === id), ready.town);
    if (yard) {
      await look(yard, 1300, 0.7);
      await settle();
      const [x, y] = await screenOf(yard);
      await p.touchscreen.tap(x, y);
      await p.waitForTimeout(600);
    }
    const first = await sheetStops();
    check("7b. + New line, the town's station tapped: a stop", first.includes(ready.town), JSON.stringify({ first, yard: !!yard }));
    // The hotel tapped: its halt is the stop (not its card). (The sheet's own framing of the station first: it's asked
    // for on a frame, and a loaded machine's late frame glided the view back off the hotel, so the tap missed: CI.)
    await settle();
    await look(await sitePoint(), 900, 0.6);
    await settle();
    {
      const [x, y] = await screenOf(await sitePoint(0, -40));
      await p.touchscreen.tap(x, y);
      await p.waitForTimeout(600);
    }
    const both = await sheetStops();
    const cardOpen = await p.evaluate(() => !!document.querySelector(".wonder-card:not([hidden])"));
    check("7b. …the Summit hotel tapped: its halt a stop on the line (not its card)", both.includes(ready.halt) && !cardOpen, JSON.stringify({ both, halt: ready.halt, cardOpen }));
    await shot("7b-line");
    await p.waitForFunction(() => !!document.querySelector(".ls-add-train"), null, { timeout: 15000 }).catch(() => {});
    await tap(`.ls-add-train[data-engine='${ready.engine}']`);
    const running = await p.evaluate((e) => window.woodrail.economy.lineIdOf.get(e) !== undefined, ready.engine);
    check("7b. the coach train added from the line's sheet runs it", running, JSON.stringify({ running }));
    await tap(".ls-done");
    await clearUi();
    // The engine tapped, Go: it sets off on its line.
    const carPos = () =>
      p.evaluate((id) => {
        const w = window.woodrail;
        const o = w.trainView.carObject(id);
        if (!o) return null;
        const v = o.getWorldPosition(new w.camera.position.constructor());
        return { x: v.x, y: v.y, z: v.z };
      }, ready.engine);
    const at = await carPos();
    if (at) await look(at, 520, 0.9);
    await settle();
    await clearUi();
    const on = at && (await screenOf({ ...(await carPos()), y: (at.y ?? 0) + 20 }));
    if (on) await p.touchscreen.tap(on[0], on[1]);
    await p.waitForFunction(() => window.woodrail.hud.engineCardOpen, null, { timeout: 20000 }).catch(() => {});
    await tap(".engine-card .chip.go");
    const going = await p.waitForFunction((id) => window.woodrail.sim.findCar(id)?.train.speed > 0, ready.engine, { timeout: 30000 }).then(() => true, () => false);
    check("7b. the engine tapped, Go: it sets off on the line", going);
    await p.keyboard.press("Escape");
    // The payoff: riders off at the halt, counted for opening night.
    // (The game's own sim and economy ticks, as Game.frame runs them, ahead of SwiftShader's few frames a second, as
    // e2e:routes-ux does, people arriving each second as main.ts has them: up to 20 minutes of game time, a minute at a
    // time. Riders are paid and counted in the economy's tick: `onAlight`, src/game/passengers.ts.)
    let riders = 0;
    for (let minute = 0; minute < 20 && riders === 0; minute++) {
      riders = await p.evaluate(async () => {
        const w = window.woodrail;
        const { ridersSince } = await import("/src/game/wonders.ts");
        const { peopleArrive } = await import("/src/game/passengers.ts");
        const s = w.landscape.secrets.find((x) => x.kind === "summit");
        const clock = (window.__peopleClock ??= new Map());
        for (let i = 0; i < 60 * 120 && ridersSince(s) === 0; i++) {
          w.sim.tick();
          w.economy.tick();
          // (People come to the stations each game second, as main.ts's second does.)
          if (i % 120 === 119) peopleArrive(w.world, w.progress(), 1, clock);
        }
        w.invalidate();
        return ridersSince(s);
      });
    }
    const diag = riders > 0 ? null : await p.evaluate(({ engine, town, halt }) => {
      const w = window.woodrail;
      const f = w.sim.findCar(engine);
      const t = f?.train;
      const d = w.economy.depot(town);
      return { paused: w.paused, speed: t?.speed, lever: t?.cars[0]?.lever, piece: t?.bogies?.[0]?.pieceId, line: w.economy.lineIdOf.get(engine), next: w.economy.nextStopOf?.(engine), waiting: d?.waiting?.length ?? d?.people?.length, sim: w.simSeconds };
    }, ready);
    check("7b. the line runs: riders get off at the Summit halt, opening night's riders counting up (the payoff)", riders > 0, JSON.stringify({ riders, diag }));
    await look(await sitePoint(), 900, 0.6);
    await settle();
    const [x, y] = await screenOf(await sitePoint(0, -40));
    await p.touchscreen.tap(x, y);
    await p.waitForFunction(() => !!document.querySelector(".wonder-card:not([hidden])"), null, { timeout: 15000 }).catch(() => {});
    const c = await card();
    check("7b. its card says how: put the halt on a line from a town", !!c && c.note.includes("on a line"), JSON.stringify(c?.note));
    await tap(".wonder-card .close");
  }
}
// ---- 8. Opening night: the last stage done, its day (the scene), the sticker; not played again after a reload --------
await p.evaluate(() => {
  const h = window.woodrail.hud;
  window.__said = [];
  const f = h.toast.bind(h);
  h.toast = (m, ...a) => (m && window.__said.push(m), f(m, ...a));
});
const night = await p.evaluate(async ({ end }) => {
  const w = window.woodrail;
  const s = w.landscape.secrets.find((x) => x.kind === "summit");
  // (Named shortcut: the lodge and the glass dining room built, opening night under way, its riders in and all its
  // goods but the last loaf: the stages' counting is the unit tests'; the payoff here is the day.)
  s.stage = 3;
  s.under = true;
  s.got = { bread: 9, icecream: 8 };
  s.trips = Math.max(s.trips ?? 0, 80);
  s.ridersFrom = s.trips - 80;
  for (const id of [...w.sim.trainIds()]) w.sim.removeTrain(id);
  const before = new Set(w.sim.trainIds());
  const { connectorRef, pieceOfRef } = await import("/src/track/layout.ts");
  const prev = pieceOfRef(w.layout.joinedConnector(connectorRef(end, 0)));
  let placed = { kind: "none" };
  for (const reversed of [false, true]) {
    for (const at of [20, 60]) {
      placed = w.sim.addTrain(["engine", "van"], { pieceId: prev, pathIndex: 0, reversed, s: at });
      if (placed.kind === "placed") break;
    }
    if (placed.kind === "placed") break;
  }
  if (placed.kind !== "placed") return { error: placed.kind };
  const id = w.sim.trainIds().find((t) => !before.has(t));
  const cars = w.sim.getTrain(id).cars;
  w.economy.setCargo(cars.find((c) => c.kind === "van").id, "bread", 1);
  w.invalidate();
  return { engine: cars.find((c) => c.kind === "engine").id, train: id };
}, setup);
check("8. setup: opening night under way, all in but a loaf of bread, a van with it on the line below the top", !night.error, JSON.stringify(night));
if (!night.error) {
  // The player's Go, from the engine's card: tapped on the train.
  const carAt = () =>
    p.evaluate((id) => {
      const o = window.woodrail.trainView.carObject(id);
      if (!o) return null;
      const v = o.getWorldPosition(new window.woodrail.camera.position.constructor());
      return { x: v.x, y: v.y, z: v.z };
    }, night.engine);
  await p.waitForFunction((id) => (window.woodrail.invalidate(), !!window.woodrail.trainView.carObject(id)), night.engine, { timeout: 30000, polling: 300 }).catch(() => {});
  const at = await carAt();
  // (From high over it: the hotel, three stages up by now, stands between a lower camera and the train.)
  if (at) await look(at, 700, 0.35);
  await clearUi();
  const on = at && (await screenOf({ ...(await carAt()), y: (at.y ?? 0) + 20 }));
  if (on) await p.touchscreen.tap(on[0], on[1]);
  await p.waitForFunction(() => window.woodrail.hud.engineCardOpen, null, { timeout: 20000 }).catch(() => {});
  await tap(".engine-card .chip.go");
  const going8 = await p.waitForFunction((id) => window.woodrail.sim.findCar(id)?.train.speed > 0, night.engine, { timeout: 30000 }).then(() => true, () => false);
  check("8. the engine tapped, Go: it sets off", going8, JSON.stringify(await p.evaluate(() => ({ card: window.woodrail.hud.engineCardOpen, trains: window.woodrail.sim.trainIds().length }))));
  await p.keyboard.press("Escape");
  // Watched from now on, every 50 ms: the day runs on the test clock (scripts/e2e/lib/fast.mjs), over in about a second,
  // so a look after the stage is seen done can miss it. The fireworks seen, and the frames drawn while they were up:
  // counted at each draw (the frame's post.render), not between two samples. A slow software frame (CI) can take longer
  // than the show, so samples could see it up once with no frame between them.
  await p.evaluate(() => {
    const w = window.woodrail;
    const seen = (window.__day = { fireworks: false, frames: 0 });
    const render = w.post.render;
    w.post.render = function (...a) {
      if (w.scene.getObjectByName("fireworks")) {
        seen.fireworks = true;
        seen.frames++;
      }
      return render.apply(this, a);
    };
    window.__dayStop = () => (w.post.render = render);
  });
  // (Waited on game time, not real time: on CI's runners a game second takes several real ones, and a real-time limit
  // reversed the train while it was still on its way: gameWait, below.)
  const done = () => gameWait(() => (window.woodrail.landscape.secrets.find((x) => x.kind === "summit").stage ?? 0) >= 4, null, 240);
  let built = await done();
  if (!built) {
    // (Not there yet: it went the other way. Turned round as its card's way arrow does: the engine's lever the other way.)
    await p.evaluate((id) => {
      const w = window.woodrail;
      const f = w.sim.findCar(id);
      if (f) w.sim.setLever(id, f.train.cars[f.index].lever === -1 ? 1 : -1);
    }, night.engine);
    built = await done();
  }
  // The day plays at once: fireworks over the hotel, frames drawn for it. Read once the show is over (its fireworks
  // gone, up to a minute of real time), not after a fixed 1.5 s: a loaded runner hadn't drawn its first frame by then.
  const playing = await p.evaluate(async () => {
    const w = window.woodrail;
    const t0 = performance.now();
    await new Promise((r) => setTimeout(r, 500));
    while (w.scene.getObjectByName("fireworks") && performance.now() - t0 < 60000) await new Promise((r) => setTimeout(r, 250));
    window.__dayStop();
    return { fireworks: window.__day.fireworks, frames: window.__day.frames, day: !!w.landscape.secrets.find((x) => x.kind === "summit").day };
  });
  const m = await said();
  if (!built)
    console.log("8 diag", JSON.stringify(await p.evaluate((id) => {
      const w = window.woodrail;
      const f = w.sim.findCar(id);
      const s = w.landscape.secrets.find((x) => x.kind === "summit");
      return { speed: f?.train.speed, lever: f?.train.lever, piece: f?.train.cars[0]?.pieceId, cargo: f && w.economy.cargoOf?.(f.train.cars[1].id), got: s.got, under: s.under, stage: s.stage, ridersFrom: s.ridersFrom, trips: s.trips };
    }, night.engine)));
  check("8. the bread in: the Summit hotel opens (the payoff), its toast", built && m.some((x) => x.includes("Summit hotel opens")), JSON.stringify({ built, said: m }));
  // (Frames drawn at all: the headless page draws the whole hotel in software, a few frames a second; 0 once it ends, below.)
  check("8. …its day plays: fireworks over the hotel, drawn while it plays, marked played", playing.fireworks && playing.frames > 0 && playing.day, JSON.stringify(playing));
  await shot("8-day");
  // A tap on the view ends it where it is.
  const vp = p.viewportSize();
  await p.touchscreen.tap(vp.width / 2, vp.height * 0.35);
  const ended = await p.waitForFunction(() => !window.woodrail.scene.getObjectByName("fireworks"), null, { timeout: 5000 }).then(() => true, () => false);
  check("8. a tap ends it: the fireworks gone", ended);
  await p.evaluate((id) => window.woodrail.sim.setLever(id, 0), night.engine);
  await p.keyboard.press("Escape");
  const still = await p.evaluate(async () => {
    const w = window.woodrail;
    // (Paused for the count (a harness shortcut, as the pause button does): what's checked is that the day's show leaves nothing drawing, and its flourishes run on
    // the frame's own clock, paused or not. Running, the town's people arrive at its platform on game time and each new
    // peg doll is drawn (`showWaiting` → `setWaiting`, once a second: a real change, a shadow caster), and one now and
    // then fell in the 3 s: QA 2026-12-05, 1 frame.)
    w.paused = true;
    // (Settled first, as in 2.)
    const settled = await Promise.race([w.settled(3).then(() => true), new Promise((r) => setTimeout(() => r(false), 120000))]);
    const n0 = w.framesDrawn;
    await new Promise((r) => setTimeout(r, 3000));
    const frames = w.framesDrawn - n0;
    w.paused = false;
    return { frames, settled };
  });
  check("8. …and then nothing drawn while still (0 frames)", still.settled && still.frames === 0, JSON.stringify(still));
  await look(await sitePoint(), 900, 0.95);
  await p.waitForFunction(() => (window.woodrail.invalidate(), !!window.woodrail.propLibrary.model("secret-summit-4")), null, { timeout: 60000, polling: 500 }).catch(() => {});
  await shot("8-built");
  const sticker = await p.waitForFunction(() => window.woodrail.stickers().has("wonder-summit"), null, { timeout: 30000 }).then(() => true, () => false);
  check("8. the Summit Railway sticker earned", sticker);
  await p.waitForTimeout(3000); // (saved)
  await p.reload();
  await enterGame();
  const again = await p.evaluate(async () => {
    const w = window.woodrail;
    await new Promise((r) => setTimeout(r, 2500));
    const s = w.landscape.secrets.find((x) => x.kind === "summit");
    return { stage: s.stage, day: !!s.day, fireworks: !!w.scene.getObjectByName("fireworks"), sticker: w.stickers().has("wonder-summit") };
  });
  check("8. after a reload: built, its day not played again, the sticker kept", again.stage === 4 && again.day && !again.fireworks && again.sticker, JSON.stringify(again));
}
// ---- 9. After: the hotel's month's order of treats, brought by train: its bonus, and 4× fares ------------------------
{
  await p.evaluate(() => {
    const h = window.woodrail.hud;
    window.__said = [];
    const f = h.toast.bind(h);
    h.toast = (m, ...a) => (m && window.__said.push(m), f(m, ...a));
  });
  // The order is the month's: a new month brings a new one (another treat, none in). Set up as a month begins, so the
  // train has the month (MONTH_S, 2 minutes of game time) to bring the last of it.
  await p.waitForFunction(
    async () => {
      const { MONTH_S } = await import("/src/game/calendar.ts");
      const w = window.woodrail;
      const s = w.landscape.secrets.find((x) => x.kind === "summit");
      return w.simSeconds % MONTH_S < 10 && s.order?.month === Math.floor(w.simSeconds / MONTH_S);
    },
    null,
    { timeout: 300000, polling: 250 },
  ).catch(() => {});
  const order = await p.evaluate(async ({ end }) => {
    const w = window.woodrail;
    const s = w.landscape.secrets.find((x) => x.kind === "summit");
    if (!s.order) return { error: "no order" };
    const { canCarry } = await import("/src/economy/cargo.ts");
    const wagon = ["van", "reefer", "tanker", "timber", "hopper"].find((k) => canCarry(k, s.order.kind));
    // (Named shortcut: all of the month's order in but one; its counting is the unit tests'.)
    s.order.got = s.order.want - 1;
    for (const id of [...w.sim.trainIds()]) w.sim.removeTrain(id);
    const before = new Set(w.sim.trainIds());
    const { connectorRef, pieceOfRef } = await import("/src/track/layout.ts");
    const prev = pieceOfRef(w.layout.joinedConnector(connectorRef(end, 0)));
    let placed = { kind: "none" };
    for (const reversed of [false, true]) {
      for (const at of [20, 60]) {
        placed = w.sim.addTrain(["engine", wagon], { pieceId: prev, pathIndex: 0, reversed, s: at });
        if (placed.kind === "placed") break;
      }
      if (placed.kind === "placed") break;
    }
    if (placed.kind !== "placed") return { error: placed.kind, wagon };
    const id = w.sim.trainIds().find((t) => !before.has(t));
    const cars = w.sim.getTrain(id).cars;
    w.economy.setCargo(cars[1].id, s.order.kind, 1);
    w.invalidate();
    return { engine: cars[0].id, train: id, kind: s.order.kind, wagon, coins: w.progress().coins };
  }, setup);
  check("9. setup: the built hotel's order for the month, all in but one, a wagon with it on the line below", !order.error, JSON.stringify(order));
  if (!order.error) {
    await said();
    // Its card says what it wants this month.
    await clearUi();
    await look(await sitePoint(), 900, 0.6);
    {
      const [x, y] = await screenOf(await sitePoint(0, -40));
      await p.touchscreen.tap(x, y);
      await p.waitForFunction(() => !!document.querySelector(".wonder-card:not([hidden])"), null, { timeout: 15000 }).catch(() => {});
      const c = await card();
      check("9. its card: built, the month's treats wanted, what they give", !!c && c.state === "done" && c.note.includes("wants") && c.note.includes("3×") && c.note.includes("4×"), JSON.stringify(c));
      await tap(".wonder-card .close");
    }
    await p.evaluate((id) => {
      const w = window.woodrail;
      w.sim.setLever(id, 1);
    }, order.engine);
    // (Game time: the order's month is about 110 game seconds from here. A real-time limit ran out on CI with the train
    // still climbing; it was reversed away and the month turned, its order starting again from none.)
    const paid = () => gameWait((c0) => window.woodrail.progress().coins >= c0 + 300, order.coins, 110);
    let got = await paid();
    if (!got) {
      // (Not there yet: it went the other way. Turned round as its card's way arrow does: the engine's lever the other way.)
      await p.evaluate((id) => {
        const w = window.woodrail;
        const f = w.sim.findCar(id);
        if (f) w.sim.setLever(id, f.train.cars[f.index].lever === -1 ? 1 : -1);
      }, order.engine);
      got = await paid();
    }
    const m = await said();
    const s = await summit();
    if (!got)
      console.log("9 diag", JSON.stringify(await p.evaluate((id) => {
        const w = window.woodrail;
        const t = w.sim.findCar(id)?.train;
        return { paused: w.paused, sim: w.simSeconds, speed: t?.speed, lever: t?.cars[0]?.lever, piece: t?.bogies?.[0]?.pieceId, cargo: t?.cars.map((c) => w.economy.cargoOf?.(c.id) ?? null), derailed: t?.derailed, trains: w.sim.trainIds().length };
      }, order.engine)));
        // (The payoff: the bonus paid and said, `payOrder` once the order's filled. The order itself is read after: a new
    // month's may stand in its place by then.)
    check("9. the train brings the last of them (the payoff): 🪙 300 paid, said, the order filled", got && m.some((x) => x.includes("treats are in")), JSON.stringify({ got, order: s.order, said: m }));
    await p.evaluate((id) => window.woodrail.sim.setLever(id, 0), order.engine);
  }
}
// ---- 10. The user's map: the Summit's halt picked as a stop -----------------------------------------------------------
// (docs/agents/reports/2026-11-30-summit-halt-not-a-stop.txt: the foundations started, the halt laid and joined at
// both ends, on none of its eleven lines: a tap on the hotel while a line's sheet was open opened the wonder's card.)
// Opened by the dev-only #load= link (as e2e:copy-map does); ☰ Lines, a line's sheet, the hotel tapped.
{
  const text = readFileSync(`${ROOT}/docs/agents/reports/2026-11-30-summit-halt-not-a-stop.txt`, "utf8").trim();
  // (A query of its own, so the page loads again: the hash alone changing wouldn't.)
  await p.goto(`${PAGE}?map=user#load=${encodeURIComponent(text)}`);
  // (A #load= link opens straight into its game, no title: as e2e:copy-map waits for it.)
  await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 240000 });
  await settle();
  await p.keyboard.press("Escape");
  const before = await p.evaluate(async () => {
    const w = window.woodrail;
    const { haltOfSite } = await import("/src/game/secrets.ts");
    const s = w.landscape.secrets.find((x) => x.kind === "summit");
    const halt = s ? w.economy.depotAtPiece(haltOfSite(w.world, s)) : undefined;
    return { halt: halt?.id ?? -1, lines: w.economy.lines.size, on: [...w.economy.lines.values()].filter((l) => l.stops.some((x) => x.depotId === halt?.id)).length };
  });
  check("10. the user's map: the Summit's halt laid, a stop, on no line", before.halt !== -1 && before.lines > 0 && before.on === 0, JSON.stringify(before));
  await clearUi();
  check("10. ☰ Lines, + New line: the line sheet open", await newLine(), JSON.stringify(await linesState()));
  await look(await sitePoint(), 900, 0.6);
  await settle();
  {
    const [x, y] = await screenOf(await sitePoint(0, -40));
    await p.touchscreen.tap(x, y);
    await p.waitForTimeout(600);
  }
  const picked = await p.evaluate((halt) => {
    const w = window.woodrail;
    const l = w.economy.lines.get(w.lines?.sheetLine?.() ?? -1);
    return { stops: l ? l.stops.map((x) => x.depotId) : [], card: !!document.querySelector(".wonder-card:not([hidden])"), halt };
  }, before.halt);
  check("10. …+ New line, the hotel tapped: its halt is the line's stop (not its card)", picked.stops.includes(before.halt) && !picked.card, JSON.stringify(picked));
  await shot("10-user-map");
}
check("no errors on the page", errors.length === 0, errors.slice(0, 3).join(" | "));

console.log(`${checks - failures}/${checks} passed`);
await b.close();
await server.close();
process.exit(failures > 0 ? 1 : 0);
