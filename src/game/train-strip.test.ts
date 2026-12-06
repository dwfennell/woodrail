import { describe, expect, it } from "vitest";
import { carName, carWords, fullness, loadBadge, stripCars, stripKey, type StripSource } from "./train-strip";

const src = (loads: Record<number, { kind: "log" | "stone" | null; count: number }>, riders: Record<number, number> = {}): StripSource => ({
  cargoOf: (id) => loads[id] ?? { kind: null, count: 0 },
  ridersOf: (id) => ({ count: riders[id] ?? 0 }),
  seatsOf: () => 6,
  wagonCapacity: 3,
});

describe("train strip", () => {
  const cars = [
    { id: 1, kind: "engine" as const },
    { id: 2, kind: "timber" as const },
    { id: 3, kind: "hopper" as const },
    { id: 4, kind: "passenger" as const },
    { id: 5, kind: "caboose" as const },
  ];

  it("reads each car's load in order, the engine and caboose carrying nothing", () => {
    const s = stripCars(cars, src({ 2: { kind: "log", count: 2 } }, { 4: 5 }));
    expect(s.map((c) => [c.kind, c.cargo, c.count, c.room])).toEqual([
      ["engine", null, 0, 0],
      ["timber", "log", 2, 3],
      ["hopper", null, 0, 3],
      ["passenger", null, 5, 6],
      ["caboose", null, 0, 0],
    ]);
    expect(fullness(s)).toEqual({ aboard: 7, room: 12 });
  });

  it("says each car's kind and load", () => {
    const s = stripCars(cars, src({ 2: { kind: "log", count: 2 } }, { 4: 5 }));
    expect(s.map(carWords)).toEqual(["Engine", "Flatbed: 🪵 Logs 2 of 3", "Hopper: empty", "Coach: 🧑 5 of 6 seats", "Caboose"]);
    expect(s.map(loadBadge)).toEqual(["", "🪵2", "", "🧑5", ""]);
    expect(carName("tanker")).toBe("Milk tank");
  });

  it("keys change only when a load does", () => {
    const a = stripKey(stripCars(cars, src({ 2: { kind: "log", count: 2 } })));
    expect(stripKey(stripCars(cars, src({ 2: { kind: "log", count: 2 } })))).toBe(a);
    expect(stripKey(stripCars(cars, src({ 2: { kind: "log", count: 3 } })))).not.toBe(a);
  });
});
