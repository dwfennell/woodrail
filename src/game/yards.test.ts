import { describe, expect, it } from "vitest";
import { CARGO } from "../economy";
import { SURF_RIVER } from "../landscape";
import { Fleet, MAX_BARGES, MAX_BOATS } from "./boats";
import { berthOf, cancel, order, progressOf, sailOffWay, stillNeeds, tickYards, whyNotOrder, whyWaits, YARD_COSTS } from "./yards";
import { coastWorld } from "./harbours-testing";
import { isWater, shoreDistance, SURF_SEA } from "../landscape";
import { siteWhy } from "./industries";
import { buildStarterWorld, syncIndustries, type World } from "./world";

/** A boatyard on the −z bank of a straight run of river on the starter map, its depot. */
function boatyardOn(w: World) {
  const g = w.landscape.grid;
  for (let i = 0; i < g.cellCount; i++) {
    if (g.surface[i] !== SURF_RIVER) continue;
    const c = g.colOf(i);
    const r = g.rowOf(i);
    const at = (dc: number, dr: number) => g.surface[g.index(c + dc, r + dr)] ?? -1;
    let run = true;
    for (let k = -4; k <= 4; k++) if (at(k, 0) !== SURF_RIVER || at(k, -2) === SURF_RIVER || at(k, 2) === SURF_RIVER) run = false;
    if (!run) continue;
    const pose = { x: g.centreX(c) - 120, z: g.centreZ(r) - 100, heading: 0 };
    if (siteWhy(w.landscape, "kit-boatyard", pose) !== null) continue;
    const id = w.layout.addPiece("kit-boatyard", pose);
    syncIndustries(w, true);
    return w.economy.depotAtPiece(id)!;
  }
  throw new Error("no river run");
}

/** Goods brought by train to a yard (as a train's crane would leave them on its piles). */
function bring(d: { piles: Int32Array | number[] }, goods: Record<string, number>): void {
  for (const [k, n] of Object.entries(goods)) d.piles[CARGO[k as keyof typeof CARGO].index] += n;
}

