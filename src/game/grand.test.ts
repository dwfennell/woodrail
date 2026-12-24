import { beforeAll, describe, expect, it } from "vitest";
import { loadFootprints } from "../props/footprints-testing";
import { checkProp, TrackIndex, type Footprint } from "../props/placement";
import { deserializeWorld, serializeWorld } from "../persist/save";
import { CATALOGUE } from "../catalogue/assets";
import { kindsOf, total } from "../economy/goods";
import { advanceGrands, achievements, centralWhy, countRider, earned, GRAND_CENTRAL_KITS, moveCentralKit, MUSEUM_COINS, museumVisitors, HUB_FARE, hubFare, exhibitionGift, FAIR_MONTH, FAIR_RIDERS, fairTowns, giveExhibition, GRAND_LEVEL, grandOf, grandRiders, grandRow, GRANDS, growthCut, PILGRIMS, planIn, planKey, plansOf, ridersWords, rewardOf, stageWants, grandCoins, grandsDoneIn, citiesWithGrandDone, earnedCount, FIRST_GRANDS, LATE_COINS, LATE_GOODS, CATHEDRAL_CUT, ROYAL_GIFT, siteAsset, siteMoveRule, siteSpot, siteWhy, stageLacks, startGrand, unionFootprint, WHEEL_COINS, wheelTickets, type GrandId } from "./grand";
import { STICKERS } from "./stickers";
import { RECIPES } from "../economy/economy";
import { CARRIES } from "../economy/cargo";
import { STAPLES } from "./towns";
import { isGift, ruleOf } from "./things";
import { attachPassengers, fareFor, peopleArrive, ROYAL_FARE, SEATS } from "./passengers";
import { specialise } from "./specialty";
import { appendPiece, connectorRef, getPieceDef } from "../track";
import { createLine, joinLine, startLine } from "./lines";
import { Editor } from "../editor/editor";
import { play } from "../play/player";
import { rulesFor } from "../play/rules";
import { SIM_HZ } from "../sim/sim";
import { Progress } from "./progress";
import { growthOf, receivedBy, statusOf, TownLife, type TownLifeHost } from "./town-life";
import { townLevel, townStatus, wantsWith } from "./towns";
import { buildStarterWorld, syncIndustries, type World } from "./world";
import { deliverByTrain } from "./workshop-testing";
import { FEAT_FIELD, FEAT_NONE, SURF_GRASS, SURF_ROAD, type Town } from "../landscape";
import { worldYards, footprintInYards } from "./depot-footprint";
import { loadBugMap } from "../play/bugmap";
import EXHIBITION_MAP from "../play/bugmaps/reports/2026-11-22-grand-exhibition-overlap.txt?raw";
import CATHEDRAL_MAP from "../play/bugmaps/reports/2026-11-22-cathedral-overlap.txt?raw";

/**
 * Grand projects (spec 2026-11-05-character-and-goals.md): started from a City ★'s card, built in stages from goods
 * brought by train to its station, and finished for a lasting reward. By the player's path: Build on the card
 * (`startGrand`: coins paid, its site found by the city), each stage's goods by train (`deliverByTrain` to the city's
 * station), its stages moving on as TownLife sees the goods in (`advanceGrands`, the site's model swapped).
 */

let footprintOf: (asset: string) => Footprint | undefined = () => undefined;
beforeAll(async () => {
  footprintOf = await loadFootprints(["bldg", "scene", "grand"]);
}, 60_000);

/** A starter world with Game mode's towns living, and what TownLife said (grand goods in, towns grown). */
function game() {
  const w = buildStarterWorld();
  const said = { grand: 0, grew: [] as number[] };
  const host: TownLifeHost = Object.assign(w, { footprintOf: (a: string) => footprintOf(a), editLand: () => {}, propsChanged: () => {}, setSignBadge: () => {} });
  const life = new TownLife(host, { grew: (t) => said.grew.push(t.id), received: () => {}, grandGoods: () => said.grand++ });
  life.reset();
  const p = Progress.fresh();
  return { w, life, p, said };
}

/** A town grown to `level` (deliveries written as trains would bring them: a setup shortcut, as places.test.ts). */
function growTo(w: World, life: TownLife, townId: number, level: number): void {
  const bag: Record<string, number> = {};
  for (let k = 0; k < level; k++) for (const [g, n] of Object.entries(townLevel(k).wants)) bag[g] = (bag[g] ?? 0) + n!;
  w.economy.delivered.set(townId, bag.planks ?? 0);
  w.economy.deliveredGoods.set(townId, { ...bag });
  life.update();
}

/** Every town's standing, as main gives the Achievements tab. */
function standings(w: World) {
  return w.landscape.towns.map((town) => {
    const s = statusOf(w, town.id);
    return { town, level: s.level, name: s.name, have: total(s.got), need: total(s.wants) };
  });
}

/** Every stage's footprint of a project, together (its whole site), as main finds it. */
/** Saved and loaded again, as a reload does. */
function reload(w: World): World {
  const back = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))));
  if (!back.ok) throw new Error(back.error);
  return back.value;
}

const siteOf = (id: GrandId) => {
  const g = grandOf(id)!;
  return unionFootprint(
    Array.from({ length: g.stages.length + 1 }, (_, i) => footprintOf(siteAsset(g, i))),
    g.scale,
  )!;
};

/** Tap Build on a project's tile, as main does: its site found by the city, its plot put up. */
function build(w: World, p: Progress, town: Town, id: GrandId) {
  const level = statusOf(w, town.id).level;
  // (A project of one kind of city's: picked on its card first, as a player does. Not picked twice.)
  const city = grandOf(id)!.city;
  if (city) specialise(w, town, level, city);
  return startGrand(w, p, town, level, id, () => siteSpot(w, town, siteOf(id), footprintOf), (asset, pose, scale) => w.props.add(asset, pose, undefined, { scale }).id);
}

/** Swap a site's model as main does (`advanceGrand`). */
const swap = (w: World) => (prop: number, asset: string) => {
  const p = w.props.get(prop)!;
  w.props.remove(prop);
  w.props.add(asset, { x: p.x, z: p.z, heading: p.heading, y: p.y }, prop, { scale: p.scale });
};

/** Bring a stage's goods by train to the city's station, kind by kind, and let TownLife and the stages see them. */
function bringStage(w: World, life: TownLife, town: Town, id: GrandId) {
  const plan = planIn(w, id, town.id)!;
  const goods = stageWants(grandOf(id)!.stages[plan.stage], plan).goods;
  // (What it still lacks: a late project's half again may take more than one train.)
  for (const k of kindsOf(goods)) if (stageLacks(id, plan, k) > 0) deliverByTrain(w, w.stations.get(town.id)!, k, stageLacks(id, plan, k), Math.max(120, goods[k]! * 4));
  life.update();
  return advanceGrands(w, swap(w));
}

