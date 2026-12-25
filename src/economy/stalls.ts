import { SIM_HZ, type Sim, type Train } from "../sim";
import { CHECK_TICKS, type Sections } from "./sections";
import { driveOf, engineOf } from "../sim/train-cars";
import { getPieceDef } from "../track";
import { next, waysFrom } from "../routing/graph";
import type { TrainIntent } from "../routing/intent";

/**
 * Stalls: trains stuck for good, said on their cards (routing spec §16 Q3). Nothing turns a train back short of the end
 * of the track, so a wait that can't end lasts till the player changes something, and the player must see why:
 *
 * - **A ring:** trains each waiting on the next, round to the first (two nose to nose on single track is the smallest).
 *   Its trains, and those waiting on one of them, are stuck "in the way" of each other: one must be moved or put away
 *   (unless they're two lines' trains with no passing loop where they meet: then laying one is the fix).
 * - **Too many trains:** a chain of waits ending at a train its line has no room for (sections' room rule holds it), the
 *   line over room: "too many" for the line.
 * - **Parked:** a chain of waits ending at a train standing with its lever off (the player's own): only moving it helps.
 *
 * A wait is who a standing train with its lever on waits for, one answer read from the hold table (`TrainIntent.waitsOn`,
 * routing/holds.ts `waitOn`): sections' wait (a train of its line, or one in its way), the dispatcher's or the router's
 * (points held for another train), or the sim's (`Sim.heldBy`: short of a crossing or switch another is on, close
 * behind it, nose to nose or against its side), or a lineless train's short of one ahead (the table's `clear` row).
 * - **No way:** a train standing with no track that leads on to its next stop, and a chain of waits ending at one.
 *
 * A chain that ends anywhere else (a train under way, one at a stop, a signal held by hand) isn't a stall: it ends on
 * its own, or is the player's. Unless it doesn't: a train that has stood waiting `STARVED_S`, on a train under way, is
 * stuck "in the way" of that one (kept waiting by trains that come and go). One through a red signal goes on to the train in its block (`heldBy` "signal").
 *
 * No giving way here (routing redesign §3.10, §3.11, step 9). A hand-run train takes a free road where one is as it
 * comes to the points (`Router.freeRoad`, and sections' booking of its way), not once a ring of waits has held: the
 * user's 2026-11-05 map (a hand-run train back from the forest yard at points lying for the branch the routed train
 * waited on, the mill spur on their other road free) runs so. Till step 9 a ring that had held 2 s was broken here, a
 * hand-run train in it taking another road (`giveWay`, `Router.giveWayRoad`).
 *
 * Nothing turns a train round to give way (the user, firm, 2026-11-07: "trains should not turn around except at the end
 * of lines"): not a hand-run one, not a routed one. A train reverses only where its line ends (a buffer, track that
 * just stops, a terminus stop, a line's planned reverse). A ring of waits is said stuck, each card naming the train in
 * its way and the fix (a passing loop, or moving one). A ring through signals is said stuck (adding a signal is the
 * fix), as is a parked train's (the player's).
 *
 * Cost: nothing per frame. Every `CHECK_TICKS`, with two or more trains, each standing train's chain is followed (each
 * waits on at most one, so O(trains)). A stall must hold `STUCK_S` before it's said, so ordinary meets never are.
 */

/** A wait that can't end must hold this long (s) before its trains are said to be stuck. */
export const STUCK_S = 5;
/**
 * A train standing waiting this long (s), though the train it waits for is under way, is said to be stuck too: kept
 * waiting by trains that come and go (one going round non-stop, taking what it waits for each time it comes by).
 */
export const STARVED_S = 120;
/** How long (s) after the dispatcher steps in a standing train may have no wait yet and its stand still count as one. */
const HANDED_S = 3;

