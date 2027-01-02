import { tr } from "../i18n";
import { capAt, CARGO, CARGO_KINDS, POSTAL, RECIPES, storeLetsIn, storeLetsOut, type BoatState, type BoatStop, type BoatStopAction, type CargoKind, type DepotState, type Economy } from "../economy";
import { isWater, type Landscape } from "../landscape";
import type { Layout, Pose } from "../track";
import { courseFrom, docksAt, goesSomewhere, legBetween, poseOn, trailOf, tripDone, type Course } from "./boat-course";
import { berthFor, hullFits, hullPoints, QUAY_FACE, QUAY_MID, SHIP_HULL, type Hull } from "./berth";
import { depotPoint, QUAY, smooth } from "./harbours";
import type { World } from "./world";
import { addTo } from "../economy/goods";

/**
 * Boats the player routes (Game mode's River barges; docs/superpowers/specs/2026-11-04-water-transport.md §3): a tug
 * and its barges, bought at a river landing, sailing between docks (landings, harbours) on the same water by the
 * water's own squares, dropping and picking up goods at each as its stops say. Kinematic: a boat is a distance
 * along a way worked out once per pair of docks, moved on by game time (`tick`, once a second of play, as the harbours'
 * boats are). They pass under every bridge (toys on felt).
 */

/**
 * What barges carry: any freight good, what a wagon carries but the post (spec §5, choice D2, from players' feedback,
 * 2026-11-26: "why can't barges carry stuff like paint?"). People and mail don't go by barge.
 */
export const BARGE_GOODS: readonly CargoKind[] = CARGO_KINDS.filter((k) => !POSTAL.has(k));
/** What comes in heaps: a barge of it shows its heap model (`water-barge-logs`…); made goods ride on its deck as units. */
export const BULK: readonly CargoKind[] = ["log", "stone", "coal", "ore", "grain"];
/** Loads one barge holds (a wagon holds 3). */
export const BARGE_LOADS = 4;
/** Most barges a tug tows. */
export const MAX_BARGES = 3;
/** Most boats on a map (draw calls: spec §8). */
export const MAX_BOATS = 12;
/** How fast a tug goes (mm/s): about half a goods engine's top speed. */
export const BOAT_SPEED = 45;
/** Seconds a boat stays tied up at a dock (its goods craned off and on). */
export const DOCK_SECONDS = 8;

/** A tug's length and a barge's (mm: the catalogue's models, `water-river-tug` and `water-barge`). */
export const TUG_LENGTH = 70;
export const BARGE_LENGTH = 88;

/** Where a boat ties up beside a landing's jetty (depot coordinates: along the line, out across it). */
export const LANDING_MOOR = { t: 120, l: 100 };

/** Names for boats, in turn. */
export const BOAT_NAMES = ["Puffin", "Kingfisher", "Otter", "Heron", "Moorhen", "Teal", "Coot", "Swift", "Mallard", "Grebe", "Tern", "Wren"];

type Point = { x: number; z: number };

/** What boats need of a world: its depots, its pieces and its water. */
export type Waters = Pick<World, "economy" | "layout" | "landscape">;

/** Can boats call at this kind of depot (a dock)? */
export const isDock = (d: DepotState | undefined): d is DepotState => d?.role === "landing" || d?.role === "harbour" || d?.role === "boatyard";

/** A good barges carry. */
export const bargeCarries = (kind: CargoKind): boolean => BARGE_GOODS.includes(kind);

/** A good that comes in heaps (its barge shows a heap). */
export const isBulk = (kind: CargoKind): boolean => BULK.includes(kind);

/** How many loads a boat holds: its barges'. */
export const capacityOf = (b: BoatState): number => b.barges * BARGE_LOADS;

/** How many loads it has on. */
export function loaded(b: BoatState): number {
  let n = 0;
  for (const k of BARGE_GOODS) n += b.load[k] ?? 0;
  return n;
}

/** Where a boat ties up at a dock (world), and which way along the bank it lies, or null if the dock's piece is gone. */
export function mooring(world: Waters, depotId: number): (Point & { heading: number }) | null {
  const d = world.economy.depot(depotId);
  const piece = d && world.layout.getPiece(d.pieceId);
  if (!d || !piece) return null;
  if (d.role === "harbour") {
    const m = harbourMoor(world.landscape, world.layout, piece.pose);
    return { ...depotPoint(piece.pose, m.t, m.l), heading: m.heading };
  }
  const at = { t: d.role === "boatyard" ? LANDING_MOOR.t - 60 : LANDING_MOOR.t, l: landingMoorL(world.landscape, piece.pose) };
  return { ...depotPoint(piece.pose, at.t, at.l), heading: piece.pose.heading };
}

