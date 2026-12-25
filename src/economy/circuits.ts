/**
 * Circuits: where a routed train goes round (`circling`, `circuitOf`), whether every train working a line's track goes
 * round one way, none against another (`oneWayRound`: they may follow, and the room rule isn't applied), rule 3's cover
 * of one-way track (routing redesign §4.6: `coverOfNet`, `oneWayAlong`, `oneWaySlot`), and the laps a line's trains
 * keep to (`lapFor`). Split out of sections.ts (`Sections`), which keeps `lapRule` as a delegate.
 */
import { getPieceDef, pointsWayFrom, type Layout } from "../track";
import { type Cursor, type Sim, type Train } from "../sim";
import { next, SEARCH, waysFrom } from "../routing/graph";
import { planWay, type Lap } from "../routing/plan";
import { deadEndsOf } from "../routing/dead-ends";
import type { Topology } from "./waiting-points";
import type { LineInfo, SectionsHost, TrainState, Way } from "./sections";
import { SECTIONS_MEMO, sameNumbers, sameRefs, sameSet } from "./sections-memo";

/** `Sections.circling`'s walk: whether it circles, and the piece ends (piece × 8 + end) it comes in by and goes out by. */
interface Circuit {
  yes: boolean;
  ins: ReadonlySet<number>;
  outs: ReadonlySet<number>;
}
const NOT_CIRCLING: Circuit = { yes: false, ins: new Set(), outs: new Set() };
/** A train with its lever off: it covers nothing (`Sections.coverOf`). */
const EMPTY_COVER: Circuit = { yes: true, ins: new Set(), outs: new Set() };

/** Rule 3's cover of these walks (`Sections.coverOfNet`): piece → a bit for each end trains come onto it by. */
function coverMap(cs: readonly Circuit[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const c of cs) for (const x of c.ins) out.set(x >> 3, (out.get(x >> 3) ?? 0) | (1 << (x & 7)));
  return out;
}

/**
 * Rule 3 declared from routes and the points (routing redesign §4.6): trains follow on one-way track. Off unless RULE3=1:
 * on the jams (24 maps × 3 seeds, dispatcher off) it cost 106 stops (rowan-2 −75, user-2026-11-21 −20, dandelion −18;
 * jams 367 → 376), against 7835 without it; the coordinator's call (report 2026-12-10, step 6).
 */
export const RULE3 = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}).RULE3 === "1";

/** `Sections.oneWayPair`, worked out: does neither circuit come in by an end the other goes out by (bar dead ends)? */
function oneWayPairOf(a: Circuit, b: Circuit, ends: ReturnType<typeof deadEndsOf>): boolean {
  // (Not in a dead end, nor at its mouth: one train at a time goes in and out there (`circuitFrom`).)
  const single = (x: number) => ends.regionOf.has(x >> 3) || ends.intoAt.has(x);
  for (const x of a.ins) if (b.outs.has(x) && !single(x)) return false;
  for (const x of b.ins) if (a.outs.has(x) && !single(x)) return false;
  return true;
}
const NO_AIMS: readonly number[] = [];

/** What the circuits read of sections. */
export interface CircuitsHost {
  /** Are sections on (`Sections.enabled`)? */
  enabled(): boolean;
  /** A train's front cursor (its tail's, flipped, `back`). */
  front(train: Train, back: boolean): Cursor;
  /** The lines sharing track, by line (`Sections.network`). */
  network(): ReadonlyMap<number, { topo: Topology; lines: readonly number[] }>;
  /** The pieces of a line's way (`Sections.wayOf`). */
  wayOf(lineId: number): ReadonlySet<number>;
}

export class Circuits {
  constructor(
    private readonly layout: Layout,
    private readonly sim: Sim,
    private readonly host: SectionsHost,
    private readonly h: CircuitsHost,
  ) {}

  /** Is rule 3 on anywhere on `info`'s network (every train working it has a cover: `coverOfNet`)? */
  rule3On(info: LineInfo): boolean {
    return RULE3 && info.users.length > 1 && this.coverOfNet(info) !== null;
  }

