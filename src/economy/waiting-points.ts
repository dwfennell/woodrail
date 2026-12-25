/**
 * Waiting points: the layout's slots and sections for sections' token working (`Topology`, `topologyOf`), worked out
 * once per layout revision, pins, signal marks and train length. Slots are where a train can stand clear of the others
 * (each road of a passing loop, each line end, each signal's waiting point); sections are the track between them. See
 * the header of sections.ts, and routing redesign §3.3 (docs/superpowers/specs/2026-11-07-routing-redesign.md). Split
 * out of sections.ts, which re-exports what its importers use.
 */
import { connectorRef, getPieceDef, indexOfRef, offersChoice, pathLength, pathLengthOf, pieceOfRef, type Layout } from "../track";
import { CAR_SPECS, ROAD_MARGIN, STAND_SHORT } from "../sim";
import { againstOneWay, next, SEARCH, waysFrom } from "../routing/graph";

/**
 * A slot (see the header): a loop road, a line end, or a signal's waiting point (signals spec §3.2): the plain track in
 * front of a signal the player placed, back to the next signal or points (`signalSlots`). Trains going a signal's way
 * stop there (`ways`: its `out` end is the far side of the signal's joint), if they fit; a pair of signals makes it a
 * waiting point both ways. Trains going against every signal of it, or too long for it, run through it with what's
 * either side as one move (`Way.through`).
 */
export interface Slot {
  id: number;
  kind: "road" | "end" | "signal";
  /** For a road: its loop (index in `Topology.loops`) and which road; −1 for a line end. */
  loop: number;
  road: number;
  pieces: ReadonlySet<number>;
  length: number;
  /** A waiting point's: the signal's joint end (`Signal.at`), the end past it (a connector ref), and its back end, the
   * end of its last piece trains going its way come in by. −1 for other slots. */
  mark?: number;
  out?: number;
  back?: number;
  /** A waiting point's ways in, one per mark it waits trains for (the first is `mark`/`out`/`back`). */
  ways?: SignalWay[];
}

export interface Loop {
  a: number;
  b: number;
  roads: [number, number];
  /**
   * The roads (slot ids) a train coming in at `a`, and at `b`, may be sent onto to pass. A pinned switch sends every
   * train coming at it from its stem one way; trains coming in at the other end then keep to the other road, else the
   * two would meet on the one road with no way round (see `findLoops`). A one-way signal on one road does the same for
   * trains it's against.
   */
  into: [number[], number[]];
  /**
   * At `a` and at `b`, a road left out of `into` only for the trains in at the other end, a one-way signal keeping them to
   * it (−1: none): taken where the train in the one it keeps to waits for this one (`wayOn`), else both stand for good.
   */
  left: [number, number];
  /** Points at an end pinned: trains can't trade places in it as the room rule's line ends need (`Room`). */
  pinned: boolean;
}

export interface Topology {
  slots: Slot[];
  loops: Loop[];
  slotOf: ReadonlyMap<number, number>;
  sectionOf: ReadonlyMap<number, number>;
  sections: number;
  /** Loops pinned so every train takes the same road (no passing place, see `findLoops`): their pieces. */
  pinnedLoops: { a: number; b: number; pieces: number[] }[];
}

// --- Topology ---------------------------------------------------------------------------------------------------

const NONE_PINNED = () => false;
const MAX_ROAD = 40;

export const lengthOfPath = pathLengthOf;

function roadTo(layout: Layout, pieceId: number, exit: number): { switchId: number; entry: number; pieces: number[]; length: number } | null {
  const pieces: number[] = [];
  let length = 0;
  let at = next(layout, pieceId, exit);
  for (let k = 0; at && k < MAX_ROAD; k++) {
    if (at.pieceId === pieceId) return null;
    const piece = layout.getPiece(at.pieceId);
    if (!piece) return null;
    const def = getPieceDef(piece.type, piece.flipped);
    if (def.isSwitch) return { switchId: at.pieceId, entry: at.entry, pieces, length };
    const ways = waysFrom(layout, at.pieceId, at.entry, NONE_PINNED);
    if (ways.length !== 1) return null;
    pieces.push(at.pieceId);
    length += pathLength(def.paths[ways[0].path].geom);
    at = next(layout, at.pieceId, ways[0].exit);
  }
  return null;
}