// ——— Water: which squares join up, and the way along them ———

interface WaterFacts {
  revision: number;
  /** Each square's stretch of water (squares joined side to side), −1 on land. */
  region: Int32Array;
}

/** By grid: worked out again only when its squares change. */
const waterCache = new WeakMap<object, WaterFacts>();

function waterOf(land: Landscape): WaterFacts {
  const g = land.grid;
  const hit = waterCache.get(g);
  if (hit && hit.revision === g.revision) return hit;
  const region = new Int32Array(g.cellCount).fill(-1);
  const stack: number[] = [];
  let n = 0;
  for (let i = 0; i < g.cellCount; i++) {
    if (region[i] !== -1 || !isWater(g.surface[i])) continue;
    region[i] = n;
    stack.push(i);
    while (stack.length > 0) {
      const c = stack.pop()!;
      const col = g.colOf(c);
      const row = g.rowOf(c);
      for (const [dc, dr] of DIRS) {
        const j = g.index(col + dc, row + dr);
        if (j !== -1 && region[j] === -1 && isWater(g.surface[j])) {
          region[j] = n;
          stack.push(j);
        }
      }
    }
    n++;
  }
  const facts = { revision: g.revision, region };
  waterCache.set(g, facts);
  return facts;
}

const DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/** The water squares at and beside a point (the square it's on, and the 8 round it). */
function waterNear(land: Landscape, p: Point): number[] {
  const g = land.grid;
  const col = g.colAt(p.x);
  const row = g.rowAt(p.z);
  const out: number[] = [];
  for (let dr = -1; dr <= 1; dr++)
    for (let dc = -1; dc <= 1; dc++) {
      const i = g.index(col + dc, row + dr);
      if (i !== -1 && isWater(g.surface[i])) out.push(i);
    }
  // The square it's on first (the nearest).
  out.sort((a, b) => Math.hypot(g.centreX(g.colOf(a)) - p.x, g.centreZ(g.rowOf(a)) - p.z) - Math.hypot(g.centreX(g.colOf(b)) - p.x, g.centreZ(g.rowOf(b)) - p.z));
  return out;
}

/** The stretch of water a point is on or beside (−1: none: it's on dry land). */
export function waterAt(land: Landscape, p: Point): number {
  const near = waterNear(land, p);
  return near.length > 0 ? waterOf(land).region[near[0]] : -1;
}

/**
 * The way by water from `a` to `b` (world points): the shortest run of water squares between them, corners rounded,
 * starting at `a` and ending at `b`; null if no water joins them. How long a trip takes is by this way's length; what's
 * drawn is the smooth course over the same squares (boat-course.ts).
 */
export function waterPath(land: Landscape, a: Point, b: Point): Point[] | null {
  const squares = waterSquares(land, a, b);
  return squares && smooth([a, ...squares, b], 2);
}

/** The middles of the water squares on the shortest way from `a` to `b`, or null. Asked when a boat sets off (cached by `Fleet`). */
function waterSquares(land: Landscape, a: Point, b: Point): Point[] | null {
  const g = land.grid;
  const starts = waterNear(land, a);
  const ends = new Set(waterNear(land, b));
  if (starts.length === 0 || ends.size === 0) return null;
  const from = new Int32Array(g.cellCount).fill(-2);
  const queue: number[] = [];
  for (const i of starts) {
    from[i] = -1;
    queue.push(i);
  }
  for (let k = 0; k < queue.length; k++) {
    const i = queue[k];
    if (ends.has(i)) {
      const cells: number[] = [];
      for (let j = i; j !== -1; j = from[j]) cells.push(j);
      cells.reverse();
      return cells.map((j) => ({ x: g.centreX(g.colOf(j)), z: g.centreZ(g.rowOf(j)) }));
    }
    const col = g.colOf(i);
    const row = g.rowOf(i);
    for (const [dc, dr] of DIRS) {
      const j = g.index(col + dc, row + dr);
      if (j === -1 || from[j] !== -2 || !isWater(g.surface[j])) continue;
      from[j] = i;
      queue.push(j);
    }
  }
  return null;
}

