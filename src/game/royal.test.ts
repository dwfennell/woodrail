import { describe, expect, it } from "vitest";
import { deserializeWorld, serializeWorld } from "../persist/save";
import { appendPiece, connectorRef } from "../track";
import { ENGINES, attachEngines, load, topSpeed } from "./engines";
import { ROYAL_GIFT } from "./grand";
import { createLine } from "./lines";
import { DINING, fareFor, FIRST_CLASS, ROYAL_FARE, SEATS } from "./passengers";
import { Progress } from "./progress";
import { bringOut, grantOld, grantRoyal, inShed, royalEngine, ROYAL_SHED, shedPiece, toShed, toShedWhy, visitSmile, visitTick, VISIT_SECONDS, VISIT_YEAR } from "./royal";
import { smilesOf } from "./town-life";
import { buildStarterWorld, type World } from "./world";
import { earned } from "./grand";
import BEFORE_SHED from "../persist/fixtures/2026-11-29-royal-before-shed-game.json?raw";

/**
 * The Royal Train and its shed (user requests 2026-11-29): the map's first Royal Train gives its set and the Royal shed;
 * laid, the train comes out of it coupled; To the shed parks it, Bring out brings it back on its line. By the player's
 * path where it's theirs (`grantRoyal` as the grand project's reward gives it; the kit laid on a line's end as a drop does;
 * `toShed` and `bringOut` as the cards' buttons call them).
 */
function game() {
  const world = buildStarterWorld();
  attachEngines(world);
  let last = world.stations.get(world.landscape.towns[0].id)!;
  for (let i = 0; i < 3; i++) last = appendPiece(world.layout, "straight-216", false, connectorRef(last, 1));
  const p = Progress.fresh();
  return { world, p, end: last };
}

/** The Royal shed laid at the line's end (the kit's open end joined to it). */
const layShed = (world: World, end: number) => appendPiece(world.layout, ROYAL_SHED, false, connectorRef(end, 1));

const reload = (w: World): World => {
  const r = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))));
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

describe("the Royal Train's numbers (option A)", () => {
  it("the best passenger engine: faster than the express, a car more; saloons seat 5 and pay 3×, nothing on top", () => {
    expect(ENGINES.royal).toMatchObject({ pulls: 5, speed: 1.6, quick: 1.2 });
    expect(ENGINES.royal!.speed).toBeGreaterThan(ENGINES.express!.speed);
    expect(ENGINES.royal!.pulls).toBeGreaterThan(ENGINES.express!.pulls);
    expect(SEATS.royal).toBe(5);
    expect(ROYAL_FARE).toBe(3);
    // A royal saloon in a train with a dining car: 3× the plain fare, not 3 × 1.5.
    const { world, p, end } = game();
    grantRoyal(world, p, ROYAL_GIFT);
    layShed(world, end);
    const engine = bringOut(world, p);
    expect(engine).not.toBe(-1);
    const saloon = world.sim.findCar(engine)!.train.cars.find((c) => c.kind === "passenger")!.id;
    const [a, b] = world.economy.allDepots().filter((d) => d.role === "town");
    const plain = fareFor(buildStarterWorld(), a, b, -1);
    expect(fareFor(world, a, b, saloon)).toBe(Math.round(plain * ROYAL_FARE));
    world.sim.setLook(saloon, "dining");
    world.sim.setLook(world.sim.findCar(engine)!.train.cars.filter((c) => c.kind === "passenger")[1].id, "royal");
    const other = world.sim.findCar(engine)!.train.cars.filter((c) => c.kind === "passenger")[1].id;
    expect(fareFor(world, a, b, other)).toBe(Math.round(plain * ROYAL_FARE));
    expect(FIRST_CLASS * DINING).toBe(3);
  });
});

