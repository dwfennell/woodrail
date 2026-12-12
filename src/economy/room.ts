/**
 * The room rule (see the header of sections.ts): a line takes one train more than it has passing loops on its way, one
 * more again with both its ends fitting its longest train, and one more for each spare siding a train can step aside
 * into; the rest are held, the newest first. Here: the lines' loops and refuges as the track and stops lay them
 * (`loopsOn`, `refugesOf`), which trains each line has room for (`admit`), and their places as a save keeps them
 * (`savedPlace`). Split out of sections.ts (`Sections`), which asks it from `line` and keeps the public calls.
 */
import { getPieceDef, type Layout } from "../track";
import type { Sim, Train } from "../sim";
import { next, SEARCH, waysFrom } from "../routing/graph";
import { deadEndsOf } from "../routing/dead-ends";
import { regionOf, type Topology } from "./waiting-points";
import { RULE3 } from "./circuits";
import type { LineInfo, SectionsHost, TrainState } from "./sections";
import { CHECK_TICKS, SECTIONS_MEMO, sameNumbers, sameRefs } from "./sections-memo";

/** Rule 3 declared: a line whose trains run only one-way track needs no passing loops (§4.6): on (ROOM3=0: off). */
const ROOM3 = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).ROOM3 !== "0";

const EMPTY: ReadonlySet<number> = new Set();
/** No slots (a line with no refuges). */
const NO_SLOTS: readonly number[] = [];
/** The room (mm) a train following another into a slot leaves (the sim's `FOLLOW_GAP`, and some to stop in). */
export const FOLLOW_ROOM = 150;

/** What the room rule reads of sections. */
export interface RoomHost {
  /** Are sections on (`Sections.enabled`)? */
  enabled(): boolean;
  /** Sections' trains by engine (their moves: a train let in is on its way to where it goes). */
  readonly states: ReadonlyMap<number, TrainState>;
  /** A line's trains, topology and room, this tick. */
  line(lineId: number): LineInfo;
  /** The pieces of a line's way (`Networks.wayOf`). */
  wayOf(lineId: number): ReadonlySet<number>;
  /** Do these trains go round one way, none against another (`Circuits.oneWayRound`)? */
  oneWayRound(users: readonly number[], lineId: number): boolean;
  /** Rule 3 declared for a line's track (`Circuits.lineOneWay`)? */
  lineOneWay(engines: readonly number[], users: readonly number[]): boolean;
}

/** What `admit` worked out for a line (one object, filled afresh each time). */
export interface RoomVerdict {
  admitted: Set<number>;
  blocked: ReadonlySet<number>;
  more: number;
  spareCut: boolean;
  parked: boolean;
  other: boolean;
  oneWay: boolean;
}

export class Room {
  constructor(
    private readonly layout: Layout,
    private readonly sim: Sim,
    private readonly host: SectionsHost,
    private readonly h: RoomHost,
  ) {}

  /** What `admit` last worked out (its line's `LineInfo` fields). */
  readonly verdict: RoomVerdict = { admitted: new Set(), blocked: EMPTY, more: 0, spareCut: false, parked: false, other: false, oneWay: false };

  /**
   * A line's engines as `line` looks at it: those just come onto it (the newest last), each given its place in the order
   * trains came to the line (`joinedAt`), and when each was first seen.
   */
  seen(lineId: number, engines: readonly number[]): number[] {
    const was = this.seenOn.get(lineId);
    const fresh = engines.filter((e) => (was !== undefined && !was.has(e)) || !this.joinedAt.has(e)).sort((a, b) => a - b);
    for (const e of fresh) this.joinedAt.set(e, ++this.joins);
    if (fresh.length > 0 || !was || was.size !== engines.length) this.seenOn.set(lineId, new Set(engines));
    // (Car ids grow as trains are put down: the order they came to the track.)
    for (const e of engines) if (!this.firstSeen.has(e)) this.firstSeen.set(e, e);
    return fresh;
  }

  /** `line`'s look at each line's trains and loops, kept for one call (`keptLive`, `keptLoops`): let go. */
  forgetKept(): void {
    this.keptLive.clear();
    this.keptLoops.clear();
  }

