import { msg } from "../i18n";
import { describe, expect, it } from "vitest";
import { CARGO } from "../economy/cargo";
import { encodeRoad, setRoadSquare } from "../roads";
import { appendPiece, connectorRef } from "../track";
import { FEAT_NONE, SURF_GRASS } from "../landscape";
import type { Hud } from "../ui/hud";
import type { Game } from "./game";
import type { Interaction } from "./interaction";
import type { GameMode } from "./modes";
import { GOALS, type Goal } from "./goals";
import { Progress } from "./progress";
import { ROAD_COINS, roadsOnMap } from "./road-box";
import { TrayGate } from "./tray-gate";
import { buildStarterWorld, syncIndustries, type World } from "./world";

const TURNBACK = { kind: "piece", type: "buffer-turnback", label: msg("Turnback") } as const;
const SWITCH = { kind: "piece", type: "switch", label: "Switch" } as const;

/** A tray gate over the starter map, with a HUD and an interaction that only record what they're told. */
function gate(mode: GameMode = "game", progress = Progress.fresh(), w: World = buildStarterWorld(), current: Goal | null = null) {
  const toasts: string[] = [];
  const calls: string[] = [];
  const hud = {
    toast: (text: string) => toasts.push(text),
    setCoins: () => calls.push("coins"),
    refreshTrayBadges: () => calls.push("badges"),
    trayPlaced: () => calls.push("placed"),
  } as unknown as Hud;
  const interaction = {} as Interaction;
  const game = { world: w, landscape: w.landscape } as unknown as Game;
  const g = new TrayGate({
    game,
    hud,
    interaction,
    audio: {} as never,
    progress: () => progress,
    mode: () => mode,
    scheduleSave: () => calls.push("save"),
    currentGoal: () => current,
    canLandscape: () => false,
    setBoardOpen: () => {},
    showWorkshop: () => calls.push("workshop"),
  });
  return { g, w, progress, toasts, calls, interaction };
}

/** The starter map with a workshop by the first station, holding `planks`. */
function withWorkshop(planks: number): World {
  const w = buildStarterWorld();
  const station = w.stations.get(w.landscape.towns[0].id)!;
  const piece = appendPiece(w.layout, "depot-workshop", false, connectorRef(station, 0));
  syncIndustries(w);
  w.economy.depotAtPiece(piece)!.piles[CARGO.planks.index] = planks;
  return w;
}

