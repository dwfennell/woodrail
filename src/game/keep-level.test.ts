import { describe, expect, it } from "vitest";
import type { CargoKind } from "../economy/cargo";
import { kindsOf, minus, plus, total, type Bag } from "../economy/goods";
import { deserializeWorld, serializeWorld } from "../persist/save";
import { FAIR_YEAR, fairTick, holdFair } from "./fairs";
import { TREATS_OPEN_LEVEL } from "./places";
import { Progress } from "./progress";
import { offerOnGrowth } from "./rewards";
import { VISIT_SECONDS, VISIT_YEAR, visitTick } from "./royal";
import { growthOf, statusOf, TownLife, type TownLifeHost } from "./town-life";
import { wantsWith } from "./towns";
import { buildStarterWorld, type World } from "./world";

/**
 * A town keeps a level it reached with a smile that runs out, a fair's or a royal visit's, and grows into it once: its
 * new buildings and its pick-one cards come once (the user, 2026-12-27: "Reward growth once"). Before, it fell back as
 * the smile went and the next one grew it again, nothing delivered.
 */
const CITY = 3;

function play(w: World, p = Progress.fresh()) {
  const host: TownLifeHost = Object.assign(w, { footprintOf: () => undefined, editLand: () => {}, propsChanged: () => {}, setSignBadge: () => {} });
  const grew: number[] = [];
  // (Growth's offer, as main's `grew` makes it.)
  const life = new TownLife(host, {
    grew: (t, status) => {
      grew.push(status.level);
      offerOnGrowth(p, w, t.name, status.level, () => 0.5);
    },
    received: () => {},
  });
  life.reset();
  return { life, grew, p };
}

/** Written straight in, as trains' deliveries add up (setup, not what's tested). */
function deliver(w: World, townId: number, goods: Bag): void {
  const e = w.economy;
  e.delivered.set(townId, (e.delivered.get(townId) ?? 0) + (goods.planks ?? 0));
  e.deliveredGoods.set(townId, plus(e.deliveredGoods.get(townId) ?? {}, goods));
}

/** A game whose first town is a City one plank short of City ★. */
function almost() {
  const w = buildStarterWorld();
  const town = w.landscape.towns[0];
  let all: Bag = {};
  for (let k = 0; k <= CITY; k++) all = plus(all, wantsWith(k));
  deliver(w, town.id, minus(minus(all, { planks: 1 }), growthOf(w, town.id)));
  const g = play(w);
  g.p.bestLevel = TREATS_OPEN_LEVEL;
  g.p.coins = 1e6;
  expect(statusOf(w, town.id).level).toBe(CITY);
  return { w, town, ...g };
}

type Game = ReturnType<typeof almost>;
const station = (w: World, townId: number) => w.economy.depotAtPiece(w.stations.get(townId)!)!;

/** A fair held from the card and its year gone by, as `tickFairs` runs it. `during`: with its smile on. */
function fairYear({ w, town, life, p }: Game, during: () => void): void {
  expect(holdFair(w, p, town, statusOf(w, town.id).level, () => [])).toBe(true);
  life.rewardsChanged();
  life.update();
  during();
  expect(fairTick(w, FAIR_YEAR, () => {}).yearUp).toEqual([town.id]);
  life.rewardsChanged();
}

/** A royal visit and its year, as `tickRoyal` runs it. */
function visitYear({ w, town, life }: Game, during: () => void): void {
  expect(visitTick(w, 1, station(w, town.id), (id) => statusOf(w, id).level).began).toEqual([town.id]);
  life.rewardsChanged();
  life.update();
  during();
  expect(visitTick(w, VISIT_SECONDS, null, () => 0).ended).toEqual([town.id]);
  life.rewardsChanged();
  expect(visitTick(w, VISIT_YEAR, null, () => 0)).toEqual({ began: [], ended: [] });
}

describe.each([["a fair", fairYear], ["a royal visit", visitYear]] as const)("a level reached with %s's smile", (_name, year) => {
  it("is kept when the smile goes, and pays its reward once however many follow", () => {
    const g = almost();
    const { w, town, life, grew, p } = g;
    const buildings: number[] = [];
    for (let n = 0; n < 3; n++) {
      year(g, () => {
        expect(statusOf(w, town.id).level).toBe(CITY + 1);
        buildings.push(town.buildings.length);
      });
      // (At once, for a card drawn or a save made before the next frame; and after it.)
      expect(statusOf(w, town.id).level).toBe(CITY + 1);
      life.update();
      expect(statusOf(w, town.id).level).toBe(CITY + 1);
    }
    expect(grew).toEqual([CITY + 1]);
    expect(p.offers).toHaveLength(1);
    expect(new Set(buildings).size).toBe(1);
  });

  it("is kept through a save made with the smile on, and one made after", () => {
    const reload = (w: World): World => {
      const r = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))));
      if (!r.ok) throw new Error(r.error);
      return r.value;
    };
    const g = almost();
    let saved: World | null = null;
    year(g, () => (saved = reload(g.w)));
    expect(statusOf(reload(g.w), g.town.id).level).toBe(CITY + 1);
    // (Played on from the save: its smiles run out there.)
    const w = saved!;
    const { life, grew } = play(w);
    fairTick(w, FAIR_YEAR, () => {});
    visitTick(w, VISIT_SECONDS, null, () => 0);
    life.rewardsChanged();
    life.update();
    expect(statusOf(w, g.town.id).level).toBe(CITY + 1);
    expect(grew).toEqual([]);
  });

  it("the trains bring just what the card says once it's gone, and the next level still takes all its goods", () => {
    const g = almost();
    const { w, town, life, grew } = g;
    year(g, () => {});
    const s = statusOf(w, town.id);
    expect(total(s.got)).toBe(0);
    expect(s.wants).toEqual(wantsWith(CITY + 1));
    for (const k of kindsOf(s.wants)) expect([k, life.lacks(town.id, k)]).toEqual([k, s.wants[k]]);
    const last: CargoKind = "stone";
    deliver(w, town.id, minus(s.wants, { [last]: 1 }));
    life.update();
    expect(statusOf(w, town.id).level).toBe(CITY + 1);
    deliver(w, town.id, { [last]: 1 });
    life.update();
    expect(statusOf(w, town.id).level).toBe(CITY + 2);
    expect(grew).toEqual([CITY + 1, CITY + 2]);
  });
});

it("a smile that lifted no town gives nothing as it goes", () => {
  const g = almost();
  deliver(g.w, g.town.id, { planks: -10 });
  g.life.reset();
  fairYear(g, () => expect(statusOf(g.w, g.town.id).level).toBe(CITY));
  g.life.update();
  expect(g.w.economy.grandGift.size).toBe(0);
  expect(g.grew).toEqual([]);
});
