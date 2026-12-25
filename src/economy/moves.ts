/**
 * Sections' moves (see the header of sections.ts): the way a train is granted from its slot to the next (`wayOn`), who
 * else is on it or coming at it (`sectionUser`, `slotUser`, `sameWayAhead`, `comingAt`), who may follow whom
 * (`follows`, `followsInto`, `permits`), asking for a move at a slot's end (`ask`), and a train in a section with no
 * move asking for the rest of its way (`recover`), stepping aside into a refuge on the way. What's left of sections'
 * move logic (routing redesign §3.14). Split out of sections.ts (`Sections`), which grants and books what these find,
 * holds the train otherwise, and keeps the trains' states.
 */
import { connectorRef, getPieceDef, indexOfRef, pieceOfRef, pointsWayFrom, type Layout } from "../track";
import { ROAD_MARGIN, SIM_HZ, trainOn, type Cursor, type Sim, type Train } from "../sim";
import { againstOneWay, next, SEARCH, waysFrom } from "../routing/graph";
import { moreAgainst, plan, planWay, type Lap, type Plan } from "../routing/plan";
import { stubRule, type StubRule } from "../routing/stubs";
import { deadEndsOf, mouthWay } from "../routing/dead-ends";
import { engineOf, trainLength } from "../sim/train-cars";
import type { Booked, HoldKind, TrackBookings } from "../routing/bookings";
import { blockEdge, branches, lengthOfPath, signalWayOut, type Loop, type SignalWay, type Slot, type Topology } from "./waiting-points";
import type { Circuits } from "./circuits";
import type { Feasible } from "./feasible";
import type { Networks } from "./networks";
import { FOLLOW_ROOM, type Room } from "./room";
import { RULE3 } from "./circuits";
import type { BlockWait, LineInfo, SectionsHost, Step, TrainState, Way } from "./sections";

/** A dead end that branches takes one train per line end, not one in all (routing redesign §4.6): on (PER_END=0: off). */
const PER_END = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).PER_END !== "0";

/** A way into a dead end (`Sections.regionWay`): its pieces there, the line end's slot, its choices at points, and
 * whether it runs against a one-way signal. */
interface RegionWay {
  pieces: ReadonlySet<number>;
  end: number;
  choices: ReadonlyMap<number, number>;
  against: boolean;
}

/** Sections ask the dispatcher's grant for a train it holds, not their own move for it (`dispatchedWay`): on (DISP_SECTIONS=0: off). */
/**
 * `waitsFor` reads a train the dispatcher holds, the one asked of, by the dispatcher's wait (`dispatchedWaitsOn`), not sections' stale row
 * (boxed in on a line with a passing loop, dispatcher on: a hand-run train kept off the loop's free road beside the
 * routed one standing at its stop there, as going out the same way, while that one waited on it; a ring said stuck):
 * on (DISP_WAITS=0: off).
 */
export const DISP_WAITS = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).DISP_WAITS !== "0" };
/**
 * `DISP_TURN`: a train on no line at its loop road's end gives way to a train the dispatcher holds in the loop's other
 * road, waiting on it `DISP_TURN_S` (ring1 2×mix opposed: the hand-run train ran on through the loop each lap, and the
 * routed one, its way out onto the line the hand-run one was taking, never had a turn). It stands in its road, off the
 * line; the routed one goes. DISP_TURN=0: off.
 */
export const DISP_TURN = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).DISP_TURN !== "0" };
const DISP_TURN_S = Number(((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).DISP_TURN_S ?? 20);
export const DISP_SECTIONS = { on: ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).DISP_SECTIONS !== "0" };
/** A train waiting this long (s) at its slot's end keeps what it waits for from later askers (`firstCome`). */
export const FIRST_COME_S = 10;
/** How long (sim ticks, 2 s) `convoy` keeps a probe's "no slot that way" for the same train, signal, stop and points. */
const PROBE_KEEP = 240;
/** Every switch as it lies: the one way a train with no route runs through it. */
export const LIES = () => true;
/**
 * A way's `dest` when it ends at a dead end: short of a train its line has no room for (or a loop both of whose roads
 * such trains hold). Never granted: the train waits where it is for the held one (`deadEndWait`), and its stops beyond
 * (`Way.deadEnd`) can't be reached while the line is full (`unreachable`).
 */
const DEAD_END = -2;
/** `sectionUser` with a way known counts only what another train holds on that way (SECTION_ALONG=1, measuring only; off: anywhere in the section, as before step 5). */
const SECTION_ALONG = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).SECTION_ALONG === "1";
/** How far on (pieces) a train whose front is off another's way is followed, to see if it comes onto it head on (`sameWayAhead`). */
const FOLLOW_LOOK = 48;
/** `sameWayAhead` takes a train with an axle on the way going against it as in the way, not ahead: on (TAIL_AGAINST=0: off). */
/** How recent (s) a line-end turn is for `TAIL_AGAINST`: its wait in the road it turned in, and a little more. */
const TURNED_S = 60;
export const TAIL_AGAINST = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).TAIL_AGAINST !== "0";
/** Rule 3 into a loop road or waiting point a train ahead stands in (`followsIn`): on (FOLLOW_IN=0: off). */
const FOLLOW_IN = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).FOLLOW_IN !== "0";

/** A train on no line not held far back for a slot the dispatcher's train holds (`recover`): on (LOOSE_PASS=0: off). */
const LOOSE_PASS = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).LOOSE_PASS !== "0";

/** What sections' moves read of sections. */
export interface MovesHost {
  /** Sections' trains by engine. */
  readonly states: ReadonlyMap<number, TrainState>;
  /** First come, first served between loop roads (`Sections.fair`)? */
  fair(): boolean;
  readonly circuits: Circuits;
  readonly nets: Networks;
  readonly feas: Feasible;
  readonly room: Room;
  /** A train's front cursor (its tail's, flipped, `back`). */
  front(train: Train, back: boolean): Cursor;
  /** Does its line have room for `u` (`Sections.hasRoom`)? */
  hasRoom(info: LineInfo, u: number): boolean;
  /** The trains not working a line's track (`Sections.othersOf`). */
  othersOf(info: LineInfo): Train[];
  /** Another train holding track where `on` says, in the table (`Sections.otherOn`): its engine, or −1. */
  otherOn(info: LineInfo, on: (pieceId: number) => boolean, opts?: { own?: Train; kind?: HoldKind; standing?: boolean; moving?: boolean }): number;
  holdsIn(trainId: number, section: number, topo: Topology, along?: ReadonlyMap<number, number>, engine?: number): boolean;
  /** Hold a train (`Sections.hold`): its wait, and the rule of sections' own that holds it. */
  hold(st: TrainState, wait: BlockWait, policy?: string | null): void;
  roomWait(st: TrainState, info: LineInfo): BlockWait;
  /** Grant a train a move on this way, booked (`Sections.grant`); false: refused. */
  grant(st: TrainState, way: Way, info: LineInfo): boolean;
  engineOfTrain(t: Train): number;
}

export class Moves {
  constructor(
    private readonly layout: Layout,
    private readonly sim: Sim,
    private readonly host: SectionsHost,
    private readonly books: TrackBookings,
    private readonly h: MovesHost,
  ) {}

  /** Is train `u` all on `standing`'s pieces and none on way `along`? */
  private offWay(u: number, along: ReadonlyMap<number, number>, standing: ReadonlySet<number>): boolean {
    const t = this.sim.findCar(u)?.train;
    return !!t && t.bogies.every((b) => standing.has(b.pieceId)) && !t.bogies.some((b) => along.has(b.pieceId));
  }

  /** Is train `u` standing with no move, waiting (along a chain of waits) on `engine`? */
  private waitsHere(u: number, engine: number): boolean {
    return this.standing(u) && this.waitsFor(u, engine);
  }

  /** Is train `u` standing, with no move held? */
  private standing(u: number): boolean {
    if (this.h.states.get(u)?.move) return false;
    const t = this.sim.findCar(u)?.train;
    return !!t && t.speed < 1;
  }

  /** Is `engine`'s train in a dead-end region (so going anywhere, it's coming out)? */
  private comingOut(engine: number): boolean {
    const t = this.sim.findCar(engine)?.train;
    if (!t) return false;
    const ends = deadEndsOf(this.layout);
    return ends.mouths.length > 0 && t.bogies.some((b) => ends.regionOf.has(b.pieceId));
  }

  /** Is train `u` off way `along`, or on it ahead going the same way (`sameWayAhead`)? */
  private clearOrAhead(u: number, along: ReadonlyMap<number, number>): boolean {
    const t = this.sim.findCar(u)?.train;
    if (!t) return true;
    return !t.bogies.some((b) => along.has(b.pieceId)) || this.sameWayAhead(u, along);
  }

  /**
   * The train (by name) in dead-end region `r`, or with a move granted into it, other than `engine`'s; −1: none.
   */
  private inDeadEnd(r: number, engine: number, own: Train | undefined): number {
    const ends = deadEndsOf(this.layout);
    const pieces = ends.mouths[r].pieces;
    for (const t of this.sim.trains()) {
      if (t === own || t.derailed) continue;
      if (t.bogies.some((b) => pieces.has(b.pieceId))) return engineOf(t);
    }
    const now = this.sim.ticks;
    for (const [u, st] of this.h.states) {
      if (u === engine) continue;
      if (this.claims(st, r, now)) return u;
      if (this.moveOn(u, st, pieces)) return u;
    }
    return -1;
  }

  /**
   * Is `u`'s move onto any of `pieces`: sections' own, or for a train the dispatcher holds its grant (`dispatchedWay`):
   * sections' own move for it goes stale once the dispatcher takes it (fuzz seed 171, dispatcher on: a dead end taken as
   * claimed for a minute by the routed train's move sections had made for it at the start, the train long gone).
   */
  private moveOn(u: number, st: TrainState, pieces: ReadonlySet<number>): boolean {
    const dw = DISP_SECTIONS.on ? this.host.dispatchedWay?.(u) : undefined;
    if (dw) {
      for (const p of dw) if (pieces.has(p)) return true;
      return false;
    }
    return !!st.move?.steps.some((x) => pieces.has(x.pieceId));
  }

  /**
   * Does `st`'s train claim dead-end region `r`: found free on its way in at its last ask, and it hasn't asked again
   * since, nor come onto another piece, nor stopped being sections' (routing redesign step 7: the claim lasts till its
   * next look, not a time (`CLAIM_TICKS` as was): granted, its booking keeps it; refused, its next ask claims it again).
   */
  private claims(st: TrainState, r: number, now: number): boolean {
    if (st.claim !== r) return false;
    if (st.claimAt !== st.askedAt || now - (st.capAt ?? -Infinity) > 2) return false;
    const t = this.sim.findCar(st.engine)?.train;
    return !!t && this.host.drive(t) !== 0;
  }

  /**
   * A train's way into dead-end region `r` from its first piece (`start`), choosing at points by `pick` (or `choose`'s
   * way at those it names): the region's pieces it runs over to the line end it goes to, with that line end's pieces,
   * and the line end's slot (−1: it comes to none).
   */
  private regionWay(topo: Topology, r: number, start: { pieceId: number; entry: number }, pick: (p: { pieceId: number; entry: number }, ways: ReturnType<typeof waysFrom>) => ReturnType<typeof waysFrom>[number], choose: ReadonlyMap<number, number> | null): RegionWay {
    const { layout } = this;
    const ends = deadEndsOf(layout);
    const pieces = new Set<number>();
    const choices = new Map<number, number>();
    let against = false;
    let p: { pieceId: number; entry: number } | null = start;
    for (let k = 0; p && k < SEARCH && ends.regionOf.get(p.pieceId) === r; k++) {
      pieces.add(p.pieceId);
      const sl = topo.slotOf.get(p.pieceId);
      if (sl !== undefined && topo.slots[sl].kind === "end") {
        for (const x of topo.slots[sl].pieces) pieces.add(x);
        return { pieces, end: sl, choices, against };
      }
      const ways = waysFrom(layout, p.pieceId, p.entry);
      if (ways.length === 0) break;
      const c = choose?.get(p.pieceId);
      const w = c !== undefined ? (ways.find((x) => x.path === c) ?? ways[0]) : pick(p, ways);
      if (ways.length > 1) choices.set(p.pieceId, w.path);
      if (w.exit < 0) break;
      if (againstOneWay(layout, p.pieceId, w.exit)) against = true;
      p = next(layout, p.pieceId, w.exit);
    }
    return { pieces, end: -1, choices, against };
  }

  /**
   * Every way into dead-end region `r` from `start` (`regionWay` for each choice at its points; one under the train goes
   * the way it lies), in the order the points' ways are listed.
   */
  private regionWays(topo: Topology, r: number, start: { pieceId: number; entry: number }, under: ReadonlyMap<number, number>): RegionWay[] {
    const { layout } = this;
    const ends = deadEndsOf(layout);
    const out: RegionWay[] = [];
    const todo: Map<number, number>[] = [new Map()];
    for (let n = 0; todo.length > 0 && n < 16; n++) {
      const choose = todo.shift()!;
      // (The first points not yet chosen: each of their ways is another way in.)
      let open = -1;
      let openWays: ReturnType<typeof waysFrom> = [];
      const w = this.regionWay(topo, r, start, (p, ways) => {
        const lies = under.get(p.pieceId);
        if (lies !== undefined) return ways.find((x) => x.path === lies) ?? ways[0];
        if (open === -1) {
          open = p.pieceId;
          openWays = ways;
        }
        return ways[0];
      }, choose);
      if (open === -1 || !ends.regionOf.has(open)) {
        out.push(w);
        continue;
      }
      for (const x of openWays) todo.push(new Map([...choose, [open, x.path]]));
    }
    return out;
  }

  /**
   * The train (by name) on the pieces of a way into dead-end region `r` (`regionWay`), or with a move granted over them,
   * or that claimed a way in over them, other than `engine`'s; −1: none.
   */
  private inRegionWay(r: number, pieces: ReadonlySet<number>, engine: number, own: Train | undefined): number {
    for (const t of this.sim.trains()) {
      if (t === own || t.derailed) continue;
      if (t.bogies.some((b) => pieces.has(b.pieceId))) return engineOf(t);
    }
    const now = this.sim.ticks;
    for (const [u, st] of this.h.states) {
      if (u === engine) continue;
      if (this.claims(st, r, now) && (!st.claimWay || [...st.claimWay].some((p) => pieces.has(p)))) return u;
      if (this.moveOn(u, st, pieces)) return u;
    }
    return -1;
  }