describe("the tray's gate", () => {
  it("lets everything out in Sandbox, free, with no badges or locks", () => {
    const { g, toasts } = gate("sandbox");
    expect(g.allowed(SWITCH)).toBe(true);
    expect(g.lockOf(SWITCH)).toBeNull();
    expect(toasts).toEqual([]);
  });

  it("sets the interaction's tray hooks as it's made", () => {
    const { interaction } = gate();
    expect(interaction.trayAllowed).toBeTypeOf("function");
    expect(interaction.trayCanCarry).toBeTypeOf("function");
    expect(interaction.trayHas).toBeTypeOf("function");
    expect(interaction.onTrayPieceDropped).toBeTypeOf("function");
    expect(interaction.onTrayTrainDropped).toBeTypeOf("function");
  });

  it("keeps a piece not learned yet locked, says how to unlock it, and badges it Locked", () => {
    const { g, toasts } = gate();
    expect(g.lockOf(SWITCH)).toEqual({ tech: "switches", label: "Switch" });
    expect(g.allowed(SWITCH)).toBe(false);
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatch(/^Switch: /);
    expect(g.badge(SWITCH)).toEqual({ text: "Locked", empty: true, locked: true });
  });

  it("lets out what's in the toy box, saying nothing, and counts what's left on the badge", () => {
    const { g, w, progress, toasts } = gate();
    const left = progress.available(w, "piece:buffer-turnback");
    expect(left).toBeGreaterThan(0);
    expect(g.allowed(TURNBACK)).toBe(true);
    expect(toasts).toEqual([]);
    expect(g.badge(TURNBACK)).toEqual({ text: String(left), empty: false });
  });

  it("rings the tile the current goal asks to place, and only that one (QA P4)", () => {
    const WORKSHOP = { kind: "piece", type: "depot-workshop", label: "Workshop" } as const;
    const placeWorkshop = GOALS.find((g) => g.id === "place-workshop")!;
    expect(gate("game", Progress.fresh(), buildStarterWorld(), placeWorkshop).g.badge(WORKSHOP)).toMatchObject({ attention: true });
    expect(gate().g.badge(WORKSHOP)).not.toHaveProperty("attention");
  });

  it("with none left and no workshop, says to place one", () => {
    const progress = Progress.fresh();
    progress.owned.set("piece:buffer-turnback", 0);
    const { g, toasts } = gate("game", progress);
    expect(g.allowed(TURNBACK)).toBe(false);
    expect(toasts).toEqual(["No turnback left. Place your workshop (Industries tab) to make more"]);
    expect(g.badge(TURNBACK)).toMatchObject({ text: "0", empty: true });
  });

  it("makes a piece on the spot at the workshop, and gives it back if it isn't put down", () => {
    const progress = Progress.fresh();
    progress.owned.set("piece:buffer-turnback", 0);
    const { g, w, toasts, calls, interaction } = gate("game", progress, withWorkshop(5));
    // (Only asking: nothing's made.)
    expect(g.allowed(TURNBACK, false)).toBe(true);
    expect(progress.owned.get("piece:buffer-turnback")).toBe(0);
    // The badge says what one costs.
    expect(g.badge(TURNBACK)).toMatchObject({ empty: false, craft: true });
    expect(g.allowed(TURNBACK)).toBe(true);
    expect(progress.available(w, "piece:buffer-turnback")).toBe(1);
    expect(calls).toEqual(["coins", "badges", "workshop", "save"]);
    // Let go off the track: given back, and said so.
    interaction.onTrayPieceDropped!(false);
    expect(progress.available(w, "piece:buffer-turnback")).toBe(0);
    expect(toasts).toHaveLength(1);
    // Made again and put down: what was made is said.
    expect(g.allowed(TURNBACK)).toBe(true);
    interaction.onTrayPieceDropped!(true);
    expect(toasts[1]).toMatch(/^Made a turnback: /);
    // (Settled: a second drop says nothing.)
    interaction.onTrayPieceDropped!(true);
    expect(toasts).toHaveLength(2);
  });

  it("buys the road squares beyond the box as they go down, and refuses those it can't pay for", () => {
    const { g, w, progress, toasts } = gate();
    progress.coverRoads(roadsOnMap(w.landscape.grid));
    const owned = progress.roads;
    progress.coins = 1000;
    // Two squares of road laid on open grass (as lanes): bought as they go down.
    const grid = w.landscape.grid;
    const open = [...grid.road.keys()].filter((i) => grid.road[i] === 0 && grid.surface[i] === SURF_GRASS && grid.feature[i] === FEAT_NONE).slice(0, 2);
    for (const i of open) setRoadSquare(grid, i, encodeRoad("straight", 0));
    grid.touch();
    expect(roadsOnMap(grid)).toBe(owned + 2);
    expect(g.roadRefusal(1)).toBeNull();
    g.settleRoads();
    expect(progress.roads).toBe(owned + 2);
    expect(progress.coins).toBe(1000 - 2 * ROAD_COINS);
    expect(toasts).toEqual([`Laid 2 squares of road: ${2 * ROAD_COINS}🪙`]);
    // (None beyond the box now: nothing more to buy.)
    g.settleRoads();
    expect(toasts).toHaveLength(1);
    progress.coins = 0;
    expect(g.roadRefusal(1)).not.toBeNull();
  });

  it("asks the toy box whether another waits at a drawn line's end, only in Game mode", () => {
    const progress = Progress.fresh();
    progress.owned.set("piece:buffer-turnback", 0);
    expect(gate("game", progress).interaction.trayHas!(TURNBACK)).toBe(false);
    expect(gate("sandbox", progress).interaction.trayHas!(TURNBACK)).toBe(true);
  });
});
