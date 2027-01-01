import { saveSchemas } from "./schemas";
import { MAX_RIDERS, MAX_SAVED_SPEED, SAVE_VERSION } from "./save-limits";
import { openElsewhere } from "./page-claim";
import { err, ok, type Result } from "../lib/result";
import { tr, trn } from "../i18n";
import { addSitesToOldSave, depotPieceType, fixedPieces, GAMES_KEY, HALT_KITS, INDUSTRY_ROLE, RUIN_STUB, STATION_CRANE_AT, summitPlan, syncMapDepots, type World } from "../game/world";
import type { GameMode } from "../game/modes";
import { PropStore } from "../props/store";
import { addTownProps, healTownSquares, repaintOldTowns, varyOldShops } from "../props/towns";
import { type CarLook, CAR_LOOKS, Sim, trainKey } from "../sim";
import { loadLog, saveLog } from "../economy/history";
import type { Bag } from "../economy/goods";
import { canCarry, capAt, CARGO, CARGO_KINDS, Economy, LIFT_STACK, MAX_WAGON_CAPACITY, givesChoice, isStore, pilesOf, RECIPES, ANYWHERE, type BoatState, type Riders, type CargoKind, type DepotState, type RouteStopDef, type StoreMode } from "../economy";

import { connectorRef, cornersFromOneLever, getPieceDef, indexOfRef, JOINT_ANGLE_TOLERANCE, JOINT_POS_TOLERANCE, kitOf, Layout, pieceOfRef, relaxJoints, pathLength, angleDiff, isLift, type SignalStyle, type Pose, type RelaxOptions } from "../track";
import { BARGE_LOADS, bargeCarries, isDock, MAX_BOATS } from "../game/boats";
import { joinSavedLine, LINE_COLOURS, loadSavedLines, MAX_VIAS, type SavedLine } from "../game/lines";
import { JOURNAL_CAP } from "../game/journal";
import { GLUT_MAX, SHIP_LOADS } from "../game/harbours";
import { planKey } from "../game/grand";
import { specialtyOf } from "../game/specialty";
import { FAIR_SECONDS, FAIR_YEAR } from "../game/fairs";
import { OVERHAUL_SECONDS } from "../game/overhauls";
import { VISIT_SECONDS, VISIT_YEAR } from "../game/royal";
import { deserializeLandscape, serializeLandscape } from "./landscape-data";
import { FEAT_NONE, FEAT_RUIN, hillsOfLand, planSecrets, ringOf, waterOfLand } from "../landscape";
import { findSecret, haltPieceOf } from "../game/secrets";

export { SAVE_VERSION } from "./save-limits";

/**
 * Saves from before this version stacked nearly every house of a grown town: their town houses' storeys are dropped as
 * they load, and `TownLife.reset` gives them again (only some rise: `props/storeys.ts`).
 */
export const TOWN_STOREYS_FROM = 15;

/**
 * The oldest save that still loads. A v12 map is a v13 map (v13 changed only the progress's offers, beside the save:
 * `Progress.fromJSON` keeps a v12 offer's town, and `redrawOldOffers` draws it again as cards).
 */
export const MIGRATES_FROM = 12;

/** The error an older save gets (the title says so kindly). */
export const OLDER_SAVE = "older version"; // not shown: compared

export type { SaveData } from "./save-schema";
import type { SaveData, SessionData } from "./save-schema";

/** A workshop's keep amounts for its save: only those set (none: nothing). */
function keepsOf(d: DepotState): { keeps?: Partial<Record<CargoKind, number>> } {
  const keeps: Partial<Record<CargoKind, number>> = {};
  let any = false;
  for (const kind of CARGO_KINDS) {
    const n = d.keeps[CARGO[kind].index];
    if (n !== null) {
      keeps[kind] = n;
      any = true;
    }
  }
  return any ? { keeps } : {};
}

/** A depot's landed goods, for its save entry (none: nothing). */
/** A warehouse's store settings for its save: only what isn't the default (nothing listed, everything taken and given). */
/** A harbour's goods kept on its quay, for its save entry (none: nothing). */
function quayKeepOf(d: DepotState): { quayKeep?: CargoKind[] } {
  if (d.role !== "harbour" || d.quayKeep === 0) return {};
  return { quayKeep: CARGO_KINDS.filter((k) => d.quayKeep & (1 << CARGO[k].index)) };
}

function storeOf(d: DepotState): { modes?: Partial<Record<CargoKind, StoreMode>>; others?: StoreMode } {
  const modes: Partial<Record<CargoKind, StoreMode>> = {};
  let any = false;
  for (const kind of CARGO_KINDS) {
    const m = d.modes[CARGO[kind].index];
    if (m !== null) {
      modes[kind] = m;
      any = true;
    }
  }
  return { ...(any ? { modes } : {}), ...(d.others !== "both" ? { others: d.others } : {}) };
}

/** A store's stock levels for its save (Keep stocked): only those set (none: nothing). */
function stockOf(d: DepotState): { stock?: Partial<Record<CargoKind, number>> } {
  const stock: Partial<Record<CargoKind, number>> = {};
  let any = false;
  for (const kind of CARGO_KINDS) {
    const n = d.stock[CARGO[kind].index];
    if (n > 0) {
      stock[kind] = n;
      any = true;
    }
  }
  return any ? { stock } : {};
}

function landedOf(world: World, depotId: number): { landed?: number[] } {
  const l = world.economy.landed.get(depotId);
  return l && l.some((n) => n > 0) ? { landed: [...l] } : {};
}

/** A station's van yard (roads spec D5), its goods riding the van counted too (they're back on the yard on loading). */
/** An industry's further tracks as saved (depot tracks): their pieces still on the map; nothing with none. */
function tracksSaved(world: World, depotId: number): { tracks?: { roads: number[]; ends: number[]; ladder: number[] } } {
  const t = world.economy.tracksOf(depotId);
  if (!t) return {};
  const on = (id: number) => !!world.layout.getPiece(id);
  const roads = t.roads.map((r) => r.pieceId).filter(on);
  return roads.length > 0 ? { tracks: { roads, ends: t.ends.filter(on), ladder: t.ladder.filter(on) } } : {};
}

function vanYardOf(world: World, depotId: number): { vanYard?: Record<string, number> } {
  const y = world.economy.vanYard.get(depotId);
  return y && Object.values(y).some((n) => (n ?? 0) > 0) ? { vanYard: { ...y } as Record<string, number> } : {};
}

/** A line's stops as the save keeps them: depots still on the map (renumbered), via points still laid. */
function savedStops(stops: readonly RouteStopDef[], renumbered: ReadonlyMap<number, number>, layout: Layout): SavedLine["stops"] {
  return stops.flatMap((s): SavedLine["stops"] => {
    if (!renumbered.has(s.depotId)) return [];
    const via = (s.via ?? []).filter((p) => layout.getPiece(p)).slice(0, MAX_VIAS);
    return [via.length > 0 ? [renumbered.get(s.depotId)!, s.action, !!s.waitFill, via] : [renumbered.get(s.depotId)!, s.action, !!s.waitFill]];
  });
}

