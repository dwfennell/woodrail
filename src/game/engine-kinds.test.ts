import { describe, expect, it } from "vitest";
import { mergeProgress } from "../persist/progress-merge";
import type { CarKind, CarLook } from "../sim";
import { appendPiece, connectorRef } from "../track";
import { costOf } from "./crafting";
import { inUse, Progress, type ProgressData } from "./progress";
import { crateFor, learnGift } from "./rewards";
import { engineThing, THING_RULES, thingsFor, type ThingId } from "./things";
import { buildStarterWorld, type World } from "./world";

/** The starter map with a train for each engine look given, each on a straight of its own line. */
function mapWith(...looks: CarLook[]): World {
  const w = buildStarterWorld();
  let at = w.stations.get(w.landscape.towns[0].id)!;
  for (const look of looks) {
    at = appendPiece(w.layout, "straight-216", false, connectorRef(at, 1))!;
    const r = w.sim.addTrain(["engine"], { pieceId: at, pathIndex: 0, reversed: false, s: 108 });
    if (r.kind !== "placed") throw new Error(r.kind);
    w.sim.setLook(w.sim.getTrain(r.trainId)!.cars[0].id, look);
    for (let k = 0; k < 2; k++) at = appendPiece(w.layout, "straight-216", false, connectorRef(at, 1))!;
  }
  return w;
}
const one = (look: CarLook) => ({ kind: "train" as const, cars: ["engine"] as CarKind[], looks: [look] });
/** A save as it was before each kind was counted apart. */
const oldSave = (p: Progress, owned: [ThingId, number][]): Progress => {
  const { enginesApart: _, ...d } = p.toJSON();
  return Progress.fromJSON(JSON.parse(JSON.stringify({ ...d, owned })));
};

/** Each kind of engine is owned, made and counted on its own: having one isn't having them all. */
describe("engines counted by kind", () => {
  it("a spare engine is put down as what it is, not as any other kind", () => {
    const w = mapWith();
    const p = Progress.fresh();
    for (const t of ["tank", "mills", "diesel"]) p.learned.add(t);
    expect(p.hasAnother(w, one("classic"))).toBe(true);
    expect(p.hasAnother(w, one("diesel"))).toBe(false);
    p.add("look:diesel");
    expect(p.hasAnother(w, one("diesel"))).toBe(true);
    expect(p.hasAnother(w, one("tank"))).toBe(false);
    expect(p.engines()).toBe(2);
  });

  it("one on the map uses up its own kind only", () => {
    const w = mapWith("diesel", "classic");
    const p = Progress.fresh();
    p.add("look:diesel", 2);
    expect([inUse(w, "look:diesel"), inUse(w, "car:engine"), inUse(w, "look:tank")]).toEqual([1, 1, 0]);
    expect([p.available(w, "look:diesel"), p.available(w, "car:engine")]).toEqual([1, 0]);
    expect(p.enginesFree(w)).toBe(1);
  });

  it("every kind costs what an engine costs, and a train's wagons are counted as before", () => {
    for (const look of ["tank", "diesel", "electric", "express", "goods", "rack"] as const) expect(costOf(thingsFor(one(look))), look).toEqual(costOf(thingsFor(one("classic"))));
    expect([...thingsFor({ kind: "train", cars: ["engine", "timber", "timber"] })]).toEqual([["car:engine", 1], ["car:timber", 2]]);
    expect(engineThing("classic")).toBe("car:engine");
  });

  it("an old save: engines on the map become their own kinds, spares stay plain, none are lost or doubled", () => {
    const w = mapWith("diesel", "goods", "classic");
    const p = oldSave(Progress.fresh(), [["car:engine", 5], ["look:royal", 1]]);
    p.coverMap(w);
    // (5: a diesel, a goods engine and the Royal Train's off it; the classic on the map and a spare left.)
    expect(new Map(p.owned)).toEqual(new Map([["car:engine", 2], ["look:diesel", 1], ["look:goods", 1], ["look:royal", 1]]));
    // Once only: saved and loaded again, it's the same.
    const back = Progress.fromJSON(JSON.parse(JSON.stringify(p.toJSON())));
    back.coverMap(w);
    expect(new Map(back.owned)).toEqual(new Map(p.owned));
  });

  it("two devices, one still on an old save: merged without losing or doubling an engine", () => {
    const w = mapWith("diesel");
    const base = oldSave(Progress.fresh(), [["car:engine", 3]]).toJSON();
    const newer = Progress.fromJSON(JSON.parse(JSON.stringify(base)));
    newer.coverMap(w);
    newer.add("look:diesel");
    const m = mergeProgress(base, newer.toJSON(), base, "local") as ProgressData;
    const p = Progress.fromJSON(JSON.parse(JSON.stringify(m)));
    p.coverMap(w);
    expect(p.engines()).toBe(4);
    expect(p.owned.get("look:diesel")).toBe(1);
    const both = mergeProgress(newer.toJSON(), newer.toJSON(), newer.toJSON(), "local");
    expect(both.enginesApart).toBe(true);
    expect(new Map(both.owned)).toEqual(new Map(newer.owned));
  });

  it("presents: a second engine only for want of any two; a town's crate never draws the other kinds", () => {
    const p = Progress.fresh();
    p.add("look:tank");
    p.learned.add("routes");
    expect(learnGift(p, "routes")).toEqual([]);
    for (const id of Object.keys(THING_RULES) as ThingId[]) if (THING_RULES[id]!.tech) p.learned.add(THING_RULES[id]!.tech!);
    for (let s = 0; s < 200; s++) {
      let x = s;
      const random = () => (x = (x * 9301 + 49297) % 233280) / 233280;
      for (const [id] of crateFor(p, 4, random)) expect(id.startsWith("look:") && id !== "look:metro", id).toBe(false);
    }
  });
});