  /**
   * Is every piece of a way (`along`: piece → the end it comes onto it by) entered only by that end, by every train
   * working the network (`coverOfNet`)? Then it's one-way there (§3.3 rule 3, declared from routes and the points as
   * they lie, never learned: §6 F9).
   */
  oneWayAlong(info: LineInfo, along: ReadonlyMap<number, number>): boolean {
    if (along.size === 0) return false;
    const cover = this.coverOfNet(info);
    if (!cover) return false;
    for (const [p, e] of along) if (cover.get(p) !== 1 << e) return false;
    return true;
  }

  /** Is loop road or waiting point `slot` one-way for every train working the network (`oneWayAlong`, whichever way)? */
  oneWaySlot(info: LineInfo, slot: number): boolean {
    const cover = this.coverOfNet(info);
    if (!cover) return false;
    for (const p of info.topo.slots[slot].pieces) {
      const m = cover.get(p) ?? 0;
      if (m === 0 || (m & (m - 1)) !== 0) return false;
    }
    return true;
  }

  /**
   * Rule 3's cover of a network (§4.6): per piece, the ends (a bit each) the trains working it come onto it by, each
   * running its route round and round (a routed train by its plan at points leg by leg round its stops, turning only at
   * line ends; a hand-run one as the points lie: `circuitFrom`'s walk, `cover`). Null where one of them has none (a walk
   * that comes to no end: rule 3 is off there). Kept by the trains' covers (each kept by its front, the track, the
   * points, the signals and its aims), so a route edit, a lever or a points tap changes it the same tick.
   */
  private coverOfNet(info: LineInfo): ReadonlyMap<number, number> | null {
    const cs: Circuit[] = [];
    for (const u of info.users) {
      const c = this.coverOf(u);
      if (!c) continue;
      if (!c.yes) return null;
      cs.push(c);
    }
    const hit = this.netCoverMemo.get(info);
    if (SECTIONS_MEMO.on && hit && sameRefs(hit.cs, cs)) {
      if (SECTIONS_MEMO.verify) {
        SECTIONS_MEMO.hits.cover++;
        const fresh = coverMap(cs);
        if (fresh.size !== hit.cover.size || [...fresh].some(([p, m]) => hit.cover.get(p) !== m)) throw new Error("sections memo: a network's cover differs");
      }
      return hit.cover;
    }
    const cover = coverMap(cs);
    this.netCoverMemo.set(info, { cs, cover });
    return cover;
  }

  private readonly netCoverMemo = new WeakMap<LineInfo, { cs: readonly Circuit[]; cover: ReadonlyMap<number, number> }>();

  /**
   * Do the trains `engines` run only one-way track, one-way for all of `users` (rule 3's cover: `coverOfNet`)? Never
   * for a train with no cover, or none at all (a lever off: it may run anywhere once set going).
   */
  lineOneWay(engines: readonly number[], users: readonly number[]): boolean {
    const cs: Circuit[] = [];
    for (const u of users) {
      const c = this.coverOf(u);
      if (!c) continue;
      if (!c.yes || (c === EMPTY_COVER && engines.includes(u))) return false;
      cs.push(c);
    }
    const cover = coverMap(cs);
    for (const e of engines) {
      const c = this.coverOf(e);
      if (!c) continue;
      for (const x of c.ins) {
        const m = cover.get(x >> 3) ?? 0;
        if ((m & (m - 1)) !== 0) return false;
      }
    }
    return true;
  }