/** Why a train is stuck. */
export type Stuck =
  /**
   * In a ring of waits: `by` (an engine, or the first car of a train with none) is the train in its way. `loop`: it's
   * another line's (or a train on no line), and no passing loop is on its line's ways: laying one lets them pass
   * (single-line working across lines, sections.ts). Else (a loop there, or two trains of one line nose to nose)
   * moving one is what helps.
   */
  | { kind: "in-way"; by: number; loop: boolean }
  /** Its line has more trains than room, and the one held for it is in the way (`lineId`: that line). */
  | { kind: "too-many"; lineId: number }
  /**
   * No track it can take leads to where it's bound for from where it stands (the dispatcher on, `TrainIntent.noWay`: off,
   * it runs on as the points lie). Those waiting on it are "in-way" of it: moving it, or joining the track, helps.
   */
  | { kind: "no-way" }
  /** A train standing with its lever off (`by`) is in the way, of it or of the train it waits for. */
  | { kind: "parked"; by: number }
  /**
   * In a ring of waits through signals (signals spec §6): each stands at a red signal with a train in the block (or on
   * the way) beyond. Too many trains for the signals placed: adding a signal, or putting a train away, helps. `headOn`:
   * two of its trains face each other (one waits on a train whose front comes toward it), where no signal helps: moving
   * one does, or (`loop`: another line's train, or one on no line) a passing loop there.
   */
  | { kind: "signals"; by: number; headOn?: { loop: boolean; pair?: readonly [number, number] } };

/** What stalls read of the economy (or the harness). */
export interface StallsHost {
  /** The line an engine runs (−1: none). */
  lineOf(engine: number): number;
  /** A train's intent (routing/intent.ts): who runs it and who it waits on (`Traffic.intentOf`, its `waitsOn`). */
  intentOf(engine: number): TrainIntent;
}

/** A train's name in waits: its engine, or its first car if it has none (as sections name trains). */
const nameOf = engineOf;
const drive = driveOf;

export class Stalls {
  /** Stuck trains (by engine) and why, as of the last check. */
  private stuck = new Map<number, Stuck>();
  /** Trains in a wait that can't end, by engine: since when (tick) it has held, and why. */
  private readonly since = new Map<number, { tick: number; why: Stuck }>();
  /** Standing trains with a wait, by train id: since when (tick) they have stood waiting, whoever on. */
  private readonly waiting = new Map<number, number>();
  /** Stalls begun (each a set of trains newly stuck at one check), for tests and the play-through. */
  begun = 0;
  /** Told when trains come to be stuck (once a stall): their engines, and why the first is. */
  onStuck: ((engines: readonly number[], why: Stuck) => void) | null = null;

  constructor(
    private readonly sim: Sim,
    private readonly sections: Sections,
    private readonly host: StallsHost,
  ) {
    // (A turn round starts its stand afresh, as with a new id.)
    sim.onTurnedRound?.((id) => this.waiting.delete(id));
  }

  /**
   * The two trains in this chain of waits that face each other, and whether it's by their waits (`mutual`): first two
   * that wait on each other (nose to nose, whichever way the points between them lie); else, in a ring of three or more,
   * the first waiting on one that comes toward it (`faces`: the first of it met ahead, along the points as set, is its
   * front). The rest of the chain wait behind them. Null: none face each other.
   */
  private headOn(chain: readonly number[], on: ReadonlyMap<number, number>): { pair: readonly [Train, Train]; mutual: boolean } | null {
    for (const id of chain) {
      const by = on.get(id);
      if (by === undefined || on.get(by) !== id) continue;
      const a = this.sim.getTrain(id);
      const b = this.sim.getTrain(by);
      if (a && b) return { pair: [a, b], mutual: true };
    }
    for (const id of chain) {
      const by = on.get(id);
      const a = by === undefined ? undefined : this.sim.getTrain(id);
      const b = by === undefined ? undefined : this.sim.getTrain(by);
      if (a && b && this.faces(a, b)) return { pair: [a, b], mutual: false };
    }
    return null;
  }

