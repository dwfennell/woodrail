import { describe, expect, it } from "vitest";
import { deserializeWorld, serializeWorld } from "../persist/save";
import { ENGINE_SPEED } from "../sim";
import { appendPiece, connectorRef } from "../track";
import { idsFromBox } from "./engine-box";
import { attachEngines, load, quickness, topSpeed } from "./engines";
import {
  GRADES,
  OVERHAUL_COINS,
  OVERHAUL_SECONDS,
  SHOWROOM_QUICK,
  SPECIAL_ENGINES,
  TUNED_SPEED,
  anyInWorks,
  gradeOf,
  isSpecialEngine,
  overhaulCoins,
  overhaulTick,
  overhaulView,
  startOverhaul,
} from "./overhauls";
import { Progress } from "./progress";
import { buildStarterWorld, type World } from "./world";

/**
 * Engine overhauls (spec 2026-11-28-late-game-coin-sinks.md, B), by the player's path: the engine card's Overhaul
 * (`overhaulView` as main shows it, `startOverhaul` as its tap does, coins paid), game time going by (`overhaulTick`,
 * main's second of play), and the engine's numbers as the sim reads them (`topSpeed`, `load`, `quickness`).
 */
function game() {
  const world = buildStarterWorld();
  attachEngines(world);
  let last = world.stations.get(world.landscape.towns[0].id)!;
  const track: number[] = [];
  for (let i = 0; i < 8; i++) track.push((last = appendPiece(world.layout, "straight-216", false, connectorRef(last, 1))));
  const r = world.sim.addTrain(["engine", "hopper", "hopper"], { pieceId: track[3], pathIndex: 0, reversed: false, s: 120 });
  if (r.kind !== "placed") throw new Error("no room");
  const train = world.sim.getTrain(r.trainId)!;
  const p = Progress.fresh();
  // (Setup, not what's tested: Engine shed learned, coins.)
  p.learned.add("engine-shed");
  p.coins = 100_000;
  return { world, p, train, engine: train.cars[0].id };
}

/** An overhaul by the card's tap, then out of the works. */
function overhaul(world: World, p: Progress, engine: number): void {
  expect(startOverhaul(world, p, engine, false)).toBe(true);
  overhaulTick(world, OVERHAUL_SECONDS);
}

const reload = (w: World): World => {
  const r = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))));
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

