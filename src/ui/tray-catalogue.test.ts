import { msg } from "../i18n";
import { SIGNAL_SKIN_ASSETS } from "../catalogue/shelves";
import { describe, expect, it } from "vitest";
import { isGift, ruleOf, THING_RULES, type ThingId } from "../game/things";
import { isKit, kitForAsset, kitOf, KITS, type PieceTypeId } from "../track";
import { DEFAULT_FAVOURITES, favouriteItems, GAME_INDUSTRY_TAB, INDUSTRY_GROUPS, INDUSTRY_ITEMS, propGroups, shelfOf, shelfItem, shownGroups, SIGNAL_ITEM, toggleFavourite, TRAY_TABS, trayKey, trayTabs, type TrayGroup, type TrayItem } from "./tray-catalogue";

describe("tray tabs", () => {
  it("Game mode shows the railway: track (bridges included), trains, industries and roads", () => {
    expect(trayTabs("game").map((t) => t.id)).toEqual(["track", "trains", "industries", "roads"]);
    // (Roads only once its blueprint is learned: the HUD shows a tab with `gameTech` in Game mode once it is.)
    expect(trayTabs("game").filter((t) => t.gameTech).map((t) => [t.id, t.gameTech])).toEqual([["roads", "roads"]]);
    expect(trayTabs("game")[0].props).toBeUndefined();
    // Props only as Game mode's furniture (hidden till learned), on the Industries tab.
    for (const tab of trayTabs("game")) for (const g of tab.groups) for (const item of g.items) if (item.kind === "prop") expect([tab.id, item.unlearned], item.asset).toEqual(["industries", "hide"]);
  });

  it("every shelf has items, and no item is on two shelves of one tab", () => {
    for (const tab of TRAY_TABS) {
      const keys = tab.groups.flatMap((g) => g.items.map(trayKey));
      for (const g of tab.groups) expect(g.items.length, `${tab.id}/${g.label}`).toBeGreaterThan(0);
      expect(new Set(keys).size, tab.id).toBe(keys.length);
    }
  });

  it("bridges are a shelf of the Track tab", () => {
    const track = TRAY_TABS.find((t) => t.id === "track")!;
    expect(track.groups.find((g) => g.label === "Bridges")!.items.map(trayKey)).toEqual(["piece:bridge", "piece:bridge-curve", "piece:viaduct", "piece:underpass", "piece:tunnel-mouth-short", "piece:tunnel-mouth"]);
    expect(TRAY_TABS.some((t) => t.id === "bridges")).toBe(false);
  });
});

describe("tray favourites", () => {
  const track = TRAY_TABS.find((t) => t.id === "track")!;
  const trains = TRAY_TABS.find((t) => t.id === "trains")!;

  it("the defaults are all pieces on the Track tab, in order", () => {
    expect(favouriteItems(DEFAULT_FAVOURITES, track.groups).map(trayKey)).toEqual([...DEFAULT_FAVOURITES]);
  });

  it("a tab shows only its own favourites, in the order they were picked", () => {
    const keys = ["train:Engine", "piece:curve-large", "piece:switch", "nope"];
    expect(favouriteItems(keys, track.groups).map(trayKey)).toEqual(["piece:curve-large", "piece:switch"]);
    expect(favouriteItems(keys, trains.groups).map(trayKey)).toEqual(["train:Engine"]);
  });

  it("toggling adds at the end, or takes off", () => {
    expect(toggleFavourite(["a", "b"], "c")).toEqual(["a", "b", "c"]);
    expect(toggleFavourite(["a", "b", "c"], "b")).toEqual(["a", "c"]);
  });
});

