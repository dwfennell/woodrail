import { describe, expect, it } from "vitest";
import { deserializeWorld, serializeWorld } from "../persist/save";
import { MONTH_S } from "./calendar";
import { CIRCUS_FARE } from "./circus";
import { FAIR_COINS, FAIR_FARE, FAIR_PROPS, FAIR_SECONDS, FAIR_YEAR, fairCoins, fairFare, fairOn, fairsCounting, fairsEverywhere, fairSpots, fairTick, fairTile, holdFair } from "./fairs";
import { payFare } from "./passengers";
import { MAX_SMILES, TREATS_OPEN_LEVEL } from "./places";
import { placeRow } from "./place-row";
import { Progress } from "./progress";
import { smilesOf, statusOf } from "./town-life";
import { buildStarterWorld, type World } from "./world";

/**
 * Town fairs (spec 2026-11-28-late-game-coin-sinks.md, C), by the player's path: Hold a fair on a town's card
 * (`placeRow`'s fair tile, `holdFair` as main calls it, its coins paid), a rider paying at its station (`payFare`, as a
 * coach's rider getting off does), and game time going by (`fairTick`, main's second of play).
 */
function game() {
  const w = buildStarterWorld();
  const p = Progress.fresh();
  // (Setup, not what's tested: a town has been a City, as treats ask.)
  p.bestLevel = TREATS_OPEN_LEVEL;
  return { w, p, town: w.landscape.towns[0] };
}

const reload = (w: World): World => {
  const r = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))));
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

const stationOf = (w: World, townId: number) => w.economy.depotAtPiece(w.stations.get(townId)!)!;