describe("the grand projects' table", () => {
  it("each has stages of goods, a price, a reward and a model per stage (0: its plot)", () => {
    const ids = new Set(CATALOGUE.map((a) => a.id));
    for (const g of GRANDS) {
      expect(g.stages.length, g.id).toBeGreaterThanOrEqual(3);
      expect(g.coins, g.id).toBeGreaterThan(0);
      expect(g.reward.length, g.id).toBeGreaterThan(10);
      for (const s of g.stages) expect(total(s.goods) + (s.riders ?? 0), `${g.id} ${s.name}`).toBeGreaterThan(0);
      for (let i = 0; i <= g.stages.length; i++) expect(ids.has(siteAsset(g, i)), siteAsset(g, i)).toBe(true);
    }
  });
});

describe("the City ★ card's Grand projects row", () => {
  it("waits for a City ★, then offers Build for its coins; short of coins it says so", () => {
    const { w, life, p } = game();
    const town = w.landscape.towns[0];
    growTo(w, life, town.id, 3);
    expect(grandRow(w, p, town, statusOf(w, town.id).level)[0].state).toBe("level");
    growTo(w, life, town.id, GRAND_LEVEL);
    // (The Exhibition is a Market city's: game/specialty.ts.)
    expect(grandRow(w, p, town, statusOf(w, town.id).level)[0]).toMatchObject({ state: "specialty", note: "For a Market city" });
    expect(specialise(w, town, statusOf(w, town.id).level, "market")).toBe(true);
    p.coins = 10;
    expect(grandRow(w, p, town, statusOf(w, town.id).level)[0].state).toBe("short");
    p.coins = 1000;
    const tile = grandRow(w, p, town, statusOf(w, town.id).level)[0];
    expect(tile.state).toBe("build");
    expect(tile.note).toContain(String(grandOf("exhibition")!.coins));
  });

  it("is one per map: started in one city, no other can build it, finished or not", () => {
    const { w, life, p } = game();
    const [a, b] = w.landscape.towns;
    growTo(w, life, a.id, GRAND_LEVEL);
    growTo(w, life, b.id, GRAND_LEVEL);
    p.coins = 1000;
    expect(build(w, p, a, "exhibition")).toBe("started");
    const there = () => grandRow(w, p, b, statusOf(w, b.id).level)[0];
    expect(there()).toMatchObject({ state: "elsewhere", note: "One per map: in another town" });
    expect(grandRow(w, p, a, statusOf(w, a.id).level)[0].state).toBe("building");
    // (Tapped again in the same city: nothing.)
    expect(build(w, p, a, "exhibition")).toBe("not-now");
    expect(build(w, p, b, "exhibition")).toBe("not-now");
    planIn(w, "exhibition", a.id)!.stage = grandOf("exhibition")!.stages.length;
    p.coins = 1000;
    expect(build(w, p, b, "exhibition")).toBe("not-now");
    // (Its reward still said as the map's, not a second one's.)
    expect(there()).toMatchObject({ state: "elsewhere", reward: grandOf("exhibition")!.reward });
    expect(p.coins).toBe(1000);
    expect(plansOf(w, "exhibition").map((x) => x.townId)).toEqual([a.id]);
    // Another project is b's to build.
    expect(build(w, p, b, "cathedral")).toBe("started");
  });
});

