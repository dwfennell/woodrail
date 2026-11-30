import { describe, expect, it } from "vitest";
import { CARGO, type CargoKind } from "../economy";
import { deserializeWorld, newLoadReport, serializeWorld } from "../persist/save";
import { isWater } from "../landscape";
import { Fleet, mooring, waterAt, type Waters } from "./boats";
import { depotPoint, HarbourTrade, QUAY, type HarbourEvent } from "./harbours";
import { coastWorld, harbourSite, landingSite, RIVER_NOT_TO_SEA_SEED, seaWorld } from "./harbours-testing";
import { Progress } from "./progress";
import { syncIndustries, type World } from "./world";
import fixture from "../persist/fixtures/2026-11-30-seaport-keep-game.json?raw";

// Seaport control (spec docs/superpowers/specs/2026-11-30-seaport-control.md): what a harbour's boats export, and
// tugs calling at the harbour.

function harbourOn(w: World): number {
  const id = w.layout.addPiece("depot-harbour", harbourSite(w));
  syncIndustries(w, true);
  return w.economy.depotAtPiece(id)!.id;
}

function landingOn(w: World, region: number, from?: { x: number; z: number }, away = 0): number {
  const id = w.layout.addPiece("kit-landing", landingSite(w, region, from, away), 0);
  syncIndustries(w, true);
  return w.economy.depotAtPiece(id)!.id;
}

const pile = (w: World, depotId: number, k: CargoKind) => w.economy.depot(depotId)!.piles[CARGO[k].index];

/** Run the harbour's boats till one has sold (its "sold" event), or till none comes. */
function boatVisit(w: World, trade: HarbourTrade, p: Progress): HarbourEvent | null {
  for (let t = 0; t < 400; t++) for (const e of trade.update(w, p)) if (e.kind === "sold" || e.kind === "bought") return e.kind === "sold" ? e : null;
  return null;
}

describe("a harbour's exports", () => {
  it("boats leave goods marked Keep on the quay, and take them again once set back to export", () => {
    const w = coastWorld();
    const H = harbourOn(w);
    const d = w.economy.depot(H)!;
    d.piles[CARGO.planks.index] = 5;
    d.piles[CARGO.log.index] = 6;
    w.economy.setQuayKeep(H, "log", true);
    expect(w.economy.quayKeeps(d, "log")).toBe(true);
    const p = Progress.fresh();
    const trade = new HarbourTrade();
    const sold = boatVisit(w, trade, p);
    expect(sold?.kind === "sold" && sold.goods).toEqual({ planks: 5 });
    expect(pile(w, H, "log")).toBe(6);
    // Export again: the next boat takes them.
    w.economy.setQuayKeep(H, "log", false);
    const again = boatVisit(w, trade, p);
    expect(again?.kind === "sold" && again.goods).toEqual({ log: 6 });
    expect(pile(w, H, "log")).toBe(0);
  });

  it("only harbours keep goods, and never the post", () => {
    const w = coastWorld();
    const H = harbourOn(w);
    w.economy.setQuayKeep(H, "mail", true);
    expect(w.economy.depot(H)!.quayKeep).toBe(0);
    const town = w.economy.allDepots().find((x) => x.role === "town")!;
    w.economy.setQuayKeep(town.id, "log", true);
    expect(town.quayKeep).toBe(0);
  });

  it("are saved: kept goods come back kept, and an old save's harbour exports everything", () => {
    const w = coastWorld();
    const H = harbourOn(w);
    w.economy.setQuayKeep(H, "planks", true);
    w.economy.setQuayKeep(H, "fish", true);
    const json = JSON.stringify(serializeWorld(w));
    const back = deserializeWorld(JSON.parse(json));
    if (!back.ok) throw new Error(back.error);
    const d = back.value.economy.allDepots().find((x) => x.role === "harbour")!;
    expect(back.value.economy.quayKeeps(d, "planks")).toBe(true);
    expect(back.value.economy.quayKeeps(d, "fish")).toBe(true);
    expect(back.value.economy.quayKeeps(d, "log")).toBe(false);
    expect(JSON.stringify(serializeWorld(back.value))).toBe(json);
    // Without the field (a save from before it), nothing's kept; an unknown good is left out, and said.
    const old = JSON.parse(json);
    const entry = old.depots.find((x: { role: string }) => x.role === "harbour");
    entry.quayKeep = ["planks", "moonrock"];
    const report = newLoadReport();
    const odd = deserializeWorld(old, { report });
    if (!odd.ok) throw new Error(odd.error);
    expect(report.dropped["quay keeps"]).toBe(1);
    expect(odd.value.economy.quayKeeps(odd.value.economy.allDepots().find((x) => x.role === "harbour")!, "planks")).toBe(true);
    delete entry.quayKeep;
    const plain = deserializeWorld(old);
    if (!plain.ok) throw new Error(plain.error);
    expect(plain.value.economy.allDepots().find((x) => x.role === "harbour")!.quayKeep).toBe(0);
  });
});

describe("the seaport fixture (src/persist/fixtures/2026-11-30-seaport-keep-game.json)", () => {
  it("loads with its harbour's kept goods and a tug routed between a landing and the harbour, nothing dropped", () => {
    const report = newLoadReport();
    const r = deserializeWorld(JSON.parse(fixture), { report });
    if (!r.ok) throw new Error(r.error);
    expect(report).toEqual({ clamped: {}, dropped: {} });
    const e = r.value.economy;
    const h = e.allDepots().find((d) => d.role === "harbour")!;
    expect((["planks", "stone", "fish"] as const).every((k) => e.quayKeeps(h, k))).toBe(true);
    const [tug] = e.boats.values();
    expect(tug.stops.map((s) => e.depot(s.depotId)?.role)).toEqual(["landing", "harbour"]);
  });
});

