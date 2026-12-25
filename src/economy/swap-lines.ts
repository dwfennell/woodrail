/**
 * The swap planner's hold on a line (sections' side of `routing/swap-planner.ts`): a line whose trains have all stood
 * held for one another a while, with none but its own on its track, is searched once; if every train can keep coming to
 * its stops, the plan takes the line over and moves one train at a time (`swapReach`, `steerHint`'s planned way). Split
 * out of sections.ts (`Sections`), which keeps the public calls and hands them on.
 */
import { getPieceDef, type Layout } from "../track";
import { CAR_SPECS, SIM_HZ, STAND_SHORT, type Cursor, type Sim, type Train } from "../sim";
import { next, SEARCH, waysFrom } from "../routing/graph";
import type { AvoidTest } from "../routing/router";
import { elemsByLength, type OracleSearch } from "../routing/oracle";
import { planOf, runFromAt, stateOf, swapSearch, type PlannedMove, type PlanTrain, type SwapPlan } from "../routing/swap-planner";
import { engineOf, trainLength } from "../sim/train-cars";
import { lengthOfPath, type Topology } from "./waiting-points";
import type { BlockWait, LineInfo, SectionsHost, TrainState } from "./sections";

/** How long (ticks) all a line's trains stand held for one another before the swap planner looks (`swapReach`). */
const SWAP_AFTER = 3 * SIM_HZ;
/** After a search that found no plan, how long (ticks) before the next (the track unchanged). */
/** How long past `SWAP_AFTER` (ticks) Stalls hold off for a line the planner could take but hasn't started on (`swapHolds`). */
const SWAP_GRACE = SIM_HZ;
const SWAP_RETRY = 30 * SIM_HZ;
/** How long (ticks) a plan may hold a line with none of its trains coming to a stop before it's given up (`swapReach`). */
const SWAP_STUCK = 180 * SIM_HZ;
/** States the swap planner's search expands a tick (`swapReach`): under 2.5 ms here at worst, about 0.7 on average. */
const SWAP_SLICE = 20;
/** How often (ticks) a planned line looks for its next moves. */
const SWAP_LOOK = SIM_HZ / 4;
/** A planned move's way (`swapWay`): its pieces and their lengths from the train's front, its aim and follow test. */
interface SwapWay {
  pieces: number[];
  lengths: number[];
  aim: number;
  follow: AvoidTest;
}
/** `began`: the tick the move was given (a turn is done once the train has turned since). */
type SwapMove = PlannedMove & { engine: number; way: SwapWay | null; began: number; touches: Set<number> };
/** A line the swap planner has (`swapReach`). */
interface SwapState {
  plan: SwapPlan;
  engines: number[];
  revision: number;
  at: number;
  moves: SwapMove[];
  targets: number[];
  served: number[];
}

/** What the swap planner's hold reads of sections. */
export interface SwapHost {
  /** Are sections on (`Sections.enabled`)? */
  enabled(): boolean;
  /** Sections' trains by engine. */
  readonly states: ReadonlyMap<number, TrainState>;
  /** A line's trains, topology and room, this tick. */
  line(lineId: number): LineInfo;
  /** Each line's loops on its way, as the room rule last counted them (`Sections.loopCount`). */
  readonly loopCount: ReadonlyMap<number, { readonly pinnedLoop: boolean }>;
  /** A train's front cursor (its tail's, flipped, `back`). */
  front(train: Train, back: boolean): Cursor;
  dropMove(st: TrainState, arrived?: boolean): void;
  hold(st: TrainState, wait: BlockWait, policy?: string | null): void;
}

export class SwapLines {
  constructor(
    private readonly layout: Layout,
    private readonly sim: Sim,
    private readonly host: SectionsHost,
    private readonly h: SwapHost,
  ) {}