describe("town fairs", () => {
  it("open once a town has been a City, and cost by the town's size: 300 to 4 000", () => {
    const { w, p, town } = game();
    expect(FAIR_COINS).toEqual([300, 300, 600, 1200, 2500, 4000]);
    expect([0, 2, 3, 4, 5, 6].map(fairCoins)).toEqual([300, 600, 1200, 2500, 4000, 4000]);
    const fresh = Progress.fresh();
    expect(fairTile(w, fresh, town, 0).state).toBe("closed");
    expect(placeRow(w, fresh, town, 0).fair).toBeNull();
    p.coins = 299;
    expect(placeRow(w, p, town, 0).fair).toMatchObject({ state: "short", note: "Needs 300 🪙" });
    p.coins = 300;
    expect(placeRow(w, p, town, 0).fair).toMatchObject({ state: "hold", note: "Hold a fair · 300 🪙" });
  });

  it("held from the card: its coins paid, its props up, riders there pay double for a month, a 😊 for the year", () => {
    const { w, p, town } = game();
    p.coins = 1000;
    const other = w.landscape.towns[1];
    const before = statusOf(w, town.id).wants.planks!;
    const smiles = smilesOf(w, town.id);
    expect(holdFair(w, p, town, statusOf(w, town.id).level, () => [11, 12, 13])).toBe(true);
    expect(p.coins).toBe(1000 - fairCoins(statusOf(w, town.id).level));
    expect(fairOn(w, town.id)).toBe(true);
    expect(w.economy.fairs.get(town.id)!.props).toEqual([11, 12, 13]);
    // Tapped again: not till its year is up.
    expect(holdFair(w, p, town, 0, () => [])).toBe(false);
    expect(placeRow(w, p, town, 0).fair!.state).toBe("on");
    // The smile: fewer goods to grow, and the card counts it.
    expect(smilesOf(w, town.id)).toBe(Math.min(MAX_SMILES, smiles + 1));
    expect(statusOf(w, town.id).wants.planks!).toBeLessThanOrEqual(before);
    expect(placeRow(w, p, town, 0).smiles).toBe(smilesOf(w, town.id));
    // A rider getting off there pays double; at the other town, the plain fare.
    const a = stationOf(w, other.id);
    const b = stationOf(w, town.id);
    const plain = (() => {
      const q = Progress.fresh();
      const ww = buildStarterWorld();
      return payFare(ww, q, stationOf(ww, other.id), stationOf(ww, town.id), -1);
    })();
    const paid = payFare(w, p, a, b, -1);
    expect(paid).toBe(plain * FAIR_FARE);
    expect(fairFare(w, a)).toBe(1);
  });

  it("the circus and a fair in one town don't stack: the higher (both double)", () => {
    const { w, p, town } = game();
    p.coins = 1000;
    holdFair(w, p, town, 0, () => []);
    p.circus = { town: town.id, left: 60, prop: -1 };
    const ww = buildStarterWorld();
    const plain = payFare(ww, Progress.fresh(), stationOf(ww, w.landscape.towns[1].id), stationOf(ww, town.id), -1);
    expect(payFare(w, p, stationOf(w, w.landscape.towns[1].id), stationOf(w, town.id), -1)).toBe(plain * Math.max(CIRCUS_FARE, FAIR_FARE));
  });

  it("a month on, its props come down and its fares are plain; a year on, its smile goes and another may be held", () => {
    const { w, p, town } = game();
    p.coins = 1000;
    holdFair(w, p, town, 0, () => [5, 6]);
    const smiled = smilesOf(w, town.id);
    const down: number[] = [];
    expect(fairTick(w, FAIR_SECONDS - 1, (id) => down.push(id))).toEqual({ closed: [], yearUp: [] });
    expect(fairTick(w, 1, (id) => down.push(id))).toEqual({ closed: [town.id], yearUp: [] });
    expect(down).toEqual([5, 6]);
    expect(fairOn(w, town.id)).toBe(false);
    expect(fairFare(w, stationOf(w, town.id))).toBe(1);
    expect(smilesOf(w, town.id)).toBe(smiled);
    expect(placeRow(w, p, town, 0).fair!.note).toBe("Another in 11 months");
    expect(fairsCounting(w)).toBe(true);
    expect(fairTick(w, FAIR_YEAR - FAIR_SECONDS, () => {})).toEqual({ closed: [], yearUp: [town.id] });
    expect(smilesOf(w, town.id)).toBe(smiled - 1);
    expect(fairsCounting(w)).toBe(false);
    expect(fairTile(w, p, town, 0).state).toBe("hold");
    expect(MONTH_S * 12).toBe(FAIR_YEAR);
  });

  it("kept in a save: a fair under way, its props and its year", () => {
    const { w, p, town } = game();
    p.coins = 1000;
    holdFair(w, p, town, 0, () => [7]);
    fairTick(w, 30, () => {});
    const back = reload(w);
    expect(back.economy.fairs.get(town.id)).toEqual({ left: FAIR_SECONDS - 30, year: FAIR_YEAR - 30, props: [7] });
    expect(JSON.stringify(serializeWorld(back))).toBe(JSON.stringify(serializeWorld(w)));
  });

  it("the sticker: a fair in every town", () => {
    const { w, p } = game();
    p.coins = 100_000;
    for (const [i, t] of w.landscape.towns.entries()) {
      expect(fairsEverywhere(w), `before ${i}`).toBe(false);
      holdFair(w, p, t, 0, () => []);
    }
    expect(fairsEverywhere(w)).toBe(true);
  });

  it("its props each find their own spot by the station, nearest first", () => {
    const taken: { x: number; z: number }[] = [];
    const spots = fairSpots({ x: 0, z: 0 }, (_asset, pose) => {
      if (taken.some((q) => Math.hypot(q.x - pose.x, q.z - pose.z) < 60)) return null;
      taken.push(pose);
      return 0;
    });
    expect(spots.map((s) => s.asset)).toEqual([...FAIR_PROPS]);
    expect(new Set(spots.map((s) => `${s.pose.x},${s.pose.z}`)).size).toBe(FAIR_PROPS.length);
  });
});