  /**
   * At points just outside a dead end's mouth, come onto from it (coming out): the way `w`, unless a train stands or
   * comes on its road facing this one and another way has none (`mouthWay`; for a routed train, one that still reaches
   * `target`, and against no more one-way signals: `moreAgainst`). Elsewhere `w`.
   */
  private outOfDeadEnd(own: Train | undefined, at: { pieceId: number; entry: number }, ways: readonly { option: number; path: number; exit: number }[], w: { option: number; path: number; exit: number }, target: number, lap?: Lap): { option: number; path: number; exit: number } {
    // (Round its line's lap: not out the other way round, though a train faces it on the lap's road (it waits for it).)
    if (lap) return w;
    const reaches = target < 0 ? undefined : (x: { option: number; path: number; exit: number }) => planWay(this.layout, at.pieceId, at.entry, [{ option: 0, path: x.path, exit: x.exit }], target, undefined, undefined, undefined, undefined, this.stubsFor(own)) !== -1 && !moreAgainst(this.layout, at.pieceId, at.entry, ways, target, x.option, w.option, this.stubsFor(own));
    const o = mouthWay(this.layout, this.sim, own, at.pieceId, at.entry, ways, w.option, reaches);
    return o === w.option ? w : (ways.find((x) => x.option === o) ?? w);
  }

  /** Along a way's steps from its first (the train's front piece): how far (mm) past it the first points begin. */
  private edgeOn(steps: readonly Step[]): number {
    let d = 0;
    for (let i = 1; i < steps.length; i++) {
      if (blockEdge(this.layout, steps[i].pieceId)) return d;
      d += lengthOfPath(this.layout, steps[i].pieceId, steps[i].path);
    }
    return Infinity;
  }

  /**
   * The way from the piece just past its slot's end (or from its front, in a section) through the section to the
   * next slot, choosing at each switch as steering would (for its stop), and at a loop's facing switch a road with
   * room. Null if it reaches no slot. `dest` −1: the slot ahead is full (`blockedBy` is in it, or on its way there).
   */
  wayOn(st: TrainState, info: LineInfo, start: { pieceId: number; entry: number }, firstPath = -1, short: ReadonlySet<number> | null = null, depth = 0): Way | null {
    const { layout } = this;
    const topo = info.topo;
    let target = st.aside ? st.aside.piece : this.host.target(st.engine);
    const keep = st.aside ? undefined : this.host.keep?.(st.engine);
    const lap = this.h.circuits.lapFor(st.engine);
    const loose = this.host.lineOf(st.engine) < 0;
    // (Past its stop on the way (a stop in a section is called at inside the move), its way goes on toward the one
    // after, as the router aims it, not as the points lie: 2026-11-06, a train at a mill in a section was taken on into
    // the hopper shuttle's loop beyond it, which it never goes to, and waited there for good. Only where lines share
    // track (`network`), where the road as the points lie is often another line's: on a line's own track, with trains
    // on no line about, the way as they lie let it follow one going round a ring, as before. Making the two agree
    // there too waits for planning a train the way the traffic goes (the town-ring fuzz with a loop: 4 of 29 seeds
    // came to no stop).)
    const aims = loose || st.aside || !this.h.nets.network().has(this.host.lineOf(st.engine)) ? null : (this.host.lap?.(st.engine) ?? null);
    let aim = aims ? aims.indexOf(target) : -1;
    // (At its stop: on toward the one after. Through a waiting point or a held loop's road too, not only between them:
    // a user's map, 2026-11-16, Rowan's stop in a waiting point too short to wait in, its way on through it still aimed
    // back at that stop, the other side of the points beyond, into the waiting point where Pepper stood wanting
    // Rowan's: each waited for the other for good.)
    // (`inside`: in a waiting point or loop road it runs through. Only for its own way: `convoy`'s probe of the way on
    // past a waiting point, aimed on so, went once round a ring of waiting points to the line end past it, and every
    // train in them was in its way (the user's map 3, 2026-11-16: Conker never let into s45, six trains standing).)
    const passed = (pieceId: number, inside = false): void => {
      if (inside && depth > 0) return;
      if (aims && aim >= 0 && aims.length > 1 && pieceId === target)
        for (let k = 0; k < aims.length && target === pieceId; k++) target = aims[(aim = (aim + 1) % aims.length)];
    };
    const steps: Step[] = [];
    const sections: number[] = [];
    const through: number[] = [];
    // (A switch under the train itself goes the way it lies: steering never throws one under a train.)
    const under = new Map<number, number>();
    const own = this.sim.findCar(st.engine)?.train;
    if (own) for (const b of own.bogies) under.set(b.pieceId, b.pathIndex);
    // (Points in a dead end where it takes a free line end other than the planned one: the way it goes there.)
    const chosen = new Map<number, number>();
    let at: { pieceId: number; entry: number } | null = start;
    const ends = deadEndsOf(layout);
    let lastRegion = -1;
    // A dead end short of `at`: its way cut back clear of switches; what's past where it stands, passed over.
    // (Named: the train given, else one standing on `on` (a train on no line there is the end of the line too), else
    // the first the line has no room for.)
    const deadEnd = (blockedBy: number, on: ReadonlySet<number>): Way => {
      const kept = this.shortOfSwitch(steps, own ? trainLength(own) : 0);
      if (blockedBy === -1) blockedBy = this.standingOn(on, own);
      return { steps: kept, sections, through, dest: DEAD_END, outBy: -1, blockedBy: blockedBy !== -1 ? blockedBy : this.heldOf(info, st.engine), deadEnd: this.beyondOf(at!, steps.slice(kept.length).map((x) => x.pieceId)) };
    };
    for (let k = 0; at && k < SEARCH; k++) {
      // A train with no room standing ahead: a dead end short of it (the rest of the way on, and its stops, passed over).
      if (short?.has(at.pieceId)) {
        return deadEnd(-1, new Set([at.pieceId]));
      }
      // Into a dead end at its mouth (routing spec §5 rule 8): only while no other train is in it or going in.
      if (depth === 0) {
        const r = ends.regionOf.get(at.pieceId);
        if (r !== undefined && r !== lastRegion && !own?.bogies.some((b) => ends.regionOf.get(b.pieceId) === r)) {
          // (One train per line end (routing redesign §4.6, §3.9 changed): its way in, to the line end it goes to, and
          // whoever is on that way or bound along it. A train in another line end of the same dead end isn't in its way:
          // the table keeps the two apart on the stem they share. Going in only to turn, a free line end at the same
          // points is taken when the planned one is held (as a loop's free road is), never against a one-way signal.)
          const pick = (p: { pieceId: number; entry: number }, ways: ReturnType<typeof waysFrom>) => {
            if (ways.length === 1) return ways[0];
            const lies = under.get(p.pieceId);
            if (lies !== undefined) return ways.find((x) => x.path === lies) ?? ways[0];
            const best = target < 0 ? -1 : planWay(layout, p.pieceId, p.entry, ways, target, undefined, keep?.(p.pieceId, p.entry, target), undefined, lap, this.stubsFor(own));
            return best === -1 ? (ways[pointsWayFrom(layout, p.pieceId, p.entry, ways.length)] ?? ways[0]) : ways[best];
          };
          // (Stepping aside into a refuge in there: the whole dead end free, as before. With a train in its other line end
          // that train comes out past the refuge's points anyway, and the one stepping aside only lost its way on (the
          // boxed-in loop line).)
          let inWay = PER_END && !st.aside ? this.regionWay(topo, r, at, pick, null) : null;
          let u = inWay ? this.inRegionWay(r, inWay.pieces, st.engine, own) : this.inDeadEnd(r, st.engine, own);
          if (u !== -1 && inWay && !loose && !st.aside && !inWay.pieces.has(target)) {
            const len = own ? trainLength(own) : 0;
            for (const alt of this.regionWays(topo, r, at, under)) {
              if (alt.end === inWay.end || alt.end < 0 || alt.against || topo.slots[alt.end].length < len + ROAD_MARGIN) continue;
              if (this.inRegionWay(r, alt.pieces, st.engine, own) !== -1) continue;
              inWay = alt;
              u = -1;
              for (const [piece, path] of alt.choices) chosen.set(piece, path);
              break;
            }
          }
          // (Going round its line's lap the other way, coming to turn here: a line-mate going round with it that only
          // claims the dead end (not in it, no move into it) lets it go first (`lapYield`).)
          if (u !== -1 && lap && this.h.circuits.againstLap(st.engine, lap) && !this.h.circuits.againstLap(u, lap) && !this.h.states.get(u)?.move) {
            const pieces = ends.mouths[r].pieces;
            if (!this.sim.findCar(u)?.train.bogies.some((b) => pieces.has(b.pieceId))) u = -1;
          }
          if (u !== -1 && !(inWay && inWay.end >= 0 ? this.followsInto(info, inWay.end, st.engine, u) : this.followsIntoRegion(info, r, st.engine, u))) {
            return { steps, sections, through, dest: -1, outBy: -1, blockedBy: u, mouth: true, policy: "dead-end" };
          }
          // (Free: it's going in. Claimed while it asks again on its way there, so no other goes in meanwhile.)
          st.claim = r;
          st.claimAt = this.sim.ticks;
          st.claimWay = inWay?.pieces ?? null;
        }
        lastRegion = r ?? -1;
      }
      const slot = topo.slotOf.get(at.pieceId);
      if (slot !== undefined) {
        const s = topo.slots[slot];
        if (s.kind === "signal") {
          // (Who's there matters only for its own way, not a probe's (`convoy`): not looked for then.)
          const u = depth === 0 ? this.slotUser(info, slot, st.engine) : -1;
          // Going a signal's way, and it fits there clear of points: it waits there, if the way on past the signal can
          // take it after the train ahead (`convoy`). (Probing the way on for `convoy`: on through it, whoever's there.)
          const inBy = connectorRef(at.pieceId, at.entry);
          const way = depth === 0 ? s.ways?.find((w) => w.back === inBy) : undefined;
          if (way && (!own || s.length + this.plainBehind(steps, through, topo) >= trainLength(own) + ROAD_MARGIN)) {
            if (u !== -1) return { steps, sections, through, dest: -1, outBy: -1, blockedBy: u };
            const c = this.convoy(st, info, way);
            return { steps, sections, through, dest: c === -1 ? slot : -1, outBy: -1, blockedBy: c, ...(c === -1 ? {} : { policy: "convoy" }) };
          }
          // Against it: through it, holding it and the sections either side as one move, to the slot after.
          if (u !== -1 && depth === 0) return { steps, sections, through, dest: -1, outBy: -1, blockedBy: u };
          through.push(slot);
          for (let r = 0; at && r < SEARCH && topo.slotOf.get(at.pieceId) === slot; r++) {
            const ways = waysFrom(layout, at.pieceId, at.entry);
            if (ways.length !== 1) return null;
            steps.push({ pieceId: at.pieceId, path: ways[0].path, entry: at.entry });
            passed(at.pieceId, true);
            at = next(layout, at.pieceId, ways[0].exit);
          }
          continue;
        }
        if (s.kind === "end") {
          let u = this.slotUser(info, slot, st.engine);
          // (A line-mate going to the end of it, both fitting: it follows it in and turns behind it (§16 Q9, the user's
          // (a), 2026-11-13).)
          if (u !== -1 && depth === 0 && this.followsInto(info, slot, st.engine, u)) u = -1;
          // (Held there for want of room on the line: it won't move, so the section before it is a dead end, turned
          // back in.)
          if (u !== -1 && !this.h.hasRoom(info, u)) return deadEnd(u, s.pieces);
          return { steps, sections, through, dest: u === -1 ? slot : -1, outBy: -1, blockedBy: u };
        }
        const loop = topo.loops[s.loop];
        const prev = steps[steps.length - 1];
        const outBy = prev?.pieceId === loop.a ? loop.b : loop.a;
        const otherRoad = loop.roads[0] === slot ? loop.roads[1] : loop.roads[0];
        // (The other road runs against a one-way signal its own (`slot`, the router's) doesn't: never taken in its place.)
        // (But for a closed ring of waits with the train in its own road, which nothing else would end: `ringWith`.)
        const signed = !loose && layout.signalCount > 0 && !!prev && this.otherAgainst(topo, prev, slot, otherRoad, target, own);
        const cross = signed && depth === 0 && this.ringWith(st.engine, this.slotUser(info, slot, st.engine));
        const ownOnly = signed && !cross;
        let blockedBy = -1;
        let keepSameWay = false;
        let sameWay = false;
        // A loop with a train the line has no room for standing on one road: no passing place. It runs through by the
        // other road, holding it and the section beyond as one move, to the slot after.
        if (info.blocked.has(s.loop)) {
          const free = loop.roads.find((r) => !this.heldOnRoad(info, r) && !(ownOnly && r === otherRoad));
          // (Both roads held, or its own held and the other against a one-way signal: the loop is the end of the line from here, a dead end short of it.)
          if (free === undefined) return deadEnd(-1, new Set(loop.roads.flatMap((r) => [...topo.slots[r].pieces])));
          const u = this.slotUser(info, free, st.engine);
          if (u !== -1 || !prev) return { steps, sections, through, dest: -1, outBy, blockedBy: u };
          // (A train on no line can't be sent onto the free road: the points lie for the held one's.)
          if (loose && free !== slot) return { steps, sections, through, dest: -1, outBy, blockedBy: this.slotUser(info, slot, st.engine) };
          if (free !== slot) {
            // (Its switch set for the other road, under it: that road's train is what it waits on.)
            if (under.has(prev.pieceId)) return { steps, sections, through, dest: -1, outBy, blockedBy: this.slotUser(info, slot, st.engine) };
            const w = waysFrom(layout, prev.pieceId, prev.entry).find((x) => {
              const n = next(layout, prev.pieceId, x.exit);
              return !!n && topo.slotOf.get(n.pieceId) === free;
            });
            if (!w) return { steps, sections, through, dest: -1, outBy, blockedBy: this.slotUser(info, slot, st.engine) };
            prev.path = w.path;
            at = next(layout, prev.pieceId, w.exit);
          }
          through.push(free);
          // Along the road to its far switch.
          for (let r = 0; at && r < SEARCH && topo.slotOf.get(at.pieceId) === free; r++) {
            const ways = waysFrom(layout, at.pieceId, at.entry);
            if (ways.length !== 1) return null;
            steps.push({ pieceId: at.pieceId, path: ways[0].path, entry: at.entry });
            passed(at.pieceId, true);
            at = next(layout, at.pieceId, ways[0].exit);
          }
          continue;
        }
        // The road steering takes, else the other one, if it has room and the facing switch can send it there; and
        // never a second train into a loop going out the same way as the one there (a loop holds two only to pass).
        // (Its stop on one of the roads: that road, or wait for it. It would only run past its stop on the other.)
        // (Unless the one on it waits for this one: then either road, so they don't wait on each other for good.)
        let calls = loop.roads.find((r) => topo.slots[r].pieces.has(target));
        if (calls !== undefined) {
          const u = this.slotUser(info, calls, st.engine);
          const w = u === -1 ? null : this.h.states.get(u)?.wait;
          if (w && "engine" in w && w.engine === st.engine) calls = undefined;
        }
        // (Its own road or none, whatever `into` says.)
        if (ownOnly) calls = slot;
        else if (cross) calls = undefined;
        // (Only the roads trains in at this end may take: with the far end pinned, the one its trains don't use.)
        const end = prev?.pieceId === loop.a ? 0 : prev?.pieceId === loop.b ? 1 : -1;
        let into: readonly number[] = end === -1 || cross ? loop.roads : loop.into[end];
        // (The road left for trains coming the other way (`Loop.left`) too, where the one in its own waits for this one:
        // standing at its stop there, say, on the road one-way signals keep this one to.)
        if (!loose && end !== -1 && loop.left[end] !== -1 && calls === undefined) {
          const u = this.slotUser(info, into[0], st.engine);
          if (u !== -1 && this.waitsFor(u, st.engine)) into = loop.roads;
        }
        // (A train on no line goes the way the points lie: that road first. The other road too where the router may throw
        // the facing points for it (§3.10, the free road taken at booking: the user's 2026-11-05 "it could easily keep
        // going"; the give-way took it only once a ring of waits had held).)
        // (With the dispatcher on, the other road first where the one they lie for runs onto a routed train's track,
        // standing or granted coming this way: the dispatcher's own throw for it till step 9, `HAND_AHEAD`, done at
        // booking.)
        let roads = calls !== undefined ? [calls] : s.road === 0 ? loop.roads : [loop.roads[1], loop.roads[0]];
        if (loose) {
          roads = [slot];
          if (prev && !under.has(prev.pieceId) && this.host.mayThrow?.(prev.pieceId, st.engine)) {
            const into = (road: number) => waysFrom(layout, prev.pieceId, prev.entry).find((x) => topo.slotOf.get(next(layout, prev.pieceId, x.exit)?.pieceId ?? -1) === road);
            const routed = (road: number) => {
              const w = into(road);
              return !!w && !!this.host.routedOn?.(prev.pieceId, w.exit);
            };
            // (Never onto the other road where a routed train stands or is granted on it: fuzz seed 18, sent onto the road
            // a routed train was granted coming the other way, the two head on in the loop.)
            const other = into(otherRoad);
            const clear = !!other && (this.host.clearOfRouted?.(prev.pieceId, other.exit, st.trainId) ?? true);
            roads = !clear ? [slot] : routed(slot) ? [otherRoad, slot] : [slot, otherRoad];
          }
        }
        // (A train on no line whose points can't be thrown for the road one-way signals keep it to: it goes as they lie.)
        if (loose && !loop.pinned && !roads.some((r) => into.includes(r))) into = loop.roads;
        // (A train on no line about: the road it would come onto at the far end, the way those points rest, last. They
        // pass there, each on its own road.)
        if (!loose && roads.length === 2 && info.loose.length > 0 && this.restRoad(topo, loop, outBy) === roads[0]) roads = [roads[1], roads[0]];
        // (A road with a train on it, one it may follow out, after an empty one: behind it, it waits for that train to
        // go, and that one may wait for what this one holds (issue #32: a goods train was sent in behind a timber train
        // standing in a loop, the other road empty, and four trains stood in a ring of waits for good).)
        if (!loose && calls === undefined && roads.length === 2 && this.slotUser(info, roads[0], st.engine) !== -1 && this.slotUser(info, roads[1], st.engine) === -1) roads = [roads[1], roads[0]];
        for (const r of roads) {
          if (r !== calls && !into.includes(r)) continue;
          // (One it may follow, going out the same way, isn't in its way: see `follows`.)
          const u = this.slotUser(info, r, st.engine, outBy);
          if (u !== -1) {
            if (!keepSameWay) {
              blockedBy = u;
              keepSameWay = this.h.fair() && !this.underWay(u) && this.outByOf(u, r) === outBy;
            }
            continue;
          }
          const other = r === loop.roads[0] ? loop.roads[1] : loop.roads[0];
          const o = this.slotUser(info, other, st.engine, outBy);
          // (Unless the one there waits, by way of others or not, for this one: each in a loop, each wanting the other's,
          // they'd stand for good. It comes in beside it, and the one there goes on into the loop this one has left.)
          if (o !== -1 && this.outByOf(o, other) === outBy && !this.waitsFor(o, st.engine)) {
            blockedBy = o;
            sameWay = true;
            // (A train going out the same way, standing on either road, is named over one passing through (`fair`):
            // it's what the wait is really on, and naming it lets `waitsFor` see two such trains each waiting for the
            // other's loop.)
            keepSameWay = this.h.fair() && !this.underWay(o);
            continue;
          }
          if (prev && r !== slot) {
            if (under.has(prev.pieceId)) continue;
            const w = waysFrom(layout, prev.pieceId, prev.entry).find((x) => {
              const n = next(layout, prev.pieceId, x.exit);
              return !!n && topo.slotOf.get(n.pieceId) === r;
            });
            if (!w) continue;
            prev.path = w.path;
          }
          if (loose && prev && r !== slot) return { steps, sections, through, dest: r, outBy, blockedBy: -1, thrown: new Set([prev.pieceId]) };
          return { steps, sections, through, dest: r, outBy, blockedBy: -1 };
        }
        // (Standing on the facing points itself, every road passed over (its stop's not the one they lie for, and they
        // never move under it) and nobody named: the road they lie for is the only one it can take, its stop's or not,
        // and whoever's in it is who it waits for. Before, the way came back full naming no train, and it stood on the
        // points waiting for train −1 (an invariant break in e2e:depot-tracks; depot-tracks.test.ts "a train standing on
        // the points into them": a front axle on the split into a mill's second track, its stop the mill's own track,
        // another train in the second).)
        if (blockedBy === -1 && prev && under.has(prev.pieceId) && !roads.includes(slot)) {
          const u = this.slotUser(info, slot, st.engine, outBy);
          return u === -1 ? { steps, sections, through, dest: slot, outBy, blockedBy: -1 } : { steps, sections, through, dest: -1, outBy, blockedBy: u };
        }
        return { steps, sections, through, dest: -1, outBy, blockedBy, ...(sameWay ? { policy: "loop-same-way" } : {}) };
      }
      const sec = topo.sectionOf.get(at.pieceId);
      if (sec !== undefined && !sections.includes(sec)) sections.push(sec);
      const ways = waysFrom(layout, at.pieceId, at.entry);
      if (ways.length === 0) return null;
      let w = ways[0];
      if (k === 0 && firstPath !== -1) w = ways.find((x) => x.path === firstPath) ?? w;
      else if (ways.length > 1 && under.has(at.pieceId)) {
        const p = under.get(at.pieceId);
        w = ways.find((x) => x.path === p) ?? w;
      }
      else if (ways.length > 1 && chosen.has(at.pieceId)) {
        const p = chosen.get(at.pieceId);
        w = ways.find((x) => x.path === p) ?? w;
      }
      else if (ways.length > 1) {
        // (The router's choice: the plan's way to its stop.)
        const best = target < 0 ? -1 : planWay(layout, at.pieceId, at.entry, ways, target, undefined, keep?.(at.pieceId, at.entry, target), undefined, lap, this.stubsFor(own));
        w = best === -1 ? (ways[pointsWayFrom(layout, at.pieceId, at.entry, ways.length)] ?? ways[0]) : ways[best];
        w = this.outOfDeadEnd(own, at, ways, w, best === -1 ? -1 : target, lap);
      }
      steps.push({ pieceId: at.pieceId, path: w.path, entry: at.entry });
      // (The same place again next (a line's last stop and its first): on to the one after that.)
      passed(at.pieceId);
      at = next(layout, at.pieceId, w.exit);
    }
    return null;
  }