export function serializeWorld(world: World): SaveData {
  const { layout, sim } = world;
  // (A map depot the player moved is saved where it stands now: it's found there as the save loads.)
  syncMapDepots(world);
  const pieces: SaveData["pieces"] = [];
  const switches: SaveData["switches"] = [];
  for (const id of layout.pieceIds()) {
    const p = layout.getPiece(id)!;
    pieces.push({ id, type: p.type, x: p.pose.x, z: p.pose.z, heading: p.pose.heading, y: p.y, flipped: p.flipped });
    const state = layout.switchState(id);
    if (state !== 0) switches.push([id, state]);
  }
  // (Points' defaults, where they differ from how the points are set: §3.4 of the routing spec.)
  const defaults = world.economy.router.save();
  // Depots on the map now (one whose industry piece was taken up is left out), numbered afresh.
  const kept = world.economy.allDepots();
  const renumbered = new Map(kept.map((d, i) => [d.id, i]));
  // Lines, with their stops at depots still on the map (a line left with none isn't saved), and each engine's line and
  // the stop it heads for (counted among the kept stops). An engine on a route but no line (made in code) is saved
  // as a line of its own.
  const lines: NonNullable<SaveData["lines"]> = [];
  const lineSaved = new Map<number, { id: number; next: number }>();
  const savedLine = new Map<object, number>();
  let spareId = Math.max(0, ...world.economy.lines.keys()) + 1;
  for (const t of sim.trains())
    for (const car of t.cars) {
      const r = world.economy.routeOf(car.id);
      if (!r) continue;
      const line = world.economy.lines.get(world.economy.lineIdOf.get(car.id) ?? -1);
      let lineId = savedLine.get(r.stops);
      if (lineId === undefined) {
        const stops = savedStops(r.stops, renumbered, layout);
        if (stops.length === 0) continue;
        lineId = line?.id ?? spareId++;
        savedLine.set(r.stops, lineId);
        const look = line ?? LINE_COLOURS[(lineId - 1) % LINE_COLOURS.length];
        const told = !!line && world.economy.sections.toldFullOn(line.id);
        lines.push({ id: lineId, colour: look.colour, name: line?.name ?? `${LINE_COLOURS[(lineId - 1) % LINE_COLOURS.length].name} line`, stops, ...(told ? { toldFull: true as const } : {}), ...(line?.transient ? { transient: true as const } : {}) });
      }
      const kept = r.stops.slice(0, r.next).filter((s) => renumbered.has(s.depotId)).length;
      const n = lines.find((l) => l.id === lineId)!.stops.length;
      // (Via points passed on the way to its next stop, so it doesn't go back for them.)
      const via = !r.at && r.viaFor === r.next % r.stops.length && renumbered.has(r.stops[r.next % r.stops.length].depotId) ? (r.viaDone ?? 0) : 0;
      lineSaved.set(car.id, { id: lineId, next: Math.min(kept, n - 1), ...(line ? world.economy.sections.savedPlace(car.id) : {}), ...(via > 0 ? { via } : {}) });
    }
  // Lines no train runs now (made from the Lines list, or whose last train left): kept too, with their stops at depots
  // still on the map (one left with none isn't). A transient line (a call home) isn't: it's for its train alone.
  for (const line of world.economy.lines.values()) {
    if (savedLine.has(line.stops) || line.transient) continue;
    const stops = savedStops(line.stops, renumbered, layout);
    if (stops.length === 0) continue;
    savedLine.set(line.stops, line.id);
    lines.push({ id: line.id, colour: line.colour, name: line.name, stops });
  }
  // (Each train's delivery history, on its key engine; depots by their saved index, one not saved −1.)
  const history = world.economy.history;
  const depotIndex = (id: number) => renumbered.get(id) ?? -1;
  const trains: SaveData["trains"] = [...sim.trains()].map((t) => {
    const key = trainKey(t);
    return {
      cars: t.cars.map((c) => {
        const cargo = world.economy.cargoOf(c.id);
        const riders = world.economy.ridersOf(c.id);
        const look = sim.lookOf(c.id);
        const line = lineSaved.get(c.id);
        const off = world.economy.carOffKinds(c.id);
        return {
          id: c.id,
          kind: c.kind,
          facing: c.facing,
          lever: c.lever,
          ...(look !== "classic" ? { look } : {}),
          ...(c.kind === "engine" && sim.nameOf(c.id) ? { name: sim.nameOf(c.id) } : {}),
          ...(sim.liveryOf(c.id) ? { livery: sim.liveryOf(c.id) } : {}),
          ...(cargo.kind && cargo.count > 0 ? { cargo: { kind: cargo.kind, count: cargo.count } } : {}),
          ...(cargo.count > 0 && renumbered.has(world.economy.landedFrom.get(c.id) ?? -1) ? { landedFrom: renumbered.get(world.economy.landedFrom.get(c.id)!)! } : {}),
          ...(line ? { line } : {}),
          ...(off.length > 0 ? { off } : {}),
          ...(riders.count > 0 && renumbered.has(riders.from) ? { riders: savedRiders(riders, renumbered) } : {}),
          ...(c.id === key ? logOf(saveLog(history.trains.get(key), depotIndex)) : {}),
          ...sinceOf(world, c.id, cargo.count, riders.count, renumbered),
        };
      }),
      lead: { ...t.bogies[0] },
      ...(t.speed > 0 && !t.derailed ? { speed: Math.min(MAX_SAVED_SPEED, Math.round(t.speed * 100) / 100) } : {}),
    };
  });
  return {
    version: SAVE_VERSION,
    landscape: serializeLandscape(world.landscape),
    towns: [...world.stations].map(([id, stationPieceId]) => ({ id, stationPieceId })),
    pieces,
    switches,
    joints: [...layout.joints()].map((j) => [pieceOfRef(j.a), indexOfRef(j.a), pieceOfRef(j.b), indexOfRef(j.b)] as [number, number, number, number]),
    ...(layout.pinnedCount > 0 ? { pinned: [...layout.pinnedIds()] } : {}),
    ...(layout.signalCount > 0 ? { signals: [...layout.signals()].map((m) => [pieceOfRef(m.at), indexOfRef(m.at), m.style, m.mode === "green" ? "green" : m.held] as [number, number, SignalStyle, boolean | "green"]) } : {}),
    ...(defaults ? { switchDefaults: defaults } : {}),
    wyeLevers: 3,
    ...(world.economy.dispatcherChoice === null ? {} : world.economy.dispatcherChoice ? { dispatcher: true as const } : { dispatcherOff: true as const }),
    trains,
    ids: sim.idCounters(),
    depots: kept.map((d, id) => ({ id, pieceId: d.pieceId, role: d.role, townId: d.townId, auto: d.auto, waitFull: d.waitFull, ...(d.takesAll ? { takesAll: true as const } : {}), ...(d.name !== undefined ? { name: d.name } : {}), ...(d.picked ? { picked: true as const } : {}), piles: [...d.piles], timer: d.timer, ...(d.waiting > 0 ? { waiting: Math.min(d.waiting, MAX_RIDERS) } : {}), ...(d.sheds > 0 ? { sheds: d.sheds } : {}), ...(d.flyers > 0 ? { flyers: d.flyers } : {}), ...storeOf(d), ...stockOf(d), ...keepsOf(d), ...quayKeepOf(d), ...landedOf(world, d.id), ...(d.powerAsk > 0 ? { power: d.powerAsk } : {}), ...vanYardOf(world, d.id), ...tracksSaved(world, d.id) })),
    delivered: [...world.economy.delivered],
    deliveredGoods: [...world.economy.deliveredGoods].map(([townId, bag]) => [townId, { ...bag }] as [number, Record<string, number>]),
    ...(world.economy.roadGot.size > 0 ? { roadGot: [...world.economy.roadGot].map(([townId, bag]) => [townId, { ...bag }] as [number, Record<string, number>]) } : {}),
    ...(world.economy.fairs.size > 0 ? { fairs: [...world.economy.fairs].map(([townId, f]) => [townId, f.left, f.year, [...f.props]] as [number, number, number, number[]]) } : {}),
    ...(world.economy.royalShed ? { royalShed: [world.economy.royalShed.name, world.economy.royalShed.line] as [string, number] } : {}),
    ...(world.economy.royalVisits.size > 0 ? { royalVisits: [...world.economy.royalVisits].map(([townId, v]) => [townId, v.left, v.year] as [number, number, number]) } : {}),
    ...boxedOf(world),
    // (Engines on the map or in the box.)
    ...(world.economy.overhauls.size > 0 ? { overhauls: [...world.economy.overhauls].filter(([carId]) => world.sim.boxed.has(carId) || !!world.sim.findCar(carId)).map(([carId, o]) => [carId, o.grade, o.left] as [number, number, number]) } : {}),
    ...harbourBags("gluts", world.economy.gluts, renumbered),
    ...harbourBags("imports", world.economy.imports, renumbered),
    ...(world.economy.placePlans.size > 0 ? { placePlans: [...world.economy.placePlans].map(([townId, p]) => [townId, p.id, { ...p.got }] as [number, string, Record<string, number>]) } : {}),
    ...(world.economy.grandPlans.size > 0 ? { grandPlans: [...world.economy.grandPlans.values()].map((p) => (p.riders ? [p.id, p.townId, p.stage, { ...p.got }, p.prop, p.riders] : [p.id, p.townId, p.stage, { ...p.got }, p.prop]) as [string, number, number, Record<string, number>, number, number?]) } : {}),
    ...(world.economy.specialties.size > 0 ? { specialties: [...world.economy.specialties].map(([townId, s]) => [townId, s.id, s.from] as [number, string, number]) } : {}),
    ...(world.economy.grandGift.size > 0 ? { grandGift: [...world.economy.grandGift].map(([townId, bag]) => [townId, { ...bag }] as [number, Record<string, number>]) } : {}),
    ...(lines.length > 0 ? { lines } : {}),
    ...boatsOf(world, renumbered),
    ...yardsOf(world, renumbered),
    // (A grand project's site still being placed isn't saved: it isn't paid for yet.)
    props: [...world.props.all()].filter((p) => !p.draft).map((p) => ({ id: p.id, asset: p.asset, x: p.x, z: p.z, heading: p.heading, y: p.y, ...(p.building !== undefined ? { building: p.building, town: p.town } : {}), ...(p.variant ? { variant: p.variant } : {}), ...(p.scale ? { scale: p.scale } : {}), ...(p.storeys ? { storeys: p.storeys } : {}) })),
  };
}

/** A log for the save, or nothing (none yet). */
const logOf = (h: ReturnType<typeof saveLog>): { history?: NonNullable<ReturnType<typeof saveLog>> } => (h ? { history: h } : {});

/**
 * A harbour's market or standing order by depot, the depots renumbered as the save numbers them (one no longer on the
 * map is left out). They were saved under the live ids: with an earlier industry taken up since, a reload gave the
 * order to the next depot along, or dropped it.
 */
