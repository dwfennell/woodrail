import { describe, expect, it } from "vitest";
import { capAt, capOf, CARGO, RECIPES, SHED_CAP, type CargoKind } from "../economy";
import { EARLY_FLOUR_PRICE, EARLY_PLANK_PRICE, PRICES } from "./towns";
import { deserializeWorld, serializeWorld } from "../persist/save";
import { isWater, SURF_RIVER } from "../landscape";
import { siteWhy } from "./industries";
import { forgetGluts, GLUT_FLOOR, GLUT_FORGET, GLUT_MAX, glutShare, BOAT_DOCKED, BOAT_EVERY, BOAT_LOADS, BOAT_SAIL, boatPays, LIGHTHOUSE_ASSET, SHIP_LOADS, SHIP_SOON, buyPrice, depotPoint, goodsForSale, HarbourTrade, importCap, lighthouseWords, shipCalls, loadBoat, QUAY, waterWay, type HarbourEvent } from "./harbours";
import { Progress } from "./progress";
import { berthFor, SHIP_HULL } from "./berth";
import { harbourMoor, TUG_HULL } from "./boats";
import { buildStarterWorld, syncIndustries } from "./world";
import { coastWorld, harbourSite } from "./harbours-testing";
import { placeName as placeNameOf } from "./route-stops";

