import { msg, type Msg } from "../i18n";
import { connectorRef, getPieceDef, indexOfRef, pieceOfRef, type Layout, type PieceTypeId } from "../track";
import { CARGO, CARGO_KINDS, CARGO_SLOTS, CARRIES, type CargoKind } from "./cargo";
import type { DepotRole } from "./economy";

/**
 * Yard machines (Game mode; docs/superpowers/specs/2026-11-29-yard-machines.md): a cargo machine kit (Big cranes,
 * Loading kits) spliced into the track out of a yard speeds that yard's crane, loading and unloading, for the goods it
 * suits. The best one at a yard counts, per good; they don't stack. Throughput, not coins: nothing is made.
 * (Sandbox's machines are depots of their own, endless loaders and unloaders: `KitDef.depot`. Nothing's sped there.)
 */
export interface YardMachine {
  /** How many times as fast the crane moves a load of a good it suits. */
  readonly factor: number;
  /** The goods it suits. */
  readonly goods: readonly CargoKind[];
  /** Those goods in a few words, for its card ("coal and ore"). */
  readonly words: Msg;
  /** Only at yards of these kinds (the harbour crane: a harbour or a landing). Any yard when missing. */
  readonly at?: readonly DepotRole[];
}

/** Crates and boxed goods: what rides in a goods van or a cold van, and fruit and flowers in crates. */
export const CRATES: readonly CargoKind[] = CARGO_KINDS.filter((k) => CARRIES.van?.includes(k) || CARRIES.reefer?.includes(k) || k === "fruit" || k === "flowers");

/** Big cranes' machines speed a yard's crane this many times; Loading kits' machines, `LOADING_KIT_FACTOR`. */
export const BIG_CRANE_FACTOR = 2;
export const LOADING_KIT_FACTOR = 1.5;

/** The cargo machines and what each speeds (the spec's table). */
export const YARD_MACHINES: Partial<Record<PieceTypeId, YardMachine>> = {
  // Big cranes (tier 3): twice as fast.
  "kit-cargo-conveyor": { factor: BIG_CRANE_FACTOR, goods: CRATES, words: msg("crates and boxed goods") },
  "kit-gantry-crane": { factor: BIG_CRANE_FACTOR, goods: ["stone", "iron", "planks", "bricks", "autos"], words: msg("stone, iron, planks, bricks and cars") },
  "kit-magnet-crane": { factor: BIG_CRANE_FACTOR, goods: ["iron", "ore"], words: msg("iron and ore") },
  "kit-harbour-crane": { factor: BIG_CRANE_FACTOR, goods: CARGO_KINDS, words: msg("every good"), at: ["harbour", "landing"] },
  "kit-tipping-dump": { factor: BIG_CRANE_FACTOR, goods: ["coal", "ore"], words: msg("coal and ore") },
  "kit-coal-chute": { factor: BIG_CRANE_FACTOR, goods: ["coal", "ore"], words: msg("coal and ore") },
  // Loading kits (tier 1): half as fast again.
  "kit-log-loader": { factor: LOADING_KIT_FACTOR, goods: ["log"], words: msg("logs") },
  "kit-grain-elevator": { factor: LOADING_KIT_FACTOR, goods: ["grain"], words: msg("grain") },
  "kit-drop-hopper": { factor: LOADING_KIT_FACTOR, goods: ["grain", "coal", "stone", "ore"], words: msg("grain, coal, stone and ore") },
  "kit-goods-shed": { factor: LOADING_KIT_FACTOR, goods: CRATES, words: msg("crates and boxed goods") },
};

/** How far out of a yard's track a machine may stand: this many pieces of plain track, no points between. */
export const YARD_MACHINE_REACH = 2;

/** Depots with no crane for goods: a machine joined to one speeds nothing (halts are left out by the economy). */
const NO_CRANE: ReadonlySet<DepotRole> = new Set<DepotRole>(["slip", "airport", "mast", "school", "loader-log", "loader-grain", "loader-coal", "loader-planks", "unloader"]);
export const hasYardCrane = (role: DepotRole): boolean => !NO_CRANE.has(role);