function harbourBags<K extends "gluts" | "imports">(key: K, bags: ReadonlyMap<number, Readonly<Record<string, number | undefined>>>, renumbered: ReadonlyMap<number, number>): { [P in K]?: [number, Record<string, number>][] } {
  const out: [number, Record<string, number>][] = [];
  for (const [depotId, bag] of bags) if (renumbered.has(depotId)) out.push([renumbered.get(depotId)!, { ...bag } as Record<string, number>]);
  return (out.length > 0 ? { [key]: out } : {}) as { [P in K]?: [number, Record<string, number>][] };
}

/** Where a car's load or its riders came aboard (depots renumbered), or nothing. */
function sinceOf(world: World, carId: number, goods: number, riders: number, renumbered: ReadonlyMap<number, number>): { since?: [number, number][] } {
  const h = world.economy.history;
  const out: [number, number][] = [];
  if (riders > 0) {
    for (const [from, at] of h.riderSince.get(carId) ?? []) if (renumbered.has(from)) out.push([renumbered.get(from)!, Math.round(at)]);
  } else if (goods > 0) {
    const s = h.carSince.get(carId);
    if (s && renumbered.has(s.from)) out.push([renumbered.get(s.from)!, Math.round(s.at)]);
  }
  return out.length > 0 ? { since: out.slice(0, MAX_RIDERS) } : {};
}

/** Plain engines in the box a save keeps (the last put in): only their names are theirs. Overhauled or painted ones are all kept. */
const PLAIN_BOXED = 60;

/** The engines in the toy box, the last one last. */
function boxedOf(world: World): Pick<SaveData, "boxed"> {
  const { sim, economy } = world;
  const all = [...sim.boxed];
  const plain = all.filter((id) => !economy.overhauls.has(id) && !sim.liveryOf(id));
  const gone = new Set(plain.slice(0, Math.max(0, plain.length - PLAIN_BOXED)));
  const boxed = all.filter((id) => !gone.has(id)).map((id): [number, CarLook, string, string] => [id, sim.lookOf(id), sim.nameOf(id), sim.liveryOf(id)]);
  return boxed.length > 0 ? { boxed } : {};
}

/** The yards' orders (renumbered as the depots are) and what the shipyards have built. */
function yardsOf(world: World, renumbered: ReadonlyMap<number, number>): Pick<SaveData, "yards" | "built"> {
  const yards = [...world.economy.yardOrders]
    .filter(([id]) => renumbered.has(id))
    .map(([id, o]) => ({ depot: renumbered.get(id)!, build: o.build, got: Object.fromEntries(Object.entries(o.got).filter(([, n]) => (n ?? 0) > 0)) as Record<string, number> }));
  const { shipsBuilt: ships, ferriesBuilt: ferries } = world.economy;
  return { ...(yards.length > 0 ? { yards } : {}), ...(ships + ferries > 0 ? { built: { ships, ferries } } : {}) };
}

/** Where each good on a boat came aboard (depots renumbered), or nothing. */
function boatSinceOf(world: World, b: BoatState, renumbered: ReadonlyMap<number, number>): { since?: [number, number, number][] } {
  const out: [number, number, number][] = [];
  for (const [good, s] of world.economy.history.boatSince.get(b.id) ?? []) if (renumbered.has(s.from) && Object.values(b.load).some((n) => (n ?? 0) > 0)) out.push([good, renumbered.get(s.from)!, Math.round(s.at)]);
  return out.length > 0 ? { since: out } : {};
}

/** The boats, their stops renumbered as the depots are (a stop at a depot no longer on the map is left out). */
function boatsOf(world: World, renumbered: ReadonlyMap<number, number>): Pick<SaveData, "boats"> {
  const boats: NonNullable<SaveData["boats"]> = [];
  for (const b of world.economy.boats.values()) {
    const stops = b.stops.filter((st) => renumbered.has(st.depotId));
    if (stops.length === 0) continue;
    const from = Math.max(0, stops.indexOf(b.stops[b.from]));
    const load: Record<string, number> = {};
    for (const [k, n] of Object.entries(b.load)) if (n && bargeCarries(k as CargoKind)) load[k] = n;
    boats.push({
      name: b.name,
      barges: b.barges,
      load,
      stops: stops.map((st) => [renumbered.get(st.depotId)!, st.action]),
      from,
      // (A boat that lost its next stop ties up at the one it left.)
      docked: b.docked || stops.length !== b.stops.length,
      t: b.docked || stops.length !== b.stops.length ? 0 : b.t,
      going: b.going,
      home: renumbered.get(b.home) ?? renumbered.get(stops[0].depotId)!,
      ...logOf(saveLog(world.economy.history.boats.get(b.id), (id) => renumbered.get(id) ?? -1)),
      ...boatSinceOf(world, b, renumbered),
    });
  }
  return boats.length > 0 ? { boats: boats.slice(0, MAX_BOATS) } : {};
}

/**
 * How far (mm) and how far round any piece may shift while an older save's joints are brought back in (QA's starter
 * line needs 16.9 mm and 6.04°, its curve-wide turning most).
 */
const LOAD_SHIFT = 20;
const LOAD_TURN = (7 * Math.PI) / 180;
/**
 * The work an older save's repair may take: at most this many relaxes, of at most 100 sweeps each (QA: a big old
 * save of 1,607 pieces, 700 joints past the tolerance, took 2.9 s unbounded; about 0.15 s now). Joints left over
 * stay joined as they were saved.
 */
const LOAD_RELAXES = 32;
const LOAD_RELAX: RelaxOptions = { sweeps: 100 };

/**
 * A save from before saves listed their joints: joints that joint play had taken a little past the tolerance were
 * parted by seating afresh (QA: a drawn line split after Continue). Ends that meet within the position tolerance and
 * `SAVED_JOINT_ANGLE` are joined again (`Layout.seatNearMisses`, before the trains go back on); then the loose track
 * round each such joint past the tolerance is relaxed to bring it within it. Pinned (`pinned`): stations, depots,
 * lifts and track under a train. A relax that would shift any piece further than `LOAD_SHIFT` or `LOAD_TURN` from
 * where it was saved isn't applied, and the work is bounded (`LOAD_RELAXES`): a joint not brought in stays joined
 * as saved, better a little past the tolerance and holding than a split line (the next save lists it). Returns
 * whether any piece moved.
 */
function relaxBroughtBack(layout: Layout, made: readonly number[], pinned: (id: number) => boolean): boolean {
  const loose = (ref: number) => {
    const j = layout.jointAt(ref);
    return !!j && (j.angleError > JOINT_ANGLE_TOLERANCE || j.posError > JOINT_POS_TOLERANCE);
  };
  const saved = new Map<number, Pose>();
  const fits = (moved: ReadonlyMap<number, Pose>) => {
    for (const [id, pose] of moved) {
      const from = saved.get(id) ?? layout.getPiece(id)!.pose;
      if (Math.hypot(pose.x - from.x, pose.z - from.z) > LOAD_SHIFT || angleDiff(pose.heading, from.heading) > LOAD_TURN) return false;
    }
    return moved.size > 0;
  };
  let budget = LOAD_RELAXES;
  // (Twice round: relaxing one joint can leave room to bring a neighbour in.)
  for (let pass = 0; pass < 2; pass++)
    for (const ref of made) {
      if (budget <= 0) return saved.size > 0;
      if (!loose(ref)) continue;
      const seeds = [pieceOfRef(ref), pieceOfRef(layout.joinedConnector(ref))];
      budget--;
      let moved = relaxJoints(layout, seeds, pinned, [], { ...LOAD_RELAX, strict: true });
      // (Not all within the tolerance: as near it as the relax gets without turning any joint further.)
      if (!fits(moved)) {
        budget--;
        moved = relaxJoints(layout, seeds, pinned, [], LOAD_RELAX);
      }
      if (!fits(moved)) continue;
      for (const id of moved.keys()) if (!saved.has(id)) saved.set(id, { ...layout.getPiece(id)!.pose });
      layout.nudgePieces(moved);
    }
  return saved.size > 0;
}

/**
 * A save whose every problem is a whole number over its limit, with those numbers brought down to their limits (a
 * copy: the data itself is untouched), or null when anything else is wrong too.
 */
export function mendTooBig(data: unknown, issues: readonly { code: string; path: readonly PropertyKey[]; maximum?: unknown; origin?: unknown; inclusive?: unknown }[]): unknown {
  if (issues.length === 0 || !issues.every((i) => i.code === "too_big" && i.origin === "number" && (typeof i.maximum === "number" || typeof i.maximum === "bigint") && i.path.length > 0)) return null;
  const copy: unknown = structuredClone(data);
  for (const i of issues) {
    let at: unknown = copy;
    for (const k of i.path.slice(0, -1)) at = (at as Record<PropertyKey, unknown> | null)?.[k as string];
    const last = i.path[i.path.length - 1] as string;
    if (!at || typeof at !== "object" || typeof (at as Record<string, unknown>)[last] !== "number") return null;
    const max = Number(i.maximum);
    (at as Record<string, unknown>)[last] = i.inclusive === false ? Math.ceil(max) - 1 : Math.floor(max);
  }
  return copy;
}