describe("engine overhauls", () => {
  it("on the card once Engine shed is learned, for 1 200, 3 500 and 8 000 coins, 5% more for each done on the map", () => {
    const { world, p, engine } = game();
    expect(overhaulView(world, Progress.fresh(), engine, false).state).toBe("closed");
    expect(OVERHAUL_COINS).toEqual([1200, 3500, 8000]);
    expect(overhaulView(world, p, engine, false)).toMatchObject({ state: "ready", label: "🔧 Tuned · 1200 🪙", coins: 1200 });
    expect(overhaulView(world, p, engine, true).state).toBe("moving");
    const coins = p.coins;
    overhaul(world, p, engine);
    expect(p.coins).toBe(coins - 1200);
    expect(overhaulCoins(world, 1)).toBe(Math.round((3500 * 1.05) / 10) * 10);
    overhaul(world, p, engine);
    expect(overhaulCoins(world, 2)).toBe(Math.round((8000 * 1.05 ** 2) / 10) * 10);
    overhaul(world, p, engine);
    expect(overhaulView(world, p, engine, false)).toMatchObject({ state: "best", label: "✨ Showroom", grade: 3 });
    p.coins = 0;
    expect(startOverhaul(world, p, engine, false)).toBe(false);
  });

  it("short of coins it says how many; research waiting for coins comes first", () => {
    const { world, p, engine } = game();
    p.coins = 1000;
    expect(overhaulView(world, p, engine, false)).toMatchObject({ state: "short", label: "Tuned: needs 1200 🪙" });
    expect(startOverhaul(world, p, engine, false)).toBe(false);
    expect(p.coins).toBe(1000);
  });

  it("in the works the train stands; out, it's Tuned (10% faster), then Rebuilt (a car more), then Showroom (faster, quicker)", () => {
    const { world, p, train, engine } = game();
    const speed0 = topSpeed(world, train);
    const pulls0 = load(world, train).pulls;
    const quick0 = quickness(world, train);
    expect(startOverhaul(world, p, engine, false)).toBe(true);
    expect(anyInWorks(world)).toBe(true);
    expect(overhaulView(world, p, engine, false).state).toBe("works");
    expect(topSpeed(world, train)).toBe(0);
    expect(gradeOf(world, engine)).toBe(0);
    expect(overhaulTick(world, OVERHAUL_SECONDS - 1)).toEqual([]);
    expect(overhaulTick(world, 1)).toEqual([engine]);
    expect(gradeOf(world, engine)).toBe(1);
    expect(topSpeed(world, train)).toBeCloseTo(speed0 * TUNED_SPEED);
    overhaul(world, p, engine);
    expect(load(world, train).pulls).toBe(pulls0 + 1);
    overhaul(world, p, engine);
    expect(topSpeed(world, train)).toBeCloseTo(speed0 * TUNED_SPEED * TUNED_SPEED);
    expect(quickness(world, train)).toBeCloseTo(quick0 * SHOWROOM_QUICK);
    expect(speed0).toBeGreaterThan(0);
    expect(ENGINE_SPEED).toBeGreaterThan(0);
    expect(GRADES.map((g) => g.name)).toEqual(["Tuned", "Rebuilt", "Showroom"]);
  });

  it("special engines (the Royal Train's; the game arc's Flyer added later) aren't overhauled", () => {
    const { world, p, engine } = game();
    world.sim.setLook(engine, "royal");
    expect(isSpecialEngine("royal")).toBe(true);
    expect(SPECIAL_ENGINES.has("royal")).toBe(true);
    expect(overhaulView(world, p, engine, false).state).toBe("special");
    expect(startOverhaul(world, p, engine, false)).toBe(false);
  });

  it("kept in a save: a grade, and an engine in the works; an engine put away takes its grade with it", () => {
    const { world, p, train, engine } = game();
    overhaul(world, p, engine);
    startOverhaul(world, p, engine, false);
    overhaulTick(world, 10);
    const back = reload(world);
    expect(back.economy.overhauls.get(engine)).toEqual({ grade: 2, left: OVERHAUL_SECONDS - 10 });
    expect([...reload(back).economy.overhauls]).toEqual([...world.economy.overhauls]);
    world.sim.removeTrain(train.id);
    expect(reload(world).economy.overhauls.size).toBe(0);
  });

  it("an engine carried by hand keeps its grades when the map changes meanwhile (a town grown), and is dearer again once down", () => {
    const { world, p, train, engine } = game();
    overhaul(world, p, engine);
    overhaul(world, p, engine);
    const dear = overhaulCoins(world, 0);
    // (Lifted off the map with its cars' ids, as `TrainHand` does; a town grows, which prunes; put down again.)
    const cars = train.cars.map((c) => ({ id: c.id, kind: c.kind }));
    const at = { ...train.bogies[0] };
    world.sim.removeTrain(train.id);
    world.economy.prune();
    expect(world.sim.putBack(cars.map((c) => c.kind), at, cars.map((c) => c.id)).kind).toBe("placed");
    expect(gradeOf(world, engine)).toBe(2);
    expect(overhaulCoins(world, 0)).toBe(dear);
  });

  it("an engine put away keeps its grades, paint and name for when it comes out again, and the next overhaul's price with them", () => {
    const { world, p, train, engine } = game();
    overhaul(world, p, engine);
    overhaul(world, p, engine);
    const dear = overhaulCoins(world, 0);
    expect(dear).toBeGreaterThan(OVERHAUL_COINS[0]);
    world.sim.setName(engine, "Bramble");
    world.sim.setLivery(engine, "red");
    // (The card's Remove: the train off the map, its engine in the box, then `prune`.)
    const at = { ...train.bogies[0] };
    world.sim.removeTrain(train.id);
    world.sim.box(train.cars);
    world.economy.prune();
    for (const w of [world, reload(world)]) {
      // (No cheaper for being put away: or the best engines would be boxed before each overhaul.)
      expect(overhaulCoins(w, 0)).toBe(dear);
      // Another kind out of the tray is a new engine; one of its kind is it again, once.
      expect(idsFromBox(w, ["engine"], ["tank"])[0]).not.toBe(engine);
      const ids = idsFromBox(w, ["engine", "hopper"]);
      expect(ids[0]).toBe(engine);
      expect(w.sim.addTrain(["engine", "hopper"], at, ids).kind).toBe("placed");
      expect([w.sim.nameOf(engine), w.sim.liveryOf(engine), gradeOf(w, engine)]).toEqual(["Bramble", "red", 2]);
      expect(idsFromBox(w, ["engine"])[0]).not.toBe(engine);
      expect(overhaulCoins(w, 0)).toBe(dear);
    }
  });

  it("of engines in the box, the most overhauled comes out first, then a painted one, then the last put in", () => {
    const world = buildStarterWorld();
    const ids = world.sim.newCarIds(4);
    world.sim.box(ids.map((id) => ({ id, kind: "engine" as const })));
    world.economy.overhauls.set(ids[1], { grade: 1, left: 0 });
    world.sim.setLivery(ids[0], "red");
    expect(idsFromBox(world, ["engine", "engine", "engine", "engine"])).toEqual([ids[1], ids[0], ids[3], ids[2]]);
  });
});