  /**
   * The plain track just behind a waiting point on a way (mm): its last steps, back to where they leave a section, in
   * waiting points it runs through (signal stretches, joined at signal joints, no points in them). A train too long
   * for the waiting point alone may stand there across them, its front at the signal (the user's forgiving placement:
   * "don't be too particular about where trains stand"; points are never under it). Its move holds them already.
   */
  private plainBehind(steps: readonly Step[], through: readonly number[], topo: Topology): number {
    let room = 0;
    for (let k = steps.length - 1; k >= 0; k--) {
      const sl = topo.slotOf.get(steps[k].pieceId);
      if (sl === undefined || topo.slots[sl].kind !== "signal" || !through.includes(sl)) break;
      room += lengthOfPath(this.layout, steps[k].pieceId, steps[k].path);
    }
    return room;
  }

  /**
   * May a train going a waiting point's way (`sig`) stop there, its way on past the signal not yet free (signals spec
   * §3.2)? Only if, once the trains ahead have gone on, the way on can take it: a passing loop is next (it passes any
   * train coming back there), or a waiting point its way (the same asked of it), or a line end with no other train in
   * it or on the way there. Else it would stand there in the way of a train coming back from that line end, each
   * waiting on the other. −1: yes; else the train it waits for (or `heldOf`'s).
   */
  private readonly probedNone = new Map<string, { topo: Topology; tick: number }>();

  private convoy(st: TrainState, info: LineInfo, sig: SignalWay): number {
    const topo = info.topo;
    if (sig.out < 0) return this.heldOf(info, st.engine);
    const start = { pieceId: pieceOfRef(sig.out), entry: indexOfRef(sig.out) };
    // (A probe that came to no slot (a ring of waiting points, its stop on it) walks its whole `SEARCH`: the answer
    // kept a while for the same train, signal, stop, track and points. With every signal a waiting point it's asked
    // far more often: on #32's map 3 ms a probe, 230 of them in 300 s, a quarter of the sim's time uncached.)
    const key = `${st.engine}:${sig.mark}:${this.host.target(st.engine)}:${this.layout.switchesVersion}`;
    const none = this.probedNone.get(key);
    if (none && none.topo === topo && this.sim.ticks - none.tick < PROBE_KEEP) return this.heldOf(info, st.engine);
    // (Probed: on through any waiting points, to the next loop or line end.)
    const way = this.wayOn(st, info, start, -1, null, 1);
    if (!way) {
      if (this.probedNone.size > 256) this.probedNone.clear();
      this.probedNone.set(key, { topo, tick: this.sim.ticks });
    }
    if (!way || way.dest === DEAD_END) return way && way.blockedBy !== -1 ? way.blockedBy : this.heldOf(info, st.engine);
    // (The slot the way comes to, taken or not.)
    let reached = topo.slotOf.get(start.pieceId);
    const last = way.steps[way.steps.length - 1];
    if (last) {
      const w = waysFrom(this.layout, last.pieceId, last.entry).find((x) => x.path === last.path);
      const n = w ? next(this.layout, last.pieceId, w.exit) : null;
      reached = n ? topo.slotOf.get(n.pieceId) : undefined;
    }
    if (reached === undefined || topo.slots[reached].kind === "signal") return way.blockedBy !== -1 ? way.blockedBy : this.heldOf(info, st.engine);
    const r = topo.slots[reached];
    if (r.kind === "road") {
      if (info.blocked.has(r.loop)) return way.blockedBy !== -1 ? way.blockedBy : this.heldOf(info, st.engine);
      // (A train on the way there coming the other way, or standing in a waiting point on it facing this one: between
      // two loops neither could pass the other, and with a pair of signals mid-line both would wait nose to nose for
      // good. One going the same way ahead is only followed. 2026-11-09: one pair mid-line, two trains of one line
      // starting toward each other: 0 stops in 900 s without this, 20 each with it, as before pairs were waiting points.)
      return this.comingAt(st.engine, info, this.alongOf(way.steps, topo, false));
    }
    // (A line end: nobody there, nor on the way there, nor in the waiting points between, either way.)
    for (const x of way.sections) {
      const u = this.sectionUser(info, x, st.engine);
      if (u !== -1) return u;
    }
    for (const x of [...way.through, reached]) {
      const u = this.slotUser(info, x, st.engine);
      if (u !== -1) return u;
    }
    return -1;
  }

  /**
   * A dead end's way, ending short of its last switch, with room for the whole train between it and the switch before
   * (the stops past it, `Way.deadEnd`, are those it can't reach while the line is full).
   */
  private shortOfSwitch(steps: Step[], length: number): Step[] {
    let j = steps.length;
    for (;;) {
      let k = j - 1;
      while (k >= 0 && !branches(this.layout, steps[k].pieceId)) k--;
      if (k < 0) return steps.slice(0, j);
      // Steps k+1 .. j-1 lie between the switch at k and the one cut off at j.
      let room = 0;
      for (let x = k + 1; x < j; x++) room += lengthOfPath(this.layout, steps[x].pieceId, steps[x].path);
      if (j < steps.length && room >= length + ROAD_MARGIN) return steps.slice(0, j);
      j = k;
    }
  }

  /**
   * Everything beyond a dead end: the track ahead from `at` (entered by its end `entry`), every way on, never back
   * (and `also`: the cut-off end of the way to it). The stops there can't be reached now; the route passes over them.
   */
  private beyondOf(at: { pieceId: number; entry: number }, also: Iterable<number>): Set<number> {
    const { layout } = this;
    const out = new Set<number>(also);
    const seen = new Set<number>();
    const stack = [at];
    while (stack.length > 0 && seen.size < SEARCH) {
      const n = stack.pop()!;
      const key = n.pieceId * 8 + n.entry;
      if (seen.has(key)) continue;
      seen.add(key);
      out.add(n.pieceId);
      for (const w of waysFrom(layout, n.pieceId, n.entry, () => false)) {
        const m = next(layout, n.pieceId, w.exit);
        if (m) stack.push(m);
      }
    }
    return out;
  }

