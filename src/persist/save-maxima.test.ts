/**
 * A Game world at the most the game lets anything be, built by the game's own rules, saved and loaded back: it must
 * read without a number brought down to a limit (2026-11-23: a warehouse stacked by Lift and load, 72 planks, turned
 * away a whole game). Every bound and what the game reaches there: save-limits.test.ts.
 */
import { WONDERS } from "../game/wonders";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildStarterWorld, INDUSTRY_ROLE, syncIndustries, type World } from "../game/world";
import { appendPiece, connectorRef, type PieceTypeId } from "../track";
import { capAt, CARGO, CARGO_KINDS, isStore, loungeCap, MAX_SHEDS, pilesOf, RECIPES, type CargoKind } from "../economy";
import { MAX_ENGINE_NAME } from "../sim";
import { applyCranes } from "../game/upgrades";
import { Progress } from "../game/progress";
import { TECHS } from "../game/tech";
import { SEATS, waitingCap } from "../game/passengers";
import { VISITORS_CAP } from "../game/airports";
import { Fleet, MAX_BARGES, MAX_BOATS } from "../game/boats";
import { createLine, LINE_NAME_MAX, MAX_VIAS, renameLine } from "../game/lines";
import { MOST_STOREYS } from "../props/storeys";
import { VISIT_SECONDS, VISIT_YEAR } from "../game/royal";
import { GLUT_MAX, SHIP_LOADS } from "../game/harbours";
import { SPECIALTIES, SPECIALTY_LEVEL } from "../game/specialty";
import { GRANDS, planKey } from "../game/grand";
import { FAIR_PROPS, FAIR_SECONDS, FAIR_YEAR } from "../game/fairs";
import { GRADES, OVERHAUL_SECONDS } from "../game/overhauls";
import { Journal, JOURNAL_CAP } from "../game/journal";
import { deserializeWorld, serializeWorld, type SaveData } from "./save";
import { LOG_LINES, LOG_VISITS } from "../economy/history";
import { trainKey } from "../sim";
import { saveSchema, sessionSchema } from "./save-schema";

afterEach(() => vi.restoreAllMocks());

function learnedAll(): Progress {
  const p = new Progress();
  for (const t of TECHS) p.learned.add(t.id);
  return p;
}

/** A line of `n` straights off the first town's station. */
function line(world: World, n: number): number[] {
  let last = world.stations.get(world.landscape.towns[0].id)!;
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push((last = appendPiece(world.layout, "straight-216", false, connectorRef(last, 1))));
  return out;
}

/**
 * The starter map with everything learned and every count the game keeps at its most: every kind of depot (its piece
 * laid on a line, its depot made by `syncIndustries`, as the game does; not dragged from the tray), every
 * pile filled to its cap (`capAt`, stacked by Lift and load, a harbour with all its sheds), the most people waiting,
 * flying and riding, heavy wagons full, the most boats and barges, full, long names, a long train, a long line.
 */
