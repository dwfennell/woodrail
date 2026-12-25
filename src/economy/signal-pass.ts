/**
 * What sections say to the signals (routing redesign §4.4): whether a train they hold has leave to pass a signal
 * (`mayPass`), may be called on into a waiting point behind a line-mate (`callOnAt`), and the version both change with
 * (`passVersion`); and the waiting point where a line's train waits for one going its way, for the signal hint
 * (`followWait`). Split out of sections.ts (`Sections`), which keeps the public calls.
 */
import { connectorRef, indexOfRef, pieceOfRef, type Layout } from "../track";
import { ROAD_MARGIN, SIM_HZ, type Sim } from "../sim";
import { waysFrom } from "../routing/graph";
import { trainLength } from "../sim/train-cars";
import { branches, lengthOfPath, type SignalWay, type Slot } from "./waiting-points";
import type { SwapLines } from "./swap-lines";
import type { LineInfo, Move, SectionsHost, Step, TrainState, Way } from "./sections";

/** How long (s) a line's train waits for a line-mate going its way before a signal is suggested (signals spec §7). */
export const FOLLOW_HINT_S = 20;

/** What the signals' answers read of sections. */
export interface SignalPassHost {
  /** Are sections on (`Sections.enabled`)? */
  enabled(): boolean;
  /** Sections' trains by engine. */
  readonly states: ReadonlyMap<number, TrainState>;
  /** The lines looked at this tick (`Sections.line`'s). */
  readonly lineInfo: ReadonlyMap<number, LineInfo>;
  /** Trains held at a mark short of the buffer for a line-mate following them in (`Sections.convoyHold`), by engine. */
  readonly convoyMarks: ReadonlyMap<number, { mark: number; trainId: number }>;
  /** The swap planner's hold on a line. */
  readonly swap: SwapLines;
  /** A version of sections' moves (granted or dropped). */
  movesVer(): number;
  stateOfTrain(trainId: number): TrainState | undefined;
  line(lineId: number): LineInfo;
  guardedIn(sl: Slot): boolean;
  follows(info: LineInfo, engine: number, u: number, along?: ReadonlyMap<number, number>): boolean;
  permits(info: LineInfo, sl: Slot, engine: number, u: number): SignalWay | null;
  followsInto(info: LineInfo, slot: number, engine: number, u: number): boolean;
  wayOn(st: TrainState, info: LineInfo, start: { pieceId: number; entry: number }, firstPath?: number, short?: ReadonlySet<number> | null, depth?: number): Way | null;
}

export class SignalPass {
  constructor(
    private readonly layout: Layout,
    private readonly sim: Sim,
    private readonly host: SectionsHost,
    private readonly h: SignalPassHost,
  ) {}

  /**
   * Has train `trainId` leave from sections to go on past the signal at this joint end (`Signal.at`)? Its part of the
   * train's booking past it (routing redesign §4.4): the sim shows the signal red for it without it, whatever the way.
   * Yes for a train sections don't hold (none of theirs, or running free); for one of theirs, if its move runs past the
   * joint, or the joint is inside the slot it's in (a signal inside a loop road or a line end: it goes on to its end),
   * or it's in a slot with no end ahead. Not at a mark it's held at short of the buffer for a line-mate following it in
   * (`convoyHold`): standing so, at a signal on its way to the buffer, it waits there (fuzz seed 52 with signals).
   */
  mayPass(ref: number, trainId: number): boolean {
    if (!this.h.enabled() || this.layout.signalCount === 0) return true;
    const st = this.h.stateOfTrain(trainId);
    // (Moved by the swap planner: its planned way is its leave.)
    if (!st || this.h.swap.swapping(st.engine)) return true;
    const c = this.h.convoyMarks.get(st.engine);
    if (c && c.mark === ref && c.trainId === trainId) return false;
    const past = this.layout.joinedConnector(ref);
    if (past === -1) return true;
    const q = pieceOfRef(past);
    const m = st.move;
    if (m) {
      const entry = indexOfRef(past);
      if (m.steps.some((x) => x.pieceId === q && x.entry === entry)) return true;
      const dest = m.dest >= 0 ? st.topo.slots[m.dest] : undefined;
      if (dest?.pieces.has(q)) return true;
    }
    if (st.slot >= 0) {
      const sl = st.topo.slots[st.slot];
      if (sl && sl.pieces.has(q) && sl.pieces.has(pieceOfRef(ref))) return true;
      return !m && st.beyond === Infinity;
    }
    // (In a section: held there with no move, it stands short of the points ahead; with none and not held, it runs free.
    // With a move, only as far as it runs.)
    return !m && !st.wait;
  }