  /**
   * The room rule for a managed line (`line`, with its trains, its peers' and those on no line working its track, and
   * its loops): which trains it has room for, the loops a train standing with no room holds, and how many more loops
   * it wants. Sets `verdict`.
   */
  admit(lineId: number, engines: readonly number[], peers: readonly number[], loose: readonly number[], looseTrains: readonly Train[], topo: Topology, loops: number, longest: number, fresh: readonly number[]): void {
    let admitted: Set<number>;
    let blocked: ReadonlySet<number> = EMPTY;
    const others: Train[] = [];
    let more = 0;
    let spareCut = false;
    let parked = false;
    let other = false;
    let oneWay = false;
    // Every other train on the track (another line's, or one standing on its own) is in the way where it stands.
    const mine = this.mineScratch;
    mine.clear();
    for (const e of engines) mine.add(this.sim.findCar(e)?.train.id ?? -1);
    for (const e of peers) mine.add(this.sim.findCar(e)?.train.id ?? -1);
    for (const t of looseTrains) mine.add(t.id);
    for (const t of this.sim.trains()) if (!t.derailed && !mine.has(t.id)) others.push(t);
    // Which trains it has room for: kept once given (a train is never left without room mid-way), more let in as
    // room allows, in the order they came to the line. Room: a train more than its passing loops (and one more for
    // its two ends: `roomOf`), less the loops a standing train it has no room for (or one not on the line) takes a
    // road of.
    admitted = this.admitted.get(lineId) ?? new Set();
    this.admitted.set(lineId, admitted);
    for (const e of [...admitted]) if (!engines.includes(e)) admitted.delete(e);
    // (Worked out afresh every `CHECK_TICKS`, or as soon as a train comes onto or leaves the line, or the track or the
    // trains not on the line change; in between, as last worked out.)
    // (As numbers: how many engines, the engines, then the other trains' ids. Not a string built every tick.)
    const key = this.slowKey;
    key.length = 0;
    key.push(engines.length, ...engines);
    for (const t of others) key.push(t.id);
    const last = this.slow.get(lineId);
    if (last && last.topo === topo && this.sim.ticks % CHECK_TICKS !== 0 && sameNumbers(last.key, key)) {
      blocked = last.blocked;
      more = last.more;
      spareCut = last.spareCut;
      parked = last.parked;
      other = last.other;
      oneWay = last.oneWay;
    } else {
      // (Copied now: the scratch is `line`'s, and what follows may ask for another line.)
      const kept = [...key];
      const order = [...engines].sort((a, b) => this.firstSeen.get(a)! - this.firstSeen.get(b)!);
      // (The loops whose roads hold a train standing that has no room (`adm`: those with room), or one not on the line.)
      // (Only its own loops: one on another line's way is none of its room.)
      const own = this.loopCount.get(lineId)?.set ?? EMPTY;
      let byParked = false;
      const roadsHeld = (adm: ReadonlySet<number>) => {
        const b = new Set<number>();
        byParked = false;
        // (One of its own it has no room for counts moving or not: it's held, and stops where it is.)
        const mark = (t: Train, moving = false) => {
          if (!moving && t.speed >= 1) return;
          for (const x of t.bogies) {
            const sl = topo.slotOf.get(x.pieceId);
            if (sl !== undefined && topo.slots[sl].kind === "road" && own.has(topo.slots[sl].loop)) b.add(topo.slots[sl].loop);
          }
        };
        for (const e of engines) {
          if (adm.has(e)) continue;
          const t = this.sim.findCar(e)?.train;
          if (t) mark(t, true);
        }
        // (Loops a train not on the line stands on: lost to the line however many it lays, whoever else is there.)
        const lineHeld = new Set(b);
        b.clear();
        for (const t of others) {
          const before = b.size;
          mark(t);
          // (Whether every one of them is another line's, running it: then it's "another train", not a parked one.)
          if (b.size > before && !(t.cars.some((c) => c.kind === "engine" && this.host.lineOf(c.id) >= 0) && this.host.drive(t) !== 0)) byParked = true;
        }
        const gone = b.size;
        for (const x of lineHeld) b.add(x);
        return { b, gone };
      };
      // (Every train working its track going round circuits one way (none could ever meet another head on: they only
      // follow, `follows`): room for all of them, however many loops (the user, 2026-11-02: a line of 3 on a ring with
      // one loop was held "too many", though they could just follow round). Else a train more than its loops, and
      // one more for its ends.)
      oneWay = this.h.oneWayRound([...engines, ...peers, ...loose], lineId);
      // (Rule 3 declared (§4.6): every piece the line's own trains run is one-way for every train working the network.
      // They can never meet a train head on, so they need no passing places either: room for all of them.)
      if (!oneWay && RULE3 && ROOM3) oneWay = this.h.lineOneWay(engines, [...engines, ...peers, ...loose]);
      // (The line's two ends are waiting places too, where its longest train fits in each: with a passing loop, they
      // make room for a train more (3 trains on one loop: 4 places, the free one moving round like the gap in a
      // sliding puzzle; stalls-verify 2026-11-10). Not with no loop: no train passes then. Nor with a loop pinned so
      // each road is one way, or one a train not on the line stands on: there the trains can't trade places so.)
      const ends = this.endsOn(lineId, topo, longest) >= 2 && [...own].every((l) => topo.loops[l].into.every((x) => x.length > 1)) ? 1 : 0;
      // (Spare sidings and platforms off its way (the user's A1): each a place a train steps aside into to let one by,
      // a train more.)
      const refuges = this.refugesOf(lineId, topo, longest).length;
      const roomOf = (adm: ReadonlySet<number>) => {
        if (oneWay) return engines.length;
        const h = roadsHeld(adm);
        return Math.max(1, loops - h.b.size + 1 + (loops >= 1 && h.gone === 0 ? ends : 0) + refuges);
      };
      // (Passing loops to lay for all its trains, past those a train not on the line stands on; 0 if it has room
      // for them all once its own held trains are let in.)
      const toLay = (gone: number) => {
        const free = loops - gone;
        const need = engines.length - 1 - (gone === 0 ? ends : 0) - free;
        return engines.length < 2 ? 0 : free < 1 ? Math.max(1, need) : Math.max(0, need);
      };
      // (Let in first those whose holding would block most: one in a section holds the single track; one at a line end
      // holds its stop; one standing on a loop's road costs only that loop, and is let in last.)
      const where = (e: number): number => {
        const t = this.sim.findCar(e)?.train;
        if (!t) return 9;
        let road = false;
        let end = false;
        let sec = false;
        for (const x of t.bogies) {
          const sl = topo.slotOf.get(x.pieceId);
          if (sl === undefined || topo.slots[sl].kind === "signal") sec = true;
          else if (topo.slots[sl].kind === "road") road = true;
          else end = true;
        }
        return sec ? 0 : end ? 1 : road ? 2 : 3;
      };
      // (The newest last: the one held when room runs out is the one just put on the line. The player put it there,
      // and can take it off again (its card's Remove, or picked up).)
      const newest = (a: number, b: number) => (this.joinedAt.get(a) ?? 0) - (this.joinedAt.get(b) ?? 0);
      // (Those whose holding would block most first, as `where` says; of those alike, the newest last.)
      const byWhere = (a: number, b: number) => where(a) - where(b) || newest(a, b);
      // (Not one standing where a train let in is on its way to: the other has it; this one is the end of its way.)
      const inWay = (e: number, adm: ReadonlySet<number>): boolean => {
        const t = this.sim.findCar(e)?.train;
        if (!t) return false;
        for (const u of adm) {
          const m = this.h.states.get(u)?.move;
          if (!m) continue;
          const dest = m.dest >= 0 ? topo.slots[m.dest]?.pieces : undefined;
          if (t.bogies.some((b) => m.steps.some((x) => x.pieceId === b.pieceId) || !!dest?.has(b.pieceId))) return true;
        }
        return false;
      };
      // Let in as many as there's room for, counting the room one frees itself (one standing alone on a loop's road
      // gives that loop back once let in). Twice round: one let in may make room for one passed over before.
      const fill = (adm: Set<number>, not = -1) => {
        const asked = order.filter((e) => !adm.has(e) && e !== not).sort(byWhere);
        for (const e of [...asked, ...asked]) {
          if (adm.has(e) || inWay(e, adm)) continue;
          adm.add(e);
          if (adm.size > roomOf(adm)) adm.delete(e);
        }
      };
      fill(admitted);
      // (A train just come with no room for it: the player's told once a line what the line has room for.)
      if (this.onFull && !this.toldFull.has(lineId) && fresh.some((e) => !admitted.has(e))) {
        this.toldFull.add(lineId);
        const room = roomOf(admitted);
        this.onFull(lineId, room, engines.length, Math.max(1, toLay(roadsHeld(admitted).gone)));
      }
      // Too many for the room left (a train came to stand on a loop's road): one gives up its room, never mid-way (only
      // one standing with no move, never one in a section: held there it'd block the line). The one whose giving up
      // lets the most run (others may be let in then), then one at a line end, then the one that came last.
      const stops = new Set(this.host.stopPieces(lineId));
      const onStop = (e: number) => !!this.sim.findCar(e)?.train.bogies.some((b) => stops.has(b.pieceId));
      for (let k = 0; k < engines.length && admitted.size > roomOf(admitted); k++) {
        // (One still running in a slot is weighed too: if it's the best, the others wait for it to stand.)
        const can = [...admitted].filter((e) => {
          const st = this.h.states.get(e);
          if (st?.move) return false;
          const w = where(e);
          return w === 1 || w === 2;
        });
        let best: { e: number; adm: Set<number>; n: number } | null = null;
        for (const e of can) {
          const adm = new Set(admitted);
          adm.delete(e);
          fill(adm, e);
          const n = adm.size <= roomOf(adm) ? adm.size : -1;
          // (Of those letting as many run: one off its stops first (held on a stop, that stop is lost to the others).)
          // (Of those letting as many run: one off its stops first (held on a stop, that stop is lost to the others),
          // then by where it stands, then the newest.)
          const cmp = !best ? -1 : n !== best.n ? best.n - n : onStop(e) !== onStop(best.e) ? (onStop(e) ? 1 : -1) : where(e) !== where(best.e) ? where(e) - where(best.e) : newest(best.e, e);
          const better = cmp < 0;
          if (better) best = { e, adm, n };
        }
        if (!best || (this.sim.findCar(best.e)?.train.speed ?? 0) >= 1) break;
        admitted.clear();
        for (const e of best.adm) admitted.add(e);
      }
      // One standing at a line end with no move gives its room to more than one held on loops' roads (each gives its
      // loop back once let in). Looked at every `CHECK_TICKS`.
      if (this.sim.ticks % CHECK_TICKS === 0 && admitted.size < engines.length)
        for (const e of [...admitted]) {
          const st = this.h.states.get(e);
          if ((st?.move) || where(e) !== 1 || (this.sim.findCar(e)?.train.speed ?? 1) >= 1) continue;
          const adm = new Set(admitted);
          adm.delete(e);
          fill(adm, e);
          if (adm.size <= admitted.size || adm.size > roomOf(adm)) continue;
          admitted.clear();
          for (const x of adm) admitted.add(x);
          break;
        }
      const held = roadsHeld(admitted);
      blocked = held.b;
      // A loop with a train not on the line standing on each of its roads cuts the line in two: no loop laid elsewhere
      // gets a train past it. Only moving one of those trains does.
      for (const l of own) {
        let roads = 0;
        let taken = 0;
        for (const sl of topo.slots) {
          if (sl.kind !== "road" || sl.loop !== l) continue;
          roads++;
          if (others.some((t) => t.speed < 1 && t.bogies.some((x) => sl.pieces.has(x.pieceId)))) taken++;
        }
        if (roads > 0 && taken === roads) spareCut = true;
      }
      // (So does one left standing, lever off, in a section on its way: on the single track there.)
      const way = this.loopCount.get(lineId)?.way ?? EMPTY;
      for (const t of others)
        if (t.speed < 1 && this.host.drive(t) === 0 && t.bogies.some((x) => way.has(x.pieceId) && topo.sectionOf.has(x.pieceId))) spareCut = true;
      // (Loops to lay: enough for its trains with its ends (`toLay`), past those a train not on the line stands on.
      // Its own held trains count as trains: once there's room they're let in and give their loop back.)
      if (engines.length > admitted.size) more = toLay(held.gone);
      parked = held.gone > 0;
      other = parked && !byParked;
      this.slow.set(lineId, { key: kept, topo, blocked, more, spareCut, parked, other, oneWay });
    }
    const v = this.verdict;
    v.admitted = admitted;
    v.blocked = blocked;
    v.more = more;
    v.spareCut = spareCut;
    v.parked = parked;
    v.other = other;
    v.oneWay = oneWay;
  }

