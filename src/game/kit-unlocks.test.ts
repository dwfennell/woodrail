import { describe, expect, it } from "vitest";
import { CARGO } from "../economy/cargo";
import { appendPiece, connectorRef, isKit, isSecretKit, kitOf, KITS, type PieceTypeId } from "../track";
import { GAME_KIT_GROUPS, GAME_TRACK_KITS } from "../ui/tray-catalogue";
import { BLUEPRINTS } from "./blueprints";
import { craftNow, Crafting, lacking, workshopStock } from "./crafting";
import { Progress, inUse } from "./progress";
import { crateFor } from "./rewards";
import { ready, techOf, unlocksOf } from "./tech";
import { costText, isFree, isGift, isLooksOnly, pieceThing, ruleOf, THING_RULES, thingsFor, type ThingId } from "./things";
import { buildStarterWorld, syncIndustries } from "./world";

/** Game mode's railway kits and lineside furniture, by the blueprint that unlocks them: the table as decided. */
const UNLOCKS: Record<string, ThingId[]> = {
  // (A Signal is free once learned; its semaphore and colour-light looks are on its card, no kits of their own.)
  routes: ["piece:signal"],
  electricity: ["piece:depot-power"],
  wind: ["prop:mech-wind-turbine"],
  radio: ["prop:mech-radio-mast"],
  junctions: ["piece:switch-3way", "piece:crossing", "piece:crossing-45", "piece:crossover", "piece:split", "piece:wye", "piece:double-straight", "piece:double-curve", "piece:balloon-loop", "piece:balloon-loop-small"],
  "engine-shed": ["piece:kit-engine-shed", "piece:kit-water-tower", "piece:kit-coal-stage", "piece:kit-water-crane", "piece:kit-coaling-crane"],
  turntable: ["piece:kit-turntable", "piece:kit-roundhouse-segment", "piece:kit-transfer-table"],
  halts: ["piece:kit-country-halt", "piece:kit-mountain-station", "piece:kit-harbour-station", "piece:kit-platform-furnished"],
  scenery: [
    "piece:kit-castle-gate",
    "piece:kit-train-wash",
    "piece:kit-weighbridge",
    "car:cleaner",
    "prop:bldg-station-clock",
    "prop:mech-whistle-post",
  ],
  // Signal boxes and the Telegraph (tech tree 4): the box and lever frame moved here from the Scenery kit.
  "signal-boxes": ["prop:bldg-signal-box", "prop:mech-lever-frame"],
  telegraph: ["prop:mech-telegraph-pole"],
  // The crossing styles moved from Scenery kit to the Roads branch's Crossing gates (roads spec, decision 3).
  "road-crossings": ["prop:mech-level-crossing", "prop:mech-gated-crossing"],
  buses: ["prop:scene-bus-stop"],
  // Water transport (docs/superpowers/specs/2026-11-04-water-transport.md).
  barges: ["piece:kit-landing", "piece:kit-boatyard"],
  shipyards: ["piece:kit-shipyard"],
  ferry: ["piece:kit-ferry-slip"],
  lighthouse: ["prop:bldg-lighthouse"],
  // The rack's lookout halt (Mountain railway): the mountain station's chalet, on a hilltop.
  rack: ["piece:rack", "piece:rack-short", "piece:kit-lookout", "look:rack"],
  metro: ["piece:kit-metro-stop", "look:metro"],
  // Sandbox's kits brought into Game mode behind research (tech-tree spec step 2), looks only at first.
  "big-stations": ["piece:kit-two-platform-station", "piece:kit-grand-terminus"],
  "fun-track": ["piece:kit-train-lift", "piece:kit-loop-the-loop", "piece:kit-buffer-stop-lamp"],
  "fuel-stop": ["piece:kit-fuel-station"],
  "lift-bridge": ["piece:kit-lift-bridge"],
  observatory: ["piece:kit-observatory"],
  "loading-kits": ["piece:kit-log-loader", "piece:kit-grain-elevator", "piece:kit-drop-hopper", "piece:kit-goods-shed"],
  "big-cranes": ["piece:kit-gantry-crane", "piece:kit-magnet-crane", "piece:kit-harbour-crane", "piece:kit-cargo-conveyor", "piece:kit-tipping-dump", "piece:kit-coal-chute"],
};

