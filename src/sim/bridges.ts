/**
 * Lift bridges (`PieceDef.drawbridge`): a span raised for a boat, up a while and down by itself, and the trains held at
 * its end meanwhile. Split out of `Sim` (sim.ts), which keeps the public calls and hands them on.
 */
import { connectorRef, getPieceDef, pathExitConnector, pieceOfRef, type Layout, type PieceDef } from "../track";
import { brakeTo, stopDistance } from "./brakes";
import { CAR_SPECS } from "./cars";
import { SIM_DT, SIM_HZ } from "./clock";
import { ADV_OPEN_END, advanceCursor, type Cursor } from "./cursor";
import type { Decks } from "./decks";
import { LIFT_FACE_GAP, LIFT_LOOK, lookAdv } from "./look";
import type { Train } from "./sim";
import { driveOf } from "./train-cars";

/** A lift bridge rises (or comes down) over this many seconds, and stays up this long. */
export const BRIDGE_RISE_S = 2;
export const BRIDGE_UP_S = 5;

/** What the bridges need of the sim. */
export interface BridgeHost {
  readonly layout: Layout;
  readonly byId: ReadonlyMap<number, Train>;
  readonly ticks: number;
  pieceOccupied(pieceId: number): boolean;
  approaching(pieceId: number): boolean;
}

export class Bridges {
  constructor(
    private readonly sim: BridgeHost,
    /** (Their moves redraw as the decks' rides do: `Decks.version`.) */
    private readonly decks: Decks,
  ) {}

  /**
   * Lift bridges up (or on their way up or down), by piece id: the tick each began to rise. It rises over
   * `BRIDGE_RISE_S`, stays up `BRIDGE_UP_S`, comes down over `BRIDGE_RISE_S`, and joins nothing meanwhile
   * (`Layout.deckTurning`): trains coming to it halt at its end, as at a closed lift. Not saved: a loaded bridge is down.
   */
  readonly raised = new Map<number, number>();

  /** A lift bridge's def, or undefined. */
  private bridgeDef(pieceId: number): PieceDef | undefined {
    const p = this.sim.layout.getPiece(pieceId);
    const def = p && getPieceDef(p.type, p.flipped);
    return def?.drawbridge ? def : undefined;
  }

  /**
   * Raise a lift bridge for a boat (the water's hook, or a tap): up, a while, and down by itself. Refused (false) with
   * a train on it or coming in within its braking distance, or while it's already up: the boat waits and asks again.
   */
  raise(pieceId: number): boolean {
    if (!this.bridgeDef(pieceId) || this.raised.has(pieceId) || this.sim.pieceOccupied(pieceId) || this.sim.approaching(pieceId)) return false;
    this.raised.set(pieceId, this.sim.ticks);
    this.sim.layout.setDeckTurning(pieceId, true);
    this.decks.version++;
    return true;
  }

  /** Is this lift bridge up (or moving): a boat may pass under it while `open`. */
  isRaised(pieceId: number): boolean {
    return this.raised.has(pieceId);
  }

  /** Is this lift bridge all the way up now (a boat under it passes)? */
  open(pieceId: number): boolean {
    const at = this.raised.get(pieceId);
    if (at === undefined) return false;
    const t = (this.sim.ticks - at) / SIM_HZ;
    return t >= BRIDGE_RISE_S && t <= BRIDGE_RISE_S + BRIDGE_UP_S;
  }

  /** How high a raised bridge's span stands: 0 down, 1 up, eased between. */
  position(pieceId: number): number {
    const at = this.raised.get(pieceId);
    if (at === undefined) return 0;
    const t = (this.sim.ticks - at) / SIM_HZ;
    const u = t < BRIDGE_RISE_S ? t / BRIDGE_RISE_S : t <= BRIDGE_RISE_S + BRIDGE_UP_S ? 1 : Math.max(0, 1 - (t - BRIDGE_RISE_S - BRIDGE_UP_S) / BRIDGE_RISE_S);
    return u * u * (3 - 2 * u);
  }

  /** Each raised bridge, once a tick: its span moving (redrawn) or held up, and down again in the end. */
  update(): void {
    for (const [id, at] of this.raised) {
      const t = (this.sim.ticks - at) / SIM_HZ;
      if (!this.bridgeDef(id) || t >= 2 * BRIDGE_RISE_S + BRIDGE_UP_S) {
        this.raised.delete(id);
        this.sim.layout.setDeckTurning(id, false);
        this.decks.version++;
      } else if (t < BRIDGE_RISE_S || t > BRIDGE_RISE_S + BRIDGE_UP_S) this.decks.version++;
    }
  }

  /**
   * How fast a train may go for a raised lift bridge ahead: to halt with its front face at the joint, as at a closed
   * lift. Infinity otherwise (and at once with none up).
   */
  cap(train: Train): number {
    if (this.raised.size === 0) return Infinity;
    const layout = this.sim.layout;
    const lead = train.bogies[0];
    const inset = CAR_SPECS[train.cars[0].kind].bogieInset;
    const v = train.speed;
    const c: Cursor = { ...lead };
    advanceCursor(layout, c, stopDistance(v) + 2 * v * SIM_DT + LIFT_LOOK + inset, null, lookAdv);
    if (lookAdv.status !== ADV_OPEN_END) return Infinity;
    const p = layout.getPiece(c.pieceId)!;
    const exit = pathExitConnector(getPieceDef(p.type, p.flipped), c.pathIndex, c.reversed);
    const joined = exit < 0 ? -1 : layout.joinedConnector(connectorRef(c.pieceId, exit));
    if (joined === -1 || !this.raised.has(pieceOfRef(joined))) return Infinity;
    return brakeTo(lookAdv.moved - inset - LIFT_FACE_GAP);
  }

  /** A train held at a raised lift bridge, for its engine's card. */
  wait(trainId: number): boolean {
    const t = this.sim.byId.get(trainId);
    return !!t && !t.derailed && t.speed < 1 && driveOf(t) !== 0 && this.cap(t) === 0;
  }
}