  /** Refuges by topology and line (`refugesOf`). */
  private readonly refugeCache = new WeakMap<Topology, Map<string, { way: ReadonlySet<number>; slots: readonly number[] }>>();

  /** The trains each line has room for (kept: see `line`). */
  readonly admitted = new Map<number, Set<number>>();

  /** Per line: what `line` last worked out of its room (see there), and for what. */
  /** `line`'s scratch: the trains of the line and its peers (by train id), and its `slow` key. */
  readonly mineScratch = new Set<number>();

  readonly slowKey: number[] = [];

  readonly slow = new Map<number, { key: readonly number[]; topo: Topology; blocked: ReadonlySet<number>; more: number; spareCut: boolean; parked: boolean; other: boolean; oneWay: boolean }>();

  /** When each engine was first seen on its line (for the room rule: the first ones are let run). */
  readonly firstSeen = new Map<number, number>();

  /**
   * When each engine last came onto its line's track: put down, joined, or back from the hand or the box (a count).
   * The room rule holds the newest: the one the player has just added, and can put away again.
   */
  readonly joinedAt = new Map<number, number>();

  joins = 0;

  /** Each line's trains on the track as last seen (to tell which have just come). */
  readonly seenOn = new Map<number, ReadonlySet<number>>();

  /** Lines whose player has been told, once, that a train put on it has no room (see `onFull`). */
  readonly toldFull = new Set<number>();

