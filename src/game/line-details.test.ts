import { describe, expect, it } from "vitest";
import { lapWords, lineSummary, shortCount, waitingWords, whereWords } from "./line-details";

describe("line details summary", () => {
  it("counts trains and stops, a round trip, what it carried and earned", () => {
    const s = lineSummary({ trains: 2, stops: 5, lapSeconds: 150, loads: 18, people: 0, coins: 1240, health: "moving" });
    expect(s.tiles.map((t) => [t.key, t.value, t.label])).toEqual([
      ["trains", "2", "trains"],
      ["stops", "5", "stops"],
      ["lap", "2½ min", "round trip"],
      ["carried", "18", "loads a month"],
      ["earned", "🪙 1.2k", "a month"],
    ]);
    expect(s.words).toBe("Running well");
    expect(s.why).toBe("");
    expect(s.empty).toBe(false);
  });

  it("says why a line isn't healthy, from its first train that isn't moving", () => {
    const s = lineSummary({ trains: 1, stops: 3, lapSeconds: 0, loads: 0, people: 0, coins: 0, health: "stuck", worst: { name: "Conker", status: "Off the track: needs the crane" } });
    expect(s.words).toBe("Stuck: needs you");
    expect(s.why).toBe("Conker: off the track: needs the crane");
    expect(s.tiles.find((t) => t.key === "lap")).toEqual({ key: "lap", value: "–", label: "round trip: not yet" });
  });

  it("an empty line says so plainly, with only its trains and stops", () => {
    const s = lineSummary({ trains: 0, stops: 6, lapSeconds: 0, loads: 0, people: 0, coins: 0, health: "none" });
    expect(s.empty).toBe(true);
    expect(s.words).toBe("No train runs it yet");
    expect(s.tiles.map((t) => `${t.value} ${t.label}`)).toEqual(["0 trains", "6 stops"]);
  });

  it("riders count beside goods", () => {
    expect(lineSummary({ trains: 1, stops: 2, lapSeconds: 40, loads: 3, people: 7, coins: 20, health: "moving" }).tiles[3].value).toBe("3 · 🧑 7");
    const coaches = lineSummary({ trains: 1, stops: 2, lapSeconds: 40, loads: 0, people: 7, coins: 20, health: "moving" }).tiles[3];
    expect([coaches.value, coaches.label]).toEqual(["🧑 7", "riders a month"]);
  });

  it("puts times, counts, places and waiting goods in words", () => {
    expect([lapWords(0), lapWords(42), lapWords(61), lapWords(120), lapWords(200)]).toEqual(["", "40 s", "60 s", "2 min", "3½ min"]);
    expect([shortCount(950), shortCount(1240), shortCount(12500)]).toEqual(["950", "1.2k", "13k"]);
    expect([whereWords("Sawmill 2", true), whereWords("Sawmill 2", false), whereWords("", false)]).toEqual(["At Sawmill 2", "To Sawmill 2", ""]);
    expect(waitingWords([{ icon: "🪵", n: 12 }, { icon: "🪨", n: 0 }], 4)).toBe("🪵 12 · 🧑 4");
    expect(waitingWords([], 0)).toBe("");
  });
});