  /** Train `u`'s cover (`circuitFrom`'s walk, `cover`): null if no train; a lever off covers nothing. */
  private coverOf(u: number): Circuit | null {
    const t = this.sim.findCar(u)?.train;
    if (!t) return null;
    const net = this.host.drive(t);
    if (net === 0) return EMPTY_COVER;
    const f = this.h.front(t, net < 0);
    const aims = this.host.lineOf(u) >= 0 ? (this.host.lap?.(u) ?? [this.host.target(u)]) : NO_AIMS;
    if (this.host.lineOf(u) >= 0 && aims.length === 0) return NOT_CIRCLING;
    const lap = this.lapFor(u);
    const { layout } = this;
    const lapId = lap?.id ?? "";
    const hit = this.coverMemo.get(u);
    if (
      SECTIONS_MEMO.on &&
      hit &&
      hit.piece === f.pieceId &&
      hit.path === f.pathIndex &&
      hit.reversed === f.reversed &&
      hit.revision === layout.revision &&
      hit.switches === layout.switchesVersion &&
      hit.signals === layout.signalsVersion &&
      hit.lap === lapId &&
      sameNumbers(hit.aims, aims)
    ) {
      if (SECTIONS_MEMO.verify) {
        SECTIONS_MEMO.hits.cover++;
        const fresh = this.circuitFrom(f, aims, lap, true);
        if (fresh.yes !== hit.c.yes || !sameSet(fresh.ins, hit.c.ins)) throw new Error(`sections memo: cover of ${u} differs`);
      }
      return hit.c;
    }
    const c = this.circuitFrom(f, aims, lap, true);
    this.coverMemo.set(u, { piece: f.pieceId, path: f.pathIndex, reversed: f.reversed, revision: layout.revision, switches: layout.switchesVersion, signals: layout.signalsVersion, lap: lapId, aims: [...aims], c });
    return c;
  }

  private readonly coverMemo = new Map<number, { piece: number; path: number; reversed: boolean; revision: number; switches: number; signals: number; lap: string; aims: readonly number[]; c: Circuit }>();

  /**
   * Does train `u` go on round a circuit from where it is, never coming to the end of the track (so never turning back
   * into a train behind it)? Its way as the points lie (a train on no line), or as its route's plan takes it at points
   * leg by leg round its stops (a line's: `SectionsHost.lap`), followed till it comes back onto a piece the way it was
   * before with the same aim (a circuit: true) or to an end (false). Cached by its front, the layout, the points and its
   * aims.
   */
  circling(u: number): boolean {
    return this.circuitOf(u)?.yes ?? false;
  }

  /** `circling`'s walk for train `u`: whether it circles, and the ends of pieces it comes in by and goes out by (null: no train). */
  circuitOf(u: number): Circuit | null {
    const t = this.sim.findCar(u)?.train;
    if (!t) return null;
    const net = this.host.drive(t);
    if (net === 0) return NOT_CIRCLING;
    const f = this.h.front(t, net < 0);
    const aims = this.host.lineOf(u) >= 0 ? (this.host.lap?.(u) ?? [this.host.target(u)]) : NO_AIMS;
    if (this.host.lineOf(u) >= 0 && aims.length === 0) return NOT_CIRCLING;
    const lap = this.lapFor(u);
    const { layout } = this;
    const lapId = lap?.id ?? "";
    const hit = this.circlingOf.get(u);
    if (
      hit &&
      hit.piece === f.pieceId &&
      hit.path === f.pathIndex &&
      hit.reversed === f.reversed &&
      hit.revision === layout.revision &&
      hit.switches === layout.switchesVersion &&
      hit.signals === layout.signalsVersion &&
      hit.lap === lapId &&
      sameNumbers(hit.aims, aims)
    ) {
      if (SECTIONS_MEMO.verify) {
        SECTIONS_MEMO.hits.circuit++;
        const fresh = this.circuitFrom(f, aims, lap);
        if (fresh.yes !== hit.c.yes || !sameSet(fresh.ins, hit.c.ins) || !sameSet(fresh.outs, hit.c.outs)) throw new Error(`sections memo: circuit of ${u} differs`);
      }
      return hit.c;
    }
    const c = this.circuitFrom(f, aims, lap);
    this.circlingOf.set(u, { piece: f.pieceId, path: f.pathIndex, reversed: f.reversed, revision: layout.revision, switches: layout.switchesVersion, signals: layout.signalsVersion, lap: lapId, aims: [...aims], c });
    return c;
  }

