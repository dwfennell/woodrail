import { describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { farPlots, farTowns, type Coast } from "../landscape";
import { ROW_BODIES, isRow } from "../props/rows";
import { Editor } from "../editor/editor";
import { deserializeWorld, describeLoad, newLoadReport, serializeWorld } from "../persist/save";
import { connectorRef, isFarBridge, pieceOfRef, RISER_HEIGHT } from "../track";
import { bridgeLength, bridgeParts, bridgePieces, BRIDGE_END, bridgeSpots, CrossingWatch, openFarShore, stageBridge, landSpots, layBridge, nearestSpot, spotOf } from "./far-bridge";
import { advanceGrands, grandOf, siteAsset, type GrandPlan } from "./grand";
import { Progress } from "./progress";
import { FAR_PAYS, payDelivery } from "./rewards";
import { restoreRuin, restoreWhy } from "./restore";
import { COCOA_FAR_ONLY, siteWhy, updateRates } from "./industries";
import { statusOf } from "./town-life";
import { createWorld, plotsForSale, syncIndustries, unlockPlot, type World } from "./world";

/** A map with all its land out to the coast, in front of the far shore: bought plot by plot, as a player does. */
export function toTheCoast(seed: number): World {
  const w = createWorld(seed);
  const c = w.landscape.coast as Coast;
  const want = farPlots(c).slice(0, 2).map((p) => (c.side === "n" || c.side === "s" ? { px: p.px, pz: c.plot } : { px: c.plot, pz: p.pz }));
  for (let n = 0; n < 12; n++) {
    const left = want.filter((p) => !w.landscape.grid.hasPlot(p.px, p.pz));
    if (left.length === 0) break;
    const near = plotsForSale(w.landscape).sort((a, b) => Math.min(...left.map((q) => Math.abs(q.px - a.px) + Math.abs(q.pz - a.pz))) - Math.min(...left.map((q) => Math.abs(q.px - b.px) + Math.abs(q.pz - b.pz))));
    unlockPlot(w, near[0].px, near[0].pz);
  }
  for (const p of want) expect(w.landscape.grid.hasPlot(p.px, p.pz)).toBe(true);
  return w;
}

const SEEDS = Array.from({ length: 24 }, (_, i) => i + 1);

describe("the Bridge to the Far Shore: where it stands", () => {
  it("every map has several places for it, on land both ends, in whole spans", () => {
    const few: string[] = [];
    for (const seed of SEEDS) {
      const w = toTheCoast(seed);
      const spots = landSpots(w.landscape);
      if (spots.length < 8) few.push(`${seed}: ${spots.length}`);
      if (!spots.some((s) => s.roomy)) few.push(`${seed}: none with room for a straight`);
      const c = w.landscape.coast!;
      for (const s of spots) {
        expect(s.spans).toBeGreaterThanOrEqual(1);
        expect(s.spans).toBeLessThanOrEqual(12);
        expect(farPlots(c).slice(0, 2)).toContainEqual(s.plot);
        expect(farTowns(c, s.plot.px, s.plot.pz), "a town where it lands").toBe(1);
        expect({ ...s, roomy: undefined }).toEqual({ ...spotOf(w.landscape, s.pose), roomy: undefined });
      }
    }
    expect(few).toEqual([]);
  });

  it("not where the player's track is in the way; the nearest along the shore to a finger", () => {
    const w = toTheCoast(1);
    const all = bridgeSpots(w, () => undefined);
    const s = all[Math.floor(all.length / 2)];
    expect(nearestSpot(all, s.pose.x + Math.cos(s.pose.heading) * 500, s.pose.z + Math.sin(s.pose.heading) * 500)).toBe(s);
    w.layout.addPiece("bridge", { ...s.pose }, RISER_HEIGHT);
    expect(bridgeSpots(w, () => undefined)).not.toContainEqual(s);
  });
});

describe("its track", () => {
  it("two lines joined end to end, up a level and down again, signals each way along it", () => {
    const w = toTheCoast(1);
    const s = landSpots(w.landscape)[0];
    const ids = layBridge(w.layout, s);
    expect(ids).toHaveLength(2 * (s.spans + 2));
    const n = s.spans + 2;
    for (const line of [ids.slice(0, n), ids.slice(n)]) {
      for (let k = 0; k + 1 < n; k++) expect(pieceOfRef(w.layout.joinedConnector(connectorRef(line[k], 1)))).toBe(line[k + 1]);
      const at = (ref: number) => w.layout.worldConnector(ref, { x: 0, z: 0, y: 0, heading: 0 } as never);
      const [a, b] = [{ ...at(connectorRef(line[0], 0)) }, { ...at(connectorRef(line[n - 1], 0)) }];
      expect(a.y).toBe(0);
      expect(b.y).toBe(0);
      expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeCloseTo(bridgeLength(s.spans));
      expect(w.layout.getPiece(line[1])!.y).toBe(RISER_HEIGHT);
    }
    const joints = Array.from({ length: s.spans + 1 }, (_, k) => k).filter((k) => k % 2 === 0 || k === s.spans).length;
    expect(w.layout.signalCount).toBe(4 * joints);
    expect(ids.every((id) => isFarBridge(w.layout.getPiece(id)!.type))).toBe(true);
  });
});

/** The bridge begun at a spot, its plan as `startGrand` writes it and its models as the card's Build here leaves them. */
function begun(w: World) {
  const spots = landSpots(w.landscape);
  const spot = spots[Math.floor(spots.length / 2)];
  const g = grandOf("far-bridge")!;
  const prop = w.props.add(siteAsset(g, 0), { ...spot.pose, y: 0 });
  for (const b of bridgeParts(spot)) w.props.add(`${b.stem}-0`, { ...b.pose, y: 0 });
  const plan: GrandPlan = { id: "far-bridge", townId: w.landscape.towns[0].id, stage: 0, got: {}, prop: prop.id };
  w.economy.grandPlans.set("far-bridge", plan);
  return { spot, plan, g };
}
/** A stage's goods in, as trains bring them, and the bridge on to the next, as the game moves it. */
function bringStage(w: World, plan: GrandPlan) {
  plan.got = { ...grandOf("far-bridge")!.stages[plan.stage].goods };
  return advanceGrands(w, () => stageBridge(w.props, plan.stage, (id, asset) => {
      const q = w.props.get(id)!;
      w.props.remove(id);
      w.props.add(asset, { x: q.x, z: q.z, heading: q.heading, y: q.y }, id);
    }));
}
/** Saved and loaded again, nothing dropped, the same save made again. */
function roundTrip(w: World): World {
  const save = JSON.parse(JSON.stringify(serializeWorld(w)));
  const report = newLoadReport();
  const back = deserializeWorld(structuredClone(save), { sandbox: false, report });
  if (!back.ok) throw new Error(back.error);
  expect(describeLoad(report)).toBeNull();
  const again = JSON.parse(JSON.stringify(serializeWorld(back.value)));
  again.ids.train = save.ids.train;
  expect(again).toEqual(save);
  return back.value;
}
/** Built, its shore all bought, the cocoa orchard restored, and a train on it. */
function builtUp(seed: number) {
  const w = toTheCoast(seed);
  const { spot, plan, g } = begun(w);
  for (let k = 0; k < g.stages.length; k++) bringStage(w, plan);
  openFarShore(w);
  for (const p of farPlots(w.landscape.coast!)) if (!w.landscape.grid.hasPlot(p.px, p.pz)) expect(unlockPlot(w, p.px, p.pz)).not.toBeNull();
  const site = w.landscape.sites!.find((s) => s.role === "cocoagrove")!;
  const editor = new Editor(w.layout, w.sim, () => {}, () => false);
  const done = restoreRuin(w, editor, site.id);
  // (As the game does when the industries change.)
  syncIndustries(w);
  updateRates(w);
  const deck = bridgePieces(w.layout)[2];
  // (No first-train marker: a map with a train on it loads so.)
  w.landscape.firstTrain = null;
  w.sim.addTrain(["engine", "van"], { pieceId: deck, pathIndex: 0, reversed: false, s: 180 });
  return { w, spot, plan, site, done };
}

describe("building it, and what it opens", () => {
  it("every model moves on with its stages; saved half built, it comes back so; done, the far shore opens once", () => {
    const w = toTheCoast(3);
    const { spot, plan, g } = begun(w);
    const stages = () => new Set([...w.props.all()].filter((p) => p.asset.startsWith(BRIDGE_END) || p.asset.startsWith("grand-far-span")).map((p) => p.asset.slice(-1)));
    expect(bringStage(w, plan)).toEqual([{ kind: "stage", id: "far-bridge", townId: plan.townId, stage: 1 }]);
    bringStage(w, plan);
    expect(stages()).toEqual(new Set(["2"]));
    plan.got = { planks: 7 };
    const half = roundTrip(w);
    expect(bridgePieces(half.layout)).toHaveLength(0);
    while (plan.stage < g.stages.length) bringStage(w, plan);
    expect(stages()).toEqual(new Set(["4"]));
    const got = openFarShore(w);
    expect(w.landscape.grid.hasPlot(spot.plot.px, spot.plot.pz)).toBe(true);
    expect(got!.towns).toHaveLength(1);
    expect(bridgePieces(w.layout)).toHaveLength(2 * (spot.spans + 2));
    expect(openFarShore(w)).toBeNull();
    // The rest of it's for sale now.
    const sale = plotsForSale(w.landscape);
    expect(farPlots(w.landscape.coast!).filter((p) => sale.some((q) => q.px === p.px && q.pz === p.pz)).length).toBeGreaterThan(0);
  });

  it("a hill raised at its foot while it's going up doesn't lose it the far shore", () => {
    const w = toTheCoast(3);
    const { spot, plan, g } = begun(w);
    const grid = w.landscape.grid;
    const [c, s] = [Math.cos(spot.pose.heading), Math.sin(spot.pose.heading)];
    grid.height[grid.cellAtWorld(spot.pose.x - c * 36 - s * 36, spot.pose.z - s * 36 + c * 36)] = 1;
    while (plan.stage < g.stages.length) bringStage(w, plan);
    expect(spotOf(w.landscape, spot.pose)).toMatchObject({ pose: spot.pose, spans: spot.spans });
    expect(openFarShore(w)!.towns).toHaveLength(1);
  });

  it("three white towns under blue and terracotta roofs, which pay half as much again", () => {
    const { w } = builtUp(3);
    const far = w.landscape.towns.filter((t) => t.far);
    expect(far).toHaveLength(3);
    const roofs = new Set<number>();
    for (const p of w.props.all())
      if (p.building !== undefined && isRow(p.asset) && far.some((t) => t.id === p.town)) {
        expect((p.variant ?? 0) % ROW_BODIES.length).toBe(0);
        roofs.add(Math.floor((p.variant ?? 0) / ROW_BODIES.length));
      }
    expect(roofs).toEqual(new Set([0, 4]));
    const p = Progress.fresh();
    const home = w.landscape.towns.find((t) => !t.far)!;
    const before = statusOf(w, far[0].id);
    const at = payDelivery(p, "furniture", 10, before, 1000, home);
    expect(payDelivery(p, "furniture", 10, before, 1000, far[0])).toBe(Math.round(at * FAR_PAYS));
    // (Loaded again, they still do.)
    expect(roundTrip(w).landscape.towns.filter((t) => t.far)).toHaveLength(3);
  });

  it("one old cocoa orchard on every map's far shore: restored, it grows cocoa, there and nowhere else", () => {
    for (const seed of SEEDS.slice(0, 12)) {
      const w = createWorld(seed);
      for (const p of farPlots(w.landscape.coast!)) unlockPlot(w, p.px, p.pz, true);
      const groves = w.landscape.sites!.filter((s) => s.role === "cocoagrove");
      expect(groves, `seed ${seed}`).toHaveLength(1);
      expect(restoreWhy(w, groves[0].id), `seed ${seed}`).toBeNull();
    }
    const { w, done } = builtUp(3);
    if ("why" in done) throw new Error(done.why);
    const d = w.economy.depotAtPiece(done.pieceId)!;
    expect(d.role).toBe("cocoagrove");
    expect(d.rate).toBeGreaterThanOrEqual(1);
    for (let i = 0; i < 120 * 60; i++) (w.sim.tick(), w.economy.tick());
    expect(w.economy.depotAtPiece(done.pieceId)!.piles.reduce((a, b) => a + b, 0)).toBeGreaterThan(2);
    expect(siteWhy(w.landscape, "depot-cocoagrove", w.layout.getPiece(w.stations.get(0)!)!.pose)).toBe(COCOA_FAR_ONLY);
  });

  it("the first crossing: a train seen on the near ramp, then on the far one; not one only on the far side", () => {
    const { w } = builtUp(3);
    const ids = bridgePieces(w.layout);
    const n = ids.length / 2;
    const [near, far] = [ids[0], ids[n - 1]];
    const at = (id: number, pieceId: number) => ({ cars: [{ id }], bogies: [{ pieceId }] });
    const watch = new CrossingWatch();
    expect(watch.look(w, [at(1, far)])).toBeNull();
    expect(watch.look(w, [at(2, near)])).toBeNull();
    expect(watch.look(w, [at(2, ids[2])])).toBeNull();
    expect(watch.look(w, [at(1, far), at(2, far)])).toMatchObject({ x: w.layout.getPiece(far)!.pose.x });
  });

  it("the save corpus's: built, all its shore bought, the orchard restored, a train on it (its maximum)", () => {
    const { w } = builtUp(3);
    roundTrip(w);
    if (process.env.WRITE_FIXTURE) writeFileSync("src/persist/fixtures/2026-12-25-far-shore-game.json", JSON.stringify(serializeWorld(w)));
  });
});
