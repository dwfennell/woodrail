import { describe, expect, it } from "vitest";
import { Progress } from "./progress";
import { ENGINES, attachEngines, topSpeed } from "./engines";
import { FLYER_GIFT, GRANDS } from "./grand";
import { isSpecialEngine } from "./overhauls";
import { fareFor, FLYER_FARE, ROYAL_FARE, SEATS } from "./passengers";
import { swapRefusal, type SwapRules } from "./swap-engine";
import { isGift } from "./things";
import { deserializeWorld, serializeWorld } from "../persist/save";
import { appendPiece, connectorRef } from "../track";
import { SIM_HZ, type CarKind, type CarLook } from "../sim";
import { buildStarterWorld } from "./world";

/** The Flyer (a Workshop city's grand project): its gift, its speed and its fares. Building it: grand.test.ts, e2e:grand. */

const ALL: SwapRules = { locked: () => null, supply: () => ({ free: 1, cost: "", short: null }) };

/** A long straight off the first town's station, and a train of `cars` in `looks` at its near end, its lever on. */
function train(cars: CarKind[], looks: CarLook[]) {
  const w = buildStarterWorld();
  attachEngines(w);
  const first = w.stations.get(w.landscape.towns[0].id)!;
  let last = first;
  const laid: number[] = [];
  for (let i = 0; i < 12; i++) laid.push((last = appendPiece(w.layout, "straight-216", false, connectorRef(last, 1))));
  const placed = w.sim.addTrain(cars, { pieceId: laid[2], pathIndex: 0, reversed: false, s: 200 });
  if (placed.kind !== "placed") throw new Error("no room");
  const t = () => w.sim.getTrain(placed.trainId)!;
  t().cars.forEach((c, i) => w.sim.setLook(c.id, looks[i]));
  return { w, t };
}
const flyer = () => train(["engine", "passenger", "passenger", "passenger"], ["flyer", "flyer", "flyer", "flyer"]);

/** How far (mm) a train runs in `seconds` from a stand, its lever on. */
function run({ w, t }: ReturnType<typeof train>, seconds: number): number {
  w.sim.setLever(t().cars.find((c) => c.kind === "engine")!.id, 1);
  let far = 0;
  for (let i = 0; i < seconds * SIM_HZ; i++) {
    w.sim.tick();
    far += Math.abs(t().speed) / SIM_HZ;
  }
  return far;
}

describe("the Flyer", () => {
  it("is a Workshop city's, one gift of an engine and three carriages: never made, swapped or overhauled", () => {
    expect(GRANDS.find((g) => g.id === "flyer")!.city).toBe("workshop");
    expect(isGift("look:flyer")).toBe(true);
    const p = Progress.fresh();
    const w = buildStarterWorld();
    const coaches = p.available(w, "car:passenger");
    for (const [thing, n] of FLYER_GIFT) p.add(thing, n);
    expect(p.available(w, "look:flyer")).toBe(1);
    expect(p.available(w, "car:passenger")).toBe(coaches + 3);
    expect(isSpecialEngine("flyer")).toBe(true);
    const f = flyer();
    expect(swapRefusal(f.w, f.t().cars[0].id, "diesel", ALL)).toBe("special");
    f.w.sim.setLook(f.t().cars[0].id, "classic");
    expect(swapRefusal(f.w, f.t().cars[0].id, "flyer", ALL)).toBe("special");
  });

  it("is the fastest train: twice a plain engine's speed with its carriages on, past an express overhauled all the way", () => {
    const f = flyer();
    const express = train(["engine", "passenger", "passenger", "passenger"], ["express", "classic", "classic", "classic"]);
    express.w.economy.overhauls.set(express.t().cars[0].id, { grade: 3, left: 0 } as never);
    const plain = train(["engine", "passenger", "passenger", "passenger"], ["classic", "classic", "classic", "classic"]);
    expect(topSpeed(f.w, f.t())).toBe(2 * topSpeed(plain.w, plain.t()));
    expect(topSpeed(express.w, express.t())).toBeGreaterThan(topSpeed(plain.w, plain.t()) * ENGINES.express!.speed);
    expect(topSpeed(f.w, f.t())).toBeGreaterThan(topSpeed(express.w, express.t()));
    // Run, not only said: three seconds down the same straight.
    const [a, b, c] = [run(f, 3), run(express, 3), run(plain, 3)];
    expect(a).toBeGreaterThan(b);
    expect(b).toBeGreaterThan(c);
    expect(a).toBeGreaterThan(1.6 * c);
  });

  it("its riders pay half as much again, in its own carriages; the Royal Train's still pay more", () => {
    const f = flyer();
    const [a, b] = f.w.landscape.towns.map((t) => f.w.economy.depotAtPiece(f.w.stations.get(t.id)!)!);
    const coach = f.t().cars[1].id;
    const its = fareFor(f.w, a, b, coach);
    f.w.sim.setLook(coach, "classic");
    const plain = fareFor(f.w, a, b, coach);
    expect(its).toBe(Math.round(plain * FLYER_FARE));
    expect(its).toBeGreaterThan(plain);
    expect(FLYER_FARE).toBeLessThan(ROYAL_FARE);
    expect(SEATS.flyer).toBeGreaterThan(SEATS.classic!);
  });

  it("is itself again after a save", () => {
    const f = flyer();
    const back = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(f.w))));
    if (!back.ok) throw new Error(back.error);
    const looks = [...back.value.sim.trains()].flatMap((t) => t.cars.map((c) => back.value.sim.lookOf(c.id)));
    expect(looks.filter((l) => l === "flyer").length).toBe(4);
  });
});