  /** Each train's circuit, kept by its front, the track, the points, the signals, its aims and its lap. */
  private readonly circlingOf = new Map<number, { piece: number; path: number; reversed: boolean; revision: number; switches: number; signals: number; lap: string; aims: readonly number[]; c: Circuit }>();

  private circuitFrom(f: Cursor, aims: readonly number[], lap?: Lap, cover = false): Circuit {
    const { layout } = this;
    const piece = layout.getPiece(f.pieceId);
    if (!piece) return NOT_CIRCLING;
    const path = getPieceDef(piece.type, piece.flipped).paths[f.pathIndex];
    let at = f.pieceId;
    let exit = f.reversed ? path.from : (path.to ?? -1);
    const entry0 = f.reversed ? (path.to ?? 7) : path.from;
    const ins = new Set<number>([at * 8 + entry0]);
    const outs = new Set<number>([at * 8 + exit]);
    const n0 = Math.max(1, aims.length);
    let j = 0;
    const seen = new Set<number>([(at * 8 + entry0) * n0 + j]);
    // (A train on a line turns back at the end of a dead end and comes out again (the user's rule: only at line ends).
    // Going round, in and out of a branch off it, it still circles: the dead end is single-line, one train in it at a
    // time (`inDeadEnd`), so it's left out of who goes which way (`oneWayRound`).)
    const ends = aims.length > 0 || cover ? deadEndsOf(layout) : null;
    let turned = false;
    let turnedIn = -1;
    // (Aims come to, for a cover: `cover`.)
    let reached = 0;
    // (Round a lap: the walk's steps, in and out, two numbers a step, and where each key's step is.)
    const seq: number[] = [];
    const seqAt = new Map<number, number>();
    for (let k = 0; k < SEARCH * n0 * (cover ? 2 : 1); k++) {
      let n = next(layout, at, exit);
      if ((!n || waysFrom(layout, n.pieceId, n.entry).every((x) => x.exit < 0)) && ends?.regionOf.has(at)) {
        // (At the end of the line: back out the way it came in.)
        n = { pieceId: at, entry: exit };
        turned = true;
        // (Turning back in two dead ends: a line it shuttles along, not a ring it goes round. Its cover goes on.)
        const r = ends!.regionOf.get(at)!;
        if (turnedIn !== -1 && turnedIn !== r && !cover) return NOT_CIRCLING;
        turnedIn = r;
      }
      if (!n) return NOT_CIRCLING;
      // (Come to its aim: on toward the one after.)
      for (let s = 0; s < aims.length && aims[j] === n.pieceId; s++) {
        j = (j + 1) % aims.length;
        reached++;
      }
      const ways = waysFrom(layout, n.pieceId, n.entry);
      if (ways.length === 0) return NOT_CIRCLING;
      const key = (n.pieceId * 8 + n.entry) * n0 + j;
      if (seen.has(key)) {
        // (A cover must come to every aim in turn: one it never comes to going on, it turns for at a stop on through
        // track (`RouteAdvance.turnAtLineEnds`), which this walk doesn't follow. No cover then: rule 3 off there.)
        if (cover && aims.length > 0 && reached < aims.length) return NOT_CIRCLING;
        // (Turned back somewhere: it circles only if, off the dead ends, it never runs a piece both ways (a ring with a
        // branch it goes up and back, not a line it shuttles along, through its loops either way).)
        // (Round its line's lap: what it runs once it's going round (from where it first came back to), not on its way
        // to it: a train put down the other way round turns in a dead end off the ring first, held for those coming at it
        // till then (`headOnAlong`).)
        let cIns = ins;
        let cOuts = outs;
        const at0 = lap ? seqAt.get(key) : undefined;
        if (at0 !== undefined) {
          cIns = new Set<number>();
          cOuts = new Set<number>();
          for (let i = at0; i < seq.length; i += 2) {
            cIns.add(seq[i]);
            cOuts.add(seq[i + 1]);
          }
        }
        // (Its cover: everything it runs from where it is, round and round, the way there too.)
        if (cover) return { yes: true, ins, outs };
        if (turned && ends) for (const x of cIns) if (cOuts.has(x) && !ends.regionOf.has(x >> 3) && !ends.intoAt.has(x)) return NOT_CIRCLING;
        return { yes: true, ins: cIns, outs: cOuts };
      }
      seen.add(key);
      const target = aims.length > 0 ? aims[j] : -1;
      let w = ways[0];
      if (ways.length > 1) {
        const best = target < 0 ? -1 : planWay(layout, n.pieceId, n.entry, ways, target, undefined, undefined, undefined, lap);
        // (Its aim no way on from here: it turns somewhere short of it (a stop that ends its line on through track),
        // which this walk doesn't follow. No cover.)
        if (cover && target >= 0 && best === -1) return NOT_CIRCLING;
        w = best === -1 ? (ways[pointsWayFrom(layout, n.pieceId, n.entry, ways.length)] ?? ways[0]) : ways[best];
      }
      if (w.exit < 0) return NOT_CIRCLING;
      if (lap) {
        seqAt.set(key, seq.length);
        seq.push(n.pieceId * 8 + n.entry, n.pieceId * 8 + w.exit);
      }
      ins.add(n.pieceId * 8 + n.entry);
      outs.add(n.pieceId * 8 + w.exit);
      at = n.pieceId;
      exit = w.exit;
    }
    return NOT_CIRCLING;
  }

