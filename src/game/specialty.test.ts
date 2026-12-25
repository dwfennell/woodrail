import { describe, expect, it } from "vitest";
import { kindsOf, total } from "../economy/goods";
import { CARGO, type CargoKind } from "../economy/cargo";
import { RECIPES } from "../economy/economy";
import { deserializeWorld, serializeWorld } from "../persist/save";
import { costOf, craftNow } from "./crafting";
import { GRANDS, grandRow } from "./grand";
import { MARKET_BONUS, researchSpeed } from "./landmarks";
import { Progress } from "./progress";
import { deliveredSoFar, payDelivery } from "./rewards";
import { hasHarbour, SPECIALTIES, SPECIALTY_LEVEL, specialise, specialtyRiders, specialtyWhy, specialWants, PORT_PAYS, UNIVERSITY_STUDY, type SpecialtyId } from "./specialty";
import { statusOf, TownLife, type TownLifeHost } from "./town-life";
import { FOODS, payFor, PRICES, townLevel } from "./towns";
import { townLedger } from "./town-ledger";
import { HarbourTrade } from "./harbours";
import { coastWorld, harbourSite } from "./harbours-testing";
import { buildStarterWorld, syncIndustries, type World } from "./world";
import { deliverByTrain } from "./workshop-testing";

/** What a city is known for (game/specialty.ts): picked on a City ★'s card, for good. */
function game() {
  const w = buildStarterWorld();
  const p = Progress.fresh();
  const grew: number[] = [];
  const host: TownLifeHost = Object.assign(w, { footprintOf: () => undefined, editLand: () => {}, propsChanged: () => {}, setSignBadge: () => {} });
  const paid: number[] = [];
  const life = new TownLife(host, { grew: (t) => grew.push(t.id), received: (t, kind, n, before) => paid.push(payDelivery(p, kind, n, before, deliveredSoFar(w, kind) - n + 100, t)) });
  life.reset();
  return { w, p, life, grew, paid };
}

/** A town grown to `level` (deliveries written as trains would bring them: a setup shortcut, as grand.test.ts). */
function growTo(w: World, life: TownLife, townId: number, level: number): void {
  const bag: Record<string, number> = {};
  for (let k = 0; k < level; k++) for (const [g, n] of Object.entries(townLevel(k).wants)) bag[g] = (bag[g] ?? 0) + n!;
  w.economy.delivered.set(townId, bag.planks ?? 0);
  w.economy.deliveredGoods.set(townId, { ...bag });
  life.update();
}

/** Everything `kind` of city wants for its star, by train to its station; `but`: all except this good. */
function bringStar(w: World, life: TownLife, townId: number, but?: CargoKind) {
  const s = statusOf(w, townId);
  for (const k of kindsOf(s.wants)) {
    const n = s.wants[k]! - (s.got[k] ?? 0);
    if (k !== but && n > 0) deliverByTrain(w, w.stations.get(townId)!, k, n, Math.max(120, n * 4));
  }
  life.update();
}

const pick = (w: World, life: TownLife, id: SpecialtyId, n = 0) => {
  const town = w.landscape.towns[n];
  growTo(w, life, town.id, SPECIALTY_LEVEL);
  // (Written: a Port's harbour is another test's.)
  if (id === "port") w.economy.specialties.set(town.id, { id, from: SPECIALTY_LEVEL });
  else expect(specialise(w, town, statusOf(w, town.id).level, id)).toBe(true);
  life.rewardsChanged();
  return town;
};