  /**
   * The pieces trains of the line with no room stand on in a section, if they're all there is in it (no other train
   * on it, or holding it); null otherwise.
   */
  private heldIn(info: LineInfo, section: number, engine: number): Set<number> | null {
    const out = new Set<number>();
    for (const u of info.users) {
      if (u === engine) continue;
      const m = this.h.states.get(u)?.move;
      if (m && m.sections.includes(section)) return null;
      const t = this.sim.findCar(u)?.train;
      if (!t || !t.bogies.some((b) => info.topo.sectionOf.get(b.pieceId) === section)) continue;
      if (this.h.hasRoom(info, u) || t.speed >= 1) return null;
      for (const b of t.bogies) out.add(b.pieceId);
    }
    // (A train not working the track standing there is the end of the line too; one running there, or booked into it
    // (its own way, `ownWay`), it waits for.)
    const table = this.books.now();
    for (const t of this.h.othersOf(info)) {
      let there = false;
      for (const p of table.piecesOf(t.id)) if (info.topo.sectionOf.get(p) === section) there = true;
      if (!there) continue;
      if (t.speed >= 1 || this.books.bookedOf(t.id).some((b) => info.topo.sectionOf.get(b.pieceId) === section)) return null;
      for (const b of t.bogies) out.add(b.pieceId);
    }
    return out.size > 0 ? out : null;
  }

  /**
   * May `engine`'s train follow line-mate `u` into end slot `slot` and turn behind it there (§16 Q9; the user's (a),
   * 2026-11-13: a train may follow a line-mate into a line end and turn behind it)? `u` is in the slot or bound for it,
   * going to its end (not turned to come out), no other train is in it or bound for it, and the two fit one behind the
   * other. The one ahead holds off turning till the one behind has (`convoyHold`).
   */
  followsInto(info: LineInfo, slot: number, engine: number, u: number): boolean {
    // (Routed trains working the track together: a line's, or lines' sharing it (`network`), each going its own way.)
    if (!info.users.includes(u) || !info.users.includes(engine) || info.loose.includes(engine)) return false;
    // (A hand-run one ahead only where this one stood aside to let it by, or comes on after it so (`convoyHold` holding
    // that one for it): it gets by only so, the refuge off plain points. Fuzz seed 66: refused it, the hand-run train
    // held short of the buffer for it and it in the siding waiting on that one for the slot, for good.)
    if (info.loose.includes(u) && !this.letsBy(engine, u)) return false;
    const sl = info.topo.slots[slot];
    // (A signal guarding it lets the one behind in, called on: `callOnAt`.)
    if (sl.kind !== "end") return false;
    // (Only to get by, turning there: not to come to a stop of its own in there, which the one ahead would stand on.)
    if (sl.pieces.has(this.host.target(engine))) return false;
    const a = this.sim.findCar(engine)?.train;
    const b = this.sim.findCar(u)?.train;
    if (!a || !b || trainLength(a) + trainLength(b) + FOLLOW_ROOM > sl.length) return false;
    if (!this.headsToEnd(b, sl)) return false;
    // (Behind it, going the same way: in the slot already, it too goes to the end. One coming out meets it nose to nose.)
    if (a.bogies.some((x) => sl.pieces.has(x.pieceId)) && !this.headsToEnd(a, sl)) return false;
    for (const v of info.users) {
      if (v === engine || v === u) continue;
      const m = this.h.states.get(v)?.move;
      if (m?.dest === slot) return false;
      const t = this.sim.findCar(v)?.train;
      if (t && t.bogies.some((x) => sl.pieces.has(x.pieceId))) return false;
    }
    return true;
  }

  /** Is `engine`'s train following hand-run `u` out of the refuge it stood aside in for it (`followsInto`)? */
  private letsBy(engine: number, u: number): boolean {
    const st = this.h.states.get(engine);
    if (st?.lettingBy === u) return true;
    const w = this.h.states.get(u)?.wait;
    return !!w && "engine" in w && w.engine === engine && this.h.states.get(u)?.policy === "convoy";
  }

  /** `followsInto` for a dead-end region (rule 8): its end slot, by its pieces. */
  private followsIntoRegion(info: LineInfo, r: number, engine: number, u: number): boolean {
    const pieces = deadEndsOf(this.layout).mouths[r].pieces;
    for (const p of pieces) {
      const slot = info.topo.slotOf.get(p);
      if (slot !== undefined && info.topo.slots[slot].kind === "end") return this.followsInto(info, slot, engine, u);
    }
    return false;
  }

  /** Is train `t` in or bound for end slot `sl`, its front going toward the slot's end (the line's end)? */
  headsToEnd(t: Train, sl: Slot): boolean {
    const net = this.host.drive(t);
    if (net === 0 || t.turnback >= 0) return false;
    const f = this.h.front(t, net < 0);
    const piece = this.layout.getPiece(f.pieceId);
    if (!piece) return false;
    const path = getPieceDef(piece.type, piece.flipped).paths[f.pathIndex];
    let at = f.pieceId;
    let exit = f.reversed ? path.from : (path.to ?? -1);
    for (let k = 0; k < SEARCH; k++) {
      const n = next(this.layout, at, exit);
      if (!n) return sl.pieces.has(at);
      const ways = waysFrom(this.layout, n.pieceId, n.entry);
      if (ways.length === 0 || ways[0].exit < 0) return sl.pieces.has(at) || sl.pieces.has(n.pieceId);
      if (ways.length > 1) return false;
      at = n.pieceId;
      exit = ways[0].exit;
    }
    return false;
  }

  /**
   * Do `engine`'s train and `u`'s fit one behind the other in a waiting point, with the sim's gap between them? Where a
   * signal guards the way in (a plain block, one train at a time), only as the user's narrow permissive working lets
   * one follow (`permits`).
   */
  private fitBehind(info: LineInfo, sl: Slot, engine: number, u: number): boolean {
    if (this.guardedIn(sl)) return this.permits(info, sl, engine, u) !== null;
    const a = this.sim.findCar(engine)?.train;
    const b = this.sim.findCar(u)?.train;
    return !!a && !!b && trainLength(a) + trainLength(b) + FOLLOW_ROOM <= sl.length;
  }

  /** Does a signal stand where trains come into waiting point `sl` (at its way in, either side of the joint)? */
  guardedIn(sl: Slot): boolean {
    for (const w of sl.ways ?? []) if (this.layout.signalAt(w.back) || this.layout.signalAt(this.layout.joinedConnector(w.back))) return true;
    return false;
  }

  /**
   * The user's narrow permissive working (2026-11-14, (i)): may `engine`'s train follow `u`'s into waiting point `sl`,
   * a signal guarding its way in (a plain block: one train at a time)? Only behind `u` standing still at the waiting
   * point's far signal, held there, wholly in it and the one train in it; `engine` the one extra, no other in it or bound
   * for it; both routed trains of the lines working this track (a line's, or lines' sharing it); and the two fitting in
   * it one behind the other with the sim's gap: so clear of the signal at its way in and of points (a waiting point
   * runs from its signal back to the next signal or points). The way `u` stands at (its way in, for `callOnAt`), or null.
   */
  permits(info: LineInfo, sl: Slot, engine: number, u: number): SignalWay | null {
    if (!info.users.includes(u) || !info.users.includes(engine) || info.loose.includes(u) || info.loose.includes(engine)) return null;
    const a = this.sim.findCar(engine)?.train;
    const b = this.sim.findCar(u)?.train;
    if (!a || !b || Math.abs(b.speed) >= 1 || trainLength(a) + trainLength(b) + FOLLOW_ROOM > sl.length) return null;
    if (!b.bogies.every((x) => sl.pieces.has(x.pieceId))) return null;
    const at = this.sim.redSignalAhead(b.id);
    const w = sl.ways?.find((x) => pieceOfRef(x.mark) === at);
    if (!w) return null;
    for (const t of this.sim.trains()) if (t !== a && t !== b && t.bogies.some((x) => sl.pieces.has(x.pieceId))) return null;
    for (const v of info.users) {
      if (v === engine || v === u) continue;
      const m = this.h.states.get(v)?.move;
      if (m && (m.dest === sl.id || m.through.includes(sl.id))) return null;
    }
    return w;
  }

  /** Does a train the line has no room for stand on this loop road? */
  private heldOnRoad(info: LineInfo, road: number): boolean {
    const pieces = info.topo.slots[road].pieces;
    for (const u of info.users) {
      if (this.h.hasRoom(info, u)) continue;
      const t = this.sim.findCar(u)?.train;
      if (t && t.speed < 1 && t.bogies.some((b) => pieces.has(b.pieceId))) return true;
    }
    return this.h.otherOn(info, (p) => pieces.has(p), { kind: "under", standing: true }) !== -1;
  }

  /**
   * The train of the line (other than `engine`) on a slot, or on its way there; −1 if none. `outBy` (a loop road's): one
   * that `engine` may follow (`follows`) going out of the road by that same switch isn't in its way, and is passed over.
   */
  private slotUser(info: LineInfo, slot: number, engine: number, outBy = -1): number {
    const sl = info.topo.slots[slot];
    const pieces = sl.pieces;
    for (const u of info.users) {
      if (u === engine) continue;
      if (outBy !== -1 && (this.follows(info, engine, u) || this.followsIn(info, slot, engine, u)) && this.outByOf(u, slot) === outBy) continue;
      // (A signal's waiting point on a circuit all go round one way: it may follow one in there, as into a loop road,
      // where the two fit (ring1, three trains, a pair of signals: the one at the signal waits for a loop road the one
      // behind can only leave into the waiting point).)
      if (sl.kind === "signal" && (this.follows(info, engine, u) || (!this.guardedIn(sl) && this.followsIn(info, slot, engine, u))) && this.fitBehind(info, sl, engine, u)) continue;
      // (A train the dispatcher holds: on its grant into the slot (`moveOn`), not sections' stale move for it.)
      const dw = DISP_SECTIONS.on ? this.host.dispatchedWay?.(u) : undefined;
      if (dw) {
        for (const p of dw) if (pieces.has(p)) return u;
      } else {
        const m = this.h.states.get(u)?.move;
        if (m && (m.dest === slot || m.through.includes(slot))) return u;
      }
      const t = this.sim.findCar(u)?.train;
      if (t && t.bogies.some((b) => pieces.has(b.pieceId))) return u;
    }
    // (Any other train standing or running there, or booked into it (its own way, `ownWay`), on the line or not: its
    // engine (or first car) stands for it.)
    return this.h.otherOn(info, (p) => pieces.has(p));
  }

  /**
   * May `engine`'s train follow `u`'s, going the same way, into a section or loop road it's in (or on its way to)? The one
   * ahead must go round a circuit from where it is (`circling`: it never comes to the end of the track, so never turns
   * back into the one behind), and both must have room. Then where one of them is a train on no line (`LineInfo.loose`):
   * a hand-run train goes on as the points lie and never stops at a slot for good, so token working with it is only to
   * keep the two from meeting head on (play-test 2026-11-01, src/play/bugmaps/route-stuck.txt: hand-run trains running
   * round a ring one behind another stood in one section together the moment a line came to manage it, each waiting on
   * the next, round the ring). And where both are routed trains each going round a circuit, and every train working
   * the track goes round one way (`LineInfo.oneWay`; the user, 2026-11-02: "let line trains on circuits follow each
   * other too"): a line's trains on a ring follow round as hand-run ones do.
   * Trains going the same way don't meet head on; the sim keeps the one behind back from the one ahead (`followCap`: the
   * gap while it moves, close behind once it stands). A train going the other way, or one that will turn back at a line
   * end (a convoy into a dead end), keeps single-line working: one to a section.
   */
  follows(info: LineInfo, engine: number, u: number, along?: ReadonlyMap<number, number>): boolean {
    if (!this.h.hasRoom(info, engine) || !this.h.hasRoom(info, u)) return false;
    if (this.h.circuits.circling(u)) {
      if (info.loose.includes(engine) || info.loose.includes(u)) return true;
      // (Two routed trains: only where nobody on the track could meet them head on. Else a train going round the other
      // way could wait for ever for a section the two never both leave: single-line working keeps it its turn.)
      if (info.oneWay && this.h.circuits.circling(engine)) return true;
    }
    // (Rule 3, declared (routing redesign §4.6): its way, into the slot it goes to, is all track every train working the
    // network runs one way only, the way it does. Nobody comes at it there, and the one ahead never turns back on it.)
    return !!RULE3 && !!along && info.users.includes(u) && this.h.circuits.oneWayAlong(info, along);
  }

  /** Could `engine`, asking with train `u` in its way, follow it (so it's worth working out its way: `follows`)? */
  private mayFollow(info: LineInfo, engine: number, u: number): boolean {
    if (info.loose.length > 0) return true;
    return info.oneWay && u >= 0 && info.users.includes(u) && this.h.circuits.circling(engine) && this.h.circuits.circling(u);
  }

  /** Is a way all one-way for its network (rule 3: `oneWayAlong`, into the slot it goes to)? */
  private oneWayWay(info: LineInfo, way: Way): boolean {
    return this.h.circuits.rule3On(info) && this.h.circuits.oneWayAlong(info, this.alongOf(way.steps, info.topo));
  }

  /**
   * May `engine` follow `u` into loop road or waiting point `slot` by rule 3 (§4.6): the slot one-way for the network,
   * and the two fitting in it one behind the other with the sim's gap (so it never stands on the points behind).
   */
  private followsIn(info: LineInfo, slot: number, engine: number, u: number): boolean {
    if (!RULE3 || !info.users.includes(u) || !this.h.hasRoom(info, engine) || !this.h.hasRoom(info, u)) return false;
    if (!FOLLOW_IN || !this.h.circuits.oneWaySlot(info, slot)) return false;
    const a = this.sim.findCar(engine)?.train;
    const b = this.sim.findCar(u)?.train;
    return !!a && !!b && !(trainLength(a) + trainLength(b) + FOLLOW_ROOM > info.topo.slots[slot].length);
  }