  /**
   * The swap planner (`swap-planner.ts`): a line whose trains have all stood held for one another `SWAP_AFTER`, with
   * none but its own on its track, is searched once (the dispatcher oracle from where they stand). If every one of its
   * trains can keep coming to its stops, the plan takes the line over: one train moves at a time, to where the plan
   * says it rests next, steered its way (`steerHint`), the others standing still; then the next. The cap for this train
   * (null: not a line the planner has; its rules as always). A plan goes when the track, the line's trains or their
   * places stop matching it (then the line's rules again, and a new plan only after `SWAP_RETRY`).
   */
  swapReach(st: TrainState, info: LineInfo, train: Train, front: Cursor): number | null {
    const lineId = this.host.lineOf(st.engine);
    if (lineId < 0) return null;
    let sw = this.swaps.get(lineId);
    if (sw && (sw.revision !== this.layout.revision || sw.engines.join(",") !== info.engines.join(",") || info.loose.length > 0 || this.sim.trainCount > info.userTrains.size)) {
      this.swaps.delete(lineId);
      sw = undefined;
    }
    if (!sw) {
      // (A search under way: a slice of it a tick (`SWAP_SLICE` states), off the frame; the line's rules meanwhile.)
      let search = this.swapSearches.get(lineId);
      if (search && (search.revision !== this.layout.revision || search.engines !== info.engines.join(",") || !this.stalledForSwap(info))) {
        this.swapSearches.delete(lineId);
        search = undefined;
      }
      if (!search) {
        if (!this.stalledForSwap(info)) return null;
        const tried = this.swapTried.get(lineId);
        // (Again only a while after a search that found no plan: one that ran out, a new one from where they stand.)
        // (After one that found no plan, not again while nothing's changed: the track, the line's trains, where they stand.
        // A line held for want of room stands so for good, and a search each `SWAP_RETRY` was a phone's 2 ms a tick for
        // 5-15 s of every 30.)
        const sig = this.swapSig(info);
        if (tried && tried.failed && tried.revision === this.layout.revision && (tried.sig === sig || this.sim.ticks - tried.at < SWAP_RETRY)) return null;
        this.swapTried.set(lineId, { revision: this.layout.revision, at: this.sim.ticks, failed: false, sig });
        const stops = this.host.stopPieces(lineId);
        const trains = info.engines.map((e) => {
          const t = this.sim.findCar(e)!.train;
          return { elems: elemsByLength(this.layout, t), stops: [...stops], length: trainLength(t) };
        });
        search = { s: swapSearch(this.layout, trains), revision: this.layout.revision, engines: info.engines.join(","), tick: -1, searched: false, done: false };
        this.swapSearches.set(lineId, search);
      }
      if (search.tick !== this.sim.ticks) {
        search.tick = this.sim.ticks;
        // (Searched: then the answer, a slice a tick too.)
        if (!search.searched) search.searched = search.s.step(SWAP_SLICE);
        else search.done = search.s.finishStep(SWAP_SLICE * 40);
      }
      if (!search.done) return null;
      this.swapSearches.delete(lineId);
      const plan = planOf(search.s, info.engines.length);
      if (!plan) {
        const tried = this.swapTried.get(lineId);
        if (tried) tried.failed = true;
        return null;
      }
      sw = { plan, engines: [...info.engines], revision: this.layout.revision, at: 0, moves: [], targets: info.engines.map((e) => this.host.target(e)), served: info.engines.map(() => this.sim.ticks) };
      this.swaps.set(lineId, sw);
    }
    // (A train come to its stop since: served now; the order goes by who's waited longest.)
    for (let k = 0; k < sw.engines.length; k++) {
      const tg = this.host.target(sw.engines[k]);
      if (tg !== sw.targets[k]) {
        sw.targets[k] = tg;
        sw.served[k] = this.sim.ticks;
      }
    }
    // (No train of it come to a stop for `SWAP_STUCK`: the plan isn't working (it can't be followed where it stands). Given
    // up as a search that found no plan: the line's own rules again, and its stall said. Else the line stood held for
    // good with nothing said: a plain line of two trains, taken, delivered nothing in ten minutes.)
    if (this.sim.ticks - Math.max(...sw.served) > SWAP_STUCK) {
      this.swaps.delete(lineId);
      const tried = this.swapTried.get(lineId);
      if (tried) {
        tried.failed = true;
        tried.at = this.sim.ticks;
        tried.sig = this.swapSig(info);
      }
      return null;
    }
    // (Those not moving at rest: where they'd all be once the moves under way are done, and the next moves for those
    // free to go. A look a quarter second at most.)
    if (sw.moves.length < sw.engines.length && this.sim.ticks - sw.at >= SWAP_LOOK) {
      sw.at = this.sim.ticks;
      const idle = sw.engines.filter((e) => !sw!.moves.some((m) => m.engine === e));
      if (idle.every((e) => (this.sim.findCar(e)?.train.speed ?? 0) < 1) && !this.startSwapMoves(sw) && sw.moves.length === 0) {
        this.swaps.delete(lineId);
        return null;
      }
    }
    if (sw.moves.length === 0) return train.speed >= 1 ? Infinity : 0;
    // (The plan has the line: no move of the line's own rules kept, so the router lets go points it held for one (a train
    // standing by the points held them against the one the plan sends over them).)
    this.h.dropMove(st);
    const mv = sw.moves.find((x) => x.engine === st.engine);
    // (Not one of the moves: it stands where it is, for those moving.)
    if (!mv) {
      const by = sw.moves[0].engine;
      if (!st.wait || !("engine" in st.wait) || st.wait.engine !== by) this.h.hold(st, { kind: "slot", engine: by }, "swap");
      return 0;
    }
    st.wait = null;
    st.waitSince = -1;
    const done = () => {
      sw!.moves.splice(sw!.moves.indexOf(mv), 1);
      return 0;
    };
    if (mv.turn) {
      // (Turning round at the end of the line ahead (or behind a train standing at it: `turnsNose`): done once its front is
      // where the plan has it, or it has turned since the move began, by the sim's own count.)
      const f = elemsByLength(this.layout, train);
      const tf = mv.to.e[mv.to.e.length - 1];
      const turned = !!train.lastTurn && train.lastTurn.tick >= mv.began;
      if ((f.length > 0 && f[f.length - 1].p === tf.p && f[f.length - 1].ex === tf.ex) || turned) return done();
      return Infinity;
    }
    // (Running to where it rests: its front at the plan's front piece's end, short by the plan's `fs`.)
    const lead = this.host.drive(train) < 0 ? train.cars[train.cars.length - 1] : train.cars[0];
    const way = mv.way!;
    const i = way.pieces.indexOf(front.pieceId);
    let d = lengthOfPath(this.layout, front.pieceId, front.pathIndex) - front.s;
    for (let j = i + 1; j < way.pieces.length && i >= 0; j++) d += way.lengths[j];
    // (Short of the piece's end as a held train stands (`STAND_SHORT`): its car's nose clear of the points beyond.)
    d -= mv.to.fs + CAR_SPECS[lead.kind].bogieInset + STAND_SHORT;
    if (i < 0) d = 0;
    if (train.speed < 1 && (d <= 3 || this.sim.heldBy(train.id) !== null)) return done();
    return d > 0 ? d + STAND_SHORT : 0;
  }