/** Does a loop's road, out of the switch `pieceId` by `exit` to the far one, run against a one-way signal at any joint? */
function roadAgainst(layout: Layout, pieceId: number, exit: number): boolean {
  let at = pieceId;
  let ex = exit;
  for (let k = 0; k <= MAX_ROAD; k++) {
    if (againstOneWay(layout, at, ex)) return true;
    const n = next(layout, at, ex);
    const ways = n ? waysFrom(layout, n.pieceId, n.entry, NONE_PINNED) : [];
    if (!n || ways.length !== 1 || getPieceDef(layout.getPiece(n.pieceId)!.type, layout.getPiece(n.pieceId)!.flipped).isSwitch) return false;
    at = n.pieceId;
    ex = ways[0].exit;
  }
  return false;
}

/** Of a loop's roads an end sends trains onto (`into`), take out the one against a one-way signal where the other isn't. */
function keepOff(into: Set<number>, against0: boolean, against1: boolean): void {
  if (against0 !== against1 && into.size === 2) into.delete(against0 ? 0 : 1);
}

/**
 * Passing loops a train of `minRoad` mm fits in: both roads long enough, and trains coming at it from each end able
 * to take different roads. A pinned switch sends a train coming at it from its stem onto the one road it's set to:
 * both switches pinned to the same road, every train runs through by that one road (no passing: listed in `pinned`
 * instead); pinned to opposite roads, it's a one-way loop, each way its own road, and passes as well as any. One
 * pinned, the other free: trains in at the free end keep to the other road (`into`), so it's one-way too.
 */