/** A way's length (mm). */
export function wayLength(way: readonly Point[]): number {
  let n = 0;
  for (let k = 1; k < way.length; k++) n += Math.hypot(way[k].x - way[k - 1].x, way[k].z - way[k - 1].z);
  return n;
}

// ——— Events ———

export type BoatEvent =
  /** It tied up at a dock: what it dropped and picked up there. */
  | { kind: "docked"; boatId: number; depotId: number; dropped: number; picked: number }
  /** It set off for its next stop. */
  | { kind: "sailed"; boatId: number; depotId: number }
  /** Its next stop can't be reached by water (taken up, or on other water): it waits. */
  | { kind: "stuck"; boatId: number; depotId: number };

// ——— The fleet ———

/** The way between two docks: by the squares (`length`: how long a trip takes), and as sailed (`leg`), null if none. */
interface Way {
  key: string;
  way: Point[] | null;
  length: number;
  leg: Point[] | null;
}

/**
 * What the boats do, once a second of play (`tick`), and buying and changing them (from the cards). Their state is the
 * economy's (`Economy.boats`, saved with the map); this keeps only what's worked out from it: the ways between docks.
 */
export class Fleet {
  /** Ways between docks, by "from>to", with the docks' poses and the land's revision they were found for. */
  private readonly ways = new Map<string, Way>();
  /** Each boat's course now (by boat), and the way it's over: made again when that's another, its tow left where it lies. */
  private readonly courses = new Map<number, { way: Way; course: Course | null }>();
  /** When the boats were last moved on (game seconds), so the view can place them between ticks. */
  tickedAt = 0;

  constructor(private readonly world: () => Waters) {}

  private get economy(): Economy {
    return this.world().economy;
  }

  /** Every boat, by id order. */
  all(): BoatState[] {
    return [...this.economy.boats.values()];
  }

  /** The boats at a dock or calling there. */
  callingAt(depotId: number): BoatState[] {
    return this.all().filter((b) => b.home === depotId || b.stops.some((s) => s.depotId === depotId));
  }

  /**
   * A tug and its first barge, just built at a boatyard (src/game/yards.ts): it waits there, its route that one stop,
   * for the player to give it more. Null at the most boats a map has.
   */
  launch(depotId: number): BoatState | null {
    if (this.economy.boats.size >= MAX_BOATS || !isDock(this.economy.depot(depotId))) return null;
    const ids = [...this.economy.boats.keys()];
    const id = ids.length > 0 ? Math.max(...ids) + 1 : 1;
    const used = new Set(this.all().map((b) => b.name));
    const name = BOAT_NAMES.find((n) => !used.has(n)) ?? `Boat ${id}`;
    const b: BoatState = { id, name, barges: 1, load: {}, stops: [{ depotId, action: "pick" }], from: 0, docked: true, t: 0, going: true, home: depotId, loadedAt: {} };
    this.economy.boats.set(id, b);
    return b;
  }

  /** Take a boat apart (its goods go with it): the card's Scrap. */
  scrap(boatId: number): void {
    this.courses.delete(boatId);
    this.economy.boats.delete(boatId);
  }

  /** Can this boat get to this dock by water from where it is (its home dock's water)? */
  reaches(boatId: number, depotId: number): boolean {
    const b = this.economy.boats.get(boatId);
    const there = mooring(this.world(), depotId);
    const home = b && this.anchorOf(b);
    if (!b || !there || !home || !isDock(this.economy.depot(depotId))) return false;
    const land = this.world().landscape;
    const w = waterAt(land, home);
    return w !== -1 && w === waterAt(land, there);
  }

  /** Add a dock to the end of a boat's route (planning: a tap on it); why not, or null. */
  addStop(boatId: number, depotId: number): string | null {
    const b = this.economy.boats.get(boatId);
    if (!b) return tr("No such boat");
    const d = this.economy.depot(depotId);
    if (!isDock(d)) return tr("Boats only call at landings and harbours");
    if (!this.reaches(boatId, depotId)) return tr("{boat} can't get there: it's on other water", { boat: b.name });
    const last = b.stops[b.stops.length - 1];
    if (last?.depotId === depotId) return null;
    // (Drop and pick up, as a train line's stop is by default: a landing tapped is somewhere goods come and go. With
    // Only drop after the first, a route whose first stop was taken off never loaded at all: player report 2026-11-26.)
    const leg = this.legOf(b);
    b.stops.push({ depotId, action: b.stops.length === 0 ? "pick" : "both" });
    // (On its way back to the first stop, it goes to the new one instead.)
    this.keepLeg(b, leg);
    return null;
  }

