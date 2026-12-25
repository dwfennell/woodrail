/**
 * The lines' ways (the pieces between their stops, `wayOf`), and the networks lines sharing track make (single-line
 * working across lines, `network`): lines whose ways run through a slot or section in common work its single track
 * together, on one topology. Split out of sections.ts (`Sections`).
 */
import { getPieceDef, type Layout } from "../track";
import { next, SEARCH, waysFrom } from "../routing/graph";
import { plan, planWay } from "../routing/plan";
import { ROAD_MARGIN, type Sim } from "../sim";
import { trainLength } from "../sim/train-cars";
import { marksKey, regionOf, topologyOf, type Topology } from "./waiting-points";
import type { SectionsHost } from "./sections";
import { sameNumbers } from "./sections-memo";

const NO_NETWORK: ReadonlyMap<number, { topo: Topology; lines: readonly number[] }> = new Map();

/** What the networks read of sections. */
export interface NetworksHost {
  /** Do lines share track (`Sections.shared`)? */
  shared(): boolean;
}

export class Networks {
  constructor(
    private readonly layout: Layout,
    private readonly sim: Sim,
    private readonly host: SectionsHost,
    private readonly h: NetworksHost,
  ) {}

  /**
   * Lines sharing track (single-line working across lines): lines whose ways run through a slot or section in common
   * (in the topology for the longest train of any line) are one network, transitively. Each such line's trains use one
   * topology, for the network's longest train, and ask for their moves among every train of the network's lines (its
   * `users`), so two lines' trains meet at a passing loop, taking its different roads, as one line's do. A line on
   * track of its own isn't in it: it runs exactly as before. Worked out again only when the track, the pins, the lines'
   * stops or their trains change (a key per tick: a few lookups a line); nothing with fewer than two trains on lines.
   */
  network(): ReadonlyMap<number, { topo: Topology; lines: readonly number[] }> {
    if (this.netTick === this.sim.ticks) return this.netOf;
    this.netTick = this.sim.ticks;
    this.netOf = this.h.shared() ? this.networkNow() : NO_NETWORK;
    return this.netOf;
  }

  private netTick = -1;

  private netOf: ReadonlyMap<number, { topo: Topology; lines: readonly number[] }> = new Map();

  private networkNow(): ReadonlyMap<number, { topo: Topology; lines: readonly number[] }> {
    const engines: number[] = [];
    for (const t of this.sim.trains()) {
      if (t.derailed) continue;
      for (const car of t.cars)
        if (car.kind === "engine" && this.host.lineOf(car.id) >= 0) {
          engines.push(car.id);
          break;
        }
    }
    if (engines.length < 2) return NO_NETWORK;
    const longest = new Map<number, number>();
    for (const e of engines) {
      const l = this.host.lineOf(e);
      const len = trainLength(this.sim.findCar(e)!.train);
      longest.set(l, Math.max(longest.get(l) ?? 0, Math.ceil((len + ROAD_MARGIN) / 16)));
    }
    if (longest.size < 2) return NO_NETWORK;
    // (Its key: the track's revision, the pins and the way each lies, the signals' marks, and per line its longest train
    // and its stops. Numbers, not a string built each tick.)
    const lines = [...longest.keys()].sort((a, b) => a - b);
    const marks = marksKey(this.layout);
    const key: number[] = [this.layout.revision, this.layout.pinnedCount];
    for (const id of this.layout.pinnedIds()) key.push(id, this.layout.switchState(id));
    for (const l of lines) {
      const stops = this.host.stopPieces(l);
      key.push(l, longest.get(l)!, stops.length, ...stops);
    }
    if (this.net && this.net.marks === marks && sameNumbers(this.net.key, key)) return this.net.of;
    // (Regions, in the topology for the longest train of all: those its ways run through.)
    let all = 0;
    for (const n of longest.values()) all = Math.max(all, n);
    const wide = topologyOf(this.layout, all * 16 - ROAD_MARGIN);
    const regions = new Map<number, Set<number>>();
    for (const l of lines) {
      const r = new Set<number>();
      for (const p of this.wayOf(l)) {
        const x = regionOf(wide, p);
        if (x !== null) r.add(x);
      }
      regions.set(l, r);
    }
    // (Joined where they share one, transitively.)
    const root = new Map<number, number>(lines.map((l) => [l, l]));
    const find = (l: number): number => {
      while (root.get(l) !== l) l = root.get(l)!;
      return l;
    };
    for (let i = 0; i < lines.length; i++)
      for (let j = i + 1; j < lines.length; j++) {
        const a = regions.get(lines[i])!;
        const b = regions.get(lines[j])!;
        let shared = false;
        for (const x of a)
          if (b.has(x)) {
            shared = true;
            break;
          }
        if (shared) root.set(find(lines[j]), find(lines[i]));
      }
    const groups = new Map<number, number[]>();
    for (const l of lines) {
      const g = groups.get(find(l)) ?? [];
      g.push(l);
      groups.set(find(l), g);
    }
    const of = new Map<number, { topo: Topology; lines: readonly number[] }>();
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      let n = 0;
      for (const l of g) n = Math.max(n, longest.get(l)!);
      const topo = topologyOf(this.layout, n * 16 - ROAD_MARGIN);
      for (const l of g) of.set(l, { topo, lines: g });
    }
    this.net = { key, marks, of };
    return of;
  }

  private net: { key: readonly number[]; marks: string; of: ReadonlyMap<number, { topo: Topology; lines: readonly number[] }> } | null = null;

  /** The pieces of a line's ways between its stops (cached by its stops and the track's revision). */
  wayOf(lineId: number): ReadonlySet<number> {
    const stops = this.host.stopPieces(lineId);
    const key = `${stops.join(",")}|${this.layout.revision}`;
    const hit = this.ways.get(lineId);
    if (hit && hit.key === key) return hit.way;
    const way = new Set<number>();
    for (let i = 0; i < stops.length; i++) {
      const a = stops[i];
      const b = stops[(i + 1) % stops.length];
      if (a === b) continue;
      for (const piece of this.wayPieces(a, b)) way.add(piece);
    }
    this.ways.set(lineId, { key, way });
    return way;
  }

  private readonly ways = new Map<number, { key: string; way: ReadonlySet<number> }>();

  /** The pieces a train goes over from stop piece `from` to stop piece `to`, whichever way out of `from` reaches it. */
  private wayPieces(from: number, to: number): number[] {
    const { layout } = this;
    const out: number[] = [];
    const p = layout.getPiece(from);
    if (!p) return out;
    const def = getPieceDef(p.type, p.flipped);
    for (let c = 0; c < def.connectors.length; c++) {
      if (!plan(layout, { pieceId: from, entry: c, lead: true }, to)) continue;
      let at: { pieceId: number; entry: number } | null = { pieceId: from, entry: c };
      const seen = new Set<number>();
      for (let k = 0; at && k < SEARCH && at.pieceId !== to; k++) {
        const key = at.pieceId * 8 + at.entry;
        if (seen.has(key)) break;
        seen.add(key);
        out.push(at.pieceId);
        const ways = waysFrom(layout, at.pieceId, at.entry);
        if (ways.length === 0) break;
        const best: number = ways.length > 1 ? planWay(layout, at.pieceId, at.entry, ways, to) : 0;
        const w: { exit: number } = ways[best === -1 ? 0 : best];
        // (The end of the line: back the way it came.)
        at = next(layout, at.pieceId, w.exit) ?? next(layout, at.pieceId, at.entry);
      }
    }
    return out;
  }
}
