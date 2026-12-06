import { describe, expect, it } from "vitest";
import { GOODS_ICON } from "../economy/cargo";
import { WAGON_ICON } from "../economy/wagons";
import { carDetails, carName, ENGINE_ICON, hereTrain, linesHere, STRIP_CARS, stripIcon, type HereCarIn, type HereLineIn } from "./lines-here";
import { RIDER_ICON } from "./train-summary";

const engine = (id: number): HereCarIn => ({ id, kind: "engine", takes: [] });
const van = (id: number, takes: HereCarIn["takes"] = ["tools"]): HereCarIn => ({ id, kind: "van", takes });
const line = (id: number, name: string, depots: number[], trains: HereLineIn["trains"] = []): HereLineIn => ({ id, name, colour: "#123456", stops: depots.map((depotId) => ({ depotId })), trains });

describe("linesHere", () => {
  it("one row per line calling at the place; lines with trains first, each group in the lines' order", () => {
    const rows = linesHere(13, [
      line(1, "Pink line 3", [13, 2, 5]),
      line(2, "Blue line 4", [1, 13], [{ engine: 100, name: "Ada", cars: [engine(100), van(101)] }]),
      line(3, "Red line 1", [1, 2]),
      line(4, "Teal line 3", [13, 7]),
      line(5, "Green line 4", [13, 9, 10, 11], [{ engine: 200, name: "Bo", cars: [engine(200)] }]),
    ]);
    expect(rows.map((r) => r.name)).toEqual(["Blue line 4", "Green line 4", "Pink line 3", "Teal line 3"]);
    expect(rows.map((r) => r.trains.length)).toEqual([1, 1, 0, 0]);
    expect(rows.map((r) => r.stops)).toEqual(["2 stops", "4 stops", "3 stops", "2 stops"]);
  });

  it("a line calling twice is one row, its stops all counted; none calling, no rows", () => {
    expect(linesHere(13, [line(1, "Loop", [13, 4, 13, 5])]).map((r) => [r.name, r.stops])).toEqual([["Loop", "4 stops"]]);
    expect(linesHere(99, [line(1, "Loop", [13, 4])])).toEqual([]);
    expect(linesHere(13, [line(1, "Shuttle", [13])])[0].stops).toBe("1 stop");
  });

  it("the user's warehouse: 9 lines, 4 with a train, those 4 first", () => {
    const names = ["Purple line 2", "Blue line 4", "Teal line 2", "Green line 4", "Pink line 3", "Teal line 3", "Green line 3", "Green line 2", "Yellow line 4"];
    const withTrain = new Set(["Blue line 4", "Teal line 2", "Green line 4", "Purple line 2"]);
    const rows = linesHere(
      13,
      names.map((n, i) => line(i, n, [13, 50 + i], withTrain.has(n) ? [{ engine: 300 + i, name: `E${i}`, cars: [engine(300 + i), van(400 + i)] }] : [])),
    );
    expect(rows).toHaveLength(9);
    expect(rows.slice(0, 4).every((r) => r.trains.length === 1)).toBe(true);
    expect(rows.slice(4).every((r) => r.trains.length === 0)).toBe(true);
    expect(rows.slice(0, 4).map((r) => r.name)).toEqual(["Purple line 2", "Blue line 4", "Teal line 2", "Green line 4"]);
  });
});

describe("a train's strip", () => {
  it("each car past the engines: a wagon set to one good, that good; to several or none, the wagon; a coach, a rider", () => {
    expect(stripIcon(engine(1))).toBe(ENGINE_ICON);
    expect(stripIcon(van(2))).toBe(GOODS_ICON.tools);
    expect(stripIcon(van(3, ["tools", "paint"]))).toBe(WAGON_ICON);
    expect(stripIcon({ id: 4, kind: "hopper", takes: [] })).toBe(WAGON_ICON);
    expect(stripIcon({ id: 5, kind: "passenger", takes: [] })).toBe(RIDER_ICON);
    // (goods on board win over what it's set to carry)
    expect(stripIcon(van(6, ["tools", "paint"]))).toBe(WAGON_ICON);
    expect(stripIcon({ ...van(6, ["tools", "paint"]), cargo: "paint" })).toBe(GOODS_ICON.paint);
    expect(stripIcon({ ...van(7), cargo: "paint" })).toBe(GOODS_ICON.paint);
    const t = hereTrain({ engine: 1, name: "Ada", cars: [engine(1), engine(9), van(2), { id: 3, kind: "hopper", takes: ["stone"] }, { id: 4, kind: "passenger", takes: [] }] });
    expect(t.strip.map((c) => c.icon).join("")).toBe(`${GOODS_ICON.tools}${GOODS_ICON.stone}${RIDER_ICON}`);
    expect(t.strip.map((c) => c.name)).toEqual(["Goods van", "Hopper", "Coach"]);
    expect(t.strip.map((c) => c.loaded)).toEqual([false, false, false]);
    expect(t.more).toBe(0);
    const full = hereTrain({ engine: 1, name: "Ada", cars: [engine(1), { ...van(2), cargo: "tools" }, { id: 4, kind: "passenger", takes: [], riders: 2 }, van(5)] });
    expect(full.strip.map((c) => c.loaded)).toEqual([true, true, false]);
    expect(t.label).toBe("Ada: 3 cars");
  });

  it("a long train: the first STRIP_CARS cars, then how many more", () => {
    const cars = [engine(1), ...Array.from({ length: STRIP_CARS + 3 }, (_, i) => van(10 + i))];
    const t = hereTrain({ engine: 1, name: "Long", cars });
    expect(t.strip).toHaveLength(STRIP_CARS);
    expect(t.more).toBe(3);
    expect(hereTrain({ engine: 1, name: "Solo", cars: [engine(1)] }).label).toBe("Solo: No cars");
  });
});

describe("carDetails", () => {
  it("each car past the engines and what it holds now, or waits for", () => {
    const d = carDetails([
      { kind: "engine", room: 0, takes: [] },
      { kind: "van", cargo: "tools", count: 6, room: 8, takes: ["tools"] },
      { kind: "hopper", cargo: null, count: 0, room: 8, takes: ["stone"] },
      { kind: "hopper", cargo: null, count: 0, room: 8, takes: ["grain", "stone", "coal", "ore"] },
      { kind: "passenger", count: 3, room: 6, takes: [] },
      { kind: "caboose", room: 8, takes: [] },
    ]);
    expect(d).toEqual([
      { name: "Goods van", load: `${GOODS_ICON.tools} 6/8`, full: true },
      { name: "Hopper", load: `Empty · ${GOODS_ICON.stone} stone`, full: false },
      { name: "Hopper", load: `Empty · ${GOODS_ICON.grain} ${GOODS_ICON.stone} +2`, full: false },
      { name: "Coach", load: `${RIDER_ICON} 3/6`, full: true },
      { name: "Caboose", load: "", full: false },
    ]);
  });

  it("names every car kind", () => {
    for (const k of ["engine", "hopper", "passenger", "caboose", "timber", "van", "cleaner", "tanker", "reefer", "carrier", "oiltank", "crane", "mailvan", "sortvan", "cage"] as const) expect(carName(k)).not.toBe("Wagon");
  });
});