describe("the Royal shed", () => {
  it("given with the map's first Royal Train (its set too), once; laid, the train comes out of it coupled", () => {
    const { world, p, end } = game();
    expect(world.economy.royalShed).toBeNull();
    grantRoyal(world, p, ROYAL_GIFT);
    grantRoyal(world, p, ROYAL_GIFT);
    expect(p.owned.get("piece:kit-royal-shed")).toBe(1);
    expect(p.owned.get("look:royal")).toBe(2);
    expect(inShed(world, p)).toBe(false);
    layShed(world, end);
    expect(shedPiece(world)).not.toBe(-1);
    expect(inShed(world, p)).toBe(true);
    const engine = bringOut(world, p);
    const train = world.sim.findCar(engine)!.train;
    expect(train.cars.map((c) => [c.kind, world.sim.lookOf(c.id)])).toEqual([
      ["engine", "royal"],
      ["passenger", "royal"],
      ["passenger", "royal"],
    ]);
    // (On the shed's road, its engine able to pull it: it goes.)
    expect(train.bogies.every((bg) => bg.pieceId === shedPiece(world))).toBe(true);
    expect(load(world, train).cars).toBeLessThanOrEqual(load(world, train).pulls);
    expect(topSpeed(world, train)).toBeGreaterThan(0);
    expect(royalEngine(world)).toBe(engine);
    expect(inShed(world, p)).toBe(false);
  });

  it("To the shed parks it (off the track and its line, nothing running); Bring out puts it back, its name and line kept", () => {
    const { world, p, end } = game();
    grantRoyal(world, p, ROYAL_GIFT);
    layShed(world, end);
    const engine = bringOut(world, p);
    world.sim.setName(engine, "Sovereign");
    const [a, b] = world.economy.allDepots().filter((d) => d.role === "town");
    const line = createLine(world.economy, [{ depotId: a.id, action: "auto" }, { depotId: b.id, action: "auto" }]);
    world.economy.lineIdOf.set(engine, line.id);
    // Moving: not now.
    world.sim.findCar(engine)!.train.cars[0].lever = 1;
    expect(toShedWhy(world, engine)).toBe("Stop it first");
    world.sim.findCar(engine)!.train.cars[0].lever = 0;
    expect(toShed(world, engine)).toBe(true);
    expect(royalEngine(world)).toBe(-1);
    expect([...world.sim.trains()].length).toBe(0);
    expect(world.economy.lineIdOf.size).toBe(0);
    expect(inShed(world, p)).toBe(true);
    // Kept after a reload.
    const back = reload(world);
    expect(back.economy.royalShed).toEqual({ name: "Sovereign", line: line.id });
    expect(inShed(back, p)).toBe(true);
    const out = bringOut(back, p);
    expect(back.sim.nameOf(out)).toBe("Sovereign");
    expect([out, back.sim.boxed.size]).toEqual([engine, 0]);
    expect(back.economy.lineIdOf.get(out)).toBe(line.id);
  });

  it("an old save with the Royal Train finished gets the shed once (not another train)", () => {
    const { world, p } = game();
    expect(grantOld(world, p, false)).toBe(false);
    expect(grantOld(world, p, true)).toBe(true);
    expect(grantOld(world, p, true)).toBe(false);
    expect(p.owned.get("piece:kit-royal-shed")).toBe(1);
    expect(p.owned.get("look:royal") ?? 0).toBe(0);
    expect(reload(world).economy.royalShed).toEqual({ name: "", line: -1 });
  });
});

describe("a royal visit", () => {
  it("the Royal Train calling at a City gives it a 😊 for a month, once a year; not below a City", () => {
    const { world } = game();
    const town = world.economy.allDepots().find((d) => d.role === "town")!;
    const smiles = smilesOf(world, town.townId);
    expect(visitTick(world, 1, town, () => 2)).toEqual({ began: [], ended: [] });
    expect(visitTick(world, 1, town, () => 3)).toEqual({ began: [town.townId], ended: [] });
    expect(visitSmile(world, town.townId)).toBe(1);
    expect(smilesOf(world, town.townId)).toBe(smiles + 1);
    expect(visitTick(world, VISIT_SECONDS, town, () => 3)).toEqual({ began: [], ended: [town.townId] });
    expect(visitSmile(world, town.townId)).toBe(0);
    expect(visitTick(world, VISIT_YEAR, town, () => 3)).toEqual({ began: [town.townId], ended: [] });
    expect(reload(world).economy.royalVisits.get(town.townId)).toEqual(world.economy.royalVisits.get(town.townId));
  });
});

describe("an old save (the corpus fixture: the Royal Train finished before the shed)", () => {
  it("loads with no shed, its train on the line; the one-time grant gives the shed, and its train goes in it", () => {
    const r = deserializeWorld(JSON.parse(BEFORE_SHED));
    if (!r.ok) throw new Error(r.error);
    const world = r.value;
    attachEngines(world);
    const p = Progress.fresh();
    // (Its set as the reward gave it: in the toy box's count, one on the map.)
    for (const [thing, n] of ROYAL_GIFT) p.add(thing, n);
    expect(world.economy.royalShed).toBeNull();
    expect(earned(world, "royal-train")).toBe(true);
    const engine = royalEngine(world);
    expect(engine).not.toBe(-1);
    expect(grantOld(world, p, earned(world, "royal-train"))).toBe(true);
    expect(p.owned.get("piece:kit-royal-shed")).toBe(1);
    // Laid at its line's far end, the train sent to it and brought out there.
    const end = [...world.layout.pieceIds()].find((id) => world.layout.getPiece(id)!.type === "straight-216" && world.layout.joinedConnector(connectorRef(id, 1)) === -1)!;
    layShed(world, end);
    expect(toShed(world, engine)).toBe(true);
    expect(inShed(world, p)).toBe(true);
    expect(bringOut(world, p)).not.toBe(-1);
    expect(grantOld(world, p, true)).toBe(false);
  });
});