  /**
   * Sections as the sim's signal owner (`Sim.signalOwner`, routing redesign §4.4): no leave past a signal (`mayPass`),
   * red for that train; else no say, its way past decides. Call-ons (`callOnAt`) as the user said yes to (2026-11-14).
   */
  signalOwner(): NonNullable<Sim["signalOwner"]> {
    return {
      clearFor: (ref, id) => (this.mayPass(ref, id) ? null : false),
      callOn: (ref, id) => this.callOnAt(ref, id),
      version: () => this.passVersion(),
    };
  }

  /**
   * Goes up whenever `mayPass` could answer differently: a move granted or ended, a train into or out of a slot or a
   * wait, a convoy hold (the sim's aspects are worked out again only then). A signature, worked out once a tick.
   */
  passVersion(): number {
    if (this.passTick === this.sim.ticks) return this.passVer;
    this.passTick = this.sim.ticks;
    let h = this.h.movesVer() | 0;
    if (this.h.enabled() && this.layout.signalCount > 0) {
      for (const st of this.h.states.values()) {
        h = (Math.imul(h, 0x01000193) ^ (st.trainId * 4096 + (st.slot + 1) * 8 + (st.beyond === Infinity ? 4 : 0) + (st.wait ? 2 : 0) + (st.move ? 1 : 0))) | 0;
      }
      for (const [e, c] of this.h.convoyMarks) h = (Math.imul(h, 0x01000193) ^ (e * 31 + c.mark)) | 0;
      h = (Math.imul(h, 0x01000193) ^ (this.h.swap.swaps.size * 7 + this.h.swap.swapSearches.size)) | 0;
    }
    if (h !== this.passSig) {
      this.passSig = h;
      this.passVer++;
    }
    return this.passVer;
  }

  private passTick = -1;

  private passSig = 0;

  private passVer = 0;

  /**
   * Is train `trainId` called on past the signal at `ref` (a connector at its mark's way out)? Its move granted into a line
   * end behind a line-mate there that it follows in to turn behind (`followsInto`, the user's (a)), the signal on its way
   * in or in that line end: the signal holds it out of the block the one ahead stands in, and the one ahead would stand
   * for it for good (the user's yes to a call-on, 2026-11-14; the 11 signal fuzz seeds).
   */
  callOnAt(ref: number, trainId: number): boolean {
    if (!this.h.enabled() || this.layout.signalCount === 0) return false;
    // (Who's called on, worked out once a tick: the sim asks for each train at each red signal in sight.)
    if (this.callOnTick !== this.sim.ticks) {
      this.callOnTick = this.sim.ticks;
      this.callOns.clear();
      for (const st of this.h.states.values()) {
        const m = st.move;
        // (Or come into the line end already, its move done, a signal inside it on to the one ahead (fuzz seed 66 with
        // signals: the signal on the plain track between them in the line end held it there for good).)
        const inEnd = !m && st.slot >= 0 && st.topo.slots[st.slot]?.kind === "end";
        if ((!m || m.dest < 0) && !inEnd) continue;
        const dest = m ? m.dest : st.slot;
        const lineId = this.host.lineOf(st.engine);
        if (lineId < 0) continue;
        const info = this.h.line(lineId);
        const sl = info.topo.slots[dest];
        if (!sl) continue;
        // (The user's narrow permissive working: into a waiting point behind the one train standing at its far signal,
        // past the signal at its way in only (`permits`).)
        if (m && sl.kind === "signal" && this.h.guardedIn(sl)) {
          for (const u of info.users) {
            if (u === st.engine || !this.h.follows(info, st.engine, u)) continue;
            const w = this.h.permits(info, sl, st.engine, u);
            if (w) {
              this.callOns.set(st.trainId, { sl, m, refs: [w.back, this.layout.joinedConnector(w.back)] });
              break;
            }
          }
          continue;
        }
        if (sl.kind !== "end") continue;
        for (const u of info.users) {
          if (u === st.engine) continue;
          const b = this.sim.findCar(u)?.train;
          if (b && b.bogies.some((x) => sl.pieces.has(x.pieceId)) && this.h.followsInto(info, dest, st.engine, u)) {
            this.callOns.set(st.trainId, { sl, m });
            break;
          }
        }
      }
    }
    const c = this.callOns.get(trainId);
    if (!c) return false;
    if (c.refs) return c.refs.includes(ref);
    const p = pieceOfRef(ref);
    const q = pieceOfRef(this.layout.joinedConnector(ref));
    return c.sl.pieces.has(p) || c.sl.pieces.has(q) || !!c.m?.steps.some((x) => x.pieceId === p || x.pieceId === q);
  }