  /**
   * The plan's next moves from where the line's trains stand: the first (`runFromAt`), and with it those after it of other
   * trains on track none of them touches (where they stand, the way they run, where they rest), so they go together; the
   * order they'd go in then makes no odds. False: no state for where they stand, or no move.
   */
  private startSwapMoves(sw: SwapState): boolean {
    // (A train moving counts as where its move rests it.)
    const now = sw.engines.map((e) => sw.moves.find((m) => m.engine === e)?.to ?? this.planTrainOf(this.sim.findCar(e)!.train));
    const ahead = now.map((t) => {
      const f = t.e[t.e.length - 1];
      const n = f && f.ex >= 0 ? next(this.layout, f.p, f.ex) : null;
      const w = n ? waysFrom(this.layout, n.pieceId, n.entry, () => true)[0] : undefined;
      return n && w ? { p: n.pieceId, en: n.entry, ex: w.exit } : null;
    });
    let at = stateOf(sw.plan, now, ahead);
    if (at < 0) return false;
    const order = sw.engines.map((_, k) => k).sort((a, b) => sw.served[a] - sw.served[b] || a - b);
    const used = new Set<number>();
    for (const x of sw.moves) for (const p of x.touches) used.add(p);
    const before = sw.moves.length;
    for (let n = 0; n < sw.engines.length; n++) {
      const r = runFromAt(sw.plan, at, sw.targets, order);
      const m = r?.m;
      if (!r || !m || sw.moves.some((x) => x.k === m.k)) break;
      const mover = this.sim.findCar(sw.engines[m.k])!.train;
      const way = m.turn ? null : this.swapWay(mover, m);
      if (!m.turn && !way) break;
      const touches = new Set<number>([...mover.bogies.map((b) => b.pieceId), ...m.to.e.map((x) => x.p), ...(way?.pieces ?? [])]);
      if ((n > 0 || before > 0) && [...touches].some((p) => used.has(p))) break;
      for (const p of touches) used.add(p);
      sw.moves.push({ ...m, engine: sw.engines[m.k], way, began: this.sim.ticks, touches });
      // (On from the state that move leads to, for the next one.)
      if (r.s < 0) break;
      at = r.s;
    }
    return sw.moves.length > before || before > 0;
  }