  /** Take a stop off a boat's route (it keeps at least one: where it is). */
  removeStop(boatId: number, index: number): void {
    const b = this.economy.boats.get(boatId);
    if (!b || b.stops.length <= 1 || index < 0 || index >= b.stops.length) return;
    const leg = this.legOf(b);
    b.stops.splice(index, 1);
    // (Sailing, the stop it left taken off: from the one before that, so the stop it was going to is still its next, and served.)
    if (leg && index === b.from) b.from = (b.from - 1 + b.stops.length) % b.stops.length;
    else if (b.from >= b.stops.length || index < b.from) b.from = Math.max(0, b.from - 1);
    this.keepLeg(b, leg);
  }

  /** The leg a boat's sailing, the docks it left and is going to; null while it's tied up. */
  private legOf(b: BoatState): { from: number; to: number } | null {
    return b.docked || b.stops.length < 2 ? null : { from: b.stops[b.from].depotId, to: b.stops[this.nextOf(b)].depotId };
  }

  /**
   * A sailing boat whose route changed under it: it sails on if it's still on the leg it was on (`leg`: `legOf` before
   * the change); else its way's gone, and it ties up again at the stop it left (`b.from`; the one before, that taken
   * off). (A stop taken off anywhere on
   * the route used to snap it back to its dock; a dock taken up to leave one stop left it "sailing" for good, so the
   * next stop added had it there at once, its goods delivered without a trip.)
   */
  private keepLeg(b: BoatState, leg: { from: number; to: number } | null): void {
    if (!leg || b.docked) return;
    if (b.stops.length >= 2 && b.stops[b.from].depotId === leg.from && b.stops[this.nextOf(b)].depotId === leg.to) return;
    b.docked = true;
    b.t = 0;
  }

  /** A stop's action, the next in turn: both, only pick up, only drop. */
  cycleAction(boatId: number, index: number): BoatStopAction | null {
    const s = this.economy.boats.get(boatId)?.stops[index];
    if (!s) return null;
    s.action = s.action === "both" ? "pick" : s.action === "pick" ? "drop" : "both";
    return s.action;
  }

  /** The dock it's at, or the one it sailed from. */
  private anchorOf(b: BoatState): Point | null {
    const s = b.stops[b.from] ?? b.stops[0];
    return mooring(this.world(), s?.depotId ?? b.home) ?? mooring(this.world(), b.home);
  }

  /** The way from stop `i`'s dock to stop `j`'s, cached by the docks, their poses and the land's revision. */
  wayBetween(fromDepot: number, toDepot: number): Way {
    const world = this.world();
    const a = mooring(world, fromDepot);
    const b = mooring(world, toDepot);
    const id = `${fromDepot}>${toDepot}`;
    const key = `${world.landscape.grid.revision}|${a?.x},${a?.z},${a?.heading}|${b?.x},${b?.z},${b?.heading}`;
    const hit = this.ways.get(id);
    if (hit && hit.key === key) return hit;
    const squares = a && b ? waterSquares(world.landscape, a, b) : null;
    const way = squares && smooth([a!, ...squares, b!], 2);
    const found = { key, way, length: way ? wayLength(way) : 0, leg: squares && legBetween(a!, squares, b!) };
    this.ways.set(id, found);
    return found;
  }

  /** The next stop's index after `from`. */
  private nextOf(b: BoatState): number {
    return (b.from + 1) % b.stops.length;
  }

  /**
   * The course of the trip a boat is on, or (tied up) sets off on next, or null if it has none: out along the way to its
   * next stop, after the end of the way it came in by, where its tow still lies.
   */
  private courseOf(b: BoatState): Course | null {
    if (b.stops.length < 2) return null;
    const at = b.stops[b.from].depotId;
    const way = this.wayBetween(at, b.stops[this.nextOf(b)].depotId);
    if (!way.leg) return null;
    const had = this.courses.get(b.id);
    if (had && had.way === way) return had.course;
    const g = this.world().landscape.grid;
    const course = courseFrom(this.trailAt(b, way.leg[0], had?.course ?? null), way.leg, (x, z) => {
      const cell = g.cellAtWorld(x, z);
      return cell !== -1 && isWater(g.surface[cell]);
    });
    this.courses.set(b.id, { way, course });
    return course;
  }

