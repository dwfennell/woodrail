/**
 * The timed choice inside a plan-ahead graph (`plan-graph.ts`): which moves, in what order, so the trains lose the
 * least time to one another. The graph has no times; here each train has the time it's ready, each piece the time its
 * last train's tail comes off it, and a move starts when both are. Moves that share no track so run together, whatever
 * order they're listed in, and a list of moves stays right however late a train is: only the order at each piece matters.
 *
 * A beam search by the clock (the train ready first moves or waits), scored by the time each train has lost against
 * running its route alone on the map (`lost`), long losses counting for more than short ones so no train is left
 * standing for the others' sake. It never leaves the graph's safe states.
 */
import { comesTo, mayMove, type PlaceMove, type PlanGraph } from "./plan-graph";

/** How fast a train runs (mm/s), and how long turning at a line's end takes (s). */
export interface PlanTimes {
  speed: number;
  turn: number;
  /** How long train `k` stands at its stop `i` (s). */
  dwell(k: number, i: number): number;
}

/** Where the plan starts from: a place each, the seconds till each is ready there, its next stop, the time it has lost. */
export interface PlanStart {
  at: number[];
  ready: number[];
  next: number[];
  lost: number[];
}

export interface TimedMove {
  k: number;
  /** Its place before and the index of the move among that place's. */
  from: number;
  move: number;
  start: number;
  end: number;
}

export interface TimedPlan {
  moves: TimedMove[];
  /** Expansions the search made. */
  work: number;
  /** Stops made in it, by train, and each one's lost time at its end. */
  stops: number[];
  lost: number[];
}

/** Ideal times to each stop, by train: `to[k][i][place]` the seconds from a place to stop `i` alone on the map. */
export interface IdealTimes {
  to: Float64Array[][];
  /** The best a train does from its stop `i` to the one after. */
  leg: number[][];
}

/** A stop's index after `i`, past stops at the same piece (one visit). */
export function stopAfter(stops: readonly number[], i: number): number {
  for (let q = 1; q <= stops.length; q++) if (stops[(i + q) % stops.length] !== stops[i]) return (i + q) % stops.length;
  return i;
}

export function idealTimes(g: PlanGraph, times: PlanTimes): IdealTimes {
  const to: Float64Array[][] = [];
  const leg: number[][] = [];
  g.trains.forEach((t, k) => {
    const ps = g.places[k];
    const back: { from: number; w: number; m: PlaceMove }[][] = ps.map(() => []);
    ps.forEach((p, i) => {
      for (const m of p.moves) back[m.to].push({ from: i, w: m.mm / times.speed + (m.turn ? times.turn : 0), m });
    });
    const byPiece = new Map<number, Float64Array>();
    to.push(
      t.stops.map((stop) => {
        const hit = byPiece.get(stop);
        if (hit) return hit;
        // (To the end of the move that comes onto it.)
        const d = new Float64Array(ps.length).fill(Infinity);
        const heap: number[] = [];
        for (let i = 0; i < ps.length; i++)
          for (const b of back[i])
            if (comesTo(b.m, stop) && b.w < d[b.from]) {
              d[b.from] = b.w;
              heap.push(b.from);
            }
        // (Few places: a plain relaxation to rest.)
        while (heap.length > 0) {
          const i = heap.shift()!;
          for (const b of back[i])
            if (d[i] + b.w < d[b.from] - 1e-9) {
              d[b.from] = d[i] + b.w;
              heap.push(b.from);
            }
        }
        byPiece.set(stop, d);
        return d;
      }),
    );
    leg.push(
      t.stops.map((stop, i) => {
        const d = to[k][stopAfter(t.stops, i)];
        let best = Infinity;
        ps.forEach((p) => {
          for (const m of p.moves) if (comesTo(m, stop)) best = Math.min(best, d[m.to]);
        });
        return best;
      }),
    );
  });
  return { to, leg };
}