describe("starting a grand project", () => {
  it("pays its coins and puts its plot on clear, level land by the city: clear of track, props and the town", () => {
    const { w, life, p } = game();
    const town = w.landscape.towns[0];
    growTo(w, life, town.id, GRAND_LEVEL);
    p.coins = 1000;
    const g = grandOf("exhibition")!;
    expect(build(w, p, town, "exhibition")).toBe("started");
    expect(p.coins).toBe(1000 - g.coins);
    const plan = plansOf(w, "exhibition")[0]!;
    expect(plan).toMatchObject({ townId: town.id, stage: 0, got: {} });
    const prop = w.props.get(plan.prop)!;
    expect(prop.asset).toBe("grand-exhibition-0");
    expect(prop.scale).toBe(g.scale);
    // Its whole site (every stage's) was clear where it stands.
    const c = checkProp({ land: w.landscape, track: new TrackIndex(w.layout), props: w.props, footprint: footprintOf }, siteOf("exhibition"), prop, "land", prop.id);
    expect(c.kind).toBe("clear");
    expect(Math.hypot(prop.x - town.centre.x, prop.z - town.centre.z)).toBeLessThan(1400);
  });

  it("keeps clear of a workshop the player placed: its yard isn't marked on the map's squares (report 2026-11-22)", () => {
    const { w, life, p } = game();
    const town = w.landscape.towns[0];
    growTo(w, life, town.id, GRAND_LEVEL);
    p.coins = 1000;
    const fp = siteOf("exhibition");
    // Where the site would go on an empty map; a workshop then put beside it, its yard (not its track) on that spot, as
    // in the report. (Setup shortcut: the piece written into the layout, not dropped from the tray: the placement under
    // test is the site's.)
    const first = siteSpot(w, town, fp, footprintOf)!;
    expect(first).not.toBeNull();
    const ctx = () => ({ land: w.landscape, track: new TrackIndex(w.layout), props: w.props, footprint: footprintOf });
    let put = -1;
    search: for (let dx = -300; dx <= 300; dx += 12)
      for (let dz = -300; dz <= 300; dz += 12)
        for (const heading of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
          const id = w.layout.addPiece("depot-workshop", { x: first.x + dx, z: first.z + dz, heading }, first.y);
          if (footprintInYards(worldYards(w), fp, first) && checkProp(ctx(), fp, first, "land").kind === "clear") {
            put = id;
            break search;
          }
          w.layout.removePiece(id);
        }
    expect(put).toBeGreaterThanOrEqual(0);
    syncIndustries(w);
    expect(w.economy.depotAtPiece(put)?.role).toBe("workshop");
    // The props' own rule calls that spot clear (the bug); the site's rule doesn't.
    expect(siteWhy(w.landscape, worldYards(w), fp, first)).toBe("yard");
    expect(build(w, p, town, "exhibition")).toBe("started");
    const prop = w.props.get(plansOf(w, "exhibition")[0]!.prop)!;
    expect(footprintInYards(worldYards(w), fp, prop)).toBeNull();
    expect(checkProp({ land: w.landscape, track: new TrackIndex(w.layout), props: w.props, footprint: footprintOf }, fp, prop, "land", prop.id).kind).toBe("clear");
  });

  it("on the reported map, the exhibition's old spot is refused and the one found is clear of yards and roads", async () => {
    const { world: w } = await loadBugMap(EXHIBITION_MAP.trim());
    const fp = siteOf("exhibition");
    const old = [...w.props.all()].find((q) => q.asset.startsWith("grand-exhibition-"))!;
    const yards = worldYards(w);
    expect(siteWhy(w.landscape, yards, fp, old)).toBe("yard");
    // Taken away, and Start tapped again in Rookhurst.
    w.props.remove(old.id);
    const town = w.landscape.towns.find((t) => t.name === "Rookhurst")!;
    const spot = siteSpot(w, town, fp, footprintOf);
    expect(spot).not.toBeNull();
    expect(siteWhy(w.landscape, yards, fp, spot!)).toBeNull();
    expect(checkProp({ land: w.landscape, track: new TrackIndex(w.layout), props: w.props, footprint: footprintOf }, fp, spot!, "land").kind).toBe("clear");
  });

  it("on the reported map, the cathedral's old spot (on a placed school's yard in Dimbleby) is refused too", async () => {
    const { world: w } = await loadBugMap(CATHEDRAL_MAP.trim());
    const fp = siteOf("cathedral");
    const old = [...w.props.all()].find((q) => q.asset.startsWith("grand-cathedral-"))!;
    const yards = worldYards(w);
    expect(footprintInYards(yards, fp, old)?.type).toBe("depot-school");
    expect(siteWhy(w.landscape, yards, fp, old)).toBe("yard");
    w.props.remove(old.id);
    const town = w.landscape.towns.find((t) => t.name === "Dimbleby")!;
    const spot = siteSpot(w, town, fp, footprintOf);
    expect(spot).not.toBeNull();
    expect(siteWhy(w.landscape, yards, fp, spot!)).toBeNull();
    expect(checkProp({ land: w.landscape, track: new TrackIndex(w.layout), props: w.props, footprint: footprintOf }, fp, spot!, "land").kind).toBe("clear");
  });

  it("moved by the player, it keeps by its city and off roads (step 1 of 2026-11-22-grand-placement.md)", () => {
    const { w } = game();
    const town = w.landscape.towns[0];
    const g = grandOf("exhibition")!;
    const rule = siteMoveRule(w.landscape, town, g, siteOf("exhibition"));
    expect(rule.fp).toEqual(siteOf("exhibition"));
    expect(rule.why({ x: town.centre.x + 100, z: town.centre.z, heading: 0 })).not.toMatch(/stays by/);
    expect(rule.why({ x: town.centre.x + 5000, z: town.centre.z, heading: 0 })).toBe(`The ${g.name} stays by ${town.name}`);
    const grid = w.landscape.grid;
    let road = -1;
    grid.forEachCell((i) => {
      const x = grid.centreX(grid.colOf(i));
      const z = grid.centreZ(grid.rowOf(i));
      if (road < 0 && grid.surface[i] === SURF_ROAD && Math.hypot(x - town.centre.x, z - town.centre.z) < 600) road = i;
    });
    expect(road).toBeGreaterThanOrEqual(0);
    expect(rule.why({ x: grid.centreX(grid.colOf(road)), z: grid.centreZ(grid.rowOf(road)), heading: 0 })).toMatch(/^Not on a road/);
  });

  it("never covers a road", () => {
    const { w } = game();
    const g = w.landscape.grid;
    let road = -1;
    g.forEachCell((i) => {
      if (road < 0 && g.surface[i] === SURF_ROAD) road = i;
    });
    expect(road).toBeGreaterThanOrEqual(0);
    const at = { x: g.centreX(g.colOf(road)), z: g.centreZ(g.rowOf(road)) };
    expect(siteWhy(w.landscape, [], { cx: 0, cz: 0, hw: 20, hd: 20 }, { x: at.x, z: at.z, heading: 0 })).toBe("road");
  });

  it("never covers a farm's field (its industry's ground)", () => {
    const { w } = game();
    const g = w.landscape.grid;
    // (A square marked a field, as a farm's are: the setup writes the mark; the rule under test reads it.)
    let open = -1;
    g.forEachCell((i) => {
      if (open < 0 && g.feature[i] === FEAT_NONE && g.surface[i] === SURF_GRASS && g.road[i] === 0) open = i;
    });
    const at = { x: g.centreX(g.colOf(open)), z: g.centreZ(g.rowOf(open)), heading: 0 };
    const fp = { cx: 0, cz: 0, hw: 10, hd: 10 };
    expect(siteWhy(w.landscape, [], fp, at)).toBeNull();
    g.feature[open] = FEAT_FIELD;
    expect(siteWhy(w.landscape, [], fp, at)).toBe("field");
  });

  it("with no room by the city, nothing is paid or put up", () => {
    const { w, life, p } = game();
    const town = w.landscape.towns[0];
    growTo(w, life, town.id, GRAND_LEVEL);
    p.coins = 1000;
    specialise(w, town, GRAND_LEVEL, "market");
    const props = w.props.size;
    expect(startGrand(w, p, town, GRAND_LEVEL, "exhibition", () => null, () => -1)).toBe("no-room");
    expect(p.coins).toBe(1000);
    expect(w.economy.grandPlans.size).toBe(0);
    expect(w.props.size).toBe(props);
  });
});

