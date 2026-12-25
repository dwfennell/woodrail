/**
 * Which way trains run over each joint: the joint ends trains have crossed (a connector ref, crossed from its piece: as
 * a signal mark's `at`, the end a signal guarding trains that way stands on). A one-way signal put on a joint faces
 * the way its trains run there, first time (the user: "signals are super finnicky to place, especially one-way
 * signals"). Seen as trains move from piece to piece: each frame the sim ran, each train's front and back axle looked
 * at, a set changed only when one went onto another piece. No allocation once the trains are known.
 */
import type { Sim } from "../sim";
import { connectorRef, getPieceDef, pieceOfRef, type Layout } from "../track";

/** At most this many joint ends kept (a big map has a few thousand): past it, the oldest go first. */
const MAX_ENDS = 8192;

export class TrafficLog {
  /** Joint ends crossed, oldest first (a Map keeps insertion order: re-crossed ones are moved to the end). */
  private readonly crossed = new Map<number, number>();
  /** Each train's axle's last piece (a train's id × 2, +1 for its back axle). */
  private readonly lastPiece = new Map<number, number>();
  private seq = 0;

  /** Trains looked at after the sim ran: a piece changed, the joint end it was crossed by noted. */
  observe(sim: Sim, layout: Layout): void {
    for (const t of sim.trains()) {
      if (t.derailed || t.bogies.length === 0) continue;
      this.axle(layout, t.id * 2, t.bogies[0].pieceId);
      this.axle(layout, t.id * 2 + 1, t.bogies[t.bogies.length - 1].pieceId);
    }
  }

  private axle(layout: Layout, key: number, pieceId: number): void {
    const was = this.lastPiece.get(key);
    if (was === pieceId) return;
    this.lastPiece.set(key, pieceId);
    if (was === undefined) return;
    const p = layout.getPiece(was);
    if (!p) return;
    const n = getPieceDef(p.type, p.flipped).connectors.length;
    for (let c = 0; c < n; c++) {
      const ref = connectorRef(was, c);
      const o = layout.joinedConnector(ref);
      if (o === -1 || pieceOfRef(o) !== pieceId) continue;
      this.note(ref);
      return;
    }
  }

  /** Joint end `at` crossed (also for a test). */
  note(at: number): void {
    this.crossed.delete(at);
    this.crossed.set(at, ++this.seq);
    if (this.crossed.size > MAX_ENDS) this.crossed.delete(this.crossed.keys().next().value as number);
  }

  /**
   * Which end of a joint trains run across: `at` or `other` (its joined end) if trains have crossed it only that way,
   * else (both ways, or none yet) −1.
   */
  wayAt(at: number, other: number): number {
    const a = this.crossed.has(at);
    const b = this.crossed.has(other);
    return a === b ? -1 : a ? at : other;
  }
}
