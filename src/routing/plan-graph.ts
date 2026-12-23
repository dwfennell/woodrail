/**
 * The plan-ahead trial's graph (docs/superpowers/specs/2026-12-22-plan-ahead-small-railways.md): the swap planner's
 * search (`oracle.ts`: a train moves from one place clear of points to the next, turns only at its own line ends or a
 * spare one, and the answer is the states every train can keep delivering in) over a whole small network, made small
 * enough to keep and to walk in a timed search (`plan-timed.ts`):
 *
 * - **Places** (`Place`): where a train may rest, a piece at a time, and its moves from there: worked out once a train.
 *   A state is a place each, one number; its moves are its trains' moves whose track no other train stands on.
 * - It turns at its own line ends, spare ones, and (if it can't make its rounds by those) where its routed way turns.
 * - A train at a line's end is there turned already (the same pieces, facing out): the sim turns it as it comes to it.
 *   An end it may not turn at isn't a place.
 * - **`safe`**: the states from which all of them can still come to a set of states they all keep delivering in, for good.
 *   A plan never leaves it. Found within the cap: what's found is sound though the search was cut short (its states and
 *   moves are real), only maybe not all there is.
 *
 * - **Behind a train at the line's end** (§16 Q9): a train may turn close up to another standing right at the end, that
 *   one its end of the line: a place as far from the end as that one is long (`PlaceMove.behind`).
 * - **`guide`**: from each safe state, how much running (all trains' together, s) it takes at least till a train comes
 *   to a stop: its own way there, and whatever others must do first to clear it. What a timed search steers by past
 *   the end of its sight.
 *
 * Pinned points go the way they're set; never against a one-way signal where another way serves (`oneWay`).
 */
import { getPieceDef, pathLength, type Layout } from "../track";
import { againstOneWay, next, waysFrom } from "./graph";
import { atEnd, isSwitch, type Elem } from "./oracle";
import { plan, type PlanState } from "./plan";

export interface PlanAheadTrain {
  /** Its engine. */
  key: number;
  /** Its pieces, tail first, front last, as far back at least as it's long. */
  elems: Elem[];
  /** The track it needs clear (mm): its length and the little it stands short of a joint. */
  length: number;
  /** Its stops in its route's order: each the pieces that count as it (a depot's tracks; the same array for the same stop). */
  stops: readonly (readonly number[])[];
}

/** A move from one place to the next: the pieces its front runs onto, how far (mm), and whether it turns there. */
export interface PlaceMove {
  to: number;
  path: number[];
  /** `path`, with the ends each is run by. */
  run: Elem[];
  /** `path` by piece number (`PlanGraph.num`). */
  nums: number[];
  mm: number;
  turn: boolean;
  /** Turns close up to train `behind` standing at line end `end` (−1: not so); `part`: the piece they may share. */
  behind: number;
  end: number;
  part: number;
}

/** Does this move bring its train to `stop` (its pieces)? (Part way onto a piece another stands on, not.) */
export function comesTo(m: PlaceMove, stop: readonly number[]): boolean {
  for (const p of m.path) if (p !== m.part && stop.includes(p)) return true;
  return false;
}

export interface Place {
  elems: Elem[];
  /** How far (mm) short of the place's end its front is when its tail comes off the piece behind. */
  slack: number;
  moves: PlaceMove[];
  /** Its pieces' numbers (`PlanGraph.num`). */
  nums: number[];
  /**
   * The line end (its last piece) it stands right at, turned (−2: turned behind a train; −1: neither). It stays where it
   * turned, its front `slack` short of the place's end.
   */
  end: number;
}

export interface PlanGraph {
  readonly trains: readonly PlanAheadTrain[];
  readonly places: readonly Place[][];
  /** The state's number for a place each. */
  code(at: readonly number[]): number;
  /** This state's index among those they can all keep delivering from, or −1: not one. */
  safe(code: number): number;
  /** Per train, per stop: the running (s) from each safe state till it comes there. */
  readonly guide: readonly (readonly Float32Array[])[];
  /** Place `elems` stand as (train `k`; `end`: turned right at that line end), or −1. */
  placeOf(k: number, elems: readonly Elem[], end?: number): number;
  /** The pieces its places are on, numbered from 0 (`occ` and times by them are small, whatever the pieces' ids). */
  readonly num: ReadonlyMap<number, number>;
  readonly states: number;
  readonly safeStates: number;
  readonly capped: boolean;
}