describe("building it, stage by stage, by train", () => {
  it("a stage's goods go into it at the city's station (unpaid, not toward growth), and it moves on: its model swapped", () => {
    const { w, life, p, said } = game();
    const town = w.landscape.towns[0];
    growTo(w, life, town.id, GRAND_LEVEL);
    p.coins = 1000;
    build(w, p, town, "exhibition");
    const plan = plansOf(w, "exhibition")[0]!;
    const before = receivedBy(w, town.id);
    // Half the first stage's stone: it's had that, the city none of it.
    const left = deliverByTrain(w, w.stations.get(town.id)!, "stone", 10);
    expect(left).toBe(0);
    expect(plan.got.stone).toBe(10);
    expect(receivedBy(w, town.id).stone).toBe(before.stone);
    expect(stageLacks("exhibition", plan, "stone")).toBe(10);
    life.update();
    expect(said.grand).toBeGreaterThan(0);
    expect(advanceGrands(w, swap(w))).toEqual([]);
    // The rest of the stage: it moves on to the iron hall, and its site shows the foundations.
    const ev = bringStage(w, life, town, "exhibition");
    expect(ev).toEqual([{ kind: "stage", id: "exhibition", townId: town.id, stage: 1 }]);
    expect(plan.stage).toBe(1);
    expect(plan.got).toEqual({});
    expect(w.props.get(plan.prop)!.asset).toBe("grand-exhibition-1");
  });

  it("takes only what its stage under way lacks: more of a filled good goes to the city as ever", () => {
    const { w, life, p } = game();
    const town = w.landscape.towns[0];
    growTo(w, life, town.id, GRAND_LEVEL);
    p.coins = 1000;
    build(w, p, town, "exhibition");
    const plan = plansOf(w, "exhibition")[0]!;
    const stone = receivedBy(w, town.id).stone ?? 0;
    deliverByTrain(w, w.stations.get(town.id)!, "stone", 24);
    expect(plan.got.stone).toBe(20);
    expect(receivedBy(w, town.id).stone).toBe(stone + 4);
  });

  // Towns buy what they need (spec 2026-11-27-towns-buy-what-they-need.md): bricks only for a grand project under way.
  it("a city takes bricks only while its project's stage lacks them; past that, and in a city with none, they stay on the train", () => {
    const { w, life, p } = game();
    const town = w.landscape.towns[0];
    growTo(w, life, town.id, GRAND_LEVEL);
    // No project under way: the city doesn't need bricks and takes none (what a town receives is what it's paid for).
    expect(w.economy.accepts!(w.economy.depotAtPiece(w.stations.get(town.id)!)!, "bricks")).toBe(false);
    expect(deliverByTrain(w, w.stations.get(town.id)!, "bricks", 6)).toBe(6);
    expect(receivedBy(w, town.id).bricks ?? 0).toBe(0);
    p.coins = 1000;
    build(w, p, town, "exhibition");
    bringStage(w, life, town, "exhibition");
    const plan = plansOf(w, "exhibition")[0]!;
    expect(plan.stage).toBe(1);
    // The iron hall lacks 10 bricks: of 12 brought, it takes 10 and the train keeps 2.
    expect(deliverByTrain(w, w.stations.get(town.id)!, "bricks", 12)).toBe(2);
    expect(plan.got.bricks).toBe(10);
    expect(stageLacks("exhibition", plan, "bricks")).toBe(0);
    expect(receivedBy(w, town.id).bricks ?? 0).toBe(0);
  });

  it("four stages by train: earned, an achievement in the Journal, its site the finished hall", () => {
    const { w, life, p } = game();
    const town = w.landscape.towns[0];
    growTo(w, life, town.id, GRAND_LEVEL);
    p.coins = 1000;
    build(w, p, town, "exhibition");
    const all = [];
    for (let i = 0; i < 4; i++) all.push(...bringStage(w, life, town, "exhibition"));
    expect(all.map((e) => e.kind)).toEqual(["stage", "stage", "stage", "earned"]);
    expect(earned(w, "exhibition")).toBe(true);
    expect(w.props.get(plansOf(w, "exhibition")[0]!.prop)!.asset).toBe("grand-exhibition-4");
    const view = achievements(w, p, standings(w)).find((a) => a.id === "exhibition")!;
    expect(view).toMatchObject({ done: 4, of: 4, earned: true, town: town.name });
    // Finished, it takes nothing more: stone goes to the city.
    expect(stageLacks("exhibition", plansOf(w, "exhibition")[0]!, "stone")).toBe(0);
    expect(grandRow(w, p, town, statusOf(w, town.id).level)[0].state).toBe("earned");
  });
});

describe("the Journal's Build it in: the player picks the city", () => {
  it("lists every City ★ that could build it, ready ones first, with what each can do; then the nearest to City ★", () => {
    const { w, life, p } = game();
    const [a, b, c] = w.landscape.towns;
    growTo(w, life, a.id, GRAND_LEVEL);
    growTo(w, life, b.id, GRAND_LEVEL);
    growTo(w, life, c.id, GRAND_LEVEL - 1);
    p.coins = 1000;
    // b builds the Cathedral first: it can't start a second until that's done.
    build(w, p, b, "cathedral");
    // (The Exhibition is a Market city's: neither is one yet.)
    const before = achievements(w, p, standings(w)).find((v) => v.id === "exhibition")!;
    expect(before.cities.slice(0, 2).map((r) => [r.ready, r.note])).toEqual([[false, "Make it a Market city first"], [false, "Make it a Market city first"]]);
    specialise(w, a, GRAND_LEVEL, "market");
    specialise(w, b, GRAND_LEVEL, "market");
    const view = achievements(w, p, standings(w)).find((v) => v.id === "exhibition")!;
    expect(view.line).toBe("Pick a City ★ to build it in");
    // (The hamlets aren't listed: there's a City ★ to build it in.)
    expect(view.cities.map((r) => [r.name, r.ready, r.star])).toEqual([
      [a.name, true, true],
      [b.name, false, true],
      [c.name, false, false],
    ]);
    expect(view.cities[0].note).toBe("Ready: start it for 400 🪙");
    expect(view.cities[1].note).toBe("Building the Cathedral: one at a time");
    expect(view.cities[2].note).toMatch(/^\d+ of \d+ goods to grow$/);
    expect(view.cities.length).toBeLessThanOrEqual(4);
    // Started in a city, no other can build it: its line says where it is.
    const started = achievements(w, p, standings(w)).find((v) => v.id === "cathedral")!;
    expect(started.cities).toEqual([]);
    expect(started.line).toMatch(new RegExp(`^Stage 1 of 4 in ${b.name}: `));
    expect(started.builtIn.map((x) => x.name)).toEqual([b.name]);
  });

  it("short of coins, says how many; with no City ★, lists the towns nearest to one", () => {
    const { w, life, p } = game();
    const [a] = w.landscape.towns;
    expect(achievements(w, p, standings(w))[0].cities.every((r) => !r.star)).toBe(true);
    expect(achievements(w, p, standings(w))[0].line).toBe("Grow a town into a City ★ to build it");
    growTo(w, life, a.id, GRAND_LEVEL);
    specialise(w, a, GRAND_LEVEL, "market");
    p.coins = 120;
    expect(achievements(w, p, standings(w))[0].cities[0]).toMatchObject({ name: a.name, ready: false, note: "Needs 400 🪙 (you have 120)" });
  });
});

describe("the Great Exhibition's reward: every town grows a step", () => {
  it("a town below a city is given all it lacks for its next level; a city a quarter of its next star's wants", () => {
    expect(exhibitionGift(1, { planks: 8 }, { planks: 3 })).toEqual({ planks: 5 });
    expect(exhibitionGift(4, { planks: 33, iron: 10 }, { planks: 30, iron: 0 })).toEqual({ planks: 3, iron: 3 });
  });

  it("given as it opens, every town below a city grows a level on the next update, and it's saved", () => {
    const { w, life, said } = game();
    const [city, ...rest] = w.landscape.towns;
    growTo(w, life, city.id, GRAND_LEVEL);
    const before = new Map(w.landscape.towns.map((t) => [t.id, statusOf(w, t.id).level]));
    const cityFill = statusOf(w, city.id).fill;
    giveExhibition(w, w.landscape, (id) => statusOf(w, id));
    life.rewardsChanged();
    said.grew.length = 0;
    life.update();
    for (const t of rest) expect(statusOf(w, t.id).level, t.name).toBe(before.get(t.id)! + 1);
    expect(new Set(said.grew)).toEqual(new Set(rest.map((t) => t.id)));
    expect(statusOf(w, city.id).level).toBe(GRAND_LEVEL);
    expect(statusOf(w, city.id).fill).toBeGreaterThan(cityFill + 0.2);
    // Saved with the world, and held after loading.
    const back = reload(w);
    for (const t of w.landscape.towns) expect(growthOf(back, t.id), t.name).toEqual(growthOf(w, t.id));
  });
});