/** The starter map with a workshop out of the first station's far end, holding `planks` (and `iron`). */
function withWorkshop(planks: number, iron = 0) {
  const w = buildStarterWorld();
  const station = w.stations.get(w.landscape.towns[0].id)!;
  const piece = appendPiece(w.layout, "depot-workshop", false, connectorRef(station, 0));
  syncIndustries(w);
  const d = w.economy.depotAtPiece(piece)!;
  d.piles[CARGO.planks.index] = planks;
  d.piles[CARGO.iron.index] = iron;
  return { w, d, piece };
}

const SIGNAL_SKINS: readonly string[] = ["kit-semaphore-signal", "kit-colour-light-signal", "kit-signal-gantry"];

describe("railway kits in Game mode", () => {
  it("each blueprint unlocks exactly its kits", () => {
    for (const [tech, things] of Object.entries(UNLOCKS)) expect(new Set(unlocksOf(tech)), tech).toEqual(new Set(things));
    // And no other blueprint unlocks a kit or furniture.
    // (Grand Central's kits are a grand project's gift, never researched: src/game/grand.ts.)
    const kits = (Object.keys(THING_RULES) as ThingId[]).filter((id) => !isGift(id) && (id.startsWith("prop:") || id === "car:cleaner" || (id.startsWith("piece:") && isKit(id.slice(6) as PieceTypeId))));
    for (const id of kits) expect(Object.keys(UNLOCKS), id).toContain(ruleOf(id)!.tech);
  });

  it("their blueprints are built now (no longer coming soon), on their tiers; the viaduct and the lift bridge too (tech tree 5)", () => {
    for (const id of Object.keys(UNLOCKS)) expect(techOf(id), id).toBeDefined();
    expect([techOf("routes")!.tier, techOf("junctions")!.tier, techOf("engine-shed")!.tier, techOf("turntable")!.tier, techOf("scenery")!.tier]).toEqual([2, 1, 2, 2, 1]);
    for (const id of ["viaduct", "lift-bridge"]) expect(techOf(id)!, id).toBeDefined();
    const halts = techOf("halts")!;
    expect([halts.branch, halts.needs]).toEqual(["passengers", ["passengers"]]);
    expect(BLUEPRINTS.filter((b) => b.id === "halts")).toHaveLength(1);
  });

  it("every Sandbox kit is in Game mode now, behind its blueprint, on a tray shelf", () => {
    const tray = new Set([GAME_TRACK_KITS, ...GAME_KIT_GROUPS].flatMap((g) => g.items.map((i) => (i.kind === "piece" ? i.type : ""))));
    for (const type of Object.keys(KITS) as PieceTypeId[]) {
      // (Grand Central: a grand project's gift, given as it's started, not learned; its first stage's kit on the shelf,
      // the later ones its kit retyped on the map: src/game/grand.ts. The Royal shed: the Royal Train's gift, on the
      // Railway shelf: src/game/royal.ts.)
      if (isGift(pieceThing(type))) {
        expect(tray.has(type), type).toBe(type === "kit-grand-central-1" || type === "kit-royal-shed");
        continue;
      }
      // (A secret's halt is the game's to lay, when the secret's found: never on the tray, src/game/secrets.ts.)
      if (isSecretKit(type)) {
        expect(tray.has(type), type).toBe(false);
        continue;
      }
      // (Not the signal skins: a Signal's styles now, signals spec §4, and not made or given in Game mode either: no
      // row. Old saves' pieces still load and work.)
      if (SIGNAL_SKINS.includes(type)) {
        expect(tray.has(type), type).toBe(false);
        expect(ruleOf(pieceThing(type)), type).toBeUndefined();
        continue;
      }
      expect(ruleOf(pieceThing(type))?.tech, type).toBeDefined();
      expect(tray.has(type), type).toBe(true);
    }
  });

  it("water transport's landing and ferry slip are depots in Game mode as in Sandbox", () => {
    for (const [type, role] of [["kit-landing", "landing"], ["kit-ferry-slip", "slip"], ["kit-boatyard", "boatyard"], ["kit-shipyard", "shipyard"]] as const) {
      for (const game of [true, false]) {
        const w = buildStarterWorld();
        const station = w.stations.get(w.landscape.towns[0].id)!;
        const piece = appendPiece(w.layout, type, false, connectorRef(station, 0));
        syncIndustries(w, game);
        expect(w.economy.depotAtPiece(piece)?.role, `${type} game ${game}`).toBe(role);
      }
    }
  });

  it("cargo loaders and unloaders are looks only in Game mode: no depot, so no endless heap and nothing vanishes", () => {
    // (Not water transport's landing and ferry slip: Game mode's own depots, see the next test.)
    const loaders = (Object.keys(KITS) as PieceTypeId[]).filter((t) => kitOf(t)!.depot && !["kit-landing", "kit-ferry-slip", "kit-boatyard", "kit-shipyard"].includes(t));
    expect(loaders).toHaveLength(10);
    for (const type of loaders) {
      for (const game of [true, false]) {
        const w = buildStarterWorld();
        const station = w.stations.get(w.landscape.towns[0].id)!;
        const piece = appendPiece(w.layout, type, false, connectorRef(station, 0));
        syncIndustries(w, game);
        expect(w.economy.depotAtPiece(piece), `${type} game ${game}`)[game ? "toBeUndefined" : "toBeDefined"]();
      }
    }
  });

  it("a kit not learned can't be taken out, nor ordered; learned, it can", () => {
    const { w } = withWorkshop(20);
    const p = Progress.fresh();
    for (const item of [{ kind: "piece" as const, type: "kit-water-tower" as PieceTypeId }, { kind: "prop" as const, asset: "mech-level-crossing" }, { kind: "train" as const, cars: ["cleaner" as const] }]) {
      const [id] = [...thingsFor(item).keys()];
      expect(p.knows(id), id).toBe(false);
      expect(p.short(w, thingsFor(item)), id).toBe(id);
      expect(p.hasAnother(w, item), id).toBe(false);
    }
    const crafting = new Crafting(p);
    crafting.order("piece:kit-water-tower");
    expect(p.orders).toEqual([]);
    p.learned.add("engine-shed");
    p.learned.add("road-crossings");
    expect(p.knows("piece:kit-water-tower")).toBe(true);
    crafting.order("piece:kit-water-tower");
    expect(p.orders).toEqual(["piece:kit-water-tower"]);
    // A crossing style, learned, is free: nothing to make, never short, not orderable.
    expect(p.short(w, thingsFor({ kind: "prop", asset: "mech-level-crossing" }))).toBeNull();
    crafting.order("prop:mech-level-crossing");
    expect(p.orders).toEqual(["piece:kit-water-tower"]);
  });

  it("made from the tray at the workshop for its planks (and iron), as any piece", () => {
    const p = Progress.fresh();
    for (const t of Object.keys(UNLOCKS)) p.learned.add(t);
    const cases: [ThingId, Record<string, number>][] = [
      ["piece:kit-water-tower", { planks: 4 }],
      ["piece:kit-engine-shed", { planks: 12 }],
      ["piece:kit-fuel-station", { planks: 5 }],
      ["piece:kit-turntable", { planks: 10 }],
      ["piece:kit-country-halt", { planks: 6 }],
      ["prop:bldg-signal-box", { planks: 4 }],
      ["car:cleaner", { planks: 3 }],
    ];
    for (const [id, cost] of cases) {
      const { w } = withWorkshop(20, 5);
      const before = p.owned.get(id) ?? 0;
      expect(lacking(w, p, new Map([[id, 1]])), id).toEqual(new Map([[id, 1]]));
      expect(craftNow(w, p, new Map([[id, 1]])), id).toBeNull();
      expect(p.owned.get(id), id).toBe(before + 1);
      expect(workshopStock(w).planks, id).toBe(20 - cost.planks);
      expect(workshopStock(w).iron ?? 0, id).toBe(5 - (cost.iron ?? 0));
    }
    expect(costText(ruleOf("prop:mech-wind-turbine")!)).toBe("4\uE000 2🔩 60🪙");
    // Short of planks: says so, takes nothing.
    const { w } = withWorkshop(3);
    expect(craftNow(w, p, new Map([["piece:kit-engine-shed", 1]]))).toEqual({ goods: { planks: 9 }, coins: 0 });
    expect(workshopStock(w).planks).toBe(3);
  });

  it("the crossing styles are free once learned, and never in a crate", () => {
    expect(isFree("prop:mech-level-crossing")).toBe(true);
    expect(isFree("prop:mech-gated-crossing")).toBe(true);
    expect(isFree("prop:bldg-signal-box")).toBe(false);
    const p = Progress.fresh();
    p.learned.add("carpentry");
    p.learned.add("scenery");
    p.learned.add("road-crossings");
    for (let k = 0; k < 50; k++) for (const [id] of crateFor(p, 3, Math.random)) expect(isFree(id), id).toBe(false);
  });

  it("furniture on the map counts against the toy box; a town's own buildings don't", () => {
    const w = buildStarterWorld();
    const before = inUse(w, "prop:bldg-signal-box");
    w.props.add("bldg-signal-box", { x: 0, z: 0, heading: 0, y: 0 });
    expect(inUse(w, "prop:bldg-signal-box")).toBe(before + 1);
    w.props.add("bldg-signal-box", { x: 100, z: 0, heading: 0, y: 0 }, undefined, { building: 1, town: 0 });
    expect(inUse(w, "prop:bldg-signal-box")).toBe(before + 1);
    const p = Progress.fresh();
    p.learned.add("scenery");
    p.add("prop:bldg-signal-box", before + 1);
    expect(p.available(w, "prop:bldg-signal-box")).toBe(0);
  });

  it("halts can be learned once passengers are, at the board's price", () => {
    const p = Progress.fresh();
    expect(ready(p, "halts")).toBe(false);
    p.learned.add("passengers");
    expect(ready(p, "halts")).toBe(true);
  });

  it("the caboose comes with Brake vans (after the tank engine), not Passengers", () => {
    const p = Progress.fresh();
    p.learned.add("passengers");
    expect(p.knows("car:caboose")).toBe(false);
    expect(ready(p, "brake-vans")).toBe(false);
    p.learned.add("tank");
    expect(ready(p, "brake-vans")).toBe(true);
    p.learned.add("brake-vans");
    expect(p.knows("car:caboose")).toBe(true);
  });

  it("the new kit blueprints: tiers, what they need, coins from tier 2", () => {
    const at = (id: string) => [techOf(id)!.tier, techOf(id)!.needs, techOf(id)!.research.coins ?? 0];
    expect(at("big-stations")).toEqual([2, ["stations"], 120]);
    expect(at("fun-track")).toEqual([1, ["bridges"], 0]);
    expect(at("fuel-stop")).toEqual([2, ["diesel"], 60]);
    expect(at("loading-kits")).toEqual([1, ["cranes1"], 0]);
    // (Tier 3: twice its row's 200, `TIER3_COINS`.)
    expect(at("big-cranes")).toEqual([3, ["cranes2", "mines"], 400]);
    expect(at("brake-vans")).toEqual([1, ["tank"], 0]);
  });
});

