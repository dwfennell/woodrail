// Prepared Game-mode saves for the e2e suites' set-up (docs/agents/e2e.md, "Prepared maps"): `npm run e2e:make-maps`
// writes them to tools/e2e/maps/ as copied maps (`woodrail-map:1:…`, as ☰ Copy map for a bug report makes them), for a
// suite to open with `e2e.openMap(page, name)` (the dev-only `#load=` link) where the state is set-up and not what it
// tests. Every save in the repo loads and round-trips in the unit corpus (src/persist/corpus.test.ts reads these too).
//
//   starter-line  the starter map (seed 7): Passengers and Routes learned; Larkfield to Elderwick laid by the
//                 play-through's player (`play`, the game's own placement rules), a line between their stations, a
//                 coach train on it, running.
//   city          a new game on the starter map (no track laid: a suite lays its own), Larkfield a City ★ (its
//                 deliveries written, as e2e:grand and e2e:civic do), tiers 1-2 of research learned, 1 500 coins.
//   late          the city, every research learned, every town a City ★, the land around the start bought, 20 000
//                 coins.
//
// Made again when a save version changes (the corpus test says which no longer load), or for a new suite's need.
// Setup shortcuts, named: research learned through `learn` (the studies skipped), deliveries written (the trains'
// work), coins set. The track and the line are laid as a player lays them.
import { mkdirSync, writeFileSync } from "node:fs";
import { boot, ROOT } from "../../scripts/e2e/lib/boot.mjs";

const e2e = boot("make-maps");
const { check, suite } = e2e;
const DIR = `${ROOT}/tools/e2e/maps`;

/** The game's own save, as the copied map's text: saved as leaving the page saves it, then read back. */
const copied = (p) =>
  p.evaluate(async () => {
    window.dispatchEvent(new Event("pagehide"));
    const { mapText } = await import("/src/persist/bug-map.ts");
    return mapText("game");
  });

suite.add("city-late", async () => {
  mkdirSync(DIR, { recursive: true });
  const p = await e2e.page();
  await e2e.openGame(p);
  // A City ★ Larkfield and the first tiers learned.
  const grow = (ids) =>
    p.evaluate(async (ids) => {
      const { townLevel } = await import("/src/game/towns.ts");
      const w = window.woodrail;
      for (const i of ids) {
        const t = w.world.landscape.towns[i];
        const bag = {};
        for (let k = 0; k < 4; k++) for (const [g, n] of Object.entries(townLevel(k).wants)) bag[g] = (bag[g] ?? 0) + n;
        w.economy.delivered.set(t.id, bag.planks ?? 0);
        w.economy.deliveredGoods.set(t.id, bag);
      }
      w.invalidate();
    }, ids);
  await grow([0]);
  await e2e.until(p, () => window.woodrail.progress().bestLevel >= 4, null, 60000);
  const city = await p.evaluate(async () => {
    const { BLUEPRINTS } = await import("/src/game/blueprints.ts");
    const w = window.woodrail;
    for (const b of BLUEPRINTS) if ((b.tier ?? 1) <= 2) w.learn(b.id);
    w.progress().coins = 1500;
    w.hud.setCoins(1500);
    document.querySelectorAll(".growth-sheet:not([hidden]) .close").forEach((x) => x.click());
    return { best: w.progress().bestLevel, learned: w.progress().learned.size };
  });
  check("city: Larkfield a City ★, the first tiers learned", city.best >= 4 && city.learned > 10, JSON.stringify(city));
  writeFileSync(`${DIR}/city.txt`, (await copied(p)) + "\n");

  // Late: everything learned, every town a City ★, the land around bought.
  const late = await p.evaluate(async () => {
    const { BLUEPRINTS } = await import("/src/game/blueprints.ts");
    const { plotsForSale } = await import("/src/game/world.ts");
    const w = window.woodrail;
    for (const b of BLUEPRINTS) w.learn(b.id);
    let bought = 0;
    for (const q of plotsForSale(w.world.landscape)) if (Math.max(Math.abs(q.px), Math.abs(q.pz)) <= 1 && w.unlockPlot(q.px, q.pz)) bought++;
    w.progress().coins = 20000;
    w.hud.setCoins(20000);
    return { learned: w.progress().learned.size, of: BLUEPRINTS.length, bought, towns: w.landscape.towns.length };
  });
  await grow([...Array(late.towns).keys()]);
  await e2e.settle(p, 3, 60000);
  await p.evaluate(() => document.querySelectorAll(".growth-sheet:not([hidden]) .close").forEach((x) => x.click()));
  check("late: every research learned, the land around bought", late.learned >= late.of && late.bought > 0, JSON.stringify(late));
  writeFileSync(`${DIR}/late.txt`, (await copied(p)) + "\n");
  await e2e.close(p);
});

suite.add("starter-line", async () => {
  mkdirSync(DIR, { recursive: true });
  const p = await e2e.page();
  await e2e.openGame(p);
  const line = await p.evaluate(async () => {
    const { play } = await import("/src/play/player.ts");
    const { rulesFor } = await import("/src/play/rules.ts");
    const { connectorRef } = await import("/src/track/layout.ts");
    const { createLine, joinLine } = await import("/src/game/lines.ts");
    const w = window.woodrail;
    for (const id of ["passengers", "routes"]) w.learn(id);
    const st = (i) => w.world.stations.get(w.landscape.towns[i].id);
    const before = new Set(w.layout.pieceIds());
    const r = play(w.world.layout, w.editor(), connectorRef(st(0), 1), connectorRef(st(1), 0), { blocked: rulesFor(w.world), maxPieces: 60, fiddle: 3 });
    w.trackChanged();
    const laid = [...w.layout.pieceIds()].filter((id) => !before.has(id));
    let placed = null;
    for (const pieceId of laid) {
      const t = w.sim.addTrain(["engine", "passenger", "passenger"], { pieceId, pathIndex: 0, reversed: false, s: 60 });
      if (t.kind === "placed") {
        placed = t;
        break;
      }
    }
    if (!placed) return { ok: false, why: `laid ${laid.length}, ${r.how}` };
    const e = w.economy;
    const a = e.depotAtPiece(st(0));
    const b = e.depotAtPiece(st(1));
    const made = createLine(e, [{ depotId: a.id, action: "both" }, { depotId: b.id, action: "both" }]);
    const engine = w.sim.getTrain(placed.trainId).cars[0].id;
    joinLine(e, engine, made.id);
    w.sim.setLever(engine, 1);
    w.invalidate();
    return { ok: r.ok, laid: laid.length, line: made.id, engine };
  });
  check("starter-line: Larkfield to Elderwick laid by the player, a coach train on a line", line.ok, JSON.stringify(line));
  writeFileSync(`${DIR}/starter-line.txt`, (await copied(p)) + "\n");

  await e2e.close(p);
});

await e2e.finish();
