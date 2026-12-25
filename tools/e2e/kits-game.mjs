// End-to-end railway kits in Game mode (`npm run e2e:kits-game`), on the 1200×800 desktop page with a mouse:
//  `kits`: a new game's tray shows no kits; Engine shed learned, the water tower comes out of the Industries tab's
//   Engine sheds shelf, is dragged with the mouse onto a line of straights (it splices in), and a steam engine stops at
//   it, topped up: it runs 1.1× and its card says so. Halts are refused far from towns. Then a kit that was Sandbox's
//   only: Loading kits learned, the log loader comes off the Loading shelf onto the line, and the engine runs through it.
//  `dairy`: the dairy chain: Dairy farm learned, the dairy farm and the milk tank wagon on the tray, and a tank wagon
//   filled with milk at a dairy farm.
//  `next-nodes`: the juice works, creamery, ice cream factory and brickworks and the cold van on the tray once learned,
//   and a cold van filled with ice cream made of the milk and fruit a train brought.
// In a full run `dairy` and `next-nodes` go on on the page before them (as they always did); run alone, each starts a
// new game of its own, and `next-nodes` first learns what `dairy` learned (Farming, Dairy farm, Mills, Bakery: setup
// shortcuts, as each section's learning is).
//
// On lib/boot.mjs's defaults: the test clock (every train here is run by ticks of the game's own sim and economy inside
// one evaluate, with the game paused, so the same ticks at any clock; nothing is looked at mid-way through game time:
// the engine card's "topped up" is read while paused), Battery saver (the checks read the tray's DOM and the game's
// state, not pixels), the clocks held still.
//
// Usage: npm run e2e:kits-game [-- <out dir>]   (default out: e2e-out/kits-game)
import { boot } from "../../scripts/e2e/lib/boot.mjs";
import { mouseMoves, steps } from "../../scripts/e2e/lib/fast.mjs";
import { still } from "../../scripts/e2e/lib/still.mjs";

const e2e = boot("kits-game", { out: process.argv[2] });
const { check, suite } = e2e;
/** The page: the group before's in a full run, or a new game's (`game`). */
let p;
const shot = (n) => e2e.shot(p, n, { type: "png" });
const settle = () => e2e.settle(p);
/** A desktop page in a new game (any card the game opens for a new player out of the way), unless one's open. */
const game = async () => {
  if (p) return;
  p = await e2e.page({ desktop: true });
  await e2e.openGame(p);
};

