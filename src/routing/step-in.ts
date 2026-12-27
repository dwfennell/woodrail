/**
 * The dispatcher stepping in only where a train is stuck (docs/superpowers/specs/2026-12-24-dispatcher-step-in.md): which
 * networks are its. Each starts on sections, as with the dispatcher off; once a train on it is said stuck (`Stalls`, the
 * card's own rule) the whole network is the dispatcher's, till its track or its signals' places change.
 */
import { getPieceDef, indexOfRef, pieceOfRef, type Layout } from "../track";
import { SIM_HZ, type Sim } from "../sim";
import { next } from "./graph";

/** Networks given back, sections run the new track at least this long (ticks) before one is taken again: the time a wait holds before it's said stuck. */
const TRY_AGAIN = 5 * SIM_HZ;

export class StepIn {
  /** The networks taken: lowest piece → what its track was then (`keyOf`). */
  private readonly taken = new Map<number, string>();
  /** Piece → its network's lowest piece, as worked out at `rev`. */
  private readonly nets = new Map<number, number>();
  private rev = -1;
  private seenRev = -1;
  private seenSignals = -1;
  private givenAt = -Infinity;
  /** Networks taken so far, for reports. */
  steps = 0;

  constructor(
    private readonly layout: Layout,
    private readonly sim: Sim,
  ) {}

  /** Has it any network? */
  get any(): boolean {
    return this.taken.size > 0;
  }

  /** Is this engine's train on a network left to sections? */
  leaves(engine: number): boolean {
    const t = this.sim.findCar(engine)?.train;
    return !t || !this.taken.has(this.netOf(t.bogies[0].pieceId));
  }

  /** Take the network of each of these stuck trains (by a car of theirs). True if any is new. */
  take(stuck: Iterable<number>): boolean {
    let any = false;
    if (this.sim.ticks - this.givenAt < TRY_AGAIN) return false;
    for (const e of stuck) {
      const t = this.sim.findCar(e)?.train;
      if (!t) continue;
      const net = this.netOf(t.bogies[0].pieceId);
      if (this.taken.has(net)) continue;
      this.taken.set(net, this.keyOf(net));
      this.steps++;
      any = true;
    }
    return any;
  }

  /** Give back the networks whose track or signals have changed. True if any was. */
  giveBack(): boolean {
    const { layout } = this;
    if (this.taken.size === 0 || (layout.revision === this.seenRev && layout.signalsVersion === this.seenSignals)) return false;
    this.seenRev = layout.revision;
    this.seenSignals = layout.signalsVersion;
    let any = false;
    for (const [net, key] of this.taken)
      if (!layout.getPiece(net) || this.netOf(net) !== net || this.keyOf(net) !== key) {
        this.taken.delete(net);
        any = true;
      }
    if (any) this.givenAt = this.sim.ticks;
    return any;
  }

  private netOf(p: number): number {
    const { layout, nets } = this;
    if (layout.revision !== this.rev) {
      nets.clear();
      this.rev = layout.revision;
    }
    const hit = nets.get(p);
    if (hit !== undefined) return hit;
    const seen = this.walk(p);
    let low = p;
    for (const q of seen) if (q < low) low = q;
    for (const q of seen) nets.set(q, low);
    return low;
  }

  private walk(p: number): Set<number> {
    const { layout } = this;
    const seen = new Set<number>([p]);
    // (Grows as it's read.)
    for (const q of seen) {
      const piece = layout.getPiece(q);
      if (!piece) continue;
      const n = getPieceDef(piece.type, piece.flipped).connectors.length;
      for (let c = 0; c < n; c++) {
        const nx = next(layout, q, c);
        if (nx) seen.add(nx.pieceId);
      }
    }
    return seen;
  }

  /** A network's track: its pieces, what each joins, and where its signals stand (not how they're set). */
  private keyOf(net: number): string {
    const { layout } = this;
    const seen = this.walk(net);
    const out: string[] = [];
    for (const q of [...seen].sort((a, b) => a - b)) {
      const piece = layout.getPiece(q);
      if (!piece) continue;
      const n = getPieceDef(piece.type, piece.flipped).connectors.length;
      const to: number[] = [];
      for (let c = 0; c < n; c++) to.push(next(layout, q, c)?.pieceId ?? -1);
      out.push(`${q}${piece.type}${piece.flipped ? "f" : ""}:${to.join(".")}`);
    }
    if (layout.signalCount > 0) for (const s of layout.signals()) if (seen.has(pieceOfRef(s.at))) out.push(`s${pieceOfRef(s.at)}.${indexOfRef(s.at)}`);
    return out.join();
  }
}