  /**
   * Told once a line, when a train comes onto it with no room for it: how many trains it has room for, how many it
   * has, and how many more loops would run them all.
   */
  onFull: ((lineId: number, room: number, trains: number, more: number) => void) | null = null;

  /** Loops on each line's way, by its stops and the track's revisions. */
  // (`n` is as last asked (`shared` or not: see `loopsOn`); `plain` and `withSignals` are both, worked out together.)
  readonly loopCount = new Map<number, { stops: readonly number[]; revision: number; topo: Topology; slotCount: number; n: number; plain: number; withSignals: number; set: ReadonlySet<number>; way: ReadonlySet<number>; regions: ReadonlySet<number>; pinnedLoop: boolean }>();

  /**
   * The regions a line's network runs through (`loopsOn`'s, of it and the lines it shares a network with), kept by those:
   * the same sets, the same union.
   */
  regionsOn(lineId: number, net: { lines: readonly number[] } | undefined): ReadonlySet<number> {
    const of = (l: number) => this.loopCount.get(l)?.regions ?? EMPTY;
    const union = () => {
      const regions = new Set<number>(of(lineId));
      if (net) for (const l of net.lines) for (const r of of(l)) regions.add(r);
      return regions;
    };
    if (!SECTIONS_MEMO.on) return union();
    const from = [of(lineId)];
    if (net) for (const l of net.lines) from.push(of(l));
    const hit = this.regionsMemo.get(lineId);
    if (hit && sameRefs(hit.from, from)) {
      if (SECTIONS_MEMO.verify) {
        SECTIONS_MEMO.hits.regions++;
        const fresh = union();
        if (fresh.size !== hit.regions.size || [...fresh].some((r) => !hit.regions.has(r))) throw new Error(`sections memo: regions of line ${lineId} differ`);
      }
      return hit.regions;
    }
    const regions = union();
    this.regionsMemo.set(lineId, { from, regions });
    return regions;
  }