/** Click the first element matching `selector` whose text starts with `text`: scrolled into view, once it stands still. */
const clickText = async (selector, text) => {
  // (Marked, so the wait and the click find that one element: still() matches by "includes".)
  const there = await p.evaluate(
    ({ selector, text }) => {
      for (const e of document.querySelectorAll("[data-e2e-click]")) delete e.dataset.e2eClick;
      const el = [...document.querySelectorAll(selector)].find((e) => e.textContent.trim().startsWith(text) && e.getBoundingClientRect().width > 0);
      if (!el) return false;
      el.scrollIntoView({ inline: "center" });
      el.dataset.e2eClick = "1";
      return true;
    },
    { selector, text },
  );
  if (!there) return false;
  await still(p, "[data-e2e-click]");
  const box = await p.evaluate(() => {
    const el = document.querySelector("[data-e2e-click]");
    if (!el) return null;
    delete el.dataset.e2eClick;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  if (!box) return false;
  await p.mouse.click(box.x, box.y);
  // (What the click opened, laid out.)
  await e2e.frames(p);
  return true;
};
const trayKeys = () => p.evaluate(() => [...document.querySelectorAll(".tray-item[data-key]")].map((b) => b.dataset.key));
const shelves = () => p.evaluate(() => [...document.querySelectorAll(".tray-item.tray-group .label")].map((l) => l.textContent));
/** Every item on a tab, by key, and whether it's locked: each of its shelves opened in turn with a tap, as a player looks. */
const lockedOnTab = async (tab) => {
  const locked = () => p.evaluate(() => Object.fromEntries([...document.querySelectorAll(".tray-item[data-key]")].map((b) => [b.dataset.key, b.classList.contains("locked")])));
  await clickText(".tabs button", tab);
  const names = await shelves();
  // (A tab with the one shelf opens straight onto it.)
  if (names.length === 0) return locked();
  const out = {};
  for (const name of names) {
    await clickText(".tray-item.tray-group", name);
    Object.assign(out, await locked());
    await clickText(".scroller .tray-back", "");
  }
  return out;
};
/** The camera glided to `pose` (`along` on from it), the view at rest. */
const lookAt = async (pose, along, dist) => {
  await p.evaluate(
    ({ pose, along, dist }) => {
      const w = window.woodrail;
      w.director.glideTo(new w.camera.position.constructor(pose.x + along * Math.cos(pose.heading), 0, pose.z + along * Math.sin(pose.heading)), dist, { duration: 0.1 });
    },
    { pose, along, dist },
  );
  await e2e.viewStill(p);
};
const poseOf = (id) => p.evaluate((id) => window.woodrail.layout.getPiece(id).pose, id);
/** The tray tile `key` scrolled into view and standing still: its middle. */
const tile = async (key) => {
  const sel = `.tray-item[data-key='${key}']`;
  await p.evaluate((sel) => document.querySelector(sel).scrollIntoView({ inline: "center" }), sel);
  await still(p, sel);
  return p.evaluate((sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, sel);
};
/** A kit dragged with the mouse from `from` to `to` (24 moves, a few to a frame), held over the line a frame. */
const dragTo = async (from, to) => {
  await p.mouse.move(from.x, from.y);
  await p.mouse.down();
  await mouseMoves(p, steps([from.x, from.y], [to.x, to.y], 24));
  await e2e.frames(p);
};
/** After the drop: the kit `type` on the map (at most 10 s: a refused drop's check then fails, with its toast). */
const dropped = (type) => e2e.until(p, (type) => window.woodrail.layout.pieceIds().some((i) => window.woodrail.layout.getPiece(i).type === type), type, 10000);

suite.add("kits", async () => {
// 1. A new game: no kits on the tray, and the Industries tab opens straight onto its industries.
await game();
await clickText(".tabs button", "Industries");
const fresh = await trayKeys();
check("a new game's Industries tab: industries only, no kits", fresh.includes("piece:depot-workshop") && !fresh.some((k) => k.startsWith("piece:kit-") || k.startsWith("prop:")), JSON.stringify(fresh));
await clickText(".tabs button", "Track");
check("a new game's Track tab: no Railway kit shelf", !(await shelves()).includes("Railway kit"), JSON.stringify(await shelves()));
await shot("1-new-game-track");

// 2. Halts far from any town are refused (Game mode's site rule), near one allowed.
const halt = await p.evaluate(() => {
  const w = window.woodrail;
  const t = w.landscape.towns[0];
  return { far: w.interaction.siteRule("kit-country-halt", { x: t.centre.x + 20000, z: t.centre.z + 20000, heading: 0 }), near: w.interaction.siteRule("kit-country-halt", { x: t.centre.x + 400, z: t.centre.z, heading: 0 }) };
});
check("a halt far from towns: \"Build halts within 23 squares of a town\"; near one, fine", halt.far === "Build halts within 23 squares of a town" && halt.near === null, JSON.stringify(halt));

// 3. Engine shed learned (as from the board), and a water tower in the toy box.
await p.evaluate(() => {
  const w = window.woodrail;
  const pr = w.progress();
  for (const t of ["switches", "junctions", "engine-shed"]) pr.learned.add(t);
  pr.add("piece:kit-water-tower", 1);
  w.hud.refreshTrayBadges();
  w.hud.trayLearned();
});

// A line of straights on clear ground near the middle, turnbacks at the ends.
const line = await p.evaluate(() => {
  const w = window.woodrail;
  const i = w.interaction;
  const seq = ["buffer-turnback", "straight-216", "straight-216", "straight-216", "straight-216", "buffer-turnback"];
  // (A connector ref: piece id × MAX_CONNECTORS (8) + its index.)
  const c = (id, k) => w.layout.worldConnector(id * 8 + k, { x: 0, z: 0, heading: 0, y: 0, kind: "peg" });
  for (let ring = 1; ring < 30; ring++)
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
        // (Room beside it for the tower's tank too: the second straight's left side.)
        if (ok) return { ids };
        for (const id of ids.reverse()) w.editor().remove(id);
      }
  return null;
});
check("built a line of straights", !!line, JSON.stringify(line));
if (line) {
  await lookAt(await poseOf(line.ids[2]), 108, 700);
  // (Nothing runs yet: the scene still, the new line drawn.)
  await settle();

  // 4. The Industries tab now has an Engine sheds shelf with the water tower, in the toy box.
  await clickText(".tabs button", "Industries");
  const shelvesNow = await shelves();
  check("Engine shed learned: the Industries tab shows an Engine sheds shelf", shelvesNow.includes("Engine sheds") && !shelvesNow.includes("Stations"), JSON.stringify(shelvesNow));
  await clickText(".tray-item.tray-group", "Engine sheds");
  const keys = await trayKeys();
  check("…with the shed and the services on it", ["kit-engine-shed", "kit-water-tower", "kit-coal-stage", "kit-water-crane", "kit-coaling-crane"].every((k) => keys.includes(`piece:${k}`)) && !keys.includes("piece:kit-roundhouse-segment"), JSON.stringify(keys));
  const badge = await p.evaluate(() => document.querySelector(".tray-item[data-key='piece:kit-water-tower'] .have")?.textContent ?? null);
  check("…the water tower: one in the toy box", badge === "1", String(badge));
  await e2e.calm(p);
  await shot("2-engine-sheds-shelf");

  // 5. Drag it from the tray onto the line's second straight: it splices in.
  const from = await tile("piece:kit-water-tower");
  const to = await p.evaluate(({ ids }) => {
    const w = window.woodrail;
    const piece = w.layout.getPiece(ids[2]);
    const c = new w.camera.position.constructor(piece.pose.x + Math.cos(piece.pose.heading) * 108, 0, piece.pose.z + Math.sin(piece.pose.heading) * 108).project(w.camera);
    const r = w.canvas.getBoundingClientRect();
    return { x: r.left + ((c.x + 1) / 2) * r.width, y: r.top + ((1 - c.y) / 2) * r.height };
  }, line);
  await dragTo(from, to);
  await shot("3-dragging");
  await p.mouse.up();
  await dropped("kit-water-tower");
  // (The tray's badges written on the HUD's next pass.)
  await e2e.pass(p);
  const tower = await p.evaluate(() => {
    const w = window.woodrail;
    const id = w.layout.pieceIds().find((i) => w.layout.getPiece(i).type === "kit-water-tower");
    return id === undefined ? null : id;
  });
  const refusal = await p.evaluate(() => document.querySelector(".toast")?.textContent ?? "");
  check("the water tower, dragged from the tray, is on the line", tower !== null, `toast: ${refusal}`);
  const left = await p.evaluate(() => document.querySelector(".tray-item[data-key='piece:kit-water-tower'] .have")?.textContent ?? null);
  check("…and the toy box has none left (or what it costs to make)", left !== "1", String(left));

  if (tower !== null) {
    await p.evaluate((id) => window.woodrail.kitView.load("kit-water-tower").then(() => window.woodrail.syncKits(true)), tower);
    // 6. A steam engine on the line stops at the tower.
    const r = await p.evaluate(
      ({ ids, tower }) => {
        const w = window.woodrail;
        w.paused = true;
        const placed = w.sim.addTrain(["engine"], { pieceId: ids[1], pathIndex: 0, reversed: false, s: 60 });
        if (placed.kind !== "placed") return { placed: placed.kind };
        const t = w.sim.getTrain(placed.trainId);
        w.sim.setLever(t.cars[0].id, 1);
        let at = -1;
        for (let k = 0; k < 120 * 20; k++) {
          w.sim.tick();
          w.economy.tick();
          if (k % 2 === 1) w.kitView.update(w.kitTriggered, 2 / 120);
          if (w.economy.kitStops.dwellingAt(placed.trainId) === tower) {
            at = k;
            break;
          }
        }
        return { placed: "placed", at, speed: w.sim.getTrain(placed.trainId).speed, look: w.sim.lookOf(t.cars[0].id), trainId: placed.trainId };
      },
      { ids: line.ids, tower },
    );
    check("a steam engine stops at the water tower", r.placed === "placed" && r.at >= 0 && r.speed === 0, JSON.stringify(r));
    await p.evaluate(() => window.woodrail.invalidate());
    // (For the picture: the view at rest. The game is paused, the engine standing at the tower.)
    await lookAt(await poseOf(tower), 0, 360);
    await shot("4-engine-at-water-tower");
    // 6b. The payoff (feature audit 2026-11-29): its water taken, the engine is topped up, runs 1.1× past the tower
    // on Game mode's own sim, and its engine card says so.
    const topped = await p.evaluate(
      ({ trainId }) => {
        const w = window.woodrail;
        const t = () => w.sim.getTrain(trainId);
        let fastest = 0;
        for (let k = 0; k < 120 * 12; k++) {
          w.sim.tick();
          w.economy.tick();
          fastest = Math.max(fastest, Math.abs(t().speed));
        }
        return { fastest, top: w.sim.topSpeed(t()), left: w.economy.kitStops.toppedUpFor(t().cars[0].id), engine: t().cars[0].id };
      },
      { trainId: r.trainId },
    );
    const { ENGINE_SPEED } = await p.evaluate(async () => ({ ENGINE_SPEED: (await import("/src/sim/index.ts")).ENGINE_SPEED }));
    check("…topped up with water: it runs 1.1× past the tower, for a while", topped.left > 0 && topped.fastest > ENGINE_SPEED * 1.05 && Math.abs(topped.top - ENGINE_SPEED * 1.1) < 0.01, JSON.stringify({ ...topped, ENGINE_SPEED }));
    await p.evaluate((id) => window.woodrail.interaction.openEngineCard(id), topped.engine);
    await e2e.until(p, () => /topped up 1\.1×/.test(document.querySelector(".engine-card:not([hidden]) .engine-summary")?.textContent ?? ""), null, 10000);
    const said = await p.evaluate(() => document.querySelector(".engine-card:not([hidden]) .engine-summary")?.textContent ?? "");
    check("…its engine card says it's topped up", /topped up 1\.1× \(\d min\)/.test(said), said);
    await shot("4b-topped-up-card");
    await p.evaluate(() => (window.woodrail.hud.hideCards?.(), window.woodrail.interaction.clearSelection?.()));

    // 7. A kit that was Sandbox's only (tech-tree step 2): the log loader, behind Loading kits, looks only. Not on the
    // tray till learned; learned (the game's own `learned`, as when a study finishes: the study itself is a setup
    // shortcut, not what's under test), it's on the Industries tab's Loading shelf, is dragged onto the line, and the
    // engine runs through it: no depot (no endless heap of logs), no stop.
    await clickText(".tabs button", "Industries");
    check("Loading kits not learned: no Loading shelf", !(await shelves()).includes("Loading"), JSON.stringify(await shelves()));
    await p.evaluate(() => {
      const w = window.woodrail;
      w.learn("loading-kits");
      // (Setup shortcut: one in the toy box, as the workshop would make it for 5 planks.)
      w.progress().add("piece:kit-log-loader", 1);
      w.hud.refreshTrayBadges();
      w.hud.trayLearned();
    });
    // (The tray shown again for what was learned: written at once, laid out in a frame.)
    await e2e.frames(p);
    await clickText(".tabs button", "Industries");
    check("Loading kits learned: the Industries tab shows a Loading shelf", (await shelves()).includes("Loading"), JSON.stringify(await shelves()));
    await clickText(".tray-item.tray-group", "Loading");
    const yard = await trayKeys();
    check("…with the four loaders on it, not the big cranes", ["kit-log-loader", "kit-grain-elevator", "kit-drop-hopper", "kit-goods-shed"].every((k) => yard.includes(`piece:${k}`)) && !yard.includes("piece:kit-gantry-crane"), JSON.stringify(yard));
    // (The view at rest, for the drop's aim; paused, nothing moving.)
    await lookAt(await poseOf(line.ids[4]), 108, 700);
    await settle();
    const from2 = await tile("piece:kit-log-loader");
    const to2 = await p.evaluate(({ ids }) => {
      const w = window.woodrail;
      const piece = w.layout.getPiece(ids[4]);
      const c = new w.camera.position.constructor(piece.pose.x + Math.cos(piece.pose.heading) * 108, 0, piece.pose.z + Math.sin(piece.pose.heading) * 108).project(w.camera);
      const r = w.canvas.getBoundingClientRect();
      return { x: r.left + ((c.x + 1) / 2) * r.width, y: r.top + ((1 - c.y) / 2) * r.height };
    }, line);
    await dragTo(from2, to2);
    await p.mouse.up();
    await dropped("kit-log-loader");
    const loader = await p.evaluate(() => {
      const w = window.woodrail;
      const id = w.layout.pieceIds().find((i) => w.layout.getPiece(i).type === "kit-log-loader");
      return id === undefined ? null : id;
    });
    check("the log loader, dragged from the tray, is on the line", loader !== null, `toast: ${await p.evaluate(() => document.querySelector(".toast")?.textContent ?? "")}`);
    if (loader !== null && r.trainId !== undefined) {
      await p.evaluate(() => window.woodrail.kitView.load("kit-log-loader").then(() => window.woodrail.syncKits(true)));
      const run = await p.evaluate(
        ({ loader, trainId }) => {
          const w = window.woodrail;
          w.paused = true;
          let on = 0;
          let stopped = 0;
          for (let k = 0; k < 120 * 40; k++) {
            w.sim.tick();
            w.economy.tick();
            const t = w.sim.getTrain(trainId);
            if (!t) break;
            if (t.bogies.some((b) => b.pieceId === loader)) {
              on++;
              if (Math.abs(t.speed) < 1 || w.economy.kitStops.dwellingAt(trainId) === loader) stopped++;
            } else if (on > 0) break;
          }
          return { on, stopped, depot: w.economy.depotAtPiece(loader)?.role ?? null };
        },
        { loader, trainId: r.trainId },
      );
      check("…looks only: no depot at it, and the engine runs through without stopping", run.depot === null && run.on > 0 && run.stopped === 0, JSON.stringify(run));
      await p.evaluate(() => {
        const w = window.woodrail;
        w.paused = false;
        w.invalidate();
      });
      // (The view at rest, not the whole scene: unpaused, the engine runs on along the line in view.)
      await lookAt(await poseOf(loader), 0, 360);
      await shot("5-log-loader-on-the-line");
    }
  }
}
});

suite.add("dairy", async () => {
await game();
// 8. The dairy chain (tech-tree I3): Dairy farm learned (a setup shortcut, as step 7's: the study isn't under test), the
// dairy farm is on the Industries tab and the milk tank wagon on the Trains tab's Wagons shelf; a dairy farm laid by
// the game's own placement rules, and a hand-run train with a tank wagon fills it with milk at the dairy.
{
  // (Industries not learned yet show on the tray, locked: a tap says what to learn.)
  const locked = () => p.evaluate(() => Object.fromEntries([...document.querySelectorAll(".tray-item[data-key]")].map((b) => [b.dataset.key, b.classList.contains("locked")])));
  // (Farming first, as a player has it before a dairy farm: the Farms & food shelf shows once something on it is learned.)
  await p.evaluate(() => {
    window.woodrail.learn("farming");
    window.woodrail.hud.trayLearned();
  });
  await e2e.frames(p);
  await clickText(".tabs button", "Industries");
  check("Farming learned: the Industries tab shows a Farms & food shelf", (await shelves()).includes("Farms & food"), JSON.stringify(await shelves()));
  await clickText(".tray-item.tray-group", "Farms & food");
  const before = await locked();
  check("Dairy farm not learned: the dairy farm and the bakery are locked on the Farms & food shelf", before["piece:depot-dairy"] === true && before["piece:depot-bakery"] === true, JSON.stringify(before));
  await clickText(".tabs button", "Trains");
  await clickText(".tray-item.tray-group", "Wagons");
  check("…and no milk tank wagon on the Wagons shelf yet", !("train:Milk tank wagon" in (await locked())), JSON.stringify(await locked()));
  await p.evaluate(() => {
    const w = window.woodrail;
    w.learn("dairy");
    w.learn("mills");
    w.learn("bakery");
    w.hud.refreshTrayBadges();
    w.hud.trayLearned();
  });
  await e2e.frames(p);
  await clickText(".tabs button", "Industries");
  await clickText(".tray-item.tray-group", "Farms & food");
  const after = await locked();
  check("learned: the dairy farm and the bakery are unlocked", after["piece:depot-dairy"] === false && after["piece:depot-bakery"] === false, JSON.stringify(after));
  await clickText(".tabs button", "Trains");
  await clickText(".tray-item.tray-group", "Wagons");
  const wagons = await locked();
  check("…and the milk tank wagon on the Wagons shelf, unlocked", wagons["train:Milk tank wagon"] === false, JSON.stringify(wagons));
  // A short line on clear ground, by the same placement rules a drop is checked with: turnback, dairy farm, straight,
  // turnback.
  const dairyLine = await p.evaluate(() => {
    const w = window.woodrail;
    const i = w.interaction;
    const seq = ["buffer-turnback", "depot-dairy", "straight-216", "straight-216", "buffer-turnback"];
    const c = (id, k) => w.layout.worldConnector(id * 8 + k, { x: 0, z: 0, heading: 0, y: 0, kind: "peg" });
    for (let ring = 4; ring < 40; ring++)
      for (let k = 0; k < 16; k++)
        for (const heading of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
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
          if (ok) return { ids };
          for (const id of ids.reverse()) w.editor().remove(id);
        }
    return null;
  });
  check("a dairy farm laid on a line by the placement rules", !!dairyLine, JSON.stringify(dairyLine));
  if (dairyLine) {
    // (The view at rest, not the whole scene: in a full run the kits group's engine runs on its line.)
    await lookAt(await poseOf(dairyLine.ids[1]), 108, 520);
    const r = await p.evaluate(({ ids }) => {
      const w = window.woodrail;
      w.paused = true;
      const dairy = w.economy.depotAtPiece(ids[1]);
      const placed = w.sim.addTrain(["engine", "tanker"], { pieceId: ids[3], pathIndex: 0, reversed: false, s: 100 });
      if (placed.kind !== "placed" || !dairy) return { placed: placed.kind, dairy: dairy?.role ?? null };
      const t = w.sim.getTrain(placed.trainId);
      const tanker = t.cars[1].id;
      // Toward the dairy farm (whichever way that is from where it stands), then run: the cows give milk, its crane
      // fills the tank wagon.
      w.sim.setLever(t.cars[0].id, 1);
      let milk = 0;
      for (let k = 0; k < 120 * 240 && milk === 0; k++) {
        w.sim.tick();
        w.economy.tick();
        const c = w.economy.cargoOf(tanker);
        if (c.kind === "milk") milk = c.count;
        if (k === 120 * 30 && w.sim.getTrain(placed.trainId).speed === 0) w.sim.setLever(t.cars[0].id, -1);
      }
      w.paused = false;
      w.invalidate();
      return { placed: "placed", dairy: dairy.role, milk };
    }, dairyLine);
    check("a hand-run train's tank wagon is filled with milk at the dairy farm", r.dairy === "dairy" && r.milk > 0, JSON.stringify(r));
    // (Its train runs on in view, the game unpaused: a frame of it, for the picture.)
    await e2e.frames(p);
    await shot("6-dairy-farm-and-tank-wagon");
  }
}
});

suite.add("next-nodes", async () => {
await game();
// (Run alone: what the dairy group learned first, as setup shortcuts as it did (a no-op in a full run).)
await p.evaluate(() => {
  const w = window.woodrail;
  for (const id of ["farming", "dairy", "mills", "bakery"]) if (!w.progress().learned.has(id)) w.learn(id);
  w.hud.refreshTrayBadges();
  w.hud.trayLearned();
});
await e2e.frames(p);
// 9. The next nodes (tech-tree spec "Next nodes"): Juice works, Creamery, Cold van, Ice cream factory and Brickworks
// learned (a setup shortcut, as step 8's), their buildings unlocked on their shelves and the cold van on the
// Wagons shelf; then the payoff: an ice cream factory laid by the placement rules between a dairy farm and an orchard,
// and a hand-run train with a tank wagon, a flatbed and a cold van brings it milk and fruit and fills the cold van with
// ice cream.
{
  const locked = () => p.evaluate(() => Object.fromEntries([...document.querySelectorAll(".tray-item[data-key]")].map((b) => [b.dataset.key, b.classList.contains("locked")])));
  const NEW = ["piece:depot-juicer", "piece:depot-creamery", "piece:depot-icecream", "piece:depot-brickworks"];
  const before = await lockedOnTab("Industries");
  // (The brickworks' shelf, Mines & works, shows once something on it is learned: none is yet.)
  check(
    "next nodes not learned: the juice works, creamery and ice cream factory are locked, the brickworks' shelf not shown yet",
    NEW.every((k) => (k === "piece:depot-brickworks" ? !(k in before) : before[k] === true)),
    JSON.stringify(NEW.map((k) => before[k])),
  );
  await clickText(".tabs button", "Trains");
  await clickText(".tray-item.tray-group", "Wagons");
  check("…and no cold van on the Wagons shelf yet", !("train:Cold van" in (await locked())), JSON.stringify(await locked()));
  await p.evaluate(() => {
    const w = window.woodrail;
    for (const id of ["orchard", "juice", "creamery", "reefer", "ice-cream", "quarries", "tank", "goods-engine", "mines", "brickworks"]) w.learn(id);
    w.hud.refreshTrayBadges();
    w.hud.trayLearned();
  });
  await e2e.frames(p);
  const after = await lockedOnTab("Industries");
  await clickText(".tray-item.tray-group", "Farms & food");
  check("learned: all four are unlocked on their shelves", NEW.every((k) => after[k] === false), JSON.stringify(NEW.map((k) => after[k])));
  await shot("7-next-nodes-on-the-food-shelf");
  await clickText(".tabs button", "Trains");
  await clickText(".tray-item.tray-group", "Wagons");
  const wagons = await locked();
  check("…and the cold van on the Wagons shelf, unlocked", wagons["train:Cold van"] === false, JSON.stringify(wagons));
  const line = await p.evaluate(() => {
    const w = window.woodrail;
    const i = w.interaction;
    const seq = ["buffer-turnback", "depot-dairy", "depot-orchard", "depot-icecream", "straight-216", "straight-216", "buffer-turnback"];
    const c = (id, k) => w.layout.worldConnector(id * 8 + k, { x: 0, z: 0, heading: 0, y: 0, kind: "peg" });
    for (let ring = 6; ring < 46; ring++)
      for (let k = 0; k < 16; k++)
        for (const heading of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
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
          if (ok) return { ids };
          for (const id of ids.reverse()) w.editor().remove(id);
        }
    return null;
  });
  check("a dairy farm, an orchard and an ice cream factory laid on a line by the placement rules", !!line, JSON.stringify(line));
  if (line) {
    // (The view at rest, not the whole scene: in a full run the trains before run on their lines.)
    await lookAt(await poseOf(line.ids[3]), 108, 620);
    const r = await p.evaluate(({ ids }) => {
      const w = window.woodrail;
      w.paused = true;
      const factory = w.economy.depotAtPiece(ids[3]);
      const placed = w.sim.addTrain(["engine", "tanker", "timber", "reefer"], { pieceId: ids[5], pathIndex: 0, reversed: false, s: 100 });
      if (placed.kind !== "placed" || !factory) return { placed: placed.kind, factory: factory?.role ?? null };
      const t = w.sim.getTrain(placed.trainId);
      const coldVan = t.cars[3].id;
      w.sim.setLever(t.cars[0].id, 1);
      // Up and down the line (it turns back at either end): milk and fruit in, ice cream out into the cold van.
      let ice = 0;
      for (let k = 0; k < 120 * 600 && ice === 0; k++) {
        w.sim.tick();
        w.economy.tick();
        const c = w.economy.cargoOf(coldVan);
        if (c.kind === "icecream") ice = c.count;
        // (Found by its cold van: a train's id can change on the way.)
        const now = w.sim.trainIds().map((id) => w.sim.getTrain(id)).find((x) => x?.cars.some((c) => c.id === coldVan));
        if (!now) break;
        const engine = now.cars.find((c) => c.kind === "engine");
        if (k % (120 * 30) === 0 && k > 0 && now.speed === 0 && engine) w.sim.setLever(engine.id, engine.lever === 1 ? -1 : 1);
      }
      w.paused = false;
      w.invalidate();
      return { placed: "placed", factory: factory.role, made: w.economy.made[15], ice };
    }, line);
    check("a hand-run train brings the ice cream factory milk and fruit, and its cold van leaves with ice cream", r.factory === "icecream" && r.ice > 0, JSON.stringify(r));
    // (Its train runs on in view, the game unpaused: a frame of it, for the picture.)
    await e2e.frames(p);
    await shot("8-ice-cream-factory-and-cold-van");
  }
}
});

await e2e.finish();