function findLoops(layout: Layout, minRoad: number, pinned: { a: number; b: number; pieces: number[] }[] = []): { a: number; b: number; roads: [number[], number[]]; lengths: [number, number]; into: [number[], number[]]; left: [number, number] }[] {
  const out: { a: number; b: number; roads: [number[], number[]]; lengths: [number, number]; into: [number[], number[]]; left: [number, number] }[] = [];
  const seen = new Set<string>();
  const used = new Set<number>();
  for (const id of layout.pieceIds()) {
    const piece = layout.getPiece(id)!;
    const def = getPieceDef(piece.type, piece.flipped);
    if (!def.isSwitch) continue;
    for (let stem = 0; stem < def.connectors.length; stem++) {
      const ways = waysFrom(layout, id, stem, NONE_PINNED);
      for (let i = 0; i < ways.length; i++)
        for (let j = i + 1; j < ways.length; j++) {
          const r1 = roadTo(layout, id, ways[i].exit);
          const r2 = roadTo(layout, id, ways[j].exit);
          if (!r1 || !r2 || r1.switchId !== r2.switchId || r1.switchId === id || r1.entry === r2.entry) continue;
          const w1 = waysFrom(layout, r1.switchId, r1.entry, NONE_PINNED);
          const w2 = waysFrom(layout, r2.switchId, r2.entry, NONE_PINNED);
          if (!w1.some((x) => w2.some((y) => y.exit === x.exit))) continue;
          const key = `${Math.min(id, r1.switchId)}:${Math.max(id, r1.switchId)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          if (r1.pieces.length === 0 || r2.pieces.length === 0 || r1.length < minRoad || r2.length < minRoad) continue;
          // (Which roads a train coming in at each end can take: a pinned switch, only the one it's set to.)
          const intoA = new Set<number>([0, 1]);
          if (layout.isPinned(id)) {
            const set = waysFrom(layout, id, stem)[0];
            intoA.clear();
            if (set?.exit === ways[i].exit) intoA.add(0);
            if (set?.exit === ways[j].exit) intoA.add(1);
          }
          const intoB = new Set<number>([0, 1]);
          const stemB = w1.find((x) => w2.some((y) => y.exit === x.exit))!.exit;
          if (layout.isPinned(r1.switchId)) {
            const set = waysFrom(layout, r1.switchId, stemB)[0];
            intoB.clear();
            if (set?.exit === r1.entry) intoB.add(0);
            if (set?.exit === r2.entry) intoB.add(1);
          }
          // (A road with a one-way signal against trains in at an end, the other with none: they keep to the other, as if
          // pinned to it (issue #98). Both roads so, or neither: either.)
          if (layout.signalCount > 0) {
            keepOff(intoA, roadAgainst(layout, id, ways[i].exit), roadAgainst(layout, id, ways[j].exit));
            keepOff(intoB, roadAgainst(layout, r1.switchId, r1.entry), roadAgainst(layout, r2.switchId, r2.entry));
          }
          // (One end pinned, the other free: trains in at the free end keep to the road the pinned end doesn't send
          // its trains onto. Trailing through a pinned switch is fine (a train from the far road runs through it, as
          // through any switch, whichever way it's set): only the road a train is sent onto matters.)
          const free = !layout.isPinned(id) && !layout.isPinned(r1.switchId);
          const left: [number, number] = [free && intoB.size === 1 && intoA.size === 2 ? [...intoB][0] : -1, free && intoA.size === 1 && intoB.size === 2 ? [...intoA][0] : -1];
          if (intoA.size === 1 && intoB.size === 2) intoB.delete([...intoA][0]);
          if (intoB.size === 1 && intoA.size === 2) intoA.delete([...intoB][0]);
          if (![...intoA].some((x) => [...intoB].some((y) => y !== x))) {
            // (Shut by its signals: no passing place, but nothing to unpin.)
            if (free) continue;
            pinned.push({ a: id, b: r1.switchId, pieces: [id, r1.switchId, ...r1.pieces, ...r2.pieces] });
            continue;
          }
          if ([...r1.pieces, ...r2.pieces].some((p) => used.has(p))) continue;
          for (const p of [...r1.pieces, ...r2.pieces]) used.add(p);
          out.push({ a: id, b: r1.switchId, roads: [r1.pieces, r2.pieces], lengths: [r1.length, r2.length], into: [[...intoA], [...intoB]], left });
        }
    }
  }
  return out;
}

/** Does a piece offer a choice of way (a switch, a deck, a lift: `track/points.ts` `offersChoice`)? */
export function branches(layout: Layout, pieceId: number): boolean {
  const p = layout.getPiece(pieceId);
  return !!p && offersChoice(getPieceDef(p.type, p.flipped));
}

/** Is a piece a stop (a depot or a station)? */
function isStopPiece(layout: Layout, pieceId: number): boolean {
  const t = layout.getPiece(pieceId)?.type ?? "";
  // (A town's station upgraded in place is a big station's kit: still a stop.)
  return t.startsWith("depot") || t.startsWith("station") || t === "kit-two-platform-station" || t === "kit-grand-terminus" || t.startsWith("kit-grand-central-");
}

function buildTopology(layout: Layout, minRoad: number): Topology {
  const slots: Slot[] = [];
  const loops: Loop[] = [];
  const slotOf = new Map<number, number>();
  const pinnedLoops: { a: number; b: number; pieces: number[] }[] = [];
  for (const l of findLoops(layout, minRoad, pinnedLoops)) {
    const roads: number[] = [];
    l.roads.forEach((pieces, road) => {
      const id = slots.length;
      slots.push({ id, kind: "road", loop: loops.length, road, pieces: new Set(pieces), length: l.lengths[road] });
      for (const p of pieces) slotOf.set(p, id);
      roads.push(id);
    });
    loops.push({ a: l.a, b: l.b, roads: [roads[0], roads[1]], into: [l.into[0].map((r) => roads[r]), l.into[1].map((r) => roads[r])], left: [roads[l.left[0]] ?? -1, roads[l.left[1]] ?? -1], pinned: layout.isPinned(l.a) || layout.isPinned(l.b) });
  }
  // Line ends: from each end (a buffer, or an end joined to nothing) back to the first piece with a choice of way.
  for (const id of layout.pieceIds()) {
    if (slotOf.has(id) || branches(layout, id)) continue;
    const piece = layout.getPiece(id)!;
    const def = getPieceDef(piece.type, piece.flipped);
    for (let c = 0; c < def.connectors.length; c++) {
      const buffer = def.paths.some((pa) => pa.to === null && pa.from === c);
      if (!buffer && next(layout, id, c) !== null) continue;
      // Walk in from this end: through this piece to its other end (a buffer: out by the end its path starts at).
      const stretch: number[] = [id];
      const pa0 = def.paths.find((x) => x.from === c || x.to === c);
      let exit0 = -1;
      if (pa0) exit0 = buffer ? c : pa0.from === c ? (pa0.to ?? -1) : pa0.from;
      let at: { pieceId: number; entry: number } | null = next(layout, id, exit0);
      let walledOff = false;
      for (let k = 0; at && k < SEARCH; k++) {
        // (Into the other end's slot of a line with no switch: that's no wall.)
        const there = slotOf.get(at.pieceId);
        if (there !== undefined && slots[there].kind === "end") break;
        if (there !== undefined || branches(layout, at.pieceId) || stretch.includes(at.pieceId)) {
          walledOff = true;
          break;
        }
        stretch.push(at.pieceId);
        const p = layout.getPiece(at.pieceId)!;
        const d = getPieceDef(p.type, p.flipped);
        // (On through the piece: the path from the end it's entered by.)
        const pa = d.paths.find((x) => x.from === at!.entry || x.to === at!.entry);
        const exit = !pa ? -1 : pa.from === at.entry ? (pa.to ?? -1) : pa.from;
        at = next(layout, at.pieceId, exit);
      }
      let pieces = stretch;
      if (!walledOff) {
        // No switch between the two ends (a plain line): this end up to and including its first stop.
        const k = stretch.findIndex((p) => isStopPiece(layout, p));
        pieces = stretch.slice(0, (k === -1 ? 0 : k) + 1);
        // (Too short a line to have two ends apart: no slot.)
        if (pieces.length >= stretch.length) continue;
      }
      if (pieces.length === 0 || pieces.some((p) => slotOf.has(p))) continue;
      const sid = slots.length;
      let length = 0;
      for (const p of pieces) length += lengthOfPath(layout, p, 0);
      slots.push({ id: sid, kind: "end", loop: -1, road: -1, pieces: new Set(pieces), length });
      for (const p of pieces) slotOf.set(p, sid);
    }
  }
  // Signals' waiting points: the plain track between signals (and between a signal and points).
  if (layout.signalCount > 0) signalSlots(layout, slots, slotOf);
  // Sections: the rest, in connected stretches.
  const sectionOf = new Map<number, number>();
  let sections = 0;
  for (const id of layout.pieceIds()) {
    if (slotOf.has(id) || sectionOf.has(id)) continue;
    const s = sections++;
    const stack = [id];
    sectionOf.set(id, s);
    while (stack.length > 0) {
      const at = stack.pop()!;
      const p = layout.getPiece(at)!;
      const d = getPieceDef(p.type, p.flipped);
      for (let c = 0; c < d.connectors.length; c++) {
        const n = next(layout, at, c);
        if (!n || slotOf.has(n.pieceId) || sectionOf.has(n.pieceId)) continue;
        sectionOf.set(n.pieceId, s);
        stack.push(n.pieceId);
      }
    }
  }
  return { slots, loops, slotOf, sectionOf, sections, pinnedLoops };
}

/** A piece that bounds a train's wait in a section: points (a choice of way), a turntable, or a crossing. */
export function blockEdge(layout: Layout, pieceId: number): boolean {
  if (branches(layout, pieceId)) return true;
  const p = layout.getPiece(pieceId);
  return !!p && getPieceDef(p.type, p.flipped).paths.length > 1;
}

/**
 * Waiting points (the user, 2026-11-09: "they should just claim to the next signal"): each stretch of plain track
 * between two joints that carry signal marks (or a mark and points), none of it in another slot, is one slot. Each
 * mark whose approach it is gives it a way in (`SignalWay`): a mark facing out of its far end for trains going that way,
 * and, with a pair one each way, the other mark at its near end for trains going the other way. So both signals of a
 * pair are waiting points, and a train's move ends at the next signal it comes to going its way. Its whole length is
 * kept (`Slot.length`): a train that doesn't fit, clear of points, runs through it (`wayOn`) as through a section. One
 * shorter than the shortest train (an engine alone) is no slot: the sim still holds trains at its signals.
 */
function signalSlots(layout: Layout, slots: Slot[], slotOf: Map<number, number>): void {
  // (Joint ends that carry a mark, either side of the joint: a waiting point's track ends there.)
  const marked = new Set<number>();
  for (const m of layout.signals()) {
    marked.add(m.at);
    const o = layout.joinedConnector(m.at);
    if (o !== -1) marked.add(o);
  }
  const found = new Map<string, { ways: SignalWay[]; pieces: number[]; length: number }>();
  const taken = new Map<number, string>();
  for (const m of [...layout.signals()].sort((a, b) => a.id - b.id)) {
    const out = layout.joinedConnector(m.at);
    if (out === -1) continue;
    const pieces: number[] = [];
    let length = 0;
    let id = pieceOfRef(m.at);
    let exit = indexOfRef(m.at);
    let back = -1;
    let ended = false;
    for (let k = 0; k < MAX_ROAD; k++) {
      if (slotOf.has(id) || pieces.includes(id) || branches(layout, id)) {
        ended = pieces.length > 0;
        break;
      }
      const p = layout.getPiece(id);
      if (!p) break;
      const def = getPieceDef(p.type, p.flipped);
      const path = def.paths.find((x) => x.to === exit || (x.from === exit && x.to !== null));
      if (!path || path.to === null) break;
      const entry = path.to === exit ? path.from : path.to;
      pieces.push(id);
      length += pathLength(path.geom);
      back = connectorRef(id, entry);
      const n = next(layout, id, entry);
      // (A buffer or an open end behind it: a line end's, not a waiting point.)
      if (!n) break;
      if (marked.has(back)) {
        ended = true;
        break;
      }
      id = n.pieceId;
      exit = n.entry;
      if (k === MAX_ROAD - 1) ended = true;
    }
    if (!ended || length < SIGNAL_MIN_ROAD) continue;
    const key = [...pieces].sort((a, b) => a - b).join(",");
    const hit = found.get(key);
    if (hit) {
      hit.ways.push({ mark: m.at, out, back });
      continue;
    }
    // (Overlapping another's track without being the same stretch: the later one is a block boundary only.)
    if (pieces.some((p) => taken.has(p))) continue;
    for (const p of pieces) taken.set(p, key);
    found.set(key, { ways: [{ mark: m.at, out, back }], pieces, length });
  }
  for (const f of found.values()) {
    const id = slots.length;
    const w = f.ways[0];
    slots.push({ id, kind: "signal", loop: -1, road: -1, pieces: new Set(f.pieces), length: f.length, mark: w.mark, out: w.out, back: w.back, ways: f.ways });
    for (const p of f.pieces) slotOf.set(p, id);
  }
}

/** The shortest track a waiting point can be: an engine alone, clear of points. */
const SIGNAL_MIN_ROAD = CAR_SPECS.engine.length + 2 * STAND_SHORT;

/** A waiting point's way in for trains going one mark's way (`Slot.ways`). */
export interface SignalWay {
  /** The mark's joint end (`Signal.at`). */
  mark: number;
  /** The end past it (a connector ref), where the train goes out. */
  out: number;
  /** The waiting point's other end, where trains going this way come in. */
  back: number;
}

/** The way of a waiting point a train is in, by the end it goes out by (a connector ref); undefined: none. */
export function signalWayOut(slot: Slot, out: number): SignalWay | undefined {
  return slot.ways?.find((w) => w.out === out);
}

/** A key for the signal marks' places (the topology depends on them: waiting points), cached by `signalsVersion`. */
export function marksKey(layout: Layout): string {
  if (layout.signalCount === 0) return "";
  const hit = marksKeys.get(layout);
  if (hit && hit.v === layout.signalsVersion) return hit.key;
  const key = `|s${[...layout.signals()].map((m) => m.at).sort((a, b) => a - b).join(",")}`;
  marksKeys.set(layout, { v: layout.signalsVersion, key });
  return key;
}
const marksKeys = new WeakMap<Layout, { v: number; key: string }>();

const topoCache = new WeakMap<Layout, { key: string; byRoad: Map<number, Topology> }>();

/** The layout's slots and sections for trains of `trainLength` mm (cached per revision, pins and length). */
export function topologyOf(layout: Layout, trainLength: number): Topology {
  // (Pinned switches, and the way each is set, decide which loops pass: part of the key. There are few.)
  let pins = "";
  for (const id of layout.pinnedIds()) pins += `,${id}:${layout.switchState(id)}`;
  const key = `${layout.revision}${pins}${marksKey(layout)}`;
  let hit = topoCache.get(layout);
  if (!hit || hit.key !== key) topoCache.set(layout, (hit = { key, byRoad: new Map() }));
  // (Bucketed, so trains a few mm apart share one.)
  const minRoad = Math.ceil((trainLength + ROAD_MARGIN) / 16) * 16;
  let t = hit.byRoad.get(minRoad);
  if (!t) hit.byRoad.set(minRoad, (t = buildTopology(layout, minRoad)));
  return t;
}


/** A piece's slot (its id) or section (−1 − its id), as one number; null for a piece in neither. */
export function regionOf(topo: Topology, pieceId: number): number | null {
  const sl = topo.slotOf.get(pieceId);
  if (sl !== undefined) return sl;
  const sc = topo.sectionOf.get(pieceId);
  return sc !== undefined ? -1 - sc : null;
}