/**
 * What a load brought down to a limit (`clamped`) or left out (`dropped`), by what it was, counted: a load that keeps
 * everything leaves both empty (spec 2026-11-26-save-safety.md, layer 4). Said in a toast and sent as a crash report's
 * counts and names (never the map).
 */
export interface LoadReport {
  clamped: Record<string, number>;
  dropped: Record<string, number>;
}

export const newLoadReport = (): LoadReport => ({ clamped: {}, dropped: {} });

/** A schema path as a report's name: the indices left out ("depots.3.piles.0" is "depots.piles"). */
export const pathName = (path: readonly PropertyKey[]): string => path.filter((k) => typeof k === "string" && !/^\d+$/.test(k)).join(".") || "save";

const note = (to: Record<string, number> | undefined, what: string, n = 1): void => {
  if (to && n > 0) to[what] = (to[what] ?? 0) + n;
};

const COUNTED: Record<string, (n: number) => string> = {
  trains: (n) => trn(n, "{n} train", "{n} trains"),
  piles: (n) => trn(n, "{n} pile", "{n} piles"),
  loads: (n) => trn(n, "{n} wagon load", "{n} wagon loads"),
  riders: (n) => trn(n, "{n} coach's riders", "{n} coaches' riders"),
  signals: (n) => trn(n, "{n} signal", "{n} signals"),
  joints: (n) => trn(n, "{n} joint", "{n} joints"),
  boats: (n) => trn(n, "{n} boat", "{n} boats"),
  "yard orders": (n) => trn(n, "{n} yard order", "{n} yard orders"),
  ruins: (n) => trn(n, "{n} ruin", "{n} ruins"),
  "town records": (n) => trn(n, "{n} town record", "{n} town records"),
  "landed goods": (n) => trn(n, "{n} quay's goods", "{n} quays' goods"),
  "quay keeps": (n) => trn(n, "{n} good kept on a quay", "{n} goods kept on quays"),
  "barge loads": (n) => trn(n, "{n} barge load", "{n} barge loads"),
};

/** One count of a report, in words: "1 train", "2 piles", "1 number (depots.waiting)". */
function counted(what: string, n: number): string {
  const said = COUNTED[what] ?? COUNTED[what.split(".").pop()!];
  return said ? said(n) : trn(n, "{n} number ({what})", "{n} numbers ({what})||what: its name in the save, always in English: leave it out", { what });
}

/** What a load lost, for the player: null when it lost nothing. */
export function describeLoad(r: LoadReport): string | null {
  const cut = Object.entries(r.clamped).map(([k, n]) => tr("{things} cut to the limit", { things: counted(k, n) }));
  const left = Object.entries(r.dropped).map(([k, n]) => tr("{things} left out||as the game loaded", { things: counted(k, n) }));
  const all = [...left, ...cut];
  return all.length === 0 ? null : tr("Your game loaded, but this version couldn't keep all of it: {list}.", { list: all.join(", ") });
}

/** A report's counts and names alone, for a crash report ("dropped trains×1; clamped depots.piles×2"): never the map. */
export function reportLine(r: LoadReport): string {
  const part = (label: string, o: Record<string, number>) => (Object.keys(o).length ? [`${label} ${Object.entries(o).map(([k, n]) => `${k}×${n}`).join(", ")}`] : []);
  return [...part("dropped", r.dropped), ...part("clamped", r.clamped)].join("; ");
}