  private readonly regionsMemo = new Map<number, { from: readonly ReadonlySet<number>[]; regions: ReadonlySet<number> }>();

  /** A line's ends (end slots on its way) its longest train, `length` mm, fits in. */
  endsOn(lineId: number, topo: Topology, length: number): number {
    const way = this.loopCount.get(lineId)?.way;
    if (!way) return 0;
    let n = 0;
    for (const sl of topo.slots) {
      if (sl.kind !== "end" || sl.length < length) continue;
      for (const p of sl.pieces)
        if (way.has(p)) {
          n++;
          break;
        }
    }
    return n;
  }

  /**
   * Can trains going either way along the line come into a refuge through its mouth piece (its end `into` toward the
   * refuge)? A wye's leg, or a branch off a wye's straight across: from both its other ends. Not a siding off plain
   * points: only those coming at the points from their stem can run in, and with no train following another into a line
   * end (the user's decision 4) the same train would always be the one to step aside and never reach its far stop.
   */
  private bothWaysIn(mouth: number, into: number): boolean {
    const piece = this.layout.getPiece(mouth);
    if (!piece) return false;
    const def = getPieceDef(piece.type, piece.flipped);
    const from = new Set<number>();
    for (const path of def.paths) {
      if (path.to === into && path.from !== into) from.add(path.from);
      if (path.from === into && path.to !== undefined && path.to !== null && path.to !== into) from.add(path.to);
    }
    return from.size >= 2;
  }