/** Most places a train may have: past it, no plan. */
const MAX_PLACES = 2000;

/** The gap (mm) a train turning behind another keeps to it (the sim's `STOP_GAP`). */
const CLOSE_GAP = 10;

/** May train `k` make move `m`, the others standing at `at` (`occ`: by piece number, the train on it; −1: none)? */
export function mayMove(places: readonly (readonly Place[])[], at: readonly number[], occ: Int32Array, k: number, m: PlaceMove): boolean {
  if (m.behind >= 0 && places[m.behind][at[m.behind]].end !== m.end) return false;
  for (let i = 0; i < m.nums.length; i++) {
    const o = occ[m.nums[i]];
    if (o >= 0 && o !== k && !(m.behind === o && m.path[i] === m.part)) return false;
  }
  return true;
}

/** The line ends (their last pieces) a train turns at on its way round its stops as routed (`plan`, the router's costs). */
function routedEnds(layout: Layout, t: PlanAheadTrain): Set<number> {
  const out = new Set<number>();
  const f = t.elems[t.elems.length - 1];
  let at: PlanState | null = { pieceId: f.p, entry: f.en, lead: true };
  // (Twice round: the first from wherever it stands now.)
  for (let i = 0; i < t.stops.length * 2 && at; i++) {
    const from: PlanState = at;
    at = null;
    for (const target of t.stops[i % t.stops.length]) {
      if (target === from.pieceId) {
        at ??= from;
        continue;
      }
      const way = plan(layout, from, target);
      if (!way) continue;
      for (const s of way.steps) {
        if (!s.reverse) continue;
        // (Turned on the buffer: the piece before it is the line's last.)
        const buffer = layout.getPiece(s.pieceId)?.type.startsWith("buffer") ?? false;
        const p = buffer ? next(layout, s.pieceId, s.entry)?.pieceId : s.pieceId;
        if (p !== undefined) out.add(p);
      }
      const last = way.steps[way.steps.length - 1];
      const into = last ? next(layout, last.pieceId, last.exit) : null;
      if (into?.pieceId === target) at ??= { pieceId: target, entry: into.entry, lead: true };
    }
  }
  return out;
}

/** Alone on the map, can a train go round all its stops for good from its first place? */
function rounds(places: readonly Place[], stops: readonly (readonly number[])[]): boolean {
  // (From where it comes to each stop in turn, a way to the next: once round and on to the next two.)
  let from = new Set<number>([0]);
  for (let i = 0; i < stops.length + 2; i++) {
    const seen = new Set(from);
    const at = new Set<number>();
    const todo = [...from];
    while (todo.length > 0) {
      const p = todo.pop()!;
      for (const m of places[p].moves) {
        if (m.behind >= 0) continue;
        if (comesTo(m, stops[i % stops.length])) at.add(m.to);
        if (!seen.has(m.to)) (seen.add(m.to), todo.push(m.to));
      }
    }
    if (at.size === 0) return false;
    from = at;
  }
  return true;
}

const keyOf = (es: readonly Elem[]) => es.map((e) => `${e.p}.${e.en}.${e.ex}`).join(",");

/**
 * The graph from where `trains` stand, or null: none where they all keep delivering, or a train or map it can't take.
 * A generator, so the game runs it a slice at a time: it yields about every `slice` states.
 */
