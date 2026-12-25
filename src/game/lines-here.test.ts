import { describe, expect, it } from "vitest";
import { GOODS_ICON } from "../economy/cargo";
import { carDetails, hereTrain, linesHere, type HereLineIn } from "./lines-here";
import type { StripCar } from "./train-strip";
import { RIDER_ICON } from "./train-summary";

const engine = (id: number): StripCar => ({ id, kind: "engine", cargo: null, count: 0, room: 0 });
const van = (id: number, cargo: StripCar["cargo"] = null, count = 0): StripCar => ({ id, kind: "van", cargo, count, room: 8 });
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

describe("a train's chip", () => {
  it("its cars as given (the strip's), its label counting the cars past the engines", () => {
    const cars = [engine(1), engine(9), van(2, "tools", 3), van(3)];
    const t = hereTrain({ engine: 1, name: "Ada", cars });
    expect(t.cars).toBe(cars);
    expect(t.label).toBe("Ada: 2 cars");
    expect(hereTrain({ engine: 1, name: "Solo", cars: [engine(1)] }).label).toBe("Solo: No cars");
    expect(hereTrain({ engine: 1, name: "Bo", cars: [engine(1), van(2)] }).label).toBe("Bo: 1 car");
  });
});

describe("carDetails", () => {
  it("each car past the engines and what it holds now, or what it's set to carry", () => {
    const takes: Record<number, ("stone" | "grain" | "coal" | "ore")[]> = { 3: ["stone"], 4: ["grain", "stone", "coal", "ore"], 7: [] };
    const d = carDetails(
      [
        engine(1),
        van(2, "tools", 6),
        { id: 3, kind: "hopper", cargo: null, count: 0, room: 8 },
        { id: 4, kind: "hopper", cargo: null, count: 0, room: 8 },
        { id: 5, kind: "passenger", cargo: null, count: 3, room: 6 },
        { id: 6, kind: "caboose", cargo: null, count: 0, room: 0 },
        { id: 7, kind: "van", cargo: null, count: 0, room: 8 },
      ],
      (c) => takes[c.id] ?? [],
    );
    expect(d).toEqual([
      { name: "Goods van", load: `${GOODS_ICON.tools} 6/8`, full: true },
      { name: "Hopper", load: `Empty · carries ${GOODS_ICON.stone} stone`, full: false },
      { name: "Hopper", load: `Empty · carries ${GOODS_ICON.grain} ${GOODS_ICON.stone} and 2 more`, full: false },
      { name: "Coach", load: `${RIDER_ICON} 3/6`, full: true },
      { name: "Caboose", load: "", full: false },
      { name: "Goods van", load: "Empty", full: false },
    ]);
  });
});