describe("rewards that cut what towns need (the Cathedral's tenth)", () => {
  it("adds to the smiles' cut, rounded up, never below one; none until earned", () => {
    expect(wantsWith(4, 0, 0.1)).toEqual(Object.fromEntries(Object.entries(townLevel(4).wants).map(([k, n]) => [k, Math.ceil(n! * 0.9 - 1e-9)])));
    expect(wantsWith(0, 2, 0.1).planks).toBe(Math.ceil(4 * 0.8 - 1e-9));
    const { w } = game();
    expect(growthCut(w)).toBe(0);
    expect(townStatus({ planks: 3 }, 0, 0.25).level).toBe(1);
  });
});

describe("saves", () => {
  it("keep a project under way: its city, stages done, goods so far and site", () => {
    const { w, life, p } = game();
    const town = w.landscape.towns[0];
    growTo(w, life, town.id, GRAND_LEVEL);
    p.coins = 1000;
    build(w, p, town, "exhibition");
    bringStage(w, life, town, "exhibition");
    deliverByTrain(w, w.stations.get(town.id)!, "iron", 5);
    const plan = plansOf(w, "exhibition")[0]!;
    const back = reload(w);
    expect(plansOf(back, "exhibition")[0]).toEqual(plan);
    expect(back.props.get(plan.prop)!.asset).toBe("grand-exhibition-1");
  });
});

describe("the early game is as it was", () => {
  it("with no project, a town's status is what it was before projects (no gift, no cut)", () => {
    const { w, life } = game();
    for (const t of w.landscape.towns) growTo(w, life, t.id, 2);
    for (const t of w.landscape.towns) expect(statusOf(w, t.id)).toEqual(townStatus(growthOf(w, t.id), 0));
    expect(w.economy.grandGift.size).toBe(0);
    expect(achievements(w, Progress.fresh(), standings(w)).every((a) => !a.earned && a.done === 0)).toBe(true);
  });

  it("no project can start below City ★: the earliest is after the bands' 180-minute window", () => {
    const { w, life, p } = game();
    p.coins = 10_000;
    const town = w.landscape.towns[0];
    for (let level = 0; level < GRAND_LEVEL; level++) {
      growTo(w, life, town.id, level);
      for (const g of GRANDS) expect(startGrand(w, p, town, statusOf(w, town.id).level, g.id, () => ({ x: 0, z: 0, heading: 0, y: 0 }), () => 0), `${g.id} at ${level}`).toBe("not-now");
    }
  });
});

/**
 * A second of project `id`, started in `town`, as a map from before "one per map" holds it (from 2026-11-28 to
 * 2026-12-24 each City ★ could build its own): written as `startGrand` wrote it then, its coins paid.
 */
function secondOf(w: World, p: Progress, town: Town, id: GrandId) {
  expect(build(w, p, town, id), id).toBe("not-now");
  const g = grandOf(id)!;
  p.coins -= grandCoins(w, g);
  const pose = siteSpot(w, town, siteOf(id), footprintOf)!;
  const prop = w.props.add(`${g.asset}-0`, pose, undefined, { scale: g.scale }).id;
  const big = w.economy.grandPlans.size >= FIRST_GRANDS;
  w.economy.grandPlans.set(planKey(id, town.id), { id, townId: town.id, stage: 0, got: {}, prop, ...(big ? { big } : {}) });
  w.economy.acceptsChanged();
}

/** Finish project `id` in `town`: Build by the player's path (`local`: a second, from an older map), then every stage's goods by train. */
function finish(w: World, life: TownLife, p: Progress, town: Town, id: GrandId, local = false) {
  p.coins = Math.max(p.coins, grandCoins(w, grandOf(id)!) + 100);
  if (local) secondOf(w, p, town, id);
  else {
    // (An older map's city built any of them: what it's known for is taken off, for `build` to pick this one's.)
    if (grandOf(id)!.city) w.economy.specialties.delete(town.id);
    expect(build(w, p, town, id), id).toBe("started");
  }
  const all = [];
  // (A train a stage, or a few for a late one's goods.)
  for (let i = 0; i < 4 * grandOf(id)!.stages.length && all.at(-1)?.kind !== "earned"; i++) all.push(...bringStage(w, life, town, id));
  expect(all.at(-1), id).toMatchObject({ kind: "earned", id, townId: town.id, local });
  return all;
}