  /** Where a train's front is and the end of its piece it drives out by. */
  private frontOf(t: Train): { p: number; exit: number } | null {
    const d = driveOf(t);
    if (d === 0) return null;
    const lead = d > 0 ? t.bogies[0] : t.bogies[t.bogies.length - 1];
    const piece = this.sim.layout.getPiece(lead.pieceId);
    if (!piece) return null;
    const path = getPieceDef(piece.type, piece.flipped).paths[lead.pathIndex];
    const rev = d > 0 ? lead.reversed : !lead.reversed;
    return { p: lead.pieceId, exit: rev ? path.from : (path.to ?? -1) };
  }

  /** Along the way `a` drives (points as set), is the first piece of `b` met `b`'s front, driving out toward `a`? */
  private faces(a: Train, b: Train): boolean {
    const fa = this.frontOf(a);
    const fb = this.frontOf(b);
    if (!fa || !fb) return false;
    const mine = new Set(a.bogies.map((x) => x.pieceId));
    const theirs = new Set(b.bogies.map((x) => x.pieceId));
    let at = fa;
    for (let i = 0; i < 64; i++) {
      const n = next(this.sim.layout, at.p, at.exit);
      if (!n || mine.has(n.pieceId)) return false;
      if (theirs.has(n.pieceId)) return n.pieceId === fb.p && fb.exit === n.entry;
      const way = waysFrom(this.sim.layout, n.pieceId, n.entry, () => true)[0];
      if (!way || way.exit < 0) return false;
      at = { p: n.pieceId, exit: way.exit };
    }
    return false;
  }

  /** Why this engine's train is stuck (null: it isn't). */
  stuckOf(engine: number): Stuck | null {
    if (this.stuck.size === 0) return null;
    const why = this.stuck.get(engine) ?? null;
    // (The train in its way taken off the track since the last look (lifted into the hand, say): not stuck behind it.)
    return why && "by" in why && !this.sim.findCar(why.by) ? null : why;
  }

  /**
   * Trains taken off the track (put away, say) dropped at once, not at the next look: theirs, and any naming them as in
   * the way (that wait is over; the train asks again). As `Sections.prune`, called by `Economy.prune`.
   */
  prune(): void {
    const gone = (e: number, why: Stuck) => !this.sim.findCar(e) || ("by" in why && !this.sim.findCar(why.by));
    if (this.stuck.size > 0) {
      let changed = false;
      const stuck = new Map(this.stuck);
      for (const [e, why] of stuck)
        if (gone(e, why)) {
          stuck.delete(e);
          changed = true;
        }
      if (changed) this.stuck = stuck;
    }
    for (const [e, s] of this.since) if (gone(e, s.why)) this.since.delete(e);
  }

  /** The dispatcher has stepped in (`Traffic.useStepIn`): who waits on whom is worked out afresh. */
  handed(): void {
    this.handedAt = this.sim.ticks;
  }
  private handedAt = -Infinity;

  /** The stuck trains' engines. */
  engines(): IterableIterator<number> {
    return this.stuck.keys();
  }

  /** How many trains are stuck now. */
  get count(): number {
    return this.stuck.size;
  }