describe("kit pieces on the catalogue shelves (Sandbox)", () => {
  it("the furnished platform on Buildings → Railway comes out as a piece (the kit), where the prop was", async () => {
    const buildings = TRAY_TABS.find((t) => t.id === "buildings")!;
    expect(buildings.modes).toEqual(["sandbox"]);
    const railway = buildings.props!.find((s) => s.label === "Railway")!;
    const groups = await propGroups([railway]);
    const items = groups[0].items;
    const kit = items.find((x) => x.kind === "piece" && x.type === "kit-platform-furnished")!;
    expect(kit).toEqual({ kind: "piece", type: "kit-platform-furnished", label: "Busy platform" }); // (its tray name: the catalogue's is too long for a tile)
    expect(trayKey(kit)).toBe("piece:kit-platform-furnished");
    // In the prop's place on the shelf.
    expect(items.length).toBe(railway.assets.length);
    expect(items.indexOf(kit)).toBe(railway.assets.indexOf(KITS["kit-platform-furnished"].asset));
    // The rest of the shelf is still props.
    expect(items.filter((x) => x.kind === "piece")).toHaveLength(railway.assets.filter((a) => kitForAsset(a)).length);
    expect(shelfItem("bldg-signal-box", msg("Signal box"))).toEqual({ kind: "prop", asset: "bldg-signal-box", label: "Signal box" });
  });

  it("Game mode has no catalogue shelves: its kits are on its own shelves, each one with its blueprint", () => {
    for (const tab of trayTabs("game")) {
      expect(tab.props).toBeUndefined();
      for (const g of tab.groups)
        for (const item of g.items) {
          if (!(item.kind === "piece" && isKit(item.type)) && item.kind !== "prop") continue;
          // Hidden till learned, and made at the workshop like any piece.
          expect(item.unlearned, trayKey(item)).toBe("hide");
          // (Or a gift: Grand Central's, given by a grand project, never made or learned.)
          expect(ruleOf(trayKey(item) as ThingId)?.tech || isGift(trayKey(item) as ThingId), trayKey(item)).toBeTruthy();
        }
    }
  });

  it("Sandbox's trays: no Game shelves (its Industries tab has only industries), every kit on its catalogue shelf", () => {
    const sandbox = trayTabs("sandbox");
    expect(sandbox.map((t) => t.id)).toEqual(["track", "trains", "industries", "buildings", "nature", "town", "vehicles", "life", "machines", "roads", "land"]);
    const track = sandbox.find((t) => t.id === "track")!;
    expect(track.groups.map((g) => g.label)).toEqual(["Straight", "Curve", "Switch", "Signals", "Ups & downs", "Ends", "Bridges"]);
    // The Signal on a shelf of its own, first there (the user found it "very tucked away" at the end of Switch).
    expect(track.groups.find((g) => g.label === "Signals")!.items[0]).toBe(SIGNAL_ITEM);
    expect(track.groups.find((g) => g.label === "Switch")!.items).not.toContain(SIGNAL_ITEM);
    for (const tab of sandbox) for (const g of tab.groups) for (const item of g.items) expect(item.kind === "piece" && isKit(item.type), `${tab.id}/${g.label}`).toBe(false);
    // Every kit is offered on a catalogue shelf.
    const shelved = new Set(sandbox.flatMap((t) => t.props ?? []).flatMap((s) => s.assets));
    for (const k of Object.values(KITS)) expect(shelved.has(k.asset), k.asset).toBe(!SIGNAL_SKIN_ASSETS.includes(k.asset));
  });
});