  /**
   * Is train `u` going the same way along `along` (piece → the end it's come onto by) ahead: its front on it, not heading
   * out by the end `along` comes in by (the same way, or joining it at points), and any move it holds never along it
   * the other way round? False if its front isn't on it (it may be coming onto it from elsewhere, or standing across it).
   */
  /** Did `engine`'s train turn at its line's end at a stop (`Sim.turnBackHere`) in the last `TURNED_S`? */
  private justTurned(engine: number): boolean {
    if (engine < 0) return false;
    const turn = this.sim.findCar(engine)?.train.lastTurn;
    return turn?.cause === "stop" && this.sim.ticks - turn.tick < TURNED_S * SIM_HZ;
  }

  private sameWayAhead(u: number, along: ReadonlyMap<number, number>, asker = -1): boolean {
    const t = this.sim.findCar(u)?.train;
    if (!t) return false;
    const net = this.host.drive(t);
    if (net === 0) return false;
    const f = this.h.front(t, net < 0);
    const piece = this.layout.getPiece(f.pieceId);
    if (!piece) return false;
    const path = getPieceDef(piece.type, piece.flipped).paths[f.pathIndex];
    let exit = f.reversed ? path.from : (path.to ?? -1);
    const e = along.get(f.pieceId);
    if (e !== undefined) {
      if (exit === e) return false;
    } else {
      // (Its front off the way: where it runs on to as the points lie, till it comes onto the way (the same way round,
      // or it's in the way) or runs out of look.)
      let at = f.pieceId;
      for (let k = 0; k < FOLLOW_LOOK; k++) {
        const n = next(this.layout, at, exit);
        if (!n) break;
        const ways = waysFrom(this.layout, n.pieceId, n.entry);
        if (ways.length === 0) break;
        const w = ways[pointsWayFrom(this.layout, n.pieceId, n.entry, ways.length)] ?? ways[0];
        const on = along.get(n.pieceId);
        if (on !== undefined) {
          if (w.exit === on) return false;
          break;
        }
        at = n.pieceId;
        exit = w.exit;
      }
    }
    const m = this.h.states.get(u)?.move;
    if (m) return !m.steps.some((s) => along.get(s.pieceId) === this.exitOf(s));
    // (`TAIL_AGAINST`: for an asker just turned at its line's end on through track (`RouteAdvance.turnAtLineEnds`: it faces
    // back the way trains come in), a train running in with no move (its front just into its slot, a loop road beside)
    // with any of its axles behind on the way going against it (its tail still over the points and the track the way
    // runs out by) isn't ahead the same way, it's in the way. Else the asker was let out onto it, and stood held short of
    // the points by the tail (the two-train map, netActed). For every asker it held trains a moment where the sim's
    // guards had let them roll up: dandelion -13, rowan-2 -29, rowan-3 -8 stops on 6 seeds' means.)
    if (TAIL_AGAINST && t.speed > 0 && this.justTurned(asker))
      for (const b of t.bogies) {
        const on = along.get(b.pieceId);
        if (on === undefined) continue;
        const bp = this.layout.getPiece(b.pieceId);
        if (!bp) continue;
        const bpath = getPieceDef(bp.type, bp.flipped).paths[b.pathIndex];
        // (Going out by the end the way comes in by (`along` holds entries): head on to it, as the front's test above.)
        const out = b.reversed === net > 0 ? bpath.from : (bpath.to ?? -1);
        if (out === on) {
          return false;
        }
      }
    return true;
  }

  /**
   * Is train `u`, on no line, going round a circuit with no move held, clear of a way (`along`: piece → the end it's come
   * onto by): not on it, and never running a piece of it the other way round (coming at it head on)? Then it isn't in
   * that way, though it's in the section: a ring is one section, and a train going round it non-stop would keep it for
   * good (2026-11-05, the town-ring fuzz: a routed train waiting in a loop to go round the other way stood for ever).
   * Going the same way it only ever follows, or is followed, and the sim keeps them apart.
   */
  private clearOfCircling(u: number, along: ReadonlyMap<number, number>): boolean {
    if (this.h.states.get(u)?.move) return false;
    const c = this.h.circuits.circuitOf(u);
    if (!c?.yes) return false;
    const t = this.sim.findCar(u)?.train;
    if (!t || t.bogies.some((b) => along.has(b.pieceId))) return false;
    for (const [p, e] of along) if (c.outs.has(p * 8 + e)) return false;
    return true;
  }

  /**
   * A train's way from `start` as steering would take it (the plan's way at points to its stop, a switch under it as it
   * lies), up to its stop's piece, a slot, or the end: piece → the end it comes onto it by. For a way that reaches no
   * slot (`wayOn` null), so a train going round a ring can be judged clear of it (`clearOfCircling`).
   */
  private walkAlong(st: TrainState, start: { pieceId: number; entry: number }, topo: Topology): Map<number, number> {
    const { layout } = this;
    const out = new Map<number, number>();
    const target = this.host.target(st.engine);
    const keep = this.host.keep?.(st.engine);
    const lap = this.h.circuits.lapFor(st.engine);
    const own = this.sim.findCar(st.engine)?.train;
    let at: { pieceId: number; entry: number } | null = start;
    for (let k = 0; at && k < SEARCH && !out.has(at.pieceId); k++) {
      out.set(at.pieceId, at.entry);
      if (at.pieceId === target || topo.slotOf.has(at.pieceId)) break;
      const ways = waysFrom(layout, at.pieceId, at.entry);
      if (ways.length === 0) break;
      let w = ways[0];
      const p = at.pieceId;
      const under = own?.bogies.find((b) => b.pieceId === p);
      if (ways.length > 1 && under) w = ways.find((x) => x.path === under.pathIndex) ?? w;
      else if (ways.length > 1) {
        const best = target < 0 ? -1 : planWay(layout, at.pieceId, at.entry, ways, target, undefined, keep?.(at.pieceId, at.entry, target), undefined, lap, this.stubsFor(own));
        w = best === -1 ? (ways[pointsWayFrom(layout, at.pieceId, at.entry, ways.length)] ?? ways[0]) : ways[best];
        w = this.outOfDeadEnd(own, at, ways, w, best === -1 ? -1 : target, lap);
      }
      at = next(layout, at.pieceId, w.exit);
    }
    return out;
  }

  /**
   * A move into a waiting point (`way`), and the single track on from it the train will take: its way's steps, the
   * waiting point, and on as steering would take it (`walkAlong`'s choice at points) through further waiting points
   * and the sections between, past its stops toward the next (the host's `lap`), up to the next place two trains can
   * pass (a loop's road, a line end or a refuge), or the end of the look: piece → the end it comes onto it by. For `comingAt`: a train on it not going the same
   * way ahead would meet it nose to nose.
   */
  private onwardStretch(st: TrainState, topo: Topology, way: Way): Map<number, number> {
    const out = this.alongOf(way.steps, topo);
    let lastPiece = -1;
    for (const p of out.keys()) lastPiece = p;
    if (lastPiece < 0) return out;
    const ways0 = waysFrom(this.layout, lastPiece, out.get(lastPiece)!);
    if (ways0.length !== 1 || ways0[0].exit < 0) return out;
    return this.walkOnward(st.engine, topo, out, next(this.layout, lastPiece, ways0[0].exit));
  }

  /**
   * On from `at` (`out` the pieces taken so far), as steering would take a train past its stops toward the next (the
   * host's `lap`), through waiting points and the sections between, up to the next place two trains can pass (a loop's
   * road, a line end or a refuge), or the end of the look (`onwardStretch`). Into `out`: piece → the end it comes onto
   * it by. `meet`: stop at the first piece of it come onto, by any end.
   */
  walkOnward(engine: number, topo: Topology, out: Map<number, number>, at: { pieceId: number; entry: number } | null, meet?: ReadonlyMap<number, number>): Map<number, number> {
    const { layout } = this;
    const aims = this.host.lap?.(engine) ?? [this.host.target(engine)];
    let aim = 0;
    for (const p of out.keys()) if (aim < aims.length && p === aims[aim]) aim++;
    const keep = this.host.keep?.(engine);
    const lap = this.h.circuits.lapFor(engine);
    const own = this.sim.findCar(engine)?.train;
    for (let k = 0; at && k < SEARCH && !out.has(at.pieceId); k++) {
      const sl = topo.slotOf.get(at.pieceId);
      if (sl !== undefined && topo.slots[sl].kind !== "signal") break;
      out.set(at.pieceId, at.entry);
      if (meet?.has(at.pieceId)) break;
      if (aim < aims.length && at.pieceId === aims[aim]) aim++;
      if (aim >= aims.length) aim = 0;
      const ways = waysFrom(layout, at.pieceId, at.entry);
      if (ways.length === 0) break;
      let w = ways[0];
      if (ways.length > 1) {
        const target = aims[aim] ?? -1;
        const best = target < 0 ? -1 : planWay(layout, at.pieceId, at.entry, ways, target, undefined, keep?.(at.pieceId, at.entry, target), undefined, lap, this.stubsFor(own));
        w = best === -1 ? (ways[pointsWayFrom(layout, at.pieceId, at.entry, ways.length)] ?? ways[0]) : ways[best];
        w = this.outOfDeadEnd(own, at, ways, w, best === -1 ? -1 : target, lap);
      }
      if (w.exit < 0) break;
      at = next(layout, at.pieceId, w.exit);
    }
    return out;
  }

  /**
   * Another way on from where it leaves its slot (the points there giving more than one), into a free slot, through
   * free sections, with no train coming at it on the single track beyond (`onwardStretch`), that also reaches its stop:
   * that way (null: none). For a train whose short way round meets one coming at it: the long way, following.
   */
  private otherWayRound(st: TrainState, info: LineInfo, way: Way): Way | null {
    const start = { pieceId: st.exitPiece, entry: st.exitEntry };
    const ways = waysFrom(this.layout, start.pieceId, start.entry);
    if (ways.length < 2) return null;
    const taken = way.steps[0]?.pieceId === start.pieceId ? way.steps[0].path : -1;
    const target = this.host.target(st.engine);
    for (const w of ways) {
      if (w.path === taken || w.exit < 0) continue;
      const alt = this.wayOn(st, info, start, w.path);
      if (!alt || alt.dest < 0 || alt.dest === DEAD_END || (alt.steps[0]?.path ?? w.path) !== w.path) continue;
      if (alt.sections.some((x) => this.sectionUser(info, x, st.engine, this.alongOf(alt.steps, info.topo)) !== -1)) continue;
      const onward = this.onwardStretch(st, info.topo, alt);
      if (!onward.has(target) && !info.topo.slots[alt.dest].pieces.has(target)) continue;
      if (this.comingAt(st.engine, info, onward) !== -1 || this.comingOnto(st.engine, info, onward) !== -1) continue;
      return alt;
    }
    return null;
  }

  /** The end a step leaves its piece by (−1: a buffer). */
  private exitOf(s: Step): number {
    const piece = this.layout.getPiece(s.pieceId);
    if (!piece) return -1;
    const path = getPieceDef(piece.type, piece.flipped).paths[s.path];
    return path.from === s.entry ? (path.to ?? -1) : path.from;
  }

  /**
   * A way's steps, and on through the slot it comes to (the one road the points send it onto), as piece → the end each
   * is come onto by.
   */
  alongOf(steps: readonly Step[], topo: Topology, intoSlot = true): Map<number, number> {
    const out = new Map<number, number>();
    for (const s of steps) if (!out.has(s.pieceId)) out.set(s.pieceId, s.entry);
    const last = steps[steps.length - 1];
    if (!last || !intoSlot) return out;
    let at = next(this.layout, last.pieceId, this.exitOf(last));
    const slot = at ? topo.slotOf.get(at.pieceId) : undefined;
    for (let k = 0; at && slot !== undefined && k < SEARCH && topo.slotOf.get(at.pieceId) === slot && !out.has(at.pieceId); k++) {
      out.set(at.pieceId, at.entry);
      const ways = waysFrom(this.layout, at.pieceId, at.entry);
      if (ways.length !== 1) break;
      at = next(this.layout, at.pieceId, ways[0].exit);
    }
    return out;
  }

  /**
   * The first other train on a way (`along`: piece → the end it's come onto by), or holding a move over it, that isn't
   * going the same way ahead (`sameWayAhead`): one coming at a train taking that way head on. −1: none.
   */
  private comingAt(engine: number, info: LineInfo, along: ReadonlyMap<number, number>): number {
    if (along.size === 0) return -1;
    for (const u of info.users) {
      if (u === engine) continue;
      const t = this.sim.findCar(u)?.train;
      const m = this.h.states.get(u)?.move;
      const on = !!t && t.bogies.some((b) => along.has(b.pieceId));
      if ((on || !!m?.steps.some((x) => along.has(x.pieceId))) && !this.sameWayAhead(u, along)) return u;
    }
    // (A train not working the track on it, or booked onto it (its own way), not going its way.)
    const table = this.books.now();
    for (const t of this.h.othersOf(info)) {
      let on = false;
      for (const p of table.piecesOf(t.id)) if (along.has(p)) on = true;
      if (on && !this.sameWayAhead(engineOf(t), along)) return engineOf(t);
    }
    return -1;
  }