  /**
   * The line a boat's tow lies on at (or as it left) its dock at `p`: as it sailed in on the course it `had`, or, not
   * seen sailing (a map just loaded), the way from the last of its stops before this one that's somewhere else.
   */
  private trailAt(b: BoatState, p: Point, had: Course | null): Point[] | null {
    if (had) for (const end of [b.docked, !b.docked]) if (docksAt(had, end, p)) return trailOf(had, end);
    const n = b.stops.length;
    for (let k = 1; k < n; k++) {
      const { leg } = this.wayBetween(b.stops[(b.from - k + n) % n].depotId, b.stops[b.from].depotId);
      if (leg && goesSomewhere(leg)) return leg;
    }
    return null;
  }

  /** How far along its course a boat's tug is (mm), `extra` seconds after the last tick: at its dock till it sails. */
  private sailed(b: BoatState, course: Course, extra: number): number {
    if (b.docked) return course.start;
    const { length } = this.wayBetween(b.stops[b.from].depotId, b.stops[this.nextOf(b)].depotId);
    return course.start + (course.length - course.start) * tripDone(b.t + (b.going ? extra : 0), length / BOAT_SPEED);
  }

  /** Where a boat is now (world), and which way it faces: `extra` seconds after the last tick, for drawing between ticks. */
  where(b: BoatState, extra = 0): (Point & { heading: number }) | null {
    const course = b.docked ? null : this.courseOf(b);
    if (course) return poseOn(course, this.sailed(b, course, extra));
    return mooring(this.world(), b.stops[b.from]?.depotId ?? b.home) ?? mooring(this.world(), b.home);
  }

  /**
   * Where the tug and each of its barges are now, front to back (world, and which way each faces), `extra` seconds after
   * the last tick. The barges follow the tug along its course (`courseOf`), from the way it came in by at a dock out along
   * the way it leaves by; just bought, they lie along the bank.
   */
  poses(b: BoatState, extra = 0): (Point & { heading: number })[] {
    const out: (Point & { heading: number })[] = [];
    const spacing = (i: number) => (i === 0 ? 0 : TUG_LENGTH / 2 + 6 + (i - 0.5) * (BARGE_LENGTH + 6));
    const course = this.courseOf(b);
    if (course) {
      const d = this.sailed(b, course, extra);
      for (let i = 0; i <= b.barges; i++) out.push(poseOn(course, d - spacing(i)));
      return out;
    }
    const m = mooring(this.world(), b.stops[b.from]?.depotId ?? b.home) ?? mooring(this.world(), b.home);
    if (!m) return out;
    // (Between docks on one mooring, facing each other over a river: it lies as at its first, not end for end each call.)
    const first = b.stops.length > 1 && mooring(this.world(), b.stops[0].depotId);
    if (first && Math.hypot(first.x - m.x, first.z - m.z) < 100) m.heading = first.heading;
    for (let i = 0; i <= b.barges; i++) out.push({ x: m.x - Math.cos(m.heading) * spacing(i), z: m.z - Math.sin(m.heading) * spacing(i), heading: m.heading });
    return out;
  }

  /**
   * What it's doing, for its card, its docks named by `nameOf` (`depotLabel`, from the card: this module doesn't import
   * the names', which import the world's, which import this: a cycle).
   */
  status(b: BoatState, nameOf: (depotId: number) => string): string {
    const name = (id: number) => this.world().economy.depot(id) && nameOf(id);
    if (b.stops.length < 2) return tr("Waiting for a route: tap ✎ Route, then landings on this river, or the harbour it runs to");
    if (!b.going) return tr("Stopped");
    const next = b.stops[this.nextOf(b)].depotId;
    // (A landing moved to other water since it was put on the route: the boat waits at its dock, `stuck`.)
    if (b.docked && name(next) && !this.wayBetween(b.stops[b.from].depotId, next).way) return tr("Waiting: no way by water to {place}. Change its route", { place: name(next)! });
    if (b.docked) return tr("At {place}", { place: name(b.stops[b.from].depotId) || tr("its dock") });
    return tr("Going to {place}", { place: name(next) || tr("its next stop") });
  }

