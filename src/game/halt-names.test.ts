import { describe, expect, it } from "vitest";
import { deserializeWorld, serializeWorld } from "../persist/save";
import { appendPiece, connectorRef } from "../track";
import { haltCard, joinedToTrack, NOT_JOINED, pickHaltTown, TOO_FAR, TWO_ROADS_HELP } from "./halt-card";
import { compassPoint, haltBaseName, nameFits, platformMiddle, TOWN_CHOICE_SLACK } from "./halt-names";
import { mapMarkers } from "./map-markers";
import { placeName, routeStops } from "./route-stops";
import { buildStarterWorld, HALT_REACH, haltChoices, syncIndustries, type World } from "./world";

/** The starter map with a halt of `type` laid on out of the first town's station's far end, and its depot made. */
function withHalt(type: Parameters<typeof appendPiece>[1] = "kit-country-halt") {
  const w = buildStarterWorld();
  const town = w.landscape.towns[0];
  const piece = appendPiece(w.layout, type, false, connectorRef(w.stations.get(town.id)!, 0));
  syncIndustries(w, true);
  return { w, town, piece, d: w.economy.depotAtPiece(piece)! };
}

/** Two towns of `w` whose middles are within two halts' reach, and the middle between them (a halt's spot there). */
function between(w: World) {
  const t = w.landscape.towns;
  for (const a of t)
    for (const b of t) {
      if (a === b) continue;
      const gap = Math.hypot(a.centre.x - b.centre.x, a.centre.z - b.centre.z);
      if (gap > 1.8 * HALT_REACH) continue;
      // A pose whose platform's middle (108 along) is a little nearer `a` than `b`.
      const mx = (a.centre.x * 0.52 + b.centre.x * 0.48) - 108;
      const mz = a.centre.z * 0.52 + b.centre.z * 0.48;
      return { a, b, pose: { x: mx, z: mz, heading: 0 } };
    }
  return null;
}