  /**
   * A train moving into a waiting point, not yet on a way (`along`) but heading onto it head on: its move and on
   * from there as steering takes it (`walkOnward`) come onto a piece of it by the end `along` leaves it by. −1: none.
   * Single-line working: one running up to the far end of the single track, its next way onto it, is coming at a train
   * let in at this end as surely as one already on it (a user's maps, 2026-11-16: Rowan let into a waiting point going
   * south as engine 70 ran up to the one past the track's far end, going north; they met on it and stood for good).
   * Only one moving: one standing with a move held (at a red, in a jam of its own) isn't coming, and on a user's map
   * held two lines that ran well past it for good.
   */
  private comingOnto(engine: number, info: LineInfo, along: ReadonlyMap<number, number>): number {
    const own = this.sim.findCar(engine)?.train;
    if (along.size === 0 || !own) return -1;
    const mine = new Set(own.bogies.map((b) => b.pieceId));
    for (const u of info.users) {
      if (u === engine) continue;
      const st = this.h.states.get(u);
      const t = this.sim.findCar(u)?.train;
      if (!st || !t || st.topo !== info.topo || t.bogies.some((b) => along.has(b.pieceId))) continue;
      // (Moving into a waiting point: a train with no move, or one running into a loop's road or a line end, can wait
      // there; only one let into a waiting point is on its way to the single track beyond.)
      const m = st.move;
      if (t.speed < 1 || !m || m.dest < 0 || info.topo.slots[m.dest]?.kind !== "signal") continue;
      const out = this.alongOf(m.steps, info.topo);
      let last = -1;
      for (const p of out.keys()) last = p;
      const ws = last < 0 ? [] : waysFrom(this.layout, last, out.get(last)!);
      const at = ws.length === 1 && ws[0].exit >= 0 ? next(this.layout, last, ws[0].exit) : null;
      this.walkOnward(u, info.topo, out, at);
      // (Its way on comes to where this one stands first: it's held for this one (`comingAt`, its side), not coming.)
      let meets = false;
      for (const [p, entry] of out) {
        if (mine.has(p)) break;
        const e = along.get(p);
        if (e === undefined) continue;
        meets = e !== entry;
        break;
      }
      if (meets) return u;
    }
    return -1;
  }

  /** `DISP_TURN`: a train the dispatcher holds in loop `loop`'s other road than `slot`, waiting on this one `DISP_TURN_S` (its engine; −1: none). */
  private turnOwedBy(st: TrainState, topo: Topology, loop: number, slot: number): number {
    for (const t of this.sim.trains()) {
      const e = (t.cars.find((c) => c.kind === "engine") ?? t.cars[0]).id;
      if (e === st.engine || this.host.dispatchedWaitsOn!(e) !== st.engine) continue;
      const since = this.host.dispatchedStood?.(e) ?? -1;
      if (since < 0 || this.sim.ticks - since < DISP_TURN_S * 120) continue;
      const roads = new Set(t.bogies.map((b) => topo.slotOf.get(b.pieceId)));
      if (roads.size !== 1) continue;
      const r = [...roads][0];
      if (r === undefined || r === slot || topo.slots[r].kind !== "road" || topo.slots[r].loop !== loop) continue;
      return e;
    }
    return -1;
  }

  /** Is train `u` under way (moving, or holding a move)? */
  private underWay(u: number): boolean {
    return (this.sim.findCar(u)?.train.speed ?? 0) >= 1 || !!this.h.states.get(u)?.move;
  }

  /** Does train `u` stand waiting, held by sections (or the dispatcher: `DISP_WAITS`), on `engine` (directly, or along a chain of such waits)? */
  private waitsFor(u: number, engine: number): boolean {
    const seen = new Set<number>();
    for (let x = u; !seen.has(x); ) {
      seen.add(x);
      // (Only the one asked of, standing there: followed on through others the dispatcher holds, a ring is seen where one
      // of them is but coming out of a dead end, and the loop's last road given away (given way by a road that didn't take).)
      const d = DISP_WAITS.on && x === u ? (this.host.dispatchedWaitsOn?.(x) ?? -1) : -1;
      if (d >= 0) {
        if (d === engine) return true;
        x = d;
        continue;
      }
      const w = this.h.states.get(x);
      if (!w || w.move || !w.wait || !("engine" in w.wait)) return false;
      if (w.wait.engine === engine) return true;
      x = w.wait.engine;
    }
    return false;
  }

  /**
   * Do trains `engine` and `u` both stand waiting in one closed ring of waits, each on the other (directly, or by way of
   * others)? Not where either is merely busy: moving, holding a move, or waiting on a train that isn't in the ring.
   */
  private ringWith(engine: number, u: number): boolean {
    return u !== -1 && this.standing(engine) && this.standing(u) && this.waitsFor(engine, u) && this.waitsFor(u, engine);
  }

  /** The switch train `u` leaves loop road `slot` by. */
  private outByOf(u: number, slot: number): number {
    const st = this.h.states.get(u);
    if (st?.move && st.move.dest === slot) return st.move.outBy;
    return st?.outBy ?? -1;
  }

  /**
   * The train of the line (other than `engine`) holding a move through a section, or standing in it; −1 if none.
   * `along` (its way through the section, piece → the end it comes onto it by): one it may follow (`follows`) going the
   * same way ahead of it there isn't in its way, and is passed over.
   */
  private sectionUser(info: LineInfo, section: number, engine: number, along?: ReadonlyMap<number, number>, standing?: ReadonlySet<number>): number {
    for (const u of info.users) {
      if (u === engine) continue;
      // (Standing in the section with no room (`heldIn`), off its way: not in it.)
      if (along && standing && this.offWay(u, along, standing)) continue;
      // (Standing in the section off its way, waiting on it: not in its way (a user's map, 2026-11-16: Conker, turned
      // in a line end too short for it, its front out in the junction past it, waiting on Dandelion; Dandelion waiting on
      // it as the junction's user, though its way through it, one piece, was clear of Conker).)
      if (along && this.waitsHere(u, engine) && !this.sim.findCar(u)?.train.bogies.some((b) => along.has(b.pieceId))) continue;
      if (along && this.follows(info, engine, u, along) && this.sameWayAhead(u, along, engine)) continue;
      if (along && info.loose.includes(u) && this.clearOfCircling(u, along)) continue;
      // (Coming out of a dead end: a train standing outside, waiting to go in, isn't in its way unless it stands on its
      // way out (it takes a road clear of one facing it: `outOfDeadEnd`); one ahead the same way, it follows.)
      if (along && this.standing(u) && this.comingOut(engine) && this.clearOrAhead(u, along)) continue;
      // (The dispatcher's (`dispatchedWay`): its grant, not sections' own stale move (crossing 2×mix: a hand-run train
      // waited for good on the line's one section, held by the routed train's move sections last made for it).)
      const dw = DISP_SECTIONS.on ? this.host.dispatchedWay?.(u) : undefined;
      if (dw) {
        // (Where its way through the section is known (`along`), only on that: a section can be most of the map.)
        for (const p of dw) if (info.topo.sectionOf.get(p) === section && (!along || along.has(p))) return u;
        const t = this.sim.findCar(u)?.train;
        if (t && t.bogies.some((b) => info.topo.sectionOf.get(b.pieceId) === section)) return u;
        continue;
      }
      // (Its axles in the section, or a piece of it booked ahead (routing redesign step 5: `holdsIn`).)
      const t = this.sim.findCar(u)?.train;
      if (t && this.h.holdsIn(t.id, section, info.topo, SECTION_ALONG ? along : undefined, u)) return u;
    }
    // (A train not working the track (standing, on no line or another's), its cars there or its own way booked into it
    // (`ownWay`): in the way only on its way, once that's known (`along`). A section can be most of the map: #29,
    // "blocked by a train all the way on the other side".)
    return this.h.otherOn(info, (p) => info.topo.sectionOf.get(p) === section && (!along || along.has(p)));
  }

  /** Ask for the move on from its slot: true if granted (or nothing to ask). */
  ask(st: TrainState, info: LineInfo): boolean {
    const topo = info.topo;
    // (In the refuge it stepped aside into: from here its ways go on toward its stops again. Out of it, it lets no one by.)
    if (st.aside && st.slot === st.aside.slot) st.aside = null;
    if (st.lettingBy !== -1 && !st.aside && st.slot !== st.lettingSlot) st.lettingBy = -1;
    if (st.exitPiece === -1) return true;
    // (At a waiting point whose signal the player holds at red: it asks for nothing past it, so it holds nothing
    // ahead; the sim stands it at the signal, and its card says why (signals spec §3.3, §6). Not a wait on a train.)
    const here = st.slot >= 0 ? topo.slots[st.slot] : undefined;
    const hereWay = here?.kind === "signal" ? signalWayOut(here, connectorRef(st.exitPiece, st.exitEntry)) : undefined;
    if (hereWay && this.layout.signalAt(hereWay.mark)?.held) {
      st.wait = null;
      st.waitSince = -1;
      return false;
    }
    const section = topo.sectionOf.get(st.exitPiece);
    // (Out of a waiting point straight into another slot (signals closer together than a section): a move to it, with
    // no section between.)
    if (section === undefined && topo.slotOf.get(st.exitPiece) === undefined) return true;
    if (!this.h.hasRoom(info, st.engine)) {
      this.h.hold(st, this.h.roomWait(st, info), "room");
      return false;
    }
    if (DISP_TURN.on && here?.kind === "road" && here.loop >= 0 && this.host.dispatchedWaitsOn && this.host.lineOf(st.engine) < 0) {
      const d = this.turnOwedBy(st, topo, here.loop, st.slot);
      if (d >= 0) {
        this.h.hold(st, { kind: "section", engine: d }, "turn");
        return false;
      }
    }
    let u = section === undefined ? -1 : this.sectionUser(info, section, st.engine);
    // (The dispatcher's train (`dispatchedWay`): weighed again along its way through the section, as for a train on no line.)
    let alongD: Map<number, number> | undefined;
    if (u !== -1 && DISP_SECTIONS.on && this.host.dispatchedWay?.(u)) {
      const w = this.wayOn(st, info, { pieceId: st.exitPiece, entry: st.exitEntry });
      if (w && w.dest !== DEAD_END) {
        alongD = this.alongOf(w.steps, topo);
        u = this.sectionUser(info, section!, st.engine, alongD);
      }
    }
    // (Only trains the line has no room for standing in it: a dead end short of them; it waits here for them.)
    const short = u === -1 || section === undefined ? null : this.heldIn(info, section, st.engine);
    // (Trains on no line about: those in it going its way ahead of it, it may follow (`follows`).)
    let along: Map<number, number> | undefined;
    let ahead: Way | null = null;
    // (Rule 3 (§4.6): its way into the slot it goes to all one-way for the network, a train ahead going its way it
    // follows. Only then is its way weighed for it: else as before, the section whole.)
    if (u !== -1 && !short && RULE3 && info.users.includes(u) && this.h.circuits.rule3On(info)) {
      const w = this.wayOn(st, info, { pieceId: st.exitPiece, entry: st.exitEntry });
      if (w && w.dest !== DEAD_END) {
        const al = this.alongOf(w.steps, topo);
        if (this.h.circuits.oneWayAlong(info, al)) {
          ahead = w;
          along = al;
          u = this.sectionUser(info, section!, st.engine, along);
        }
      }
    }
    if (u !== -1 && !short && !along && (this.mayFollow(info, st.engine, u) || this.comingOut(st.engine) || !info.users.includes(u) || this.waitsHere(u, st.engine))) {
      ahead = this.wayOn(st, info, { pieceId: st.exitPiece, entry: st.exitEntry });
      if (ahead && ahead.dest !== DEAD_END) {
        along = this.alongOf(ahead.steps, topo);
        u = this.sectionUser(info, section!, st.engine, along);
      } else if (!ahead && (info.loose.includes(u) || this.comingOut(st.engine) || !info.users.includes(u))) {
        // (Its way reaches no slot (its stop on a ring): walked to its stop, for a train on no line going round there
        // to be in its way only if it's on it, or comes at it head on: `clearOfCircling`.)
        along = this.walkAlong(st, { pieceId: st.exitPiece, entry: st.exitEntry }, topo);
        u = this.sectionUser(info, section!, st.engine, along);
      }
    }
    if (u !== -1 && !short) {
      if (this.stepAside(st, info, u)) return true;
      this.h.hold(st, { kind: "section", engine: u });
      st.waitSection = section;
      return false;
    }
    const way = ahead ?? this.wayOn(st, info, { pieceId: st.exitPiece, entry: st.exitEntry }, -1, short);
    if (short && way?.dest !== DEAD_END) {
      // (Its way doesn't run into them (standing, with no room or not on the line): they're not in its way. Any other
      // train on it, or coming, is: #29, a train parked across the map held every move through the one big section.)
      const v = way ? this.sectionUser(info, section!, st.engine, along ?? this.alongOf(way.steps, topo), short) : u;
      if (v !== -1) {
        this.h.hold(st, { kind: "section", engine: v });
        return false;
      }
    }
    // A dead end ahead (a train its line has no room for in the way): it waits here, in its slot, for that train.
    if (way?.dest === DEAD_END) return this.deadEndWait(st, info, way);
    // (Running through a loop that's no passing place: the sections beyond it must be free too.)
    if (way && way.dest !== -1)
      for (const x of way.sections) {
        const v = x === section ? -1 : this.sectionUser(info, x, st.engine, along ?? (info.loose.length > 0 || (info.oneWay && this.h.circuits.circling(st.engine)) || this.oneWayWay(info, way) ? (along = this.alongOf(way.steps, topo)) : undefined));
        if (v !== -1) {
          this.h.hold(st, { kind: "section", engine: v });
          return false;
        }
      }
    // (No slot ahead on this way: not one of the line's ways; left alone.)
    if (!way) return true;
    if (way.dest === -1) {
      if (this.stepAside(st, info, way.blockedBy)) return true;
      this.h.hold(st, { kind: "slot", engine: way.blockedBy }, way.policy ?? null);
      return false;
    }
    // (A loop's last free road is kept for a train coming the other way: `lastRoadFor`.)
    const other = this.lastRoadFor(st, info, way);
    if (other !== -1) {
      this.h.hold(st, { kind: "section", engine: other }, "last-road");
      return false;
    }
    // (Round its line's lap, into a dead end off the ring: after any line-mate still going round the other way, which
    // turns there to go round with it (`lapYield`).)
    const against = this.h.circuits.lapYield(st, info, way);
    if (against !== -1) {
      this.h.hold(st, { kind: "slot", engine: against }, "lap");
      return false;
    }
    // (Single-line working through waiting points: into a signal's waiting point only while no train comes at it along
    // the single track on from there, to the next place two trains can pass (`onwardStretch`). Waiting points let
    // trains follow one another; they're no place to pass. Two let in from either end of a stretch met nose to nose:
    // a user's map, 2026-11-16, nine lines sharing track, Rowan and engine 70 in waiting points side by side, for good.)
    if (info.topo.slots[way.dest]?.kind === "signal") {
      const onward = this.onwardStretch(st, info.topo, way);
      let v = this.comingAt(st.engine, info, onward);
      if (v === -1) v = this.comingOnto(st.engine, info, onward);
      if (v !== -1) {
        // (The other way round, where the points it leaves by give one that also reaches its stop: it follows round
        // behind, not meeting it (`otherWayRound`).)
        const alt = this.otherWayRound(st, info, way);
        if (alt && this.h.grant(st, alt, info)) return true;
        if (this.stepAside(st, info, v)) return true;
        this.h.hold(st, { kind: "section", engine: v }, "single-line");
        st.stretch = onward;
        return false;
      }
    }
    // (Not a move after which the trains about could no longer all make their next moves: `feasible`.)
    if (info.topo.slots[way.dest]?.kind === "signal") {
      const stuck = this.h.feas.feasible(st, info, way);
      if (stuck !== -1) {
        this.h.hold(st, { kind: "section", engine: stuck }, "feasible");
        return false;
      }
    }
    // (First come, first served: a train that has waited long for this stretch or this loop goes first.)
    const first = this.firstCome(st, info, way);
    if (first !== -1) {
      this.h.hold(st, { kind: "section", engine: first }, "first-come");
      return false;
    }
    return this.h.grant(st, way, info);
  }