  /**
   * Move every boat on by `seconds` of play: sailing ones along their way (tying up when they get there, dropping and
   * picking up as the stop says), tied-up ones setting off when their time at the dock is up. Stops whose dock has gone
   * are dropped from routes; a boat with no dock left at all goes too.
   */
  tick(seconds: number): BoatEvent[] {
    const events: BoatEvent[] = [];
    const economy = this.economy;
    /** A dock still on the map (its depot outlives its piece till the economy tidies up). */
    const live = (id: number) => isDock(economy.liveDepot(id));
    for (const b of [...economy.boats.values()]) {
      // Docks taken up: off its route (and its home, if that went: the first stop still standing).
      const kept = b.stops.filter((s) => live(s.depotId));
      if (kept.length !== b.stops.length) {
        const fromDepot = b.stops[b.from]?.depotId;
        const leg = this.legOf(b);
        b.stops = kept;
        const at = kept.findIndex((s) => s.depotId === fromDepot);
        // (The dock it left gone: from the stop before the one it was sailing to, so that one's still its next, and served.)
        const to = at === -1 && leg ? kept.findIndex((s) => s.depotId === leg.to) : -1;
        b.from = at !== -1 ? at : to !== -1 ? (to - 1 + kept.length) % kept.length : 0;
        if (at === -1) {
          b.docked = true;
          b.t = 0;
        }
        // (Its next stop gone: it ties up at the one it left, as a save has it, not part-way along another leg.)
        this.keepLeg(b, leg);
      }
      if (!live(b.home)) b.home = b.stops[0]?.depotId ?? -1;
      if (b.stops.length === 0) {
        this.scrap(b.id);
        continue;
      }
      if (!b.going || b.stops.length < 2) {
        if (b.docked) b.t += seconds;
        continue;
      }
      if (b.docked) {
        b.t += seconds;
        if (b.t < DOCK_SECONDS) continue;
        const to = b.stops[this.nextOf(b)];
        const { way } = this.wayBetween(b.stops[b.from].depotId, to.depotId);
        if (!way) {
          events.push({ kind: "stuck", boatId: b.id, depotId: to.depotId });
          b.t = 0;
          continue;
        }
        b.docked = false;
        b.t = 0;
        events.push({ kind: "sailed", boatId: b.id, depotId: to.depotId });
        continue;
      }
      b.t += seconds;
      const next = this.nextOf(b);
      const { way, length } = this.wayBetween(b.stops[b.from].depotId, b.stops[next].depotId);
      if (way && b.t * BOAT_SPEED < length) continue;
      // There (or its way's gone: it ties up where it was going all the same, as a toy would be put there).
      b.from = next;
      b.docked = true;
      b.t = 0;
      const stop = b.stops[next];
      const done = this.serve(b, stop);
      events.push({ kind: "docked", boatId: b.id, depotId: stop.depotId, ...done });
    }
    return events;
  }