describe("a halt's own name (Game mode's extra stops)", () => {
  it("is its town and the side of the town it stands on, never the town's own station's name", () => {
    const { w, town, piece, d } = withHalt();
    const side = compassPoint(town, platformMiddle(w.layout.getPiece(piece)!.pose));
    expect(d.name).toBe(`${town.name} ${side}`);
    expect(placeName(w, d.id)).toBe(d.name);
    expect(routeStops(w).find((s) => s.depotId === d.id)?.name).toBe(d.name);
    // The town's station keeps the town's name, and no stop shares a name.
    expect(placeName(w, w.economy.depotAtPiece(w.stations.get(town.id)!)!.id)).toBe(town.name);
    const names = routeStops(w).map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("is on the map view's markers, the town it serves under it", () => {
    const { w, town, d } = withHalt();
    const m = mapMarkers(w, () => ({ level: 0, name: "Village", wants: {}, got: {}, fill: 0 }) as never).find((k) => k.key === `halt:${d.id}`);
    expect([m?.kind, m?.title, m?.detail]).toEqual(["halt", d.name, `A stop of ${town.name}`]);
  });

  it("says its kind where that says more: a terminus, a metro stop, a lookout", () => {
    const town = { name: "Rookhurst", centre: { x: 0, z: 0 } };
    const pose = { x: 500, z: 0, heading: 0 };
    expect(haltBaseName("kit-grand-terminus", town, pose)).toBe("Rookhurst Terminus");
    expect(haltBaseName("kit-metro-stop", town, pose)).toBe("Rookhurst Metro");
    expect(haltBaseName("kit-lookout", town, pose)).toBe("Rookhurst Lookout");
    expect(haltBaseName("kit-country-halt", town, pose)).toBe("Rookhurst East");
    expect(haltBaseName("kit-country-halt", town, { x: -500, z: 0, heading: 0 })).toBe("Rookhurst West");
    expect(haltBaseName("kit-country-halt", town, { x: -108, z: -500, heading: 0 })).toBe("Rookhurst North");
    expect(haltBaseName("kit-country-halt", town, { x: -108, z: 500, heading: 0 })).toBe("Rookhurst South");
    expect(haltBaseName("kit-country-halt", null, pose)).toBeNull();
    expect(nameFits("Rookhurst West 2", "Rookhurst West")).toBe(true);
    expect(nameFits("Rookhurst Western", "Rookhurst West")).toBe(false);
  });

  it("is numbered when it's taken, and kept when another halt goes", () => {
    const { w, town, piece, d } = withHalt();
    // A second halt on the same side, after the first.
    const second = appendPiece(w.layout, "kit-country-halt", false, connectorRef(piece, 1));
    syncIndustries(w, true);
    const e = w.economy.depotAtPiece(second)!;
    expect(e.name).toBe(`${d.name} 2`);
    // The first taken up: the second keeps its name (a line's stop doesn't change its name under the player).
    w.layout.removePiece(piece);
    syncIndustries(w, true);
    expect(e.name).toBe(`${d.name} 2`);
    expect(placeName(w, e.id)).toBe(`${d.name} 2`);
    expect(town.name.length).toBeGreaterThan(0);
  });

  it("is kept after a reload, and an older save's halts (no names) are named as it loads", () => {
    const { w, piece, d } = withHalt();
    const data = JSON.parse(JSON.stringify(serializeWorld(w)));
    expect(data.depots[d.id].name).toBe(d.name);
    const back = deserializeWorld(data);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(back.value.economy.depotAtPiece(piece)!.name).toBe(d.name);
    expect(placeName(back.value, d.id)).toBe(d.name);
    // A save from before names: named by the same rule as the game syncs it.
    delete data.depots[d.id].name;
    const old = deserializeWorld(data);
    expect(old.ok).toBe(true);
    if (!old.ok) return;
    expect(old.value.economy.depotAtPiece(piece)!.name).toBeUndefined();
    syncIndustries(old.value, true);
    expect(old.value.economy.depotAtPiece(piece)!.name).toBe(d.name);
  });

  it("is in no Sandbox game (halts there are kits' own stops, no town's)", () => {
    const w = buildStarterWorld();
    const piece = appendPiece(w.layout, "kit-country-halt", false, connectorRef(w.stations.get(w.landscape.towns[0].id)!, 0));
    syncIndustries(w);
    expect(w.economy.depotAtPiece(piece)).toBeUndefined();
  });
});

describe("a halt's card", () => {
  it("names the town it serves", () => {
    const { w, town, piece, d } = withHalt();
    const c = haltCard(w, piece)!;
    expect(c.title).toBe(d.name);
    expect(c.serves).toBe(`Country halt · a stop of ${town.name}: passengers only, goods trains run through`);
    expect(c.none).toBe(false);
    expect(c.help).toBe("");
  });

  it("says it serves none, and why, with no track joined to it", () => {
    const w = buildStarterWorld();
    const town = w.landscape.towns[0];
    // Near the town, on its own: no road end joined.
    const piece = w.layout.addPiece("kit-country-halt", { x: town.centre.x + 300, z: town.centre.z + 300, heading: 0 });
    syncIndustries(w, true);
    expect(joinedToTrack(w.layout, piece)).toBe(false);
    const c = haltCard(w, piece)!;
    expect(c.none).toBe(true);
    expect(c.serves).toBe(`Country halt · ${NOT_JOINED} to make it ${town.name}'s stop`);
    expect(c.title).toBe(w.economy.depotAtPiece(piece)!.name);
    expect(c.title.startsWith(town.name)).toBe(true);
  });

  it("says it serves none when its town is too far (a town moved away)", () => {
    const { w, piece } = withHalt();
    // (The towns dragged far off, as town-drag lets a player do: their middles moved.)
    for (const t of w.landscape.towns) t.centre.x += 40 * HALT_REACH;
    const c = haltCard(w, piece)!;
    expect(c.none).toBe(true);
    expect(c.serves).toBe(`Country halt · ${TOO_FAR}`);
  });

  it("is no card for a town's own station, upgraded to a big station's kit", () => {
    const w = buildStarterWorld();
    expect(haltCard(w, w.stations.get(w.landscape.towns[0].id)!)).toBeNull();
  });

  it("tells a two-platform station's second road needs points at both ends", () => {
    const { w, piece } = withHalt("kit-two-platform-station");
    expect(haltCard(w, piece)!.help).toBe(TWO_ROADS_HELP);
  });
});

describe("choosing the town a halt serves", () => {
  it("offers the other town when two are nearly as near, and keeps the choice, named for it, after a reload", () => {
    const w = buildStarterWorld();
    const pair = between(w);
    expect(pair, "two towns near enough for one halt to serve either").not.toBeNull();
    if (!pair) return;
    const { a, b, pose } = pair;
    expect(haltChoices(w.landscape, "kit-country-halt", pose).map((t) => t.id)).toEqual([a.id, b.id]);
    // Laid there, with track on to one end (so it's joined).
    const piece = w.layout.addPiece("kit-country-halt", pose);
    appendPiece(w.layout, "straight-216", false, connectorRef(piece, 1));
    syncIndustries(w, true);
    const d = w.economy.depotAtPiece(piece)!;
    expect(d.townId).toBe(a.id);
    const card = haltCard(w, piece)!;
    expect(card.others.map((o) => o.label)).toEqual([`Serve ${b.name} instead`]);
    // The tap.
    expect(pickHaltTown(w, piece, b.id)).toBe(true);
    expect([d.townId, d.picked, d.name?.startsWith(b.name)]).toEqual([b.id, true, true]);
    expect(placeName(w, d.id)).toBe(d.name);
    // The game syncs (a piece laid elsewhere): the choice holds, not set back to the nearest.
    syncIndustries(w, true);
    expect(d.townId).toBe(b.id);
    expect(haltCard(w, piece)!.others.map((o) => o.townId)).toEqual([a.id]);
    // After a reload.
    const back = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(w))));
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    syncIndustries(back.value, true);
    const e = back.value.economy.depotAtPiece(piece)!;
    expect([e.townId, e.picked, e.name]).toEqual([b.id, true, d.name]);
  });

  it("goes back to the nearest when the chosen town is no longer nearly as near (the halt moved)", () => {
    const w = buildStarterWorld();
    const pair = between(w);
    if (!pair) return;
    const { a, b, pose } = pair;
    const piece = w.layout.addPiece("kit-country-halt", pose);
    appendPiece(w.layout, "straight-216", false, connectorRef(piece, 1));
    syncIndustries(w, true);
    pickHaltTown(w, piece, b.id);
    // Moved to just by `a`: `b` is far more than the slack further now.
    const dx = a.centre.x - b.centre.x;
    const dz = a.centre.z - b.centre.z;
    const len = Math.hypot(dx, dz);
    w.layout.movePiece(piece, { x: a.centre.x + (dx / len) * 150 - 108, z: a.centre.z + (dz / len) * 150, heading: 0 }, 0);
    expect(haltChoices(w.landscape, "kit-country-halt", w.layout.getPiece(piece)!.pose).some((t) => t.id === b.id)).toBe(false);
    syncIndustries(w, true);
    const d = w.economy.depotAtPiece(piece)!;
    expect([d.townId, d.picked]).toEqual([a.id, false]);
    expect(d.name?.startsWith(a.name)).toBe(true);
  });

  it("isn't offered for a far town, nor for a lookout (riders from every town)", () => {
    const w = buildStarterWorld();
    const t = w.landscape.towns[0];
    const near = { x: t.centre.x + 200, z: t.centre.z, heading: 0 };
    for (const o of haltChoices(w.landscape, "kit-country-halt", near).slice(1)) {
      const d = (town: typeof t) => Math.hypot(town.centre.x - near.x - 108, town.centre.z - near.z);
      expect(d(o) - d(t)).toBeLessThanOrEqual(TOWN_CHOICE_SLACK);
    }
    expect(haltChoices(w.landscape, "kit-lookout", near)).toEqual([]);
  });
});