  /**
   * Stepping aside (the user's A1, 2026-11-13): held for `by`, a train coming at it head on along its way, it's sent
   * instead into a free refuge of its line (`refugesOf`: a spare siding or platform) its way runs past, turns at the
   * buffer there, and waits for `by` to pass. Granted: true. Only where it can run in going the way it faces (a refuge
   * off facing points), and the stretch to it is free.
   */
  private stepAside(st: TrainState, info: LineInfo, by: number, from?: { pieceId: number; entry: number; path: number }): boolean {
    const start = from ?? (st.exitPiece >= 0 ? { pieceId: st.exitPiece, entry: st.exitEntry, path: -1 } : null);
    if (by < 0 || st.aside || !start) return false;
    const lineId = this.host.lineOf(st.engine);
    const own = this.sim.findCar(st.engine)?.train;
    if (lineId < 0 || !own) return false;
    // (Only refuges both ways can run into (`bothWaysIn`): off plain points the train boxed in past it is the user's
    // decision 4, a convoy into a dead end, said stuck (boxed.ts; fuzz seed 125's layout). Most lines have none: then
    // nothing more is looked at, as this runs each time a train is held.)
    const refuges = this.h.room.refugesOf(lineId, info.topo, trainLength(own));
    if (refuges.length === 0) return false;
    const other = this.sim.findCar(by)?.train;
    if (!other || !this.headingAt(other, own)) return false;
    for (const r of refuges) {
      if (this.slotUser(info, r, st.engine) !== -1) continue;
      st.aside = { slot: r, piece: this.innerOf(info.topo.slots[r]), by };
      const way = this.wayOn(st, info, { pieceId: start.pieceId, entry: start.entry }, start.path);
      // (Its way to the refuge free: no other train of the line on it (in a section, the one it's in counts only ahead).)
      const ahead = new Set(way?.steps.map((x) => x.pieceId) ?? []);
      const clear = !!way && (from ? !info.users.some((u) => u !== st.engine && this.sim.findCar(u)?.train.bogies.some((b) => ahead.has(b.pieceId) && !own.bogies.some((o) => o.pieceId === b.pieceId))) : way.sections.every((x) => this.sectionUser(info, x, st.engine) === -1));
      if (way && way.dest === r && clear && !(this.host.strictAside?.(st.engine) && this.asideAgainst(st.engine, start, st.aside.piece)) && this.h.grant(st, way, info)) {
        st.lettingBy = by;
        st.lettingSlot = r;
        st.lettingAt = this.sim.ticks;
        st.lettingFrom = this.h.states.get(by)?.slot ?? -1;
        return true;
      }
      st.aside = null;
    }
    return false;
  }

  /**
   * Would stepping aside into a refuge as far as its innermost piece `inner`, and coming back out to go on to its stop, run
   * against more one-way signals than going there from `start` does (the router's `plan` each time)? (`strictAside`.)
   */
  private asideAgainst(engine: number, start: { pieceId: number; entry: number }, inner: number): boolean {
    const { layout } = this;
    const target = this.host.target(engine);
    if (layout.signalCount === 0 || target < 0) return false;
    // (Kept: a stuck train asks again at every look, for as long as it's stuck.)
    const stamp = `${layout.revision}.${layout.jointsVersion}.${layout.signalsVersion}`;
    if (stamp !== this.asideStamp) {
      this.asideStamp = stamp;
      this.asides.clear();
    }
    const key = `${start.pieceId}.${start.entry}.${inner}.${target}`;
    const hit = this.asides.get(key);
    if (hit !== undefined) return hit;
    const v = this.asideAgainstOf(start, inner, target);
    this.asides.set(key, v);
    return v;
  }
  /**
   * Has this train's line a spare end it could reach to let another by, and is each such ruled out only by a one-way
   * signal (`strictAside`)? For a stuck train's card: taking the signal out helps, or a passing loop (turning it doesn't:
   * the train has to go in and come out again).
   */
  asideShut(engine: number, topo: Topology): boolean {
    if (!this.host.strictAside?.(engine) || this.layout.signalCount === 0) return false;
    const lineId = this.host.lineOf(engine);
    const own = this.sim.findCar(engine)?.train;
    if (lineId < 0 || !own) return false;
    const refuges = this.h.room.refugesOf(lineId, topo, trainLength(own));
    const f = this.h.front(own, this.host.drive(own) < 0);
    const piece = this.layout.getPiece(f.pieceId);
    if (refuges.length === 0 || !piece) return false;
    const path = getPieceDef(piece.type, piece.flipped).paths[f.pathIndex];
    const start = { pieceId: f.pieceId, entry: f.reversed ? (path.to ?? -1) : path.from };
    return refuges.every((r) => this.asideAgainst(engine, start, this.innerOf(topo.slots[r])));
  }

  private asideStamp = "";
  private readonly asides = new Map<string, boolean>();

  private asideAgainstOf(start: { pieceId: number; entry: number }, inner: number, target: number): boolean {
    const { layout } = this;
    const from = { pieceId: start.pieceId, entry: start.entry, lead: true };
    // (Turning, a step goes back out by the end it came in at.)
    const count = (p: Plan) => p.steps.filter((s) => againstOneWay(layout, s.pieceId, s.reverse ? s.entry : s.exit)).length;
    const own = plan(layout, from, target);
    const into = plan(layout, from, inner);
    if (!own || !into) return false;
    const last = into.steps[into.steps.length - 1];
    const entry = last ? next(layout, last.pieceId, last.exit)?.entry : start.entry;
    const back = entry === undefined ? null : plan(layout, { pieceId: inner, entry, lead: true }, target);
    return !back || count(into) + count(back) > count(own);
  }

  /** Does train `t` (driving), going on as the points lie, come onto a piece train `to` stands on, within `SEARCH` pieces? */
  private headingAt(t: Train, to: Train): boolean {
    const mine = new Set(to.bogies.map((b) => b.pieceId));
    const f = this.h.front(t, this.host.drive(t) < 0);
    const piece = this.layout.getPiece(f.pieceId);
    if (!piece) return false;
    const path = getPieceDef(piece.type, piece.flipped).paths[f.pathIndex];
    let at = { p: f.pieceId, exit: f.reversed ? path.from : (path.to ?? -1) };
    for (let i = 0; i < SEARCH; i++) {
      const n = next(this.layout, at.p, at.exit);
      if (!n) return false;
      if (mine.has(n.pieceId)) return true;
      const w = waysFrom(this.layout, n.pieceId, n.entry, LIES)[0];
      if (!w || w.exit < 0) return false;
      at = { p: n.pieceId, exit: w.exit };
    }
    return false;
  }

  /** A refuge's innermost piece (its buffer's neighbour, else any of its pieces): what a train stepping aside aims for. */
  private innerOf(slot: Slot): number {
    let any = -1;
    for (const p of slot.pieces) {
      any = p;
      const piece = this.layout.getPiece(p);
      if (!piece) continue;
      const def = getPieceDef(piece.type, piece.flipped);
      for (let c = 0; c < def.connectors.length; c++) {
        const n = next(this.layout, p, c);
        if (!n || this.layout.getPiece(n.pieceId)?.type.startsWith("buffer")) return p;
      }
    }
    return any;
  }

  /**
   * A passing loop's last free road, kept for a train coming the other way (docs/agents/routing-cases.md, fix 2): `way`
   * takes the last free road of a loop whose every other road holds a train going the same way (it leaves by the same
   * switch), while another of the line's trains wants that loop from the other side. Then the loop would be full one
   * way and the other train could never pass (fuzz seeds 111, 126, 165): hold for it (its engine; −1: go).
   */
  private lastRoadFor(st: TrainState, info: LineInfo, way: Way): number {
    const topo = info.topo;
    if (way.dest < 0) return -1;
    const d = topo.slots[way.dest];
    if (d?.kind !== "road" || way.outBy < 0) return -1;
    const roads = topo.loops[d.loop].roads;
    for (const r of roads) {
      if (r === way.dest) continue;
      // (Each other road: a train of the line in it (or going to it) leaving by the same switch.)
      let same = false;
      const pieces = topo.slots[r].pieces;
      for (const u of info.users) {
        if (u === st.engine) continue;
        const w = this.h.states.get(u);
        const t = this.sim.findCar(u)?.train;
        if (!t) continue;
        const inIt = t.bogies.some((b) => pieces.has(b.pieceId));
        if (w?.move && w.move.dest === r) same = w.move.outBy === way.outBy;
        else if (inIt) same = this.headsTo(t, [topo.loops[d.loop].a, topo.loops[d.loop].b]) === way.outBy;
        else continue;
        break;
      }
      if (!same) return -1;
    }
    const loop = topo.loops[d.loop];
    for (const u of info.users) {
      // (Not for one that waits, by way of others or not, on this one: holding for it would be a ring of waits.)
      if (u === st.engine || this.waitsFor(u, st.engine)) continue;
      const t = this.sim.findCar(u)?.train;
      // (Outside the loop, coming at it by the switch this one leaves by.)
      if (t && !t.bogies.some((b) => roads.some((r) => topo.slots[r].pieces.has(b.pieceId)) || b.pieceId === loop.a || b.pieceId === loop.b) && this.headsTo(t, [loop.a, loop.b]) === way.outBy) {
        return u;
      }
      const w = this.h.states.get(u);
      if (!w || w.move || w.exitPiece < 0 || (w.slot >= 0 && roads.includes(w.slot))) continue;
      const theirs = this.wayOn(w, info, { pieceId: w.exitPiece, entry: w.exitEntry });
      if (!theirs || theirs.dest < 0 || theirs.dest === DEAD_END) continue;
      const td = topo.slots[theirs.dest];
      if (td?.kind === "road" && td.loop === d.loop && theirs.outBy >= 0 && theirs.outBy !== way.outBy) return u;
    }
    return -1;
  }

  /** Which of `ends` (switches) a train comes to first going forwards, points as set (−1: none within 12 pieces). */
  private headsTo(t: Train, ends: readonly number[]): number {
    const d = this.host.drive(t) < 0 ? -1 : 1;
    const lead = d > 0 ? t.bogies[0] : t.bogies[t.bogies.length - 1];
    const rev = d > 0 ? lead.reversed : !lead.reversed;
    let p = lead.pieceId;
    const piece = this.layout.getPiece(p);
    if (!piece) return -1;
    const path = getPieceDef(piece.type, piece.flipped).paths[lead.pathIndex];
    let exit = rev ? path.from : (path.to ?? -1);
    for (let i = 0; i < 12; i++) {
      if (ends.includes(p)) return p;
      const n = next(this.layout, p, exit);
      if (!n) return -1;
      p = n.pieceId;
      const ways = waysFrom(this.layout, p, n.entry);
      if (ways.length === 0) return -1;
      exit = ways[0].exit;
    }
    return -1;
  }

  /**
   * First come, first served (routing spec §5 rule 4, for sections and slots): a train of the line's network that has
   * stood waiting at its slot's end `FIRST_COME_S` or more, and longer than this one, keeps what it waits for: the
   * sections of its way and the loop (or line end) it goes to. A later ask for any of them waits for it (−1: none such).
   * Without this a train going round non-stop could take the one free loop road each time it came by, and one waiting
   * for that road stood for good (`ringLinesBothWays`). Not for one that waits, by way of others or not, for this one,
   * nor one whose way runs into the slot this one stands in: then this one must go first.
   */
  private firstCome(st: TrainState, info: LineInfo, way: Way): number {
    if (!this.h.fair()) return -1;
    // (Only between trains on passing loops' roads, for a loop road: what one going round non-stop takes each time.)
    const topo = info.topo;
    if (st.slot < 0 || topo.slots[st.slot]?.kind !== "road" || way.dest < 0 || topo.slots[way.dest]?.kind !== "road") return -1;
    const now = this.sim.ticks;
    const mine = st.wait && st.waitSince >= 0 ? st.waitSince : now;
    let best = -1;
    let bestSince = Infinity;
    for (const u of info.users) {
      if (u === st.engine) continue;
      const w = this.h.states.get(u);
      if (!w || w.move || !w.wait || w.slot < 0 || w.exitPiece < 0 || w.waitSince < 0 || topo.slots[w.slot]?.kind !== "road") continue;
      if (w.wait.kind !== "section" && w.wait.kind !== "slot") continue;
      if (now - w.waitSince < FIRST_COME_S * 120 || w.waitSince >= mine || w.waitSince >= bestSince) continue;
      // (Waiting on this one by way of others: this one goes first. Straight on this one is fine: what this one holds
      // of the stretch is let go behind it, and the slot it stands in is looked at below.)
      if (!this.h.hasRoom(info, u) || (w.wait.engine !== st.engine && this.waitsFor(u, st.engine))) continue;
      const theirs = this.wantOf(w, info);
      if (!theirs || (st.slot >= 0 && theirs.slots.includes(st.slot))) continue;
      if (theirs.slots.includes(way.dest)) {
        best = u;
        bestSince = w.waitSince;
      }
    }
    return best;
  }