describe("an older map, with a project in more than one city (spec 2026-11-28-late-game-coin-sinks.md, A)", { timeout: 60_000 }, () => {
  /** Two cities: the first finishes four projects, the second its own Exhibition (the map's fifth). */
  function fiveDone() {
    const g = game();
    const [a, b, c] = g.w.landscape.towns;
    growTo(g.w, g.life, a.id, GRAND_LEVEL);
    growTo(g.w, g.life, b.id, GRAND_LEVEL);
    for (const id of ["exhibition", "cathedral", "royal-train", "ferris-wheel"] as const) finish(g.w, g.life, g.p, a, id);
    finish(g.w, g.life, g.p, b, "exhibition", true);
    return { ...g, a, b, c };
  }

  it("the first five cost their own coins; from the sixth 4 000, 6 000, 9 000, 13 500, then 20 000, and half again the goods", () => {
    const { w, life, p, a, b } = fiveDone();
    expect(w.economy.grandPlans.size).toBe(FIRST_GRANDS);
    const cathedral = grandOf("cathedral")!;
    expect(grandCoins(w, cathedral)).toBe(LATE_COINS[0]);
    expect(LATE_COINS).toEqual([4000, 6000, 9000, 13500, 20000]);
    // A project the map hasn't had says so, and short of it, it waits.
    p.coins = 3999;
    expect(grandRow(w, p, b, statusOf(w, b.id).level).find((t) => t.id === "central")!.note).toBe("Needs 4000 🪙");
    p.coins = 4000;
    secondOf(w, p, b, "cathedral");
    expect(p.coins).toBe(0);
    const plan = planIn(w, "cathedral", b.id)!;
    expect(plan.big).toBe(true);
    // (The nave: 30 stone, half again.)
    expect(stageLacks("cathedral", plan, "stone")).toBe(Math.ceil(30 * LATE_GOODS));
    const tile = grandRow(w, p, b, statusOf(w, b.id).level).find((t) => t.id === "cathedral")!;
    expect(tile.stage!.goods).toEqual({ stone: 45 });
    expect(grandCoins(w, grandOf("royal-train")!)).toBe(6000);
    void life;
    void a;
  });

  it("a second one's reward is its city's own: the Cathedral's tenth there again and its pilgrims, the Exhibition its city alone", () => {
    const { w, life, p, a, b, c } = fiveDone();
    // (The second Exhibition gave b alone: no other town's gift grew.)
    p.coins = 100_000;
    finish(w, life, p, b, "cathedral", true);
    expect(rewardOf(w, grandOf("cathedral")!, b.id).reward).toBe(grandOf("cathedral")!.local);
    expect(rewardOf(w, grandOf("cathedral")!, a.id).reward).toBe(grandOf("cathedral")!.reward);
    expect(growthCut(w, a.id)).toBe(CATHEDRAL_CUT);
    expect(growthCut(w, c.id)).toBe(CATHEDRAL_CUT);
    expect(growthCut(w, b.id)).toBe(2 * CATHEDRAL_CUT);
    expect(grandRiders(w, b.id)).toBe(PILGRIMS - 1);
    expect(grandRiders(w, a.id)).toBe(PILGRIMS - 1);
    expect(grandRiders(w, c.id)).toBe(0);
    expect(grandsDoneIn(w, b.id)).toEqual(["exhibition", "cathedral"]);
    expect(citiesWithGrandDone(w)).toBe(2);
    expect(earnedCount(w)).toBe(4);
  });

  it("a second Exhibition grows its own city only", () => {
    const { w, life, p } = game();
    const [a, b, c] = w.landscape.towns;
    growTo(w, life, a.id, GRAND_LEVEL);
    growTo(w, life, b.id, GRAND_LEVEL);
    growTo(w, life, c.id, 1);
    finish(w, life, p, a, "exhibition");
    giveExhibition(w, w.landscape, (id) => statusOf(w, id));
    const gifts = new Map([...w.economy.grandGift].map(([k, v]) => [k, total(v)]));
    finish(w, life, p, b, "exhibition", true);
    giveExhibition(w, w.landscape, (id) => statusOf(w, id), b.id);
    expect(total(w.economy.grandGift.get(c.id) ?? {})).toBe(gifts.get(c.id) ?? 0);
    expect(total(w.economy.grandGift.get(b.id) ?? {})).toBeGreaterThan(gifts.get(b.id) ?? 0);
  });

  it("the Achievements tab lists every city it was built in, and no more to build it in", () => {
    const { w, p, a, b } = fiveDone();
    const view = achievements(w, p, standings(w)).find((v) => v.id === "exhibition")!;
    expect(view.builtIn.map((x) => [x.name, x.earned])).toEqual([
      [a.name, true],
      [b.name, true],
    ]);
    expect(view.line).toBe(`Earned in ${a.name} · Earned in ${b.name}`);
    expect(view.cities).toEqual([]);
    w.economy.grandPlans.set(planKey("central", a.id), { id: "central", townId: a.id, stage: 0, got: {}, prop: -1 });
    expect(grandRow(w, p, b, statusOf(w, b.id).level).find((t) => t.id === "central")!.state).toBe("elsewhere");
  });

  it("a save keeps every city's plans in the order started, the late ones still taking more goods", () => {
    const { w, p, b } = fiveDone();
    p.coins = 4000;
    secondOf(w, p, b, "cathedral");
    const back = reload(w);
    expect([...back.economy.grandPlans.keys()]).toEqual([...w.economy.grandPlans.keys()]);
    expect(planIn(back, "cathedral", b.id)!.big).toBe(true);
    expect(planIn(back, "exhibition", b.id)!.big).toBeUndefined();
    expect(JSON.stringify(serializeWorld(back))).toBe(JSON.stringify(serializeWorld(w)));
  });
});

describe("the Cathedral", () => {
  it("built in four stages by train (glass from a glassworks among them), then every town needs a tenth fewer goods to grow", () => {
    const { w, life, p } = game();
    const [city, other] = w.landscape.towns;
    growTo(w, life, city.id, GRAND_LEVEL);
    growTo(w, life, other.id, 1);
    const before = statusOf(w, other.id).wants.planks!;
    finish(w, life, p, city, "cathedral");
    expect(w.props.get(plansOf(w, "cathedral")[0]!.prop)!.asset).toBe("grand-cathedral-4");
    expect(growthCut(w)).toBeCloseTo(0.1);
    life.rewardsChanged();
    expect(statusOf(w, other.id).wants.planks).toBe(Math.ceil(before * 0.9 - 1e-9));
  });

  it("brings pilgrims to its city (1.5× riders), none elsewhere", () => {
    const { w, life, p } = game();
    const [city, other] = w.landscape.towns;
    growTo(w, life, city.id, GRAND_LEVEL);
    expect(grandRiders(w, city.id)).toBe(0);
    finish(w, life, p, city, "cathedral");
    expect(grandRiders(w, city.id)).toBeCloseTo(PILGRIMS - 1);
    expect(grandRiders(w, other.id)).toBe(0);
  });
});

describe("the glassworks", () => {
  it("makes glass of coal (its sand from its own pit: it needs no coast), and a town takes it only for its grand project", () => {
    expect(RECIPES.glassworks).toMatchObject({ takes: ["coal"], gives: ["glass"] });
    expect(STAPLES.has("glass")).toBe(false);
    expect(RECIPES.town.takes).toContain("glass");
    expect(CARRIES.van).toContain("glass");
    expect(ruleOf("piece:depot-glassworks")?.tech).toBe("glassworks");
  });
});

describe("the Royal Train", () => {
  it("finished, its engine and two saloons are a gift (never made), and its riders pay three times the fare", () => {
    const { w, life, p } = game();
    const city = w.landscape.towns[0];
    growTo(w, life, city.id, GRAND_LEVEL);
    finish(w, life, p, city, "royal-train");
    for (const [thing, n] of ROYAL_GIFT) p.add(thing, n);
    expect(isGift("look:royal")).toBe(true);
    expect(p.owned.get("look:royal")).toBe(1);
    const [a, b] = w.landscape.towns;
    const A = w.economy.depotAtPiece(w.stations.get(a.id)!)!;
    const B = w.economy.depotAtPiece(w.stations.get(b.id)!)!;
    let last = w.stations.get(a.id)!;
    for (let i = 0; i < 3; i++) last = appendPiece(w.layout, "straight-216", false, connectorRef(last, 1));
    const placed = w.sim.addTrain(["engine", "passenger"], { pieceId: last, pathIndex: 0, reversed: false, s: 200 });
    if (placed.kind !== "placed") throw new Error("no room");
    const [, coach] = w.sim.getTrain(placed.trainId)!.cars;
    const plain = fareFor(w, A, B, coach.id);
    w.sim.setLook(coach.id, "royal");
    expect(fareFor(w, A, B, coach.id)).toBe(plain * ROYAL_FARE);
    expect(SEATS.royal).toBeGreaterThan(0);
  });
});