  /** Called every sim tick (after the sim's, the routes' and the router's): looks every `CHECK_TICKS`. */
  tick(): void {
    const { sim } = this;
    if (sim.ticks % CHECK_TICKS !== 0) return;
    if (sim.trainCount < 2) {
      if (this.stuck.size > 0) this.stuck = new Map();
      this.since.clear();
      return;
    }
    // (Each standing train with its lever on: who it waits for, if anyone.)
    const on = new Map<number, number>();
    const standing = new Set<number>();
    for (const t of sim.trains()) {
      const id = t.id;
      // (Waiting at the end of the line to turn round counts only when another train leaves it no room: `heldHow` "turn".)
      if (t.derailed || t.speed >= 1 || (t.turnback >= 0 && sim.heldHow(id) !== "turn") || drive(t) === 0) continue;
      // (On a line the swap planner is taking through, looking for a way through or about to: waiting its turn, not
      // stuck (`swapHolds`).)
      if (this.sections.swapHolds(engineOf(t))) continue;
      standing.add(id);
      const by = this.waitOf(t);
      if (by !== null && by !== id) on.set(id, by);
    }
    const now = sim.ticks;
    // (Handed to the dispatcher just now, a train still standing is about to be told who it waits on: its stand goes on.
    // Begun afresh, one stuck for `STARVED_S` went two more minutes without saying so: own-07.)
    const kept = now - this.handedAt < HANDED_S * SIM_HZ;
    for (const id of this.waiting.keys()) if (!on.has(id) && !(kept && standing.has(id))) this.waiting.delete(id);
    for (const id of on.keys()) if (!this.waiting.has(id)) this.waiting.set(id, now);
    const found = new Map<number, Stuck>();
    // (No way on from where it stands: it waits on nobody, and stands for good (own-12: put down past its stop, facing away).)
    const noWay = new Set<number>();
    for (const id of standing) {
      const engine = on.has(id) ? -1 : this.lineEngine(sim.getTrain(id)!);
      if (engine < 0 || !this.host.intentOf(engine).noWay) continue;
      noWay.add(id);
      found.set(engine, { kind: "no-way" });
    }
    for (const start of on.keys()) {
      const chain: number[] = [];
      let x = start;
      let parked: Train | null = null;
      let why: "ring" | "parked" | "no-way" | number | null = null;
      for (;;) {
        chain.push(x);
        const y = on.get(x);
        if (y === undefined) {
          // (The end of the chain: stuck only at a train its line holds for want of room, standing.)
          const t = sim.getTrain(x);
          const e = t ? this.lineEngine(t) : -1;
          if (x !== start && t && t.speed < 1 && e >= 0 && this.sections.heldForRoom(e)) why = this.host.lineOf(e);
          else if (noWay.has(x)) why = "no-way";
          break;
        }
        if (chain.includes(y)) {
          why = "ring";
          break;
        }
        if (!standing.has(y)) {
          // (Standing with its lever off: parked, by the player. Only moving it helps.)
          const p = sim.getTrain(y);
          if (p && !p.derailed && p.speed < 1 && drive(p) === 0) {
            parked = p;
            why = "parked";
          }
          break;
        }
        x = y;
      }
      if (why === null) {
        // (Kept waiting `STARVED_S` on a train under way: stuck in its way all the same.)
        const by = sim.getTrain(on.get(start)!);
        const t = sim.getTrain(start)!;
        const engine = this.lineEngine(t);
        if (by && engine >= 0 && now - (this.waiting.get(start) ?? now) >= STARVED_S * 120) found.set(engine, { kind: "in-way", by: nameOf(by), loop: this.loopFixes(engine, by) });
        continue;
      }
      // (A ring with a red signal in it: too many trains for the signals. (A signal inside a passing loop's road no
      // longer holds a train with its tail over the points: one too close to the points to wait at is passed, §R 4.4.))
      // (The dispatcher on, its trains: a red signal at its hold's end is its hold, the signal's all the same to the
      // player; and a ring with a train its line has no room for (the room rule, sections' verdict, though the
      // dispatcher holds none for it) is too many trains.)
      const dispatched = why === "ring" && this.host.intentOf(this.lineEngine(sim.getTrain(start)!)).controller === "dispatcher";
      if (dispatched) {
        const crowded = chain.map((id) => this.lineEngine(sim.getTrain(id)!)).find((e) => e >= 0 && this.sections.heldForRoom(e));
        if (crowded !== undefined) why = this.host.lineOf(crowded);
      }
      const signals = why === "ring" && chain.some((id) => sim.heldHow(id) === "signal" || (dispatched && sim.atRedSignal(id)));
      // (Two of its trains facing each other: no signal lets them pass; moving one is the fix, or a passing loop there.)
      const headOn = signals ? this.headOn(chain, on) : null;
      for (const id of chain) {
        const t = sim.getTrain(id)!;
        // (The held train itself is waiting by rule: its card already says the line is full.)
        if (!on.has(id)) continue;
        const by = sim.getTrain(on.get(id)!);
        const engine = this.lineEngine(t);
        if (engine < 0 || !by) continue;
        // (Facing the train it waits on: the head-on, named. Waiting behind it, going its way: the two that face each
        // other ahead are named instead (it was told the one ahead "faces it": the complex-jams map, 2026-11-18).)
        const [ha, hb] = headOn?.pair ?? [];
        const own = headOn && (headOn.mutual ? t === ha || t === hb : this.faces(t, by));
        const facing = headOn && (own ? { loop: this.loopFixes(engine, by) } : { loop: this.loopFixes(this.lineEngine(ha!), hb!), pair: [nameOf(ha!), nameOf(hb!)] as const });
        found.set(engine, signals ? { kind: "signals", by: nameOf(by), ...(facing ? { headOn: facing } : {}) } : why === "ring" ? { kind: "in-way", by: nameOf(by), loop: this.loopFixes(engine, by) } : why === "no-way" ? { kind: "in-way", by: nameOf(by), loop: false } : why === "parked" ? { kind: "parked", by: nameOf(parked!) } : { kind: "too-many", lineId: why });
      }
    }
    // (Said once it has held `STUCK_S`.)
    for (const e of this.since.keys()) if (!found.has(e)) this.since.delete(e);
    const stuck = new Map<number, Stuck>();
    const fresh: number[] = [];
    for (const [e, why] of found) {
      const s = this.since.get(e);
      // (A dispatched train's stand goes on through a change of kind: held by the dispatcher, then by the red signal its
      // grant meets, and back, every few seconds, it was never said stuck at all (dandelion, 1644 s).)
      if (!s || (s.why.kind !== why.kind && this.host.intentOf(e).controller !== "dispatcher")) this.since.set(e, { tick: now, why });
      else s.why = why;
      if (now - this.since.get(e)!.tick < STUCK_S * 120) continue;
      stuck.set(e, why);
      if (!this.stuck.has(e)) fresh.push(e);
    }
    this.stuck = stuck;
    if (fresh.length > 0) {
      this.begun++;
      this.onStuck?.(fresh, stuck.get(fresh[0])!);
    }
  }

  /** The train (its id) a standing train waits for: the hold table's one answer (`TrainIntent.waitsOn`, step 8). */
  private waitOf(t: Train): number | null {
    return this.host.intentOf(engineOf(t)).waitsOn;
  }

  /**
   * Would a passing loop let `engine`'s train and `by` pass? When they're two lines' trains (or one on no line), and
   * there's no passing loop on the line's ways for them to meet at: then laying one is the fix. (With a loop there and
   * still stuck, or two of one line's trains nose to nose, moving one is.)
   */
  private loopFixes(engine: number, by: Train): boolean {
    const mine = this.host.lineOf(engine);
    const theirs = this.lineEngine(by);
    const other = theirs >= 0 ? this.host.lineOf(theirs) : -1;
    if (mine >= 0 && mine === other) return false;
    const line = mine >= 0 ? mine : other;
    if (line < 0) return false;
    return this.sections.passingLoops(line) === 0;
  }

  /** A train's engine on a line, else its first engine (−1: none). */
  private lineEngine(t: Train): number {
    let first = -1;
    for (const car of t.cars) {
      if (car.kind !== "engine") continue;
      if (this.host.lineOf(car.id) >= 0) return car.id;
      if (first < 0) first = car.id;
    }
    return first;
  }
}
