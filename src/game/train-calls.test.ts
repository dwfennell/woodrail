import { PerspectiveCamera } from "three";
import { describe, expect, it } from "vitest";
import type { ToyAudio } from "../audio/audio";
import { gridWithPlots } from "../landscape/grid";
import type { AppContext } from "./app-context";
import { TrainCalls } from "./train-calls";

/** What the trains and cranes make heard, with a town's depot in view (id 1), a yard's (2), and a town's off the screen (3). */
function set() {
  const heard: string[] = [];
  const audio = new Proxy({ touchedAt: 0 } as Record<string, unknown>, {
    get: (t, k: string) => t[k] ?? ((...a: unknown[]) => (k === "setDistance" || k === "setPlace" || k === "setEngine" ? k === "setDistance" || a[1] === 0 || heard.push(`${k} ${a[0]}`) : heard.push(k === "load" ? `load ${a[0]}` : k), true)),
  }) as unknown as ToyAudio;
  const depots: Record<number, { pieceId: number; craneAt: number; role: string }> = { 1: { pieceId: 0, craneAt: 0, role: "town" }, 2: { pieceId: 0, craneAt: 0, role: "yard" }, 3: { pieceId: 9000, craneAt: 0, role: "town" } };
  const events: unknown[] = [];
  const cargo: unknown[] = [];
  const trains: unknown[] = [];
  const game = {
    camera: new PerspectiveCamera(),
    controls: { target: { x: 0, y: 0, z: 0 } },
    eye: { sees: (x: number) => x < 5000, pixels: () => 40 },
    landscape: { grid: gridWithPlots(0, 0, 1, 1) },
    layout: { getPiece: (id: number) => ({ pose: { x: id, z: 0, heading: 0 } }) },
    props: { list: () => [], all: () => [], version: 0, values: () => [], [Symbol.iterator]: () => [][Symbol.iterator]() },
    trackVersion: 0,
    events,
    crossingsView: { closing: [] },
    paused: false,
    sim: {
      trains: () => trains,
      getTrain: () => ({ world: [{ x: 0, z: 0 }], bogies: [{ pieceId: 1 }], cars: [] }),
      ridingLifts: () => [],
      lookOf: () => "steam",
    },
    economy: { depot: (id: number) => depots[id], drainEvents: () => cargo.splice(0) },
  };
  const calls = new TrainCalls({ game, audio, hud: { toast() {} } } as unknown as AppContext);
  (calls as unknown as { whistles: { sync(): void; size: number } }).whistles.sync = () => {};
  return { heard, events, cargo, trains, game, frame: (now: number) => (calls.frame(now), heard.splice(0)) };
}

describe("what the trains and cranes make heard", () => {
  it("a delivery to a town in view: its load set down, and a note", () => {
    const s = set();
    s.frame(0);
    s.cargo.push({ kind: "unloaded", depotId: 1, cargo: "planks" });
    expect(s.frame(33)).toEqual(["load planks", "sold"]);
  });

  it("loading, or unloading at a yard, is only the load; off the screen, nothing", () => {
    const s = set();
    s.frame(0);
    s.cargo.push({ kind: "loaded", depotId: 1, cargo: "coal" }, { kind: "unloaded", depotId: 2, cargo: "log" }, { kind: "unloaded", depotId: 3, cargo: "bread" });
    expect(s.frame(33)).toEqual(["load coal", "load log"]);
  });

  it("cars couple, buffers bump, a derailed train crashes; one turning round is silent", () => {
    const s = set();
    s.frame(0);
    s.events.push({ kind: "coupled", trainId: 1 }, { kind: "buffer", trainId: 1 }, { kind: "derailed", trainId: 1 }, { kind: "turned", trainId: 1, newTrainId: 2 });
    expect(s.frame(33)).toEqual(["couple", "bump", "crash"]);
  });

  it("the background plays from the first frame, a running engine rolls, and a pause stops both", () => {
    const s = set();
    s.trains.push({ derailed: false, speed: 60, cars: [{ kind: "engine", lever: 1, id: 1 }], world: [{ x: 0, z: 0 }] });
    expect(s.frame(0)).toEqual(expect.arrayContaining(["setEngine steam", "setPlace meadow"]));
    s.game.paused = true;
    expect(s.frame(33)).toEqual([]);
  });
});