function worldAtMaxima(): { world: World; progress: Progress } {
  const world = buildStarterWorld(true);
  const progress = learnedAll();
  const e = world.economy;
  // Research as the game applies it: heavy wagons (the Smithy), Lift and load.
  applyCranes(e, progress);
  const track = line(world, 600);
  // Every industry's piece and the water kits, laid on at the line's end; their depots made as the game makes them.
  let last = track[track.length - 1];
  for (const type of [...Object.keys(INDUSTRY_ROLE), "kit-landing", "kit-boatyard", "kit-shipyard", "kit-ferry-slip"] as PieceTypeId[]) {
    last = appendPiece(world.layout, type, false, connectorRef(last, 1));
    last = appendPiece(world.layout, "straight-216", false, connectorRef(last, 1));
  }
  syncIndustries(world, true);
  for (const d of e.allDepots()) {
    // Dock sheds, bought one at a time on a harbour's card (main.ts) to `MAX_SHEDS`.
    if (d.role === "harbour") while (d.sheds < MAX_SHEDS) d.sheds++;
    // Every good a harbour can keep on its quay kept (its card's Keep toggles, `setQuayKeep`).
    if (d.role === "harbour") for (const k of CARGO_KINDS) e.setQuayKeep(d.id, k, true);
    // Every pile to the most it holds (harness shortcut: the cap is the game's own; filling by trains isn't tested).
    for (const k of pilesOf(d.role)) d.piles[CARGO[k].index] = capAt(d);
    if (d.role === "workshop") for (const k of CARGO_KINDS) e.setKeep(d.id, k, Number.MAX_SAFE_INTEGER);
    // A store's stock levels, every good, each to the most its card's + reaches (`setStock` holds it to the cap).
    if (isStore(d.role)) for (const k of CARGO_KINDS) e.setStock(d.id, k, Number.MAX_SAFE_INTEGER);
    if (d.role === "town") d.waiting = waitingCap(progress);
    if (d.role === "airport") d.waiting = VISITORS_CAP;
    d.flyers = loungeCap(d);
  }
  // A harbour's quay: its bought goods landed on full piles.
  const harbour = e.allDepots().find((d) => d.role === "harbour")!;
  for (const k of pilesOf("harbour")) {
    harbour.piles[CARGO[k].index] = 0;
    e.land(harbour, k, capAt(harbour));
  }
  // The most boats, each with the most barges, loaded at a landing by the game's own rule (`Fleet.serve`).
  const fleet = new Fleet(() => world);
  const landing = e.allDepots().find((d) => d.role === "landing")!;
  for (let i = 0; i < MAX_BOATS + 2; i++) fleet.launch(landing.id);
  for (const b of fleet.all()) {
    while (b.barges < MAX_BARGES) b.barges++;
    for (const k of pilesOf("landing")) landing.piles[CARGO[k].index] = capAt(landing);
    fleet.serve(b, { depotId: landing.id, action: "pick" });
  }
  // A long train: an engine, a coach of each look with every seat taken, and wagons as full as they're let be.
  const coaches = Object.keys(SEATS) as (keyof typeof SEATS)[];
  const kinds = ["engine", ...coaches.map(() => "passenger" as const), ...Array.from({ length: 40 }, () => "hopper" as const), "caboose"] as const;
  const placed = world.sim.addTrain(kinds, { pieceId: track[300], pathIndex: 0, reversed: false, s: 100 });
  if (placed.kind !== "placed") throw new Error(`no room for the train: ${JSON.stringify(placed)}`);
  const train = world.sim.getTrain(placed.trainId)!;
  // The longest name a plate takes, in letters that are two UTF-16 units each.
  expect(world.sim.setName(train.cars[0].id, "🚂".repeat(MAX_ENGINE_NAME + 4))).toBe(true);
  const town = e.allDepots().find((d) => d.role === "town")!;
  train.cars.forEach((c, i) => {
    if (c.kind === "passenger") {
      const look = coaches[i - 1];
      world.sim.setLook(c.id, look);
      e.setRiders(c.id, SEATS[look]!, town.id);
    }
    if (c.kind === "hopper") e.setCargo(c.id, "coal" as CargoKind, Number.MAX_SAFE_INTEGER);
  });
  // A line with a name as long as the sheet takes, its stops with the most via points.
  const l = createLine(e, [
    { depotId: town.id, action: "both", via: track.slice(10, 10 + MAX_VIAS + 3) },
    { depotId: landing.id, action: "both" },
  ]);
  renameLine(e, l.id, "L".repeat(LINE_NAME_MAX + 10));
  // Halts named (Game mode's extra stops), numbered as more stand on the same side of the town, one with its town
  // chosen on its card. (Harness shortcut: `picked` set straight; choosing by a tap is halt-names.test.ts's and the
  // e2e's, and the starter's towns aren't near enough for its card to offer one.)
  let end = connectorRef(world.stations.get(world.landscape.towns[0].id)!, 0);
  for (const type of ["kit-country-halt", "kit-country-halt", "kit-country-halt", "kit-platform-furnished", "kit-grand-terminus"] as PieceTypeId[]) end = connectorRef(appendPiece(world.layout, type, false, end), 1);
  syncIndustries(world, true);
  const halts = e.allDepots().filter((d) => d.name !== undefined);
  halts[0].picked = true;
  // Town houses with every storey they can have.
  for (const p of world.props.all()) if (p.building !== undefined) world.props.setStoreys(p.id, MOST_STOREYS);
  // The delivery history at its most (src/economy/history.ts), recorded by its own calls: the train's last
  // `LOG_VISITS` visits and more, each with `LOG_LINES` lines and more (riders for many places), coins, long rides and a
  // late clock; each coach's riders from many stops, each wagon's load's origin; each boat's visits and goods aboard.
  const h = e.history;
  let now = 10_000_000;
  h.clock = () => now;
  const depots = e.allDepots();
  const key = trainKey(train);
  const coach = train.cars.find((c) => c.kind === "passenger")!;
  for (let v = 0; v < LOG_VISITS + 5; v++) {
    now += 997;
    const at = depots[v % depots.length].id;
    for (let k = 0; k < LOG_LINES + 3; k++) h.boarded(key, coach.id, at, depots[(v + k + 1) % depots.length].id);
    for (let k = 0; k < 3; k++) h.dropped(key, train.cars[train.cars.length - 2].id, at, "coal", false, town.townId);
    h.alighted(key, coach.id, at, depots[(v + 1) % depots.length].id, 1_000_000, 1);
    h.left(key);
  }
  h.paid(town.townId, "coal", 3, 50_000_000);
  for (const c of train.cars) if (c.kind === "hopper") h.picked(key, c.id, landing.id, "coal", town.id, true);
  for (const b of fleet.all())
    for (let v = 0; v < LOG_VISITS + 2; v++) {
      now += 61;
      const picks = new Map(pilesOf("landing").slice(0, LOG_LINES + 2).map((k) => [k, { n: 99, to: landing.id }] as const));
      h.boatServed(b.id, depots[v % depots.length].id, new Map(pilesOf("landing").slice(0, 4).map((k) => [k, 99] as const)), picks);
    }
  // The summit (the game arc's first wonder, src/game/wonders.ts) on its last stage, under way, its goods nearly all in,
  // its riders counted from many trips. (On a plot the map doesn't have: its halt isn't laid again on load.)
  const summit = WONDERS[0];
  const opening = summit.stages[summit.stages.length - 1];
  const secrets = (world.landscape.secrets ??= []);
  secrets.push({
    id: secrets.length,
    kind: "summit",
    piece: { x: 9000, z: 9000, heading: Math.PI / 2 },
    plot: { px: 40, pz: 40 },
    found: true,
    trips: 123456,
    fares: 98765.5,
    from: { [town.townId]: 123456 },
    year: [2031, 4000],
    stage: summit.stages.length - 1,
    under: true,
    got: Object.fromEntries(Object.entries(opening.goods).map(([k, n]) => [k, (n ?? 0) - 1])),
    ridersFrom: 123000,
    // (Its day played: a field at its fullest, though a real summit plays it only once all its stages are done.)
    day: true,
    // (And its month's order of treats, filled and paid: game/wonders.ts.)
    order: { month: 99999, kind: "chocolate", want: 12, got: 12, paid: true },
  });
  // Every town with every grand project (spec 2026-11-28-late-game-coin-sinks.md, A: one each per City ★, Grand
  // Central one a map), each with goods in at its last stage (harness shortcut: the plans
  // written as `startGrand` makes them; building them by train is grand.test.ts's).
  for (const t of world.landscape.towns)
    for (const g of GRANDS) {
      if (g.id === "central" && e.grandPlans.size > 0 && [...e.grandPlans.values()].some((x) => x.id === "central")) continue;
      const last = g.stages.length - 1;
      const want = g.stages[last];
      e.grandPlans.set(planKey(g.id, t.id), { id: g.id, townId: t.id, stage: last, got: { ...want.goods }, prop: -1, ...(want.riders ? { riders: want.riders - 1 } : {}) });
    }
  // Every town known for something (harness shortcut: written as `specialise` does; the card's tap is e2e:grand's).
  world.landscape.towns.forEach((t, i) => e.specialties.set(t.id, { id: SPECIALTIES[i % SPECIALTIES.length].id, from: SPECIALTY_LEVEL }));
  // Every town at its fair's first second, its three props up (harness shortcut: written as `holdFair` makes them;
  // holding one from the card is fairs.test.ts's).
  for (const t of world.landscape.towns) {
    const props = FAIR_PROPS.map((asset, i) => world.props.add(asset, { x: t.centre.x + 60 * i, z: t.centre.z, heading: 0, y: 0 }).id);
    e.fairs.set(t.id, { left: FAIR_SECONDS, year: FAIR_YEAR, props });
  }
  // Every engine overhauled to Showroom, the last in the works its whole time (harness shortcut: written as
  // `startOverhaul` makes them; the card's tap is overhauls.test.ts's).
  const engines = [...world.sim.trains()].flatMap((t) => t.cars.filter((c) => c.kind === "engine").map((c) => c.id));
  for (const id of engines) e.overhauls.set(id, { grade: GRADES.length, left: id === engines[engines.length - 1] ? OVERHAUL_SECONDS : 0 });
  // An engine in the toy box, with the longest name, painted (harness shortcut: as the card's Remove leaves it).
  const [boxed] = world.sim.newCarIds(1);
  world.sim.boxSaved(boxed, "express", "🚂".repeat(MAX_ENGINE_NAME), "custom:ffffff:ffffff");
  // The Royal shed given, its train stored with the longest name and on a line; every town on its royal visit's first
  // second (harness shortcut: written as `toShed` and `visitTick` make them; the cards' taps are royal.test.ts's).
  e.royalShed = { name: "👑".repeat(MAX_ENGINE_NAME), line: l.id };
  for (const t of world.landscape.towns) e.royalVisits.set(t.id, { left: VISIT_SECONDS, year: VISIT_YEAR });
  // The harbour's market full of every good (harness shortcut: as `boatPays` fills it; selling is harbours.test.ts's).
  e.gluts.set(harbour.id, Object.fromEntries(CARGO_KINDS.map((k) => [k, GLUT_MAX])));
  // Its standing order a cargo ship's whole load of one good (harness shortcut: as the card's + leaves it; the taps are
  // e2e:water's).
  e.imports.set(harbour.id, { planks: SHIP_LOADS });
  // Counts the game never caps: deliveries, ships built.
  e.shipsBuilt = 5000;
  e.ferriesBuilt = 5000;
  return { world, progress };
}