/** Rebuild a world from saved data. Never throws on bad input. `report`: what it clamped or dropped, counted. */
export function deserializeWorld(data: unknown, opts: { sandbox?: boolean; report?: LoadReport } = {}): Result<World, string> {
  const clamped = opts.report?.clamped;
  const dropped = opts.report?.dropped;
  // An older save: turned away (not migrated); a v12 one is read as it is (the same shape).
  const version = (data as { version?: unknown } | null)?.version;
  if (typeof version === "number" && version < MIGRATES_FROM) return err(OLDER_SAVE);
  const oldStoreys = typeof version === "number" && version < TOWN_STOREYS_FROM;
  if (typeof version === "number" && version < SAVE_VERSION) data = { ...(data as object), version: SAVE_VERSION };
  let parsed = saveSchemas().saveSchema.safeParse(data);
  /** Where numbers were brought down to a schema limit (counted once: not again as cut to a pile's cap). */
  const mendedAt = new Set<string>();
  if (!parsed.success) {
    // Only numbers over a limit (a count an upgrade took past what the schema allows: 2026-11-23, a stacked
    // warehouse's 72 planks against 40)? Brought down to the limit, and the save loads, rather than all of it lost.
    const mended = mendTooBig(data, parsed.error.issues);
    if (mended !== null) {
      const again = saveSchemas().saveSchema.safeParse(mended);
      if (again.success) {
        console.warn(`Woodrail: save mended: ${parsed.error.issues.map((i) => `${i.path.join(".")} → ${(i as { maximum?: unknown }).maximum}`).join(", ")}`);
        for (const i of parsed.error.issues) {
          note(clamped, pathName(i.path));
          mendedAt.add(i.path.join("."));
        }
        parsed = again;
      }
    }
  }
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return err(`invalid save: ${issue.path.join(".")} — ${issue.message}`); // not shown: a fault in a save, for the console
  }
  const save = parsed.data;
  const layout = new Layout();
  for (const p of [...save.pieces].sort((a, b) => a.id - b.id)) {
    if (!layout.restorePiece(p.id, p.type, { x: p.x, z: p.z, heading: p.heading }, p.y, p.flipped)) {
      return err(`invalid save: duplicate piece id ${p.id}`); // not shown: a fault in a save, for the console
    }
  }
  // Joined as they were when saved (QA: joints a drawn line closed a little past the tolerance held while playing,
  // then were refused on loading, and the line split). Pieces that meet within it, and aren't in the list, seat anyway.
  for (const [pa, ia, pb, ib] of save.joints ?? []) if (!layout.restoreJoint(connectorRef(pa, ia), connectorRef(pb, ib))) note(dropped, "joints");
  // (A save from before the wye's three levers: its one lever set every corner alike.)
  const leversOf = (id: number, state: number): number => {
    const p = save.wyeLevers === undefined ? layout.getPiece(id) : undefined;
    return p && getPieceDef(p.type, p.flipped).cornerLevers ? cornersFromOneLever(state) : state;
  };
  for (const [id, state] of save.switches) if (layout.getPiece(id)) layout.setSwitchState(id, leversOf(id, state));
  for (const id of save.pinned ?? []) layout.setPinned(id, true);
  const land = deserializeLandscape(save.landscape);
  if (!land.ok) return err(`invalid save: ${land.error}`); // not shown: a fault in a save, for the console
  const landscape = land.value;
  // A map saved before the first train's marker, with an engine on it already: its first train ran long ago, somewhere
  // else, so none is put down (null), rather than one wherever a train happens to run next.
  if (landscape.firstTrain === undefined && save.trains.some((t) => t.cars.some((c) => c.kind === "engine"))) landscape.firstTrain = null;
  const stations = new Map<number, number>();
  for (const town of landscape.towns) {
    const saved = save.towns.find((t) => t.id === town.id);
    const piece = saved ? layout.getPiece(saved.stationPieceId) : undefined;
    // (Or a big station's kit it was upgraded to, in place: src/game/station-upgrade.ts.)
    if (!piece || (piece.type !== "station" && piece.type !== town.upgraded)) return err(`invalid save: station for town ${town.id} is missing`); // not shown: a fault in a save, for the console
    if (Math.hypot(piece.pose.x - town.station.x, piece.pose.z - town.station.z) > 0.5) return err(`invalid save: station for town ${town.id} is not at its town`); // not shown: a fault in a save, for the console
    stations.set(town.id, piece.id);
  }
  const depots = new Map<number, number>();
  for (const depot of landscape.depots) {
    const type = depotPieceType(depot.kind);
    const piece = [...layout.pieceIds()].map((id) => layout.getPiece(id)!).find((p) => p.type === type && Math.hypot(p.pose.x - depot.piece.x, p.pose.z - depot.piece.z) < 0.5);
    if (!piece) return err(`invalid save: depot ${depot.id} is missing`); // not shown: a fault in a save, for the console
    depots.set(depot.id, piece.id);
  }
  // Old industries' ruins: each standing one's stub, found where it was put, as a depot's is. (One that isn't there,
  // which can't happen in play, is taken as cleared rather than the save turned away.)
  const ruins = new Map<number, number>();
  const stubs = [...layout.pieceIds()].map((id) => layout.getPiece(id)!).filter((p) => p.type === RUIN_STUB);
  for (const site of landscape.sites ?? []) {
    if (site.cleared) continue;
    const piece = stubs.find((p) => Math.hypot(p.pose.x - site.piece.x, p.pose.z - site.piece.z) < 0.5 && ![...ruins.values()].includes(p.id));
    if (piece) {
      ruins.set(site.id, piece.id);
      continue;
    }
    site.cleared = true;
    note(dropped, "ruins");
    const g = landscape.grid;
    g.forEachCell((i) => {
      if (g.feature[i] === FEAT_RUIN && g.owner[i] === site.id) {
        g.feature[i] = FEAT_NONE;
        g.owner[i] = -1;
      }
    });
  }
  // An older save's joints past the tolerance (parted by seating afresh), joined again before the trains go on.
  const broughtBack = save.joints ? [] : layout.seatNearMisses();
  // (Marks go on joints: after every joint is back. One whose joint didn't come back is dropped.)
  for (const [pieceId, index, style, mode] of save.signals ?? []) if (layout.addSignal(connectorRef(pieceId, index), style, mode === "green" ? "green" : mode) < 0) note(dropped, "signals");
  const sim = new Sim(layout);
  // The economy's depots as they were, in order: one on each depot piece and station.
  const economy = new Economy(layout, sim);
  economy.router.restore(save.switchDefaults?.map(([id, state]) => [id, leversOf(id, state)] as [number, number]));
  const expected = new Map<number, { role: string; townId: number }>();
  for (const [townId, pieceId] of stations) expected.set(pieceId, { role: "town", townId });
  for (const [depotId, pieceId] of depots) expected.set(pieceId, { role: landscape.depots[depotId].kind, townId: -1 });
  // Besides the map's own: industries the player placed (Game mode), each on a piece of its kind.
  for (const d of save.depots) {
    const piece = layout.getPiece(d.pieceId);
    // (Or a kit piece that's a cargo stop: Sandbox's loaders and unloaders.)
    const role = piece ? (INDUSTRY_ROLE[piece.type] ?? kitOf(piece.type)?.depot) : undefined;
    // (A school keeps the id of the town it's beside.)
    const townId = role === "school" && landscape.towns.some((t) => t.id === d.townId) ? d.townId : -1;
    if (!expected.has(d.pieceId) && role === d.role && ![...depots.values()].includes(d.pieceId)) expected.set(d.pieceId, { role: d.role, townId });
    // (Or a halt, Game mode's: a passenger stop of a town's on a kit piece.)
    if (!expected.has(d.pieceId) && piece && HALT_KITS.has(piece.type) && d.role === "town" && landscape.towns.some((t) => t.id === d.townId)) expected.set(d.pieceId, { role: "town", townId: d.townId });
  }
  if (save.depots.length !== expected.size) return err("invalid save: wrong number of economy depots"); // not shown: a fault in a save, for the console
  const stationIds = new Set(stations.values());
  for (const id of stationIds) economy.stationPieces.add(id);
  for (const [i, d] of save.depots.entries()) {
    const want = expected.get(d.pieceId);
    if (d.id !== i || !want || want.role !== d.role || want.townId !== d.townId) return err(`invalid save: economy depot ${d.id} doesn't match the landscape`); // not shown: a fault in a save, for the console
    expected.delete(d.pieceId);
    // A town's station stops wagons by its crane; a halt's coaches stop along its platform (its middle).
    const halt = d.role === "town" && !stationIds.has(d.pieceId) && HALT_KITS.has(layout.getPiece(d.pieceId)?.type ?? "straight-216");
    const state = d.role === "town" ? economy.addDepot("town", d.pieceId, d.townId, halt ? undefined : STATION_CRANE_AT) : economy.addDepot(d.role, d.pieceId, d.townId);
    state.auto = d.auto;
    state.waitFull = d.waitFull;
    state.takesAll = (d.role === "workshop" || d.role === "school") && d.takesAll === true;
    // A halt's own name, and the town the player chose for it (only a halt has them).
    if (halt) {
      if (d.name !== undefined) state.name = d.name;
      if (d.picked) state.picked = true;
    }
    if (d.role === "harbour") state.sheds = d.sheds ?? 0;
    // A harbour's goods kept on its quay (older saves have none: everything exported). A good it can't keep is left out.
    for (const kind of d.quayKeep ?? []) {
      if (d.role === "harbour" && (CARGO_KINDS as readonly string[]).includes(kind) && RECIPES.harbour.takes.includes(kind as CargoKind)) state.quayKeep |= 1 << CARGO[kind as CargoKind].index;
      else note(dropped, "quay keeps");
    }
    state.powerAsk = d.power ?? 0;
    if (d.role === "airport" || d.role === "mast") state.flyers = d.flyers ?? 0;
    // A workshop's keep amounts (older saves have none: the game's own).
    if (d.role === "workshop") for (const kind of CARGO_KINDS) state.keeps[CARGO[kind].index] = d.keeps?.[kind] ?? null;
    // A warehouse's store settings (older saves have none: it takes and gives everything).
    if (isStore(d.role)) {
      state.others = d.others ?? "both";
      for (const kind of CARGO_KINDS) state.modes[CARGO[kind].index] = d.modes?.[kind] ?? null;
      // Its stock levels (Keep stocked; older saves have none). Up to the most its piles may stack (as they are, below).
      const most = state.role === "warehouse" ? capAt(state) * LIFT_STACK : capAt(state);
      for (const kind of CARGO_KINDS) {
        const n = RECIPES[d.role].takes.includes(kind) ? (d.stock?.[kind] ?? 0) : 0;
        if (!RECIPES[d.role].takes.includes(kind) && d.stock?.[kind]) note(dropped, "stock levels");
        state.stock[CARGO[kind].index] = Math.min(most, n);
        if (n > most) note(clamped, "stock levels");
      }
    }
    // An industry giving several goods: which it gives (Gives / Doesn't give; anything else is dropped).
    if (givesChoice(d.role)) for (const kind of RECIPES[d.role].gives) {
      const m = d.modes?.[kind];
      if (m === "both" || m === "off") state.modes[CARGO[kind].index] = m;
    }
    // Only the piles this kind of depot uses (its input and output) can hold anything.
    const kept = pilesOf(state.role);
    // (A warehouse's piles may have stacked higher with Lift and load, set again with the research after the load.)
    const cap = state.role === "warehouse" ? capAt(state) * LIFT_STACK : capAt(state);
    for (const kind of CARGO_KINDS) {
      const n = d.piles[CARGO[kind].index] ?? 0;
      state.piles[CARGO[kind].index] = kept.includes(kind) ? Math.min(cap, n) : 0;
      if (!kept.includes(kind)) note(dropped, "piles", n > 0 ? 1 : 0);
      else if (n > cap && !mendedAt.has(`depots.${i}.piles.${CARGO[kind].index}`)) note(clamped, "piles");
    }
    state.timer = d.timer;
    if (d.role === "town" || d.role === "airport") state.waiting = d.waiting ?? 0;
    if (d.role === "town" && d.vanYard) {
      const yard: Bag = {};
      for (const k of CARGO_KINDS) if (d.vanYard[k]) yard[k] = d.vanYard[k];
      if (Object.keys(yard).length > 0) economy.vanYard.set(state.id, yard);
    }
    // Its further tracks (depot tracks): only pieces the save has (a save without: one track).
    if (d.tracks) {
      const on = (id: number) => !!layout.getPiece(id);
      const roads = d.tracks.roads.filter(on);
      if (roads.length > 0) economy.setTracks(state, roads, d.tracks.ends.filter(on), d.tracks.ladder.filter(on));
    }
    // Bought goods on a harbour's quay stay landed (the next boat doesn't take them back).
    if (d.landed) for (const kind of CARGO_KINDS) {
      const n = Math.min(d.landed[CARGO[kind].index] ?? 0, state.piles[CARGO[kind].index]);
      if ((d.landed[CARGO[kind].index] ?? 0) > n) note(clamped, "landed goods");
      if (n > 0) {
        state.piles[CARGO[kind].index] -= n;
        economy.land(state, kind, n);
      }
    }
  }
  const isTown = (townId: number): boolean => {
    const there = landscape.towns.some((t) => t.id === townId);
    if (!there) note(dropped, "town records");
    return there;
  };
  for (const [townId, n] of save.delivered) if (isTown(townId)) economy.delivered.set(townId, n);
  for (const [townId, bag] of save.deliveredGoods ?? []) {
    if (!isTown(townId)) continue;
    const goods: Bag = {};
    for (const k of CARGO_KINDS) if (bag[k]) goods[k] = bag[k];
    economy.deliveredGoods.set(townId, goods);
  }
  // (A town's fair: its month and year left, at most a fair's own, and its props by the station.)
  for (const [townId, left, year, props] of save.fairs ?? []) {
    if (!isTown(townId)) continue;
    economy.fairs.set(townId, { left: Math.min(left, FAIR_SECONDS), year: Math.min(year, FAIR_YEAR), props: [...props] });
  }
  for (const [carId, grade, left] of save.overhauls ?? []) economy.overhauls.set(carId, { grade, left: Math.min(left, OVERHAUL_SECONDS) });
  // (The Royal shed given, and its train's name and line while stored; its visits: game/royal.ts.)
  if (save.royalShed) economy.royalShed = { name: save.royalShed[0], line: save.royalShed[1] };
  for (const [townId, left, year] of save.royalVisits ?? []) if (isTown(townId)) economy.royalVisits.set(townId, { left: Math.min(left, VISIT_SECONDS), year: Math.min(year, VISIT_YEAR) });
  // (A harbour's market: what it's bought lately, each good at most a full glut: game/harbours.ts.)
  for (const [depotId, bag] of save.gluts ?? []) {
    const got: Bag = {};
    for (const k of CARGO_KINDS) if (bag[k]) got[k] = Math.min(bag[k], GLUT_MAX);
    if (Object.keys(got).length > 0) economy.gluts.set(depotId, got);
  }
  // (A harbour's standing order: what every boat brings, at most a cargo ship's load in all.)
  for (const [depotId, bag] of save.imports ?? []) {
    const got: Bag = {};
    let left = SHIP_LOADS;
    for (const k of CARGO_KINDS) {
      const n = Math.min(bag[k] ?? 0, left);
      if (n > 0) got[k] = n;
      left -= n;
    }
    if (Object.keys(got).length > 0) economy.imports.set(depotId, got);
  }
  for (const [townId, id, bag] of save.placePlans ?? []) {
    if (!isTown(townId)) continue;
    const got: Bag = {};
    for (const k of CARGO_KINDS) if (bag[k]) got[k] = bag[k];
    economy.placePlans.set(townId, { id, got });
  }
  // (Keyed by project and city, `planKey`: one of each per map, but an older map may hold several. Saved in the order started.)
  for (const [id, townId, stage, bag, prop, riders] of save.grandPlans ?? []) {
    if (!isTown(townId) || economy.grandPlans.has(planKey(id, townId))) continue;
    const got: Bag = {};
    for (const k of CARGO_KINDS) if (bag[k]) got[k] = bag[k];
    economy.grandPlans.set(planKey(id, townId), { id, townId, stage, got, prop, ...(riders ? { riders } : {}) });
  }
  for (const [townId, id, from] of save.specialties ?? []) {
    const s = specialtyOf(id);
    if (s && isTown(townId)) economy.specialties.set(townId, { id: s.id, from });
  }
  for (const [townId, bag] of save.grandGift ?? []) {
    if (!isTown(townId)) continue;
    const goods: Bag = {};
    for (const k of CARGO_KINDS) if (bag[k]) goods[k] = bag[k];
    economy.grandGift.set(townId, goods);
  }
  for (const [townId, bag] of save.roadGot ?? []) {
    if (!isTown(townId)) continue;
    const goods: Bag = {};
    for (const k of CARGO_KINDS) if (bag[k]) goods[k] = bag[k];
    economy.roadGot.set(townId, goods);
  }
  // Every saved line first, run by a train or not (`loadSavedLines`); the trains then join theirs.
  loadSavedLines(economy, save.lines ?? []);
  // Ids as saved (v14): the counters go on from the save's (and past every saved car's id); a train whose cars all
  // have ids, none taken, gets them back. Older saves: fresh ids, as before.
  const used = new Set<number>();
  let top = 0;
  for (const t of save.trains) for (const c of t.cars) if (c.id !== undefined) top = Math.max(top, c.id);
  for (const [id] of save.boxed ?? []) top = Math.max(top, id);
  sim.setIdCounters({ car: Math.max(save.ids?.car ?? 1, top + 1), train: save.ids?.train ?? 1 });
  for (const t of save.trains) {
    const lead = layout.getPiece(t.lead.pieceId);
    const path = lead ? getPieceDef(lead.type, lead.flipped).paths[t.lead.pathIndex] : undefined;
    if (!path || t.lead.s < 0 || t.lead.s > pathLength(path.geom)) {
      note(dropped, "trains");
      continue;
    }
    const ids = t.cars.every((c) => c.id !== undefined && !used.has(c.id)) && new Set(t.cars.map((c) => c.id)).size === t.cars.length ? t.cars.map((c) => c.id!) : undefined;
    const placed = sim.putBack(t.cars.map((c) => c.kind), t.lead, ids);
    if (placed.kind !== "placed") {
      note(dropped, "trains");
      continue;
    }
    if (ids) for (const id of ids) used.add(id);
    const train = sim.getTrain(placed.trainId)!;
    // Running on as it was (only where it was saved: a train put back elsewhere starts at rest).
    if (t.speed && train.bogies[0].pieceId === t.lead.pieceId && Math.abs(train.bogies[0].s - t.lead.s) < 1e-6) train.speed = t.speed;
    train.cars.forEach((car, i) => {
      if (t.cars[i].facing === -1) sim.flipCar(car.id);
      const look = t.cars[i].look;
      if (look && CAR_LOOKS[car.kind].includes(look)) sim.setLook(car.id, look);
      if (car.kind === "engine") sim.setLever(car.id, t.cars[i].lever);
      const name = t.cars[i].name;
      if (car.kind === "engine" && name) sim.setName(car.id, name);
      const livery = t.cars[i].livery;
      if (livery) sim.setLivery(car.id, livery);
      // Its train's delivery history (saved on its key engine), and where its load or its riders came aboard.
      const log = t.cars[i].history;
      if (log) economy.history.trains.set(trainKey(train), loadLog(log, (d) => !!economy.depot(d)));
      for (const [from, at] of t.cars[i].since ?? []) {
        if (!economy.depot(from)) continue;
        if (car.kind === "passenger") {
          let m = economy.history.riderSince.get(car.id);
          if (!m) economy.history.riderSince.set(car.id, (m = new Map()));
          m.set(from, at);
        } else economy.history.carSince.set(car.id, { from, at });
      }
      const on = t.cars[i].line;
      if (car.kind === "engine" && on) {
        joinSavedLine(economy, save.lines ?? [], car.id, on.id, on.next, on.via);
        if (economy.lineIdOf.get(car.id) === on.id) economy.sections.restorePlace(car.id, on.id, on);
      }
      const cargo = t.cars[i].cargo;
      if (cargo && !canCarry(car.kind, cargo.kind)) note(dropped, "loads");
      if (cargo && cargo.count > MAX_WAGON_CAPACITY) note(clamped, "loads");
      if (cargo && canCarry(car.kind, cargo.kind)) {
        // (A heavy wagon's load, the Smithy's 5, kept whole: the economy's capacity is the plain wagon's until the
        // research is applied after the load, and its 2 more were lost on every reload. Save limits' guard, 2026-11-26.)
        const capacity = economy.wagonCapacity;
        economy.wagonCapacity = MAX_WAGON_CAPACITY;
        economy.setCargo(car.id, cargo.kind, cargo.count);
        economy.wagonCapacity = capacity;
        const from = t.cars[i].landedFrom;
        if (from !== undefined && economy.depot(from)) economy.landedFrom.set(car.id, from);
      }
      // A wagon's goods switched off on its card (only goods it can carry).
      for (const kind of t.cars[i].off ?? []) if (canCarry(car.kind, kind)) economy.setCarTakes(car.id, kind, false);
      const riders = t.cars[i].riders;
      if (riders && !(car.kind === "passenger" && economy.depot(riders.from)?.role === "town")) note(dropped, "riders");
      if (riders && car.kind === "passenger" && economy.depot(riders.from)?.role === "town") {
        economy.setRiders(car.id, riders.count, riders.from);
        // (Their places, spec 2026-11-15-passenger-destinations.md: an old save's riders want anywhere.)
        if (riders.to && riders.froms && riders.to.length === riders.froms.length && riders.froms.every((f) => economy.depot(f)))
          economy.setTrips(car.id, riders.froms, riders.to.map((k) => (k >= 0 || economy.depot(-2 - k) ? k : ANYWHERE)));
      }
    });
  }
  // (Engines in the toy box, by ids no car on the map has.)
  for (const [id, look, name, livery] of save.boxed ?? []) if (!sim.hasCar(id) && CAR_LOOKS.engine.includes(look)) sim.boxSaved(id, look, name, livery);
  for (const l of save.lines ?? []) if (l.toldFull && economy.lines.has(l.id)) economy.sections.markToldFull(l.id);
  economy.sections.restored();
  // (☰ Train dispatcher (beta), as the player set it: on, it steps in once a train is stuck.)
  if (save.dispatcher || save.dispatcherOff) economy.chooseDispatcher(!!save.dispatcher);
  // The yards' orders, and what the shipyards have built.
  for (const y of save.yards ?? []) {
    const role = economy.depot(y.depot)?.role;
    const fits = (role === "boatyard" && (y.build === "tug" || y.build === "barge")) || (role === "shipyard" && (y.build === "ship" || y.build === "ferry"));
    if (!fits) {
      note(dropped, "yard orders");
      continue;
    }
    const got: Partial<Record<CargoKind, number>> = {};
    for (const [k, n] of Object.entries(y.got)) if ((CARGO_KINDS as readonly string[]).includes(k)) got[k as CargoKind] = n;
    economy.yardOrders.set(y.depot, { build: y.build, got });
  }
  economy.shipsBuilt = save.built?.ships ?? 0;
  economy.ferriesBuilt = save.built?.ferries ?? 0;
  // The boats, at the depots they call at (one whose docks are all gone isn't brought back).
  let boatId = 1;
  for (const b of save.boats ?? []) {
    const stops = b.stops.filter(([d]) => isDock(economy.depot(d))).map(([depotId, action]) => ({ depotId, action }));
    if (stops.length === 0) {
      note(dropped, "boats");
      continue;
    }
    const load: BoatState["load"] = {};
    let room = b.barges * BARGE_LOADS;
    for (const [k, n] of Object.entries(b.load)) {
      if (!(CARGO_KINDS as readonly string[]).includes(k) || !bargeCarries(k as CargoKind)) continue;
      const take = Math.min(n, room);
      if (take < n) note(clamped, "barge loads");
      if (take > 0) load[k as CargoKind] = take;
      room -= take;
    }
    const kept = stops.length === b.stops.length;
    const from = kept ? Math.min(b.from, stops.length - 1) : 0;
    const id = boatId++;
    economy.boats.set(id, { id, name: b.name, barges: b.barges, load, stops, from, docked: kept ? b.docked : true, t: kept ? b.t : 0, going: b.going, home: isDock(economy.depot(b.home)) ? b.home : stops[0].depotId, loadedAt: {} });
    // (Its history, and where its goods came aboard.)
    if (b.history) economy.history.boats.set(id, loadLog(b.history, (d) => !!economy.depot(d)));
    for (const [good, from, at] of b.since ?? []) {
      if (!economy.depot(from)) continue;
      let m = economy.history.boatSince.get(id);
      if (!m) economy.history.boatSince.set(id, (m = new Map()));
      m.set(good, { from, at });
      // (And for the boat itself, where goods still aboard came from: without it a load carried across a save wasn't
      // counted as delivered when dropped ("Float goods down the river"), and could go back onto the quay it came off.)
      const kind = CARGO_KINDS[good];
      if (kind && (load[kind] ?? 0) > 0) economy.boats.get(id)!.loadedAt[kind] = from;
    }
  }
  if (broughtBack.length > 0) {
    // (Pinned as the editor pins: map pieces, lifts, and track under a train.)
    const fixed = fixedPieces({ stations, depots, ruins });
    const pinned = (id: number) => fixed.has(id) || isLift(layout.getPiece(id)!.type) || sim.pieceOccupied(id) || !sim.liftFree(id);
    if (relaxBroughtBack(layout, broughtBack, pinned)) sim.trackChanged();
  }
  const props = new PropStore();
  for (const p of save.props ?? []) {
    // (A save from before v15: a town house's storeys are given again by the new rule, `TOWN_STOREYS_FROM`.)
    const storeys = oldStoreys && p.building !== undefined ? 0 : (p.storeys ?? 0);
    props.add(p.asset, { x: p.x, z: p.z, heading: p.heading, y: p.y }, p.id, { building: p.building, town: p.town, ...(p.variant ? { variant: p.variant } : {}), ...(p.scale ? { scale: p.scale } : {}), ...(storeys ? { storeys } : {}) });
  }
  // A save whose house squares and records disagree (a moved house's undo after its town grew) made whole again.
  healTownSquares(landscape, props);
  // Saves from before towns were built from catalogue models: their buildings get their models now.
  addTownProps(landscape, props);
  // Saves from before each town had a palette of its own: their houses are painted in it now.
  repaintOldTowns(landscape, props);
  // Saves from when a town's shops were all alike: they get their kinds now.
  varyOldShops(landscape, props);
  const world: World = { layout, sim, landscape, stations, depots, economy, props, ruins };
  // A save from before the map's sites and extra towns gains them on the land it owns, where nothing of the player's is
  // in the way (`addSitesToOldSave`). No new save version: `sites` is simply missing from such a save.
  // (A Sandbox save: no sites, ever. One from before sites gains nothing.)
  if (opts.sandbox && !landscape.siteless && (landscape.sites ?? []).length === 0) {
    landscape.sites = [];
    landscape.siteless = true;
  } else if (save.landscape.sites === undefined) addSitesToOldSave(world);
  // A save from before secrets (a Game map's, `siteless` not set): they're planned now on land it doesn't have yet, so
  // the land it buys from now on has them (src/landscape/secrets.ts). Kept from then on (saved with the land).
  if (!landscape.siteless && !landscape.secretPlan) {
    landscape.secretPlan = planSecrets(landscape.seed, landscape.coast ?? null, (px, pz) => landscape.grid.hasPlot(px, pz) || ringOf(px, pz) === 0);
    landscape.secrets ??= [];
  }
  // A save from before the summit (the game arc's first wonder, 2026-11-28): its peak planned now on land it doesn't
  // have yet (as the secrets were), so it's on the map's land for sale from now on, in view from the land it has.
  if (!landscape.siteless && landscape.secretPlan && !landscape.secretPlan.some((p) => p.kind === "summit")) {
    const top = summitPlan(landscape.seed, landscape.coast ?? null, hillsOfLand(landscape), waterOfLand(landscape), landscape.secretPlan, (px, pz) => landscape.grid.hasPlot(px, pz) || ringOf(px, pz) === 0);
    if (top) landscape.secretPlan.push(top);
  }
  // A found secret's halt that isn't on the layout (it can't be taken up: a save from elsewhere) is laid again.
  for (const s of landscape.secrets ?? []) if (s.found && haltPieceOf(layout, s) === undefined && landscape.grid.hasPlot(s.plot.px, s.plot.pz)) findSecret(world, s);
  return ok(world);
}

