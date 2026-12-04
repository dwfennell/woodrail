// End-to-end yard machines (Game mode; docs/superpowers/specs/2026-11-29-yard-machines.md), with the mouse at 1200×800:
//
//   1. A line with a mine on it, and a hopper train run in to the mine: the crane fills its three hoppers with coal.
//      The time it takes is counted (game ticks, from the first load till the last hopper is full).
//   2. Big cranes learned: the Industries tab's Loading shelf has the coal chute. Dragged from the tray onto the straight
//      next to the mine's yard, it splices in, joined to the yard.
//   3. Its card (a click on it): "Coal and ore 2× as fast at Mine". The mine's card: "🏗 Coal chute: coal and ore 2× as
//      fast".
//   4. The payoff: the same hopper train run in again is filled measurably faster (about 0.6× the time: each crane
//      move and run is halved, the train's pulling up isn't; asserted under 0.65×), no coins earned for it, the
//      coal coming off the mine's own pile (no endless heap: the pile goes down by what the hoppers hold). The chute
//      moves (its look: `standingAt`) while the crane works the coal.
//   5. Taken up again: the next train is as slow as the first.
//
// Harness shortcuts (named): Mines and Big cranes are learned with the game's own `learn` (the study at a College
// isn't what's tested), the coal chute put in the toy box (as the workshop would make it for 5 planks), the line and
// the mine laid by the editor, coal put on the mine's pile and the train put down by the sim. What's under test, the
// chute's drop from the tray and the loading, is the player's path.
//
// Usage: npm run e2e:yard-machines [-- <out dir>]   (default out: e2e-out/yard-machines)
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { pinClocksIn, stillIndustriesIn } from "../../scripts/e2e/pin-clocks.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = process.argv[2] ?? "e2e-out/yard-machines";
mkdirSync(OUT, { recursive: true });
const server = await createServer({ root: ROOT, configFile: `${ROOT}/vite.config.ts`, server: { port: 5363, strictPort: false }, logLevel: "error" });
await server.listen();
const PAGE = server.resolvedUrls.local[0];
const CHROMIUM = process.env.CHROMIUM_PATH ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const b = await chromium.launch({ executablePath: CHROMIUM, headless: false, args: ["--headless=new", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
pinClocksIn(b);
stillIndustriesIn(b);
const p = await b.newPage({ viewport: { width: 1200, height: 800 } });
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
p.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});
await p.addInitScript(() => localStorage.setItem("woodrail.helpSeen", "1"));
let failures = 0;
const check = (what, ok, detail = "") => {
  if (!ok) failures++;
  console.log(ok ? "PASS" : "FAIL", what, detail);
};
const shot = (n) => p.screenshot({ path: `${OUT}/${n}.png`, timeout: 120000 }).catch((e) => console.log(`(no picture ${n}: ${e.message.split("\n")[0]})`));
const settle = () => p.evaluate(() => Promise.race([window.woodrail.settled(3), new Promise((r) => setTimeout(r, 20000))]));
const clickText = async (selector, text) => {
  const box = await p.evaluate(
    ({ selector, text }) => {
      const el = [...document.querySelectorAll(selector)].find((e) => e.textContent.trim().startsWith(text) && e.getBoundingClientRect().width > 0);
      if (!el) return null;
      el.scrollIntoView({ inline: "center" });
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    },
    { selector, text },
  );
  if (!box) return false;
  await p.mouse.click(box.x, box.y);
  await p.waitForTimeout(400);
  return true;
};
/** A piece's middle along its track, on screen. */
const screenOfPiece = (id) =>
  p.evaluate((id) => {
    const w = window.woodrail;
    const piece = w.layout.getPiece(id);
    // (Halfway along it: a long straight is 216, the chute 108.)
    const half = piece.type === "kit-coal-chute" ? 54 : 108;
    const c = new w.camera.position.constructor(piece.pose.x + Math.cos(piece.pose.heading) * half, piece.y, piece.pose.z + Math.sin(piece.pose.heading) * half).project(w.camera);
    const r = w.canvas.getBoundingClientRect();
    return { x: r.left + ((c.x + 1) / 2) * r.width, y: r.top + ((1 - c.y) / 2) * r.height };
  }, id);
const lookAt = async (id, d = 700) => {
  await p.evaluate(
    ({ id, d }) => {
      const w = window.woodrail;
      const pose = w.layout.getPiece(id).pose;
      w.director.glideTo(new w.camera.position.constructor(pose.x + 108 * Math.cos(pose.heading), 0, pose.z + 108 * Math.sin(pose.heading)), d, { duration: 0.1 });
    },
    { id, d },
  );
  await p.waitForTimeout(800);
  await settle();
};

try {
  await p.goto(PAGE);
  await p.waitForFunction(() => window.woodrail?.title?.shown, null, { timeout: 240000 });
  await p.evaluate(() => [...document.querySelectorAll(".title-card.mode-game button")].find((b) => !b.hidden && b.classList.contains("primary")).click() || (document.querySelector('.new-game-sheet:not([hidden]) [data-hills="hilly"]')?.click(), document.querySelector(".new-game-sheet:not([hidden]) .new-game-start")?.click()));
  await p.waitForFunction(() => window.woodrail?.mode?.() === "game" && !window.woodrail.title.shown && !!document.querySelector("#loading.done"), null, { timeout: 180000 });
  await settle();
  await p.keyboard.press("Escape");
  await p.evaluate(() => document.querySelector(".coach:not([hidden]) .coach-skip")?.click());

  // 1. A line on clear ground: a turnback, two straights (the train comes from there), the mine swapped in for the
  // third straight, two straights (the chute goes on the first), a turnback.
  const line = await p.evaluate(() => {
    const w = window.woodrail;
    w.learn("mines");
    const i = w.interaction;
    const seq = ["buffer-turnback", "straight-216", "straight-216", "straight-216", "straight-216", "straight-216", "buffer-turnback"];
    const why = {};
    const c = (id, k) => w.layout.worldConnector(id * 8 + k, { x: 0, z: 0, heading: 0, y: 0, kind: "peg" });
    for (let ring = 2; ring < 30; ring++)
      for (let k = 0; k < 16; k++)
        for (const heading of [0, Math.PI / 2]) {
          const a = (k * Math.PI) / 8;
          let t = { x: Math.round((Math.cos(a) * ring * 300) / 18) * 18, z: Math.round((Math.sin(a) * ring * 300) / 18) * 18, heading };
          const ids = [];
          let ok = true;
          for (const type of seq) {
            const pose = { x: t.x, z: t.z, heading: t.heading };
            if (i.placement(type, false, pose, 0, -1).reason) {
              ok = false;
              break;
            }
            const id = w.editor().place(type, pose, 0, false);
            ids.push(id);
            t = c(id, type === "buffer-turnback" ? 0 : 1);
          }
          // The mine swapped in on the third straight (as a drop would splice one into a line; the harness's, as
          // e2e:warehouse's): only where its yard fits.
          if (ok) {
            const m = w.editor().swap(ids[3], "depot-mine");
            if (m !== -1 && m !== undefined) {
              ids[3] = m;
              return { ids };
            }
            why.swap = (why.swap ?? 0) + 1;
          }
          for (const id of ids.reverse()) if (w.layout.getPiece(id)) w.editor().remove(id);
        }
    return { why };
  });
  check("setup: a line with a mine on it", !!line?.ids, JSON.stringify(line));
  if (!line?.ids) throw new Error("no line");
  const mine = await p.evaluate(async (ids) => {
    const w = window.woodrail;
    const d = w.economy.depotAtPiece(ids[3]);
    return d ? d.id : -1;
  }, line.ids);
  check("…the mine's yard is a depot", mine !== -1, String(mine));

  /**
   * A train of an engine and three hoppers put down on the line's first straight and run in to the mine, the coal on
   * its pile set to 40: ticks from its first load to its last hopper full (the game paused, ticked here: the time is
   * the game's own, not the page's). Also: how many ticks the chute stood working, and coal off the pile.
   */
  const runIn = () =>
    p.evaluate(
      async ({ ids, mine }) => {
        const w = window.woodrail;
        const { CARGO } = await import("/src/economy/cargo.ts");
        w.paused = true;
        for (const id of [...w.sim.trainIds()]) w.sim.removeTrain(id);
        const d = w.economy.depot(mine);
        d.piles[CARGO.coal.index] = 40;
        const placed = w.sim.addTrain(["engine", "hopper", "hopper", "hopper"], { pieceId: ids[2], pathIndex: 0, reversed: false, s: 200 });
        if (placed.kind !== "placed") return { placed: placed.kind };
        const t = w.sim.getTrain(placed.trainId);
        w.sim.setLever(t.cars[0].id, 1);
        const hoppers = t.cars.filter((c) => c.kind === "hopper").map((c) => c.id);
        const chute = w.layout.pieceIds().find((id) => w.layout.getPiece(id).type === "kit-coal-chute");
        const aboard = () => hoppers.reduce((n, id) => n + w.economy.cargoOf(id).count, 0);
        const full = () => hoppers.every((id) => w.economy.cargoOf(id).count >= w.economy.wagonCapacity);
        const moved0 = w.economy.loadsMoved;
        const coins0 = w.progress().coins;
        const made0 = w.economy.made[CARGO.coal.index];
        let first = -1;
        let working = 0;
        let k = 0;
        for (; k < 30 * 600; k++) {
          w.sim.tick();
          w.economy.tick();
          if (first === -1 && w.economy.loadsMoved > moved0) first = k;
          if (chute !== undefined && w.economy.standingAt(chute)) working++;
          if (first !== -1 && full()) break;
        }
        const made = w.economy.made[CARGO.coal.index] - made0;
        return { placed: "placed", ticks: first === -1 ? -1 : k - first, full: full(), aboard: aboard(), pile: d.piles[CARGO.coal.index], made, working, coins: w.progress().coins - coins0 };
      },
      { ids: line.ids, mine },
    );

  const plain = await runIn();
  check("1. a hopper train at the mine is filled with coal (no machine)", plain.placed === "placed" && plain.full && plain.ticks > 0, JSON.stringify(plain));
  await p.evaluate(() => {
    window.woodrail.paused = false;
    window.woodrail.invalidate();
  });

  // 2. Big cranes learned; the coal chute is on the Loading shelf, one in the toy box.
  await p.evaluate(() => {
    const w = window.woodrail;
    for (const id of [...w.sim.trainIds()]) w.sim.removeTrain(id);
    w.learn("big-cranes");
    w.progress().add("piece:kit-coal-chute", 1);
    w.hud.refreshTrayBadges();
    w.hud.trayLearned();
    w.invalidate();
  });
  await lookAt(line.ids[4]);
  await clickText(".tabs button", "Industries");
  await clickText(".tray-item.tray-group", "Loading");
  const onShelf = await p.evaluate(() => !!document.querySelector(".tray-item[data-key='piece:kit-coal-chute']"));
  check("2. Big cranes learned: the coal chute on the Industries tab's Loading shelf", onShelf);
  const from = await p.evaluate(() => {
    const el = document.querySelector(".tray-item[data-key='piece:kit-coal-chute']");
    el.scrollIntoView({ inline: "center" });
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  const to = await screenOfPiece(line.ids[4]);
  await p.mouse.move(from.x, from.y);
  await p.mouse.down();
  for (let k = 1; k <= 24; k++) {
    await p.mouse.move(from.x + ((to.x - from.x) * k) / 24, from.y + ((to.y - from.y) * k) / 24);
    await p.waitForTimeout(40);
  }
  await p.waitForTimeout(500);
  await shot("1-dragging-chute");
  await p.mouse.up();
  await p.waitForTimeout(800);
  const chute = await p.evaluate(() => {
    const w = window.woodrail;
    const id = w.layout.pieceIds().find((i) => w.layout.getPiece(i).type === "kit-coal-chute");
    return id === undefined ? null : id;
  });
  check("…dragged from the tray onto the straight by the mine, it splices in", chute !== null, `toast: ${await p.evaluate(() => document.querySelector(".toast")?.textContent ?? "")}`);
  if (chute === null) throw new Error("no chute");
  const joined = await p.evaluate(({ chute, mine }) => {
    const w = window.woodrail;
    const y = w.economy.yardBoosts().yardsOf.get(chute) ?? [];
    return { yards: y.map((a) => ({ depot: a.depotId, goods: a.goods })), mine, depotHere: w.economy.depotAtPiece(chute)?.role ?? null };
  }, { chute, mine });
  check("…joined to the mine's yard, for coal and ore; no depot of its own (no endless heap)", joined.yards.length === 1 && joined.yards[0].depot === mine && joined.yards[0].goods.join() === "coal,ore" && joined.depotHere === null, JSON.stringify(joined));
  await p.evaluate(() => window.woodrail.kitView.load("kit-coal-chute").then(() => window.woodrail.syncKits(true)));

  // 3. Its card, by a click on it; the mine's card.
  await p.keyboard.press("Escape");
  await lookAt(chute, 420);
  const at = await screenOfPiece(chute);
  await p.mouse.click(at.x, at.y);
  await p.waitForTimeout(600);
  const card = await p.evaluate(() => ({ title: document.querySelector(".piece-card:not([hidden]) .card-title, .piece-card:not([hidden]) h2, .piece-card:not([hidden]) h3")?.textContent ?? "", detail: document.querySelector(".piece-detail")?.textContent ?? "", shown: !document.querySelector(".piece-detail")?.hidden }));
  check("3. the chute's card says what it speeds and where", card.shown && card.detail === "Coal and ore 2× as fast at Mine", JSON.stringify(card));
  await shot("2-chute-card");
  await p.keyboard.press("Escape");
  await p.evaluate((mine) => window.woodrail.interaction.openDepotCard(mine), mine);
  // (Waited for, not a fixed 600 ms: on CI's runners the card's machine line came later and was read empty.)
  await p.waitForFunction(() => document.querySelector(".depot-machines:not([hidden]) .machine-line"), null, { timeout: 15000 }).catch(() => {});
  const lines = await p.evaluate(() => [...document.querySelectorAll(".depot-machines:not([hidden]) .machine-line")].map((e) => e.textContent));
  check("…the mine's card shows the speed-up", lines.length === 1 && lines[0] === "🏗 Coal chute: coal and ore 2× as fast", JSON.stringify(lines));
  await shot("3-mine-card");
  await p.keyboard.press("Escape");

  // 4. The payoff: the same train filled in about half the time.
  const sped = await runIn();
  // (Each move and the crane's run to each wagon take half as long; the train's own pulling up doesn't: about 0.6×.)
  check("4. with the chute, the hoppers are filled measurably faster (under 0.65× the time)", sped.full && sped.ticks > 0 && sped.ticks < plain.ticks * 0.65, `${sped.ticks} ticks against ${plain.ticks} (${(sped.ticks / plain.ticks).toFixed(2)}×)`);
  check("…the coal is the mine's own: its pile down by what the hoppers hold (and what it made meanwhile)", sped.pile + sped.aboard === 40 + sped.made, JSON.stringify(sped));
  check("…and the chute worked (moved) while the crane loaded the coal", sped.working > 0, String(sped.working));
  check("…throughput, not coins: loading earned nothing, with the chute or without", sped.coins === 0 && plain.coins === 0, `${sped.coins} / ${plain.coins}`);
  await p.evaluate(() => {
    window.woodrail.paused = false;
    window.woodrail.invalidate();
  });
  await lookAt(line.ids[3], 520);
  await shot("4-loaded");

  // 5. Taken up again (by the editor: the delete button's path is e2e'd elsewhere): as slow as before.
  await p.evaluate((chute) => {
    const w = window.woodrail;
    for (const id of [...w.sim.trainIds()]) w.sim.removeTrain(id);
    w.editor().remove(chute);
  }, chute);
  await p.evaluate((ids) => window.woodrail.editor().place("straight-216", window.woodrail.layout.worldConnector(ids[3] * 8 + 1, { x: 0, z: 0, heading: 0, y: 0, kind: "peg" }), 0, false), line.ids);
  const again = await runIn();
  // (Within 5%: the crane starts where the last train left it.)
  check("5. the chute taken up: the train is as slow as the first", again.full && Math.abs(again.ticks - plain.ticks) <= plain.ticks * 0.05, `${again.ticks} ticks against ${plain.ticks}`);
  check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} catch (e) {
  check("ran to the end", false, e.message);
}
await b.close();
await server.close();
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