describe("harbours", () => {
  it("stand by water boats can reach: the way in runs over water, from out at sea to the quay", () => {
    const w = coastWorld();
    const pose = harbourSite(w);
    const way = waterWay(w.landscape, pose)!;
    expect(way.length).toBeGreaterThan(2);
    const q = depotPoint(pose, QUAY.t, QUAY.l);
    expect(way[way.length - 1]).toEqual(q);
    // Inland, nowhere near water: not a harbour.
    expect(siteWhy(w.landscape, "depot-harbour", { x: 0, z: 0, heading: 0 })).toMatch(/water/);
  });

  it("on a river, boats come up it from the edge of the land", () => {
    const w = buildStarterWorld();
    const pose = harbourSite(w, SURF_RIVER);
    const way = waterWay(w.landscape, pose)!;
    // It comes in from past the land's edge (off the grid), over river squares.
    const g = w.landscape.grid;
    expect(g.cellAtWorld(way[0].x, way[0].z)).toBe(-1);
    for (const p of way.slice(2, -2)) {
      const i = g.cellAtWorld(p.x, p.z);
      if (i !== -1) expect(isWater(g.surface[i])).toBe(true);
    }
  });

  it("a boat takes so many loads, the biggest piles first, and pays half a town's price", () => {
    const w = coastWorld();
    const id = w.layout.addPiece("depot-harbour", harbourSite(w));
    syncIndustries(w);
    const d = w.economy.depotAtPiece(id)!;
    d.piles[CARGO.planks.index] = 5;
    d.piles[CARGO.flour.index] = 2;
    d.piles[CARGO.stone.index] = 1;
    const goods = loadBoat(d);
    expect(goods).toEqual({ planks: 4, flour: 2 });
    expect(Object.values(goods).reduce((a, b) => a + (b ?? 0), 0)).toBe(BOAT_LOADS);
    expect(d.piles[CARGO.planks.index]).toBe(1);
    expect(boatPays(goods)).toBe(Math.round((4 * 4 + 2 * 6) / 2));
  });

  it("boats come by themselves: in, tied up (selling), out, and again a while later", () => {
    const w = coastWorld();
    const id = w.layout.addPiece("depot-harbour", harbourSite(w));
    syncIndustries(w);
    const d = w.economy.depotAtPiece(id)!;
    d.piles[CARGO.planks.index] = 8;
    const p = Progress.fresh();
    const trade = new HarbourTrade();
    const log: { t: number; e: HarbourEvent }[] = [];
    for (let t = 1; t <= 400; t++) for (const e of trade.update(w, p)) log.push({ t, e });
    const kinds = log.map((l) => l.e.kind);
    expect(kinds.slice(0, 4)).toEqual(["arrive", "sold", "leave", "arrive"]);
    const [arrive, sold, leave, again] = log;
    expect(sold.t - arrive.t).toBe(BOAT_SAIL);
    expect(leave.t - sold.t).toBe(BOAT_DOCKED);
    expect(again.t - leave.t).toBe(BOAT_SAIL + BOAT_EVERY);
    expect(sold.e.kind === "sold" && sold.e.goods).toEqual({ planks: 6 });
    // (Half a town's price, each plank a twelfth less as the market fills: `boatPays`' glut. 12 + 4 once.)
    expect(sold.e.kind === "sold" && sold.e.coins).toBe(boatPays({ planks: 6 }, false, {}));
    const paid = log.reduce((n, l) => n + (l.e.kind === "sold" ? l.e.coins : 0), 0);
    expect(p.coins).toBe(paid);
    expect(p.coins).toBeLessThan(12 + 4);
    expect(p.counts.get("exported")).toBe(8);
  });

  it("cargo ships, once learned: 24 loads a visit at a town's full price, and a lighthouse near brings them twice as often", () => {
    const w = coastWorld();
    const pose = harbourSite(w);
    const id = w.layout.addPiece("depot-harbour", pose);
    syncIndustries(w);
    const d = w.economy.depotAtPiece(id)!;
    d.piles[CARGO.planks.index] = 20;
    d.piles[CARGO.stone.index] = 10;
    const p = Progress.fresh();
    p.learned.add("cargo-ships");
    // Learned, but none built yet: the rowing boat still calls.
    const before = new HarbourTrade();
    for (let t = 1; t <= 60; t++) for (const e of before.update(w, p)) expect(e.kind === "arrive" && e.ship).toBeFalsy();
    d.piles[CARGO.planks.index] = 20;
    d.piles[CARGO.stone.index] = 10;
    // One built at a shipyard: it calls instead.
    w.economy.shipsBuilt = 1;
    const trade = new HarbourTrade();
    const log: { t: number; e: HarbourEvent }[] = [];
    for (let t = 1; t <= 400; t++) for (const e of trade.update(w, p)) log.push({ t, e });
    const sold = log.find((l) => l.e.kind === "sold")!.e;
    if (sold.kind !== "sold") throw new Error("no sale");
    expect(sold.ship).toBe(true);
    expect((sold.goods.planks ?? 0) + (sold.goods.stone ?? 0)).toBe(SHIP_LOADS);
    expect(SHIP_LOADS).toBe(24);
    // A town's full price: twice what a rowing boat pays for the same.
    // (Each load a little less as the market fills: between full price and a tenth of it.)
    expect(sold.coins).toBeLessThan(boatPays(sold.goods, true));
    expect(sold.coins).toBeGreaterThan(boatPays(sold.goods, true) * GLUT_FLOOR);
    expect(boatPays({ planks: 14, stone: 10 }, true)).toBe(2 * boatPays({ planks: 14, stone: 10 }));
    // (Two ships call in 400 s: the second takes the 6 left.)
    expect(w.economy.shipLoads).toBe(30);
    expect(log.find((l) => l.e.kind === "arrive")!.e).toMatchObject({ ship: true });
    // A lighthouse a few squares from the quay, once Lighthouse is learned: half the wait between ships.
    const arrivals = (lit: boolean) => {
      const w2 = coastWorld();
      const at = harbourSite(w2);
      w2.layout.addPiece("depot-harbour", at);
      syncIndustries(w2);
      const p2 = Progress.fresh();
      if (lit) {
        p2.learned.add("lighthouse");
        const q = depotPoint(at, QUAY.t, QUAY.l - 200);
        w2.props.add(LIGHTHOUSE_ASSET, { x: q.x, z: q.z, heading: 0, y: 0 });
      }
      const t2 = new HarbourTrade();
      const times: number[] = [];
      for (let t = 1; t <= 700; t++) for (const e of t2.update(w2, p2)) if (e.kind === "arrive") times.push(t);
      return times;
    };
    const dark = arrivals(false);
    const lit = arrivals(true);
    expect(dark[1] - dark[0]).toBe(BOAT_SAIL + BOAT_DOCKED + BOAT_SAIL + BOAT_EVERY);
    expect(lit[1] - lit[0]).toBe(BOAT_SAIL + BOAT_DOCKED + BOAT_SAIL + BOAT_EVERY / 2);
  });

  it("a cargo ship just launched calls soon, not a full wait away: at once if the boat's away, else after it's gone", () => {
    const w = coastWorld();
    const id = w.layout.addPiece("depot-harbour", harbourSite(w));
    syncIndustries(w);
    const d = w.economy.depotAtPiece(id)!;
    const p = Progress.fresh();
    p.learned.add("cargo-ships");
    const trade = new HarbourTrade();
    const arrivals: { t: number; ship: boolean }[] = [];
    const run = (from: number, to: number, at?: (t: number) => void) => {
      for (let t = from; t <= to; t++) {
        at?.(t);
        for (const e of trade.update(w, p)) if (e.kind === "arrive") arrivals.push({ t, ship: !!e.ship });
      }
    };
    // The rowing boat's first visit, and it's gone again: the next is a full BOAT_EVERY off.
    run(1, 40 + BOAT_SAIL + BOAT_DOCKED + BOAT_SAIL + 10);
    expect(arrivals).toEqual([{ t: 40, ship: false }]);
    expect(trade.boatAt(d.id)?.left).toBe(BOAT_EVERY - 10);
    // A ship launched now: it calls in SHIP_SOON, as a cargo ship.
    const launched = 40 + BOAT_SAIL + BOAT_DOCKED + BOAT_SAIL + 11;
    w.economy.shipsBuilt = 1;
    run(launched, launched + SHIP_SOON);
    expect(arrivals[1]).toEqual({ t: launched + SHIP_SOON - 1, ship: true });
    expect(trade.describe(d.id, false, false, true)).toMatch(/Your cargo ship takes 24 loads a visit/);
    // Another launched while that ship is tied up: the one after comes SHIP_SOON after it sails away.
    w.economy.shipsBuilt = 2;
    const t0 = arrivals[1].t;
    run(launched + SHIP_SOON + 1, t0 + BOAT_SAIL + BOAT_DOCKED + BOAT_SAIL + SHIP_SOON + 1);
    expect(arrivals[2]).toEqual({ t: t0 + BOAT_SAIL + BOAT_DOCKED + BOAT_SAIL + SHIP_SOON, ship: true });
    // Learned with none built: the card says where a cargo ship comes from.
    expect(new HarbourTrade().describe(d.id, false, false, false, false, true)).toMatch(/Build a cargo ship at a shipyard and it calls instead/);
  });

  it("a cargo ship just launched sails from its shipyard straight to the nearest harbour, and that's its first visit", () => {
    const w = coastWorld();
    const pose = harbourSite(w);
    const id = w.layout.addPiece("depot-harbour", pose);
    syncIndustries(w);
    const d = w.economy.depotAtPiece(id)!;
    d.piles[CARGO.planks.index] = 30;
    const p = Progress.fresh();
    const trade = new HarbourTrade();
    // Where a launch leaves it: open sea some way along the coast from the harbour.
    const g = w.landscape.grid;
    const q = depotPoint(pose, QUAY.t, QUAY.l);
    let from: { x: number; z: number } | null = null;
    g.forEachCell((i, c, r) => {
      if (from || !isWater(g.surface[i])) return;
      const pt = { x: g.centreX(c), z: g.centreZ(r) };
      if (Math.hypot(pt.x - q.x, pt.z - q.z) > 1200) from = pt;
    });
    expect(from).not.toBeNull();
    w.economy.shipsBuilt = 1;
    // Cargo ships not learned: no harbour takes it.
    expect(trade.welcome(w, p, from!, 3)).toBeNull();
    p.learned.add("cargo-ships");
    const e = trade.welcome(w, p, from!, 3)!;
    expect(e).toMatchObject({ kind: "arrive", depotId: d.id, ship: true, after: 3 });
    if (e.kind !== "arrive") throw new Error("no arrival");
    expect(e.way[0]).toEqual(from);
    // To its berth alongside the quay (`berthFor`), the last leg in along the quay from the berth's approach.
    const berth = berthFor(w.landscape, w.layout, pose, SHIP_HULL)!;
    expect(e.way[e.way.length - 1]).toEqual({ x: berth.x, z: berth.z });
    expect(e.way[e.way.length - 2]).toEqual(berth.approach);
    // Clear of a tug moored at the harbour (`harbourMoor`, along the quay past the approach): in from seaward.
    const tug = harbourMoor(w.landscape, w.layout, pose);
    const tc = depotPoint(pose, tug.t, tug.l);
    let near = Number.POSITIVE_INFINITY;
    for (let k = 1; k < e.way.length; k++) {
      const a = e.way[k - 1];
      const b = e.way[k];
      for (let f = 0; f <= 1; f += 0.05) near = Math.min(near, Math.hypot(a.x + (b.x - a.x) * f - tc.x, a.z + (b.z - a.z) * f - tc.z));
    }
    expect(near).toBeGreaterThan((SHIP_HULL.beam + TUG_HULL.beam) / 2);
    expect(e.seconds).toBeGreaterThanOrEqual(BOAT_SAIL);
    expect(trade.boatAt(d.id)?.phase).toBe("in");
    // It ties up when it gets there and takes its 24 loads at a town's full price.
    const log: HarbourEvent[] = [];
    for (let t = 1; t <= 3 + (e.seconds ?? 0); t++) log.push(...trade.update(w, p));
    const sold = log.find((x) => x.kind === "sold");
    expect(sold).toMatchObject({ kind: "sold", ship: true, goods: { planks: SHIP_LOADS } });
    // A second launch while it's tied up: no harbour free, so it sails off to sea (and the next comes soon).
    w.economy.shipsBuilt = 2;
    expect(trade.welcome(w, p, from!, 3)).toBeNull();
  });

  it("a loaded map's ships aren't news: its harbours' boats keep their own wait", () => {
    const w = coastWorld();
    w.layout.addPiece("depot-harbour", harbourSite(w));
    syncIndustries(w);
    w.economy.shipsBuilt = 3;
    const p = Progress.fresh();
    p.learned.add("cargo-ships");
    const trade = new HarbourTrade();
    const times: number[] = [];
    for (let t = 1; t <= 40 + BOAT_SAIL + BOAT_DOCKED + BOAT_SAIL + BOAT_EVERY; t++) for (const e of trade.update(w, p)) if (e.kind === "arrive") times.push(t);
    expect(times).toEqual([40, 40 + BOAT_SAIL + BOAT_DOCKED + BOAT_SAIL + BOAT_EVERY]);
  });

  it("dock sheds hold more of every good for the boats, and are saved", () => {
    const w = coastWorld();
    const id = w.layout.addPiece("depot-harbour", harbourSite(w));
    syncIndustries(w);
    const d = w.economy.depotAtPiece(id)!;
    expect(capAt(d)).toBe(capOf("harbour"));
    d.sheds = 2;
    expect(capAt(d)).toBe(capOf("harbour") + 2 * SHED_CAP);
    d.piles[CARGO.planks.index] = capOf("harbour") + 5;
    const back = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))));
    expect(back.ok).toBe(true);
    const e = back.ok ? back.value.economy.depotAtPiece(id)! : null;
    expect(e?.sheds).toBe(2);
    expect(e?.piles[CARGO.planks.index]).toBe(capOf("harbour") + 5);
  });

  it("a boat in at a harbour that's taken up, or moved, is gone at once (the view's told)", () => {
    for (const how of ["remove", "move"] as const) {
      const w = coastWorld();
      const pose = harbourSite(w);
      const id = w.layout.addPiece("depot-harbour", pose);
      syncIndustries(w);
      const d = w.economy.depotAtPiece(id)!;
      const p = Progress.fresh();
      const trade = new HarbourTrade();
      const log: HarbourEvent[] = [];
      // Until the boat's tied up.
      while (trade.boatAt(d.id)?.phase !== "docked") log.push(...trade.update(w, p));
      if (how === "remove") {
        w.layout.removePiece(id);
        syncIndustries(w);
      } else {
        w.layout.movePiece(id, { ...pose, x: pose.x + 40 }, 0);
      }
      const after = trade.update(w, p);
      expect(after, how).toEqual([{ kind: "gone", depotId: d.id }]);
      // Nothing more of it: no leave for a boat that's gone; a moved harbour's next boat comes later as usual.
      const more: HarbourEvent[] = [];
      for (let t = 0; t < 60; t++) more.push(...trade.update(w, p));
      expect(more.some((e) => e.kind === "leave" || e.kind === "gone")).toBe(false);
      expect(log.filter((e) => e.kind === "arrive")).toHaveLength(1);
    }
  });

  it("boats sell you goods you already make, at twice a town's price, brought by the next boat", () => {
    const w = coastWorld();
    const id = w.layout.addPiece("depot-harbour", harbourSite(w));
    syncIndustries(w);
    const d = w.economy.depotAtPiece(id)!;
    // Only what your industries make: the starter map has a sawmill and a forest yard, no mine.
    const sale = goodsForSale(w);
    expect(sale).toContain("planks");
    expect(sale).not.toContain("iron");
    expect(buyPrice("planks")).toBe(8);
    const p = Progress.fresh();
    p.coins = 100;
    const trade = new HarbourTrade();
    expect(trade.order(w.economy, d.id, "planks")).toBe(true);
    expect(trade.order(w.economy, d.id, "planks")).toBe(true);
    // A boat takes 6 loads; no more can be ordered.
    expect(trade.order(w.economy, d.id, "log")).toBe(false);
    d.piles[CARGO.stone.index] = 2;
    const log: HarbourEvent[] = [];
    for (let t = 0; t < 60 && !log.some((e) => e.kind === "bought"); t++) log.push(...trade.update(w, p));
    // It loads first (the stone), then unloads the order: 6 planks for 48 coins.
    expect(log.find((e) => e.kind === "sold")).toMatchObject({ goods: { stone: 2 } });
    expect(log.find((e) => e.kind === "bought")).toMatchObject({ goods: { planks: 6 }, coins: 48, short: null });
    expect(d.piles[CARGO.planks.index]).toBe(6);
    expect(p.coins).toBe(100 + 5 - 48);
    // A standing order: it stays, for every boat after.
    expect(trade.ordered(w.economy, d.id)).toEqual({ planks: 6 });
    // The planks are landed: the next boat leaves them for trains.
    expect(loadBoat(d, BOAT_LOADS, w.economy.landed.get(d.id))).toEqual({});
  });

  it("ordered goods come off only as the boat ties up: never while the card says it's coming in (QA 2026-11-04, 8)", () => {
    const w = coastWorld();
    const id = w.layout.addPiece("depot-harbour", harbourSite(w));
    syncIndustries(w);
    const d = w.economy.depotAtPiece(id)!;
    const p = Progress.fresh();
    p.coins = 100;
    const trade = new HarbourTrade();
    trade.order(w.economy, d.id, "planks");
    // In the game's own steps (the clock's second, here a tenth of one), the card's line read after each.
    for (let t = 0; t < 120 * 10 && d.piles[CARGO.planks.index] === 0; t++) {
      trade.update(w, p, 0.1);
      if (d.piles[CARGO.planks.index] === 0) expect(trade.describe(d.id)).not.toMatch(/tied up/);
    }
    expect(d.piles[CARGO.planks.index]).toBe(3);
    expect(trade.describe(d.id)).toMatch(/^A boat is tied up at the quay/);
  });

  it("an order is paid for as it comes off: with too few coins, the rest goes back", () => {
    const w = coastWorld();
    const id = w.layout.addPiece("depot-harbour", harbourSite(w));
    syncIndustries(w);
    const d = w.economy.depotAtPiece(id)!;
    const p = Progress.fresh();
    p.coins = 20;
    const trade = new HarbourTrade();
    trade.order(w.economy, d.id, "planks");
    let bought: HarbourEvent | undefined;
    for (let t = 0; t < 60 && !bought; t++) bought = trade.update(w, p).find((e) => e.kind === "bought");
    expect(bought).toMatchObject({ goods: { planks: 2 }, coins: 16, short: "coins" });
    expect(p.coins).toBe(4);
  });

  it("trains take landed goods away from a harbour, and don't put them back", () => {
    const w = coastWorld();
    const id = w.layout.addPiece("depot-harbour", harbourSite(w));
    syncIndustries(w);
    const d = w.economy.depotAtPiece(id)!;
    w.economy.land(d, "planks", 3);
    const r = w.sim.addTrain(["engine", "timber"], { pieceId: id, pathIndex: 0, reversed: false, s: 150 });
    if (r.kind !== "placed") throw new Error("no room for the train");
    const wagon = w.sim.getTrain(r.trainId)!.cars[1];
    expect(w.economy.needsService(d, wagon.id)).toBe(true);
    // A wagon of planks here while planks are landed: not unloaded.
    w.economy.setCargo(wagon.id, "planks", 2);
    expect(w.economy.needsService(d, wagon.id)).toBe(true); // (it can still take more on)
    w.economy.setCargo(wagon.id, "planks", w.economy.wagonCapacity);
    expect(w.economy.needsService(d, wagon.id)).toBe(false);
  });

  it("a train that takes bought goods from the quay doesn't hand them back in the same visit", () => {
    const w = coastWorld();
    const id = w.layout.addPiece("depot-harbour", harbourSite(w));
    syncIndustries(w);
    const d = w.economy.depotAtPiece(id)!;
    w.economy.land(d, "planks", 3);
    const r = w.sim.addTrain(["engine", "timber"], { pieceId: id, pathIndex: 0, reversed: false, s: 150 });
    if (r.kind !== "placed") throw new Error("no room for the train");
    const wagon = w.sim.getTrain(r.trainId)!.cars[1];
    // The crane loads all three (landed counts down to none)...
    const crane = w.economy as unknown as { loadOne(d: unknown, carId: number): void };
    for (let k = 0; k < 3; k++) crane.loadOne(d, wagon.id);
    expect(w.economy.cargoOf(wagon.id)).toEqual({ kind: "planks", count: 3 });
    expect(w.economy.landed.get(d.id)![CARGO.planks.index]).toBe(0);
    // ...and doesn't put them back: nothing more to do here.
    expect(w.economy.needsService(d, wagon.id)).toBe(false);
    // Emptied elsewhere, the wagon is an ordinary one again.
    w.economy.setCargo(wagon.id, null, 0);
    expect(w.economy.landedFrom.has(wagon.id)).toBe(false);
  });

  it("landed goods moved off the quay by hand count as gone (trains can bring that good again), and as landed when put back", () => {
    const w = coastWorld();
    const id = w.layout.addPiece("depot-harbour", harbourSite(w));
    syncIndustries(w);
    const d = w.economy.depotAtPiece(id)!;
    w.economy.land(d, "planks", 2);
    const landed = () => w.economy.landed.get(d.id)![CARGO.planks.index];
    const r = w.sim.addTrain(["engine", "timber"], { pieceId: id, pathIndex: 0, reversed: false, s: 150 });
    if (r.kind !== "placed") throw new Error("no room for the train");
    const wagon = w.sim.getTrain(r.trainId)!.cars[1];
    const quay = { kind: "pile", depotId: d.id, cargo: "planks" } as const;
    const car = { kind: "car", carId: wagon.id } as const;
    expect(w.economy.moveCargo(quay, car)).toBe(true);
    expect(landed()).toBe(1);
    expect(w.economy.moveCargo(quay, car)).toBe(true);
    expect(landed()).toBe(0);
    // It took them here: the crane doesn't put them back.
    expect(w.economy.needsService(d, wagon.id)).toBe(false);
    // Put back by hand (the wagon's last too), they're landed again: no boat buys them.
    expect(w.economy.moveCargo(car, quay)).toBe(true);
    expect(w.economy.moveCargo(car, quay)).toBe(true);
    expect(landed()).toBe(2);
    expect(loadBoat(d, BOAT_LOADS, w.economy.landed.get(d.id))).toEqual({});
    // Taken again and gone: another train's planks are taken here (that wagon's, filled elsewhere).
    for (let k = 0; k < 2; k++) w.economy.moveCargo(quay, car);
    w.economy.setCargo(wagon.id, null, 0);
    w.economy.setCargo(wagon.id, "planks", w.economy.wagonCapacity);
    expect(w.economy.needsService(d, wagon.id)).toBe(true);
  });

  it("goods landed on a quay are saved as landed: after a load, the next boat still leaves them", () => {
    const w = coastWorld();
    const id = w.layout.addPiece("depot-harbour", harbourSite(w));
    syncIndustries(w);
    const d = w.economy.depotAtPiece(id)!;
    d.piles[CARGO.stone.index] = 2;
    w.economy.land(d, "planks", 4);
    const back = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))));
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    const e = back.value.economy.depotAtPiece(id)!;
    expect(e.piles[CARGO.planks.index]).toBe(4);
    expect(back.value.economy.landed.get(e.id)![CARGO.planks.index]).toBe(4);
    expect(loadBoat(e, BOAT_LOADS, back.value.economy.landed.get(e.id))).toEqual({ stone: 2 });
  });

  it("an order meeting a full quay says so (not coins)", () => {
    const w = coastWorld();
    const id = w.layout.addPiece("depot-harbour", harbourSite(w));
    syncIndustries(w);
    const d = w.economy.depotAtPiece(id)!;
    w.economy.land(d, "planks", capAt(d)); // (landed: the boat leaves them, so the quay stays full)
    const p = Progress.fresh();
    p.coins = 500;
    const trade = new HarbourTrade();
    trade.order(w.economy, d.id, "planks");
    expect(trade.full(w.economy, d.id)).toBe(false);
    trade.order(w.economy, d.id, "planks");
    expect(trade.full(w.economy, d.id)).toBe(true);
    let bought: HarbourEvent | undefined;
    for (let t = 0; t < 60 && !bought; t++) bought = trade.update(w, p).find((e) => e.kind === "bought");
    expect(bought).toMatchObject({ short: "room" });
  });

  it("a car carrying bought goods still won't hand them back there after a save and load", () => {
    const w = coastWorld();
    const id = w.layout.addPiece("depot-harbour", harbourSite(w));
    syncIndustries(w);
    const d = w.economy.depotAtPiece(id)!;
    w.economy.land(d, "planks", 3);
    const r = w.sim.addTrain(["engine", "timber"], { pieceId: id, pathIndex: 0, reversed: false, s: 150 });
    if (r.kind !== "placed") throw new Error("no room for the train");
    const crane = w.economy as unknown as { loadOne(d: unknown, carId: number): void };
    for (let k = 0; k < 3; k++) crane.loadOne(d, w.sim.getTrain(r.trainId)!.cars[1].id);
    const back = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))));
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    const e = back.value.economy.depotAtPiece(id)!;
    const wagon = back.value.sim.getTrain(back.value.sim.trainIds()[0])!.cars[1];
    expect(back.value.economy.cargoOf(wagon.id)).toEqual({ kind: "planks", count: 3 });
    expect(back.value.economy.landedFrom.get(wagon.id)).toBe(e.id);
    // No planks landed there now, yet the wagon doesn't unload its bought ones back.
    expect(back.value.economy.needsService(e, wagon.id)).toBe(false);
  });

  it("a harbour's market fills (each load a twelfth less, to a tenth) and forgets in two minutes", () => {
    expect(glutShare(0)).toBe(1);
    expect(glutShare(6)).toBeCloseTo(0.5);
    expect(glutShare(GLUT_MAX)).toBeCloseTo(GLUT_FLOOR);
    expect(glutShare(GLUT_MAX + 5)).toBe(GLUT_FLOOR);
    // 24 toys to a cargo ship: the first at 22, the last at a tenth of it; far less than 24 × 22.
    const glut = {};
    const once = boatPays({ toys: 24 }, true, glut);
    expect(once).toBeLessThan(24 * 22 * 0.4);
    expect(once).toBeGreaterThan(24 * 22 * 0.1);
    // Straight away again: all at the floor.
    expect(boatPays({ toys: 24 }, true, glut)).toBe(Math.round(24 * 22 * GLUT_FLOOR));
    // Two quiet minutes: full price again.
    const gluts = new Map([[1, glut]]);
    forgetGluts(gluts, GLUT_FORGET);
    expect(gluts.size).toBe(0);
    expect(boatPays({ toys: 1 }, true, {})).toBe(22);
  });
});