  /**
   * Coming out of a refuge off plain points (`mouth`, come onto by its end `into`... the way it leaves by), the line
   * end it runs on to and turns in: does it hold two trains of `length` mm one behind the other? Off plain points, only
   * trains heading one way run into a refuge; the one that stepped aside gets by only by following its line-mate into
   * that end and turning behind it (`followsInto`, the user's (a)). Fuzz seed 7: that end too short, it never got by.
   */
  private convoyEndPast(topo: Topology, mouth: number, into: number, length: number): boolean {
    // (Out of the refuge: through the points from the end that leads into it, on as the track goes to a line end.)
    const piece = this.layout.getPiece(mouth);
    if (!piece) return false;
    const def = getPieceDef(piece.type, piece.flipped);
    const out = def.paths.find((q) => q.from === into || q.to === into);
    if (!out) return false;
    // (On every way the points give, through passing loops too: any line end there that holds two will do (fuzz seed
    // 125: out of the spare end and back through two loops to the far end, to turn behind the train there).)
    const seen = new Set<number>();
    const stack: { pieceId: number; exit: number; k: number }[] = [{ pieceId: mouth, exit: out.from === into ? (out.to ?? -1) : out.from, k: 0 }];
    while (stack.length > 0) {
      const at = stack.pop()!;
      if (at.exit < 0 || at.k >= SEARCH) continue;
      const n = next(this.layout, at.pieceId, at.exit);
      if (!n) continue;
      const key = n.pieceId * 8 + n.entry;
      if (seen.has(key)) continue;
      seen.add(key);
      const sl = topo.slotOf.get(n.pieceId);
      if (sl !== undefined && topo.slots[sl].kind === "end") {
        if (topo.slots[sl].length >= 2 * length + FOLLOW_ROOM) return true;
        continue;
      }
      for (const w of waysFrom(this.layout, n.pieceId, n.entry)) stack.push({ pieceId: n.pieceId, exit: w.exit, k: at.k + 1 });
    }
    return false;
  }

  /**
   * A line's refuges (the user's A1, 2026-11-13): spare sidings and platforms off its way where a train of it can step
   * aside to let another by. Line ends (end slots) not on its way, joined to it where trains going either way can run
   * in (`bothWaysIn`), that its longest train fits, with no industry on them (no depot piece) and no line's stop: their
   * slots. Worked out per topology and line way.
   */
  refugesOf(lineId: number, topo: Topology, length: number): readonly number[] {
    const way = this.loopCount.get(lineId)?.way;
    if (!way) return NO_SLOTS;
    const key = `${lineId}|${length}`;
    const hit = this.refugeCache.get(topo)?.get(key);
    if (hit && hit.way === way) return hit.slots;
    const out: number[] = [];
    // (Off plain points, only trains heading one way run in; the one that stepped aside gets by only by following its
    // line-mate into a line end and turning behind it (`followsInto`, the user's (a)): only where one of the line's ends
    // holds two of its trains. Else none (fuzz seed 7: its end too short, the one that stepped aside never got by).)
    for (let i = 0; i < topo.slots.length; i++) {
      const sl = topo.slots[i];
      if (sl.kind !== "end" || sl.length < length) continue;
      let onWay = false;
      let spare = true;
      let joined = false;
      for (const p of sl.pieces) {
        if (way.has(p)) onWay = true;
        if (this.layout.getPiece(p)?.type.startsWith("depot")) spare = false;
        const piece = this.layout.getPiece(p);
        if (!piece) continue;
        const def = getPieceDef(piece.type, piece.flipped);
        for (let c = 0; c < def.connectors.length; c++) {
          const n = next(this.layout, p, c);
          if (n && !sl.pieces.has(n.pieceId) && way.has(n.pieceId) && (this.bothWaysIn(n.pieceId, n.entry) || this.convoyEndPast(topo, n.pieceId, n.entry, length))) joined = true;
        }
      }
      if (!onWay && spare && joined) out.push(i);
    }
    let m = this.refugeCache.get(topo);
    if (!m) this.refugeCache.set(topo, (m = new Map()));
    m.set(key, { way, slots: out });
    return out;
  }