/**
 * One autosave per mode. Moved on with save version 8 (the landscape saved square by square): older saves can't load,
 * so the title shouldn't offer to carry them on.
 */
const STORAGE_KEYS: Record<GameMode, string> = { sandbox: "woodrail.autosave.v3", game: "woodrail.game.v2" };

/**
 * Modes whose save mustn't be written: one there couldn't be loaded and couldn't be kept aside (no room), so the map
 * the page made instead is played but never saved over it (`lockSaves`).
 */
const locked = new Set<GameMode>();

/** Never write this mode's save (its keys: the railway, session, goals, progress) again this page, but for `unlockSaves`. */
export function lockSaves(mode: GameMode): void {
  locked.add(mode);
}

/** Saves go on: what the lock was for isn't in the mode's keys any more (parked, and read back). */
export function unlockSaves(mode: GameMode): void {
  locked.delete(mode);
}

/** Locked (`lockSaves`), or the railway's a newer tab's now (`openElsewhere`: nothing lifts that but a reload). */
export const savesLocked = (mode: GameMode): boolean => locked.has(mode) || openElsewhere();

/** Save a mode's railway (`freeRoom`: `writeSave`). True when it's written. */
export function saveToStorage(world: World, mode: GameMode = "sandbox", freeRoom?: () => boolean): boolean {
  if (savesLocked(mode)) return false;
  return writeSave(mode, JSON.stringify(serializeWorld(world)), freeRoom);
}