describe("a city's specialty", () => {
  it("is picked by a City ★, once, for good; a Port needs a harbour by it", () => {
    const { w, life } = game();
    const [a] = w.landscape.towns;
    growTo(w, life, a.id, SPECIALTY_LEVEL - 1);
    expect(specialtyWhy(w, a, SPECIALTY_LEVEL - 1, "market")).toBe("When it's a City ★");
    expect(specialise(w, a, SPECIALTY_LEVEL - 1, "market")).toBe(false);
    growTo(w, life, a.id, SPECIALTY_LEVEL);
    expect(hasHarbour(w, a)).toBe(false);
    expect(specialise(w, a, SPECIALTY_LEVEL, "port")).toBe(false);
    expect(specialise(w, a, SPECIALTY_LEVEL, "resort")).toBe(true);
    expect(specialise(w, a, SPECIALTY_LEVEL, "market")).toBe(false);
    expect(w.economy.specialties.get(a.id)).toEqual({ id: "resort", from: SPECIALTY_LEVEL });
  });

  it("asks only for goods a town's station takes, each of them in turn, more each star", () => {
    for (const s of SPECIALTIES) {
      for (const k of s.goods) expect(RECIPES.town.takes, `${s.id} ${k}`).toContain(k);
      expect(specialWants({ id: s.id, from: 5 }, 4)).toBeNull();
      expect(s.goods.map((_, i) => specialWants({ id: s.id, from: 5 }, 5 + i)!.kind)).toEqual(s.goods);
    }
    expect([4, 5, 6].map((n) => specialWants({ id: "market", from: 4 }, n)!.n)).toEqual([6, 9, 14]);
  });

  it.each(SPECIALTIES.map((s) => s.id))("%s: picking keeps the city's level, and it waits for its good, by train, to grow", (id) => {
    const { w, life } = game();
    const town = w.landscape.towns[0];
    growTo(w, life, town.id, SPECIALTY_LEVEL);
    const before = statusOf(w, town.id);
    pick(w, life, id);
    const s = statusOf(w, town.id);
    const own = SPECIALTIES.find((x) => x.id === id)!.goods[0];
    expect(s.level).toBe(before.level);
    expect(total(s.wants)).toBe(total(before.wants) + 6);
    bringStar(w, life, town.id, own);
    expect(statusOf(w, town.id).level).toBe(SPECIALTY_LEVEL);
    bringStar(w, life, town.id);
    expect(statusOf(w, town.id).level).toBe(SPECIALTY_LEVEL + 1);
    // (The next star asks for its next good.)
    expect(statusOf(w, town.id).wants[SPECIALTIES.find((x) => x.id === id)!.goods[1]]).toBeGreaterThan(0);
  });

  it("a Market city pays full price for food, others half", () => {
    const { w, life, paid } = game();
    const town = pick(w, life, "market");
    const other = w.landscape.towns[1];
    for (const k of FOODS) {
      expect(payFor(k, statusOf(w, town.id)), k).toBe(PRICES[k]);
      expect(payFor(k, statusOf(w, other.id)), k).toBe(Math.ceil(PRICES[k]! / 2));
    }
    // By train: four milk, which no star asks for (its market building's half again on top, as for any good).
    deliverByTrain(w, w.stations.get(town.id)!, "milk", 4, 120);
    paid.length = 0;
    life.update();
    expect(paid.reduce((a, b) => a + b, 0)).toBe(4 * PRICES.milk! * MARKET_BONUS);
  });

  it("a Workshop city: engines and wagons a third less, made at the workshop for that; other things as ever", () => {
    const { w, life, p } = game();
    const train = new Map([["car:engine", 1], ["look:diesel", 1]] as const);
    const track = new Map([["piece:switch", 1]] as const);
    expect(costOf(train, w).goods).toEqual({ planks: 12 });
    const switchCost = costOf(track, w);
    pick(w, life, "workshop");
    expect(costOf(train, w).goods).toEqual({ planks: 8 });
    expect(costOf(track, w)).toEqual(switchCost);
    const shop = w.economy.addDepot("workshop", w.layout.pieceIds()[Symbol.iterator]().next().value!);
    shop.piles[1] = 8;
    expect(craftNow(w, p, train)).toBeNull();
    expect(shop.piles[1]).toBe(0);
  });

  it("a Resort's stations: twice the riders, there only; a University city: half as fast again, once however many", () => {
    const { w, life, p } = game();
    const town = pick(w, life, "resort");
    expect(specialtyRiders(w, town.id)).toBe(1);
    expect(specialtyRiders(w, w.landscape.towns[1].id)).toBe(0);
    const plain = researchSpeed(w, p.learned);
    w.economy.specialties.set(w.landscape.towns[1].id, { id: "university", from: 4 });
    w.economy.specialties.set(town.id, { id: "university", from: 4 });
    expect(researchSpeed(w, p.learned)).toBe(plain * UNIVERSITY_STUDY);
  });

  it("a Port is picked by a city with a harbour nearer it than any other town; boats then pay half as much again, at every harbour", () => {
    /** What the first boat pays for the same planks, with and without a Port city. */
    const sale = (port: boolean) => {
      const w = coastWorld();
      const pose = harbourSite(w);
      const id = w.layout.addPiece("depot-harbour", pose);
      syncIndustries(w);
      const far = (t: (typeof w.landscape.towns)[number]) => Math.hypot(t.centre.x - pose.x, t.centre.z - pose.z);
      const [near, ...others] = [...w.landscape.towns].sort((a, b) => far(a) - far(b));
      expect(others.length).toBeGreaterThan(0);
      for (const t of others) expect(specialtyWhy(w, t, SPECIALTY_LEVEL, "port")).toBe("Needs a harbour by this city");
      if (port) expect(specialise(w, near, SPECIALTY_LEVEL, "port")).toBe(true);
      w.economy.depotAtPiece(id)!.piles[CARGO.planks.index] = 6;
      const p = Progress.fresh();
      const trade = new HarbourTrade();
      for (let i = 0; i < 400; i++) for (const e of trade.update(w, p)) if (e.kind === "sold") return { coins: e.coins, held: p.coins };
      throw new Error("no boat came");
    };
    const plain = sale(false);
    const more = sale(true);
    expect(more.coins).toBe(Math.round(plain.coins * PORT_PAYS));
    expect(more.held).toBe(more.coins);
  });

  it("a Port wanting fish says how to get it: a harbour, then Fishing boats, then nothing's missing", () => {
    const w = coastWorld();
    const town = w.landscape.towns[0];
    const d = w.economy.allDepots().find((x) => x.role === "town" && x.townId === town.id)!;
    // (Written: only what the card says is tested. Its usual goods are in, so fish is the one it lacks.)
    const life = new TownLife(Object.assign(w, { footprintOf: () => undefined, editLand: () => {}, propsChanged: () => {}, setSignBadge: () => {} }), { grew: () => {}, received: () => {} });
    growTo(w, life, town.id, SPECIALTY_LEVEL);
    w.economy.specialties.set(town.id, { id: "port", from: SPECIALTY_LEVEL });
    const got = w.economy.deliveredGoods.get(town.id)!;
    for (const [k, n] of Object.entries(townLevel(SPECIALTY_LEVEL).wants)) got[k as CargoKind] = (got[k as CargoKind] ?? 0) + n!;
    life.rewardsChanged();
    const says = (...learned: string[]) => townLedger(w, d, { learned: new Set(learned), room: null, carried: 0 } as never)!.holding;
    expect(says()).toMatch(/^Needs 🐟 fish: there's no harbour yet/);
    w.layout.addPiece("depot-harbour", harbourSite(w));
    syncIndustries(w);
    expect(says()).toBe("Needs 🐟 fish: boats land it at your harbour once you learn Fishing boats at a school");
    expect(says("fishing")).toBeNull();
  });

  it("hosts its own project: the Exhibition only in a Market city, the wheel only in a Resort; the rest in any City ★", () => {
    const { w, life, p } = game();
    const town = pick(w, life, "market");
    p.coins = 5000;
    const state = () => Object.fromEntries(grandRow(w, p, town, SPECIALTY_LEVEL).map((t) => [t.id, t.state]));
    expect(state()).toMatchObject({ exhibition: "build", "ferris-wheel": "specialty", flyer: "specialty", museum: "specialty", cathedral: "build", "royal-train": "build", central: "build" });
    expect(GRANDS.filter((g) => g.city).map((g) => [g.id, g.city])).toEqual([["exhibition", "market"], ["ferris-wheel", "resort"], ["flyer", "workshop"], ["museum", "university"], ["far-bridge", "port"]]);
  });

  it("is kept in a save, its level too; one this game doesn't know is let go", () => {
    const { w, life } = game();
    const town = pick(w, life, "workshop");
    const data = JSON.parse(JSON.stringify(serializeWorld(w)));
    expect(data.specialties).toEqual([[town.id, "workshop", SPECIALTY_LEVEL]]);
    data.specialties.push([w.landscape.towns[1].id, "volcano", 4]);
    const back = deserializeWorld(data);
    if (!back.ok) throw new Error(back.error);
    expect([...back.value.economy.specialties]).toEqual([[town.id, { id: "workshop", from: SPECIALTY_LEVEL }]]);
    expect(statusOf(back.value, town.id)).toEqual(statusOf(w, town.id));
  });
});