describe("Game mode's railway kits on the tray", () => {
  const game = trayTabs("game");
  const tab = (id: string) => game.find((t) => t.id === id)!;
  const keys = (g: TrayGroup) => g.items.map(trayKey);

  it("track kits on the Track tab, buildings and services on the Industries tab's shelves, by what they're for", () => {
    expect(keys(tab("track").groups.find((g) => g.label === "Railway kit")!)).toEqual(["piece:kit-turntable", "piece:kit-transfer-table", "piece:kit-train-lift", "piece:kit-lift-bridge", "piece:kit-loop-the-loop", "piece:kit-buffer-stop-lamp"]);
    // (Spec 2026-12-01-tray-shelves.md: the industries by what they make, then the railway's buildings, most used first.)
    expect(tab("industries").groups.map((g) => g.label)).toEqual(["Wood & crafts", "Farms & food", "Mines & works", "Town & power", "Stations", "Loading", "Engine sheds", "Sea & air", "Signal boxes", "Scenery"]);
    // Every stop on one shelf: the halts, the big stations and gifts, and the bus stop.
    expect(keys(tab("industries").groups.find((g) => g.label === "Stations")!)).toEqual([
      "piece:kit-country-halt",
      "piece:kit-platform-furnished",
      "piece:kit-mountain-station",
      "piece:kit-harbour-station",
      "piece:kit-two-platform-station",
      "piece:kit-grand-terminus",
      "piece:kit-grand-central-1",
      "piece:kit-royal-shed",
      "piece:kit-lookout",
      "piece:kit-observatory",
      "piece:kit-metro-stop",
      "prop:scene-bus-stop",
    ]);
  });

  it("every shelf of the Industries tab says what it's for, in a line short enough for a phone's tip", () => {
    for (const g of tab("industries").groups) {
      expect(g.hint, g.label).toBeTruthy();
      expect(g.hint!.length, g.label).toBeLessThanOrEqual(90);
      // (A name short enough for a tile: two lines of a 70 px tile.)
      expect(g.label.length, g.label).toBeLessThanOrEqual(14);
    }
  });

  it("every industry (depot) is on the tab once, and shelfOf finds each item's shelf", () => {
    const depots = Object.keys(THING_RULES).filter((id) => id.startsWith("piece:depot-"));
    expect(INDUSTRY_ITEMS.filter((i) => i.kind === "piece").map(trayKey).sort()).toEqual(depots.sort());
    for (const g of GAME_INDUSTRY_TAB) for (const item of g.items) expect(shelfOf(trayKey(item)), trayKey(item)).toBe(g.label);
    expect(shelfOf("piece:depot-school")).toBe("Town & power");
    expect(shelfOf("piece:kit-grand-central-1")).toBe("Stations");
    expect(shelfOf("piece:straight-216")).toBeUndefined();
  });

  it("the cargo loaders and unloaders (the goods shed among them) are on the Loading shelf, as yard machines", () => {
    const loading = keys(tab("industries").groups.find((g) => g.label === "Loading")!);
    // (Water transport's landing, boatyard, shipyard and ferry slip are real depots in Game mode: on Sea & air.)
    const sea = keys(tab("industries").groups.find((g) => g.label === "Sea & air")!);
    for (const id of Object.keys(THING_RULES)) if (id.startsWith("piece:kit-") && kitOf(id.slice(6) as PieceTypeId)?.depot) expect(["piece:kit-landing", "piece:kit-ferry-slip", "piece:kit-boatyard", "piece:kit-shipyard"].includes(id) ? sea : loading, id).toContain(id);
    expect(loading).toContain("piece:kit-goods-shed");
  });

  it("a new player's tray: shelves with nothing learned stay off it, so the tab opens straight onto the workshop's", () => {
    // A new game knows the workshop and the school (no blueprint), nothing else.
    const start = new Set(["piece:depot-workshop", "piece:depot-school"]);
    const fresh = (i: TrayItem) => start.has(trayKey(i));
    const industries = shownGroups(tab("industries").groups, fresh);
    expect(industries.map((g) => g.label)).toEqual(["Town & power"]);
    // With its Locked ones (less the wind turbine and the radio mast: hidden till learned).
    expect(industries[0].items.map(trayKey)).toEqual(["piece:depot-workshop", "piece:depot-school", "piece:depot-postoffice", "piece:depot-power"]);
    const nothing = () => false;
    // (Landscaping's Raise and Lower show Locked from the start, so the tools can be found: not a kit shelf.)
    expect(shownGroups(tab("track").groups, nothing).map((g) => g.label)).toEqual(["Straight", "Curve", "Switch", "Signals", "Ups & downs", "Landscaping", "Ends", "Bridges"]);
    // Pieces not learned yet that aren't kits still show (Locked), as before.
    expect(shownGroups(tab("track").groups, nothing).flatMap(keys)).toContain("piece:switch");
    expect(shownGroups(tab("trains").groups, nothing).flatMap(keys)).not.toContain("train:Track cleaner");
    // Learned: there they are. Harvesters: Wood & crafts, its Locked ones with it.
    const some = (i: TrayItem) => fresh(i) || ["piece:kit-water-tower", "piece:depot-forest"].includes(trayKey(i));
    expect(shownGroups(tab("industries").groups, some).map((g) => [g.label, g.items.length])).toEqual([
      ["Wood & crafts", INDUSTRY_GROUPS[0].items.length],
      ["Town & power", 4],
      ["Engine sheds", 1],
    ]);
  });
});