describe("feature audit 2026-11-29: nothing dead made, nothing looks-only given", () => {
  const everything = () => {
    const p = Progress.fresh();
    for (const b of BLUEPRINTS) p.learned.add(b.id);
    return p;
  };

  it("a Signal is free once learned: never made at the workshop, never short, never in a crate", () => {
    expect(isFree("piece:signal")).toBe(true);
    const { w } = withWorkshop(20);
    const p = Progress.fresh();
    expect(p.knows("piece:signal")).toBe(false);
    p.learned.add("routes");
    expect(p.short(w, thingsFor({ kind: "piece", type: "signal" }))).toBeNull();
    const crafting = new Crafting(p);
    crafting.order("piece:signal");
    expect(p.orders).toEqual([]);
  });

  it("no signal skin kit is made, ordered or given: they're a Signal's looks", () => {
    for (const t of SIGNAL_SKINS) expect(THING_RULES[pieceThing(t as PieceTypeId)], t).toBeUndefined();
    const p = everything();
    const crafting = new Crafting(p);
    for (const t of SIGNAL_SKINS) crafting.order(pieceThing(t as PieceTypeId));
    expect(p.orders).toEqual([]);
  });

  it("a growth crate holds only things that do something in Game mode: no looks-only kit, car or furniture", () => {
    const looks = (Object.keys(THING_RULES) as ThingId[]).filter((id) => isLooksOnly(id));
    // (The shed and roundhouse, the fun track's show pieces, the scenery kit's, the cleaner.)
    expect(new Set(looks)).toEqual(new Set(["piece:kit-engine-shed", "piece:kit-roundhouse-segment", "piece:kit-castle-gate", "piece:kit-train-wash", "piece:kit-weighbridge", "car:cleaner", "prop:bldg-station-clock", "prop:mech-whistle-post", "piece:kit-loop-the-loop", "piece:kit-buffer-stop-lamp"]));
    // (Not the engine services: they top engines up now. Not the turntable: it turns trains. Not the cargo machines:
    // yard machines, they speed a yard's crane.)
    for (const id of ["piece:kit-water-tower", "piece:kit-fuel-station", "piece:kit-turntable", "piece:kit-cargo-conveyor", "piece:kit-log-loader"] as ThingId[]) expect(isLooksOnly(id), id).toBe(false);
    const p = everything();
    const seen = new Set<ThingId>();
    for (let seed = 0; seed < 200; seed++) for (const [id] of crateFor(p, 4, rngOf(seed))) seen.add(id);
    for (const id of seen) {
      expect(isLooksOnly(id), id).toBe(false);
      expect(isFree(id), id).toBe(false);
    }
    // (Still plenty to give: the real pieces, cars and kits.)
    expect(seen.size).toBeGreaterThan(30);
    // Made at the workshop all the same: the player can still buy the looks.
    const { w } = withWorkshop(20);
    expect(craftNow(w, p, new Map([["piece:kit-goods-shed" as ThingId, 1]]))).toBeNull();
    expect(p.owned.get("piece:kit-goods-shed")).toBe(1);
  });

  it("an old save's toy box, orders and crate with signal skins and Signals in them load without them", () => {
    const p = Progress.fromJSON({
      owned: [["piece:kit-semaphore-signal", 2], ["piece:kit-colour-light-signal", 1], ["piece:kit-signal-gantry", 3], ["piece:signal", 4], ["piece:switch", 2]],
      learned: ["switches", "routes"],
      orders: ["piece:signal", "piece:kit-semaphore-signal", "piece:switch"],
      offers: [{ from: "Larkfield", level: 2, cards: [{ kind: "crate", things: [["piece:kit-signal-gantry", 2], ["piece:signal", 2], ["piece:switch", 2]] }, { kind: "coins", n: 40 }] }],
    });
    expect([...p.owned]).toEqual([["piece:switch", 2]]);
    expect(p.orders).toEqual(["piece:switch"]);
    expect(p.offers[0].cards).toEqual([{ kind: "crate", things: [["piece:switch", 2]] }, { kind: "coins", n: 40 }]);
    // And saved again, the same.
    expect(Progress.fromJSON(JSON.parse(JSON.stringify(p.toJSON()))).toJSON()).toEqual(p.toJSON());
  });
});

/** A small seeded random (mulberry32). */
function rngOf(seed: number): () => number {
  let a = seed + 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