  /** Have all a line's trains stood held for one another `SWAP_AFTER`, with none but its own on its track? */
  private stalledForSwap(info: LineInfo, after = SWAP_AFTER): boolean {
    if (!this.swapShape(info)) return false;
    const now = this.sim.ticks;
    for (const e of info.engines) {
      const st = this.h.states.get(e);
      const t = this.sim.findCar(e)?.train;
      if (!st || !t || !st.wait || st.waitSince < 0 || now - st.waitSince < after || t.speed >= 1) return false;
    }
    return true;
  }

  /**
   * Could the swap planner take this train's line, as it's laid (its trains all its own, a spare end to trade places
   * through, no signals)? Whether they're stalled aside (`stalledForSwap`). The dispatcher hands such a line over
   * (`HANDOFF`), and only such.
   */
  couldSwap(engine: number): boolean {
    const lineId = this.host.lineOf(engine);
    if (lineId < 0) return false;
    const info = this.h.line(lineId);
    return info.engines.includes(engine) && this.swapShape(info);
  }

  /** Did the swap planner search this train's line, as the track is laid now, and find no plan (`HANDOFF`)? */
  swapFailed(engine: number): boolean {
    const lineId = this.host.lineOf(engine);
    const tried = lineId < 0 ? undefined : this.swapTried.get(lineId);
    return !!tried && tried.failed && tried.revision === this.layout.revision;
  }

  /** `stalledForSwap`'s shape: its line's trains, its ends and signals; not yet whether they're stalled. */
  private swapShape(info: LineInfo): boolean {
    if (info.engines.length < 2 || info.loose.length > 0 || this.sim.trainCount > info.userTrains.size || info.users.length !== info.engines.length) return false;
    // (With a spare end to trade places through (no industry on it, none of the line's stops: the plan's `spareEnd`, the
    // user's A1); or a line with no passing loop its room rule holds a train of: the planner overrules that only where
    // its search finds every train delivering, taking turns at the ends (the user's yes, 2026-11-14; fuzz seed 19).
    // Found no such plan, the hold stands, its card saying lay a loop, and Stalls say so as before. Not with loops: a
    // search there is big (the cap, 20 000 states, and nothing found: sections-qa's put-downs on loop roads ran on for
    // minutes), and a loop is the card's fix.)
    // (Nor where a loop's pinned so it's no passing place: the plan throws points as it likes, pins or not (QA's j_pin2:
    // the planner took it, and the line delivered nothing).)
    const lineId0 = this.host.lineOf(info.engines[0]);
    // (And three line ends at least, as fuzz seed 19's: on a plain line's two the trains could only shuttle nose to
    // tail, and a loop is what it wants, as the card says.)
    let ends = 0;
    for (const sl of info.topo.slots) if (sl.kind === "end") ends++;
    const roomHeld = ends >= 3 && info.managed && info.loops === 0 && !(this.h.loopCount.get(lineId0)?.pinnedLoop ?? false) && info.engines.some((e) => !info.admitted.has(e));
    if (!roomHeld && !this.hasSpareEnd(lineId0, info.topo)) return false;
    // (Nor with signals laid: the plan doesn't heed them (a train held at a green one, the signal fuzz).)
    return this.layout.signalCount === 0;
  }