  /**
   * At a dock: drop what the dock takes (unless the stop says only pick up), then pick up goods it gives (unless only
   * drop), up to what the barges hold. At a Drop and pick up stop, as a train line's stop does: goods picked up
   * here aren't dropped here again, goods just dropped aren't picked back up, and only goods another stop on the route
   * takes are picked up (two landings, each taking and giving logs, would otherwise hand the same logs back and forth).
   */
  serve(b: BoatState, stop: BoatStop): { dropped: number; picked: number } {
    const d = this.economy.depot(stop.depotId);
    if (!d) return { dropped: 0, picked: 0 };
    let dropped = 0;
    let picked = 0;
    const both = stop.action === "both";
    const droppedHere = new Set<CargoKind>();
    const harbour = d.role === "harbour";
    // (For its history: what it dropped and picked up here, and where each pickup is for.)
    const logDrops = new Map<CargoKind, number>();
    const logPicks = new Map<CargoKind, { n: number; to: number }>();
    if (stop.action !== "pick") {
      for (const k of BARGE_GOODS) {
        const have = b.load[k] ?? 0;
        if (have <= 0 || !RECIPES[d.role].takes.includes(k)) continue;
        // (Not back onto the quay it came off, whatever the stop says: as a train doesn't hand a harbour's landed goods back.)
        if ((both || harbour) && b.loadedAt[k] === d.id) continue;
        if (d.role === "landing" && !storeLetsIn(d, k)) continue;
        const i = CARGO[k].index;
        const n = Math.min(have, capAt(d) - d.piles[i]);
        if (n <= 0) continue;
        d.piles[i] += n;
        b.load[k] = have - n;
        dropped += n;
        droppedHere.add(k);
        logDrops.set(k, n);
        if (b.loadedAt[k] !== undefined && b.loadedAt[k] !== d.id) this.economy.boatDelivered += n;
        if (b.load[k] === 0) delete b.loadedAt[k];
      }
    }
    if (stop.action !== "drop") {
      for (const k of BARGE_GOODS) {
        const i = CARGO[k].index;
        // (A harbour gives a tug only what its boats won't take: goods landed there, and goods kept on the quay.)
        const spare = harbour ? this.quaySpare(d, k) : d.piles[i];
        if (!harbour && (!RECIPES[d.role].gives.includes(k) || (d.role === "landing" && !storeLetsOut(d, k)))) continue;
        if (both && (droppedHere.has(k) || !this.takenOnRoute(b, stop, k))) continue;
        const room = capacityOf(b) - loaded(b);
        const n = Math.min(room, spare);
        if (n <= 0) continue;
        if (harbour) this.economy.takeLanded(d, k, n);
        d.piles[i] -= n;
        addTo(b.load, k, n);
        b.loadedAt[k] = d.id;
        picked += n;
        logPicks.set(k, { n, to: this.meantFor(b, stop, k) });
      }
    }
    this.economy.history.boatServed(b.id, d.id, logDrops, logPicks, b.load);
    if (dropped + picked > 0) this.economy.acceptsChanged();
    return { dropped, picked };
  }

  /**
   * What a tug may pick up of `k` at a harbour: only what its boats won't take (spec 2026-11-30-seaport-control.md §2):
   * all of a kept good's pile; of any other, only what's landed there (bought, fish, cocoa).
   */
  private quaySpare(d: DepotState, k: CargoKind): number {
    const i = CARGO[k].index;
    if (this.economy.quayKeeps(d, k)) return d.piles[i];
    return Math.min(d.piles[i], this.economy.landed.get(d.id)?.[i] ?? 0);
  }

  /** The next stop after `at` round this boat's route that drops `k` and whose dock takes it in (its depot id), or −1. */
  meantFor(b: BoatState, at: BoatStop, k: CargoKind): number {
    const i = b.stops.indexOf(at);
    const n = b.stops.length;
    for (let j = 1; j < n; j++) {
      const s = b.stops[(Math.max(0, i) + j) % n];
      if (s === at || s.depotId === at.depotId || s.action === "pick") continue;
      const d = this.economy.depot(s.depotId);
      if (d && RECIPES[d.role].takes.includes(k) && (d.role !== "landing" || storeLetsIn(d, k))) return d.id;
    }
    return -1;
  }

  /** Does a stop on this boat's route other than `at` take `k` (it drops there, and its dock takes it in)? */
  private takenOnRoute(b: BoatState, at: BoatStop, k: CargoKind): boolean {
    return b.stops.some((s) => {
      if (s === at || s.depotId === at.depotId || s.action === "pick") return false;
      const d = this.economy.depot(s.depotId);
      return !!d && RECIPES[d.role].takes.includes(k) && (d.role !== "landing" || storeLetsIn(d, k));
    });
  }
}

/** How far across from a landing's line its boats tie up: the first of a few steps out from its jetty that's water. */
export function landingMoorL(land: Landscape, pose: Pose): number {
  const g = land.grid;
  for (const l of MOOR_STEPS) {
    const p = depotPoint(pose, LANDING_MOOR.t, l);
    const cell = g.cellAtWorld(p.x, p.z);
    if (cell !== -1 && isWater(g.surface[cell])) return l + 14;
  }
  return LANDING_MOOR.l;
}

/** A tug's hull (mm: the catalogue's `water-river-tug`), for where it ties up at a harbour. */
export const TUG_HULL: Hull = { len: TUG_LENGTH, beam: 30 };
/** Water kept between a tied-up tug and the cargo ship's hull, or its lane in and out (mm). */
export const TUG_SHIP_GAP = 12;
/** Along the quay from its middle: where a tug may tie up (mm), nearest the quay's ends first, then further out. */
const TUG_SLIDES = [175, -175, 205, -205, 240, -240, 280, -280, 330, -330, 390, -390];
/** Out from the quay's face to a tug's middle (mm), nearest first. */
const TUG_OUT = [19, 27, 39, 55, 79, 110, 150];