describe("the World's Fair wheel", () => {
  it("pays its tickets each month once finished, and July is fair week in its city (3× riders)", () => {
    const { w, life, p } = game();
    const city = w.landscape.towns[0];
    growTo(w, life, city.id, GRAND_LEVEL);
    expect(wheelTickets(w, 3, 5).coins).toBe(0);
    finish(w, life, p, city, "ferris-wheel");
    // (The first look this session pays nothing: the calendar is the session's.)
    expect(wheelTickets(w, -1, 5)).toEqual({ coins: 0, paidTo: 5 });
    expect(wheelTickets(w, 5, 7)).toEqual({ coins: 2 * WHEEL_COINS, paidTo: 7 });
    expect(wheelTickets(w, 7, 7).coins).toBe(0);
    expect(grandRiders(w, city.id, FAIR_MONTH)).toBe(FAIR_RIDERS - 1);
    expect(grandRiders(w, city.id, FAIR_MONTH + 1)).toBe(0);
    expect(fairTowns(w, FAIR_MONTH)).toEqual([city.id]);
  });
});

describe("the Dinosaur museum", () => {
  it("pays each month for every sticker earned, once finished: more stickers, more coins", () => {
    const { w, life, p } = game();
    const city = w.landscape.towns[0];
    growTo(w, life, city.id, GRAND_LEVEL);
    expect(museumVisitors(w, 12, 3, 5).coins).toBe(0);
    finish(w, life, p, city, "museum");
    // (The first look this session pays nothing: the calendar is the session's.)
    expect(museumVisitors(w, 12, -1, 5)).toEqual({ coins: 0, paidTo: 5 });
    expect(museumVisitors(w, 12, 5, 7)).toEqual({ coins: 2 * 12 * MUSEUM_COINS, paidTo: 7 });
    expect(museumVisitors(w, 12, 7, 7).coins).toBe(0);
    expect(museumVisitors(w, 13, 7, 8).coins - museumVisitors(w, 12, 7, 8).coins).toBe(MUSEUM_COINS);
  });

  it("is a sticker itself, so a finished one always pays; about the wheel's tickets at 20 stickers, and no fortune with them all", () => {
    expect(STICKERS.some((s) => s.id === "grand-museum")).toBe(true);
    expect(20 * MUSEUM_COINS).toBe(WHEEL_COINS);
    expect(STICKERS.length * MUSEUM_COINS).toBeLessThan(4 * WHEEL_COINS);
  });
});