/** A machine at a yard: the goods there it speeds (none: joined, but nothing there it suits). */
export interface MachineAt {
  readonly depotId: number;
  readonly pieceId: number;
  readonly type: PieceTypeId;
  readonly goods: readonly CargoKind[];
}

/** What `yardMachinesOn` worked out: each depot's factor per good, and each machine's yards. */
export interface YardBoosts {
  /** Depot id → factor by cargo index (1: none); only depots some machine speeds. */
  readonly byDepot: ReadonlyMap<number, Float32Array>;
  /** Depot id → the machines joined to it, best first. */
  readonly machinesOf: ReadonlyMap<number, readonly MachineAt[]>;
  /** Machine piece id → the yards it's joined to (any of its goods there or none), nearest first. */
  readonly yardsOf: ReadonlyMap<number, readonly MachineAt[]>;
}

/** A yard as the walk needs it: its depot, its kind, its tracks (its own piece first), and the goods it handles. */
export interface YardIn {
  readonly depotId: number;
  readonly role: DepotRole;
  readonly tracks: readonly number[];
  readonly goods: (kind: CargoKind) => boolean;
}

/**
 * The machines joined to each yard: walking out of each end of each of its tracks along plain track (two ends, no
 * points), up to `YARD_MACHINE_REACH` pieces. A few pieces a yard: worked out once per layout change, never per tick.
 */
export function yardMachinesOn(layout: Layout, yards: readonly YardIn[]): YardBoosts {
  const byDepot = new Map<number, Float32Array>();
  const machinesOf = new Map<number, MachineAt[]>();
  const yardsOf = new Map<number, (MachineAt & { far: number })[]>();
  for (const y of yards) {
    const mine = new Set(y.tracks);
    const seen = new Set<number>();
    for (const start of y.tracks) {
      if (!layout.getPiece(start)) continue;
      for (const end of [0, 1]) {
        let ref = connectorRef(start, end);
        for (let far = 1; far <= YARD_MACHINE_REACH; far++) {
          const o = layout.joinedConnector(ref);
          if (o === -1) break;
          const q = pieceOfRef(o);
          const qp = layout.getPiece(q);
          if (!qp || mine.has(q)) break;
          const def = getPieceDef(qp.type, qp.flipped);
          if (def.isSwitch || def.connectors.length !== 2) break;
          const m = YARD_MACHINES[qp.type];
          if (m && !seen.has(q)) {
            seen.add(q);
            const fits = !m.at || m.at.includes(y.role);
            const goods = fits ? m.goods.filter(y.goods) : [];
            const at = { depotId: y.depotId, pieceId: q, type: qp.type, goods, far };
            let list = yardsOf.get(q);
            if (!list) yardsOf.set(q, (list = []));
            list.push(at);
            if (goods.length > 0) {
              let f = byDepot.get(y.depotId);
              if (!f) byDepot.set(y.depotId, (f = new Float32Array(CARGO_SLOTS).fill(1)));
              for (const k of goods) f[CARGO[k].index] = Math.max(f[CARGO[k].index], m.factor);
              let ms = machinesOf.get(y.depotId);
              if (!ms) machinesOf.set(y.depotId, (ms = []));
              ms.push(at);
            }
          }
          ref = connectorRef(q, indexOfRef(o) === 0 ? 1 : 0);
        }
      }
    }
  }
  for (const ms of machinesOf.values()) ms.sort((a, b) => YARD_MACHINES[b.type]!.factor - YARD_MACHINES[a.type]!.factor);
  for (const list of yardsOf.values()) list.sort((a, b) => a.far - b.far);
  return { byDepot, machinesOf, yardsOf };
}

/** "2×", "1.5×". */
export const timesWords = (f: number): string => `${Number.isInteger(f) ? f : f.toFixed(1)}×`;