describe("yards", () => {
  it("a boatyard stands on a bank, its ways to the water; a shipyard on the shore of the sea", () => {
    const w = buildStarterWorld();
    expect(boatyardOn(w).role).toBe("boatyard");
    expect(siteWhy(w.landscape, "kit-boatyard", { x: 0, z: -2000, heading: 0 })).toMatch(/bank/);
    expect(siteWhy(w.landscape, "kit-shipyard", { x: 0, z: -2000, heading: 0 })).toMatch(/sea/);
  });

  it("build a tug and barge from planks trains bring (no iron: barges open long before a foundry): half built, then launched as a boat at the yard", () => {
    const w = buildStarterWorld();
    const yard = boatyardOn(w);
    const fleet = new Fleet(() => w);
    expect(whyNotOrder(w, yard, "barge")).toMatch(/needs a tug/);
    expect(order(w, yard, "tug")).toBe(true);
    expect(whyNotOrder(w, yard, "tug")).toMatch(/building already/);
    // Half the goods: half built, nothing launched.
    expect(YARD_COSTS.tug).toEqual({ planks: 24 });
    bring(yard, { planks: 12 });
    expect(tickYards(w, fleet)).toEqual([]);
    const o = w.economy.yardOrders.get(yard.id)!;
    expect(progressOf(o)).toBeCloseTo(0.5, 5);
    expect(stillNeeds(o)).toEqual({ planks: 12 });
    expect(yard.piles[CARGO.planks.index]).toBe(0);
    // The rest: launched, a boat of one barge waiting at the yard.
    bring(yard, { planks: 14 });
    const [e] = tickYards(w, fleet);
    expect(e).toMatchObject({ kind: "launched", depotId: yard.id, build: "tug" });
    const boat = w.economy.boats.get(e.boatId!)!;
    expect([boat.barges, boat.home, boat.stops.map((s) => s.depotId)]).toEqual([1, yard.id, [yard.id]]);
    // (What wasn't needed stays on the yard's piles.)
    expect(yard.piles[CARGO.planks.index]).toBe(2);
    expect(w.economy.yardOrders.has(yard.id)).toBe(false);
    // A barge for it, from 8 planks.
    expect(order(w, yard, "barge")).toBe(true);
    bring(yard, { planks: YARD_COSTS.barge.planks! });
    tickYards(w, fleet);
    expect(boat.barges).toBe(2);
  });

  it("a barge finished after its tug was scrapped waits on the slip: nothing said launched, its planks not lost", () => {
    const w = buildStarterWorld();
    const yard = boatyardOn(w);
    const fleet = new Fleet(() => w);
    order(w, yard, "tug");
    bring(yard, { planks: YARD_COSTS.tug.planks! });
    const [first] = tickYards(w, fleet);
    expect(order(w, yard, "barge")).toBe(true);
    fleet.scrap(first.boatId!);
    bring(yard, { planks: YARD_COSTS.barge.planks! });
    expect(tickYards(w, fleet)).toEqual([]);
    expect(w.economy.yardOrders.has(yard.id)).toBe(true);
    // (And its card says what it waits for, not "Launching!".)
    expect(whyWaits(w, yard.id, w.economy.yardOrders.get(yard.id)!)).toMatch(/waits for a tug/);
    // (A tug again, by hand here as another yard would launch one: the barge joins it at the next second.)
    const tug = fleet.launch(yard.id)!;
    expect(tickYards(w, fleet)).toMatchObject([{ kind: "launched", build: "barge", boatId: tug.id }]);
    expect(tug.barges).toBe(2);
  });

  it("a tug's last barge can't be ordered twice", () => {
    const w = buildStarterWorld();
    const yard = boatyardOn(w);
    const tug = new Fleet(() => w).launch(yard.id)!;
    tug.barges = MAX_BARGES - 1;
    expect(whyNotOrder(w, yard, "barge")).toBeNull();
    w.economy.yardOrders.set(yard.id + 1000, { build: "barge", got: {} });
    expect(whyNotOrder(w, yard, "barge")).toMatch(/needs a tug/);
  });

  it("the most boats counts tugs being built: the twelfth can't be ordered twice", () => {
    const w = buildStarterWorld();
    const yard = boatyardOn(w);
    const fleet = new Fleet(() => w);
    for (let i = 0; i < MAX_BOATS - 1; i++) expect(fleet.launch(yard.id)).not.toBeNull();
    expect(whyNotOrder(w, yard, "tug")).toBeNull();
    // (Another yard's order for the twelfth, under way.)
    w.economy.yardOrders.set(yard.id + 1000, { build: "tug", got: {} });
    expect(whyNotOrder(w, yard, "tug")).toMatch(/boats is the most/);
  });

  it("a yard builds only its own kind: a ship ordered at a boatyard (an old save's) is dropped, not launched", () => {
    const w = buildStarterWorld();
    const yard = boatyardOn(w);
    // (A boatyard doesn't build ships.)
    expect(order(w, yard, "ship")).toBe(false);
    w.economy.yardOrders.set(yard.id, { build: "ship", got: { ...YARD_COSTS.ship } });
    // (The yard's depot is a boatyard, so a ship order there is dropped: only a shipyard keeps it.)
    tickYards(w, new Fleet(() => w));
    expect(w.economy.shipsBuilt).toBe(0);
  });

  it("an order stopped is gone, and its goods with it", () => {
    const w = buildStarterWorld();
    const yard = boatyardOn(w);
    order(w, yard, "tug");
    bring(yard, { planks: 5 });
    tickYards(w, new Fleet(() => w));
    cancel(w, yard.id);
    expect(w.economy.yardOrders.size).toBe(0);
    expect(yard.piles[CARGO.planks.index]).toBe(0);
  });

  it("orders and what's been built are saved", async () => {
    const { deserializeWorld, serializeWorld } = await import("../persist/save");
    const w = buildStarterWorld();
    const yard = boatyardOn(w);
    order(w, yard, "tug");
    bring(yard, { planks: 6 });
    tickYards(w, new Fleet(() => w));
    w.economy.shipsBuilt = 2;
    w.economy.ferriesBuilt = 1;
    const back = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))));
    expect(back.ok).toBe(true);
    const w2 = back.ok ? back.value : w;
    expect([...w2.economy.yardOrders.values()]).toEqual([{ build: "tug", got: { planks: 6 } }]);
    expect([w2.economy.shipsBuilt, w2.economy.ferriesBuilt]).toEqual([2, 1]);
  });

  it("a cargo ship launched at a shipyard sails off over the sea and away (not popping out at the ways)", () => {
    const w = coastWorld();
    const g = w.landscape.grid;
    let yard: ReturnType<World["economy"]["depotAtPiece"]>;
    for (let i = 0; i < g.cellCount && !yard; i++) {
      if (g.surface[i] === SURF_SEA || isWater(g.surface[i])) continue;
      for (const heading of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
        const pose = { x: g.centreX(g.colOf(i)), z: g.centreZ(g.rowOf(i)), heading };
        if (siteWhy(w.landscape, "kit-shipyard", pose) !== null) continue;
        const id = w.layout.addPiece("kit-shipyard", pose);
        syncIndustries(w, true);
        yard = w.economy.depotAtPiece(id);
        break;
      }
    }
    expect(yard?.role).toBe("shipyard");
    const at = berthOf(w, yard!.id)!;
    const way = sailOffWay(w, yard!.id)!;
    // From where the slide leaves it, over water, to open sea and past it.
    expect(way[0]).toEqual(at.out);
    for (const p of way.slice(1, -1)) {
      const i = g.cellAtWorld(p.x, p.z);
      if (i !== -1) expect(isWater(g.surface[i])).toBe(true);
    }
    const end = way[way.length - 1];
    const i = g.cellAtWorld(end.x, end.z);
    expect(i === -1 || shoreDistance(w.landscape.coast ?? null, g.colOf(i), g.rowOf(i)) <= -3).toBe(true);
    const length = way.slice(1).reduce((n, p, k) => n + Math.hypot(p.x - way[k].x, p.z - way[k].z), 0);
    expect(length).toBeGreaterThan(400);
  });
});