describe("Grand Central", () => {
  /** Town 0 a City ★, Grand Central started on its card as main does it (its kit into the toy box). */
  function central() {
    const g = game();
    const { w, life, p } = g;
    const town = w.landscape.towns[0];
    growTo(w, life, town.id, GRAND_LEVEL);
    p.coins = 1000;
    const kit = grandOf("central")!.kits![0];
    const r = startGrand(w, p, town, statusOf(w, town.id).level, "central", () => ({ ...town.station, y: 0 }), () => {
      p.add(`piece:${kit}`, 1);
      return -1;
    });
    expect(r).toBe("started");
    return { ...g, town };
  }

  /** Its kit from the toy box put down by the city (a little way from its station, along the line), joined on. */
  function place(w: World, town: Town): number {
    const st = w.layout.getPiece(w.stations.get(town.id)!)!.pose;
    const id = w.layout.addPiece("kit-grand-central-1", { x: st.x, z: st.z - 400, heading: st.heading });
    syncIndustries(w, true);
    return id;
  }

  it("is given into the toy box as it's started (a gift, never made), and goes on a line by its city as one of its stops", () => {
    const { w, p, town } = central();
    expect(p.owned.get("piece:kit-grand-central-1")).toBe(1);
    expect(isGift("piece:kit-grand-central-1")).toBe(true);
    const id = place(w, town);
    expect(getPieceDef("kit-grand-central-1", false).paths).toHaveLength(3);
    expect(getPieceDef("kit-grand-central-1", false).paths.every((pa) => pa.to !== null)).toBe(true);
    const d = w.economy.depotAtPiece(id)!;
    expect(d.role).toBe("town");
    expect(d.townId).toBe(town.id);
    // Only by its own city.
    expect(centralWhy(w, "kit-grand-central-1", town)).toBeNull();
    expect(centralWhy(w, "kit-grand-central-1", w.landscape.towns[1])).toContain(town.name);
    expect(centralWhy(w, "kit-grand-terminus", w.landscape.towns[1])).toBeNull();
    // Its kits per stage keep the same roads: retyped stage by stage with its joints kept.
    for (const k of GRAND_CENTRAL_KITS) expect(w.layout.canRetype(id, k), k).toBe(true);
  });

  it("a passenger train on a line into it stops there, its riders get off, and the riders stage counts them (by the player's track)", () => {
    // (The coordinator, 2026-11-30: does a train laid into Grand Central's own roads stop there, or deadlock?) Track by
    // the balance player between two towns' stations; Grand Central laid on a stub off its city's station, a buffer past
    // it; a line from the other town to it, one passenger train on it; the game's ticks, people coming each second, and
    // each rider off told to the grand project as main.ts tells it (`countRider` in its fare hook).
    const { w, life, p, town } = central();
    const plan = plansOf(w, "central")[0]!;
    plan.stage = 2; // (the riders stage: its goods stages are the tests above)
    const other = w.landscape.towns.find((t) => t.id !== town.id)!;
    const stA = w.stations.get(town.id)!;
    const stB = w.stations.get(other.id)!;
    const editor = new Editor(w.layout, w.sim, () => {}, () => false);
    let ok = false;
    for (const [ka, kb] of [[0, 0], [0, 1], [1, 0], [1, 1]]) if (!ok) ok = play(w.layout, editor, connectorRef(stB, kb), connectorRef(stA, ka), { blocked: rulesFor(w), maxPieces: 120, fiddle: 3 }).ok;
    expect(ok).toBe(true);
    const free = [0, 1].map((k) => connectorRef(stA, k)).find((ref) => w.layout.joinedConnector(ref) === -1)!;
    const stub = appendPiece(w.layout, "straight-216", false, free, 0);
    const gc = appendPiece(w.layout, "kit-grand-central-1", false, connectorRef(stub, 1), 0);
    appendPiece(w.layout, "buffer", false, connectorRef(gc, 1), 0);
    syncIndustries(w, true);
    const dB = w.economy.depotAtPiece(stB)!;
    const dG = w.economy.depotAtPiece(gc)!;
    expect(dG).toMatchObject({ role: "town", townId: town.id });
    p.learned.add("passengers");
    let off = 0;
    attachPassengers(w, () => p, (_fare, from, to) => {
      if (to.id === dG.id) off++;
      countRider(w, from.townId, to.townId);
    });
    const line = createLine(w.economy, [{ depotId: dB.id, action: "auto" }, { depotId: dG.id, action: "auto" }]);
    const placed = w.sim.addTrain(["engine", "passenger", "passenger"], { pieceId: stB, pathIndex: 0, reversed: false, s: 60 });
    expect(placed.kind).toBe("placed");
    if (placed.kind !== "placed") return;
    const engine = w.sim.getTrain(placed.trainId)!.cars[0].id;
    joinLine(w.economy, engine, line.id);
    w.sim.setLever(engine, 1);
    const want = stageWants(grandOf("central")!.stages[2], plan).riders;
    expect(want).toBeGreaterThan(0);
    const clock = new Map<number, number>();
    let atGc = 0;
    let still = 0;
    let longest = 0;
    for (let s = 0; s < 30 * 60 && (plan.riders ?? 0) < want; s++) {
      for (let t = 0; t < SIM_HZ; t++) {
        w.sim.tick();
        w.economy.tick();
      }
      life.update();
      peopleArrive(w, p, 1, clock);
      const tr = w.sim.getTrain(placed.trainId)!;
      if (tr.bogies.some((b) => b.pieceId === gc)) atGc++;
      still = Math.abs(tr.speed) < 1 ? still + 1 : 0;
      longest = Math.max(longest, still);
    }
    // It ran into Grand Central and stood there to let riders off, never stuck; the riders stage has all it wants.
    expect(atGc).toBeGreaterThan(0);
    expect(off).toBeGreaterThan(0);
    expect(longest).toBeLessThan(60);
    expect(plan.riders ?? 0).toBeGreaterThanOrEqual(want);
  }, 120_000);

  it("its card says what to do next: place it from the tray, then put it on a line (a user couldn't find it, 2026-11-30)", () => {
    const { w, p, town } = central();
    const next = () => grandRow(w, p, town, statusOf(w, town.id).level).find((t) => t.id === "central")!.next;
    // Given, not placed: where it is in the tray (its words: Industries tab, Stations), and by whose line.
    expect(next()).toBe(`Place Grand Central by ${town.name}'s line: it's in the tray, Industries tab, Stations`);
    expect(next()).not.toMatch(/toy box/);
    // Placed, on no line: put it on one.
    const id = place(w, town);
    expect(next()).toMatch(/^Put Grand Central on a line/);
    // On a line: nothing more than the card's usual note (goods by train).
    const d = w.economy.depotAtPiece(id)!;
    w.economy.lines.set(1, { id: 1, name: "Red line", colour: 0, stops: [{ depotId: d.id, action: "auto" }] } as never);
    expect(next()).toBeUndefined();
  });

  it("goods by train for its first two stages, then riders carried through its city; its kit moved on stage by stage", () => {
    const { w, life, p, town } = central();
    const id = place(w, town);
    const kitOfStage = () => grandOf("central")!.kits![plansOf(w, "central")[0]!.stage];
    bringStage(w, life, town, "central");
    moveCentralKit(w, p, kitOfStage());
    expect(w.layout.getPiece(id)!.type).toBe("kit-grand-central-2");
    expect(p.owned.get("piece:kit-grand-central-1")).toBe(0);
    expect(p.owned.get("piece:kit-grand-central-2")).toBe(1);
    bringStage(w, life, town, "central");
    moveCentralKit(w, p, kitOfStage());
    expect(w.layout.getPiece(id)!.type).toBe("kit-grand-central-3");
    const plan = plansOf(w, "central")[0]!;
    expect(plan.stage).toBe(2);
    // Goods take it no further: riders do, getting on or off in its city.
    expect(advanceGrands(w, swap(w))).toEqual([]);
    const other = w.landscape.towns[2].id;
    expect(countRider(w, other, w.landscape.towns[3].id)).toBe(false);
    for (let i = 0; i < 59; i++) expect(countRider(w, i % 2 ? town.id : other, i % 2 ? other : town.id)).toBe(true);
    expect(advanceGrands(w, swap(w))).toEqual([]);
    countRider(w, other, town.id);
    expect(advanceGrands(w, swap(w))).toMatchObject([{ kind: "earned", id: "central", local: false }]);
    expect(earned(w, "central")).toBe(true);
  });

  it("not yet on the map, its stages move the kit in the toy box along", () => {
    const { w, life, p, town } = central();
    bringStage(w, life, town, "central");
    moveCentralKit(w, p, grandOf("central")!.kits![1]);
    expect(p.owned.get("piece:kit-grand-central-1")).toBe(0);
    expect(p.owned.get("piece:kit-grand-central-2")).toBe(1);
  });

  it("finished, riders on a line through it pay a quarter more; off its lines, as ever", () => {
    const { w, life, p, town } = central();
    const id = place(w, town);
    const C = w.economy.depotAtPiece(id)!;
    const [, b, c] = w.landscape.towns;
    const A = w.economy.depotAtPiece(w.stations.get(b.id)!)!;
    const B = w.economy.depotAtPiece(w.stations.get(c.id)!)!;
    let last = w.stations.get(b.id)!;
    for (let i = 0; i < 3; i++) last = appendPiece(w.layout, "straight-216", false, connectorRef(last, 1));
    const placed = w.sim.addTrain(["engine", "passenger"], { pieceId: last, pathIndex: 0, reversed: false, s: 200 });
    if (placed.kind !== "placed") throw new Error("no room");
    const [engine, coach] = w.sim.getTrain(placed.trainId)!.cars;
    const plain = fareFor(w, A, B, coach.id);
    for (let i = 0; i < 2; i++) bringStage(w, life, town, "central");
    for (let i = 0; i < 60; i++) countRider(w, town.id, b.id);
    advanceGrands(w, swap(w));
    moveCentralKit(w, p, "kit-grand-central-3");
    expect(earned(w, "central")).toBe(true);
    expect(fareFor(w, A, B, coach.id)).toBe(plain);
    startLine(w.economy, engine.id, [
      { depotId: A.id, action: "both" },
      { depotId: C.id, action: "both" },
      { depotId: B.id, action: "both" },
    ]);
    expect(fareFor(w, A, B, coach.id)).toBe(Math.round(plain * HUB_FARE));
    expect(hubFare(w, C, B, undefined)).toBe(HUB_FARE);
  });

  it("keeps its riders counted in a save", () => {
    const { w, life, town } = central();
    for (let i = 0; i < 2; i++) bringStage(w, life, town, "central");
    for (let i = 0; i < 7; i++) countRider(w, town.id, w.landscape.towns[1].id);
    const back = reload(w);
    expect(plansOf(back, "central")[0]).toMatchObject({ stage: 2, riders: 7, prop: -1 });
  });
});

describe("a riders stage's words", () => {
  // The player asked what Grand Central's "Every line meets" meant (2026-11-26): it counts riders by train getting on or
  // off at the city's station (`countRider`). The stage and its row say so, and the row shows how many so far.
  it("says what counts, and how many so far", () => {
    const stage = grandOf("central")!.stages.find((s) => s.riders);
    expect(stage?.name).toBe("Riders to or from the city");
    expect(ridersWords(60)).toBe("60 riders to or from the city by train");
    expect(ridersWords(60, 12)).toBe("Riders to or from the city by train: 12 / 60");
    expect(ridersWords(60, 75)).toBe("Riders to or from the city by train: 60 / 60");
  });
});
