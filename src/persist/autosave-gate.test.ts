import { describe, expect, it } from "vitest";
import { AutosaveGate, autosaveKey } from "./autosave-gate";

// The 5 s autosave writes only when something changed (AGENTS.md: "no saving what hasn't changed"; report P2).
const parts = { mode: "game", slot: "g1", ticks: 100, clock: 50.5, paused: true, revision: 7, progress: '{"coins":10}' };
const sim = {};

describe("AutosaveGate", () => {
  it("the first autosave writes; then, paused and idle, none does", () => {
    const gate = new AutosaveGate();
    const key = autosaveKey(parts);
    expect(gate.due(key, sim)).toBe(true);
    gate.saved(key, sim);
    for (let i = 0; i < 10; i++) expect(gate.due(autosaveKey(parts), sim)).toBe(false);
  });
  it("writes again when the sim ran, the clock or pause moved, the track or progress changed, or another game or mode is open", () => {
    const changed = [{ ticks: 101 }, { clock: 50.6 }, { paused: false }, { revision: 8 }, { slot: "g2" }, { slot: null }, { mode: "sandbox" }, { progress: '{"coins":65}' }];
    for (const c of changed) {
      const gate = new AutosaveGate();
      gate.saved(autosaveKey(parts), sim);
      expect(gate.due(autosaveKey({ ...parts, ...c }), sim), JSON.stringify(c)).toBe(true);
    }
  });
  it("writes again when a save is asked for (touch) or a new world's sim is in play", () => {
    const gate = new AutosaveGate();
    const key = autosaveKey(parts);
    gate.saved(key, sim);
    gate.touch();
    expect(gate.due(key, sim)).toBe(true);
    gate.saved(key, sim);
    expect(gate.due(key, {})).toBe(true);
  });
});