describe("a shipyard's builds wait for their blueprints (feature audit 2026-11-29)", () => {
  // (Only the rule: a shipyard's depot as the card hands it over; whyNotOrder reads its role and id.)
  const shipyard = { id: 9001, role: "shipyard" } as unknown as Parameters<typeof whyNotOrder>[1];

  it("a cargo ship needs Cargo ships learned, a ferry Train ferry: said, and not ordered", () => {
    const w = buildStarterWorld();
    const learned = new Set(["harbours", "barges", "shipyards"]);
    expect(whyNotOrder(w, shipyard, "ship", learned)).toBe("Needs Cargo ships: learn it at a school first");
    expect(whyNotOrder(w, shipyard, "ferry", learned)).toBe("Needs Train ferry: learn it at a school first");
    expect(order(w, shipyard, "ship", learned)).toBe(false);
    expect(w.economy.yardOrders.has(shipyard.id)).toBe(false);
    learned.add("cargo-ships");
    expect(whyNotOrder(w, shipyard, "ship", learned)).toBeNull();
    expect(order(w, shipyard, "ship", learned)).toBe(true);
    expect(w.economy.yardOrders.get(shipyard.id)?.build).toBe("ship");
    // (Ships need tools, which only a Smithy makes: the cost the card shows.)
    expect(YARD_COSTS.ship.tools).toBeGreaterThan(0);
    expect(YARD_COSTS.ferry.tools).toBeGreaterThan(0);
  });

  it("Sandbox (no blueprints given): every build is open, as before", () => {
    const w = buildStarterWorld();
    expect(whyNotOrder(w, shipyard, "ship")).toBeNull();
    expect(whyNotOrder(w, shipyard, "ferry")).toBeNull();
  });
});