describe("tugs at the seaport", () => {
  /** A harbour on the sea and a landing up the river that runs into it, a tug routed landing → harbour. */
  function setup() {
    const w = seaWorld();
    const H = harbourOn(w);
    const there = mooring(w as Waters, H)!;
    const sea = waterAt(w.landscape, there);
    expect(sea, "the harbour's quay is on the water").not.toBe(-1);
    const L = landingOn(w, sea, there, 1500);
    const fleet = new Fleet(() => w);
    const b = fleet.launch(L)!;
    return { w, H, L, fleet, b };
  }

  function sailTo(fleet: Fleet, boatId: number, depotId: number, limit = 3000): { dropped: number; picked: number } {
    for (let t = 0; t < limit; t++) for (const e of fleet.tick(1)) if (e.kind === "docked" && e.boatId === boatId && e.depotId === depotId) return e;
    throw new Error(`never docked at ${depotId}`);
  }

  it("reach the harbour from a river that runs into the sea, and tie up on the water clear of the quay's middle", () => {
    const { w, H, fleet, b } = setup();
    expect(fleet.addStop(b.id, H)).toBeNull();
    const m = mooring(w as Waters, H)!;
    const g = w.landscape.grid;
    expect(isWater(g.surface[g.cellAtWorld(m.x, m.z)])).toBe(true);
    // (Past an end of the quay: the visiting boat and the cargo ship tie up at its middle.)
    const piece = w.layout.getPiece(w.economy.depot(H)!.pieceId)!;
    const q = depotPoint(piece.pose, QUAY.t, QUAY.l);
    expect(Math.hypot(m.x - q.x, m.z - q.z)).toBeGreaterThan(150);
    expect(fleet.wayBetween(b.stops[0].depotId, H).way).not.toBeNull();
  });

  it("carry imports and kept goods up the river, drop goods for export, and leave the export goods alone", () => {
    const { w, H, L, fleet, b } = setup();
    expect(fleet.addStop(b.id, H)).toBeNull();
    b.barges = 3;
    const e = w.economy;
    const harbour = e.depot(H)!;
    // On the quay: fish a boat landed, planks a train left (kept), coal for export (harness shortcuts: piles written,
    // the e2e's player path brings them).
    e.land(harbour, "fish", 3);
    harbour.piles[CARGO.planks.index] = 4;
    e.setQuayKeep(H, "planks", true);
    harbour.piles[CARGO.coal.index] = 3;
    // At the landing: stone to send abroad.
    e.depot(L)!.piles[CARGO.stone.index] = 4;
    const delivered = e.boatDelivered;
    // The landing's stop set to Drop and pick up (its first stop starts as Only pick up): tapped twice on the card.
    fleet.cycleAction(b.id, 0);
    expect(fleet.cycleAction(b.id, 0)).toBe("both");
    // Off it goes from the landing, down to the quay: picks up the fish and the kept planks, not the coal (the boat's).
    sailTo(fleet, b.id, H);
    expect(b.load).toMatchObject({ fish: 3, planks: 4 });
    expect(b.load.coal ?? 0).toBe(0);
    expect(pile(w, H, "coal")).toBe(3);
    expect(e.landed.get(H)![CARGO.fish.index]).toBe(0);
    // The payoff, at the far end: delivered at the landing; and the stone loaded there for the sea.
    sailTo(fleet, b.id, L);
    expect(pile(w, L, "fish")).toBe(3);
    expect(pile(w, L, "planks")).toBe(4);
    expect(e.boatDelivered - delivered).toBe(3 + 4);
    expect(Object.fromEntries(Object.entries(b.load).filter(([, n]) => n))).toEqual({ stone: 4 });
    // Back at the quay it drops the stone, and the next boat sells it (and the coal).
    const atQuay = sailTo(fleet, b.id, H);
    expect(atQuay.dropped).toBe(4);
    expect(e.boatDelivered - delivered).toBe(3 + 4 + 4);
    const p = Progress.fresh();
    const sold = boatVisit(w, new HarbourTrade(), p);
    expect(sold?.kind === "sold" && sold.goods).toEqual({ stone: 4, coal: 2 });
  });

  it("don't hand back to the quay what they picked up there, whatever the stop says", () => {
    const { w, H, fleet, b } = setup();
    expect(fleet.addStop(b.id, H)).toBeNull();
    w.economy.land(w.economy.depot(H)!, "fish", 2);
    expect(fleet.serve(b, { depotId: H, action: "pick" })).toEqual({ dropped: 0, picked: 2 });
    expect(fleet.serve(b, { depotId: H, action: "drop" })).toEqual({ dropped: 0, picked: 0 });
    expect(b.load.fish).toBe(2);
  });

  it("can't call at a harbour whose sea no river of theirs runs into", () => {
    const w = seaWorld(RIVER_NOT_TO_SEA_SEED);
    const H = harbourOn(w);
    const L = landingOn(w, -1);
    expect(waterAt(w.landscape, mooring(w as Waters, H)!)).not.toBe(waterAt(w.landscape, mooring(w as Waters, L)!));
    const fleet = new Fleet(() => w);
    const b = fleet.launch(L)!;
    expect(fleet.addStop(b.id, H)).toMatch(/other water/);
  });
});