export function* planGraph(layout: Layout, trains: readonly PlanAheadTrain[], maxStates: number, times: { speed: number; turn: number }, slice = 64, oneWay = true): Generator<void, PlanGraph | null> {
  const n = trains.length;
  const swMemo = new Map<number, boolean>();
  const sw = (p: number) => {
    let v = swMemo.get(p);
    if (v === undefined) swMemo.set(p, (v = isSwitch(layout, p)));
    return v;
  };
  const lens = new Map<number, number>();
  const lenOf = (e: Elem) => {
    const k = (e.p * 16 + e.en + 1) * 16 + e.ex + 1;
    let v = lens.get(k);
    if (v === undefined) {
      const piece = layout.getPiece(e.p)!;
      const def = getPieceDef(piece.type, piece.flipped);
      const path = def.paths.find((q) => (q.from === e.en && q.to === e.ex) || (q.from === e.ex && q.to === e.en)) ?? def.paths[0];
      lens.set(k, (v = pathLength(path.geom)));
    }
    return v;
  };
  const isBuffer = (p: number) => layout.getPiece(p)?.type.startsWith("buffer") ?? false;
  // (The plain track from an end back to the first points: its own line end with one of its stops there, or a spare one
  // with no industry and no train's stop, as the oracle's "spare".)
  const allStops = new Set(trains.flatMap((t) => t.stops.flat()));
  const stretch = (p: number): number[] => {
    const out: number[] = [];
    const seen = new Set<number>();
    const todo = [p];
    while (todo.length > 0) {
      const q = todo.pop()!;
      if (seen.has(q) || sw(q) || isBuffer(q)) continue;
      seen.add(q);
      out.push(q);
      const piece = layout.getPiece(q)!;
      const def = getPieceDef(piece.type, piece.flipped);
      for (let c = 0; c < def.connectors.length; c++) {
        const nx = next(layout, q, c);
        if (nx) todo.push(nx.pieceId);
      }
    }
    return out;
  };
  // (Plain track from the start of `e` on to the end of the line, no points between: how far (mm), and its last piece.)
  const ends = new Map<string, { mm: number; end: number } | null>();
  const toEnd = (e: Elem): { mm: number; end: number } | null => {
    const kk = `${e.p}.${e.en}`;
    let v = ends.get(kk);
    if (v !== undefined) return v;
    v = null;
    let c = e;
    let mm = 0;
    for (let i = 0; i < 40 && !sw(c.p); i++) {
      mm += lenOf(c);
      if (atEnd(layout, c)) {
        v = { mm, end: c.p };
        break;
      }
      const nx = next(layout, c.p, c.ex);
      const w = nx ? waysFrom(layout, nx.pieceId, nx.entry) : [];
      if (!nx || w.length !== 1 || w[0].exit < 0) break;
      c = { p: nx.pieceId, en: nx.entry, ex: w[0].exit };
    }
    ends.set(kk, v);
    return v;
  };
  const num = new Map<number, number>();
  const numsOf = (ps: readonly number[]) =>
    ps.map((p) => {
      let v = num.get(p);
      if (v === undefined) num.set(p, (v = num.size));
      return v;
    });
  const places: Place[][] = [];
  const index: Map<string, number>[] = [];
  const starts: number[] = [];
  for (let k = 0; k < n; k++) {
    const t = trains[k];
    const stops = new Set(t.stops.flat());
    // (At its own line ends and spare ones, as the oracle has it. One that can't make its rounds so (its stops along a
    // line that ends past another's) turns as well where its way as routed does, and nowhere else: never aside into an
    // industry's siding (the user's rule A1). The same ends for turning close up behind another train.)
    let routed: ReadonlySet<number> | null = null;
    const mayTurn = (p: number): boolean => {
      if (routed?.has(p)) return true;
      const st = stretch(p);
      return st.some((q) => stops.has(q)) || st.every((q) => !allStops.has(q) && !layout.getPiece(q)!.type.startsWith("depot"));
    };
    const trimmed = (es: Elem[]): { es: Elem[]; slack: number } => {
      let sum = 0;
      let i = es.length;
      while (i > 0 && sum < t.length) sum += lenOf(es[--i]);
      return { es: es.slice(i), slack: Math.max(0, sum - t.length) };
    };
    let mine: Place[] = [];
    let ids = new Map<string, number>();
    const add = (es: Elem[], slack: number, end = -1): number => {
      const kk = `${keyOf(es)}~${end}`;
      let id = ids.get(kk);
      if (id === undefined) {
        ids.set(kk, (id = mine.length));
        mine.push({ elems: es, slack, moves: [], nums: numsOf(es.map((e) => e.p)), end });
      }
      return id;
    };
    const restOk = (es: readonly Elem[]) => es.every((e) => !sw(e.p)) || es.some((e) => stops.has(e.p));
    const turned = (es: readonly Elem[]): Elem[] => [...es].reverse().map((x) => ({ p: x.p, en: x.ex, ex: x.en }));
    const s0 = trimmed(t.elems);
    for (let pass = 0; pass < 2; pass++) {
      if (pass === 1) routed = routedEnds(layout, t);
      mine = [];
      ids = new Map();
      add(s0.es, s0.slack);
      for (let i = 0; i < mine.length; i++) {
        if (mine.length > MAX_PLACES) return null;
        if (i % slice === slice - 1) yield;
        const from = mine[i];
        const f0 = from.elems[from.elems.length - 1];
        // (Only where it stands when the plan is made: at a line's end, not turned yet.)
        if (atEnd(layout, f0)) {
          if (mayTurn(f0.p)) {
            const es = turned(from.elems);
            from.moves.push({ to: add(es, from.slack, f0.p), path: [], run: [], nums: [], mm: 0, turn: true, behind: -1, end: f0.p, part: -1 });
          }
          continue;
        }
        let frontier: { es: Elem[]; path: Elem[]; mm: number; against: boolean }[] = [{ es: from.elems, path: [], mm: 0, against: false }];
        const found: { es: Elem[]; slack: number; path: Elem[]; mm: number; turn: boolean; behind: number; end: number; part: number }[] = [];
        for (let depth = 0; depth < 12 && frontier.length > 0; depth++) {
          const on: typeof frontier = [];
          for (const c of frontier) {
            const f = c.es[c.es.length - 1];
            const nx = next(layout, f.p, f.ex);
            if (!nx || isBuffer(nx.pieceId)) continue;
            const against = c.against || againstOneWay(layout, f.p, f.ex);
            if (against && oneWay) continue;
            for (const w of waysFrom(layout, nx.pieceId, nx.entry)) {
              if (w.exit < 0) continue;
              const e = { p: nx.pieceId, en: nx.entry, ex: w.exit };
              const tr = trimmed([...c.es, e]);
              if (new Set(tr.es.map((x) => x.p)).size < tr.es.length) continue;
              const path = [...c.path, e];
              const mm = c.mm + lenOf(e);
              if (atEnd(layout, e)) {
                if (restOk(tr.es) && mayTurn(e.p)) found.push({ es: turned(tr.es), slack: tr.slack, path, mm, turn: true, behind: -1, end: e.p, part: -1 });
              } else {
                if (restOk(tr.es)) found.push({ ...tr, path, mm, turn: false, behind: -1, end: -1, part: -1 });
                else on.push({ es: [...c.es, e], path, mm, against });
              }
              // (Or up close to another train standing at the end of the line ahead, and turned there.)
              const ahead = toEnd(e);
              if (!ahead || !mayTurn(ahead.end)) continue;
              for (let j = 0; j < n; j++) {
                if (j === k || trains[j].key === t.key) continue;
                const cut = ahead.mm - trains[j].length - CLOSE_GAP;
                if (cut <= 0 || cut > lenOf(e)) continue;
                const es = [...c.es, e];
                let sum = cut;
                let q = es.length - 1;
                while (q > 0 && sum < t.length) sum += lenOf(es[--q]);
                const body = es.slice(q);
                if (sum < t.length || !restOk(body)) continue;
                found.push({ es: turned(body), slack: sum - t.length, path, mm: c.mm + cut, turn: true, behind: j, end: ahead.end, part: e.p });
              }
            }
          }
          frontier = on;
        }
        for (const x of found) from.moves.push({ to: add(x.es, x.slack, x.behind < 0 ? x.end : -2), path: x.path.map((e) => e.p), run: x.path, nums: numsOf(x.path.map((e) => e.p)), mm: x.mm + (from.end !== -1 ? from.slack : 0), turn: x.turn, behind: x.behind, end: x.end, part: x.part });
      }
      yield;
      if (rounds(mine, t.stops)) break;
    }
    starts.push(0);
    places.push(mine);
    index.push(ids);
  }
  // (A place each, one number.)
  const mul: number[] = [];
  let m = 1;
  for (let k = 0; k < n; k++) {
    mul.push(m);
    m *= places[k].length;
  }
  if (m > Number.MAX_SAFE_INTEGER) return null;
  const code = (at: readonly number[]) => {
    let c = 0;
    for (let k = 0; k < n; k++) c += at[k] * mul[k];
    return c;
  };
  // Reachable states, breadth first, and their moves (kept for the answer only).
  const ids = new Map<number, number>();
  const codes: number[] = [];
  const at: number[] = [];
  const edges: number[] = [];
  const first: number[] = [];
  const addState = (c: number): number => {
    let id = ids.get(c);
    if (id === undefined) {
      if (codes.length >= maxStates) return -1;
      ids.set(c, (id = codes.length));
      codes.push(c);
    }
    return id;
  };
  const occ = new Int32Array(num.size).fill(-1);
  let capped = false;
  addState(code(starts));
  for (let i = 0; i < codes.length; i++) {
    if (i % slice === slice - 1) yield;
    first.push(edges.length);
    let c = codes[i];
    for (let k = n - 1; k >= 0; k--) {
      at[k] = Math.floor(c / mul[k]);
      c -= at[k] * mul[k];
    }
    for (let k = 0; k < n; k++) for (const q of places[k][at[k]].nums) occ[q] = k;
    for (let k = 0; k < n; k++)
      for (const mv of places[k][at[k]].moves) {
        if (!mayMove(places, at, occ, k, mv)) continue;
        const to = addState(codes[i] + (mv.to - at[k]) * mul[k]);
        if (to < 0) capped = true;
        else edges.push(to);
      }
    for (let k = 0; k < n; k++) for (const q of places[k][at[k]].nums) occ[q] = -1;
  }
  first.push(edges.length);
  const N = codes.length;
  // The strongly connected sets (Tarjan, iterative); those every train delivers in; and every state that leads to one.
  const idx = new Int32Array(N).fill(-1);
  const low = new Int32Array(N);
  const on = new Uint8Array(N);
  const stack: number[] = [];
  const safe = new Uint8Array(N);
  const todo: number[] = [];
  let at0 = 0;
  let ops = 0;
  const big = slice * 32;
  const stopsOf = trains.map((t) => new Set(t.stops));
  const covers = places.map((ps, k) => ps.map((pl) => [...stopsOf[k]].filter((st) => pl.elems.some((e) => st.includes(e.p)))));
  for (let s = 0; s < N; s++) {
    if (idx[s] !== -1) continue;
    const work: number[] = [s];
    const ei: number[] = [first[s]];
    while (work.length > 0) {
      if (++ops % big === 0) yield;
      const v = work[work.length - 1];
      if (idx[v] === -1) {
        idx[v] = low[v] = at0++;
        stack.push(v);
        on[v] = 1;
      }
      const e = ei[ei.length - 1];
      if (e < first[v + 1]) {
        ei[ei.length - 1]++;
        const w = edges[e];
        if (idx[w] === -1) {
          work.push(w);
          ei.push(first[w]);
        } else if (on[w]) low[v] = Math.min(low[v], idx[w]);
        continue;
      }
      work.pop();
      ei.pop();
      if (work.length > 0) low[work[work.length - 1]] = Math.min(low[work[work.length - 1]], low[v]);
      if (low[v] !== idx[v]) continue;
      const comp: number[] = [];
      let w: number;
      do {
        w = stack.pop()!;
        on[w] = 0;
        comp.push(w);
      } while (w !== v);
      if (comp.length < 2) continue;
      const seen = trains.map(() => new Set<readonly number[]>());
      let left = trains.reduce((a, _, k) => a + stopsOf[k].size, 0);
      for (const x of comp) {
        if (++ops % big === 0) yield;
        let c = codes[x];
        for (let k = n - 1; k >= 0; k--) {
          const pl = Math.floor(c / mul[k]);
          c -= pl * mul[k];
          for (const p of covers[k][pl]) if (!seen[k].has(p)) (seen[k].add(p), left--);
        }
        if (left === 0) break;
      }
      if (left === 0) for (const x of comp) (safe[x] = 1), todo.push(x);
    }
  }
  if (todo.length === 0) return null;
  // (Back from them, along the moves.)
  const into = new Int32Array(N + 1);
  for (const e of edges) into[e + 1]++;
  for (let i = 0; i < N; i++) into[i + 1] += into[i];
  const fill = into.slice();
  const from = new Int32Array(edges.length);
  for (let i = 0; i < N; i++) {
    if (i % big === big - 1) yield;
    for (let e = first[i]; e < first[i + 1]; e++) from[fill[edges[e]]++] = i;
  }
  while (todo.length > 0) {
    if (++ops % big === 0) yield;
    const v = todo.pop()!;
    for (let e = into[v]; e < into[v + 1]; e++) if (!safe[from[e]]) (safe[from[e]] = 1), todo.push(from[e]);
  }
  if (!safe[0]) return null;
  // Kept: the safe states' numbers, sorted, and the guide over them.
  let count = 0;
  for (let i = 0; i < N; i++) if (safe[i]) count++;
  const kept = new Float64Array(count);
  for (let i = 0, j = 0; i < N; i++) if (safe[i]) kept[j++] = codes[i];
  yield;
  kept.sort();
  const find = (c: number) => {
    let a = 0;
    let b = kept.length - 1;
    while (a <= b) {
      const h = (a + b) >> 1;
      if (kept[h] === c) return h;
      if (kept[h] < c) a = h + 1;
      else b = h - 1;
    }
    return -1;
  };
  // (The moves between safe states, by where they lead: from, seconds, and whose move.)
  const eFrom: number[] = [];
  const eTo: number[] = [];
  const eS: number[] = [];
  const eK: number[] = [];
  const eM: PlaceMove[] = [];
  for (let i = 0; i < count; i++) {
    if (i % slice === slice - 1) yield;
    let c = kept[i];
    for (let k = n - 1; k >= 0; k--) {
      at[k] = Math.floor(c / mul[k]);
      c -= at[k] * mul[k];
    }
    for (let k = 0; k < n; k++) for (const q of places[k][at[k]].nums) occ[q] = k;
    for (let k = 0; k < n; k++)
      for (const mv of places[k][at[k]].moves) {
        if (!mayMove(places, at, occ, k, mv)) continue;
        const to = find(kept[i] + (mv.to - at[k]) * mul[k]);
        if (to < 0) continue;
        eFrom.push(i);
        eTo.push(to);
        eS.push(mv.mm / times.speed + (mv.turn ? times.turn : 0));
        eK.push(k);
        eM.push(mv);
      }
    for (let k = 0; k < n; k++) for (const q of places[k][at[k]].nums) occ[q] = -1;
  }
  const by = new Int32Array(count + 1);
  for (const t of eTo) by[t + 1]++;
  for (let i = 0; i < count; i++) by[i + 1] += by[i];
  const put = by.slice();
  const rev = new Int32Array(eTo.length);
  for (let e = 0; e < eTo.length; e++) rev[put[eTo[e]]++] = e;
  yield;
  const guide: Float32Array[][] = [];
  for (let k = 0; k < n; k++) {
    const byPiece = new Map<readonly number[], Float32Array>();
    for (const stop of trains[k].stops) {
      if (byPiece.has(stop)) continue;
      const d = new Float32Array(count).fill(Infinity);
      byPiece.set(stop, d);
      // (Dijkstra from the moves that come to it, back; tenths of a second in buckets: every move is short.)
      const q: number[][] = [];
      const see = (i: number, v: number) => {
        if (v >= d[i]) return;
        d[i] = v;
        (q[Math.floor(v * 10)] ??= []).push(i);
      };
      for (let e = 0; e < eTo.length; e++) if (eK[e] === k && comesTo(eM[e], stop)) see(eFrom[e], Math.fround(eS[e]));
      yield;
      for (let v = 0; v < q.length; v++) {
        const list = q[v];
        if (!list) continue;
        for (let a = 0; a < list.length; a++) {
          const i = list[a];
          if (Math.floor(d[i] * 10) !== v) continue;
          if (++ops % (slice * 8) === 0) yield;
          for (let r = by[i]; r < by[i + 1]; r++) see(eFrom[rev[r]], Math.fround(d[i] + eS[rev[r]]));
        }
      }
    }
    guide.push(trains[k].stops.map((s) => byPiece.get(s)!));
  }
  return {
    trains,
    places,
    code,
    safe: find,
    num,
    guide,
    placeOf: (k, es, end = -1) => index[k].get(`${keyOf(es)}~${end}`) ?? -1,
    states: N,
    safeStates: count,
    capped,
  };
}

/** Run a sliced search to its end at once (tests, reports). */
export function runOut<T>(g: Generator<void, T>): T {
  for (;;) {
    const r = g.next();
    if (r.done) return r.value;
  }
}
