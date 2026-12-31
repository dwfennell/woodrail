import { describe, expect, it } from "vitest";
import { deserializeWorld, serializeWorld } from "./save";
import { HarbourTrade } from "../game/harbours";
import { syncIndustries } from "../game/world";
import { coastWorld, harbourSite } from "../game/harbours-testing";

describe("a harbour's standing order after an earlier industry is taken up", () => {
  it("stays with its harbour through a save", () => {
    const w = coastWorld();
    // An industry placed first (a lower depot id), then the harbour.
    const free = [...w.layout.pieceIds()].find((id) => !w.economy.depotAtPiece(id))!;
    const pose = w.layout.getPiece(free)!.pose;
    const school = w.layout.addPiece("depot-school", { x: pose.x + 3000, z: pose.z + 3000, heading: 0 });
    syncIndustries(w, true);
    const hid = w.layout.addPiece("depot-harbour", harbourSite(w));
    syncIndustries(w, true);
    const h = w.economy.depotAtPiece(hid)!;
    const s = w.economy.depotAtPiece(school)!;
    expect(s.id).toBeLessThan(h.id);
    const trade = new HarbourTrade();
    expect(trade.order(w.economy, h.id, "planks")).toBe(true);
    w.economy.gluts.set(h.id, { planks: 2 });
    w.layout.removePiece(school);
    w.economy.prune();
    const r = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))));
    if (!r.ok) throw new Error(r.error);
    const back = r.value.economy.depotAtPiece(hid)!;
    expect(r.value.economy.imports.get(back.id)).toEqual({ planks: 3 });
    expect(r.value.economy.gluts.get(back.id)).toEqual({ planks: 2 });
  });
});