describe("the industry shelves in Game mode (QA 2026-11-05 #7)", () => {
  const tab = (id: string) => trayTabs("game").find((t) => t.id === id)!;
  it("show what's learned first, then the Locked ones, each in the shelf's own order", () => {
    const learned = new Set(["piece:depot-workshop", "piece:depot-oilwell", "piece:depot-waterpump"]);
    const known = (i: TrayItem) => learned.has(trayKey(i));
    const shelf = shownGroups(tab("industries").groups, known).find((g) => g.label === "Mines & works")!;
    const mines = INDUSTRY_GROUPS.find((g) => g.label === "Mines & works")!;
    expect(shelf.items.slice(0, 2).map(trayKey)).toEqual(["piece:depot-oilwell", "piece:depot-waterpump"]);
    expect(shelf.items).toHaveLength(mines.items.length);
    expect(shelf.items.slice(2).map(trayKey)).toEqual(mines.items.map(trayKey).filter((k) => !learned.has(k)));
    // Other shelves keep their order (the track's Switch stays where it is, Locked or not).
    const track = shownGroups(tab("track").groups, () => false);
    expect(track.find((g) => g.label === "Switch")!.items.map(trayKey)).toEqual(tab("track").groups.find((g) => g.label === "Switch")!.items.map(trayKey));
  });
});

describe("the track cleaner on the Trains tab", () => {
  const cleanerIn = (mode: "sandbox" | "game") =>
    trayTabs(mode)
      .find((t) => t.id === "trains")!
      .groups.some((g) => g.items.some((i) => i.kind === "train" && i.cars.includes("cleaner")));
  it("is a wagon in Sandbox, and Game mode's once Scenery kit is learned", () => {
    expect(cleanerIn("sandbox")).toBe(true);
    expect(cleanerIn("game")).toBe(true);
    expect(ruleOf("car:cleaner")?.tech).toBe("scenery");
    // (Sandbox's Industries tab has the industries alone: no cleaner, no kits.)
    expect(trayTabs("sandbox").find((t) => t.id === "industries")!.groups.flatMap((g) => g.items).every((i) => i.kind === "piece" && i.type.startsWith("depot-"))).toBe(true);
    expect(trayTabs("game").some((t) => t.id === "industries")).toBe(true);
  });
});

describe("the Trains tab's shelves", () => {
  const shelvesOf = (mode: "sandbox" | "game") => trayTabs(mode).find((t) => t.id === "trains")!.groups;
  it("Game mode: no ready-made trains, only the parts to make one up (Engines, Wagons, Coaches)", () => {
    const game = shelvesOf("game");
    expect(game.map((g) => g.label)).toEqual(["Engines", "Metro", "Special trains", "Wagons", "Coaches"]);
    // (But the metro train, and grand projects' gifts, the Royal Train and the Flyer: whole trains, on shelves of their own.)
    for (const g of game) for (const item of g.items) expect(item.kind === "train" && item.cars.length, `${g.label}/${item.label}`).toBe(({ "Metro train": 3, "Royal Train": 3, "The Flyer": 4 } as Record<string, number>)[item.label] ?? 1);
    // A shelf dragged up takes out its first item: the Engines shelf's is a plain engine.
    expect(game[0].items[0]).toMatchObject({ kind: "train", cars: ["engine"], label: "Engine" });
  });
  it("Sandbox keeps its ready-made Trains shelf first", () => {
    const sandbox = shelvesOf("sandbox");
    expect(sandbox.map((g) => g.label)).toEqual(["Trains", "Engines", "Metro", "Wagons", "Coaches"]);
    expect(sandbox[0].items.map((i) => i.label)).toEqual(["Full train", "Flatbed train"]);
  });
  it("an old Game-mode favourite that was a ready-made train isn't offered there (Sandbox still has it)", () => {
    const keys = ["train:Full train", "train:Engine"];
    expect(favouriteItems(keys, shelvesOf("game")).map(trayKey)).toEqual(["train:Engine"]);
    expect(favouriteItems(keys, shelvesOf("sandbox")).map(trayKey)).toEqual(keys);
  });
});