  /** What a waiting train wants (`firstCome`): the sections of its way on, and the slots it could go to at its end. */
  private wantOf(w: TrainState, info: LineInfo): { sections: readonly number[]; slots: readonly number[] } | null {
    const hit = this.wants.get(w.engine);
    if (hit && hit.tick === w.askedAt && hit.topo === info.topo) return hit.want;
    const way = this.wayOn(w, info, { pieceId: w.exitPiece, entry: w.exitEntry });
    let want: { sections: readonly number[]; slots: readonly number[] } | null = null;
    if (way && way.dest !== DEAD_END) {
      const topo = info.topo;
      let slots: number[] = [];
      if (way.dest >= 0) {
        const d = topo.slots[way.dest];
        slots = d.kind === "road" ? [...topo.loops[d.loop].roads] : [way.dest];
      } else {
        // (Held short of the slot: the one the way comes to, and for a loop road both its roads.)
        const last = way.steps[way.steps.length - 1];
        const pw = last ? waysFrom(this.layout, last.pieceId, last.entry).find((x) => x.path === last.path) : undefined;
        const n = last && pw ? next(this.layout, last.pieceId, pw.exit) : null;
        const sl = n ? topo.slotOf.get(n.pieceId) : undefined;
        if (sl !== undefined) slots = topo.slots[sl].kind === "road" ? [...topo.loops[topo.slots[sl].loop].roads] : [sl];
      }
      want = { sections: way.sections, slots };
    }
    this.wants.set(w.engine, { tick: w.askedAt, topo: info.topo, want });
    return want;
  }

  private readonly wants = new Map<number, { tick: number; topo: Topology; want: { sections: readonly number[]; slots: readonly number[] } | null }>();

  /** In a section with no move: the rest of its way to the slot ahead, unless a train of its line is on it, or coming. */
  recover(st: TrainState, info: LineInfo, train: Train, front: Cursor): boolean {
    const { layout } = this;
    const piece = layout.getPiece(front.pieceId);
    if (!piece) return true;
    const path = getPieceDef(piece.type, piece.flipped).paths[front.pathIndex];
    const entry = front.reversed ? (path.to ?? -1) : path.from;
    const mine = new Set(train.bogies.map((b) => b.pieceId));
    // (Trains with no room standing in this section are the end of the line for one that has room: a dead end short
    // of them; it waits where it stands for them.)
    const section = info.topo.sectionOf.get(front.pieceId);
    const short = this.h.hasRoom(info, st.engine) && section !== undefined ? this.heldIn(info, section, st.engine) : null;
    if (short) for (const p of mine) short.delete(p);
    const way = this.wayOn(st, info, { pieceId: front.pieceId, entry }, front.pathIndex, short && short.size > 0 ? short : null);
    // (No slot on its way to its stop (a stop on a ring with no passing loop): a line-mate on that way coming at it head on
    // is in its way all the same. Held for it here, short of the points ahead (it stands short of them, `edge`), never on
    // them where they'd meet: the user's rule, points are never a place to wait.)
    if (!way) return info.users.length < 2 || !this.headOnAlong(st, info, train, { pieceId: front.pieceId, entry });
    if (way.dest === DEAD_END) return this.deadEndWait(st, info, way);
    const ahead = new Set(way.steps.map((s) => s.pieceId));
    let along = info.loose.length > 0 || (info.oneWay && this.h.circuits.circling(st.engine)) || this.oneWayWay(info, way) ? this.alongOf(way.steps, info.topo) : null;
    for (const u of info.users) {
      if (u === st.engine) continue;
      const t = this.sim.findCar(u)?.train;
      if (!t || (short && !this.h.hasRoom(info, u))) continue;
      // On its way ahead. (Unless it may follow it, going its way: see `follows`.)
      if (t.bogies.some((b) => ahead.has(b.pieceId) && !mine.has(b.pieceId))) {
        if (along && this.follows(info, st.engine, u, along) && this.sameWayAhead(u, along)) continue;
        // (Coming out of a dead end: one standing ahead the same way, it follows.)
        if (this.standing(u) && this.comingOut(st.engine) && this.sameWayAhead(u, along ?? (along = this.alongOf(way.steps, info.topo)))) continue;
        if (this.stepAside(st, info, u, { pieceId: front.pieceId, entry, path: front.pathIndex })) return true;
        return this.recoverWait(st, u, info);
      }
      // Coming the other way through it (its move's way runs over where this one stands, the other way round).
      const m = this.h.states.get(u)?.move;
      // (With one it may follow, only one heading out by the end it comes in by: two coming together at points the same
      // way only follow.)
      const exact = along !== null && this.follows(info, st.engine, u, along);
      if (m && m.sections.some((x) => way.sections.includes(x)) && m.steps.some((s) => mine.has(s.pieceId) && way.steps.some((w) => w.pieceId === s.pieceId && (exact ? this.exitOf(s) === w.entry : w.entry !== s.entry)))) {
        if (this.stepAside(st, info, u, { pieceId: front.pieceId, entry, path: front.pathIndex })) return true;
        return this.recoverWait(st, u, info);
      }
    }
    // (A train not working the track running on its way ahead, or booked onto it (its own way): wait for it, as for one
    // of the line's.)
    const runs = this.h.otherOn(info, (p) => ahead.has(p) && !mine.has(p), { moving: true });
    if (runs !== -1) return this.recoverWait(st, runs, info);
    if (way.dest === -1) {
      // (Held at a dead end's mouth: its way up to there is clear (nothing above stopped it); it comes up to the points
      // outside the mouth and stands short of them.)
      if (way.mouth) st.edge = this.edgeOn(way.steps);
      const by = way.blockedBy !== -1 ? way.blockedBy : this.inWayOf(way, train, info);
      // (`LOOSE_PASS`: a train on no line, its way into a slot the dispatcher's train holds (the points ahead lying for
      // that road): not held here, however far back. It runs on to the points, where the router throws them for it to
      // a free road (`Router.freeRoad`; the dispatcher's `HAND_AHEAD` till step 9) or stands it short (ring fuzz seed 12: three hand-run trains held round the ring for the
      // routed one standing in a loop road, it waiting for the last of them to clear the loop's far points).)
      if (LOOSE_PASS && info.loose.includes(st.engine) && by !== -1 && this.host.dispatchedWay?.(by)) return true;
      if (this.stepAside(st, info, by, { pieceId: front.pieceId, entry, path: front.pathIndex })) return true;
      return this.recoverWait(st, by, info, way.policy ?? null);
    }
    // (A loop's last free road is kept for a train coming the other way: `lastRoadFor`.)
    const keep = this.lastRoadFor(st, info, way);
    if (keep !== -1) return this.recoverWait(st, keep, info, "last-road");
    // (Round its line's lap into a dead end: after a line-mate going round the other way, as `ask`.)
    const against = this.h.circuits.lapYield(st, info, way);
    if (against !== -1) return this.recoverWait(st, against, info, "lap");
    // (Not a move after which the trains about could no longer all make their next moves, as `ask`.)
    if (info.topo.slots[way.dest]?.kind === "signal") {
      const stuck = this.h.feas.feasible(st, info, way);
      if (stuck !== -1) return this.recoverWait(st, stuck, info, "feasible");
    }
    return this.h.grant(st, way, info);
  }

  /**
   * The train in a way it can't take, when the way-finder doesn't name one: the first other train (of the line or
   * not) on its steps or in the slot it would go to; −1 if none.
   */
  private inWayOf(way: Way, own: Train, info: LineInfo): number {
    const pieces = new Set(way.steps.map((x) => x.pieceId));
    for (const r of [...way.through, way.dest]) if (r >= 0) for (const p of info.topo.slots[r]?.pieces ?? []) pieces.add(p);
    const t = trainOn(this.sim, pieces, { except: own });
    return t ? engineOf(t) : -1;
  }

  /**
   * A dead end ahead (see `DEAD_END`): it holds nothing new and waits where it is for the train its line has no room for
   * (never turning back short of it, routing spec §16 Q3). Its stops past it can't be reached while the line is full.
   */
  private deadEndWait(st: TrainState, info: LineInfo, way: Way): false {
    st.lastDead = way.deadEnd ?? null;
    // (One the line has no room for is held for that: its card says how many loops to lay.)
    this.h.hold(st, this.h.hasRoom(info, st.engine) ? { kind: "slot", engine: way.blockedBy } : this.h.roomWait(st, info), this.h.hasRoom(info, st.engine) ? "dead-end" : "room");
    return false;
  }

  /** The first train standing (not running) with an axle on `pieces`, other than `own`, by its name; −1: none. */
  private standingOn(pieces: ReadonlySet<number>, own: Train | undefined): number {
    const t = trainOn(this.sim, pieces, { except: own, standing: true });
    return t ? engineOf(t) : -1;
  }

  /** The first train of the line it has no room for (other than `engine`), standing on the track; −1: none. */
  private heldOf(info: LineInfo, engine: number): number {
    for (const u of info.users) if (u !== engine && !this.h.hasRoom(info, u) && this.sim.findCar(u)) return u;
    return -1;
  }

  /** A train in a section waits for `u` (a mutual wait is a stall: nothing lets either go, see stalls.ts). */
  /**
   * Its way to its stop meeting no slot (`wayOn` null): a line-mate on it, coming at it head on (not going its way ahead,
   * `sameWayAhead`)? Then it's held for that one (`recoverWait`): true.
   */
  private headOnAlong(st: TrainState, info: LineInfo, train: Train, start: { pieceId: number; entry: number }): boolean {
    const along = this.walkAlong(st, start, info.topo);
    const mine = new Set(train.bogies.map((b) => b.pieceId));
    for (const u of info.users) {
      if (u === st.engine || info.loose.includes(u)) continue;
      const t = this.sim.findCar(u)?.train;
      if (!t || !t.bogies.some((b) => along.has(b.pieceId) && !mine.has(b.pieceId))) continue;
      if (this.sameWayAhead(u, along)) continue;
      // (Standing, turned away from it at the end of its way: not coming at it.)
      if (this.host.drive(t) === 0) continue;
      this.recoverWait(st, u, info);
      return true;
    }
    return false;
  }

  private recoverWait(st: TrainState, u: number, info?: LineInfo, policy: string | null = null): boolean {
    // (A train the line has no room for stays where it is, held: the others treat it as the end of the line.)
    if (info && !this.h.hasRoom(info, st.engine)) {
      this.h.hold(st, this.h.roomWait(st, info), "room");
      return false;
    }
    this.h.hold(st, { kind: "section", engine: u }, policy);
    return false;
  }

  /**
   * A move's pieces and paths in the order the train comes to them: its steps, and on into the slot it goes to (the one
   * road there) to that slot's end.
   */
  movePieces(st: TrainState, way: Way, topo: Topology): Booked[] {
    const out: Booked[] = way.steps.map((s) => ({ pieceId: s.pieceId, path: s.path }));
    if (way.dest < 0) return out;
    const last = way.steps[way.steps.length - 1];
    let at = last ? next(this.layout, last.pieceId, this.exitOf(last)) : st.exitPiece >= 0 ? { pieceId: st.exitPiece, entry: st.exitEntry } : null;
    for (let k = 0; at && k < SEARCH && topo.slotOf.get(at.pieceId) === way.dest; k++) {
      const ways = waysFrom(this.layout, at.pieceId, at.entry);
      if (ways.length !== 1) break;
      out.push({ pieceId: at.pieceId, path: ways[0].path });
      if (ways[0].exit < 0) break;
      at = next(this.layout, at.pieceId, ways[0].exit);
    }
    return out;
  }

  /**
   * May `st`'s train share track on its move with train `otherId` (by id), as sections let it: one ahead of it
   * going the same way that it may follow (`follows`, or coming out of a dead end), or a line-mate into the line end it
   * goes to, to turn behind it (§16 Q9, `followsInto`).
   */
  sharesWith(st: TrainState, info: LineInfo, way: Way, along: ReadonlyMap<number, number>, otherId: number): boolean {
    const t = this.sim.getTrain(otherId);
    if (!t) return true;
    const u = this.h.engineOfTrain(t);
    if (way.dest >= 0 && info.topo.slots[way.dest]?.kind === "end" && info.users.includes(u) && this.followsInto(info, way.dest, st.engine, u)) return true;
    if (!this.sameWayAhead(u, along, st.engine)) return false;
    return this.follows(info, st.engine, u, along) || this.comingOut(st.engine) || info.loose.includes(st.engine) || info.loose.includes(u);
  }

  /**
   * The dead ends too short for this train to turn in and take another road out (stubs.ts), for its plans: as the
   * router plans its way, so sections' ways agree with it.
   */
  private stubsFor(train: Train | undefined): StubRule | undefined {
    return train ? stubRule(this.layout, trainLength(train)) : undefined;
  }

  /** At a loop's facing points (`prev`): does road `other` run against more one-way signals to `target` than `slot`, the router's (`moreAgainst`)? */
  private otherAgainst(topo: Topology, prev: Step, slot: number, other: number, target: number, own: Train | undefined): boolean {
    const ways = waysFrom(this.layout, prev.pieceId, prev.entry);
    const into = (road: number) => ways.find((x) => topo.slotOf.get(next(this.layout, prev.pieceId, x.exit)?.pieceId ?? -1) === road);
    const a = into(slot);
    const b = into(other);
    return !!a && !!b && moreAgainst(this.layout, prev.pieceId, prev.entry, ways, target, b.option, a.option, this.stubsFor(own));
  }

  /**
   * The road of a loop a train on no line coming at it from outside through switch `sw` (one of its two) takes: the way
   * the points rest (−1: not known).
   */
  private restRoad(topo: Topology, loop: Loop, sw: number): number {
    const { layout } = this;
    const piece = layout.getPiece(sw);
    if (!piece) return -1;
    const def = getPieceDef(piece.type, piece.flipped);
    for (let c = 0; c < def.connectors.length; c++) {
      const n = next(layout, sw, c);
      const sl = n ? topo.slotOf.get(n.pieceId) : undefined;
      if (sl !== undefined && (sl === loop.roads[0] || sl === loop.roads[1])) continue;
      const ways = waysFrom(layout, sw, c);
      if (ways.length === 0) continue;
      const w = ways.length > 1 ? ways[(this.host.restsAt?.(sw) ?? layout.switchState(sw)) % ways.length] : ways[0];
      const m = next(layout, sw, w.exit);
      return (m && topo.slotOf.get(m.pieceId)) ?? -1;
    }
    return -1;
  }
}
