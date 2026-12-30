import { describe, expect, it } from "vitest";
import { CARGO, type CargoKind } from "../economy/cargo";
import { EARLY_PLANK_PRICE, PRICES, STAPLES } from "./towns";
import { Progress } from "./progress";
import { deliveredSoFar, payDelivery } from "./rewards";
import { receivedBy, statusOf, TownLife, type TownLifeHost } from "./town-life";
import { buildStarterWorld } from "./world";
import { deliverByTrain } from "./workshop-testing";
import { keptText } from "./workshop-text";
import { passSentence } from "./line-sheet-text";

/**
 * Towns buy what they need (spec docs/superpowers/specs/2026-11-27-towns-buy-what-they-need.md): a town takes from a
 * train, and pays for, only what it needs to grow (or for its place or grand project under way: places.test.ts,
 * grand.test.ts), and the staples (everyday food, cars, oil, water, toys, the post) at half price. The rest stays on the
 * train. By the player's path: goods brought by train to the town's station, paid as main pays (`payDelivery` on
 * TownLife's `received`).
 */
function game() {
  const w = buildStarterWorld();
  const p = Progress.fresh();
  const host: TownLifeHost = Object.assign(w, { footprintOf: () => undefined, editLand: () => {}, propsChanged: () => {}, setSignBadge: () => {} });
  const life = new TownLife(host, { grew: () => {}, received: (town, kind, n, before) => payDelivery(p, kind, n, before, deliveredSoFar(w, kind) - n, town) });
  life.reset();
  return { w, p, life };
}

describe("a town buys what it needs", () => {
  it("refuses goods it doesn't need: they stay on the train, unpaid", () => {
    const { w, p, life } = game();
    const town = w.landscape.towns[0];
    const station = w.stations.get(town.id)!;
    expect(statusOf(w, town.id).wants).toEqual({ planks: 4 });
    for (const kind of ["bricks", "paint", "stone", "furniture", "tools"] as const) {
      expect(STAPLES.has(kind), kind).toBe(false);
      expect(deliverByTrain(w, station, kind, 3), kind).toBe(3);
      expect(receivedBy(w, town.id)[kind] ?? 0, kind).toBe(0);
    }
    life.update();
    expect(p.coins).toBe(Progress.fresh().coins);
  });

  it("takes what it needs to grow, at the full price", () => {
    const { w, p, life } = game();
    const town = w.landscape.towns[0];
    const coins = p.coins;
    // A hamlet wants 4 planks: 3 brought, all taken, at a hamlet's price.
    expect(deliverByTrain(w, w.stations.get(town.id)!, "planks", 3)).toBe(0);
    life.update();
    expect(receivedBy(w, town.id).planks).toBe(3);
    // (The game's first planks: they pay double, `FIRST_LOADS`.)
    expect(p.coins - coins).toBe(2 * 3 * EARLY_PLANK_PRICE);
  });

  it("takes the staples, needed or not, at half price", () => {
    const { w, p, life } = game();
    const town = w.landscape.towns[0];
    const coins = p.coins;
    expect(deliverByTrain(w, w.stations.get(town.id)!, "milk", 3)).toBe(0);
    life.update();
    expect(receivedBy(w, town.id).milk).toBe(3);
    // (The game's first milk: double, `FIRST_LOADS`.)
    expect(p.coins - coins).toBe(2 * 3 * Math.ceil(PRICES.milk! / 2));
  });

  it("says so: the engine card beside it, and the line sheet's stop", () => {
    expect(keptText("unwanted", "bricks", "town", "Rookhurst")).toBe("Not dropping bricks: Rookhurst doesn't need bricks");
    expect(passSentence("Rookhurst", ["bricks"])).toEqual(["Rookhurst doesn't need 🧱 bricks: they ride on"]);
    expect(passSentence("Rookhurst", [])).toEqual([]);
  });
});

/**
 * Goods moved by hand, as a tap (`tapTarget`, then `moveCargo`) and a drag (`moveCargo`) do: what a town has bought stays
 * on its platform (the user, 2026-12-30: "Keep goods bought"). Before, one plank tapped off and back on was sold without
 * end, and grew the town.
 */
describe("goods a town has bought stay bought", () => {
  /** A train of `cars` standing at the first town's station, `kind` × 2 on its wagon. */
  function standing(kind: CargoKind | null, car: "timber" | "mailvan" = "timber") {
    const g = game();
    const town = g.w.landscape.towns[0];
    const pieceId = g.w.stations.get(town.id)!;
    const depot = g.w.economy.depotAtPiece(pieceId)!;
    const r = g.w.sim.addTrain(["engine", car], { pieceId, pathIndex: 0, reversed: false, s: 150 });
    if (r.kind !== "placed") throw new Error("no room for the train");
    const wagon = g.w.sim.getTrain(r.trainId)!.cars[1].id;
    if (kind) g.w.economy.setCargo(wagon, kind, 2);
    const pile = (k: CargoKind) => ({ kind: "pile", depotId: depot.id, cargo: k }) as const;
    const tap = (from: Parameters<typeof g.w.economy.tapTarget>[0]) => {
      const to = g.w.economy.tapTarget(from);
      const moved = !!to && g.w.economy.moveCargo(from, to);
      g.life.update();
      return moved;
    };
    return { ...g, town, depot, pile, tap, slot: { kind: "car", carId: wagon } as const };
  }

  it("a plank tapped onto the platform is paid for once, and neither a tap nor a drag takes it back", () => {
    const { w, p, town, depot, pile, tap, slot } = standing("planks");
    const coins = p.coins;
    expect(tap(slot)).toBe(true);
    const paid = p.coins - coins;
    expect(paid).toBeGreaterThan(0);
    // Room on the wagon beside it, and still it stays: a tap opens the town's card instead (`tapTarget` null).
    expect(w.economy.carAccepts(slot.carId, "planks")).toBe(true);
    for (let k = 0; k < 5; k++) expect(tap(pile("planks"))).toBe(false);
    expect(w.economy.moveCargo(pile("planks"), slot)).toBe(false);
    expect(depot.piles[CARGO.planks.index]).toBe(1);
    expect(w.economy.cargoOf(slot.carId).count).toBe(1);
    expect(receivedBy(w, town.id).planks).toBe(1);
    expect(p.coins - coins).toBe(paid);
    // The next one still goes down, and is paid for.
    expect(tap(slot)).toBe(true);
    expect(receivedBy(w, town.id).planks).toBe(2);
    expect(p.coins - coins).toBeGreaterThan(paid);
  });

  it("a town's own mail still comes up by hand, and put back it isn't a delivery", () => {
    const { w, town, depot, pile, tap, slot } = standing(null, "mailvan");
    depot.piles[CARGO.mail.index] = 1;
    expect(tap(pile("mail"))).toBe(true);
    expect(w.economy.cargoOf(slot.carId)).toEqual({ kind: "mail", count: 1 });
    expect(tap(slot)).toBe(true);
    expect(depot.piles[CARGO.mail.index]).toBe(1);
    expect(receivedBy(w, town.id).mail ?? 0).toBe(0);
  });

  it("in Sandbox, where nothing is sold, goods still move either way", () => {
    const { w, life, depot, pile, tap, slot } = standing("planks");
    life.clear();
    expect(tap(slot)).toBe(true);
    expect(tap(pile("planks"))).toBe(true);
    expect(depot.piles[CARGO.planks.index]).toBe(0);
    expect(w.economy.cargoOf(slot.carId).count).toBe(2);
  });
});
