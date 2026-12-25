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
import { comesTo, mayMove, stopAfter, type PlaceMove, type PlanGraph } from "./plan-graph";

/** How fast a train runs (mm/s), and how long turning at a line's end takes (s). */
export interface PlanTimes {
  speed: number;
  turn: number;
  /** How long train `k` stands at its stop `i` (s). */
  dwell(k: number, i: number): number;
  /**
   * May train `k` make `m`, a turn behind another at the line's end (`PlaceMove.behind`), as soon as that one stands at its
   * stop there, before it's worked and has turned? Absent: no.
   */
  early?(k: number, m: PlaceMove): boolean;
}

/** Where the plan starts from: a place each, the seconds till each is ready there, its next stop, the time it has lost. */
export interface PlanStart {
  at: number[];
  ready: number[];
  next: number[];
  /** The seconds till each stands where its place is: less than `ready` by its stand at a stop there and its turn. */
  came: number[];
  /** How long (s) each has stood waiting already; and how long since it was last at a stop. */
  stood: number[];
  unserved: number[];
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

/** What each train would do alone on the map: what its time lost is counted against. */
export interface IdealTimes {
  /** `to[k][i][place]`: the seconds from a place to stop `i`. */
  to: Float64Array[][];
  /**
   * `far[k][i][place]`: the seconds, at best, from a place heading for stop `i` till it has made its next `AHEAD`
   * stops; `near`: one stop fewer. So which way it faces as it comes to a stop counts (the way round to the next one).
   */
  far: Float64Array[][];
  near: Float64Array[][];
  /** A lap of its route (s), stops and all. */
  lap: number[];
}

/** The stops `IdealTimes.far` looks ahead. */
const AHEAD = 6;

/** A generator, as the searches are: a slice a stop. */
export function* idealTimes(g: PlanGraph, times: PlanTimes): Generator<void, IdealTimes> {
  const out: IdealTimes = { to: [], far: [], near: [], lap: [] };
  for (let k = 0; k < g.trains.length; k++) {
    const t = g.trains[k];
    const ps = g.places[k];
    const back: { from: number; w: number; m: PlaceMove }[][] = ps.map(() => []);
    ps.forEach((p, i) => {
      for (const m of p.moves) back[m.to].push({ from: i, w: m.mm / times.speed + (m.turn ? times.turn : 0), m });
    });
    /** From each place, the seconds till it has come to `stop`, `then` more from where it is then. */
    const till = (stop: readonly number[], then: (place: number) => number): Float64Array => {
      const d = new Float64Array(ps.length).fill(Infinity);
      const todo: number[] = [];
      for (let i = 0; i < ps.length; i++)
        for (const b of back[i])
          if (comesTo(b.m, stop) && b.w + then(i) < d[b.from]) {
            d[b.from] = b.w + then(i);
            todo.push(b.from);
          }
      // (Few places: a plain relaxation to rest.)
      for (let q = 0; q < todo.length; q++) {
        const i = todo[q];
        for (const b of back[i])
          if (d[i] + b.w < d[b.from] - 1e-9) {
            d[b.from] = d[i] + b.w;
            todo.push(b.from);
          }
      }
      return d;
    };
    const n = t.stops.length;
    const byStop = new Map<readonly number[], Float64Array>();
    const to: Float64Array[] = [];
    for (let i = 0; i < n; i++) {
      const st = t.stops[i];
      let d = byStop.get(st);
      if (!d) {
        byStop.set(st, (d = till(st, () => 0)));
        yield;
      }
      to.push(d);
    }
    out.to.push(to);
    // (`far` after round r: r stops ahead.)
    let near = to;
    let far = to;
    for (let r = 2; r <= AHEAD; r++) {
      near = far;
      const was = far;
      far = [];
      for (let i = 0; i < n; i++) {
        far.push(till(t.stops[i], (p) => times.dwell(k, i) + was[stopAfter(t.stops, i)][p]));
        yield;
      }
    }
    out.far.push(far);
    out.near.push(near);
    // (A lap: for each stop, what the last of its `AHEAD` adds, from wherever that's least.)
    let lap = 0;
    for (let i = 0; i < n; i++) {
      let leg = Infinity;
      for (let p = 0; p < ps.length; p++) {
        const v = far[i][p] - near[i][p];
        if (v < leg) leg = v;
      }
      lap += Number.isFinite(leg) ? leg : 60;
    }
    out.lap.push(lap);
    yield;
  }
  return out;
}

interface Node {
  at: number[];
  ready: number[];
  /** When it came to where it stands (`PlanStart.came`). */
  came: number[];
  next: number[];
  lost: number[];
  /**
   * When each piece's last train came off it (s, by piece number), and after those, when that one set off: the one
   * before's, made its own when it's expanded (`own`).
   */
  free: Float32Array;
  own: boolean;
  /** When the tail of the train that moved came off what's behind it. */
  clearAt: number;
  /** Since when each has stood (s; when it was ready), and what long stands have cost so far. */
  since: number[];
  long: number;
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
  /** What one unbroken stand past `LONG_S` costs, by the square of the seconds over. */
  long: number;
  /** How much of the time a train is overdue at a stop counts as lost from the start. */
  due: number;
}

/** Overdue: longer since its last stop than this many times what it takes between stops alone; counted to so many seconds. */
const DUE = 1.5;
const DUE_MAX = 180;

/** A stand this long (s) is nothing out of the way: past it, dearer the longer. */
const LONG_S = 20;

const NO_TIMES = new Float32Array(0);

/** The clock's grain (s) the beam is kept by. */
const STEP_S = 0.5;

/** The best moves from `start` for `opts.horizon` seconds; null: none (never from a safe state, but the beam ran dry). */
export function* timedPlan(g: PlanGraph, ideal: IdealTimes, times: PlanTimes, start: PlanStart, opts: TimedOptions, slice = 16): Generator<void, TimedPlan | null> {
  const n = g.trains.length;
  // (A train's stops a second, by its route alone: what a second it loses costs in stops.)
  const w = g.trains.map((t, k) => t.stops.length / Math.max(1, ideal.lap[k]));
  const mean = w.reduce((a, b) => a + b, 0) / n;
  /** The clock: when the first train not waiting is ready. */
  const clockOf = (ready: readonly number[], wait: number) => {
    let t = Infinity;
    for (let k = 0; k < n; k++) if (!(wait & (1 << k)) && ready[k] < t) t = ready[k];
    return t;
  };
  const lost = new Array<number>(n);
  const longOf = (stand: number) => (stand > LONG_S ? opts.long * (stand - LONG_S) * (stand - LONG_S) : 0);
  const costOf = (x: Node) => {
    let c = x.long;
    const s = g.safe(g.code(x.at));
    const now = clockOf(x.ready, x.wait);
    // (Lost so far, standing since it was ready, and what others must do first to clear its way.)
    for (let k = 0; k < n; k++) {
      const pen = s < 0 ? 0 : g.guide[k][x.next[k]][s] - ideal.to[k][x.next[k]][x.at[k]];
      lost[k] = x.lost[k] + Math.max(0, Math.min(now, 1e6) - x.ready[k]) + opts.clear * Math.min(900, Math.max(0, pen || 0));
    }
    let lo = Infinity;
    for (let k = 0; k < n; k++) lo = Math.min(lo, lost[k]);
    for (let k = 0; k < n; k++) {
      const over = lost[k] - lo;
      c += (w[k] / mean) * lost[k] + opts.fair * over * over * 0.01;
      if (now < Infinity) c += longOf(now - x.since[k]);
    }
    return c;
  };
  const buckets: Node[][] = [];
  let cur = 0;
  const last = Math.ceil(opts.horizon / STEP_S);
  // (The dearest each step still takes: past `keep` of them, the rest would never be come to.)
  const keep = opts.beam * 3;
  const most: number[] = [];
  /** The step `x` as it is now would be worked on at, its cost worked out (`x.cost`); −1: not worth keeping. */
  const stepOf = (x: Node): number => {
    const clock = clockOf(x.ready, x.wait);
    // (All waiting: for nothing.)
    if (clock === Infinity) return -1;
    x.cost = costOf(x);
    // (One that waited is ready since before the step now worked on: its turn is now.)
    const b = Math.min(last, Math.max(cur, Math.floor(clock / STEP_S)));
    return x.cost >= (most[b] ?? Infinity) ? -1 : b;
  };
  const put = (x: Node, b: number) => {
    const list = (buckets[b] ??= []);
    list.push(x);
    if (list.length < keep * 2) return;
    list.sort((p, q) => p.cost - q.cost);
    list.length = keep;
    most[b] = list[keep - 1].cost;
  };
  const root: Node = { at: start.at.slice(), ready: start.ready.slice(), came: start.came.slice(), next: start.next.slice(), lost: start.unserved.map((s, k) => opts.due * Math.min(DUE_MAX, Math.max(0, s - (DUE * ideal.lap[k]) / g.trains[k].stops.length))), since: start.stood.map((s, k) => Math.min(start.ready[k], 0) - s), long: 0, free: new Float32Array(g.num.size * 2), own: true, clearAt: 0, wait: 0, cost: 0, up: null, move: null };
  put(root, Math.max(0, stepOf(root)));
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
      const sig = `${g.code(x.at)}|${x.next.join()}|${x.wait}|${x.ready.map((r) => Math.round(r)).join()}`;
      if ((seen.get(sig) ?? Infinity) <= x.cost) continue;
      seen.set(sig, x.cost);
      done++;
      if (!x.own && x.move) {
        // (Most are never expanded: the times copied only for those that are.)
        const { k: mk, from: mf, move: mm } = x.move;
        const was = g.places[mk][mf];
        const m = was.moves[mm];
        const to = g.places[mk][m.to].nums;
        const free = x.free.slice();
        // (Each piece as its tail comes off it, running: the first has `slack` of it behind the tail already.)
        let run = -was.slack;
        const leave = (p: number, len: number) => {
          run += len;
          if (to.includes(p)) return;
          free[p] = Math.min(x.clearAt, x.move!.start + Math.max(0, run) / times.speed);
          free[p + g.num.size] = x.move!.start;
        };
        for (let i = 0; i < was.nums.length; i++) leave(was.nums[i], was.lens[i]);
        for (let i = 0; i < m.nums.length; i++) leave(m.nums[i], m.lens[i]);
        x.free = free;
        x.own = true;
      }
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
        const arrives = comesTo(m, goal);
        // (Points: once clear. Plain track: by the time its front comes to it, following the one ahead off it, but never
        // setting off before it: a plan cut short between the two had both in one place, own-10.)
        let mm = 0;
        for (let i = 0; i < m.nums.length; i++) {
          begin = Math.max(begin, x.free[m.nums[i] + g.num.size], x.free[m.nums[i]] - (m.follow && !m.points[i] ? mm / times.speed : 0));
          mm += m.lens[i];
        }
        // (Past a signal: once the last train in its block is out.)
        for (const p of m.clearNums) begin = Math.max(begin, x.free[p]);
        if (m.behind >= 0) begin = Math.max(begin, (times.early?.(k, m) ? x.came[m.behind] : x.ready[m.behind]) - m.mm / times.speed);
        const left = ideal.far[k][x.next[k]][x.at[k]];
        let end = begin + m.mm / times.speed + (m.turn ? times.turn : 0) + (begin > now + 0.01 ? 0.5 : 0);
        const nx = arrives ? stopAfter(g.trains[k].stops, x.next[k]) : x.next[k];
        // (Its tail comes off what's behind it as it runs in: before it turns, and before it's worked at a stop at the
        // end of its run.)
        const run = end - (m.turn ? times.turn : 0);
        const stand = arrives ? times.dwell(k, x.next[k]) : 0;
        const clearAt = run - g.places[k][m.to].slack / times.speed + (arrives && !goal.includes(m.path[m.path.length - 1]) ? stand : 0);
        end += stand;
        const after = arrives ? ideal.near[k][nx][m.to] : ideal.far[k][nx][m.to];
        if (!Number.isFinite(after)) continue;
        // (Against the best it could do alone from where it was.)
        const lost = Number.isFinite(left) ? end - now + after - left : end - now;
        // (Tried in `x` itself, and made a node of its own only if it's worth keeping: most aren't.)
        const was = { at: x.at[k], came: x.came[k], next: x.next[k], lost: x.lost[k], since: x.since[k], long: x.long, wait: x.wait, cost: x.cost };
        x.long += longOf(begin - x.since[k]);
        x.at[k] = m.to;
        x.ready[k] = x.since[k] = end;
        x.came[k] = run;
        x.next[k] = nx;
        x.lost[k] += lost;
        x.wait = 0;
        const b1 = stepOf(x);
        if (b1 >= 0)
          put({ at: x.at.slice(), ready: x.ready.slice(), came: x.came.slice(), next: x.next.slice(), lost: x.lost.slice(), since: x.since.slice(), long: x.long, free: x.free, own: false, clearAt, wait: 0, cost: x.cost, up: x, move: { k, from: was.at, move: mi, start: begin, end } }, b1);
        x.at[k] = was.at;
        x.ready[k] = now;
        x.came[k] = was.came;
        x.next[k] = was.next;
        x.lost[k] = was.lost;
        x.since[k] = was.since;
        x.long = was.long;
        x.wait = was.wait;
        x.cost = was.cost;
      }
      for (let j = 0; j < n; j++) if (j !== k) for (const q of g.places[j][x.at[j]].nums) occ[q] = -1;
      // (Or it waits till another train has moved.)
      if (n > 1) {
        const was = x.wait;
        const cost = x.cost;
        x.wait |= 1 << k;
        const b1 = stepOf(x);
        if (b1 >= 0) put({ ...x }, b1);
        x.wait = was;
        x.cost = cost;
      }
      // (Its own done with: those after it that aren't expanded yet have theirs from it by hand.)
      x.free = NO_TIMES;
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