/** Can storage be read at all? (Not where the browser blocks it: a save that fails there isn't for want of room.) */
export function storageReads(): boolean {
  try {
    localStorage.getItem(STORAGE_KEYS.game);
    return true;
  } catch {
    return false;
  }
}

/** The mode's railway as stored (its text), or null. */
export function readSave(mode: GameMode): string | null {
  try {
    return localStorage.getItem(STORAGE_KEYS[mode]);
  } catch {
    return null;
  }
}

/**
 * Write a railway's text as the mode's save (not while its saves are locked). `freeRoom`: when it doesn't fit, asked to
 * make room (a backup let go: `BackupStore.freeOne`) and tried again while it does. True when it's written.
 */
export function writeSave(mode: GameMode, raw: string, freeRoom?: () => boolean): boolean {
  for (;;) {
    // (Asked each time round: a newer tab taking the railway meanwhile, no backup would go, for ever.)
    if (savesLocked(mode)) return false;
    try {
      localStorage.setItem(STORAGE_KEYS[mode], raw);
      return true;
    } catch {
      if (!freeRoom?.()) return false;
    }
  }
}

/** Where an older save is kept (`backupKey`), not overwritten, when the game turns it away and starts afresh. */
export const backupKey = (mode: GameMode, version: number): string => `${STORAGE_KEYS[mode]}.backup-v${version}`;

/** Is this mode's autosave from an older version (one that won't load: the title says so)? */
export function hasOlderSave(mode: GameMode): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS[mode]);
    return raw !== null && olderVersion(raw) !== null;
  } catch {
    return false;
  }
}

/** The version of a save too old to load (`MIGRATES_FROM`), or null (one that loads, or not a save at all). */
function olderVersion(raw: string): number | null {
  let v: unknown;
  try {
    v = (JSON.parse(raw) as { version?: unknown } | null)?.version;
  } catch {
    return null;
  }
  return typeof v === "number" && v < MIGRATES_FROM ? v : null;
}

/** True when the mode has an autosave (valid or not: loading says which). */
export function hasSave(mode: GameMode): boolean {
  try {
    return localStorage.getItem(STORAGE_KEYS[mode]) !== null;
  } catch {
    return false;
  }
}