  /** Has the line a spare end: a line end with no industry on it (no depot piece) and none of its stops (the plan's `spareEnd`)? */
  hasSpareEnd(lineId: number, topo: Topology): boolean {
    const key = `${lineId}|${this.layout.revision}`;
    let m = this.spareCache.get(topo);
    const hit = m?.get(key);
    if (hit !== undefined) return hit;
    const stops = new Set(this.host.stopPieces(lineId));
    let any = false;
    for (const sl of topo.slots) {
      if (sl.kind !== "end") continue;
      let spare = true;
      for (const p of sl.pieces) if (stops.has(p) || this.layout.getPiece(p)?.type.startsWith("depot")) spare = false;
      if (spare) any = true;
    }
    if (!m) this.spareCache.set(topo, (m = new Map()));
    m.set(key, any);
    return any;
  }

  private readonly spareCache = new WeakMap<Topology, Map<string, boolean>>();

  /** A train as the plan has it: its pieces by its length, and how far short of its front piece's end it stands. */
  private planTrainOf(t: Train): PlanTrain {
    const e = elemsByLength(this.layout, t);
    const f = this.h.front(t, this.host.drive(t) < 0);
    const lead = this.host.drive(t) < 0 ? t.cars[t.cars.length - 1] : t.cars[0];
    const fs = Math.max(0, lengthOfPath(this.layout, f.pieceId, f.pathIndex) - f.s - CAR_SPECS[lead.kind].bogieInset);
    return { e, fs: Math.round(fs) };
  }

  /**
   * The way a train goes for a planned move: from its front to the plan's front piece, come onto by the plan's end (the
   * shortest such way through any points), as the router's follow test and aim; null if none within `SEARCH` pieces.
   */
  private swapWay(t: Train, m: PlannedMove): SwapWay | null {
    const { layout } = this;
    const f = this.h.front(t, this.host.drive(t) < 0);
    const piece = layout.getPiece(f.pieceId);
    if (!piece) return null;
    const path = getPieceDef(piece.type, piece.flipped).paths[f.pathIndex];
    const goal = m.to.e[m.to.e.length - 1];
    const pieces = [f.pieceId];
    const lengths = [lengthOfPath(layout, f.pieceId, f.pathIndex)];
    const paths = [f.pathIndex];
    if (f.pieceId === goal.p) return this.swapWayOf(pieces, paths, lengths, goal.p);
    // (Breadth first over (piece, end come in by): each kept with the one before it and the road taken there.)
    const from = new Map<number, { prev: number; p: number; via: number }>();
    const queue: { p: number; en: number; key: number }[] = [];
    const n0 = next(layout, f.pieceId, f.reversed ? path.from : (path.to ?? -1));
    if (!n0) return null;
    queue.push({ p: n0.pieceId, en: n0.entry, key: n0.pieceId * 8 + n0.entry });
    from.set(queue[0].key, { prev: -1, p: n0.pieceId, via: -1 });
    for (let qi = 0; qi < queue.length && qi < SEARCH * 4; qi++) {
      const q = queue[qi];
      for (const w of waysFrom(layout, q.p, q.en)) {
        if (q.p === goal.p && q.en === goal.en) {
          // (Arrived: back along the way, each piece with the road taken on it.)
          const back: { p: number; path: number }[] = [{ p: q.p, path: w.path }];
          let k = q.key;
          while (from.get(k)!.prev !== -1) {
            const r = from.get(k)!;
            const prev = from.get(r.prev)!;
            back.push({ p: prev.p, path: r.via });
            k = r.prev;
          }
          back.reverse();
          for (const b of back) {
            pieces.push(b.p);
            paths.push(b.path);
            lengths.push(lengthOfPath(layout, b.p, b.path));
          }
          return this.swapWayOf(pieces, paths, lengths, goal.p);
        }
        if (w.exit < 0) continue;
        const n = next(layout, q.p, w.exit);
        if (!n) continue;
        const key = n.pieceId * 8 + n.entry;
        if (from.has(key)) continue;
        from.set(key, { prev: q.key, p: n.pieceId, via: w.path });
        queue.push({ p: n.pieceId, en: n.entry, key });
      }
    }
    return null;
  }