  /**
   * Do all these trains (a line's network's users) go round circuits that never run a piece the other way round from one
   * another (one coming in by an end another goes out by: they could meet head on)? Then they only ever follow one
   * another, and a line of them needs no passing loop per train (the room rule's loops + 1 isn't applied: `line`).
   */
  oneWayRound(users: readonly number[], lineId = -1): boolean {
    const cs: Circuit[] = [];
    for (const u of users) {
      const c = this.circuitOf(u);
      if (!c) continue;
      if (!c.yes) return false;
      cs.push(c);
    }
    const ends = deadEndsOf(this.layout);
    // (Kept by the circuits themselves (`circuitOf` keeps each by its train's front, the track, the points and its aims)
    // and the dead ends: the same ones, the same answer.)
    if (!SECTIONS_MEMO.on || lineId < 0) return this.oneWayOf(cs, ends);
    const hit = this.oneWayMemo.get(lineId);
    if (hit && hit.ends === ends && sameRefs(hit.cs, cs)) {
      if (SECTIONS_MEMO.verify) {
        SECTIONS_MEMO.hits.oneWay++;
        if (this.oneWayOf(cs, ends) !== hit.yes) throw new Error(`sections memo: oneWayRound of line ${lineId} differs`);
      }
      return hit.yes;
    }
    const yes = this.oneWayOf(cs, ends);
    this.oneWayMemo.set(lineId, { cs, ends, yes });
    return yes;
  }

  private readonly oneWayMemo = new Map<number, { cs: readonly Circuit[]; ends: object; yes: boolean }>();

  /** `oneWayRound` of these circuits. */
  private oneWayOf(cs: readonly Circuit[], ends: ReturnType<typeof deadEndsOf>): boolean {
    for (let a = 0; a < cs.length; a++) for (let b = a + 1; b < cs.length; b++) if (!this.oneWayPair(cs[a], cs[b], ends)) return false;
    return true;
  }