describe("a harbour's card after a boat called", () => {
  it("says what the boat took and paid, while it's tied up, sailing away and till the next comes", () => {
    const w = coastWorld();
    const id = w.layout.addPiece("depot-harbour", harbourSite(w));
    syncIndustries(w);
    const d = w.economy.depotAtPiece(id)!;
    d.piles[CARGO.planks.index] = 6;
    const p = Progress.fresh();
    const trade = new HarbourTrade();
    const coins0 = p.coins;
    for (let t = 0; t < 200 && d.piles[CARGO.planks.index] > 0; t++) trade.update(w, p, 1);
    const paid = p.coins - coins0;
    expect(paid).toBeGreaterThan(0);
    expect(trade.describe(d.id)).toMatch(new RegExp(`^A boat is tied up at the quay: it took 6.* planks for ${paid} coins\\.`));
    for (let t = 0; t < BOAT_DOCKED + 1; t++) trade.update(w, p, 1);
    expect(trade.describe(d.id)).toMatch(new RegExp(`^The boat is sailing away: it took 6.* planks for ${paid} coins`));
    for (let t = 0; t < BOAT_SAIL + 1; t++) trade.update(w, p, 1);
    expect(trade.describe(d.id)).toMatch(new RegExp(`^Next boat in \\d:\\d\\d\\. The last one took 6.* planks for ${paid} coins\\.`));
  });
});