  /** Is a loop on its line's way pinned so it's no passing place (see `findLoops`)? */
  pinnedLoopOn(engine: number): boolean {
    return this.loopCount.get(this.host.lineOf(engine))?.pinnedLoop ?? false;
  }

  /**
   * `loopsOn` within one `line` call: looked up (its stops asked for and compared) once, then each ask only sets which
   * count it last gave (`passingLoops` reads that), as `loopsOn` does. Nothing it's worked out from changes within the
   * call. (`SECTIONS_MEMO`; `verify`: asked afresh too.)
   */
  loopsNow(lineId: number, topo: Topology, shared = false): number {
    if (!SECTIONS_MEMO.on) return this.loopsOn(lineId, topo, shared);
    const hit = this.keptLoops.get(lineId);
    if (hit && hit.topo === topo) {
      hit.n = shared ? hit.withSignals : hit.plain;
      if (SECTIONS_MEMO.verify) {
        SECTIONS_MEMO.hits.loops++;
        const fresh = this.loopsOn(lineId, topo, shared);
        if (fresh !== hit.n || this.loopCount.get(lineId) !== hit) throw new Error(`SECTIONS_MEMO: loopsOn(${lineId}) kept ${hit.n}, fresh ${fresh}`);
      }
      return hit.n;
    }
    const n = this.loopsOn(lineId, topo, shared);
    this.keptLoops.set(lineId, this.loopCount.get(lineId)!);
    return n;
  }

  readonly keptLoops = new Map<number, { topo: Topology; n: number; plain: number; withSignals: number }>();

  /** The host's `live` within one `line` call: asked once a line (it goes over every routed engine). */
  liveNow(lineId: number): readonly number[] {
    if (!SECTIONS_MEMO.on) return this.host.live(lineId);
    const hit = this.keptLive.get(lineId);
    if (hit) {
      if (SECTIONS_MEMO.verify) {
        SECTIONS_MEMO.hits.live++;
        if (!sameNumbers(hit, this.host.live(lineId))) throw new Error(`SECTIONS_MEMO: live(${lineId}) kept ${hit}`);
      }
      return hit;
    }
    const live = this.host.live(lineId);
    this.keptLive.set(lineId, live);
    return live;
  }

  readonly keptLive = new Map<number, readonly number[]>();