  /**
   * Do circuits `a` and `b` never run a piece the other way round from one another (`oneWayOf`, for one pair)? Kept by
   * the two circuits (`circuitOf` keeps each by its train's front, the track, the points and its aims: most ticks the
   * same objects) and the dead ends: one train's circuit changed, only its pairs are looked at again, not every pair.
   */
  private oneWayPair(a: Circuit, b: Circuit, ends: ReturnType<typeof deadEndsOf>): boolean {
    if (!SECTIONS_MEMO.on) return oneWayPairOf(a, b, ends);
    let byB = this.pairMemo.get(a);
    if (!byB || byB.ends !== ends) this.pairMemo.set(a, (byB = { ends, yes: new WeakMap() }));
    const hit = byB.yes.get(b);
    if (hit !== undefined) {
      if (SECTIONS_MEMO.verify) {
        SECTIONS_MEMO.hits.pair++;
        if (oneWayPairOf(a, b, ends) !== hit) throw new Error("sections memo: a pair of circuits' one-way answer differs");
      }
      return hit;
    }
    const yes = oneWayPairOf(a, b, ends);
    byB.yes.set(b, yes);
    return yes;
  }

  private readonly pairMemo = new WeakMap<Circuit, { ends: object; yes: WeakMap<Circuit, boolean> }>();

  /**
   * The lap of `engine`'s line (the user's lap rule, 2026-11-13): where two or more of its trains go round a ring of its
   * way with no passing loop on it (dead ends off it allowed), the way round its first train (by engine) goes, as it
   * was first found. Plans for its trains keep to it (`Lap`): one put down the other way round turns in a dead end off
   * the ring and comes out going round with the others, so they follow one another, never meeting head on (branch 2×
   * opposed). Undefined where there's none.
   */
  /**
   * A line-mate going round its line's lap the other way (`againstLap`) while this one, going round with it, asks to go
   * into a dead end off the ring: that one (−1: none). It goes first: it turns there to go round with the rest; this one
   * turned there first comes out facing it, with nowhere to turn (branch 2× opposed: both stood for good).
   */
  lapYield(st: TrainState, info: LineInfo, way: Way): number {
    const lap = this.lapFor(st.engine);
    if (!lap || way.dest < 0 || info.topo.slots[way.dest]?.kind !== "end" || this.againstLap(st.engine, lap)) return -1;
    for (const u of info.users) if (u !== st.engine && !info.loose.includes(u) && this.againstLap(u, lap)) return u;
    return -1;
  }

  /** Is train `u` going round the ring of `lap` the other way (its front on the ring, heading against it)? */
  againstLap(u: number, lap: Lap): boolean {
    const t = this.sim.findCar(u)?.train;
    if (!t) return false;
    const net = this.host.drive(t);
    if (net === 0) return false;
    const f = this.h.front(t, net < 0);
    const piece = this.layout.getPiece(f.pieceId);
    if (!piece) return false;
    const path = getPieceDef(piece.type, piece.flipped).paths[f.pathIndex];
    return lap.against(f.pieceId, f.reversed ? path.from : (path.to ?? -1));
  }

  /** `lapFor`, for the router (its walk's plans keep to the same lap). */
  lapRule(engine: number): Lap | undefined {
    return this.h.enabled() ? this.lapFor(engine) : undefined;
  }

  lapFor(engine: number): Lap | undefined {
    const lineId = this.host.lineOf(engine);
    if (lineId < 0) return undefined;
    // (Lines sharing its track (`network`) go round one lap: the user's (a) is about trains on one track, not line labels.)
    const lines = this.h.network().get(lineId)?.lines ?? [lineId];
    let first = lines[0];
    for (let i = 1; i < lines.length; i++) if (lines[i] < first) first = lines[i];
    const hit = this.laps.get(first);
    // (Its lines compared as numbers, not a string joined at every ask.)
    const same = !!hit && hit.revision === this.layout.revision && sameNumbers(hit.lines, lines);
    if (same && (hit.lap || this.sim.ticks === hit.at)) return hit.lap ?? undefined;
    const engines: number[] = [];
    for (const l of lines) engines.push(...this.host.live(l));
    // (None found: looked for again each tick, as its trains move onto the ring. Kept by what `findLap` walks from: the
    // lines' ways, the dead ends, the points and decks, and each train's front and the way it's driven.)
    const from = SECTIONS_MEMO.on && engines.length >= 2 ? this.lapFrom(lines, engines) : null;
    if (from && same && !hit.lap && hit.from && sameRefs(hit.from.refs, from.refs) && sameNumbers(hit.from.nums, from.nums)) {
      if (SECTIONS_MEMO.verify) {
        SECTIONS_MEMO.hits.lap++;
        if (this.findLap(lines, engines) !== null) throw new Error(`sections memo: lap of lines ${lines} differs`);
      }
      hit.at = this.sim.ticks;
      return undefined;
    }
    const lap = engines.length < 2 ? null : this.findLap(lines, engines);
    this.laps.set(first, { revision: this.layout.revision, lines: [...lines], at: this.sim.ticks, lap, from });
    return lap ?? undefined;
  }