describe("a lighthouse's card", () => {
  it("names the harbour whose boats it brings twice as often, or says it's near none and how near to stand it", () => {
    const w = coastWorld();
    const pose = harbourSite(w);
    const id = w.layout.addPiece("depot-harbour", pose);
    syncIndustries(w);
    const q = depotPoint(pose, QUAY.t, QUAY.l);
    const near = lighthouseWords(w, q.x + 200, q.z, (d) => placeNameOf(w, d));
    expect(near).toMatch(/^Boats come twice as often to .*harbour$/);
    expect(near).toContain(placeNameOf(w, w.economy.depotAtPiece(id)!.id));
    expect(lighthouseWords(w, q.x + 2000, q.z, (d) => placeNameOf(w, d))).toBe("No harbour near: stand it within 5 squares of a harbour's quay and its boats come twice as often");
  });
});

describe("standing orders (2026-11-30: \"the import system is quite finnicky\")", () => {
  const setup = () => {
    const w = coastWorld();
    const id = w.layout.addPiece("depot-harbour", harbourSite(w));
    syncIndustries(w);
    const d = w.economy.depotAtPiece(id)!;
    const p = Progress.fresh();
    p.coins = 1000;
    const trade = new HarbourTrade();
    /** Seconds of play till the next boat's "bought" (once a second, as main.ts runs them). */
    const nextBoat = () => {
      for (let t = 0; t < 400; t++) {
        const e = trade.update(w, p).find((x) => x.kind === "bought");
        if (e) return e;
      }
      return null;
    };
    return { w, d, p, trade, nextBoat };
  };

  it("every boat brings the order, paid as it comes off, till it's changed; trains take it away between", () => {
    const { w, d, p, trade, nextBoat } = setup();
    expect(trade.order(w.economy, d.id, "planks")).toBe(true);
    for (let visit = 0; visit < 3; visit++) {
      const coins = p.coins;
      expect(nextBoat()).toMatchObject({ goods: { planks: 3 }, coins: 3 * buyPrice("planks"), short: null });
      expect(p.coins).toBe(coins - 3 * buyPrice("planks"));
      expect(d.piles[CARGO.planks.index]).toBe(3);
      // (Taken away by a train, as a wagon's crane would: harbours' landed goods are for trains.)
      d.piles[CARGO.planks.index] = 0;
      w.economy.landed.get(d.id)![CARGO.planks.index] = 0;
    }
    expect(trade.lastDelivery(d.id)).toEqual({ goods: { planks: 3 }, coins: 3 * buyPrice("planks"), short: null });
    // − takes a lot off; none left, it's off the order, and the next boat brings nothing.
    trade.less(w.economy, d.id, "planks");
    expect(trade.ordered(w.economy, d.id)).toEqual({});
    expect(w.economy.imports.has(d.id)).toBe(false);
  });

  it("a rowing boat brings 6 a visit; once a cargo ship calls, up to 24", () => {
    const { w, d, p, trade, nextBoat } = setup();
    expect(importCap(shipCalls(p, w.economy))).toBe(BOAT_LOADS);
    trade.order(w.economy, d.id, "planks");
    trade.order(w.economy, d.id, "log");
    expect(trade.order(w.economy, d.id, "planks")).toBe(false);
    p.learned.add("cargo-ships");
    w.economy.shipsBuilt = 1;
    const cap = importCap(shipCalls(p, w.economy));
    expect(cap).toBe(SHIP_LOADS);
    while (trade.order(w.economy, d.id, "planks", cap));
    expect(trade.ordered(w.economy, d.id)).toEqual({ planks: 21, log: 3 });
    expect(trade.full(w.economy, d.id, cap)).toBe(true);
    // (The quay holds 12 of a good: what's past it goes back, said as "room".)
    const e = nextBoat();
    expect(e).toMatchObject({ goods: { planks: capAt(d), log: 3 }, short: "room" });
  });

  it("an order that goes back for want of coins is said once, not every boat", () => {
    const { w, d, p, trade, nextBoat } = setup();
    trade.order(w.economy, d.id, "planks");
    p.coins = 0;
    expect(nextBoat()).toMatchObject({ goods: {}, short: "coins" });
    expect(nextBoat()).toMatchObject({ goods: {}, short: "coins", quiet: true });
    p.coins = 100;
    expect(nextBoat()).toMatchObject({ goods: { planks: 3 }, short: null });
  });

  it("is saved with the map, and goes with its harbour", () => {
    const { w, d, p, trade } = setup();
    trade.order(w.economy, d.id, "planks");
    trade.order(w.economy, d.id, "log");
    const back = deserializeWorld(serializeWorld(w));
    if (!back.ok) throw new Error(back.error);
    expect(back.value.economy.imports.get(d.id)).toEqual({ planks: 3, log: 3 });
    w.layout.removePiece(d.pieceId);
    syncIndustries(w);
    trade.update(w, p);
    expect(w.economy.imports.has(d.id)).toBe(false);
  });

  it("no chain makes coins from goods the boats bring: an import costs at least what it makes", () => {
    // (Each industry's goods at the most any town pays, its inputs all bought from a boat: never a gain.)
    const top = (k: CargoKind) => (k === "planks" ? Math.max(PRICES.planks!, EARLY_PLANK_PRICE) : k === "flour" ? Math.max(PRICES.flour!, EARLY_FLOUR_PRICE) : (PRICES[k] ?? 0));
    const gains: string[] = [];
    for (const [role, r] of Object.entries(RECIPES)) {
      const c = r.cycle;
      if (!c || Object.keys(c.uses).length === 0) continue;
      const inputs = Object.entries(c.uses) as [CargoKind, number][];
      if (inputs.some(([k]) => buyPrice(k) === 0)) continue;
      const cost = inputs.reduce((a, [k, n]) => a + n * buyPrice(k), 0);
      const worth = (Object.entries(c.makes) as [CargoKind, number][]).reduce((a, [k, n]) => a + n * top(k), 0);
      if (worth > cost) gains.push(`${role}: ${cost} → ${worth}`);
    }
    expect(gains).toEqual([]);
    // (The ones it closed: coal for glass, a village's flour's grain, a hamlet's planks' logs.)
    expect(buyPrice("coal")).toBe(16);
    expect(buyPrice("grain")).toBe(12);
    expect(buyPrice("log")).toBe(6);
    expect(buyPrice("planks")).toBe(8);
  });
});