interface Node {
  at: number[];
  ready: number[];
  next: number[];
  lost: number[];
  free: Float64Array;
  /** Trains (bits) waiting where they are till another moves. */
  wait: number;
  cost: number;
  up: Node | null;
  move: TimedMove | null;
}

export interface TimedOptions {
  /** How far ahead (s), how many nodes kept per `STEP_S` of the clock, how much a long loss counts over a short one. */
  horizon: number;
  beam: number;
  fair: number;
  /** How much the running others must do first to clear its way counts (`PlanGraph.guide`), against time lost. */
  clear: number;
}

/** The clock's grain (s) the beam is kept by. */
const STEP_S = 0.5;

/** The best moves from `start` for `opts.horizon` seconds; null: none (never from a safe state, but the beam ran dry). */
export function* timedPlan(g: PlanGraph, ideal: IdealTimes, times: PlanTimes, start: PlanStart, opts: TimedOptions, slice = 16): Generator<void, TimedPlan | null> {
  const n = g.trains.length;
  // (A train's stops a second, by its route alone: what a second it loses costs in stops.)
  const w = g.trains.map((t, k) => {
    let sum = 0;
    t.stops.forEach((_, i) => (sum += (Number.isFinite(ideal.leg[k][i]) ? ideal.leg[k][i] : 60) + times.dwell(k, i)));
    return t.stops.length / Math.max(1, sum);
  });
  const mean = w.reduce((a, b) => a + b, 0) / n;
  /** The clock: when the first train not waiting is ready. */
  const clockOf = (ready: readonly number[], wait: number) => {
    let t = Infinity;
    for (let k = 0; k < n; k++) if (!(wait & (1 << k)) && ready[k] < t) t = ready[k];
    return t;
  };
  const lost = new Array<number>(n);
  const costOf = (x: Node) => {
    let c = 0;
    const s = g.safe(g.code(x.at));
    const now = clockOf(x.ready, x.wait);
    // (Lost so far, standing since it was ready, and what others must do first to clear its way.)
    for (let k = 0; k < n; k++) {
      const pen = s < 0 ? 0 : g.guide[k][x.next[k]][s] - ideal.to[k][x.next[k]][x.at[k]];
      lost[k] = x.lost[k] + Math.max(0, Math.min(now, 1e6) - x.ready[k]) + opts.clear * Math.min(900, Math.max(0, pen || 0));
    }
    let lo = Infinity;
    for (let k = 0; k < n; k++) lo = Math.min(lo, lost[k]);
    for (let k = 0; k < n; k++) c += (w[k] / mean) * lost[k] + opts.fair * (lost[k] - lo) * (lost[k] - lo) * 0.01;
    return c;
  };
  const buckets: Node[][] = [];
  let cur = 0;
  const last = Math.ceil(opts.horizon / STEP_S);
  const put = (x: Node) => {
    const clock = clockOf(x.ready, x.wait);
    // (All waiting: for nothing.)
    if (clock === Infinity) return;
    x.cost = costOf(x);
    // (One that waited is ready since before the step now worked on: its turn is now.)
    const b = Math.min(last, Math.max(cur, Math.floor(clock / STEP_S)));
    (buckets[b] ??= []).push(x);
  };
  put({ at: start.at.slice(), ready: start.ready.slice(), next: start.next.slice(), lost: start.lost.slice(), free: new Float64Array(g.num.size), wait: 0, cost: 0, up: null, move: null });
  const occ = new Int32Array(g.num.size).fill(-1);
  let work = 0;
  // (Never cut short of anything past this step: the best of it is expanded till something is.)
  const dry = (b: number) => {
    for (let i = b + 1; i <= last; i++) if (buckets[i] && buckets[i].length > 0) return false;
    return true;
  };
  for (let b = 0; b < last; b++) {
    cur = b;
    const open = buckets[b];
    if (!open) continue;
    const seen = new Map<string, number>();
    for (let done = 0; open.length > 0 && (done < opts.beam || dry(b)); ) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (open[i].cost < open[bi].cost) bi = i;
      const x = open[bi];
      open[bi] = open[open.length - 1];
      open.pop();
      const sig = `${g.code(x.at)}|${x.next.join()}|${x.wait}|${x.ready.map((r) => Math.round(r * 4)).join()}`;
      if ((seen.get(sig) ?? Infinity) <= x.cost) continue;
      seen.set(sig, x.cost);
      done++;
      if (++work % slice === 0) yield;
      let k = -1;
      for (let j = 0; j < n; j++) if (!(x.wait & (1 << j)) && (k < 0 || x.ready[j] < x.ready[k])) k = j;
      const now = x.ready[k];
      for (let j = 0; j < n; j++) if (j !== k) for (const q of g.places[j][x.at[j]].nums) occ[q] = j;
      const here = g.places[k][x.at[k]];
      const goal = g.trains[k].stops[x.next[k]];
      const base = g.code(x.at);
      const unit = g.code(x.at.map((_, j) => (j === k ? 1 : 0)));
      for (let mi = 0; mi < here.moves.length; mi++) {
        const m = here.moves[mi];
        let begin = now;
        if (!mayMove(g.places, x.at, occ, k, m) || g.safe(base + (m.to - x.at[k]) * unit) < 0) continue;
        for (const p of m.nums) begin = Math.max(begin, x.free[p]);
        if (m.behind >= 0) begin = Math.max(begin, x.ready[m.behind] - m.mm / times.speed);
        const arrives = comesTo(m, goal);
        const left = ideal.to[k][x.next[k]][x.at[k]];
        let end = begin + m.mm / times.speed + (m.turn ? times.turn : 0) + (begin > now + 0.01 ? 0.5 : 0);
        const nx = arrives ? stopAfter(g.trains[k].stops, x.next[k]) : x.next[k];
        const after = ideal.to[k][nx][m.to];
        if (!Number.isFinite(after)) continue;
        let lost = end - now - left + (arrives ? after - ideal.leg[k][x.next[k]] : after);
        if (!Number.isFinite(lost)) lost = end - now;
        if (arrives) end += times.dwell(k, x.next[k]);
        const free = x.free.slice();
        const to = g.places[k][m.to];
        for (const p of here.nums) if (!to.nums.includes(p)) free[p] = end - to.slack / times.speed;
        for (const p of m.nums) if (!to.nums.includes(p)) free[p] = end - to.slack / times.speed;
        const c: Node = { at: x.at.slice(), ready: x.ready.slice(), next: x.next.slice(), lost: x.lost.slice(), free, wait: 0, cost: 0, up: x, move: { k, from: x.at[k], move: mi, start: begin, end } };
        c.at[k] = m.to;
        c.ready[k] = end;
        c.next[k] = nx;
        c.lost[k] += lost;
                put(c);
      }
      for (let j = 0; j < n; j++) if (j !== k) for (const q of g.places[j][x.at[j]].nums) occ[q] = -1;
      // (Or it waits till another train has moved.)
      if (n > 1) put({ ...x, wait: x.wait | (1 << k) });
    }
    if (b < last) buckets[b] = [];
  }
  const ends = buckets[last] ?? [];
  if (ends.length === 0) return null;
  let best = ends[0];
  for (const x of ends) if (x.cost < best.cost) best = x;
  const moves: TimedMove[] = [];
  for (let x: Node | null = best; x; x = x.up) if (x.move && x.move !== x.up?.move) moves.push(x.move);
  moves.reverse();
  const stops = g.trains.map(() => 0);
  const nx = start.next.slice();
  for (const m of moves) {
    const t = g.trains[m.k];
    if (!comesTo(g.places[m.k][m.from].moves[m.move], t.stops[nx[m.k]])) continue;
    stops[m.k]++;
    nx[m.k] = stopAfter(t.stops, nx[m.k]);
  }
  return { moves, work, stops, lost: best.lost };
}