  private readonly laps = new Map<number, { revision: number; lines: readonly number[]; at: number; lap: Lap | null; from: { refs: readonly object[]; nums: readonly number[] } | null }>();

  /** What `findLap(lines, engines)` is worked out from, besides the track's revision (see `lapFor`). */
  private lapFrom(lines: readonly number[], engines: readonly number[]): { refs: readonly object[]; nums: readonly number[] } {
    const refs: object[] = [deadEndsOf(this.layout)];
    for (const l of lines) refs.push(this.h.wayOf(l));
    const nums: number[] = [this.layout.switchesVersion, this.layout.decksVersion];
    for (const e of [...engines].sort((a, b) => a - b)) {
      const t = this.sim.findCar(e)?.train;
      if (!t) {
        nums.push(e, -1);
        continue;
      }
      const back = this.host.drive(t) < 0;
      const b = back ? t.bogies[t.bogies.length - 1] : t.bogies[0];
      nums.push(e, back ? 1 : 0, b.pieceId, b.pathIndex, b.reversed ? 1 : 0);
    }
    return { refs, nums };
  }

  /** `lapFor`'s walk: round the ring from the first of `engines` on it going, the way it goes. */
  private findLap(lines: readonly number[], engines: readonly number[]): Lap | null {
    const { layout } = this;
    const way = new Set<number>();
    for (const l of lines) for (const p of this.h.wayOf(l)) way.add(p);
    const ends = deadEndsOf(layout);
    const ring = (p: number) => way.has(p) && !ends.regionOf.has(p);
    for (const e of [...engines].sort((a, b) => a - b)) {
      const t = this.sim.findCar(e)?.train;
      if (!t) continue;
      // (Standing (put down, not yet going): its engine's end first, the way it'll go.)
      const f = this.h.front(t, this.host.drive(t) < 0);
      if (!ring(f.pieceId)) continue;
      const piece = layout.getPiece(f.pieceId);
      if (!piece) continue;
      const path = getPieceDef(piece.type, piece.flipped).paths[f.pathIndex];
      const exit0 = f.reversed ? path.from : (path.to ?? -1);
      if (exit0 < 0) continue;
      const outs = new Map<number, number>([[f.pieceId, exit0]]);
      let at = f.pieceId;
      let exit = exit0;
      let closed = false;
      for (let k = 0; k < SEARCH; k++) {
        const n = next(layout, at, exit);
        if (!n) break;
        if (n.pieceId === f.pieceId) {
          closed = n.entry !== exit0;
          break;
        }
        // (On round the ring: of the ways on, those onto ring pieces. Two: a passing loop on it, no lap.)
        const ws = waysFrom(layout, n.pieceId, n.entry).filter((w) => {
          const m = next(layout, n.pieceId, w.exit);
          return !!m && ring(m.pieceId);
        });
        if (ws.length !== 1 || outs.has(n.pieceId)) break;
        outs.set(n.pieceId, ws[0].exit);
        at = n.pieceId;
        exit = ws[0].exit;
      }
      if (!closed) continue;
      return {
        id: `lap:${lines.join(",")}:${layout.revision}:${f.pieceId}:${exit0}`,
        against: (p, x) => {
          const o = outs.get(p);
          if (o === undefined || o === x) return false;
          const m = next(layout, p, x);
          return !!m && ring(m.pieceId);
        },
      };
    }
    return null;
  }
}