  private swapWayOf(pieces: number[], paths: number[], lengths: number[], aim: number): SwapWay {
    const on = new Set(pieces.map((p, i) => p * 8 + paths[i]));
    return { pieces, lengths, aim, follow: (p, path) => on.has(p * 8 + path) };
  }

  /** The swap planner's move for this engine, if it's the one moving. */
  swapMoveOf(engine: number): SwapMove | null {
    if (this.swaps.size === 0) return null;
    const lineId = this.host.lineOf(engine);
    return lineId < 0 ? null : (this.liveSwap(lineId)?.moves.find((m) => m.engine === engine) ?? null);
  }

  /**
   * The swap planner's plan for a line, if it still holds: every train it was made for still on the line. `swapReach`
   * gives a plan up as the line's trains change, but only while it manages the line; one of two trains taken off (the
   * goals play-through's harness picked the people train up), the line was no longer managed and the plan stayed,
   * steering the other to the stop it was moving to then (`steerHint`) for good: it ran round at full speed for 137
   * minutes and never came to its next stop (2026-11-16).
   */
  private liveSwap(lineId: number): SwapState | undefined {
    const sw = this.swaps.get(lineId);
    if (!sw || sw.engines.every((e) => this.host.lineOf(e) === lineId && this.sim.findCar(e))) return sw;
    this.swaps.delete(lineId);
    return undefined;
  }

  /**
   * Is the swap planner looking for a way through for this engine's line, or taking it through one? Then its trains
   * aren't stuck (`Stalls`): they wait their turn in the plan.
   */
  swapping(engine: number): boolean {
    if (this.swaps.size === 0 && this.swapSearches.size === 0) return false;
    const lineId = this.host.lineOf(engine);
    return lineId >= 0 && (!!this.liveSwap(lineId) || this.swapSearches.has(lineId));
  }

  /**
   * Is the swap planner taking this train's line through, looking for a way, or about to (every train of a line it can
   * take standing in a wait, and it hasn't tried since the track changed, or not lately): a stall isn't said for it
   * then (stalls.ts; the user's (a), 2026-11-14). Tried and no plan found, it's said as before.
   */
  swapHolds(engine: number): boolean {
    if (!this.h.enabled()) return false;
    if (this.swapping(engine)) return true;
    const lineId = this.host.lineOf(engine);
    if (lineId < 0) return false;
    const info = this.h.line(lineId);
    if (!info.engines.includes(engine) || !this.stalledForSwap(info, 0)) return false;
    // (Only till the planner should have started (`SWAP_AFTER` from when the last of them began waiting, and a little):
    // not started by then (a train turning, say, never asks it), the stall is said as before. Else held off for good,
    // a stall a test waited for was never said.)
    let since = -Infinity;
    for (const e of info.engines) since = Math.max(since, this.h.states.get(e)?.waitSince ?? -Infinity);
    if (this.sim.ticks - since > SWAP_AFTER + SWAP_GRACE) return false;
    const tried = this.swapTried.get(lineId);
    return !(tried && tried.failed && tried.revision === this.layout.revision && (tried.sig === this.swapSig(info) || this.sim.ticks - tried.at < SWAP_RETRY));
  }

  /** May this train turn round nose to nose with one standing at the end of the line: the swap planner's turn. */
  turnsNose(train: Train): boolean {
    if (this.swaps.size === 0) return false;
    const e = engineOf(train);
    return this.swapMoveOf(e)?.turn ?? false;
  }

  readonly swaps = new Map<number, SwapState>();

  private readonly swapTried = new Map<number, { revision: number; at: number; failed: boolean; sig: string }>();

  /** Where a line's trains stand, for the planner's tries (`swapTried`): each engine and its front piece and path. */
  private swapSig(info: LineInfo): string {
    let sig = "";
    for (const e of info.engines) {
      const t = this.sim.findCar(e)?.train;
      const b = t?.bogies[0];
      sig += `${e}:${b ? b.pieceId * 8 + b.pathIndex : -1};`;
    }
    return sig;
  }

  readonly swapSearches = new Map<number, { s: OracleSearch; revision: number; engines: string; tick: number; searched: boolean; done: boolean }>();
}
