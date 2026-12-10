import { describe, expect, it } from "vitest";
import { Economy } from "../economy";
import { Sim } from "../sim";
import { Layout } from "../track";
import { callsAt, pegKey, pegRow } from "./line-pegs";
import { createLine, deleteLine, editLine, editLineById, joinLine, LINE_COLOURS, recolourLine, renameLine, restoreLines, snapshotLines, stopLine } from "./lines";

/** An economy with three depots on a straight line, and two engines. */
function world() {
  const layout = new Layout();
  const ids = (["depot-forest", "straight-216", "depot-sawmill", "straight-216", "station"] as const).map((t, i) => layout.addPiece(t, { x: i * 216, z: 0, heading: 0 }));
  const sim = new Sim(layout);
  const economy = new Economy(layout, sim);
  const forest = economy.addDepot("forest", ids[0], 0).id;
  const mill = economy.addDepot("sawmill", ids[2], 0).id;
  const town = economy.addDepot("town", ids[4], 0).id;
  const engines = [1, 3].map((p) => {
    const r = sim.addTrain(["engine"], { pieceId: ids[p], pathIndex: 0, reversed: false, s: 100 });
    if (r.kind !== "placed") throw new Error();
    return sim.getTrain(r.trainId)!.cars[0].id;
  });
  return { economy, engines, forest, mill, town };
}

const colours = (w: ReturnType<typeof world>, depot: number) => callsAt(w.economy).get(depot)?.map((l) => l.colour) ?? [];

describe("line pegs: which lines call where", () => {
  it("a line with a train calls at each of its stops once; a via doesn't count; a stop on no line has none", () => {
    const w = world();
    editLine(w.economy, w.engines[0], (s) => s.push({ depotId: w.forest, action: "auto" }, { depotId: w.town, action: "auto", via: [99] }, { depotId: w.forest, action: "drop" }));
    expect(colours(w, w.forest)).toEqual([LINE_COLOURS[0].colour]);
    expect(colours(w, w.town)).toEqual([LINE_COLOURS[0].colour]);
    expect(colours(w, w.mill)).toEqual([]);
    expect(callsAt(w.economy).get(w.town)![0]).toMatchObject({ name: "Red line" });
  });

  it("a line with no train has no peg: it shows when the first train goes on, and goes when the last is taken off", () => {
    const w = world();
    const line = createLine(w.economy, [
      { depotId: w.forest, action: "auto" },
      { depotId: w.town, action: "auto" },
    ]);
    expect(colours(w, w.town)).toEqual([]);
    joinLine(w.economy, w.engines[0], line.id);
    expect(colours(w, w.town)).toEqual([line.colour]);
    stopLine(w.economy, w.engines[0]);
    expect(colours(w, w.town)).toEqual([]);
  });

  it("lines are listed by id (the order they were made), one peg each, two of one colour as two", () => {
    const w = world();
    const second = createLine(w.economy, [{ depotId: w.town, action: "auto" }], LINE_COLOURS[1], 7);
    const first = createLine(w.economy, [{ depotId: w.town, action: "auto" }], LINE_COLOURS[1], 3);
    joinLine(w.economy, w.engines[0], second.id);
    joinLine(w.economy, w.engines[1], first.id);
    expect(callsAt(w.economy).get(w.town)!.map((l) => l.id)).toEqual([3, 7]);
    expect(colours(w, w.town)).toEqual([LINE_COLOURS[1].colour, LINE_COLOURS[1].colour]);
  });

  it("linesVersion moves on every change a peg can show (stops, colour, name, trains, deletion, undo), and not otherwise", () => {
    const w = world();
    const e = w.economy;
    const seen = new Set<number>([e.linesVersion]);
    const changed = (what: string) => {
      expect(seen.has(e.linesVersion), what).toBe(false);
      seen.add(e.linesVersion);
    };
    const line = editLine(e, w.engines[0], (s) => s.push({ depotId: w.forest, action: "auto" }))!;
    changed("made");
    const before = snapshotLines(e);
    editLineById(e, line.id, (s) => s.push({ depotId: w.town, action: "auto" }));
    changed("a stop added");
    recolourLine(e, line.id, LINE_COLOURS[3].colour);
    changed("recoloured");
    renameLine(e, line.id, "Timber");
    changed("renamed");
    joinLine(e, w.engines[1], line.id);
    changed("a train joined");
    restoreLines(e, before, snapshotLines(e));
    changed("undone");
    const v = e.linesVersion;
    callsAt(e);
    e.routeOf(w.engines[0]);
    expect(e.linesVersion, "reading changes nothing").toBe(v);
    deleteLine(e, line.id);
    changed("deleted");
  });
});

describe("line pegs: the row drawn", () => {
  const c = ["a", "b", "c", "d", "e", "f", "g", "h", "i"].map((x) => `#${x}${x}${x}`);
  it("shows every peg that fits, else the first max - 1 and +N for the rest", () => {
    expect(pegRow([], 5)).toEqual({ colours: [], more: 0 });
    expect(pegRow(c.slice(0, 1), 5)).toEqual({ colours: c.slice(0, 1), more: 0 });
    expect(pegRow(c.slice(0, 5), 5)).toEqual({ colours: c.slice(0, 5), more: 0 });
    expect(pegRow(c.slice(0, 6), 5)).toEqual({ colours: c.slice(0, 4), more: 2 });
    expect(pegRow(c, 5)).toEqual({ colours: c.slice(0, 4), more: 5 });
    expect(pegRow(c.slice(0, 5), 4)).toEqual({ colours: c.slice(0, 3), more: 2 });
    expect(pegRow(c.slice(0, 4), 3)).toEqual({ colours: c.slice(0, 2), more: 2 });
  });

  it("two rows drawn the same have one key; none is empty", () => {
    expect(pegKey(pegRow(c.slice(0, 2), 5))).toBe(pegKey({ colours: c.slice(0, 2), more: 0 }));
    expect(pegKey(pegRow(c.slice(0, 2), 5))).not.toBe(pegKey(pegRow(c.slice(1, 3), 5)));
    expect(pegKey(null)).toBe("");
    expect(pegKey(pegRow([], 5))).toBe("");
  });
});