export function loadFromStorage(mode: GameMode = "sandbox", report?: LoadReport): Result<World, string> | null {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORAGE_KEYS[mode]);
  } catch {
    return null;
  }
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return err("autosave is not valid JSON"); // not shown: a fault in a save, for the console
  }
  const loaded = deserializeWorld(data, { sandbox: mode === "sandbox", report });
  // A save turned away (an older one, or one this build can't read): kept under a key of its own, so the fresh map's
  // autosave doesn't overwrite it. (Game mode also parks it in Your games: `SlotStore.keepUnreadable`.)
  if (!loaded.ok) keepAside(raw, loaded.error === OLDER_SAVE ? backupKey(mode, (data as { version: number }).version) : unreadableKey(mode, raw));
  return loaded;
}

/** Where a save this build couldn't read is kept, by a hash of it (so a second, different one doesn't replace it). */
export const unreadableKey = (mode: GameMode, raw: string): string => `${STORAGE_KEYS[mode]}.unreadable-${hashOf(raw)}`;

/** A short hash of a text (FNV-1a, hex). */
function hashOf(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
}

/** A save kept under `key` (once: one already there stays). False when there was no room. */
function keepAside(raw: string, key: string): boolean {
  try {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, raw);
    return true;
  } catch {
    return false;
  }
}

/** A list of ids kept beside Game mode's autosave under `key` (not while its saves are locked; nothing said if storage won't take it). */
function saveIds(key: string, ids: readonly string[]): void {
  if (savesLocked("game")) return;
  try {
    localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    // storage unavailable: each caller says what that costs
  }
}

/** The ids kept under `key` (none if there are none, or they don't read). */
function loadIds(key: string): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** Game mode: the ids of the goals done, kept beside the game's autosave. */
const GOALS_KEY = "woodrail.game.goals.v1";

// (Storage unavailable: goals are checked again from the railway next time.)
export const saveGoals = (ids: readonly string[]): void => saveIds(GOALS_KEY, ids);
export const loadGoals = (): string[] => loadIds(GOALS_KEY);

/** Game mode: the steps sent (src/stats/steps.ts: moments between goals the player doesn't see), kept as the goals are, so each goes up once a railway. */
const STEPS_KEY = "woodrail.game.steps.v1";

// (Storage unavailable: a step may be sent again next time.)
export const saveSteps = (ids: readonly string[]): void => saveIds(STEPS_KEY, ids);
export const loadSteps = (): string[] => loadIds(STEPS_KEY);

/** Game mode: the ids of the stickers earned (see `game/stickers.ts`), kept as the goals are. */
const STICKERS_KEY = "woodrail.game.stickers.v1";

// (Storage unavailable: those that hold are earned again from the railway next time.)
export const saveStickers = (ids: readonly string[]): void => saveIds(STICKERS_KEY, ids);
export const loadStickers = (): string[] => loadIds(STICKERS_KEY);

/** Game mode: the stickers seen in their tab (this device's: only what the chip's dot shows). */
const STICKERS_SEEN_KEY = "woodrail.game.stickers.seen.v1";

// (Storage unavailable: the dot shows again next time.)
export const saveStickersSeen = (ids: readonly string[]): void => saveIds(STICKERS_SEEN_KEY, ids);
export const loadStickersSeen = (): string[] => loadIds(STICKERS_SEEN_KEY);

/** Game mode's feature tips (src/game/feature-tips.ts): those done (used or tapped away) and those toasted. This device only. */
const TIPS_KEY = "woodrail.game.tips.v1";

export function saveTips(tips: { done: readonly string[]; shown: readonly string[] }): void {
  if (savesLocked("game")) return;
  try {
    localStorage.setItem(TIPS_KEY, JSON.stringify(tips));
  } catch {
    // storage unavailable: a tip may show again next time
  }
}

export function loadTips(): { done: string[]; shown: string[] } {
  const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((id): id is string => typeof id === "string") : []);
  try {
    const t = JSON.parse(localStorage.getItem(TIPS_KEY) ?? "{}") as { done?: unknown; shown?: unknown } | null;
    return { done: ids(t?.done), shown: ids(t?.shown) };
  } catch {
    return { done: [], shown: [] };
  }
}

/** Game mode: the toy box, blueprints learned and the workshop's orders (see `Progress`), beside the game's autosave. */
export const PROGRESS_KEY = "woodrail.game.progress.v1";

export function saveProgress(data: unknown): void {
  if (savesLocked("game")) return;
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(data));
  } catch {
    // storage unavailable: the toy box covers what's on the map next time
  }
}

/** The saved progress (undefined if there's none or it can't be read: start a fresh one). */
export function loadProgress(): unknown {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    return raw === null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export type { SessionData } from "./save-schema";

const sessionKey = (mode: GameMode): string => `${STORAGE_KEYS[mode]}.session`;

export function saveSession(mode: GameMode, data: SessionData): void {
  if (savesLocked(mode)) return;
  try {
    localStorage.setItem(sessionKey(mode), JSON.stringify(data));
  } catch {
    // storage unavailable: the clock and the Journal start afresh next time
  }
}

/** A mode's saved session, or null (none, or it can't be read: start afresh). */
export function loadSession(mode: GameMode): SessionData | null {
  try {
    const raw = localStorage.getItem(sessionKey(mode));
    if (raw === null) return null;
    const data: unknown = JSON.parse(raw);
    const { sessionSchema, sessionHead, sessionEntry, sessionCounts } = saveSchemas();
    const parsed = sessionSchema.safeParse(data);
    if (parsed.success) return parsed.data;
    // Something in it doesn't read (a Journal entry, most likely): keep the clock and the pause if they do, with the
    // entries that read (QA: one bad entry lost the whole session, so the date went back to Jan 2000).
    const head = sessionHead.safeParse(data);
    if (!head.success) return null;
    const j = (data as { journal?: { entries?: unknown; seq?: unknown; readSeq?: unknown } }).journal;
    const entries = (Array.isArray(j?.entries) ? j.entries : []).flatMap((e) => {
      const r = sessionEntry.safeParse(e);
      return r.success ? [r.data] : [];
    });
    const counts = sessionCounts.safeParse(j);
    const seq = counts.success ? counts.data.seq : entries.reduce((m, e) => Math.max(m, e.seq), 0);
    return { ...head.data, journal: { entries: entries.slice(-JOURNAL_CAP), seq, readSeq: counts.success ? counts.data.readSeq : seq } };
  } catch {
    return null;
  }
}

/**
 * Everything kept for a mode's railway, by storage key (what a cloud save carries, see `persist/cloud.ts`): its
 * autosave and session, and in Game mode its goals and progress too. Settings (sound, graphics, favourites, the hints
 * seen) stay with the device.
 */
/** Game mode's progress and goals keys (what two devices' cloud copies merge: `persist/progress-merge.ts`). */
export const PROGRESS_KEYS = { progress: PROGRESS_KEY, goals: GOALS_KEY, stickers: STICKERS_KEY } as const;

/**
 * Game mode's open game's keys (`persist/slots.ts`): `modeKeys("game")` less the device's own flag (a game started
 * here before), which isn't any one game's.
 */
export const GAME_SLOT_KEYS = { live: [STORAGE_KEYS.game, sessionKey("game"), GOALS_KEY, STICKERS_KEY, STEPS_KEY, PROGRESS_KEY], save: STORAGE_KEYS.game, session: sessionKey("game"), goals: GOALS_KEY, progress: PROGRESS_KEY } as const;

export function modeKeys(mode: GameMode): string[] {
  const keys = [STORAGE_KEYS[mode], sessionKey(mode)];
  return mode === "game" ? [...keys, GOALS_KEY, STICKERS_KEY, PROGRESS_KEY, GAMES_KEY] : keys;
}

/**
 * A coach's riders as saved: how many and where the first got on, and with places (spec
 * 2026-11-15-passenger-destinations.md) each one's place and stop, the depots renumbered as the save numbers them (a
 * place of a stop of its own, −2 − its depot's id, too; one whose stop has gone wants anywhere).
 */
export function savedRiders(r: Readonly<Riders>, renumbered: ReadonlyMap<number, number>): { count: number; from: number; to?: number[]; froms?: number[] } {
  const count = Math.min(r.count, MAX_RIDERS);
  const out: { count: number; from: number; to?: number[]; froms?: number[] } = { count, from: renumbered.get(r.from)! };
  if (r.to && r.froms) {
    const to: number[] = [];
    const froms: number[] = [];
    for (let i = 0; i < count; i++) {
      const from = renumbered.get(r.froms[i]);
      if (from === undefined) continue;
      const k = r.to[i];
      to.push(k >= -1 ? k : (renumbered.has(-2 - k) ? -2 - renumbered.get(-2 - k)! : ANYWHERE));
      froms.push(from);
    }
    if (to.length > 0) {
      out.count = to.length;
      out.from = froms[0];
      out.to = to;
      out.froms = froms;
    }
  }
  return out;
}