describe("a Game world at the game's maxima", () => {
  it("is what the guard says: piles stacked and with sheds, heavy wagons, full coaches and boats", () => {
    const { world } = worldAtMaxima();
    const e = world.economy;
    const wh = e.allDepots().find((d) => d.role === "warehouse")!;
    expect(capAt(wh)).toBeGreaterThan(40);
    expect(Math.max(...wh.piles)).toBe(capAt(wh));
    expect(Math.max(...wh.stock)).toBe(capAt(wh));
    expect(capAt(e.allDepots().find((d) => d.role === "harbour")!)).toBeGreaterThan(RECIPES.harbour.cap ?? 12);
    expect(e.wagonCapacity).toBeGreaterThan(3);
    expect(e.boats.size).toBe(MAX_BOATS);
    expect([...e.boats.values()].every((b) => b.barges === MAX_BARGES && Object.values(b.load).reduce((n, v) => n + (v ?? 0), 0) > 0)).toBe(true);
  });

  it("saves and loads back as it was, nothing brought down to a limit", () => {
    const { world } = worldAtMaxima();
    const warn = vi.spyOn(console, "warn");
    const data = JSON.parse(JSON.stringify(serializeWorld(world))) as SaveData;
    // The schema itself takes it (not mended: `mendTooBig` brings numbers down only when it doesn't).
    const parsed = saveSchema.safeParse(data);
    expect(parsed.success ? "ok" : parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`)).toBe("ok");
    const r = deserializeWorld(data, { sandbox: false });
    expect(r.ok ? "ok" : r.error).toBe("ok");
    if (!r.ok) return;
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("mended"))).toEqual([]);
    // And saved again, the same: every pile, load, rider, boat, name and count as it was.
    const again = JSON.parse(JSON.stringify(serializeWorld(r.value))) as SaveData;
    expect(again.depots).toEqual(data.depots);
    expect(again.trains).toEqual(data.trains);
    expect(again.boats).toEqual(data.boats);
    expect(again.lines).toEqual(data.lines);
    expect(again.props).toEqual(data.props);
    expect(again.built).toEqual(data.built);
    expect(again.pieces).toEqual(data.pieces);
    expect(again.landscape.towns).toEqual(data.landscape.towns);
    expect(again.landscape.plots).toEqual(data.landscape.plots);
    expect(again.landscape.secrets).toEqual(data.landscape.secrets);
    expect(data.landscape.secrets!.find((x) => x.kind === "summit")?.under).toBe(true);
    expect(again.royalShed).toEqual(data.royalShed);
    expect(again.royalVisits).toEqual(data.royalVisits);
    expect(r.value.economy.royalShed?.name).toBe("👑".repeat(MAX_ENGINE_NAME));
    expect(again.gluts).toEqual(data.gluts);
    expect(again.imports).toEqual(data.imports);
    expect(data.imports).toEqual([[expect.any(Number), { planks: SHIP_LOADS }]]);
    expect(again.grandPlans).toEqual(data.grandPlans);
    expect(data.grandPlans!.length).toBeGreaterThan(GRANDS.length);
    expect(again.specialties).toEqual(data.specialties);
    expect(data.specialties!.length).toBe(world.landscape.towns.length);
    expect(again.fairs).toEqual(data.fairs);
    expect(data.fairs!.length).toBe(world.landscape.towns.length);
    expect(again.boxed).toEqual(data.boxed);
    expect(data.boxed).toHaveLength(1);
    expect(again.overhauls).toEqual(data.overhauls);
    expect(data.overhauls!.length).toBeGreaterThan(0);
    // (What was put there is what was saved: the maxima themselves.)
    expect(Math.max(...data.depots.flatMap((d) => d.piles))).toBe(Math.max(...world.economy.allDepots().map((d) => capAt(d))));
    expect(data.trains[0].cars[0].name).toBe("🚂".repeat(MAX_ENGINE_NAME));
    // Halts' names, numbered, and a town chosen.
    expect(data.depots.filter((d) => d.name !== undefined).length).toBeGreaterThanOrEqual(5);
    expect(data.depots.some((d) => d.name?.endsWith(" 3"))).toBe(true);
    expect(data.depots.some((d) => d.picked)).toBe(true);
    // The history at its most: a full ring of full visits on the engine and each boat, kept as it was.
    const log = data.trains[0].cars[0].history!;
    expect(log.length).toBe(LOG_VISITS);
    expect(Math.max(...log.map((v) => v[2].length))).toBe(LOG_LINES);
    expect(data.boats!.every((b) => b.history?.length === LOG_VISITS)).toBe(true);
    expect(data.trains[0].cars.some((c) => (c.since?.length ?? 0) > 1)).toBe(true);
  });

  it("its session (a full Journal, a long clock) and progress (coins and counts) round-trip too", () => {
    const j = new Journal(() => 0);
    for (let i = 0; i < JOURNAL_CAP + 20; i++) j.add({ kind: "event", text: `Delivered ${i} planks to Little Wickhampton`, key: `k${i}` });
    const session = { clock: 1e9, paused: false, journal: j.toJSON(), slot: { id: "abcdefgh", name: "Couldn't open: " + "n".repeat(40) } };
    const s = sessionSchema.safeParse(JSON.parse(JSON.stringify(session)));
    expect(s.success).toBe(true);
    const p = learnedAll();
    p.coins = 2 ** 50;
    p.counts.set("exported", 1e12);
    // (Every place a city ★★★★★, the most a sign shows, on a map with many places.)
    for (let id = 0; id < 64; id++) p.reached(id, 9);
    const back = Progress.fromJSON(JSON.parse(JSON.stringify(p.toJSON())));
    expect([...back.townLevels]).toEqual([...p.townLevels]);
    expect(back.placesAt(9)).toBe(64);
    expect(back.coins).toBe(2 ** 50);
    expect(back.counts.get("exported")).toBe(1e12);
    expect([...back.learned].sort()).toEqual([...p.learned].sort());
  });
});