  /**
   * Passing loops on a line's ways between its stops (−1: none of its ways touch a slot: it's left alone). `shared`:
   * signals' waiting points count as slots too (a one-train line taking turns in a network: see `line`).
   */
  private loopsOn(lineId: number, topo: Topology, shared = false): number {
    const stops = this.host.stopPieces(lineId);
    const hit = this.loopCount.get(lineId);
    // (Kept by its stops, the track's revision and the topology (pinning a loop's switches changes it, not the track's
    // revision). Only the count depends on `shared`, so both are worked out at once: `line` asks for a line both ways
    // in a tick (`turns`), and keyed by `shared` too it was worked out afresh at every ask.)
    if (hit && hit.topo === topo && hit.revision === this.layout.revision && hit.slotCount === topo.slots.length && sameNumbers(hit.stops, stops)) {
      hit.n = shared ? hit.withSignals : hit.plain;
      return hit.n;
    }
    const loops = new Set<number>();
    const way = this.h.wayOf(lineId);
    let slots = 0;
    let signalSlots = 0;
    for (const piece of way) {
      const s = topo.slotOf.get(piece);
      if (s === undefined) continue;
      // (A waiting point alone doesn't make a line managed: an oval with signals is the sim's block working, §3.4.)
      // (Sharing a network with other lines, signals' waiting points count too: it takes its turns with theirs.)
      if (topo.slots[s].kind !== "signal") slots++;
      else signalSlots++;
      if (topo.slots[s].kind === "road") loops.add(topo.slots[s].loop);
    }
    const plain = slots === 0 ? -1 : loops.size;
    const withSignals = slots + signalSlots === 0 ? -1 : loops.size;
    const n = shared ? withSignals : plain;
    // (Its network: the slots and sections its ways run through, and its loops' other roads. A train elsewhere, on
    // track it doesn't use or a layout of its own, is none of its business.)
    const regions = new Set<number>();
    for (const p of way) {
      const r = regionOf(topo, p);
      if (r !== null) regions.add(r);
    }
    for (const sl of topo.slots) if (sl.kind === "road" && loops.has(sl.loop)) regions.add(sl.id);
    // (A dead end its ways go into, all of it: a train anywhere in there is in its way going in (routing spec §5 rule 8).)
    const ends = deadEndsOf(this.layout);
    if (ends.mouths.length > 0) {
      const touched = new Set<number>();
      for (const p of way) {
        const r = ends.regionOf.get(p);
        if (r !== undefined) touched.add(r);
      }
      for (const r of touched)
        for (const p of ends.mouths[r].pieces) {
          const x = regionOf(topo, p);
          if (x !== null) regions.add(x);
        }
    }
    // (A loop on its way pinned so every train takes one road: no passing place till it's unpinned.)
    const pinnedLoop = topo.pinnedLoops.some((pl) => pl.pieces.some((p) => way.has(p)));
    this.loopCount.set(lineId, { stops, revision: this.layout.revision, topo, slotCount: topo.slots.length, n, plain, withSignals, set: loops, way, regions, pinnedLoop });
    return n;
  }

  /** Passing loops on a line's ways, as last worked out (−1: not known, or none of its ways touch a slot). */
  passingLoops(lineId: number): number {
    return this.loopCount.get(lineId)?.n ?? -1;
  }

  /**
   * What a save keeps of an engine's place on its line: when it came (`joinedAt`: the newest is the one held), and
   * whether its line has no room for it now.
   */
  savedPlace(engine: number): { joined?: number; held?: true } {
    const joined = this.joinedAt.get(engine);
    const lineId = this.host.lineOf(engine);
    const info = this.h.enabled() && lineId >= 0 ? this.h.line(lineId) : null;
    const held = !!info?.managed && info.engines.includes(engine) && !info.admitted.has(engine);
    return { ...(joined !== undefined ? { joined } : {}), ...(held ? { held: true as const } : {}) };
  }

  /** A loaded engine's place on its line, as saved (`savedPlace`): when it came, and (not held) that it has room. */
  restorePlace(engine: number, lineId: number, place: { joined?: number; held?: boolean }): void {
    if (place.joined !== undefined) {
      this.joinedAt.set(engine, place.joined);
      this.joins = Math.max(this.joins, place.joined);
    }
    if (place.held) this.heldOnLoad.add(lineId);
    else {
      let adm = this.admitted.get(lineId);
      if (!adm) this.admitted.set(lineId, (adm = new Set()));
      adm.add(engine);
    }
  }

  /**
   * Loading done: lines with no train held keep no admission of their own from the save (worked out afresh, as
   * ever); those with one held keep theirs, so the same train stays held.
   */
  restored(): void {
    for (const lineId of [...this.admitted.keys()]) if (!this.heldOnLoad.has(lineId)) this.admitted.delete(lineId);
    this.heldOnLoad.clear();
  }

  private readonly heldOnLoad = new Set<number>();

  /** Has this line's player been told it's full (`onFull`)? Kept in a save, so it isn't said again. */
  toldFullOn(lineId: number): boolean {
    return this.toldFull.has(lineId);
  }

  markToldFull(lineId: number): void {
    this.toldFull.add(lineId);
  }

  putAwayFor(engine: number): number {
    const lineId = this.host.lineOf(engine);
    if (lineId < 0) return -1;
    const info = this.h.line(lineId);
    if (!info.managed || !info.engines.includes(engine)) return -1;
    let best = -1;
    for (const e of info.engines) {
      if (info.admitted.has(e)) continue;
      if (e === engine) return e;
      if (best === -1 || (this.joinedAt.get(e) ?? 0) > (this.joinedAt.get(best) ?? 0)) best = e;
    }
    return best;
  }
}