  private callOnTick = -1;

  private readonly callOns = new Map<number, { sl: Slot; m: Move | null; refs?: number[] }>();

  /**
   * Where a signal would let a line's trains follow each other (signals spec §7): a train of a line standing at its
   * slot's end for `FOLLOW_HINT_S` or more, waiting for a train of its line that's going the same way through the stretch
   * ahead, on a stretch long enough to split (plain track for the longest train, and room, either side of a joint). The
   * joint end nearest the middle of that run (facing the way they go), or −1. Looked at by the game now and then (once
   * a second, till told).
   */
  followSpot(): number {
    return this.followWait()?.at ?? -1;
  }

  /**
   * `followSpot` with who it's for: the joint end (`at`), the train waiting (`engine`) and the one it waits for
   * (`lead`), or null. The situation tip (src/game/situation-tips.ts) names the line and frames the waiting train.
   */
  followWait(): { at: number; engine: number; lead: number } | null {
    if (!this.h.enabled()) return null;
    for (const st of this.h.states.values()) {
      const w = st.wait;
      if (!w || (w.kind !== "section" && w.kind !== "slot") || st.slot < 0 || st.exitPiece < 0 || st.waitSince < 0) continue;
      const line = this.host.lineOf(st.engine);
      if (line < 0 || this.host.lineOf(w.engine) !== line) continue;
      const info = this.h.lineInfo.get(line);
      if (!info?.managed) continue;
      const way = this.h.wayOn(st, info, { pieceId: st.exitPiece, entry: st.exitEntry });
      if (!way) continue;
      // (The one it waits for: going through the stretch ahead its way, or the other way, as its move has it.)
      const lead = this.h.states.get(w.engine)?.move;
      let same = false;
      let against = false;
      if (lead)
        for (const x of lead.steps) {
          const y = way.steps.find((z) => z.pieceId === x.pieceId);
          if (!y) continue;
          if (y.entry === x.entry) same = true;
          else against = true;
        }
      // (Seen going ahead its way during this wait: noted, by when the wait began.)
      if (same && !against) this.sawLead.set(st.engine, st.waitSince);
      if (this.sawLead.get(st.engine) !== st.waitSince || this.sim.ticks - st.waitSince < FOLLOW_HINT_S * SIM_HZ) continue;
      // (Not one coming back toward it now: into its slot or its loop, or through the stretch the other way.)
      if (lead) {
        const here = st.topo.slots[st.slot];
        const dest = lead.dest >= 0 ? st.topo.slots[lead.dest] : undefined;
        if (against || lead.dest === st.slot || lead.through.includes(st.slot) || (dest && here.kind === "road" && dest.kind === "road" && dest.loop === here.loop)) continue;
      }
      let longest = 0;
      for (const u of info.users) {
        const t = this.sim.findCar(u)?.train;
        if (t) longest = Math.max(longest, trainLength(t));
      }
      const spot = this.splitAt(way.steps, longest + ROAD_MARGIN);
      if (spot !== -1) return { at: spot, engine: st.engine, lead: w.engine };
    }
    return null;
  }

  /** Trains seen waiting while the train they wait for went ahead their way (by engine: that wait's start, `waitSince`). */
  private readonly sawLead = new Map<number, number>();

  /** The joint end along these steps with plain track at least `need` either side, nearest the middle; −1: none. */
  private splitAt(steps: readonly Step[], need: number): number {
    const { layout } = this;
    const len: number[] = [];
    const plain: boolean[] = [];
    for (const x of steps) {
      plain.push(!branches(layout, x.pieceId));
      len.push(lengthOfPath(layout, x.pieceId, x.path));
    }
    const before: number[] = [];
    let run = 0;
    for (let k = 0; k < steps.length; k++) {
      run = plain[k] ? run + len[k] : 0;
      before.push(run);
    }
    const after: number[] = new Array(steps.length).fill(0);
    run = 0;
    for (let k = steps.length - 1; k >= 0; k--) {
      after[k] = run;
      run = plain[k] ? run + len[k] : 0;
    }
    let best = -1;
    let bestD = Infinity;
    for (let k = 0; k < steps.length - 1; k++) {
      if (!plain[k] || before[k] < need || after[k] < need) continue;
      const w = waysFrom(layout, steps[k].pieceId, steps[k].entry).find((x) => x.path === steps[k].path);
      if (!w) continue;
      const ref = connectorRef(steps[k].pieceId, w.exit);
      if (layout.signalAt(ref)) continue;
      const d = Math.abs(before[k] - after[k]);
      if (d < bestD) {
        bestD = d;
        best = ref;
      }
    }
    return best;
  }
}