/** Is any point of a tug's hull at `c` within `gap` of a hull of `hull` lying at `at`, facing `heading`? */
function hullsTouch(c: Point, cHeading: number, at: Point, heading: number, hull: Hull, gap: number): boolean {
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  const hl = hull.len / 2 + gap;
  const hb = hull.beam / 2 + gap;
  for (const p of hullPoints(c, cHeading, TUG_HULL)) {
    const dx = p.x - at.x;
    const dz = p.z - at.z;
    if (Math.abs(dx * cos + dz * sin) <= hl && Math.abs(-dx * sin + dz * cos) <= hb) return true;
  }
  return false;
}

/** Where a tug ties up at a harbour: depot coordinates, and the way it lies. */
export interface TugMoor {
  t: number;
  l: number;
  heading: number;
}

/** By grid: each harbour pose's tug spot, with the land's revision and the pieces' version it was found for. */
const tugMoors = new WeakMap<object, Map<string, TugMoor>>();

/**
 * Where a tug ties up at a harbour (spec 2026-11-30-seaport-control.md §2): alongside the quay's line, parallel to the
 * track, on water and clear of track (`hullFits`), and clear of the cargo ship's berth (`berthFor`, the biggest boat that
 * calls: the rowing boat ties up inside it), by `TUG_SHIP_GAP`. Spots clear of the ship's lane in and out too come
 * first, so it never sails through a tug. Nearest the quay's ends first; the quay's own spot (`QUAY`) if none fits.
 * Cached by the land's revision, the track's (laid, taken up or moved) and the pose (a boat's place is asked for on every frame drawn).
 */
export function harbourMoor(land: Landscape, layout: Layout | null, pose: Pose): TugMoor {
  const key = `${land.grid.revision}|${layout?.settledRevision ?? -1}|${pose.x},${pose.z},${pose.heading}`;
  let byKey = tugMoors.get(land.grid);
  if (!byKey) tugMoors.set(land.grid, (byKey = new Map()));
  const had = byKey.get(key);
  if (had) return had;
  if (byKey.size > 64) byKey.clear();
  const ship = berthFor(land, layout, pose, SHIP_HULL);
  const lanes = ship ? [ship, ship.approach, ...(ship.depart ? [ship.depart] : [])] : [];
  const clear = (c: Point, heading: number, withLanes: boolean) =>
    !ship || !(withLanes ? lanes : [ship]).some((s) => hullsTouch(c, heading, s, ship.heading, SHIP_HULL, TUG_SHIP_GAP));
  let found: TugMoor | null = null;
  for (const withLanes of [true, false]) {
    for (const out of TUG_OUT) {
      for (const t of TUG_SLIDES) {
        const l = QUAY_FACE + out;
        const c = depotPoint(pose, QUAY_MID + t, l);
        // (Bow toward the quay's middle: in from the river past its end, it ties up as it came.)
        const heading = t > 0 ? pose.heading + Math.PI : pose.heading;
        if (hullFits(land, layout, c, heading, TUG_HULL) && clear(c, heading, withLanes)) {
          found = { t: QUAY_MID + t, l, heading };
          break;
        }
      }
      if (found) break;
    }
    if (found) break;
  }
  const m = found ?? { t: QUAY.t, l: QUAY.l, heading: pose.heading };
  byKey.set(key, m);
  return m;
}

/** Out from a landing's line (mm) where its jetty may meet the water. */
const MOOR_STEPS = [86, 100, 114, 128];

/** Why a landing can't stand here (its jetty must reach the water), or null. */
export function landingWhy(land: Landscape, pose: Pose): string | null {
  const g = land.grid;
  let wet = 0;
  for (const t of [70, 120, 170]) {
    if (
      MOOR_STEPS.some((l) => {
        const p = depotPoint(pose, t, l);
        const cell = g.cellAtWorld(p.x, p.z);
        return cell !== -1 && isWater(g.surface[cell]);
      })
    )
      wet++;
  }
  return wet >= 2 ? null : tr("A landing goes on a bank, its jetty out over the water");
}
